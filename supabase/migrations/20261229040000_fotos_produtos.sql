-- ═══════════════════════════════════════════════════════════
-- Fotos dos produtos: cada tamanho recebe a foto do seu modelo no catálogo
-- e passa a acompanhar quando a foto do modelo é trocada.
-- ═══════════════════════════════════════════════════════════

create or replace function public.catalog_save_family(p jsonb) returns text
language plpgsql set search_path = '' as $$
declare v_id text := nullif(p->>'id', ''); v_old text; v_photo text := nullif(p->>'photoUrl', '');
begin
  if not public.is_admin() then raise exception 'Só o administrador pode alterar o catálogo'; end if;
  if v_id is null then
    insert into public.catalog_families (category_id, name, spec, size_hint, badge, photo_url, active, sort)
    values (p->>'categoryId', btrim(p->>'name'), nullif(btrim(p->>'spec'), ''), nullif(btrim(p->>'sizeHint'), ''), nullif(btrim(p->>'badge'), ''),
      nullif(p->>'photoUrl', ''), coalesce((p->>'active')::boolean, true),
      (select coalesce(max(sort), 0) + 1 from public.catalog_families where category_id = p->>'categoryId'))
    returning id into v_id;
  else
    select photo_url into v_old from public.catalog_families where id = v_id;
    update public.catalog_families set category_id = p->>'categoryId', name = btrim(p->>'name'), spec = nullif(btrim(p->>'spec'), ''),
      size_hint = nullif(btrim(p->>'sizeHint'), ''), badge = nullif(btrim(p->>'badge'), ''), photo_url = nullif(p->>'photoUrl', ''),
      active = coalesce((p->>'active')::boolean, true)
    where id = v_id;
    if not found then raise exception 'Modelo não encontrado'; end if;
  end if;
  delete from public.catalog_family_items where family_id = v_id;
  insert into public.catalog_family_items (family_id, product_id, label, sort)
  select v_id, e.v->>'productId', btrim(e.v->>'label'), e.n from jsonb_array_elements(p->'items') with ordinality e(v, n);
  -- Produto sem foto, ou que usava a foto anterior do modelo, acompanha a foto nova.
  -- Produto com foto própria não muda.
  if v_photo is not null then
    update public.products set image_url = v_photo
    where id in (select product_id from public.catalog_family_items where family_id = v_id)
      and (coalesce(image_url, '') = '' or image_url = v_old) and image_url is distinct from v_photo;
  end if;
  return v_id;
end $$;

update public.products p set image_url = f.photo_url
from public.catalog_family_items i join public.catalog_families f on f.id = i.family_id
where i.product_id = p.id and f.photo_url is not null and coalesce(p.image_url, '') = '';

-- Kit de mantas 10+1: mesma foto da manta
update public.products set image_url = (select photo_url from public.catalog_families where id = 'manta')
where code = '130' and coalesce(image_url, '') = '';
