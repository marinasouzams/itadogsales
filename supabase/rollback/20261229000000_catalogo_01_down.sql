-- Desfaz catalogo_01. O bucket catalog-photos só pode ser apagado vazio (pelo painel do Supabase).
drop policy if exists catalog_photos_insert on storage.objects;
drop function if exists public.catalog_save_family(jsonb);
drop function if exists public.catalog_data();
drop table if exists public.catalog_hidden_products, public.catalog_kit_items, public.catalog_kits,
  public.catalog_family_items, public.catalog_families, public.catalog_categories;
