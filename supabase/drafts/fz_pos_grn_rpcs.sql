-- FZ POS GRN workflow RPCs — REVIEW DRAFT ONLY.
-- Do not apply to production until the base foundation migration is reviewed,
-- tested on a disposable/staging database, and explicitly approved.

begin;

-- Authorization is based on the protected profiles.role and the dedicated POS staff table.
-- Customer/user_metadata values are never used for authorization.
create or replace function private.pos_can_manage()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select public.is_admin()), false)
      or exists (
        select 1
        from public.pos_staff s
        where s.user_id = (select auth.uid())
          and s.active
          and s.staff_role = 'manager'
      );
$$;

revoke all on function private.pos_can_manage() from public, anon, authenticated;

-- Record actual quantities received against an existing invoice.
-- This operation does not alter product stock.
create or replace function public.pos_record_grn_receipt(
  p_invoice_id uuid,
  p_receipts jsonb,
  p_received_date date default current_date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice public.purchase_invoices%rowtype;
  v_item jsonb;
  v_line_id uuid;
  v_qty integer;
  v_count integer := 0;
begin
  if (select auth.uid()) is null or not private.pos_can_manage() then
    raise exception 'Manager permission required' using errcode = '42501';
  end if;
  if p_invoice_id is null or jsonb_typeof(p_receipts) <> 'array'
     or jsonb_array_length(p_receipts) = 0 then
    raise exception 'Invoice and non-empty receipt list are required';
  end if;

  if (
    select count(*) <> count(distinct (x.value->>'line_id'))
    from jsonb_array_elements(p_receipts) as x(value)
  ) then
    raise exception 'Duplicate invoice line in receipt payload';
  end if;

  select * into v_invoice
  from public.purchase_invoices
  where id = p_invoice_id
  for update;

  if not found then raise exception 'Purchase invoice not found'; end if;
  if v_invoice.status not in ('draft','received') then
    raise exception 'Only draft/receiving invoices can be updated';
  end if;

  for v_item in select value from jsonb_array_elements(p_receipts)
  loop
    if jsonb_typeof(v_item) <> 'object'
       or not (v_item ? 'line_id')
       or not (v_item ? 'quantity_received') then
      raise exception 'Each receipt must include line_id and quantity_received';
    end if;

    v_line_id := (v_item->>'line_id')::uuid;
    v_qty := (v_item->>'quantity_received')::integer;
    if v_qty < 0 or v_qty > 1000000 then
      raise exception 'Invalid received quantity';
    end if;

    update public.purchase_invoice_lines
       set quantity_received = v_qty
     where id = v_line_id
       and invoice_id = p_invoice_id
       and v_qty <= quantity_ordered;

    if not found then
      raise exception 'Invalid invoice line or received quantity exceeds ordered quantity';
    end if;
    v_count := v_count + 1;
  end loop;

  update public.purchase_invoices
     set status = 'received',
         received_date = coalesce(p_received_date, current_date),
         verification_status = 'pending',
         verification_notes = null,
         verified_by = null,
         verified_at = null
   where id = p_invoice_id;

  return jsonb_build_object('invoice_id',p_invoice_id,'lines_updated',v_count,'stock_changed',false);
end;
$$;

-- Manager verification compares actual received value to supplier invoice total.
-- Variances require explicit manager approval and a written reason.
create or replace function public.pos_verify_purchase_invoice(
  p_invoice_id uuid,
  p_manager_approval boolean default false,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice public.purchase_invoices%rowtype;
  v_received_value numeric(12,2);
  v_variance numeric(12,2);
  v_ordered_qty bigint;
  v_received_qty bigint;
  v_notes text;
  v_status text;
begin
  if (select auth.uid()) is null or not private.pos_can_manage() then
    raise exception 'Manager permission required' using errcode = '42501';
  end if;

  select * into v_invoice
  from public.purchase_invoices
  where id = p_invoice_id
  for update;

  if not found then raise exception 'Purchase invoice not found'; end if;
  if v_invoice.status not in ('received','verified') then
    raise exception 'Record received quantities before verification';
  end if;
  if exists (
    select 1 from public.purchase_invoice_lines
    where invoice_id = p_invoice_id and quantity_received > quantity_ordered
  ) then raise exception 'Received quantity exceeds ordered quantity'; end if;

  select
    coalesce(sum(quantity_ordered),0),
    coalesce(sum(quantity_received),0),
    coalesce(sum(quantity_received * unit_cost * (1 + vat_rate/100)),0)
  into v_ordered_qty,v_received_qty,v_received_value
  from public.purchase_invoice_lines
  where invoice_id = p_invoice_id;

  if v_received_qty = 0 then raise exception 'No goods have been received'; end if;

  v_variance := round(v_invoice.invoice_total - v_received_value,2);
  v_notes := nullif(left(btrim(coalesce(p_reason,'')),1000),'');
  if abs(v_variance) > 0.01 or v_received_qty <> v_ordered_qty then
    if not p_manager_approval or v_notes is null then
      update public.purchase_invoices
         set status='received',
             verification_status='variance',
             verification_notes=coalesce(v_notes,'Variance requires manager approval'),
             verified_by=(select auth.uid()),
             verified_at=now()
       where id=p_invoice_id;
      return jsonb_build_object(
        'invoice_id',p_invoice_id,
        'verification_status','variance',
        'invoice_total',v_invoice.invoice_total,
        'received_value',round(v_received_value,2),
        'value_difference',v_variance,
        'ordered_quantity',v_ordered_qty,
        'received_quantity',v_received_qty,
        'stock_changed',false,
        'approval_required',true
      );
    end if;
    v_status := 'approved';
  else
    v_status := 'matched';
  end if;

  update public.purchase_invoices
     set status='verified',
         verification_status=v_status,
         verification_notes=v_notes,
         verified_by=(select auth.uid()),
         verified_at=now()
   where id=p_invoice_id;

  return jsonb_build_object(
    'invoice_id',p_invoice_id,
    'verification_status',v_status,
    'invoice_total',v_invoice.invoice_total,
    'received_value',round(v_received_value,2),
    'value_difference',v_variance,
    'ordered_quantity',v_ordered_qty,
    'received_quantity',v_received_qty,
    'stock_changed',false
  );
end;
$$;

-- Posting is atomic: locks invoice/products, updates shared product stock,
-- creates FIFO receipt batches, and appends movement ledger entries.
create or replace function public.pos_post_grn(p_invoice_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice public.purchase_invoices%rowtype;
  v_line record;
  v_product public.products%rowtype;
  v_new_qty bigint;
  v_lines integer := 0;
  v_products integer := 0;
  v_total_units bigint := 0;
begin
  if (select auth.uid()) is null or not private.pos_can_manage() then
    raise exception 'Manager permission required' using errcode = '42501';
  end if;

  select * into v_invoice
  from public.purchase_invoices
  where id=p_invoice_id
  for update;

  if not found then raise exception 'Purchase invoice not found'; end if;
  if v_invoice.status='posted' then
    raise exception 'GRN already posted; duplicate posting blocked';
  end if;
  if v_invoice.status <> 'verified'
     or v_invoice.verification_status not in ('matched','approved') then
    raise exception 'Invoice must be verified and approved before posting';
  end if;

  if not exists (
    select 1 from public.purchase_invoice_lines
    where invoice_id=p_invoice_id and quantity_received>0
  ) then raise exception 'No received stock to post'; end if;

  -- Lock every affected product in stable UUID order to reduce deadlock risk.
  for v_line in
    select product_id, sum(quantity_received)::bigint as qty
    from public.purchase_invoice_lines
    where invoice_id=p_invoice_id and quantity_received>0
    group by product_id
    order by product_id
  loop
    select * into v_product
    from public.products
    where id=v_line.product_id
    for update;
    if not found then raise exception 'Product missing from invoice'; end if;
    if v_product.fulfillment_type <> 'own_stock' then
      raise exception 'Dropshipping products cannot receive physical shop stock through this GRN';
    end if;
    v_new_qty := v_product.quantity::bigint + v_line.qty;
    if v_new_qty > 1000000000 then raise exception 'Stock quantity limit exceeded'; end if;

    perform pg_catalog.set_config('app.inventory_op','on',true);
    update public.products
       set quantity=v_new_qty::integer
     where id=v_line.product_id;

    insert into public.inventory_movements
      (product_id,movement_type,quantity_change,reserved_change,quantity_after,reserved_after,reason,created_by)
    values
      (v_line.product_id,'purchase',v_line.qty::integer,0,v_new_qty::integer,
       v_product.reserved_quantity,
       left('GRN '||v_invoice.invoice_number,300),
       (select auth.uid()));

    v_products := v_products + 1;
    v_total_units := v_total_units + v_line.qty;
  end loop;

  -- Keep one receipt batch per invoice line so batch costs and ageing remain traceable.
  for v_line in
    select * from public.purchase_invoice_lines
    where invoice_id=p_invoice_id and quantity_received>0
    order by product_id,id
  loop
    insert into public.inventory_batches
      (product_id,purchase_invoice_id,purchase_invoice_line_id,received_quantity,
       remaining_quantity,unit_cost)
    values
      (v_line.product_id,p_invoice_id,v_line.id,v_line.quantity_received,
       v_line.quantity_received,v_line.unit_cost);
    v_lines := v_lines + 1;
  end loop;

  update public.purchase_invoices
     set status='posted',
         posted_by=(select auth.uid()),
         posted_at=now()
   where id=p_invoice_id;

  return jsonb_build_object(
    'invoice_id',p_invoice_id,
    'status','posted',
    'products_updated',v_products,
    'receipt_batches_created',v_lines,
    'units_added',v_total_units,
    'stock_changed',true
  );
end;
$$;

-- Restrict RPC execution to signed-in users; function bodies enforce manager role.
revoke all on function public.pos_record_grn_receipt(uuid,jsonb,date) from public, anon;
revoke all on function public.pos_verify_purchase_invoice(uuid,boolean,text) from public, anon;
revoke all on function public.pos_post_grn(uuid) from public, anon;
grant execute on function public.pos_record_grn_receipt(uuid,jsonb,date) to authenticated;
grant execute on function public.pos_verify_purchase_invoice(uuid,boolean,text) to authenticated;
grant execute on function public.pos_post_grn(uuid) to authenticated;

commit;
