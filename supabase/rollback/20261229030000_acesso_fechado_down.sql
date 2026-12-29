-- Volta às regras anteriores (com os dados abertos)
do $$ declare r record; begin
  for r in select tablename from pg_policies where schemaname = 'public' and policyname = 'somente_ativos' loop
    execute format('drop policy somente_ativos on public.%I', r.tablename);
  end loop;
  for r in select tablename, policyname from pg_policies
    where schemaname = 'public' and (tablename like 'production\_%' or tablename in ('seamstresses', 'seamstress_products')) loop
    execute format('alter policy %I on public.%I using (true) with check (true)', r.policyname, r.tablename);
  end loop;
end $$;
drop function if exists public.is_active_user();
create or replace function public.is_admin() returns boolean
language sql security definer as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
$$;
alter policy tasks_all on public.tasks to public;
alter policy task_comments_all on public.task_comments to public;
alter policy "Admin can see all notifications" on public.notifications to public;
