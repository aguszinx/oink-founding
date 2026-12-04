-- Supabase Cron debe estar habilitado para programar esta tarea.
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('oink-cleanup-recovery', '*/5 * * * *', 'select public.cleanup_expired_recovery_challenges()');
