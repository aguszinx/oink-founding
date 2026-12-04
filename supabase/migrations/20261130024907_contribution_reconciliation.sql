alter table public.contribution_transactions add column block_hash text, add column block_height bigint;

create function public.reconcile_contribution(
 p_attempt uuid, p_hash text, p_action text, p_expected_block text,
 p_block text, p_height bigint, p_outputs integer[], p_now timestamptz, p_next timestamptz
) returns boolean language plpgsql security definer set search_path='' as $$
declare changed integer;
begin
 if p_now is null or p_next is null then raise exception 'Invalid schedule'; end if;
 if p_action='confirm' then
  if p_height is null or p_height < 0 then raise exception 'Invalid height'; end if;
  perform public.record_verified_contribution(p_attempt,p_hash,p_block,p_outputs,p_now);
  update public.contribution_transactions set block_hash=p_block, block_height=p_height, next_check_at=p_next
   where attempt_id=p_attempt and tx_hash=p_hash;
  return true;
 elsif p_action in ('reorganize','expire') then
  update public.contribution_transactions set
   status=case when p_action='expire' then 'unconfirmed' else 'pending' end,
   next_check_at=p_next
   where attempt_id=p_attempt and tx_hash=p_hash
    and ((p_action='reorganize' and status='confirmed' and block_hash=p_expected_block)
      or (p_action='expire' and status='pending'));
  get diagnostics changed = row_count;
  if changed=0 then return false; end if;
  update public.contribution_outputs set status=case when p_action='expire' then 'unconfirmed' else 'pending' end
   where attempt_id=p_attempt and tx_hash=p_hash;
  return true;
 end if;
 raise exception 'Invalid action';
end $$;
revoke all on function public.reconcile_contribution(uuid,text,text,text,text,bigint,integer[],timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.reconcile_contribution(uuid,text,text,text,text,bigint,integer[],timestamptz,timestamptz) to service_role;
