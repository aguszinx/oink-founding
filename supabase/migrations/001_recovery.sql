-- Base mínima para recuperar la credencial de edición de un proyecto.

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  receiving_address text not null,
  edit_token_hash bytea not null,
  credential_version bigint not null default 0
);

create table public.edit_recovery_challenges (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  requester_user_id uuid not null,
  requester_session_id uuid not null,
  credential_version bigint not null,
  challenge text not null unique,
  expires_at timestamptz not null,
  consumed_at timestamptz
);

alter table public.projects enable row level security;
alter table public.edit_recovery_challenges enable row level security;
revoke all on public.projects, public.edit_recovery_challenges from anon, authenticated;

-- El verificador de firma debe ejecutarse antes de llamar a esta función.
create function public.consume_edit_recovery(
  p_challenge_id uuid,
  p_project_id uuid,
  p_requester_user_id uuid,
  p_requester_session_id uuid,
  p_expected_challenge text,
  p_verified_address text,
  p_new_token_hash bytea
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  version_actual bigint;
  address_actual text;
  challenge_row public.edit_recovery_challenges%rowtype;
begin
  select credential_version, receiving_address into version_actual, address_actual
    from public.projects where id = p_project_id for update;
  if not found then return false; end if;

  select * into challenge_row from public.edit_recovery_challenges
    where id = p_challenge_id and project_id = p_project_id for update;
  if not found or challenge_row.consumed_at is not null
     or challenge_row.expires_at <= clock_timestamp()
     or challenge_row.requester_user_id is distinct from p_requester_user_id
     or challenge_row.requester_session_id is distinct from p_requester_session_id
     or challenge_row.credential_version <> version_actual
     or challenge_row.challenge <> p_expected_challenge
     or address_actual is distinct from p_verified_address
     or p_new_token_hash is null or octet_length(p_new_token_hash) <> 32 then
    return false;
  end if;

  update public.projects set edit_token_hash = p_new_token_hash,
    credential_version = credential_version + 1 where id = p_project_id;
  update public.edit_recovery_challenges set consumed_at = clock_timestamp()
    where id = p_challenge_id;
  return true;
end;
$$;
revoke all on function public.consume_edit_recovery(uuid, uuid, uuid, uuid, text, text, bytea) from public, anon, authenticated;
grant execute on function public.consume_edit_recovery(uuid, uuid, uuid, uuid, text, text, bytea) to service_role;
grant select, insert, update, delete on public.projects, public.edit_recovery_challenges to service_role;

-- Project lock serializes issuance and consumption. Cleanup is bounded per call.
create index edit_recovery_expiry_idx on public.edit_recovery_challenges (expires_at);
create index edit_recovery_project_expiry_idx on public.edit_recovery_challenges (project_id, expires_at);

create function public.issue_edit_recovery(
  p_id uuid, p_project_id uuid, p_requester_user_id uuid, p_requester_session_id uuid, p_version bigint, p_challenge text, p_expires_at timestamptz
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  current_version bigint;
  existing public.edit_recovery_challenges%rowtype;
begin
  -- Serialize issuance against anonymous-user cleanup.
  perform 1 from auth.users where id = p_requester_user_id for key share;
  if not found then return null; end if;
  select credential_version into current_version from public.projects
    where id = p_project_id for update;
  if not found or current_version <> p_version then return null; end if;
  delete from public.edit_recovery_challenges where id in (
    select id from public.edit_recovery_challenges
    where requester_user_id = p_requester_user_id and expires_at <= clock_timestamp() order by expires_at limit 100
    for update skip locked
  );
  select * into existing from public.edit_recovery_challenges
    where project_id = p_project_id and requester_user_id = p_requester_user_id
      and requester_session_id = p_requester_session_id and credential_version = current_version
      and consumed_at is null and expires_at > clock_timestamp()
    order by expires_at desc limit 1;
  if found then
    return jsonb_build_object('id', existing.id, 'challenge', existing.challenge, 'expires_at', existing.expires_at);
  end if;
  if p_expires_at <= clock_timestamp() or p_expires_at > clock_timestamp() + interval '6 minutes' then
    return null;
  end if;
  insert into public.edit_recovery_challenges (id, project_id, requester_user_id, requester_session_id, credential_version, challenge, expires_at)
    values (p_id, p_project_id, p_requester_user_id, p_requester_session_id, p_version, p_challenge, p_expires_at);
  return jsonb_build_object('id', p_id, 'challenge', p_challenge, 'expires_at', p_expires_at);
end;
$$;
revoke all on function public.issue_edit_recovery(uuid, uuid, uuid, uuid, bigint, text, timestamptz) from public, anon, authenticated;
grant execute on function public.issue_edit_recovery(uuid, uuid, uuid, uuid, bigint, text, timestamptz) to service_role;

-- Counter keyed by verified Supabase Auth user, never by a client-provided ID.
create table public.recovery_verification_limits (
  user_id uuid primary key,
  window_started_at timestamptz not null,
  attempts integer not null check (attempts > 0)
);
alter table public.recovery_verification_limits enable row level security;
revoke all on public.recovery_verification_limits from public, anon, authenticated;
create index recovery_limits_window_idx on public.recovery_verification_limits(window_started_at);

create function public.reserve_recovery_verification(p_user_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare current_count integer;
begin
  if p_user_id is null then return false; end if;
  delete from public.recovery_verification_limits where user_id in (
    select user_id from public.recovery_verification_limits
    where window_started_at < clock_timestamp() - interval '1 day'
    order by window_started_at limit 100 for update skip locked
  );
  insert into public.recovery_verification_limits as limits (user_id, window_started_at, attempts)
    values (p_user_id, clock_timestamp(), 1)
    on conflict (user_id) do update set
      attempts = case when limits.window_started_at <= clock_timestamp() - interval '1 minute' then 1 else limits.attempts + 1 end,
      window_started_at = case when limits.window_started_at <= clock_timestamp() - interval '1 minute' then clock_timestamp() else limits.window_started_at end
    where limits.window_started_at <= clock_timestamp() - interval '1 minute' or limits.attempts < 10
    returning attempts into current_count;
  return current_count is not null;
end;
$$;
revoke all on function public.reserve_recovery_verification(uuid) from public, anon, authenticated;
grant execute on function public.reserve_recovery_verification(uuid) to service_role;

create table public.recovery_issue_limits (
  user_id uuid primary key,
  window_started_at timestamptz not null,
  attempts integer not null check (attempts > 0)
);
alter table public.recovery_issue_limits enable row level security;
revoke all on public.recovery_issue_limits from public, anon, authenticated;
create index recovery_issue_limits_window_idx on public.recovery_issue_limits(window_started_at);
create function public.reserve_recovery_issue(p_user_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare current_count integer;
begin
  if p_user_id is null then return false; end if;
  perform 1 from auth.users where id = p_user_id for key share;
  if not found then return false; end if;
  delete from public.recovery_issue_limits where user_id in (
    select user_id from public.recovery_issue_limits
    where window_started_at < clock_timestamp() - interval '1 day'
    order by window_started_at limit 100 for update skip locked
  );
  insert into public.recovery_issue_limits as limits (user_id, window_started_at, attempts)
    values (p_user_id, clock_timestamp(), 1)
    on conflict (user_id) do update set
      attempts = case when limits.window_started_at <= clock_timestamp() - interval '1 minute' then 1 else limits.attempts + 1 end,
      window_started_at = case when limits.window_started_at <= clock_timestamp() - interval '1 minute' then clock_timestamp() else limits.window_started_at end
    where limits.window_started_at <= clock_timestamp() - interval '1 minute' or limits.attempts < 5
    returning attempts into current_count;
  return current_count is not null;
end;
$$;
revoke all on function public.reserve_recovery_issue(uuid) from public, anon, authenticated;
grant execute on function public.reserve_recovery_issue(uuid) to service_role;
