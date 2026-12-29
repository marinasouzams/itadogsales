-- Volta ao CRM, tarefas e notificações compartilhados entre quem tem login
alter policy prospects_select on public.prospects to public using (auth.role() = 'authenticated');
drop policy prospects_update on public.prospects;
create policy prospects_update on public.prospects for update using (auth.role() = 'authenticated');
alter policy prospect_followups_select on public.prospect_followups to public using (auth.role() = 'authenticated');
alter policy prospect_followups_insert on public.prospect_followups to public with check (rep_id = auth.uid() or public.is_admin());
drop policy task_comments_select on public.task_comments;
drop policy task_comments_insert on public.task_comments;
drop policy notifications_insert on public.notifications;
alter policy tasks_all on public.tasks using (true) with check (true);
alter policy task_comments_all on public.task_comments using (true) with check (true);
alter policy "Admin can see all notifications" on public.notifications using (true) with check (true);
