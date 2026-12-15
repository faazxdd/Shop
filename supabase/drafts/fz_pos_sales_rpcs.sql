-- FZ POS billing/session RPCs. DRAFT ONLY; apply after foundation + sales schema.
begin;

create or replace function private.pos_can_sell()
returns boolean
language sql
stable
security definer
set search_path = ''
as $fn$
  select coalesce((select public.is_admin()),false)
      or exists(select 1 from public.pos_staff s
                 where s.user_id=(select auth.uid())
                   and s.active and s.staff_role in ('manager','cashier'));
$fn$;
revoke all on function private.pos_can_sell() from public,anon,authenticated;

create or replace function public.pos_get_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare v public.pos_shop_settings%rowtype;
begin
  if (select auth.uid()) is null or not private.pos_can_sell() then
    raise exception 'POS staff permission required' using errcode='42501';
  end if;
  select * into v from public.pos_shop_settings where id=1;
  if not found then raise exception 'POS settings are not configured'; end if;
  return jsonb_build_object('vat_enabled',v.vat_enabled,'vat_rate',v.vat_rate,
    'prices_include_vat',v.prices_include_vat,
    'cashier_max_discount_percent',v.cashier_max_discount_percent,
    'receipt_footer',v.receipt_footer);
end;
$fn$;

create or replace function public.pos_update_settings(
  p_vat_enabled boolean,
  p_vat_rate numeric,
  p_prices_include_vat boolean,
  p_cashier_max_discount_percent numeric,
  p_receipt_footer text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare v public.pos_shop_settings%rowtype;
begin
  if (select auth.uid()) is null or not private.pos_can_manage() then
    raise exception 'Manager permission required' using errcode='42501';
  end if;
  if p_vat_enabled is null or p_prices_include_vat is null
     or coalesce(p_cashier_max_discount_percent,-1)<0
     or p_cashier_max_discount_percent>100
     or (p_vat_enabled and (p_vat_rate is null or p_vat_rate<0 or p_vat_rate>100))
     or (not p_vat_enabled and p_vat_rate is not null and (p_vat_rate<0 or p_vat_rate>100)) then
    raise exception 'Invalid VAT or discount settings';
  end if;
  update public.pos_shop_settings
     set vat_enabled=p_vat_enabled,vat_rate=p_vat_rate,
         prices_include_vat=p_prices_include_vat,
         cashier_max_discount_percent=p_cashier_max_discount_percent,
         receipt_footer=nullif(left(btrim(coalesce(p_receipt_footer,'')),500),''),
         updated_by=(select auth.uid()),updated_at=now()
   where id=1 returning * into v;
  if not found then raise exception 'POS settings are not initialized'; end if;
  return jsonb_build_object('vat_enabled',v.vat_enabled,'vat_rate',v.vat_rate,
    'prices_include_vat',v.prices_include_vat,
    'cashier_max_discount_percent',v.cashier_max_discount_percent,
    'receipt_footer',v.receipt_footer);
end;
$fn$;

create or replace function public.pos_open_register_session(p_opening_cash numeric)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare v_id uuid;
begin
  if (select auth.uid()) is null or not private.pos_can_sell() then
    raise exception 'POS staff permission required' using errcode='42501';
  end if;
  if p_opening_cash is null or p_opening_cash<0 or p_opening_cash>100000000 then
    raise exception 'Invalid opening cash amount';
  end if;
  insert into public.pos_register_sessions(cashier_id,opening_cash,status)
  values((select auth.uid()),round(p_opening_cash,2),'open')
  returning id into v_id;
  return jsonb_build_object('session_id',v_id,'opening_cash',round(p_opening_cash,2),'status','open');
exception when unique_violation then
  raise exception 'You already have an open register session';
end;
$fn$;

create or replace function public.pos_close_register_session(p_session_id uuid,p_counted_cash numeric)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_session public.pos_register_sessions%rowtype;
  v_expected numeric(12,2);
  v_difference numeric(12,2);
begin
  if (select auth.uid()) is null or not private.pos_can_sell() then
    raise exception 'POS staff permission required' using errcode='42501';
  end if;
  if p_counted_cash is null or p_counted_cash<0 then raise exception 'Invalid counted cash'; end if;
  select * into v_session from public.pos_register_sessions where id=p_session_id for update;
  if not found then raise exception 'Register session not found'; end if;
  if v_session.cashier_id<>(select auth.uid()) and not private.pos_can_manage() then
    raise exception 'You can close only your own register session' using errcode='42501';
  end if;
  if v_session.status='closed' then
    return jsonb_build_object('session_id',v_session.id,'status','closed',
      'expected_cash',v_session.expected_cash,'counted_cash',v_session.closing_cash,
      'cash_difference',v_session.cash_difference,'already_closed',true);
  end if;
  select round(v_session.opening_cash
    +coalesce((select sum(p.amount) from public.pos_payments p join public.pos_sales s on s.id=p.sale_id
                where s.register_session_id=p_session_id and s.status in ('completed','voided','partially_returned','returned') and p.payment_method='cash'),0)
    -coalesce((select sum(s.change_given) from public.pos_sales s
                where s.register_session_id=p_session_id
                  and exists(select 1 from public.pos_payments p where p.sale_id=s.id and p.payment_method='cash')),0)
    -coalesce((select sum(r.amount) from public.pos_refunds r join public.pos_sales s on s.id=r.sale_id
                where s.register_session_id=p_session_id and r.refund_method='cash'),0),2)
    into v_expected;
  v_difference:=round(p_counted_cash-v_expected,2);
  update public.pos_register_sessions
     set closing_cash=round(p_counted_cash,2),expected_cash=v_expected,
         cash_difference=v_difference,closed_at=now(),status='closed'
   where id=p_session_id;
  return jsonb_build_object('session_id',p_session_id,'status','closed',
    'expected_cash',v_expected,'counted_cash',round(p_counted_cash,2),
    'cash_difference',v_difference,'already_closed',false);
end;
$fn$;

create or replace function public.pos_complete_sale(
  p_register_session_id uuid,
  p_items jsonb,
  p_payments jsonb,
  p_discount_total numeric,
  p_customer_name text,
  p_customer_phone text,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_session public.pos_register_sessions%rowtype;
  v_settings public.pos_shop_settings%rowtype;
  v_product public.products%rowtype;
  v_item jsonb;
  v_line jsonb;
  v_batch record;
  v_allocation jsonb;
  v_allocations jsonb;
  v_sale_item_id uuid;
  v_prepared jsonb := '[]'::jsonb;
  v_final_lines jsonb := '[]'::jsonb;
  v_line_count integer := 0;
  v_idx integer := 0;
  v_qty integer;
  v_subtotal numeric(12,2) := 0;
  v_discount numeric(12,2) := round(coalesce(p_discount_total,0),2);
  v_discount_allocated numeric(12,2) := 0;
  v_line_subtotal numeric(12,2);
  v_line_discount numeric(12,2);
  v_taxable numeric(12,2);
  v_vat numeric(12,2);
  v_vat_total numeric(12,2) := 0;
  v_line_total numeric(12,2);
  v_grand_total numeric(12,2) := 0;
  v_payment_total numeric(12,2) := 0;
  v_cash_tendered numeric(12,2) := 0;
  v_change_due numeric(12,2) := 0;
  v_payment jsonb;
  v_method text;
  v_amount numeric(12,2);
  v_fingerprint text;
  v_existing public.pos_sales%rowtype;
  v_sale_id uuid;
  v_receipt bigint;
  v_batch_total bigint;
  v_fifo_available bigint;
  v_legacy_available bigint;
  v_fifo_to_consume bigint;
  v_remaining bigint;
  v_take bigint;
  v_batch_units bigint;
  v_legacy_units bigint;
  v_cost_total numeric(14,4);
  v_cost_snapshot numeric(12,2);
  v_new_qty bigint;
begin
  if (select auth.uid()) is null or not private.pos_can_sell() then
    raise exception 'POS staff permission required' using errcode='42501';
  end if;
  if p_register_session_id is null then raise exception 'Register session is required'; end if;
  if nullif(btrim(coalesce(p_idempotency_key,'')),'') is null or length(p_idempotency_key)>120 then
    raise exception 'A valid idempotency key is required';
  end if;
  if p_items is null or jsonb_typeof(p_items)<>'array'
     or jsonb_array_length(p_items)<1 or jsonb_array_length(p_items)>100 then
    raise exception 'Sale must contain between 1 and 100 product lines';
  end if;
  if p_payments is null or jsonb_typeof(p_payments)<>'array'
     or jsonb_array_length(p_payments)<1 or jsonb_array_length(p_payments)>10 then
    raise exception 'At least one payment is required';
  end if;
  if v_discount<0 then raise exception 'Discount cannot be negative'; end if;

  v_fingerprint:=md5(p_register_session_id::text||'|'||p_items::text||'|'||p_payments::text||'|'||
    v_discount::text||'|'||coalesce(p_customer_name,'')||'|'||coalesce(p_customer_phone,''));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_idempotency_key,0));
  select * into v_existing from public.pos_sales where idempotency_key=p_idempotency_key for update;
  if found then
    if v_existing.request_fingerprint is distinct from v_fingerprint then
      raise exception 'Idempotency key was already used for a different sale';
    end if;
    return jsonb_build_object('sale_id',v_existing.id,'receipt_number',v_existing.receipt_number,
      'subtotal',v_existing.subtotal,'discount_total',v_existing.discount_total,
      'vat_total',v_existing.vat_total,'grand_total',v_existing.grand_total,'change_due',v_existing.change_given,
      'status',v_existing.status,'idempotent_replay',true);
  end if;

  select * into v_session
    from public.pos_register_sessions
   where id=p_register_session_id and cashier_id=(select auth.uid()) and status='open'
   for update;
  if not found then raise exception 'Open register session not found for this cashier'; end if;
  select * into v_settings from public.pos_shop_settings where id=1;
  if not found then raise exception 'POS settings are not configured'; end if;
  if v_settings.vat_enabled and v_settings.vat_rate is null then
    raise exception 'VAT is enabled but no VAT rate is configured';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) x(value)
    group by (x.value->>'product_id')
    having count(*)>1
  ) then raise exception 'A product may appear only once in a sale'; end if;

  -- Lock products in stable UUID order, validate server-side prices and availability.
  for v_item in
    select value from jsonb_array_elements(p_items)
    order by (value->>'product_id')::uuid
  loop
    if jsonb_typeof(v_item)<>'object'
       or nullif(v_item->>'product_id','') is null
       or nullif(v_item->>'quantity','') is null then
      raise exception 'Each sale line needs product_id and quantity';
    end if;
    v_qty:=(v_item->>'quantity')::integer;
    if v_qty<1 or v_qty>1000000 then raise exception 'Invalid sale quantity'; end if;
    select * into v_product from public.products
     where id=(v_item->>'product_id')::uuid for update;
    if not found then raise exception 'Product not found'; end if;
    if v_product.fulfillment_type<>'own_stock' or not v_product.pos_enabled then
      raise exception 'Product is not enabled for physical POS sale';
    end if;
    if v_qty>v_product.quantity-v_product.reserved_quantity then
      raise exception 'Insufficient available stock for %',v_product.name;
    end if;
    v_line_subtotal:=round(v_product.selling_price*v_qty,2);
    v_subtotal:=v_subtotal+v_line_subtotal;
    v_prepared:=v_prepared||jsonb_build_array(jsonb_build_object(
      'product_id',v_product.id,'name',v_product.name,'barcode',v_product.barcode,
      'quantity',v_qty,'unit_price',v_product.selling_price,'line_subtotal',v_line_subtotal));
    v_line_count:=v_line_count+1;
  end loop;

  v_subtotal:=round(v_subtotal,2);
  if v_discount>v_subtotal then raise exception 'Discount cannot exceed sale subtotal'; end if;
  if v_discount>0 and not private.pos_can_manage()
     and (case when v_subtotal=0 then 100 else v_discount/v_subtotal*100 end)>v_settings.cashier_max_discount_percent then
    raise exception 'Discount exceeds cashier permission limit';
  end if;

  for v_line in select value from jsonb_array_elements(v_prepared)
  loop
    v_idx:=v_idx+1;
    v_line_subtotal:=(v_line->>'line_subtotal')::numeric;
    if v_subtotal=0 then
      v_line_discount:=0;
    elsif v_idx=v_line_count then
      v_line_discount:=v_discount-v_discount_allocated;
    else
      v_line_discount:=least(v_discount-v_discount_allocated,round(v_discount*v_line_subtotal/v_subtotal,2));
    end if;
    v_discount_allocated:=v_discount_allocated+v_line_discount;
    v_taxable:=v_line_subtotal-v_line_discount;
    if v_settings.vat_enabled then
      if v_settings.prices_include_vat then
        v_vat:=round(v_taxable*v_settings.vat_rate/(100+v_settings.vat_rate),2);
      else
        v_vat:=round(v_taxable*v_settings.vat_rate/100,2);
      end if;
    else
      v_vat:=0;
    end if;
    v_line_total:=case when v_settings.vat_enabled and not v_settings.prices_include_vat
                       then v_taxable+v_vat else v_taxable end;
    v_vat_total:=v_vat_total+v_vat;
    v_grand_total:=v_grand_total+v_line_total;
    v_final_lines:=v_final_lines||jsonb_build_array(v_line||jsonb_build_object(
      'discount_amount',v_line_discount,'vat_rate_snapshot',case when v_settings.vat_enabled then v_settings.vat_rate else 0 end,
      'vat_amount',v_vat,'line_total',v_line_total));
  end loop;
  v_vat_total:=round(v_vat_total,2);
  v_grand_total:=round(v_grand_total,2);
  if v_grand_total<=0 then raise exception 'Sale total must be greater than zero'; end if;

  if exists(select 1 from jsonb_array_elements(p_payments) x(value) group by x.value->>'payment_method' having count(*)>1) then
    raise exception 'Use one payment row per payment method';
  end if;
  for v_payment in select value from jsonb_array_elements(p_payments)
  loop
    if jsonb_typeof(v_payment)<>'object' then raise exception 'Invalid payment row'; end if;
    v_method:=v_payment->>'payment_method';
    v_amount:=round(coalesce(nullif(v_payment->>'amount','')::numeric,0),2);
    if v_method is null or v_method not in ('cash','card','other') or v_amount<=0 then
      raise exception 'Payment method or amount is invalid';
    end if;
    v_payment_total:=v_payment_total+v_amount;
    if v_method='cash' then v_cash_tendered:=v_cash_tendered+v_amount; end if;
  end loop;
  if round(v_payment_total,2)<v_grand_total then
    raise exception 'Payment total % is less than sale total %',round(v_payment_total,2),v_grand_total;
  end if;
  v_change_due:=round(v_payment_total-v_grand_total,2);
  if v_change_due>v_cash_tendered then
    raise exception 'Change due cannot exceed cash tendered';
  end if;

  insert into public.pos_sales
    (register_session_id,cashier_id,customer_name,customer_phone,subtotal,discount_total,vat_total,
     grand_total,change_given,status,idempotency_key,request_fingerprint)
  values
    (p_register_session_id,(select auth.uid()),nullif(left(btrim(coalesce(p_customer_name,'')),150),''),
     nullif(left(btrim(coalesce(p_customer_phone,'')),40),''),v_subtotal,v_discount,v_vat_total,
     v_grand_total,v_change_due,'completed',p_idempotency_key,v_fingerprint)
  returning id,receipt_number into v_sale_id,v_receipt;

  -- Consume oldest unreserved receipt layers first, then legacy/unaged stock.
  for v_line in select value from jsonb_array_elements(v_final_lines)
  loop
    v_qty:=(v_line->>'quantity')::integer;
    select * into v_product from public.products
     where id=(v_line->>'product_id')::uuid for update;
    select coalesce(sum(remaining_quantity),0) into v_batch_total
      from public.inventory_batches where product_id=v_product.id and remaining_quantity>0;
    v_fifo_available:=greatest(0,v_batch_total-least(v_batch_total,v_product.reserved_quantity::bigint));
    v_legacy_available:=greatest(0,v_product.quantity::bigint-v_product.reserved_quantity::bigint-v_fifo_available);
    if v_qty>v_fifo_available+v_legacy_available then
      raise exception 'Inventory batches do not reconcile with available stock for %',v_product.name;
    end if;
    v_fifo_to_consume:=least(v_qty::bigint,v_fifo_available);
    v_remaining:=v_fifo_to_consume;
    v_batch_units:=0;
    v_cost_total:=0;
    v_allocations:='[]'::jsonb;
    for v_batch in
      select id,remaining_quantity,unit_cost
        from public.inventory_batches
       where product_id=v_product.id and remaining_quantity>0
       order by grn_posted_at,id
       for update
    loop
      exit when v_remaining=0;
      v_take:=least(v_remaining,v_batch.remaining_quantity)::bigint;
      update public.inventory_batches
         set remaining_quantity=remaining_quantity-v_take::integer
       where id=v_batch.id;
      v_remaining:=v_remaining-v_take;
      v_batch_units:=v_batch_units+v_take;
      v_cost_total:=v_cost_total+v_take*v_batch.unit_cost;
      v_allocations:=v_allocations||jsonb_build_array(jsonb_build_object('batch_id',v_batch.id,'quantity',v_take,'unit_cost',v_batch.unit_cost,'source','fifo'));
    end loop;
    if v_remaining<>0 then raise exception 'FIFO batch allocation failed'; end if;
    v_legacy_units:=v_qty-v_batch_units;
    if v_legacy_units>v_legacy_available then raise exception 'Legacy stock allocation failed'; end if;
    v_cost_total:=v_cost_total+v_legacy_units*v_product.purchase_price;
    if v_legacy_units>0 then
      v_allocations:=v_allocations||jsonb_build_array(jsonb_build_object('batch_id',null,'quantity',v_legacy_units,'unit_cost',v_product.purchase_price,'source','legacy'));
    end if;
    v_cost_snapshot:=round(v_cost_total/v_qty,2);
    v_new_qty:=v_product.quantity::bigint-v_qty;
    perform pg_catalog.set_config('app.inventory_op','on',true);
    update public.products set quantity=v_new_qty::integer where id=v_product.id;
    insert into public.inventory_movements
      (product_id,movement_type,quantity_change,reserved_change,quantity_after,reserved_after,reason,created_by)
    values
      (v_product.id,'pos_sale',-v_qty,0,v_new_qty::integer,v_product.reserved_quantity,
       left('POS receipt #'||v_receipt,300),(select auth.uid()));
    insert into public.pos_sale_items
      (sale_id,product_id,product_name_snapshot,barcode_snapshot,quantity,unit_price,
       unit_cost_snapshot,discount_amount,vat_rate_snapshot,vat_amount,line_total)
    values
      (v_sale_id,v_product.id,v_product.name,v_product.barcode,v_qty,
       (v_line->>'unit_price')::numeric,v_cost_snapshot,
       (v_line->>'discount_amount')::numeric,(v_line->>'vat_rate_snapshot')::numeric,
       (v_line->>'vat_amount')::numeric,(v_line->>'line_total')::numeric)
    returning id into v_sale_item_id;
    for v_allocation in select value from jsonb_array_elements(v_allocations)
    loop
      insert into public.pos_sale_item_batches(sale_item_id,batch_id,quantity,unit_cost,source)
      values(v_sale_item_id,nullif(v_allocation->>'batch_id','')::uuid,
        (v_allocation->>'quantity')::integer,(v_allocation->>'unit_cost')::numeric,v_allocation->>'source');
    end loop;
  end loop;

  for v_payment in select value from jsonb_array_elements(p_payments)
  loop
    insert into public.pos_payments(sale_id,payment_method,amount,reference)
    values(v_sale_id,v_payment->>'payment_method',
      round((v_payment->>'amount')::numeric,2),nullif(left(btrim(coalesce(v_payment->>'reference','')),100),''));
  end loop;

  return jsonb_build_object('sale_id',v_sale_id,'receipt_number',v_receipt,
    'subtotal',v_subtotal,'discount_total',v_discount,'vat_total',v_vat_total,
    'grand_total',v_grand_total,'change_due',v_change_due,'status','completed','idempotent_replay',false);
end;
$fn$;

revoke all on function public.pos_get_settings() from public,anon;
revoke all on function public.pos_update_settings(boolean,numeric,boolean,numeric,text) from public,anon;
revoke all on function public.pos_open_register_session(numeric) from public,anon;
revoke all on function public.pos_close_register_session(uuid,numeric) from public,anon;
revoke all on function public.pos_complete_sale(uuid,jsonb,jsonb,numeric,text,text,text) from public,anon;
grant execute on function public.pos_get_settings() to authenticated;
grant execute on function public.pos_update_settings(boolean,numeric,boolean,numeric,text) to authenticated;
grant execute on function public.pos_open_register_session(numeric) to authenticated;
grant execute on function public.pos_close_register_session(uuid,numeric) to authenticated;
grant execute on function public.pos_complete_sale(uuid,jsonb,jsonb,numeric,text,text,text) to authenticated;

commit;
