-- Aún no se expone ningún acceso directo a estas tablas.
create table public.contribution_attempts (
 id uuid primary key default gen_random_uuid(),
 project_id uuid not null references public.projects(id),
 requester_user_id uuid not null,
 reference text not null unique check (reference ~ '^oink:[a-f0-9]{32}$'),
 display_name text check (display_name is null or length(display_name) between 1 and 80),
 created_at timestamptz not null default now(),
 search_until timestamptz not null default now()+interval '24 hours'
);
create table public.contribution_transactions (
 attempt_id uuid not null references public.contribution_attempts(id),
 tx_hash text not null check (tx_hash ~ '^[a-f0-9]{64}$'),
 status text not null check(status in ('pending','confirmed','unconfirmed')),
 first_seen_at timestamptz not null default now(),
 confirmed_at timestamptz,
 next_check_at timestamptz not null default now(),
 primary key (attempt_id,tx_hash)
);
create table public.contribution_outputs (
 tx_hash text not null check (tx_hash ~ '^[a-f0-9]{64}$'),
 output_index integer not null check(output_index>=0),
 attempt_id uuid not null,
 status text not null check(status in ('pending','confirmed','unconfirmed')),
 block_hash text,
 primary key (tx_hash,output_index),
 foreign key (attempt_id,tx_hash) references public.contribution_transactions(attempt_id,tx_hash)
);
create index contribution_attempts_active_idx on public.contribution_attempts(search_until);
create index contribution_transactions_check_idx on public.contribution_transactions(next_check_at);
alter table public.contribution_attempts enable row level security;
alter table public.contribution_transactions enable row level security;
alter table public.contribution_outputs enable row level security;
revoke all on public.contribution_attempts,public.contribution_transactions,public.contribution_outputs from public,anon,authenticated;
grant select,insert,update on public.contribution_attempts,public.contribution_transactions,public.contribution_outputs to service_role;
