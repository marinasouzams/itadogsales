-- ═══════════════════════════════════════════════════════════
-- Avisos no celular (Web Push) — Etapa 2 das Vendas Online
-- - push_subscriptions: aparelhos que ativaram os avisos (cada usuário vê/gerencia os seus)
-- - Chaves VAPID no Vault ('push_vapid'), geradas pela função push-send na 1ª execução
-- ═══════════════════════════════════════════════════════════

create table public.push_subscriptions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  endpoint     text not null unique,
  p256dh       text not null,
  auth         text not null,
  device       text,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  last_error   text
);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
create policy push_subscriptions_own_select on public.push_subscriptions for select using (user_id = auth.uid());
create policy push_subscriptions_own_delete on public.push_subscriptions for delete using (user_id = auth.uid());

-- Grava (ou atualiza) o aparelho do usuário logado
create or replace function public.push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_device text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Não autorizado'; end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, p_device)
  on conflict (endpoint) do update
    set user_id = auth.uid(), p256dh = excluded.p256dh, auth = excluded.auth,
        device = coalesce(excluded.device, public.push_subscriptions.device), last_error = null;
end;
$$;
revoke all on function public.push_subscribe(text, text, text, text) from public, anon;
grant execute on function public.push_subscribe(text, text, text, text) to authenticated;

create or replace function public.push_unsubscribe(p_endpoint text)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;
revoke all on function public.push_unsubscribe(text) from public, anon;
grant execute on function public.push_unsubscribe(text) to authenticated;

-- Chaves VAPID (só o servidor lê a privada)
create or replace function public.push_vapid()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select decrypted_secret::jsonb from vault.decrypted_secrets where name = 'push_vapid';
$$;
revoke all on function public.push_vapid() from public, anon, authenticated;
grant execute on function public.push_vapid() to service_role;

create or replace function public.push_save_vapid(p_keys jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from vault.secrets where name = 'push_vapid') then
    perform vault.create_secret(p_keys::text, 'push_vapid', 'Chaves VAPID dos avisos no celular (Itadog Sales)');
  end if;
end;
$$;
revoke all on function public.push_save_vapid(jsonb) from public, anon, authenticated;
grant execute on function public.push_save_vapid(jsonb) to service_role;

-- Chave pública, usada pelo app para ativar os avisos
create or replace function public.push_vapid_public()
returns text
language sql
security definer
set search_path = ''
as $$
  select (decrypted_secret::jsonb)->>'publicKey' from vault.decrypted_secrets where name = 'push_vapid';
$$;
revoke all on function public.push_vapid_public() from public, anon;
grant execute on function public.push_vapid_public() to authenticated;
