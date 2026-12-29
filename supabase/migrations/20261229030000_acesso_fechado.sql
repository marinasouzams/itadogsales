-- ═══════════════════════════════════════════════════════════
-- Fecha dados que estavam abertos e bloqueia usuário desativado
-- 1) Tarefas, comentários e notificações: só com login.
-- 2) Produção e costureiras: só admin.
-- 3) Perfil inativo não lê nem grava nada, e admin inativo deixa de ser admin.
--    Tabela nova precisa receber também a política "somente_ativos".
-- Funções internas (service role), cron e gatilhos do Bling não passam por estas regras.
-- ═══════════════════════════════════════════════════════════

alter policy tasks_all on public.tasks to authenticated;
alter policy task_comments_all on public.task_comments to authenticated;
alter policy "Admin can see all notifications" on public.notifications to authenticated;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin' and active)
$$;

create function public.is_active_user() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and active)
$$;
revoke execute on function public.is_active_user() from public, anon;
grant execute on function public.is_active_user() to authenticated;

do $$ declare r record; begin
  for r in select tablename, policyname from pg_policies
    where schemaname = 'public' and (tablename like 'production\_%' or tablename in ('seamstresses', 'seamstress_products')) loop
    execute format('alter policy %I on public.%I to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))', r.policyname, r.tablename);
  end loop;

  -- Restritiva: soma-se às regras de cada tabela, não substitui. O perfil próprio continua legível
  -- para o app conseguir avisar que o acesso foi desativado.
  for r in select c.relname from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relrowsecurity and c.relname <> 'profiles' loop
    execute format('create policy somente_ativos on public.%I as restrictive for all to authenticated using ((select public.is_active_user())) with check ((select public.is_active_user()))', r.relname);
  end loop;
end $$;
create policy somente_ativos on public.profiles as restrictive for update to authenticated
  using ((select public.is_active_user()));
