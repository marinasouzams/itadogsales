-- Volta ao cadastro aberto
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, name, email, role)
  values (new.id, coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)), new.email, 'rep')
  on conflict (id) do nothing;
  return new;
end $$;
drop function if exists public.invite_rep(text, text, text, text, text[], numeric);
drop table if exists public.rep_invites;
drop policy if exists profiles_update_admin on public.profiles;
