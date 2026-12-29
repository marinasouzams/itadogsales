-- ═══════════════════════════════════════════════════════════
-- Cadastro e edição de representantes
-- 1) Admin pode alterar qualquer perfil (meta, cidades, ativar/desativar não salvavam).
-- 2) Cadastro fechado: só entra usuário novo com convite feito por um admin, válido por 10 minutos.
--    A tela Configurações > Equipe faz o convite sozinha. Criar usuário direto pelo painel do
--    Supabase também exige o convite: insira antes uma linha em rep_invites.
-- ═══════════════════════════════════════════════════════════

create policy profiles_update_admin on public.profiles for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

create table public.rep_invites (
  email      text primary key check (email = lower(btrim(email)) and email <> ''),
  name       text not null check (btrim(name) <> ''),
  phone      text,
  region     text,
  territory  text[] not null default '{}',
  meta       numeric,
  created_at timestamptz not null default now()
);
-- Sem política nenhuma: só as funções abaixo leem e gravam
alter table public.rep_invites enable row level security;
revoke all on public.rep_invites from anon, authenticated;

create function public.invite_rep(p_email text, p_name text, p_phone text default null, p_region text default null, p_territory text[] default '{}', p_meta numeric default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Só o administrador pode cadastrar representantes' using errcode = '42501'; end if;
  insert into public.rep_invites (email, name, phone, region, territory, meta)
  values (lower(btrim(p_email)), btrim(p_name), p_phone, p_region, coalesce(p_territory, '{}'), p_meta)
  on conflict (email) do update set name = excluded.name, phone = excluded.phone, region = excluded.region,
    territory = excluded.territory, meta = excluded.meta, created_at = now();
end $$;
revoke execute on function public.invite_rep(text, text, text, text, text[], numeric) from public, anon;
grant execute on function public.invite_rep(text, text, text, text, text[], numeric) to authenticated;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v public.rep_invites;
begin
  delete from public.rep_invites where email = lower(new.email) and created_at > now() - interval '10 minutes' returning * into v;
  if v.email is null then raise exception 'Cadastro permitido só com convite do administrador'; end if;
  insert into public.profiles (id, name, email, role, phone, region, territory, meta)
  values (new.id, v.name, new.email, 'rep', v.phone, v.region, v.territory, v.meta);
  return new;
end $$;
