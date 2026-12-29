-- ═══════════════════════════════════════════════════════════
-- Cada representante vê e altera só os próprios contatos do CRM, tarefas e notificações.
-- O admin continua vendo tudo. "somente_ativos" segue valendo por cima destas regras.
-- ═══════════════════════════════════════════════════════════

-- CRM: contato sem dono só aparece para o admin
alter policy prospects_select on public.prospects to authenticated
  using (rep_id = (select auth.uid()) or (select public.is_admin()));
alter policy prospects_update on public.prospects to authenticated
  using (rep_id = (select auth.uid()) or (select public.is_admin()))
  with check (rep_id = (select auth.uid()) or (select public.is_admin()));

-- Histórico: segue o dono do contato, mesmo quando foi o admin que registrou
alter policy prospect_followups_select on public.prospect_followups to authenticated
  using ((select public.is_admin()) or exists (
    select 1 from public.prospects p where p.id = prospect_id and p.rep_id = (select auth.uid())));
alter policy prospect_followups_insert on public.prospect_followups to authenticated
  with check ((select public.is_admin()) or (rep_id = (select auth.uid()) and exists (
    select 1 from public.prospects p where p.id = prospect_id and p.rep_id = (select auth.uid()))));

-- Tarefas: as que recebeu ou criou
alter policy tasks_all on public.tasks
  using ((select public.is_admin()) or (select auth.uid())::text in (assigned_to, created_by))
  with check ((select public.is_admin()) or (select auth.uid())::text in (assigned_to, created_by));

-- Comentários: de tarefas que a pessoa enxerga (a consulta a tasks já passa pela regra acima)
alter policy task_comments_all on public.task_comments
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy task_comments_select on public.task_comments for select to authenticated
  using (exists (select 1 from public.tasks t where t.id = task_id));
create policy task_comments_insert on public.task_comments for insert to authenticated
  with check (user_id = (select auth.uid())::text and exists (select 1 from public.tasks t where t.id = task_id));

-- Notificações: o representante gera avisos ao admin (novo cliente, novo pedido), mas só lê os dele
alter policy "Admin can see all notifications" on public.notifications
  using ((select public.is_admin()) or rep_id = (select auth.uid())::text)
  with check ((select public.is_admin()) or rep_id = (select auth.uid())::text);
create policy notifications_insert on public.notifications for insert to authenticated
  with check (rep_id is null or rep_id = (select auth.uid())::text);
