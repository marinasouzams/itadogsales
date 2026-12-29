-- ═══════════════════════════════════════════════════════════
-- Catálogo e tabela de valores gerados pelo sistema
-- - Um modelo (catalog_families) = 1 foto + vários produtos (tamanhos).
-- - O PREÇO nunca é copiado para cá: vem sempre de products na hora de gerar.
-- - Representante lê; só admin altera. Tabelas existentes não mudam.
-- ═══════════════════════════════════════════════════════════

create table public.catalog_categories (
  id          text primary key,
  name        text not null,
  description text,
  sort        integer not null default 0
);

create table public.catalog_families (
  id          text primary key default gen_random_uuid()::text,
  category_id text not null references public.catalog_categories(id),
  name        text not null check (btrim(name) <> ''),
  spec        text,                      -- ex.: Fita 15 mm
  size_hint   text,                      -- ex.: Raças pequenas e médias
  badge       text,                      -- selo vermelho, opcional
  photo_url   text,                      -- sem foto: sai só na tabela de valores
  sort        integer not null default 0,
  active      boolean not null default true,
  updated_at  timestamptz not null default now()
);

create table public.catalog_family_items (
  product_id text primary key references public.products(id) on delete cascade,  -- um produto só entra em um modelo
  family_id  text not null references public.catalog_families(id) on delete cascade,
  label      text not null,              -- tamanho mostrado: P, M, Nº 4…
  sort       integer not null default 0
);
create index catalog_family_items_family_idx on public.catalog_family_items (family_id);

create table public.catalog_kits (
  id               text primary key,
  name             text not null,
  discount_percent numeric not null default 0 check (discount_percent between 0 and 100),
  installment_days integer[] not null default '{}',
  sort             integer not null default 0,
  active           boolean not null default true
);

create table public.catalog_kit_items (
  kit_id     text not null references public.catalog_kits(id) on delete cascade,
  product_id text not null references public.products(id) on delete cascade,
  qty        integer not null check (qty > 0),
  sort       integer not null default 0,
  primary key (kit_id, product_id)
);

create table public.catalog_hidden_products (
  product_id text primary key references public.products(id) on delete cascade
);

create trigger catalog_families_updated_at before update on public.catalog_families
  for each row execute function public.set_updated_at();

-- Acesso
do $$ declare t text; begin
  foreach t in array array['catalog_categories','catalog_families','catalog_family_items','catalog_kits','catalog_kit_items','catalog_hidden_products'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (true)', t || '_select', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t || '_admin', t);
  end loop;
end $$;

-- Tudo que o catálogo precisa, numa leitura só (preços e modelos do mesmo instante).
-- Chamada por POST: o cache do app no celular guarda só GET, então o preço nunca vem de cache.
create function public.catalog_data() returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'generatedAt', now(),
    'products', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'code', p.code, 'name', p.name, 'price', p.price) order by p.code)
      from public.products p
      where p.active and not exists (select 1 from public.catalog_hidden_products h where h.product_id = p.id)), '[]'),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'description', c.description) order by c.sort, c.name)
      from public.catalog_categories c), '[]'),
    'families', coalesce((select jsonb_agg(jsonb_build_object(
        'id', f.id, 'categoryId', f.category_id, 'name', f.name, 'spec', f.spec, 'sizeHint', f.size_hint, 'badge', f.badge,
        'photoUrl', f.photo_url, 'sort', f.sort, 'active', f.active,
        'items', coalesce((select jsonb_agg(jsonb_build_object('productId', i.product_id, 'label', i.label) order by i.sort)
          from public.catalog_family_items i where i.family_id = f.id), '[]')) order by f.sort, f.name)
      from public.catalog_families f), '[]'),
    'kits', coalesce((select jsonb_agg(jsonb_build_object(
        'id', k.id, 'name', k.name, 'discountPercent', k.discount_percent, 'installmentDays', k.installment_days,
        'items', coalesce((select jsonb_agg(jsonb_build_object('productId', i.product_id, 'qty', i.qty) order by i.sort)
          from public.catalog_kit_items i where i.kit_id = k.id), '[]')) order by k.sort)
      from public.catalog_kits k where k.active), '[]'))
$$;

-- Salva o modelo e seus tamanhos juntos (ou tudo, ou nada). O RLS garante que só admin grava.
create function public.catalog_save_family(p jsonb) returns text
language plpgsql set search_path = '' as $$
declare v_id text := nullif(p->>'id', '');
begin
  if not public.is_admin() then raise exception 'Só o administrador pode alterar o catálogo'; end if;
  if v_id is null then
    insert into public.catalog_families (category_id, name, spec, size_hint, badge, photo_url, active, sort)
    values (p->>'categoryId', btrim(p->>'name'), nullif(btrim(p->>'spec'), ''), nullif(btrim(p->>'sizeHint'), ''), nullif(btrim(p->>'badge'), ''),
      nullif(p->>'photoUrl', ''), coalesce((p->>'active')::boolean, true),
      (select coalesce(max(sort), 0) + 1 from public.catalog_families where category_id = p->>'categoryId'))
    returning id into v_id;
  else
    update public.catalog_families set category_id = p->>'categoryId', name = btrim(p->>'name'), spec = nullif(btrim(p->>'spec'), ''),
      size_hint = nullif(btrim(p->>'sizeHint'), ''), badge = nullif(btrim(p->>'badge'), ''), photo_url = nullif(p->>'photoUrl', ''),
      active = coalesce((p->>'active')::boolean, true)
    where id = v_id;
    if not found then raise exception 'Modelo não encontrado'; end if;
  end if;
  delete from public.catalog_family_items where family_id = v_id;
  insert into public.catalog_family_items (family_id, product_id, label, sort)
  select v_id, e.v->>'productId', btrim(e.v->>'label'), e.n from jsonb_array_elements(p->'items') with ordinality e(v, n);
  return v_id;
end $$;

revoke execute on function public.catalog_data() from public, anon;
revoke execute on function public.catalog_save_family(jsonb) from public, anon;
grant execute on function public.catalog_data() to authenticated;
grant execute on function public.catalog_save_family(jsonb) to authenticated;

-- Fotos enviadas pela tela de Produtos > Catálogo
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('catalog-photos', 'catalog-photos', true, 5242880, '{image/jpeg}');
create policy catalog_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'catalog-photos' and public.is_admin());

-- ── Conteúdo inicial (catálogo aprovado em 29/12/2026) ──────

insert into public.catalog_categories (id, name, description, sort) values
  ('peitorais', 'Peitorais', 'Segurança e conforto no passeio. Modelos em nylon, poliéster e neoprene, do filhote ao cão de grande porte.', 1),
  ('coleiras', 'Coleiras', 'Nylon e poliéster, lisas ou estampadas, com fivela ou regulagem. Do filhote ao porte grande.', 2),
  ('couros', 'Couros', 'Coleiras de couro natural e pintado, em dez tamanhos.', 3),
  ('guias', 'Guias', 'Guias de corda em várias espessuras, com e sem mola, enforcadores e guias de fita em nylon e poliéster.', 4),
  ('gatos', 'Gatos', 'Coleira com elástico e peitoral feitos para gatos.', 5),
  ('camas', 'Camas & Almofadas', 'Conforto e descanso, do filhote ao cão de grande porte.', 6),
  ('vestuario', 'Vestuário & Mantas', 'Suéteres em toda a grade de tamanhos e mantas para os dias frios.', 7),
  ('seguranca', 'Segurança & Higiene', 'Cinto para o carro e tapete higiênico reutilizável.', 8);

insert into public.catalog_families (id, category_id, name, spec, size_hint, badge, photo_url, sort) values
  ('peitoral-pol-x-15', 'peitorais', 'Peitoral Poliéster em X', 'Fita 15 mm', 'Filhotes e raças pequenas', null, '/catalogo/fotos/peitoral-pol-x-15.jpg', 1),
  ('peitoral-pol-x-20', 'peitorais', 'Peitoral Poliéster em X', 'Fita 20 mm', 'Raças pequenas e médias', null, '/catalogo/fotos/peitoral-pol-x-20.jpg', 2),
  ('peitoral-pol-x-25', 'peitorais', 'Peitoral Poliéster em X', 'Fita 25 mm', 'Raças médias', null, '/catalogo/fotos/peitoral-pol-x-25.jpg', 3),
  ('peitoral-pol-x-40', 'peitorais', 'Peitoral Poliéster em X', 'Fita 40 mm', 'Raças grandes', null, '/catalogo/fotos/peitoral-pol-x-40.jpg', 4),
  ('peitoral-pol-trad', 'peitorais', 'Peitoral Poliéster', 'Fita 15 mm', 'Filhotes e raças pequenas', null, '/catalogo/fotos/peitoral-pol-trad.jpg', 5),
  ('peitoral-pol-duplo', 'peitorais', 'Peitoral Poliéster Duplo', 'Fita 20 e 25 mm', 'Raças pequenas a médias', null, '/catalogo/fotos/peitoral-pol-duplo.jpg', 6),
  ('peitoral-nylon-x', 'peitorais', 'Peitoral Nylon em X', 'Fita 15, 20 e 25 mm', 'Do filhote às raças médias', null, '/catalogo/fotos/peitoral-nylon-x.jpg', 7),
  ('peitoral-nylon-tubolar', 'peitorais', 'Peitoral Nylon Tubular', 'Fita 15 mm', 'Filhotes e raças pequenas', null, '/catalogo/fotos/peitoral-nylon-tubolar.jpg', 8),
  ('peitoral-nylon-duplo', 'peitorais', 'Peitoral Nylon Duplo', 'Fita 40 mm', 'Raças grandes', null, '/catalogo/fotos/peitoral-nylon-duplo.jpg', 9),
  ('peitoral-nylon-reforcado', 'peitorais', 'Peitoral Nylon Duplo Reforçado', null, null, null, '/catalogo/fotos/peitoral-nylon-reforcado.jpg', 10),
  ('peitoral-neoprene', 'peitorais', 'Peitoral Neoprene', 'Nylon e neoprene', null, null, '/catalogo/fotos/peitoral-neoprene.jpg', 11),
  ('coleira-nylon-dupla', 'coleiras', 'Coleira Nylon Dupla Costurada', null, null, null, '/catalogo/fotos/coleira-nylon-dupla.jpg', 1),
  ('coleira-nylon-tubolar', 'coleiras', 'Coleira Nylon Tubular', 'Fita 15 mm', null, null, '/catalogo/fotos/coleira-nylon-tubolar.jpg', 2),
  ('coleira-nylon-lisa', 'coleiras', 'Coleira Nylon Lisa', 'Fita 20 mm', null, null, '/catalogo/fotos/coleira-nylon-lisa.jpg', 3),
  ('coleira-regulavel', 'coleiras', 'Coleira Regulável Poliéster', 'Fita 15, 20 e 25 mm', null, null, '/catalogo/fotos/coleira-regulavel.jpg', 4),
  ('coleira-poliester', 'coleiras', 'Coleira Poliéster', 'Fita 15 mm', null, null, '/catalogo/fotos/coleira-poliester.jpg', 5),
  ('coleira-pol-dupla', 'coleiras', 'Coleira Poliéster Dupla', 'Fita 20, 25 e 30 mm', null, null, '/catalogo/fotos/coleira-pol-dupla.jpg', 6),
  ('couro-natural', 'couros', 'Coleira Couro Natural', null, null, null, '/catalogo/fotos/couro-natural.jpg', 1),
  ('couro-pintado', 'couros', 'Coleira Couro Pintado', null, null, null, '/catalogo/fotos/couro-pintado.jpg', 2),
  ('guia-corda-6', 'guias', 'Guia de Corda 6 mm', null, null, null, '/catalogo/fotos/guia-corda-6.jpg', 1),
  ('guia-corda-8', 'guias', 'Guia de Corda 8 mm', null, null, null, '/catalogo/fotos/guia-corda-8.jpg', 2),
  ('guia-corda-12', 'guias', 'Guia de Corda 12 mm', null, null, null, '/catalogo/fotos/guia-corda-12.jpg', 3),
  ('guia-corda-16', 'guias', 'Guia de Corda 16 mm', null, null, null, '/catalogo/fotos/guia-corda-16.jpg', 4),
  ('guia-corda-16-mola', 'guias', 'Guia de Corda 16 mm com Mola', null, null, null, '/catalogo/fotos/guia-corda-16-mola.jpg', 5),
  ('enforcador-16-argola', 'guias', 'Guia Enforcador 16 mm com Argola', null, null, null, '/catalogo/fotos/enforcador-16-argola.jpg', 6),
  ('enforcador-8', 'guias', 'Guia Enforcador 8 mm com Argola', null, null, null, '/catalogo/fotos/enforcador-8.jpg', 7),
  ('enforcador-16-mola', 'guias', 'Guia Enforcador 16 mm com Mola', null, null, null, '/catalogo/fotos/enforcador-16-mola.jpg', 8),
  ('guia-nylon-tubolar', 'guias', 'Guia Nylon Tubular', 'Fita 15 mm', null, null, '/catalogo/fotos/guia-nylon-tubolar.jpg', 9),
  ('guia-poliester', 'guias', 'Guia Poliéster', 'Fita 15 e 20 mm', null, null, '/catalogo/fotos/guia-poliester.jpg', 10),
  ('guia-pol-dupla', 'guias', 'Guia Poliéster Dupla', null, null, null, '/catalogo/fotos/guia-pol-dupla.jpg', 11),
  ('gato-coleira', 'gatos', 'Coleira Elástica para Gatos', 'Estampas variadas', null, null, '/catalogo/fotos/gato-coleira.jpg', 1),
  ('gato-peitoral', 'gatos', 'Peitoral Poliéster para Gatos', null, null, null, '/catalogo/fotos/gato-peitoral.jpg', 2),
  ('almofada', 'camas', 'Almofada com Silicone', 'Fundo impermeável · ultramacia', 'Estampas variadas', null, '/catalogo/fotos/almofada.jpg', 1),
  ('cama-ledy', 'camas', 'Cama Ledy', 'Fundo impermeável · ultramacia', 'Estampas variadas', null, '/catalogo/fotos/cama-ledy.jpg', 2),
  ('sueter', 'vestuario', 'Suéter Soft', 'Estampas variadas', null, '10 mil vendidos em 2026', '/catalogo/fotos/sueter.jpg', 1),
  ('manta', 'vestuario', 'Manta Pet', 'Estampas variadas', null, null, '/catalogo/fotos/manta.jpg', 2),
  ('cinto', 'seguranca', 'Cinto de Segurança Pet', 'Fita 25 mm · universal', 'Compatível com todos os carros', null, '/catalogo/fotos/cinto.jpg', 1),
  ('pipidog', 'seguranca', 'Tapete Higiênico Pipi Dog', 'Reutilizável · lavável', 'Fundo impermeável', null, '/catalogo/fotos/pipidog.jpg', 2);

insert into public.catalog_family_items (family_id, product_id, label, sort)
select v.f, p.id, v.l, v.s from (values
  ('peitoral-pol-x-15', '018', 'P', 1), ('peitoral-pol-x-15', '019', 'M', 2), ('peitoral-pol-x-15', '020', 'G', 3), ('peitoral-pol-x-20', '021', 'P', 1),
  ('peitoral-pol-x-20', '022', 'M', 2), ('peitoral-pol-x-20', '023', 'G', 3), ('peitoral-pol-x-25', '024', 'P', 1), ('peitoral-pol-x-25', '025', 'M', 2),
  ('peitoral-pol-x-25', '026', 'G', 3), ('peitoral-pol-x-40', '027', 'M', 1), ('peitoral-pol-x-40', '028', 'G', 2), ('peitoral-pol-trad', '9', 'Nº 00', 1),
  ('peitoral-pol-trad', '010', 'Nº 0', 2), ('peitoral-pol-trad', '011', 'Nº 1', 3), ('peitoral-pol-trad', '012', 'Nº 2', 4), ('peitoral-pol-trad', '013', 'Nº 3', 5),
  ('peitoral-pol-trad', '014', 'Nº 4', 6), ('peitoral-pol-duplo', '32', 'Nº 4 · fita 20', 1), ('peitoral-pol-duplo', '33', 'Nº 5 · fita 20', 2), ('peitoral-pol-duplo', '34', 'Nº 6 · fita 25', 3),
  ('peitoral-nylon-x', '015', 'P · fita 15', 1), ('peitoral-nylon-x', '016', 'M · fita 20', 2), ('peitoral-nylon-x', '017', 'G · fita 25', 3), ('peitoral-nylon-tubolar', '001', 'Nº 00', 1),
  ('peitoral-nylon-tubolar', '002', 'Nº 0', 2), ('peitoral-nylon-tubolar', '003', 'Nº 1', 3), ('peitoral-nylon-tubolar', '4', 'Nº 2', 4), ('peitoral-nylon-tubolar', '5', 'Nº 3', 5),
  ('peitoral-nylon-tubolar', '6', 'Nº 4', 6), ('peitoral-nylon-duplo', '029', 'M', 1), ('peitoral-nylon-duplo', '30', 'G', 2), ('peitoral-nylon-duplo', '31', 'GG', 3),
  ('peitoral-nylon-reforcado', '61', 'P', 1), ('peitoral-nylon-reforcado', '62', 'M', 2), ('peitoral-nylon-reforcado', '63', 'G', 3), ('peitoral-neoprene', '59', 'M', 1),
  ('peitoral-neoprene', '60', 'G', 2), ('coleira-nylon-dupla', '99', 'Nº 4', 1), ('coleira-nylon-dupla', '100', 'Nº 5', 2), ('coleira-nylon-dupla', '101', 'Nº 6', 3),
  ('coleira-nylon-dupla', '102', 'Nº 7', 4), ('coleira-nylon-dupla', '103', 'Nº 8', 5), ('coleira-nylon-dupla', '104', 'Nº 9', 6), ('coleira-nylon-dupla', '105', 'Nº 10', 7),
  ('coleira-nylon-dupla', '141', 'Nº 12', 8), ('coleira-nylon-tubolar', '84', 'Nº 00', 1), ('coleira-nylon-tubolar', '85', 'Nº 0', 2), ('coleira-nylon-tubolar', '86', 'Nº 1', 3),
  ('coleira-nylon-tubolar', '87', 'Nº 2', 4), ('coleira-nylon-tubolar', '88', 'Nº 3', 5), ('coleira-nylon-lisa', '89', 'Nº 4', 1), ('coleira-nylon-lisa', '90', 'Nº 5', 2),
  ('coleira-nylon-lisa', '91', 'Nº 6', 3), ('coleira-regulavel', '50', 'P · fita 15', 1), ('coleira-regulavel', '51', 'M · fita 20', 2), ('coleira-regulavel', '52', 'G · fita 25', 3),
  ('coleira-poliester', '92', 'Nº 00', 1), ('coleira-poliester', '93', 'Nº 0', 2), ('coleira-poliester', '94', 'Nº 1', 3), ('coleira-poliester', '95', 'Nº 2', 4),
  ('coleira-poliester', '96', 'Nº 3', 5), ('coleira-pol-dupla', '106', 'Nº 3 · fita 20', 1), ('coleira-pol-dupla', '107', 'Nº 4 · fita 20', 2), ('coleira-pol-dupla', '108', 'Nº 5 · fita 25', 3),
  ('coleira-pol-dupla', '109', 'Nº 6 · fita 25', 4), ('coleira-pol-dupla', '110', 'Nº 7 · fita 30', 5), ('couro-natural', '64', 'Nº 1', 1), ('couro-natural', '65', 'Nº 2', 2),
  ('couro-natural', '66', 'Nº 3', 3), ('couro-natural', '67', 'Nº 4', 4), ('couro-natural', '68', 'Nº 5', 5), ('couro-natural', '69', 'Nº 6', 6),
  ('couro-natural', '70', 'Nº 7', 7), ('couro-natural', '71', 'Nº 8', 8), ('couro-natural', '72', 'Nº 9', 9), ('couro-natural', '73', 'Nº 10', 10),
  ('couro-pintado', '74', 'Nº 1', 1), ('couro-pintado', '75', 'Nº 2', 2), ('couro-pintado', '76', 'Nº 3', 3), ('couro-pintado', '77', 'Nº 4', 4),
  ('couro-pintado', '78', 'Nº 5', 5), ('couro-pintado', '79', 'Nº 6', 6), ('couro-pintado', '80', 'Nº 7', 7), ('couro-pintado', '81', 'Nº 8', 8),
  ('couro-pintado', '82', 'Nº 9', 9), ('couro-pintado', '83', 'Nº 10', 10), ('guia-corda-6', '35', '1 metro', 1), ('guia-corda-8', '36', '1 metro', 1),
  ('guia-corda-12', '37', '60 cm', 1), ('guia-corda-12', '38', '1 metro', 2), ('guia-corda-16', '39', '40 cm', 1), ('guia-corda-16', '40', '60 cm', 2),
  ('guia-corda-16', '41', '1 metro', 3), ('guia-corda-16', '146', '1,5 metro', 4), ('guia-corda-16-mola', '42', '40 cm', 1), ('guia-corda-16-mola', '43', '60 cm', 2),
  ('guia-corda-16-mola', '44', '1 metro', 3), ('enforcador-16-argola', '47', '1,20 metro', 1), ('enforcador-8', '134', '1,20 metro', 1), ('enforcador-16-mola', '45', '40 cm', 1),
  ('enforcador-16-mola', '46', '60 cm', 2), ('guia-nylon-tubolar', '53', '1 metro', 1), ('guia-poliester', '54', '1 m · fita 15', 1), ('guia-poliester', '144', '1 m · fita 20', 2),
  ('guia-pol-dupla', '55', '60 cm', 1), ('guia-pol-dupla', '56', '1 metro', 2), ('gato-coleira', '97', 'Tamanho único', 1), ('gato-peitoral', '98', 'Tamanho único', 1),
  ('almofada', '111', 'P', 1), ('almofada', '112', 'M', 2), ('almofada', '113', 'G', 3), ('almofada', '114', 'GG', 4),
  ('almofada', '115', 'EG', 5), ('almofada', '116', 'EGGG', 6), ('cama-ledy', '117', 'P', 1), ('cama-ledy', '118', 'M', 2),
  ('cama-ledy', '119', 'G', 3), ('sueter', '120', '00', 1), ('sueter', '121', '0', 2), ('sueter', '122', '02', 3),
  ('sueter', '123', '04', 4), ('sueter', '124', '06', 5), ('sueter', '125', '08', 6), ('sueter', '126', '10', 7),
  ('sueter', '127', '12', 8), ('sueter', '128', '14', 9), ('sueter', '129', '16', 10), ('manta', '133', 'Tamanho único', 1),
  ('cinto', '57', 'Nylon', 1), ('cinto', '58', 'Poliéster', 2), ('pipidog', '131', 'Pequeno', 1), ('pipidog', '132', 'Grande', 2)
) as v(f, code, l, s) join public.products p on p.code = v.code;

insert into public.catalog_kits (id, name, discount_percent, installment_days, sort) values
  ('kit-entrada-01', 'Kit Entrada 01', 10, '{30,45,60}', 1),
  ('kit-entrada-02', 'Kit Entrada 02', 10, '{30,45,60}', 2);

insert into public.catalog_kit_items (kit_id, product_id, qty, sort)
select v.k, p.id, v.q, v.s from (values
  ('kit-entrada-01', '010', 2, 1), ('kit-entrada-01', '011', 2, 2), ('kit-entrada-01', '012', 2, 3), ('kit-entrada-01', '013', 2, 4),
  ('kit-entrada-01', '014', 2, 5), ('kit-entrada-01', '015', 1, 6), ('kit-entrada-01', '017', 1, 7), ('kit-entrada-01', '016', 1, 8),
  ('kit-entrada-01', '018', 1, 9), ('kit-entrada-01', '022', 1, 10), ('kit-entrada-01', '026', 1, 11), ('kit-entrada-01', '027', 1, 12),
  ('kit-entrada-01', '30', 1, 13), ('kit-entrada-01', '32', 1, 14), ('kit-entrada-01', '33', 1, 15), ('kit-entrada-01', '34', 1, 16),
  ('kit-entrada-01', '98', 2, 17), ('kit-entrada-01', '001', 2, 18), ('kit-entrada-01', '002', 2, 19), ('kit-entrada-01', '003', 2, 20),
  ('kit-entrada-01', '4', 2, 21), ('kit-entrada-01', '5', 2, 22), ('kit-entrada-01', '6', 2, 23), ('kit-entrada-01', '9', 2, 24),
  ('kit-entrada-01', '36', 1, 25), ('kit-entrada-01', '39', 1, 26), ('kit-entrada-01', '43', 1, 27), ('kit-entrada-01', '44', 1, 28),
  ('kit-entrada-01', '46', 1, 29), ('kit-entrada-01', '47', 1, 30), ('kit-entrada-01', '53', 2, 31), ('kit-entrada-01', '54', 2, 32),
  ('kit-entrada-01', '55', 1, 33), ('kit-entrada-01', '56', 1, 34), ('kit-entrada-01', '57', 2, 35), ('kit-entrada-01', '106', 2, 36),
  ('kit-entrada-01', '107', 2, 37), ('kit-entrada-01', '108', 2, 38), ('kit-entrada-01', '109', 2, 39), ('kit-entrada-01', '110', 2, 40),
  ('kit-entrada-01', '74', 2, 41), ('kit-entrada-01', '75', 2, 42), ('kit-entrada-01', '76', 2, 43), ('kit-entrada-01', '77', 2, 44),
  ('kit-entrada-01', '78', 2, 45), ('kit-entrada-01', '79', 2, 46), ('kit-entrada-01', '80', 2, 47), ('kit-entrada-01', '81', 2, 48),
  ('kit-entrada-01', '82', 2, 49), ('kit-entrada-01', '83', 2, 50), ('kit-entrada-01', '84', 2, 51), ('kit-entrada-01', '85', 2, 52),
  ('kit-entrada-01', '86', 2, 53), ('kit-entrada-01', '87', 2, 54), ('kit-entrada-01', '88', 2, 55), ('kit-entrada-01', '89', 2, 56),
  ('kit-entrada-01', '90', 2, 57), ('kit-entrada-01', '91', 2, 58), ('kit-entrada-01', '97', 10, 59), ('kit-entrada-02', '010', 2, 1),
  ('kit-entrada-02', '011', 2, 2), ('kit-entrada-02', '012', 2, 3), ('kit-entrada-02', '013', 2, 4), ('kit-entrada-02', '014', 2, 5),
  ('kit-entrada-02', '015', 1, 6), ('kit-entrada-02', '017', 1, 7), ('kit-entrada-02', '016', 1, 8), ('kit-entrada-02', '018', 1, 9),
  ('kit-entrada-02', '022', 1, 10), ('kit-entrada-02', '026', 1, 11), ('kit-entrada-02', '027', 1, 12), ('kit-entrada-02', '30', 1, 13),
  ('kit-entrada-02', '32', 1, 14), ('kit-entrada-02', '33', 1, 15), ('kit-entrada-02', '34', 1, 16), ('kit-entrada-02', '98', 2, 17),
  ('kit-entrada-02', '001', 2, 18), ('kit-entrada-02', '002', 2, 19), ('kit-entrada-02', '003', 2, 20), ('kit-entrada-02', '4', 2, 21),
  ('kit-entrada-02', '5', 2, 22), ('kit-entrada-02', '6', 2, 23), ('kit-entrada-02', '9', 2, 24), ('kit-entrada-02', '36', 1, 25),
  ('kit-entrada-02', '39', 1, 26), ('kit-entrada-02', '43', 1, 27), ('kit-entrada-02', '44', 1, 28), ('kit-entrada-02', '46', 1, 29),
  ('kit-entrada-02', '47', 1, 30), ('kit-entrada-02', '53', 2, 31), ('kit-entrada-02', '54', 2, 32), ('kit-entrada-02', '55', 1, 33),
  ('kit-entrada-02', '56', 1, 34), ('kit-entrada-02', '57', 2, 35), ('kit-entrada-02', '106', 2, 36), ('kit-entrada-02', '107', 2, 37),
  ('kit-entrada-02', '108', 2, 38), ('kit-entrada-02', '109', 2, 39), ('kit-entrada-02', '110', 2, 40), ('kit-entrada-02', '74', 2, 41),
  ('kit-entrada-02', '75', 2, 42), ('kit-entrada-02', '76', 2, 43), ('kit-entrada-02', '77', 2, 44), ('kit-entrada-02', '78', 2, 45),
  ('kit-entrada-02', '79', 2, 46), ('kit-entrada-02', '80', 2, 47), ('kit-entrada-02', '81', 2, 48), ('kit-entrada-02', '82', 2, 49),
  ('kit-entrada-02', '83', 2, 50), ('kit-entrada-02', '84', 2, 51), ('kit-entrada-02', '85', 2, 52), ('kit-entrada-02', '86', 2, 53),
  ('kit-entrada-02', '87', 2, 54), ('kit-entrada-02', '88', 2, 55), ('kit-entrada-02', '89', 2, 56), ('kit-entrada-02', '90', 2, 57),
  ('kit-entrada-02', '91', 2, 58), ('kit-entrada-02', '97', 10, 59), ('kit-entrada-02', '133', 3, 60), ('kit-entrada-02', '131', 2, 61),
  ('kit-entrada-02', '132', 2, 62), ('kit-entrada-02', '117', 1, 63), ('kit-entrada-02', '118', 1, 64), ('kit-entrada-02', '119', 1, 65),
  ('kit-entrada-02', '112', 1, 66), ('kit-entrada-02', '113', 1, 67), ('kit-entrada-02', '115', 1, 68), ('kit-entrada-02', '116', 1, 69)
) as v(k, code, q, s) join public.products p on p.code = v.code;

-- Fora do catálogo e da tabela: Suporte Cachorrinho e kit de mantas 10+1
insert into public.catalog_hidden_products (product_id)
select id from public.products where code in ('0001', '130');

-- Se algum código não existir mais, nada é aplicado
do $$ begin
  if (select count(*) from public.catalog_family_items) <> 132 or (select count(*) from public.catalog_kit_items) <> 128 then
    raise exception 'Catálogo: há código de produto que não foi encontrado';
  end if;
end $$;
