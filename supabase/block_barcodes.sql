alter table public.products
  add column if not exists block_barcode text,
  add column if not exists packs_per_block integer check (packs_per_block between 2 and 9999);
