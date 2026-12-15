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
as $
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
$;

create or replace function public.pos_set_supplier_active(p_supplier_id uuid,p_active boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $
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
$;

-- CSV imports are one atomic transaction: any invalid row rejects the complete batch.
create or replace function public.pos_bulk_save_suppliers(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $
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
      select 1 from jsonb_array_elements(p_rows) x(value)
       where lower(regexp_replace(btrim(coalesce(x.value->>'name','')),'[[:space:]]+','','g'))=
             lower(regexp_replace(v_name,'[[:space:]]+','','g'))
         and x.value <> v_row
    ) then raise exception 'Duplicate supplier name in import: %',v_name; end if;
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
$;

revoke all on function public.pos_save_supplier(uuid,text,text,text,text,text,text,text,text,numeric,text) from public,anon;
revoke all on function public.pos_set_supplier_active(uuid,boolean) from public,anon;
revoke all on function public.pos_bulk_save_suppliers(jsonb) from public,anon;
grant execute on function public.pos_save_supplier(uuid,text,text,text,text,text,text,text,text,numeric,text) to authenticated;
grant execute on function public.pos_set_supplier_active(uuid,boolean) to authenticated;
grant execute on function public.pos_bulk_save_suppliers(jsonb) to authenticated;

commit;
