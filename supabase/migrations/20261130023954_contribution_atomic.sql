-- Solo el verificador de confianza puede acreditar salidas comprobadas en Preprod.
create function public.record_verified_contribution(
  p_attempt uuid, p_hash text, p_block_hash text, p_outputs integer[], p_checked_at timestamptz
) returns void language plpgsql security definer set search_path = '' as $$
declare v_output_index integer;
begin
  if p_hash !~ '^[a-f0-9]{64}$' or p_block_hash !~ '^[a-f0-9]{64}$'
     or p_checked_at is null or coalesce(array_length(p_outputs, 1), 0) = 0
     or exists (select 1 from unnest(p_outputs) as x where x is null or x < 0) then
    raise exception 'Invalid verified contribution';
  end if;
  insert into public.contribution_transactions(attempt_id, tx_hash, status, confirmed_at, next_check_at)
  values (p_attempt, p_hash, 'confirmed', p_checked_at, p_checked_at + interval '1 minute')
  on conflict (attempt_id, tx_hash) do update set
    status = 'confirmed', confirmed_at = coalesce(public.contribution_transactions.confirmed_at, excluded.confirmed_at),
    next_check_at = excluded.next_check_at;
  foreach v_output_index in array p_outputs loop
    insert into public.contribution_outputs(tx_hash, output_index, attempt_id, status, block_hash)
    values (p_hash, v_output_index, p_attempt, 'confirmed', p_block_hash)
    on conflict (tx_hash, output_index) do update set status = 'confirmed', block_hash = excluded.block_hash
      where public.contribution_outputs.attempt_id = excluded.attempt_id;
    if not found then raise exception 'Output already belongs to another attempt'; end if;
  end loop;
end $$;
revoke all on function public.record_verified_contribution(uuid,text,text,integer[],timestamptz) from public, anon, authenticated;
grant execute on function public.record_verified_contribution(uuid,text,text,integer[],timestamptz) to service_role;
