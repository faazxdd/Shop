-- FZ POS Purchase Invoice + multi-GRN RPCs
-- REVIEW DRAFT ONLY. Never apply to production without explicit approval.
-- Requires foundation migration + fz_pos_invoice_grn_schema.sql in staging.

begin;

create or replace function private.pos_can_manage()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select public.is_admin()), false)
      or exists (
        select 1 from public.pos_staff s
        where s.user_id=(select auth.uid())
          and s.active and s.staff_role='manager'
      );
$$;
revoke all on function private.pos_can_manage() from public, anon, authenticated;

-- Create a new invoice (p_invoice_id NULL) or edit an existing draft.
-- Line amounts and invoice totals are calculated on the server, not trusted from the browser.
create or replace function public.pos_save_purchase_invoice(
  p_invoice_id uuid,
  p_supplier_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_received_date date,
  p_lines jsonb,
  p_invoice_total numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice_id uuid;
  v_existing public.purchase_invoices%rowtype;
  v_line jsonb;
  v_product public.products%rowtype;
  v_qty integer;
  v_cost numeric(12,2);
  v_vat numeric(5,2);
  v_subtotal numeric(12,2) := 0;
  v_vat_total numeric(12,2) := 0;
  v_total numeric(12,2) := 0;
  v_count integer := 0;
  v_number text;
begin
  if (select auth.uid()) is null or not private.pos_can_manage() then
    raise exception 'Manager permission required' using errcode='42501';
  end if;
  v_number := nullif(btrim(p_invoice_number),'');
  if p_supplier_id is null or v_number is null or length(v_number)>100
     or p_invoice_date is null or p_lines is null
     or jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)=0
     or p_invoice_total is null or p_invoice_total<0 then
    raise exception 'Supplier, invoice number/date, lines and valid total are required';
  end if;

  if exists (
    select 1 from public.purchase_invoices i
    where i.supplier_id=p_supplier_id
      and lower(regexp_replace(btrim(i.invoice_number),'[[:space:]]+','','g')) =
          lower(regexp_replace(v_number,'[[:space:]]+','','g'))
      and i.id is distinct from p_invoice_id
      and i.status <> 'cancelled'
  ) then
    raise exception 'Duplicate supplier invoice number';
  end if;

  if p_invoice_id is not null then
    select * into v_existing
    from public.purchase_invoices
    where id=p_invoice_id
    for update;
    if not found then raise exception 'Purchase invoice not found'; end if;
    if v_existing.status not in ('draft') then
      raise exception 'Only draft invoices can be edited';
    end if;
    if exists (select 1 from public.purchase_grns g where g.purchase_invoice_id=p_invoice_id) then
      raise exception 'Invoice cannot be edited after a GRN has been created';
    end if;
    v_invoice_id := p_invoice_id;
  else
    insert into public.purchase_invoices
      (supplier_id,invoice_number,invoice_date,received_date,subtotal,vat_total,invoice_total,
       status,verification_status,created_by)
    values
      (p_supplier_id,v_number,p_invoice_date,p_received_date,0,0,0,'draft','pending',(select auth.uid()))
    returning id into v_invoice_id;
  end if;

  -- Validate all product lines before replacing any existing draft lines.
  for v_line in select value from jsonb_array_elements(p_lines)
  loop
    if jsonb_typeof(v_line)<>'object'
       or nullif(v_line->>'product_id','') is null
       or nullif(v_line->>'quantity_ordered','') is null
       or nullif(v_line->>'unit_cost','') is null then
      raise exception 'Each invoice line requires product_id, quantity_ordered and unit_cost';
    end if;
    v_qty := (v_line->>'quantity_ordered')::integer;
    v_cost := (v_line->>'unit_cost')::numeric(12,2);
    v_vat := coalesce(nullif(v_line->>'vat_rate','')::numeric,0);
    if v_qty<=0 or v_qty>1000000 or v_cost<0 or v_vat<0 or v_vat>100 then
      raise exception 'Invalid invoice line quantity, cost or VAT rate';
    end if;
    select * into v_product from public.products where id=(v_line->>'product_id')::uuid;
    if not found then raise exception 'Product not found'; end if;
    if v_product.fulfillment_type<>'own_stock' then
      raise exception 'Dropshipping items cannot be added to a physical stock purchase invoice';
    end if;
    v_subtotal := v_subtotal + round(v_qty*v_cost,2);
    v_vat_total := v_vat_total + round(v_qty*v_cost*v_vat/100,2);
    v_count := v_count + 1;
  end loop;

  v_subtotal := round(v_subtotal,2);
  v_vat_total := round(v_vat_total,2);
  v_total := round(v_subtotal+v_vat_total,2);
  if abs(v_total-round(p_invoice_total,2))>0.01 then
    raise exception 'Invoice total does not match calculated lines. Calculated %, supplied %',v_total,p_invoice_total;
  end if;

  if p_invoice_id is not null then
    delete from public.purchase_invoice_lines where invoice_id=v_invoice_id;
  end if;

  for v_line in select value from jsonb_array_elements(p_lines)
  loop
    v_qty := (v_line->>'quantity_ordered')::integer;
    v_cost := (v_line->>'unit_cost')::numeric(12,2);
    v_vat := coalesce(nullif(v_line->>'vat_rate','')::numeric,0);
    select * into v_product from public.products where id=(v_line->>'product_id')::uuid;
    insert into public.purchase_invoice_lines
      (invoice_id,product_id,barcode_snapshot,product_name_snapshot,quantity_ordered,
       quantity_received,unit_cost,vat_rate,line_subtotal,line_vat)
    values
      (v_invoice_id,v_product.id,v_product.barcode,v_product.name,v_qty,0,v_cost,v_vat,
       round(v_qty*v_cost,2),round(v_qty*v_cost*v_vat/100,2));
  end loop;

  update public.purchase_invoices
     set supplier_id=p_supplier_id,
         invoice_number=v_number,
         invoice_date=p_invoice_date,
         received_date=p_received_date,
         subtotal=v_subtotal,
         vat_total=v_vat_total,
         invoice_total=v_total,
         status='draft',
         verification_status='pending',
         verification_notes=null,
         verified_by=null,
         verified_at=null,
         updated_at=now()
   where id=v_invoice_id;

  insert into public.purchase_invoice_events
    (purchase_invoice_id,event_type,event_data,actor_id)
  values
    (v_invoice_id,case when p_invoice_id is null then 'created' else 'edited' end,
     jsonb_build_object('line_count',v_count,'subtotal',v_subtotal,'vat_total',v_vat_total,'invoice_total',v_total),
     (select auth.uid()));

  return jsonb_build_object('invoice_id',v_invoice_id,'line_count',v_count,
    'subtotal',v_subtotal,'vat_total',v_vat_total,'invoice_total',v_total,'stock_changed',false);
end;
$$;

-- One open GRN per invoice at a time. This supports multiple sequential partial deliveries.
create unique index if not exists purchase_grns_one_open_per_invoice
on public.purchase_grns(purchase_invoice_id)
where status in ('draft','verified');

create or replace function public.pos_create_grn(
  p_invoice_id uuid,
  p_received_date date,
  p_is_final_delivery boolean,
  p_supplier_delivery_reference text,
  p_lines jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice public.purchase_invoices%rowtype;
  v_grn_id uuid;
  v_line jsonb;
  v_invoice_line public.purchase_invoice_lines%rowtype;
  v_qty integer;
  v_cost numeric(12,2);
  v_vat numeric(5,2);
  v_outstanding bigint;
  v_count integer := 0;
begin
  if (select auth.uid()) is null or not private.pos_can_manage() then
    raise exception 'Manager permission required' using errcode='42501';
  end if;
  if p_invoice_id is null or p_lines is null or jsonb_typeof(p_lines)<>'array'
     or jsonb_array_length(p_lines)=0 then
    raise exception 'Invoice and at least one received line are required';
  end if;
  if (select count(*)<>count(distinct x.value->>'invoice_line_id')
      from jsonb_array_elements(p_lines) x(value)) then
    raise exception 'Duplicate invoice line in GRN payload';
  end if;

  select * into v_invoice from public.purchase_invoices where id=p_invoice_id for update;
  if not found then raise exception 'Purchase invoice not found'; end if;
  if v_invoice.status not in ('draft','received') then
    raise exception 'Invoice is closed or cancelled';
  end if;
  if exists(select 1 from public.purchase_grns where purchase_invoice_id=p_invoice_id and status in ('draft','verified')) then
    raise exception 'Finish or cancel the existing open GRN first';
  end if;

  insert into public.purchase_grns
    (purchase_invoice_id,received_date,is_final_delivery,supplier_delivery_reference,created_by)
  values
    (p_invoice_id,coalesce(p_received_date,current_date),coalesce(p_is_final_delivery,false),
     nullif(left(btrim(coalesce(p_supplier_delivery_reference,'')),150),''),(select auth.uid()))
  returning id into v_grn_id;

  for v_line in select value from jsonb_array_elements(p_lines)
  loop
    if nullif(v_line->>'invoice_line_id','') is null or nullif(v_line->>'quantity_received','') is null then
      raise exception 'Each GRN line requires invoice_line_id and quantity_received';
    end if;
    v_qty := (v_line->>'quantity_received')::integer;
    if v_qty<=0 or v_qty>1000000 then raise exception 'Invalid received quantity'; end if;

    select * into v_invoice_line
    from public.purchase_invoice_lines
    where id=(v_line->>'invoice_line_id')::uuid and invoice_id=p_invoice_id;
    if not found then raise exception 'Invoice line does not belong to this invoice'; end if;

    select v_invoice_line.quantity_ordered -
      coalesce(sum(gl.quantity_received),0)
      into v_outstanding
    from public.purchase_grn_lines gl
    join public.purchase_grns g on g.id=gl.grn_id
    where gl.purchase_invoice_line_id=v_invoice_line.id
      and g.status in ('draft','verified','posted');

    if v_qty>v_outstanding then
      raise exception 'Received quantity exceeds outstanding quantity for invoice line %',v_invoice_line.id;
    end if;

    v_cost := coalesce(nullif(v_line->>'unit_cost_received','')::numeric(12,2),v_invoice_line.unit_cost);
    v_vat := coalesce(nullif(v_line->>'vat_rate_received','')::numeric,v_invoice_line.vat_rate);
    if v_cost<0 or v_vat<0 or v_vat>100 then raise exception 'Invalid received cost or VAT'; end if;

    insert into public.purchase_grn_lines
      (grn_id,purchase_invoice_line_id,product_id,quantity_received,unit_cost_received,vat_rate_received)
    values
      (v_grn_id,v_invoice_line.id,v_invoice_line.product_id,v_qty,v_cost,v_vat);
    v_count := v_count+1;
  end loop;

  insert into public.purchase_invoice_events(purchase_invoice_id,event_type,event_data,actor_id)
  values (p_invoice_id,'grn_created',jsonb_build_object('grn_id',v_grn_id,'line_count',v_count), (select auth.uid()));

  return jsonb_build_object('grn_id',v_grn_id,'line_count',v_count,'stock_changed',false);
end;
$$;

-- Verify one receipt. A partial delivery is valid when marked non-final.
-- Cost/VAT mismatch or an incomplete final delivery requires manager approval + reason.
create or replace function public.pos_verify_grn(
  p_grn_id uuid,
  p_manager_approval boolean default false,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_grn public.purchase_grns%rowtype;
  v_invoice public.purchase_invoices%rowtype;
  v_qty_expected bigint := 0;
  v_qty_received bigint := 0;
  v_cost_variance boolean := false;
  v_reason text;
  v_result text;
begin
  if (select auth.uid()) is null or not private.pos_can_manage() then
    raise exception 'Manager permission required' using errcode='42501';
  end if;

  select * into v_grn from public.purchase_grns where id=p_grn_id for update;
  if not found then raise exception 'GRN not found'; end if;
  if v_grn.status<>'draft' then raise exception 'Only draft GRNs can be verified'; end if;

  select * into v_invoice from public.purchase_invoices
  where id=v_grn.purchase_invoice_id for update;
  if not found then raise exception 'Invoice not found'; end if;

  select coalesce(sum(gl.quantity_received),0),
         coalesce(sum(il.quantity_ordered),0),
         coalesce(bool_or(gl.unit_cost_received<>il.unit_cost or gl.vat_rate_received<>il.vat_rate),false)
    into v_qty_received,v_qty_expected,v_cost_variance
  from public.purchase_grn_lines gl
  join public.purchase_invoice_lines il on il.id=gl.purchase_invoice_line_id
  where gl.grn_id=p_grn_id;

  if v_qty_received=0 then raise exception 'GRN has no received quantities'; end if;

  if v_grn.is_final_delivery then
    select coalesce(sum(il.quantity_ordered),0)
      into v_qty_expected
    from public.purchase_invoice_lines il
    where il.invoice_id=v_invoice.id;

    select coalesce(sum(gl.quantity_received),0)
      into v_qty_received
    from public.purchase_grn_lines gl
    join public.purchase_grns g on g.id=gl.grn_id
    where g.purchase_invoice_id=v_invoice.id
      and g.status in ('posted','verified','draft');
  end if;

  v_reason:=nullif(left(btrim(coalesce(p_reason,'')),1000),'');
  if v_cost_variance or (v_grn.is_final_delivery and v_qty_received<>v_qty_expected) then
    if not p_manager_approval or v_reason is null then
      update public.purchase_grns
         set verification_status='variance',
             verification_notes=coalesce(v_reason,'Cost/VAT or final quantity variance requires approval'),
             verified_by=(select auth.uid()),verified_at=now()
       where id=p_grn_id;
      return jsonb_build_object('grn_id',p_grn_id,'verification_status','variance',
        'received_quantity',v_qty_received,'expected_quantity',v_qty_expected,
        'stock_changed',false,'approval_required',true);
    end if;
    v_result:='approved';
  else
    v_result:='matched';
  end if;

  update public.purchase_grns
     set status='verified',verification_status=v_result,
         verification_notes=v_reason,verified_by=(select auth.uid()),verified_at=now(),updated_at=now()
   where id=p_grn_id;

  insert into public.purchase_invoice_events(purchase_invoice_id,event_type,event_data,actor_id)
  values (v_invoice.id,'grn_verified',
    jsonb_build_object('grn_id',p_grn_id,'verification_status',v_result,
      'received_quantity',v_qty_received,'expected_quantity',v_qty_expected,'reason',v_reason),
    (select auth.uid()));

  return jsonb_build_object('grn_id',p_grn_id,'verification_status',v_result,
    'received_quantity',v_qty_received,'expected_quantity',v_qty_expected,'stock_changed',false);
end;
$$;

-- Atomic posting. Each posted partial receipt creates its own FIFO batch layer.
create or replace function public.pos_post_grn(p_grn_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_grn public.purchase_grns%rowtype;
  v_invoice public.purchase_invoices%rowtype;
  v_line record;
  v_product public.products%rowtype;
  v_new_qty bigint;
  v_products integer:=0;
  v_batches integer:=0;
  v_units bigint:=0;
  v_all_received boolean;
begin
  if (select auth.uid()) is null or not private.pos_can_manage() then
    raise exception 'Manager permission required' using errcode='42501';
  end if;

  select * into v_grn from public.purchase_grns where id=p_grn_id for update;
  if not found then raise exception 'GRN not found'; end if;
  if v_grn.status='posted' then raise exception 'GRN already posted'; end if;
  if v_grn.status<>'verified' or v_grn.verification_status not in ('matched','approved') then
    raise exception 'GRN must be verified before posting';
  end if;

  select * into v_invoice from public.purchase_invoices
  where id=v_grn.purchase_invoice_id for update;
  if not found then raise exception 'Invoice not found'; end if;
  if v_invoice.status='posted' then raise exception 'Purchase invoice is already closed'; end if;

  -- Lock products in stable order, then update shared FZ Cart stock and ledger.
  for v_line in
    select gl.product_id,sum(gl.quantity_received)::bigint as qty
    from public.purchase_grn_lines gl
    where gl.grn_id=p_grn_id
    group by gl.product_id order by gl.product_id
  loop
    select * into v_product from public.products where id=v_line.product_id for update;
    if not found then raise exception 'Product not found'; end if;
    if v_product.fulfillment_type<>'own_stock' then
      raise exception 'Dropshipping product cannot receive physical inventory';
    end if;
    v_new_qty:=v_product.quantity::bigint+v_line.qty;
    if v_new_qty>1000000000 then raise exception 'Stock quantity limit exceeded'; end if;

    perform pg_catalog.set_config('app.inventory_op','on',true);
    update public.products set quantity=v_new_qty::integer where id=v_product.id;

    insert into public.inventory_movements
      (product_id,movement_type,quantity_change,reserved_change,quantity_after,reserved_after,reason,created_by)
    values
      (v_product.id,'purchase',v_line.qty::integer,0,v_new_qty::integer,v_product.reserved_quantity,
       left('GRN '||v_grn.grn_number||' / Invoice '||v_invoice.invoice_number,300),(select auth.uid()));

    v_products:=v_products+1;
    v_units:=v_units+v_line.qty;
  end loop;

  for v_line in
    select gl.*,il.unit_cost as invoice_unit_cost
    from public.purchase_grn_lines gl
    join public.purchase_invoice_lines il on il.id=gl.purchase_invoice_line_id
    where gl.grn_id=p_grn_id
    order by gl.product_id,gl.id
  loop
    insert into public.inventory_batches
      (product_id,purchase_invoice_id,purchase_invoice_line_id,purchase_grn_id,grn_posted_at,
       received_quantity,remaining_quantity,unit_cost)
    values
      (v_line.product_id,v_invoice.id,v_line.purchase_invoice_line_id,p_grn_id,now(),
       v_line.quantity_received,v_line.quantity_received,v_line.unit_cost_received);
    update public.purchase_invoice_lines
       set quantity_received=quantity_received+v_line.quantity_received
     where id=v_line.purchase_invoice_line_id;
    v_batches:=v_batches+1;
  end loop;

  update public.purchase_grns
     set status='posted',posted_by=(select auth.uid()),posted_at=now(),updated_at=now()
   where id=p_grn_id;

  select not exists (
    select 1 from public.purchase_invoice_lines il
    where il.invoice_id=v_invoice.id and il.quantity_received<il.quantity_ordered
  ) into v_all_received;

  update public.purchase_invoices
     set status=case when v_grn.is_final_delivery or v_all_received then 'posted' else 'received' end,
         posted_by=case when v_grn.is_final_delivery or v_all_received then (select auth.uid()) else posted_by end,
         posted_at=case when v_grn.is_final_delivery or v_all_received then now() else posted_at end,
         updated_at=now()
   where id=v_invoice.id;

  insert into public.purchase_invoice_events(purchase_invoice_id,event_type,event_data,actor_id)
  values (v_invoice.id,'grn_posted',
    jsonb_build_object('grn_id',p_grn_id,'units_added',v_units,'batch_count',v_batches,
      'invoice_closed',v_grn.is_final_delivery or v_all_received),
    (select auth.uid()));

  return jsonb_build_object('grn_id',p_grn_id,'status','posted',
    'products_updated',v_products,'receipt_batches_created',v_batches,
    'units_added',v_units,'invoice_closed',v_grn.is_final_delivery or v_all_received,
    'stock_changed',true);
end;
$$;

revoke all on function public.pos_save_purchase_invoice(uuid,uuid,text,date,date,jsonb,numeric) from public,anon;
revoke all on function public.pos_create_grn(uuid,date,boolean,text,jsonb) from public,anon;
revoke all on function public.pos_verify_grn(uuid,boolean,text) from public,anon;
revoke all on function public.pos_post_grn(uuid) from public,anon;
grant execute on function public.pos_save_purchase_invoice(uuid,uuid,text,date,date,jsonb,numeric) to authenticated;
grant execute on function public.pos_create_grn(uuid,date,boolean,text,jsonb) to authenticated;
grant execute on function public.pos_verify_grn(uuid,boolean,text) to authenticated;
grant execute on function public.pos_post_grn(uuid) to authenticated;

-- Remove superseded one-shot GRN API so clients cannot accidentally use the obsolete workflow.
drop function if exists public.pos_record_grn_receipt(uuid,jsonb,date);
drop function if exists public.pos_verify_purchase_invoice(uuid,boolean,text);



-- Audited cancellation for an unposted GRN. Posted receipts are immutable and
-- must be corrected through a separately reviewed reversal workflow.
create or replace function public.pos_cancel_grn(p_grn_id uuid,p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_grn public.purchase_grns%rowtype;
  v_reason text;
begin
  if (select auth.uid()) is null or not private.pos_can_manage() then
    raise exception 'Manager permission required' using errcode='42501';
  end if;
  v_reason := nullif(left(btrim(coalesce(p_reason,'')),1000),'');
  if v_reason is null then raise exception 'Cancellation reason is required'; end if;

  select * into v_grn
    from public.purchase_grns
   where id=p_grn_id
   for update;
  if not found then raise exception 'GRN not found'; end if;
  if v_grn.status not in ('draft','verified') then
    raise exception 'Only an unposted draft or verified GRN can be cancelled';
  end if;

  perform 1
    from public.purchase_invoices
   where id=v_grn.purchase_invoice_id
   for update;

  update public.purchase_grns
     set status='cancelled',
         verification_status='rejected',
         verification_notes=v_reason,
         updated_at=now()
   where id=p_grn_id;

  insert into public.purchase_invoice_events
    (purchase_invoice_id,event_type,event_data,actor_id)
  values
    (v_grn.purchase_invoice_id,'cancelled',
     jsonb_build_object('grn_id',p_grn_id,'reason',v_reason,'stock_changed',false),
     (select auth.uid()));

  return jsonb_build_object('grn_id',p_grn_id,'status','cancelled','stock_changed',false);
end;
$$;

revoke all on function public.pos_cancel_grn(uuid,text) from public,anon;
grant execute on function public.pos_cancel_grn(uuid,text) to authenticated;


-- Reverse a posted GRN only when no part of that receipt has been consumed and
-- it is the invoice's only posted GRN. Otherwise stock/COGS history needs a
-- controlled stock-out/credit-note workflow; this RPC refuses unsafe reversal.
create or replace function public.pos_reverse_grn(p_grn_id uuid,p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_grn public.purchase_grns%rowtype;
  v_invoice public.purchase_invoices%rowtype;
  v_line record;
  v_product public.products%rowtype;
  v_batch public.inventory_batches%rowtype;
  v_qty bigint;
  v_new_qty bigint;
  v_units bigint:=0;
  v_products integer:=0;
  v_reason text;
begin
  if (select auth.uid()) is null or not private.pos_can_manage() then
    raise exception 'Manager permission required' using errcode='42501';
  end if;
  v_reason:=nullif(left(btrim(coalesce(p_reason,'')),1000),'');
  if v_reason is null then raise exception 'Reversal reason is required'; end if;

  select * into v_grn from public.purchase_grns where id=p_grn_id for update;
  if not found then raise exception 'GRN not found'; end if;
  if v_grn.status<>'posted' then raise exception 'Only a posted GRN can be reversed'; end if;

  select * into v_invoice from public.purchase_invoices where id=v_grn.purchase_invoice_id for update;
  if not found then raise exception 'Purchase invoice not found'; end if;
  if exists(select 1 from public.purchase_grns g where g.purchase_invoice_id=v_invoice.id and g.status='posted' and g.id<>v_grn.id) then
    raise exception 'This invoice has other posted GRNs; reverse/reconcile them first';
  end if;

  for v_line in
    select gl.product_id,gl.quantity_received,gl.id
    from public.purchase_grn_lines gl where gl.grn_id=p_grn_id
    order by gl.product_id,gl.id
  loop
    select * into v_product from public.products where id=v_line.product_id for update;
    if not found then raise exception 'Product not found'; end if;
    v_qty:=v_line.quantity_received;
    if v_product.quantity-v_product.reserved_quantity<v_qty then
      raise exception 'Cannot reverse GRN: available stock is below the received quantity';
    end if;
    select * into v_batch from public.inventory_batches
      where purchase_grn_id=p_grn_id and product_id=v_line.product_id
        and purchase_invoice_line_id=(select gl2.purchase_invoice_line_id from public.purchase_grn_lines gl2 where gl2.id=v_line.id)
      for update;
    if not found or v_batch.remaining_quantity<v_qty then
      raise exception 'Cannot reverse GRN: receipt batch stock has already been consumed or adjusted';
    end if;
    update public.inventory_batches set remaining_quantity=remaining_quantity-v_qty::integer where id=v_batch.id;
    v_new_qty:=v_product.quantity::bigint-v_qty;
    perform pg_catalog.set_config('app.inventory_op','on',true);
    update public.products set quantity=v_new_qty::integer where id=v_product.id;
    insert into public.inventory_movements
      (product_id,movement_type,quantity_change,reserved_change,quantity_after,reserved_after,reason,created_by)
    values
      (v_product.id,'reversal',-v_qty::integer,0,v_new_qty::integer,v_product.reserved_quantity,
       left('GRN reversal '||v_grn.grn_number||' / '||v_reason,300),(select auth.uid()));
    update public.purchase_invoice_lines
      set quantity_received=quantity_received-v_qty::integer
      where id=(select gl3.purchase_invoice_line_id from public.purchase_grn_lines gl3 where gl3.id=v_line.id);
    v_units:=v_units+v_qty;
    v_products:=v_products+1;
  end loop;

  update public.purchase_grns set status='reversed',updated_at=now() where id=p_grn_id;
  update public.purchase_invoices
    set status='received',posted_by=null,posted_at=null,updated_at=now()
    where id=v_invoice.id;
  insert into public.purchase_invoice_events(purchase_invoice_id,event_type,event_data,actor_id)
  values(v_invoice.id,'grn_reversed',jsonb_build_object('grn_id',p_grn_id,'units_removed',v_units,'reason',v_reason,'stock_changed',true),(select auth.uid()));
  return jsonb_build_object('grn_id',p_grn_id,'status','reversed','units_removed',v_units,'products_updated',v_products,'stock_changed',true);
end;
$$;

revoke all on function public.pos_reverse_grn(uuid,text) from public,anon;
grant execute on function public.pos_reverse_grn(uuid,text) to authenticated;

commit;
