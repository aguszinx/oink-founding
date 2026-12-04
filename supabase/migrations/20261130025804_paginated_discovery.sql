create table public.oink_discovery_cursor (
 singleton boolean primary key default true check(singleton),
 next_page integer not null default 1 check(next_page>0),
 anchor_hash text,
 cutoff timestamptz,
 lease_id uuid,
 lease_until timestamptz
);
insert into public.oink_discovery_cursor(singleton) values(true);
alter table public.oink_discovery_cursor enable row level security;
revoke all on public.oink_discovery_cursor from public,anon,authenticated;
grant select,update on public.oink_discovery_cursor to service_role;

create function public.claim_discovery_cursor(p_lease uuid) returns setof public.oink_discovery_cursor
language sql security definer set search_path='' as $$
 update public.oink_discovery_cursor set lease_id=p_lease,lease_until=now()+interval '2 minutes'
 where singleton and (lease_until is null or lease_until<now()) returning *;
$$;
create function public.save_discovery_cursor(p_lease uuid,p_page integer,p_anchor text,p_cutoff timestamptz,p_release boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_page<1 or (p_anchor is not null and p_anchor !~ '^[a-f0-9]{64}$') then raise exception 'Invalid cursor'; end if;
 update public.oink_discovery_cursor set next_page=p_page,anchor_hash=p_anchor,cutoff=p_cutoff,
  lease_id=case when p_release then null else lease_id end,
  lease_until=case when p_release then null else now()+interval '2 minutes' end
 where singleton and lease_id=p_lease and lease_until>now();
 return found;
end $$;
revoke all on function public.claim_discovery_cursor(uuid), public.save_discovery_cursor(uuid,integer,text,timestamptz,boolean) from public,anon,authenticated;
grant execute on function public.claim_discovery_cursor(uuid), public.save_discovery_cursor(uuid,integer,text,timestamptz,boolean) to service_role;
