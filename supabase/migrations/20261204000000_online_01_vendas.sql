-- ═══════════════════════════════════════════════════════════
-- Vendas Online — pedidos de marketplace (Mercado Livre etc.) lidos do Bling (somente leitura)
-- - online_stores: loja do Bling (loja.id) → nome do canal
-- - online_orders / online_order_items: espelho dos pedidos de marketplace
-- - Só admin lê. Itadog só grava campos locais: visto (seen_at) e enviado (shipped_at).
-- - Aviso de venda nova: Realtime (INSERT em online_orders) + selo no menu
-- ═══════════════════════════════════════════════════════════

create table public.online_stores (
  store_id   bigint primary key,           -- loja.id no Bling
  name       text not null,
  created_at timestamptz not null default now()
);
insert into public.online_stores (store_id, name) values (206306449, 'Mercado Livre')
on conflict (store_id) do nothing;

create table public.online_orders (
  bling_id            bigint primary key,
  number              text not null,                 -- número do pedido no Bling
  store_id            bigint,
  channel             text not null default 'Online', -- nome da loja (Mercado Livre…)
  marketplace_order   text,                          -- número do pedido no marketplace (numeroLoja)
  sale_date           date not null,
  expected_delivery   date,                          -- dataPrevista do Bling (entrega ao cliente)
  ship_by             date,                          -- prazo de despacho
  ship_by_source      text not null default 'estimado' check (ship_by_source in ('estimado', 'marketplace')),
  customer_name       text,
  customer_nickname   text,
  city                text,
  state               text,
  shipping_address    jsonb,
  shipping_service    text,
  tracking_code       text,
  total               numeric not null default 0,
  products_total      numeric not null default 0,
  discount            numeric not null default 0,
  buyer_freight       numeric not null default 0,    -- frete pago pelo comprador
  commission_fee      numeric not null default 0,    -- tarifa de venda do marketplace
  shipping_cost       numeric not null default 0,    -- custo de envio cobrado do vendedor
  net_amount          numeric not null default 0,    -- total − tarifa − custo de envio
  payment_method      text,
  payment_release     date,                          -- quando o marketplace libera o dinheiro
  status              text not null default 'ativo' check (status in ('ativo', 'cancelado')),
  bling_situacao_id   integer,
  bling_situacao      text,
  nfe_id              bigint,
  nfe_number          text,
  nfe_status          text,
  nfe_danfe_url       text,
  items_count         integer not null default 0,
  notes               text,
  shipped_at          timestamptz,                   -- marcado como enviado
  shipped_source      text check (shipped_source in ('manual', 'bling', 'marketplace')),
  seen_at             timestamptz,                   -- a administradora já viu o aviso
  detail_at           timestamptz,                   -- última leitura do detalhe no Bling
  synced_at           timestamptz not null default now(),
  created_at          timestamptz not null default now()
);
create index online_orders_date_idx on public.online_orders (sale_date desc);
create index online_orders_unseen_idx on public.online_orders (seen_at) where seen_at is null;

create table public.online_order_items (
  order_bling_id   bigint not null references public.online_orders(bling_id) on delete cascade,
  line             integer not null,
  product_bling_id bigint,
  product_id       text references public.products(id) on delete set null,
  code             text,
  description      text not null,
  unit             text,
  quantity         numeric not null default 0,
  unit_price       numeric not null default 0,
  discount         numeric not null default 0,
  total            numeric not null default 0,
  primary key (order_bling_id, line)
);
create index online_items_product_idx on public.online_order_items (product_bling_id);

alter table public.online_stores      enable row level security;
alter table public.online_orders      enable row level security;
alter table public.online_order_items enable row level security;
create policy online_stores_admin_select on public.online_stores      for select using (public.is_admin());
create policy online_orders_admin_select on public.online_orders      for select using (public.is_admin());
create policy online_items_admin_select  on public.online_order_items for select using (public.is_admin());

-- Marca avisos como vistos (todos ou os ids informados)
create or replace function public.online_mark_seen(p_ids bigint[] default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Não autorizado'; end if;
  update public.online_orders set seen_at = now()
   where seen_at is null and (p_ids is null or bling_id = any(p_ids));
end;
$$;
revoke all on function public.online_mark_seen(bigint[]) from public, anon;
grant execute on function public.online_mark_seen(bigint[]) to authenticated;

-- Marca/desmarca um pedido como enviado (campo só do Itadog; não altera o Bling)
create or replace function public.online_set_shipped(p_id bigint, p_shipped boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Não autorizado'; end if;
  update public.online_orders
     set shipped_at = case when p_shipped then now() else null end,
         shipped_source = case when p_shipped then 'manual' else null end
   where bling_id = p_id;
end;
$$;
revoke all on function public.online_set_shipped(bigint, boolean) from public, anon;
grant execute on function public.online_set_shipped(bigint, boolean) to authenticated;

-- Aviso em tempo real de venda nova (o Realtime respeita o RLS: só admin recebe)
alter publication supabase_realtime add table public.online_orders;

-- Webhook de pedido do Bling também atualiza as vendas online
create or replace function public.bling_webhook_run_due()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  for r in delete from public.bling_webhook_pending where due_at <= now() returning kind loop
    if r.kind = 'produtos' then
      perform public.bling_run_job('products_sync');
    elsif r.kind = 'pedidos' then
      perform public.bling_run_function('bling-nfe');
      perform public.bling_run_function('bling-atacado', '{"from":"2026-10-15"}'::jsonb);
      perform public.bling_run_function('bling-online');
    end if;
  end loop;
end;
$$;
revoke all on function public.bling_webhook_run_due() from public, anon, authenticated;

-- Rede de segurança: confere a cada 10 minutos
select cron.schedule('bling-online-pull', '5-59/10 * * * *', $$select public.bling_run_function('bling-online')$$);
