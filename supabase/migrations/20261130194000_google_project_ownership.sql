-- Las credenciales históricas se mantienen para compatibilidad de esquema;
-- la función de proyectos solo autoriza mediante propietario autenticado.
alter table public.projects alter column edit_token_hash drop not null;
alter table public.projects add column owner_user_id uuid references auth.users(id) on delete restrict;
create index projects_owner_user_id_idx on public.projects(owner_user_id,created_at desc);
