-- Replace the SECURITY DEFINER catalogue view with a physically separate
-- public projection table. This keeps the storefront API shape while ensuring
-- the browser can never query private purchase costs or raw inventory columns.
begin;

alter table public.products
  add column if not exists fulfillment_type text not null default 'own_stock';
alter table public.products
  add column if not exists supplier_stock_status text not null default 'unknown';

-- Snapshot the current public projection before replacing the view.
create table public.public_products_snapshot as
select * from public.public_products;
alter table public.public_products_snapshot add primary key (id);

-- There are no database objects dependent on this view; browser clients use its
-- stable name and columns, which the new table preserves.
drop view public.public_products;
alter table public.public_products_snapshot rename to public_products;

-- Refresh derived stock status from the authoritative product record.
update public.public_products as pp
set stock_status =
  case
    when p.fulfillment_type = 'dropshipping' then
      case p.supplier_stock_status
        when 'out_of_stock' then 'out_of_stock'
        when 'low_stock' then 'low_stock'
        else 'in_stock'
      end
    when p.quantity - p.reserved_quantity <= 0 then 'out_of_stock'
    when p.quantity - p.reserved_quantity <= p.min_stock_alert then 'low_stock'
    else 'in_stock'
  end
from public.products as p
where p.id = pp.id;

create index public_products_category_idx on public.public_products(category_id);
create index public_products_brand_idx on public.public_products(brand) where brand is not null;
create index public_products_variant_idx on public.public_products(variant_group) where variant_group is not null;
create index public_products_price_idx on public.public_products(selling_price);

alter table public.public_products enable row level security;
revoke all on table public.public_products from public, anon, authenticated;
grant select on table public.public_products to anon, authenticated;
create policy public_products_read
  on public.public_products for select to anon, authenticated
  using (true);

create or replace function private.sync_public_product_row()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_category_name text;
begin
  if tg_op = 'DELETE' then
    delete from public.public_products where id = old.id;
    return old;
  end if;

  if new.status <> 'published' then
    delete from public.public_products where id = new.id;
    return new;
  end if;

  select c.name into v_category_name
  from public.categories c
  where c.id = new.category_id;

  insert into public.public_products (
    id, name, description, images, selling_price, category_id, category_name,
    stock_status, brand, sku, compare_at_price, variant_group, attributes
  )
  values (
    new.id, new.name, new.description, new.images, new.selling_price,
    new.category_id, v_category_name,
    case
      when new.fulfillment_type = 'dropshipping' then
        case new.supplier_stock_status
          when 'out_of_stock' then 'out_of_stock'
          when 'low_stock' then 'low_stock'
          else 'in_stock'
        end
      when new.quantity - new.reserved_quantity <= 0 then 'out_of_stock'
      when new.quantity - new.reserved_quantity <= new.min_stock_alert then 'low_stock'
      else 'in_stock'
    end,
    new.brand, new.sku, new.compare_at_price, new.variant_group, new.attributes
  )
  on conflict (id) do update set
    name = excluded.name,
    description = excluded.description,
    images = excluded.images,
    selling_price = excluded.selling_price,
    category_id = excluded.category_id,
    category_name = excluded.category_name,
    stock_status = excluded.stock_status,
    brand = excluded.brand,
    sku = excluded.sku,
    compare_at_price = excluded.compare_at_price,
    variant_group = excluded.variant_group,
    attributes = excluded.attributes;

  return new;
end
$function$;
revoke all on function private.sync_public_product_row() from public, anon, authenticated;

create trigger sync_public_product_row
after insert or update or delete on public.products
for each row execute function private.sync_public_product_row();

create or replace function private.sync_public_category_name()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  update public.public_products
  set category_name = new.name
  where category_id = new.id;
  return new;
end
$function$;
revoke all on function private.sync_public_category_name() from public, anon, authenticated;

create trigger sync_public_category_name
after update of name on public.categories
for each row
when (old.name is distinct from new.name)
execute function private.sync_public_category_name();

comment on table public.public_products is
  'Public storefront projection only. Contains no purchase costs, supplier credentials, or raw inventory quantities. Maintained by private triggers.';

notify pgrst, 'reload schema';
commit;
