-- Desfaz a central. Antes, esvazie o bucket "central" pelo painel do Supabase (o banco não apaga arquivos).
drop policy if exists central_files_select on storage.objects;
drop policy if exists central_files_insert on storage.objects;
drop policy if exists central_files_update on storage.objects;
drop policy if exists central_files_delete on storage.objects;
drop table if exists public.central_materials;
drop table if exists public.central_state;
drop table if exists public.central_access;
drop function if exists public.can_open_rep_area();
drop function if exists public.central_state_touch();
