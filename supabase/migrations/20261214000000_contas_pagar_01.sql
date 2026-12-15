-- ═══════════════════════════════════════════════════════════
-- Contas a Pagar
-- - payables: espelho das contas a pagar do Bling (fonte oficial), a partir de 01/11/2026.
--   O Itadog só lê: contas são criadas e baixadas no Bling. Atualiza pela função bling-payables.
-- - payables_history: contas de jan/2025 a out/2026 vindas da planilha FINANCEIRO, só para consulta.
--   Os dados são carregados fora do repositório (são privados).
-- - Só admin lê. Tabelas existentes não mudam.
-- ═══════════════════════════════════════════════════════════

create table public.payables (
  bling_id        bigint primary key,
  due_date        date not null,                -- vencimento
  original_due    date,                         -- vencimento original
  issue_date      date,                         -- emissão
  competence      date,
  amount          numeric not null default 0,   -- valor do documento
  balance         numeric not null default 0,   -- saldo em aberto
  situacao        smallint not null,            -- 1 aberto, 2 pago, 3 parcial, 4 devolvido, 5 cancelado
  supplier_id     bigint,
  supplier_name   text,
  category_id     bigint,
  category_name   text,
  group_key       text not null default 'itadog' check (group_key in ('itadog', 'familia', 'planeta', 'transf')),
  notes           text,                         -- histórico
  document_number text,
  account_id      bigint,                       -- portador (conta contábil)
  detail_at       timestamptz,                  -- última leitura do detalhe no Bling
  synced_at       timestamptz not null default now()
);
create index payables_due_idx on public.payables (due_date);

create table public.payables_history (
  id            bigint generated always as identity primary key,
  due_date      date not null,
  supplier_name text not null,
  original_text text,                           -- como estava escrito na planilha
  category_name text not null,
  cost_type     text,                           -- Fixo / Variável / Eventual
  group_key     text not null default 'itadog' check (group_key in ('itadog', 'familia', 'planeta', 'transf')),
  amount        numeric not null
);
create index payables_history_due_idx on public.payables_history (due_date);

alter table public.payables         enable row level security;
alter table public.payables_history enable row level security;
create policy payables_admin_select         on public.payables         for select using (public.is_admin());
create policy payables_history_admin_select on public.payables_history for select using (public.is_admin());

-- Confere o Bling a cada 15 minutos
select cron.schedule('bling-payables-pull', '7-59/15 * * * *', $$select public.bling_run_function('bling-payables')$$);
