alter table public.contribution_transactions add column revision bigint not null default 0;

create function public.reconcile_contribution_v2(
 p_attempt uuid,p_hash text,p_action text,p_expected_revision bigint,
 p_block text,p_height bigint,p_outputs integer[],p_now timestamptz,p_next timestamptz
) returns boolean language plpgsql security definer set search_path='' as $$
declare current_row public.contribution_transactions%rowtype; inserted integer;
begin
 if p_now is null or p_next is null then raise exception 'Invalid schedule'; end if;
 select * into current_row from public.contribution_transactions
  where attempt_id=p_attempt and tx_hash=p_hash for update;
 if not found then
  if p_action<>'confirm' or p_expected_revision is not null then return false; end if;
  if p_height is null or p_height<0 then raise exception 'Invalid height'; end if;
  insert into public.contribution_transactions(attempt_id,tx_hash,status,next_check_at)
   values(p_attempt,p_hash,'pending',p_next) on conflict do nothing;
  get diagnostics inserted=row_count;
  if inserted=0 then return false; end if;
  select * into current_row from public.contribution_transactions where attempt_id=p_attempt and tx_hash=p_hash for update;
 elsif p_expected_revision is null or current_row.revision<>p_expected_revision then
  return false;
 end if;
 if p_action='confirm' then
  if p_height is null or p_height<0 then raise exception 'Invalid height'; end if;
  perform public.record_verified_contribution(p_attempt,p_hash,p_block,p_outputs,p_now);
  update public.contribution_transactions set block_hash=p_block,block_height=p_height,next_check_at=p_next,revision=revision+1
   where attempt_id=p_attempt and tx_hash=p_hash;
  return true;
 elsif p_action='reorganize' and current_row.status='confirmed' then
  update public.contribution_transactions set status='pending',next_check_at=p_next,revision=revision+1 where attempt_id=p_attempt and tx_hash=p_hash;
  update public.contribution_outputs set status='pending' where attempt_id=p_attempt and tx_hash=p_hash;
  return true;
 elsif p_action='expire' and current_row.status='pending' then
  update public.contribution_transactions set status='unconfirmed',next_check_at=p_next,revision=revision+1 where attempt_id=p_attempt and tx_hash=p_hash;
  update public.contribution_outputs set status='unconfirmed' where attempt_id=p_attempt and tx_hash=p_hash;
  return true;
 end if;
 return false;
end $$;
revoke all on function public.reconcile_contribution_v2(uuid,text,text,bigint,text,bigint,integer[],timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.reconcile_contribution_v2(uuid,text,text,bigint,text,bigint,integer[],timestamptz,timestamptz) to service_role;
