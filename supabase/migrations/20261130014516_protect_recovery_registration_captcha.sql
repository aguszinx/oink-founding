create table public.recovery_captcha_redemptions (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null
);
alter table public.recovery_captcha_redemptions enable row level security;
revoke all on public.recovery_captcha_redemptions from public, anon, authenticated, service_role;
drop function public.prepare_recovery_registration(uuid, text);
create function public.prepare_recovery_registration(intent_id uuid, token_hash text, captcha_hash text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if intent_id is null or token_hash is null or token_hash !~ '^[0-9a-f]{64}$'
    or captcha_hash is null or captcha_hash !~ '^[0-9a-f]{64}$' then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(384117621);
  delete from public.recovery_registration_intents where id in (
    select id from public.recovery_registration_intents where expires_at <= clock_timestamp() order by expires_at limit 1000
  );
  delete from public.recovery_captcha_redemptions d where d.token_hash in (
    select r.token_hash from public.recovery_captcha_redemptions r where expires_at <= clock_timestamp() order by expires_at limit 1000
  );
  if (select count(*) from public.recovery_registration_intents) >= 1000
    or (select count(*) from public.recovery_captcha_redemptions) >= 10000 then return false; end if;
  insert into public.recovery_captcha_redemptions (token_hash, expires_at)
    values (captcha_hash, clock_timestamp() + interval '10 minutes') on conflict do nothing;
  if not found then return false; end if;
  insert into public.recovery_registration_intents (id, secret_hash, expires_at)
    values (intent_id, token_hash, clock_timestamp() + interval '5 minutes');
  return true;
end;
$$;
revoke all on function public.prepare_recovery_registration(uuid, text, text) from public, anon, authenticated;
grant execute on function public.prepare_recovery_registration(uuid, text, text) to service_role;
