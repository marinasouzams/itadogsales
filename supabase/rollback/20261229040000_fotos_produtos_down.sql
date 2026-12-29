-- Volta a função anterior e tira só as fotos colocadas por esta migração
create or replace function public.catalog_save_family(p jsonb) returns text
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

update public.products set image_url = null where image_url like '/catalogo/fotos/%';
