-- Registro privado; solo el servidor puede registrar una cuenta creada por el flujo.
create table public.recovery_owned_users (
  user_id uuid primary key,
  registered_at timestamptz not null default clock_timestamp()
);
alter table public.recovery_owned_users enable row level security;
revoke all on public.recovery_owned_users from public, anon, authenticated;
grant select, insert, delete on public.recovery_owned_users to service_role;

-- Solo candidatos registrados para recuperación, sin sesiones ni desafíos vigentes.
-- Antes de habilitar esta función deben revisarse las referencias a auth.users.
create index edit_recovery_requester_expiry_idx on public.edit_recovery_challenges(requester_user_id, expires_at);

create function public.cleanup_inactive_anonymous_users()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  candidate record;
  deleted_count integer := 0;
begin
  -- Fail closed: nunca provocar cascadas o afectar datos de aplicación.
  if exists (
    select 1 from pg_catalog.pg_constraint c
    join pg_catalog.pg_class t on t.oid = c.conrelid
    join pg_catalog.pg_namespace n on n.oid = t.relnamespace
    where c.contype = 'f' and c.confrelid = 'auth.users'::regclass
      and n.nspname <> 'auth'
  ) then
    raise exception 'La limpieza requiere revisar referencias de aplicación a auth.users';
  end if;

  for candidate in
    select u.id from auth.users u
    where u.is_anonymous = true
      and exists (select 1 from public.recovery_owned_users r where r.user_id = u.id)
      and u.created_at < clock_timestamp() - interval '30 days'
      and coalesce(u.last_sign_in_at, u.created_at) < clock_timestamp() - interval '30 days'
      and not exists (select 1 from auth.sessions s where s.user_id = u.id)
      and not exists (select 1 from public.edit_recovery_challenges c where c.requester_user_id = u.id and c.consumed_at is null and c.expires_at > clock_timestamp())
      and not exists (select 1 from public.recovery_issue_limits i where i.user_id = u.id and i.window_started_at > clock_timestamp() - interval '1 day')
      and not exists (select 1 from public.recovery_verification_limits v where v.user_id = u.id and v.window_started_at > clock_timestamp() - interval '1 day')
    order by u.created_at limit 100 for update of u skip locked
  loop
    -- La emisión de Oink bloquea la misma fila de usuario antes de registrar actividad.
    if not exists (select 1 from auth.sessions where user_id = candidate.id)
      and not exists (select 1 from public.edit_recovery_challenges where requester_user_id = candidate.id and consumed_at is null and expires_at > clock_timestamp())
      and not exists (select 1 from public.recovery_issue_limits where user_id = candidate.id and window_started_at > clock_timestamp() - interval '1 day')
      and not exists (select 1 from public.recovery_verification_limits where user_id = candidate.id and window_started_at > clock_timestamp() - interval '1 day') then
      delete from auth.users where id = candidate.id and is_anonymous = true and exists (select 1 from public.recovery_owned_users r where r.user_id = candidate.id);
      if found then
        delete from public.recovery_owned_users where user_id = candidate.id;
        deleted_count := deleted_count + 1;
      end if;
    end if;
  end loop;
  return deleted_count;
end;
$$;
revoke all on function public.cleanup_inactive_anonymous_users() from public, anon, authenticated, service_role;

-- Compensación limitada a una cuenta anónima recién creada por el flujo servidor.
-- Solo service_role puede invocarla; la función no determina por sí sola su origen.
create function public.discard_failed_recovery_user(candidate_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare deleted boolean;
begin
  if exists (
    select 1 from pg_catalog.pg_constraint c
    join pg_catalog.pg_class t on t.oid = c.conrelid
    join pg_catalog.pg_namespace n on n.oid = t.relnamespace
    where c.contype = 'f' and c.confrelid = 'auth.users'::regclass and n.nspname <> 'auth'
  ) then
    raise exception 'La limpieza requiere revisar referencias de aplicación a auth.users';
  end if;
  perform 1 from auth.users where id = candidate_id for update;
  if exists (select 1 from public.edit_recovery_challenges where requester_user_id = candidate_id)
     or exists (select 1 from public.recovery_issue_limits where user_id = candidate_id)
     or exists (select 1 from public.recovery_verification_limits where user_id = candidate_id) then
    return false;
  end if;
  delete from auth.users where id = candidate_id and is_anonymous = true
    and created_at > clock_timestamp() - interval '5 minutes';
  deleted := found;
  if deleted then delete from public.recovery_owned_users where user_id = candidate_id; end if;
  return deleted;
end;
$$;
revoke all on function public.discard_failed_recovery_user(uuid) from public, anon, authenticated;
grant execute on function public.discard_failed_recovery_user(uuid) to service_role;
