-- Los proyectos históricos de prueba no se publican automáticamente.
alter table public.projects add column name text;
alter table public.projects add column description text;
alter table public.projects add column goal_lovelace bigint;
alter table public.projects add column created_at timestamptz not null default now();
alter table public.projects add constraint project_publication_fields check (
  (name is null and description is null and goal_lovelace is null) or
  (name is not null and description is not null and goal_lovelace is not null and length(name) between 1 and 100 and length(description) between 1 and 2000 and goal_lovelace between 1000000 and 1000000000000000)
);
