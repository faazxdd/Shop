begin;

-- The storefront already caps one product at 10 units. Enforce the same rule
-- in the database so a modified client cannot submit a larger quantity.
create or replace function private.enforce_order_item_quantity_limit()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.quantity is null or new.quantity < 1 or new.quantity > 10 then
    raise exception 'Maximum quantity per product is 10';
  end if;
  return new;
end
$function$;

drop trigger if exists order_items_quantity_cap on public.order_items;
create trigger order_items_quantity_cap
before insert or update of quantity on public.order_items
for each row execute function private.enforce_order_item_quantity_limit();

-- Quote requests are public and inexpensive to repeat; apply the existing
-- guest request limiter and enforce the same server-side quantity cap.
create or replace function public.quote_order(
  p_items jsonb,
  p_coupon text default null::text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  l record;
  p public.products%rowtype;
  subtotal numeric := 0;
begin
  perform private.rl_check_and_bump(0);

  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) not between 1 and 50 then
    raise exception 'Invalid cart';
  end if;

  for l in
    select (x ->> 'product_id')::uuid as id,
           sum((x ->> 'quantity')::numeric) as qty
    from jsonb_array_elements(p_items) x
    group by 1
    order by 1
  loop
    if l.qty is null or l.qty <> trunc(l.qty) or l.qty not between 1 and 10 then
      raise exception 'Invalid quantity';
    end if;

    select * into p
    from public.products
    where id = l.id and status = 'published';

    if not found or p.selling_price <= 0 then
      raise exception 'A product is no longer available';
    end if;

    if p.fulfillment_type = 'dropshipping' then
      if p.supplier_stock_status = 'out_of_stock' then
        raise exception '% is currently unavailable', p.name;
      end if;
    elsif p.quantity - p.reserved_quantity < l.qty then
      raise exception 'Not enough stock for %', p.name;
    end if;

    subtotal := subtotal + p.selling_price * l.qty;
  end loop;

  return private.price_adjustments(subtotal, nullif(upper(trim(p_coupon)), ''));
end
$function$;

commit;
