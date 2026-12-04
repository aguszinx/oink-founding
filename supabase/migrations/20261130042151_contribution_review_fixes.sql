-- El token permanece en Vault; solo el backend con service_role puede leer su digest.
create function public.oink_scheduler_digest() returns text
language sql security definer set search_path='' as $$
 select encode(extensions.digest(decrypted_secret,'sha256'),'hex')
 from vault.decrypted_secrets where name='oink_reconcile_token' limit 1;
$$;
revoke all on function public.oink_scheduler_digest() from public,anon,authenticated;
grant execute on function public.oink_scheduler_digest() to service_role;
