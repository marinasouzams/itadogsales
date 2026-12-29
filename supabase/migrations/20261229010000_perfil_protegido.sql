-- ═══════════════════════════════════════════════════════════
-- Ninguém se torna administrador sozinho
-- 1) Quem não é admin só altera o próprio telefone e foto.
-- 2) Usuário novo nasce sempre como representante: o papel enviado no cadastro é ignorado.
-- Funções internas (service role) e o painel do Supabase não têm auth.uid() e continuam iguais.
-- ═══════════════════════════════════════════════════════════

create function public.protect_profile() returns trigger
language plpgsql set search_path = '' as $$
declare allowed public.profiles;
begin
  if auth.uid() is null or public.is_admin() then return new; end if;
  allowed := old;
  allowed.phone := new.phone;
  allowed.avatar_url := new.avatar_url;
  if new is distinct from allowed then
    raise exception 'Só o administrador pode alterar esses dados do perfil' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger protect_profile before update on public.profiles
  for each row execute function public.protect_profile();

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, name, email, role)
  values (new.id, coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)), new.email, 'rep')
  on conflict (id) do nothing;
  return new;
end $$;
