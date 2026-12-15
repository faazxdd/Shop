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


-- Supplier master data. No hard delete: historical invoice references remain valid.
create or replace function public.pos_save_supplier(
  p_supplier_id uuid,
  p_name text,
  p_company_name text,
  p_contact_person text,
  p_phone text,
  p_email text,
  p_address text,
  p_vat_trn text,
  p_website text,
  p_opening_balance numeric,
  p_notes text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_id uuid;
  v_name text := nullif(btrim(coalesce(p_name,'')),'');
  v_balance numeric(12,2) := coalesce(p_opening_balance,0);
begin
  if (select auth.uid()) is null or not private.pos_can_manage() then
    raise exception 'Manager permission required' using errcode='42501';
  end if;
  if v_name is null or length(v_name)>150 then raise exception 'Supplier name is required (max 150 characters)'; end if;
  if v_balance<0 or v_balance>1000000000 then raise exception 'Invalid opening balance'; end if;
  if nullif(btrim(coalesce(p_email,'')),'') is not null
     and (length(btrim(p_email))>254 or position('@' in btrim(p_email))<2) then
    raise exception 'Invalid supplier email address';
  end if;
  if p_supplier_id is null then
    insert into public.suppliers
      (name,company_name,contact_person,phone,email,address,vat_trn,website,opening_balance,contact,notes,active)
    values
      (v_name,nullif(btrim(coalesce(p_company_name,'')),''),nullif(btrim(coalesce(p_contact_person,'')),''),
       nullif(btrim(coalesce(p_phone,'')),''),nullif(btrim(coalesce(p_email,'')),''),
       nullif(btrim(coalesce(p_address,'')),''),nullif(btrim(coalesce(p_vat_trn,'')),''),nullif(btrim(coalesce(p_website,'')),''),
       v_balance,nullif(btrim(coalesce(p_contact_person,'')),''),nullif(btrim(coalesce(p_notes,'')),''),true)
    returning id into v_id;
  else
    perform 1 from public.suppliers where id=p_supplier_id for update;
    if not found then raise exception 'Supplier not found'; end if;
    update public.suppliers
       set name=v_name,
           company_name=nullif(btrim(coalesce(p_company_name,'')),''),
           contact_person=nullif(btrim(coalesce(p_contact_person,'')),''),
           phone=nullif(btrim(coalesce(p_phone,'')),''),
           email=nullif(btrim(coalesce(p_email,'')),''),
           address=nullif(btrim(coalesce(p_address,'')),''),
           vat_trn=nullif(btrim(coalesce(p_vat_trn,'')),''),
           website=nullif(btrim(coalesce(p_website,'')),''),
           opening_balance=v_balance,
           contact=nullif(btrim(coalesce(p_contact_person,'')),''),
           notes=nullif(btrim(coalesce(p_notes,'')),''),
           updated_at=now()
     where id=p_supplier_id
     returning id into v_id;
  end if;
  return jsonb_build_object('supplier_id',v_id,'name',v_name,'opening_balance',v_balance);
end;
$fn$;

create or replace function public.pos_set_supplier_active(p_supplier_id uuid,p_active boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare v_name text;
begin
  if (select auth.uid()) is null or not private.pos_can_manage() then
    raise exception 'Manager permission required' using errcode='42501';
  end if;
  if p_supplier_id is null or p_active is null then raise exception 'Supplier and active state are required'; end if;
  update public.suppliers set active=p_active,updated_at=now()
   where id=p_supplier_id returning name into v_name;
  if not found then raise exception 'Supplier not found'; end if;
  return jsonb_build_object('supplier_id',p_supplier_id,'name',v_name,'active',p_active);
end;
$fn$;

-- CSV imports are one atomic transaction: any invalid row rejects the complete batch.
create or replace function public.pos_bulk_save_suppliers(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_row jsonb;
  v_result jsonb;
  v_results jsonb := '[]'::jsonb;
  v_count integer := 0;
  v_name text;
begin
  if (select auth.uid()) is null or not private.pos_can_manage() then
    raise exception 'Manager permission required' using errcode='42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows)<>'array'
     or jsonb_array_length(p_rows)<1 or jsonb_array_length(p_rows)>500 then
    raise exception 'Import must contain between 1 and 500 supplier rows';
  end if;
  for v_row in select value from jsonb_array_elements(p_rows)
  loop
    if jsonb_typeof(v_row)<>'object' then raise exception 'Each supplier import row must be an object'; end if;
    v_name:=nullif(btrim(coalesce(v_row->>'name','')),'');
    if v_name is null or length(v_name)>150 then raise exception 'Every imported supplier needs a name (max 150 characters)'; end if;
    if exists (
      select 1 from public.suppliers s
       where lower(regexp_replace(btrim(s.name),'[[:space:]]+','','g'))=
             lower(regexp_replace(v_name,'[[:space:]]+','','g'))
         and s.active
    ) then raise exception 'Supplier already exists: %',v_name; end if;
    if exists (
      select 1
        from jsonb_array_elements(p_rows) x(value)
       group by lower(regexp_replace(btrim(coalesce(x.value->>'name','')),'[[:space:]]+','','g'))
      having count(*)>1
    ) then raise exception 'Duplicate supplier names in import are not allowed'; end if;
  end loop;
  for v_row in select value from jsonb_array_elements(p_rows)
  loop
    v_result:=public.pos_save_supplier(
      null,v_row->>'name',v_row->>'company_name',v_row->>'contact_person',
      v_row->>'phone',v_row->>'email',v_row->>'address',v_row->>'vat_trn',
      v_row->>'website',coalesce(nullif(v_row->>'opening_balance','')::numeric,0),v_row->>'notes'
    );
    v_results:=v_results||jsonb_build_array(v_result);
    v_count:=v_count+1;
  end loop;
  return jsonb_build_object('imported',v_count,'suppliers',v_results);
end;
$fn$;

revoke all on function public.pos_save_supplier(uuid,text,text,text,text,text,text,text,text,numeric,text) from public,anon;
revoke all on function public.pos_set_supplier_active(uuid,boolean) from public,anon;
revoke all on function public.pos_bulk_save_suppliers(jsonb) from public,anon;
grant execute on function public.pos_save_supplier(uuid,text,text,text,text,text,text,text,text,numeric,text) to authenticated;
grant execute on function public.pos_set_supplier_active(uuid,boolean) to authenticated;
grant execute on function public.pos_bulk_save_suppliers(jsonb) to authenticated;


-- Product register. New products start as storefront drafts; editing POS fields never
-- changes the existing storefront publication status.
create or replace function public.pos_register_product(p_data jsonb,p_initial_quantity integer default 0)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_product public.products%rowtype;
  v_name text;
  v_type text;
  v_qty integer := coalesce(p_initial_quantity,0);
  v_cost numeric(12,2);
  v_price numeric(12,2);
  v_min integer;
  v_enabled boolean;
begin
  if (select auth.uid()) is null or not private.pos_can_manage() then
    raise exception 'Manager permission required' using errcode='42501';
  end if;
  if p_data is null or jsonb_typeof(p_data)<>'object' then raise exception 'Product details are required'; end if;
  v_name:=nullif(btrim(coalesce(p_data->>'name','')),'');
  v_type:=coalesce(nullif(p_data->>'fulfillment_type',''),'own_stock');
  v_cost:=coalesce(nullif(p_data->>'purchase_price','')::numeric,0);
  v_price:=coalesce(nullif(p_data->>'selling_price','')::numeric,0);
  v_min:=coalesce(nullif(p_data->>'min_stock_alert','')::integer,5);
  v_enabled:=coalesce(nullif(p_data->>'pos_enabled','')::boolean,true);
  if v_name is null or length(v_name)>200 then raise exception 'Product name is required (max 200 characters)'; end if;
  if v_type not in ('own_stock','dropshipping') then raise exception 'Invalid fulfilment type'; end if;
  if v_qty<0 or v_qty>1000000 or v_min<0 or v_min>1000000 then raise exception 'Invalid initial/minimum quantity'; end if;
  if v_cost<0 or v_price<0 then raise exception 'Cost and selling price cannot be negative'; end if;
  if v_type='dropshipping' and (v_qty>0 or v_enabled) then
    raise exception 'Dropshipping products cannot be enabled for physical POS stock';
  end if;
  insert into public.products
    (name,sku,barcode,brand,description,purchase_price,selling_price,min_stock_alert,
     status,fulfillment_type,pos_enabled,quantity,supplier_id,supplier_ref,supplier_url,supplier_stock_status)
  values
    (v_name,nullif(btrim(coalesce(p_data->>'sku','')),''),
     nullif(btrim(coalesce(p_data->>'barcode','')),''),
     nullif(btrim(coalesce(p_data->>'brand','')),''),
     nullif(btrim(coalesce(p_data->>'description','')),''),
     v_cost,v_price,v_min,'draft',v_type,
     case when v_type='own_stock' then v_enabled else false end,
     0,nullif(p_data->>'supplier_id','')::uuid,
     nullif(btrim(coalesce(p_data->>'supplier_ref','')),''),
     nullif(btrim(coalesce(p_data->>'supplier_url','')),''),
     coalesce(nullif(p_data->>'supplier_stock_status',''),'unknown'))
  returning * into v_product;

  if v_qty>0 then
    perform pg_catalog.set_config('app.inventory_op','on',true);
    update public.products set quantity=v_qty where id=v_product.id;
    insert into public.inventory_movements
      (product_id,movement_type,quantity_change,reserved_change,quantity_after,reserved_after,reason,created_by)
    values
      (v_product.id,'in',v_qty,0,v_qty,0,'POS product register opening stock — legacy/unaged',(select auth.uid()));
  end if;
  return jsonb_build_object('product_id',v_product.id,'name',v_product.name,
    'sku',v_product.sku,'barcode',v_product.barcode,'status',v_product.status,
    'pos_enabled',v_product.pos_enabled,'quantity',v_qty);
end;
$fn$;

create or replace function public.pos_update_product(
  p_product_id uuid,
  p_data jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_product public.products%rowtype;
  v_type text;
  v_cost numeric(12,2);
  v_price numeric(12,2);
  v_min integer;
  v_enabled boolean;
begin
  if (select auth.uid()) is null or not private.pos_can_manage() then
    raise exception 'Manager permission required' using errcode='42501';
  end if;
  select * into v_product from public.products where id=p_product_id for update;
  if not found then raise exception 'Product not found'; end if;
  v_type:=coalesce(nullif(p_data->>'fulfillment_type',''),v_product.fulfillment_type);
  v_cost:=coalesce(nullif(p_data->>'purchase_price','')::numeric,v_product.purchase_price);
  v_price:=coalesce(nullif(p_data->>'selling_price','')::numeric,v_product.selling_price);
  v_min:=coalesce(nullif(p_data->>'min_stock_alert','')::integer,v_product.min_stock_alert);
  v_enabled:=coalesce(nullif(p_data->>'pos_enabled','')::boolean,v_product.pos_enabled);
  if v_type not in ('own_stock','dropshipping') or v_cost<0 or v_price<0 or v_min<0 then raise exception 'Invalid product settings'; end if;
  if v_type='dropshipping' and (v_product.quantity>0 or v_enabled) then
    raise exception 'Physical stock must be zero and POS disabled before changing to dropshipping';
  end if;
  update public.products
     set name=coalesce(nullif(btrim(p_data->>'name'),''),name),
         sku=case when p_data ? 'sku' then nullif(btrim(coalesce(p_data->>'sku','')),'') else sku end,
         barcode=case when p_data ? 'barcode' then nullif(btrim(coalesce(p_data->>'barcode','')),'') else barcode end,
         brand=case when p_data ? 'brand' then nullif(btrim(coalesce(p_data->>'brand','')),'') else brand end,
         description=case when p_data ? 'description' then nullif(btrim(coalesce(p_data->>'description','')),'') else description end,
         purchase_price=v_cost,selling_price=v_price,min_stock_alert=v_min,
         fulfillment_type=v_type,pos_enabled=case when v_type='own_stock' then v_enabled else false end,
         supplier_id=case when p_data ? 'supplier_id' then nullif(p_data->>'supplier_id','')::uuid else supplier_id end,
         supplier_ref=case when p_data ? 'supplier_ref' then nullif(btrim(coalesce(p_data->>'supplier_ref','')),'') else supplier_ref end,
         supplier_url=case when p_data ? 'supplier_url' then nullif(btrim(coalesce(p_data->>'supplier_url','')),'') else supplier_url end,
         supplier_stock_status=case when p_data ? 'supplier_stock_status' then coalesce(nullif(p_data->>'supplier_stock_status',''),'unknown') else supplier_stock_status end
   where id=p_product_id
   returning * into v_product;
  return jsonb_build_object('product_id',v_product.id,'name',v_product.name,
    'sku',v_product.sku,'barcode',v_product.barcode,'status',v_product.status,
    'pos_enabled',v_product.pos_enabled,'quantity',v_product.quantity);
end;
$fn$;

-- Safe cashier catalogue lookup: deliberately excludes purchase_price and other cost data.
create or replace function public.pos_search_products(p_query text default null)
returns table(
  id uuid,name text,sku text,barcode text,selling_price numeric,
  quantity integer,reserved_quantity integer,available_quantity integer
)
language sql
stable
security definer
set search_path = ''
as $fn$
  select p.id,p.name,p.sku,p.barcode,p.selling_price,p.quantity,p.reserved_quantity,
         greatest(0,p.quantity-p.reserved_quantity)::integer
    from public.products p
   where p.fulfillment_type='own_stock'
     and p.pos_enabled=true
     and (select auth.uid()) is not null
     and (
       (select public.is_admin())
       or exists(select 1 from public.pos_staff s where s.user_id=(select auth.uid()) and s.active and s.staff_role in ('manager','cashier'))
     )
     and (
       nullif(btrim(coalesce(p_query,'')),'') is null
       or p.name ilike '%'||left(btrim(p_query),80)||'%'
       or coalesce(p.sku,'') ilike '%'||left(btrim(p_query),80)||'%'
       or coalesce(p.barcode,'')=btrim(p_query)
     )
   order by p.name
   limit 100;
$fn$;

create or replace function public.pos_bulk_register_products(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_row jsonb;
  v_result jsonb;
  v_results jsonb := '[]'::jsonb;
  v_count integer := 0;
begin
  if (select auth.uid()) is null or not private.pos_can_manage() then
    raise exception 'Manager permission required' using errcode='42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows)<>'array'
     or jsonb_array_length(p_rows)<1 or jsonb_array_length(p_rows)>500 then
    raise exception 'Import must contain between 1 and 500 product rows';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_rows) x(value)
    group by lower(regexp_replace(btrim(coalesce(x.value->>'sku','')),'[[:space:]]+','','g'))
    having nullif(lower(regexp_replace(btrim(coalesce(x.value->>'sku','')),'[[:space:]]+','','g')),'') is not null and count(*)>1
  ) then raise exception 'Duplicate SKUs in import'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_rows) x(value)
    group by btrim(coalesce(x.value->>'barcode',''))
    having nullif(btrim(coalesce(x.value->>'barcode','')),'') is not null and count(*)>1
  ) then raise exception 'Duplicate barcodes in import'; end if;
  for v_row in select value from jsonb_array_elements(p_rows)
  loop
    if exists(select 1 from public.products p where nullif(btrim(coalesce(v_row->>'sku','')),'') is not null and lower(p.sku)=lower(btrim(v_row->>'sku'))) then
      raise exception 'Product SKU already exists: %',v_row->>'sku';
    end if;
    if exists(select 1 from public.products p where nullif(btrim(coalesce(v_row->>'barcode','')),'') is not null and p.barcode=btrim(v_row->>'barcode')) then
      raise exception 'Product barcode already exists: %',v_row->>'barcode';
    end if;
  end loop;
  for v_row in select value from jsonb_array_elements(p_rows)
  loop
    v_result:=public.pos_register_product(v_row,coalesce(nullif(v_row->>'initial_quantity','')::integer,0));
    v_results:=v_results||jsonb_build_array(v_result);
    v_count:=v_count+1;
  end loop;
  return jsonb_build_object('imported',v_count,'products',v_results);
end;
$fn$;

revoke all on function public.pos_register_product(jsonb,integer) from public,anon;
revoke all on function public.pos_update_product(uuid,jsonb) from public,anon;
revoke all on function public.pos_search_products(text) from public,anon;
revoke all on function public.pos_bulk_register_products(jsonb) from public,anon;
grant execute on function public.pos_register_product(jsonb,integer) to authenticated;
grant execute on function public.pos_update_product(uuid,jsonb) to authenticated;
grant execute on function public.pos_search_products(text) to authenticated;
grant execute on function public.pos_bulk_register_products(jsonb) to authenticated;

commit;
