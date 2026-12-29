-- Volta ao comportamento anterior (com a falha: qualquer usuário consegue virar admin)
drop trigger if exists protect_profile on public.profiles;
drop function if exists public.protect_profile();
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer as $$
begin
  insert into public.profiles (id, name, email, role)
  values (new.id, coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)), new.email,
    coalesce((new.raw_user_meta_data->>'role')::user_role, 'rep'))
  on conflict (id) do nothing;
  return new;
end $$;
