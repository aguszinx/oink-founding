-- Autorizaciones privadas, de un solo uso; no contienen el secreto en claro.
create table public.recovery_registration_intents (
  id uuid primary key,
  secret_hash text not null check (secret_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null
);
alter table public.recovery_registration_intents enable row level security;
revoke all on public.recovery_registration_intents from public, anon, authenticated, service_role;
alter table public.recovery_owned_users add column registration_id uuid unique;

create function public.prepare_recovery_registration(intent_id uuid, token_hash text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if intent_id is null or token_hash is null or token_hash !~ '^[0-9a-f]{64}$' then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(384117621);
  delete from public.recovery_registration_intents where id in (
    select id from public.recovery_registration_intents where expires_at <= clock_timestamp() order by expires_at limit 1000
  );
  if (select count(*) from public.recovery_registration_intents) >= 1000 then return false; end if;
  insert into public.recovery_registration_intents (id, secret_hash, expires_at)
    values (intent_id, token_hash, clock_timestamp() + interval '5 minutes');
  return true;
end;
$$;
revoke all on function public.prepare_recovery_registration(uuid, text) from public, anon, authenticated;
grant execute on function public.prepare_recovery_registration(uuid, text) to service_role;

create function public.register_recovery_auth_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare marker jsonb; intent uuid;
begin
  marker := new.raw_user_meta_data -> 'oink_recovery_registration';
  if marker is null then return new; end if;
  if new.is_anonymous is distinct from true or jsonb_typeof(marker) <> 'object'
    or coalesce(marker ->> 'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or coalesce(marker ->> 'secret', '') !~ '^[0-9a-f]{64}$' then
    raise exception 'Autorización de recuperación inválida';
  end if;
  delete from public.recovery_registration_intents
    where id = (marker ->> 'id')::uuid
      and secret_hash = encode(sha256(convert_to(marker ->> 'secret', 'UTF8')), 'hex')
      and expires_at > clock_timestamp()
    returning id into intent;
  if intent is null then raise exception 'Autorización de recuperación inválida'; end if;
  insert into public.recovery_owned_users (user_id, registration_id) values (new.id, intent);
  new.raw_user_meta_data := new.raw_user_meta_data - 'oink_recovery_registration';
  return new;
end;
$$;
revoke all on function public.register_recovery_auth_user() from public, anon, authenticated, service_role;
create trigger oink_register_recovery_user before insert on auth.users
for each row execute function public.register_recovery_auth_user();
