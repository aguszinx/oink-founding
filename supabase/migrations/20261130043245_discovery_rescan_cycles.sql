-- Solo agrega metadatos del cursor: no modifica proyectos ni aportes.
alter table public.oink_discovery_cursor add column cycle_start_page integer check(cycle_start_page>0);
create function public.save_discovery_cycle(p_lease uuid,p_page integer,p_anchor text,p_cutoff timestamptz,p_seek jsonb,p_cycle_start integer,p_release boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_page<1 or (p_cycle_start is not null and p_cycle_start<1) or (p_anchor is not null and p_anchor !~ '^[a-f0-9]{64}$') then raise exception 'Invalid cursor'; end if;
 update public.oink_discovery_cursor set next_page=p_page,anchor_hash=p_anchor,cutoff=p_cutoff,seek_state=p_seek,cycle_start_page=p_cycle_start,
  lease_id=case when p_release then null else lease_id end,
  lease_until=case when p_release then null else now()+interval '2 minutes' end
 where singleton and lease_id=p_lease and lease_until>now();
 return found;
end $$;
revoke all on function public.save_discovery_cycle(uuid,integer,text,timestamptz,jsonb,integer,boolean) from public,anon,authenticated;
grant execute on function public.save_discovery_cycle(uuid,integer,text,timestamptz,jsonb,integer,boolean) to service_role;
