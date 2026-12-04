-- Ejecutar periódicamente desde pg_cron con privilegios de administrador.
create function public.cleanup_expired_recovery_challenges()
returns integer language plpgsql security definer set search_path = '' as $$
declare deleted_count integer;
begin
  delete from public.edit_recovery_challenges where id in (
    select id from public.edit_recovery_challenges
    where expires_at <= clock_timestamp()
    order by expires_at limit 1000 for update skip locked
  );
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;
revoke all on function public.cleanup_expired_recovery_challenges() from public, anon, authenticated;
grant execute on function public.cleanup_expired_recovery_challenges() to service_role;
