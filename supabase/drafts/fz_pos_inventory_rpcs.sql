-- FZ POS stock-out RPCs — draft only; depends on the POS foundation + GRN RPC drafts.
-- Manager/admin only. Stock-out consumes FIFO receipt layers first and never touches reservations.

begin;

create or replace function public.pos_record_stock_out(
  p_product_id uuid,
  p_quantity integer,
  p_reason text,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_batch record;
  v_batch_total bigint := 0;
  v_legacy_available bigint := 0;
  v_fifo_available bigint := 0;
  v_remaining bigint;
  v_take bigint;
  v_new_qty bigint;
  v_reason text;
  v_notes text;
  v_batch_units bigint := 0;
begin
  if (select auth.uid()) is null or not private.pos_can_manage() then
    raise exception 'Manager permission required' using errcode='42501';
  end if;
  if p_product_id is null or p_quantity is null or p_quantity < 1 or p_quantity > 1000000 then
    raise exception 'Valid product and positive stock-out quantity are required';
  end if;
  if p_reason not in ('damaged','expired','missing','internal_use','supplier_return','other') then
    raise exception 'Invalid stock-out reason';
  end if;
  v_reason := p_reason;
  v_notes := nullif(left(btrim(coalesce(p_notes,'')),1000),'');

  select * into v_product
    from public.products
   where id=p_product_id
   for update;
  if not found then raise exception 'Product not found'; end if;
  if v_product.fulfillment_type <> 'own_stock' then
    raise exception 'Dropshipping products do not have physical stock to remove';
  end if;
  if p_quantity > v_product.quantity - v_product.reserved_quantity then
    raise exception 'Stock-out exceeds available stock; reserved stock must remain protected';
  end if;

  select coalesce(sum(remaining_quantity),0)
    into v_batch_total
    from public.inventory_batches
   where product_id=p_product_id
     and remaining_quantity > 0;
  -- Treat reserved units as allocated to the newest receipt layers first.
  -- This keeps the reserved quantity protected without consuming its FIFO provenance.
  v_fifo_available := greatest(0,
    v_batch_total - least(v_batch_total,v_product.reserved_quantity::bigint));
  v_legacy_available := greatest(0,
    v_product.quantity::bigint - v_product.reserved_quantity::bigint - v_fifo_available);
  v_remaining := least(p_quantity::bigint,v_fifo_available);

  for v_batch in
    select id,remaining_quantity
      from public.inventory_batches
     where product_id=p_product_id
       and remaining_quantity > 0
     order by grn_posted_at,id
     for update
  loop
    exit when v_remaining=0;
    v_take := least(v_remaining,v_batch.remaining_quantity)::bigint;
    update public.inventory_batches
       set remaining_quantity=remaining_quantity-v_take::integer
     where id=v_batch.id;
    v_remaining := v_remaining-v_take;
    v_batch_units := v_batch_units+v_take;
  end loop;

  if p_quantity::bigint - v_batch_units > v_legacy_available then
    raise exception 'Inventory batch quantities do not reconcile with available stock; stock-out blocked';
  end if;
  v_remaining := p_quantity::bigint - v_batch_units;

  v_new_qty := v_product.quantity::bigint-p_quantity;
  perform pg_catalog.set_config('app.inventory_op','on',true);
  update public.products
     set quantity=v_new_qty::integer
   where id=p_product_id;

  insert into public.pos_stock_outs
    (product_id,quantity,reason,notes,status,created_by)
  values
    (p_product_id,p_quantity,v_reason,v_notes,'posted',(select auth.uid()));

  insert into public.inventory_movements
    (product_id,movement_type,quantity_change,reserved_change,quantity_after,reserved_after,reason,created_by)
  values
    (p_product_id,'stock_out',-p_quantity,0,v_new_qty::integer,v_product.reserved_quantity,
     left('POS stock-out: '||v_reason||coalesce(' / '||v_notes,''),300),(select auth.uid()));

  return jsonb_build_object(
    'product_id',p_product_id,
    'quantity_removed',p_quantity,
    'quantity_after',v_new_qty,
    'reserved_after',v_product.reserved_quantity,
    'fifo_batch_units_removed',v_batch_units,
    'legacy_unaged_units_removed',v_remaining,
    'reason',v_reason,
    'stock_changed',true
  );
end;
$$;

revoke all on function public.pos_record_stock_out(uuid,integer,text,text) from public,anon;
grant execute on function public.pos_record_stock_out(uuid,integer,text,text) to authenticated;

commit;
