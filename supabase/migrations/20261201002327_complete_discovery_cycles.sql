-- Tracking metadata only: do not alter projects, transaction statuses or outputs.
alter table public.contribution_attempts add column discovery_done_at timestamptz, add column discovery_cycle_id uuid;
create index contribution_attempts_discovery_open_idx on public.contribution_attempts (created_at, id) where discovery_done_at is null;
alter table public.oink_discovery_cursor add column cycle_started_at timestamptz, add column cycle_id uuid, add column scan_state jsonb;

-- A newly started cycle must begin from its time boundary. Older checkpoints
-- do not prove coverage for the new set of unfinished attempts.
create function public.start_discovery_cycle(p_lease uuid) returns setof public.oink_discovery_cursor
language plpgsql security definer set search_path='' as $$
declare current_cycle uuid; started timestamptz;
begin
 select cycle_id,cycle_started_at into current_cycle,started from public.oink_discovery_cursor
 where singleton and lease_id=p_lease and lease_until>clock_timestamp() for update;
 if not found then return; end if;
 if started is null then
  started:=clock_timestamp(); current_cycle:=gen_random_uuid();
  update public.oink_discovery_cursor set next_page=1,anchor_hash=null,cutoff=null,
   seek_state=null,cycle_start_page=null,scan_state=null,cycle_started_at=started,cycle_id=current_cycle
  where singleton;
  update public.contribution_attempts set discovery_cycle_id=current_cycle
  where discovery_done_at is null and search_until<=started;
 end if;
 return query select * from public.oink_discovery_cursor where singleton;
end $$;

-- Persist both the page checkpoint and the rolling comparison state atomically.
create function public.save_discovery_progress(p_lease uuid,p_page integer,p_anchor text,p_cutoff timestamptz,p_seek jsonb,p_cycle_start integer,p_scan_state jsonb,p_release boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_page<1 or (p_cycle_start is not null and p_cycle_start<1) or (p_anchor is not null and p_anchor !~ '^[a-f0-9]{64}$') then raise exception 'Invalid cursor'; end if;
 update public.oink_discovery_cursor set next_page=p_page,anchor_hash=p_anchor,cutoff=p_cutoff,seek_state=p_seek,cycle_start_page=p_cycle_start,scan_state=p_scan_state,
  lease_id=case when p_release then null else lease_id end,
  lease_until=case when p_release then null else now()+interval '2 minutes' end
 where singleton and lease_id=p_lease and lease_until>now();
 return found;
end $$;
revoke all on function public.save_discovery_progress(uuid,integer,text,timestamptz,jsonb,integer,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.save_discovery_progress(uuid,integer,text,timestamptz,jsonb,integer,jsonb,boolean) to service_role;

-- Mark only the exact attempts loaded for this pass and already past their
-- deadline at its start. A failed or abandoned cycle never calls this function.
create function public.finish_discovery_cycle(p_lease uuid,p_attempts uuid[]) returns boolean
language plpgsql security definer set search_path='' as $$
declare started timestamptz; current_cycle uuid;
begin
 select cycle_started_at,cycle_id into started,current_cycle from public.oink_discovery_cursor
 where singleton and lease_id=p_lease and lease_until>clock_timestamp() for update;
 if not found or started is null then return false; end if;
 update public.contribution_attempts set discovery_done_at=clock_timestamp()
 where id=any(p_attempts) and discovery_done_at is null and search_until<=started and discovery_cycle_id=current_cycle;
 update public.oink_discovery_cursor set cycle_started_at=null,cycle_id=null
 where singleton and lease_id=p_lease and lease_until>clock_timestamp();
 if not found then raise exception 'Discovery lease expired'; end if;
 return true;
end $$;
revoke all on function public.start_discovery_cycle(uuid),public.finish_discovery_cycle(uuid,uuid[]) from public,anon,authenticated;
grant execute on function public.start_discovery_cycle(uuid),public.finish_discovery_cycle(uuid,uuid[]) to service_role;

create or replace function public.dispatch_contribution_reconciliation() returns bigint
language plpgsql security definer set search_path='' as $$
declare target text; scheduler_token text; request_id bigint;
begin
 if not exists (select 1 from public.contribution_attempts where discovery_done_at is null)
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
