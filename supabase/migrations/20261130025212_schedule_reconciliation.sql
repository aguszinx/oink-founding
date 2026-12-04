-- Programar solo después de instalar y validar la Edge Function y los secretos
-- oink_project_url y oink_reconcile_token en Supabase Vault.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
create function public.dispatch_contribution_reconciliation() returns bigint
language plpgsql security definer set search_path='' as $$
declare target text; scheduler_token text; request_id bigint;
begin
 if not exists (select 1 from public.contribution_attempts where search_until > now())
    and not exists (select 1 from public.contribution_transactions
      where next_check_at <= now() and (status='pending' or (status='confirmed' and confirmed_at > now()-interval '24 hours'))) then
   return null;
 end if;
 select decrypted_secret into target from vault.decrypted_secrets where name='oink_project_url';
 select decrypted_secret into scheduler_token from vault.decrypted_secrets where name='oink_reconcile_token';
 if target is null or scheduler_token is null then raise exception 'Reconciliation Vault secrets missing'; end if;
 select net.http_post(url:=target||'/functions/v1/reconcile',
   headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||scheduler_token),
   body:='{}'::jsonb, timeout_milliseconds:=30000) into request_id;
 return request_id;
end $$;
revoke all on function public.dispatch_contribution_reconciliation() from public,anon,authenticated;
-- La activación cron es deliberadamente explícita tras probar la función:
-- select cron.schedule('oink-reconcile', '* * * * *', 'select public.dispatch_contribution_reconciliation()');
