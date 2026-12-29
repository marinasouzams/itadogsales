-- ═══════════════════════════════════════════════════════════
-- Central: páginas e arquivos internos com login
-- As páginas ficam no bucket privado "central", nunca no código:
--   admin/  só administrador
--   rep/    administrador e representantes liberados em central_access
-- central_state guarda o que é marcado e preenchido nas páginas.
-- ═══════════════════════════════════════════════════════════

create table public.central_access (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.central_state (
  page text not null check (length(page) <= 60),
  owner text not null check (length(owner) <= 60),      -- 'empresa' ou o id do representante
  data jsonb not null default '{}'::jsonb check (length(data::text) <= 1000000),
  updated_at timestamptz not null default now(),
  primary key (page, owner)
);

create table public.central_materials (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(title) between 1 and 120),
  note text not null default '' check (length(note) <= 300),
  audience text not null check (audience in ('admin', 'rep')),
  link text check (link ~* '^https?://'),
  file_path text,
  created_at timestamptz not null default now(),
  check (num_nonnulls(link, file_path) = 1),
  -- Arquivo do representante precisa estar na pasta dele, e o interno fora dela
  check (file_path is null or file_path like audience || '/%')
);

create function public.can_open_rep_area() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or (
    public.is_active_user() and exists (select 1 from public.central_access where user_id = auth.uid())
  )
$$;
revoke execute on function public.can_open_rep_area() from public, anon;
grant execute on function public.can_open_rep_area() to authenticated;

-- Cada gravação ganha um horário novo: é assim que o app percebe mudança feita em outro aparelho
create function public.central_state_touch() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := clock_timestamp(); return new; end $$;
create trigger central_state_touch before insert or update on public.central_state
  for each row execute function public.central_state_touch();

alter table public.central_access enable row level security;
alter table public.central_state enable row level security;
alter table public.central_materials enable row level security;
revoke all on public.central_access, public.central_state, public.central_materials from anon;

create policy somente_ativos on public.central_access as restrictive for all to authenticated
  using ((select public.is_active_user())) with check ((select public.is_active_user()));
create policy somente_ativos on public.central_state as restrictive for all to authenticated
  using ((select public.is_active_user())) with check ((select public.is_active_user()));
create policy somente_ativos on public.central_materials as restrictive for all to authenticated
  using ((select public.is_active_user())) with check ((select public.is_active_user()));

create policy central_access_select on public.central_access for select to authenticated
  using ((select public.is_admin()) or user_id = (select auth.uid()));
create policy central_access_insert on public.central_access for insert to authenticated
  with check ((select public.is_admin()));
create policy central_access_delete on public.central_access for delete to authenticated
  using ((select public.is_admin()));

create policy central_state_all on public.central_state for all to authenticated
  using ((select public.is_admin()) or (owner = (select auth.uid())::text and (select public.can_open_rep_area())))
  with check ((select public.is_admin()) or (owner = (select auth.uid())::text and page = 'area' and (select public.can_open_rep_area())));

create policy central_materials_select on public.central_materials for select to authenticated
  using ((select public.is_admin()) or (audience = 'rep' and (select public.can_open_rep_area())));
create policy central_materials_insert on public.central_materials for insert to authenticated
  with check ((select public.is_admin()));
create policy central_materials_delete on public.central_materials for delete to authenticated
  using ((select public.is_admin()));

insert into storage.buckets (id, name, public, file_size_limit) values ('central', 'central', false, 26214400);

create policy central_files_select on storage.objects for select to authenticated
  using (bucket_id = 'central' and ((select public.is_admin()) or (name like 'rep/%' and (select public.can_open_rep_area()))));
create policy central_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'central' and (select public.is_admin()));
create policy central_files_update on storage.objects for update to authenticated
  using (bucket_id = 'central' and (select public.is_admin())) with check (bucket_id = 'central' and (select public.is_admin()));
create policy central_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'central' and (select public.is_admin()));
