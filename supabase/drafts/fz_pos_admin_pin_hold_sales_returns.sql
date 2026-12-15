-- FZ POS Admin PIN, held bills and item-level customer sales returns.
-- DRAFT / STAGING ONLY. Do not apply to production until staging tests and explicit approval.
begin;

create table if not exists public.pos_admin_pin_credentials (
  admin_user_id uuid primary key references auth.users(id) on delete restrict,
  pin_hash text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.pos_admin_pin_attempts (
  actor_id uuid primary key references auth.users(id) on delete cascade,
  failed_attempts integer not null default 0 check (failed_attempts between 0 and 5),
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
create table if not exists public.pos_admin_pin_audit (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references auth.users(id) on delete restrict,
  admin_user_id uuid references auth.users(id) on delete set null,
  action text not null check (action in ('remove_item','hold_bill','sales_return','settings_access','pin_change')),
  reference text,
  success boolean not null,
  created_at timestamptz not null default now()
);
create index if not exists pos_admin_pin_audit_created_idx on public.pos_admin_pin_audit(created_at desc);
alter table public.pos_admin_pin_credentials enable row level security;
alter table public.pos_admin_pin_attempts enable row level security;
alter table public.pos_admin_pin_audit enable row level security;
revoke all on public.pos_admin_pin_credentials,public.pos_admin_pin_attempts,public.pos_admin_pin_audit from public,anon,authenticated;

create table if not exists public.pos_held_bills (
  id uuid primary key default gen_random_uuid(),
  cashier_id uuid not null references auth.users(id) on delete restrict,
  register_session_id uuid not null references public.pos_register_sessions(id) on delete restrict,
  cart jsonb not null check (jsonb_typeof(cart)='array' and jsonb_array_length(cart) between 1 and 100),
  discount_total numeric(12,2) not null default 0 check (discount_total>=0),
  customer_name text,
  customer_phone text,
  tender jsonb not null default '{"cash":0,"card":0,"other":0}'::jsonb check (jsonb_typeof(tender)='object'),
  status text not null default 'held' check (status in ('held','resumed','cancelled')),
  approved_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  resumed_at timestamptz
);
create index if not exists pos_held_bills_cashier_status_idx on public.pos_held_bills(cashier_id,status,created_at desc);
alter table public.pos_held_bills enable row level security;
revoke all on public.pos_held_bills from public,anon,authenticated;

-- Customer-returned stock is tracked as its own FIFO layer, not mislabelled as a purchase.
alter table public.inventory_batches
  add column if not exists source_type text not null default 'purchase';
alter table public.inventory_batches
  drop constraint if exists inventory_batches_source_type_check;
alter table public.inventory_batches
  add constraint inventory_batches_source_type_check
  check (source_type in ('purchase','customer_return'));
alter table public.inventory_batches
  alter column purchase_invoice_id drop not null,
  alter column purchase_invoice_line_id drop not null;
alter table public.inventory_batches
  drop constraint if exists inventory_batches_source_links_check;
alter table public.inventory_batches
  add constraint inventory_batches_source_links_check
  check (
    (source_type='purchase' and purchase_invoice_id is not null and purchase_invoice_line_id is not null)
    or
    (source_type='customer_return' and purchase_invoice_id is null and purchase_invoice_line_id is null)
  );

create table if not exists public.pos_sale_returns (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.pos_sales(id) on delete restrict,
  refund_method text not null check (refund_method in ('cash','card','other')),
  refund_reference text,
  refund_total numeric(12,2) not null check (refund_total>=0),
  reason text not null,
  restock boolean not null default true,
  cashier_id uuid not null references auth.users(id) on delete restrict,
  approved_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
create table if not exists public.pos_sale_return_items (
  id uuid primary key default gen_random_uuid(),
  return_id uuid not null references public.pos_sale_returns(id) on delete restrict,
  sale_item_id uuid not null references public.pos_sale_items(id) on delete restrict,
  product_id uuid not null references public.products(id) on delete restrict,
  returned_quantity integer not null check (returned_quantity>0),
  refund_amount numeric(12,2) not null check (refund_amount>=0),
  restocked boolean not null,
  inventory_batch_id uuid references public.inventory_batches(id) on delete restrict,
  unit_cost_snapshot numeric(12,2) not null check (unit_cost_snapshot>=0),
  created_at timestamptz not null default now()
);
create index if not exists pos_sale_return_items_sale_item_idx on public.pos_sale_return_items(sale_item_id);
alter table public.pos_sale_returns enable row level security;
alter table public.pos_sale_return_items enable row level security;
revoke all on public.pos_sale_returns,public.pos_sale_return_items from public,anon,authenticated;
alter table public.pos_refunds add column if not exists return_id uuid references public.pos_sale_returns(id) on delete restrict;

create or replace function private.pos_require_admin_pin(p_pin text,p_action text,p_reference text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid := (select auth.uid());
  v_admin uuid;
  v_hash text;
  v_attempts integer;
  v_locked timestamptz;
begin
  if v_actor is null or p_action not in ('remove_item','hold_bill','sales_return','settings_access','pin_change') then
    return null;
  end if;
  select a.actor_id into v_actor
    from public.pos_admin_pin_attempts a
   where a.actor_id=(select auth.uid()) and a.locked_until>now();
  if found then
    insert into public.pos_admin_pin_audit(actor_id,action,reference,success)
    values((select auth.uid()),p_action,left(p_reference,160),false);
    return null;
  end if;

  select c.admin_user_id,c.pin_hash into v_admin,v_hash
    from public.pos_admin_pin_credentials c
    join public.profiles p on p.id=c.admin_user_id and p.role='admin'
   order by c.updated_at desc limit 1;

  if v_admin is null then return null; end if;

  if p_pin is null or p_pin !~ '^[0-9]{4}$'
     or extensions.crypt(p_pin,v_hash) is distinct from v_hash then
    insert into public.pos_admin_pin_attempts(actor_id,failed_attempts,locked_until,updated_at)
    values((select auth.uid()),1,null,now())
    on conflict(actor_id) do update
      set failed_attempts=least(public.pos_admin_pin_attempts.failed_attempts+1,5),
          locked_until=case when public.pos_admin_pin_attempts.failed_attempts+1>=5
                            then now()+interval '15 minutes' else null end,
          updated_at=now()
    returning failed_attempts,locked_until into v_attempts,v_locked;
    insert into public.pos_admin_pin_audit(actor_id,admin_user_id,action,reference,success)
    values((select auth.uid()),v_admin,p_action,left(p_reference,160),false);
    return null;
  end if;

  insert into public.pos_admin_pin_attempts(actor_id,failed_attempts,locked_until,updated_at)
  values((select auth.uid()),0,null,now())
  on conflict(actor_id) do update set failed_attempts=0,locked_until=null,updated_at=now();

  insert into public.pos_admin_pin_audit(actor_id,admin_user_id,action,reference,success)
  values((select auth.uid()),v_admin,p_action,left(p_reference,160),true);
  return v_admin;
end;
$fn$;
revoke all on function private.pos_require_admin_pin(text,text,text) from public,anon,authenticated;

create or replace function public.pos_admin_pin_status()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if (select auth.uid()) is null or not (select public.is_admin()) then
    raise exception 'Admin ID required' using errcode='42501';
  end if;
  return jsonb_build_object('configured',exists(
    select 1 from public.pos_admin_pin_credentials where admin_user_id=(select auth.uid())
  ));
end;
$fn$;

create or replace function public.pos_admin_pin_set(p_new_pin text,p_current_pin text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare v_admin uuid;
begin
  if (select auth.uid()) is null or not (select public.is_admin()) then
    raise exception 'Admin ID required' using errcode='42501';
  end if;
  if p_new_pin is null or p_new_pin !~ '^[0-9]{4}$' then
    raise exception 'PIN must be exactly four digits';
  end if;
  if exists(select 1 from public.pos_admin_pin_credentials where admin_user_id=(select auth.uid())) then
    v_admin:=private.pos_require_admin_pin(p_current_pin,'pin_change','admin_pin_update');
    if v_admin is null or v_admin<>(select auth.uid()) then
      return jsonb_build_object('ok',false,'message','Current Admin PIN is incorrect or locked.');
    end if;
  end if;
  insert into public.pos_admin_pin_credentials(admin_user_id,pin_hash,created_at,updated_at)
  values((select auth.uid()),extensions.crypt(p_new_pin,extensions.gen_salt('bf',12)),now(),now())
  on conflict(admin_user_id) do update
    set pin_hash=excluded.pin_hash,updated_at=now();
  return jsonb_build_object('ok',true,'message','Admin PIN saved securely.');
end;
$fn$;

create or replace function public.pos_admin_pin_authorize(p_pin text,p_action text,p_reference text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare v_admin uuid;
begin
  if (select auth.uid()) is null or not private.pos_can_sell() then
    raise exception 'POS staff permission required' using errcode='42501';
  end if;
  if p_action not in ('remove_item','settings_access') then
    raise exception 'Unsupported PIN approval action';
  end if;
  v_admin:=private.pos_require_admin_pin(p_pin,p_action,p_reference);
  if v_admin is null then
    return jsonb_build_object('ok',false,'message','Admin PIN incorrect, not configured, or temporarily locked.');
  end if;
  return jsonb_build_object('ok',true,'admin_user_id',v_admin);
end;
$fn$;

create or replace function public.pos_hold_bill(
  p_admin_pin text,p_register_session_id uuid,p_cart jsonb,p_discount_total numeric,
  p_customer_name text,p_customer_phone text,p_tender jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_admin uuid;
  v_session public.pos_register_sessions%rowtype;
  v_line jsonb;
  v_product public.products%rowtype;
  v_id uuid;
  v_qty integer;
begin
  if (select auth.uid()) is null or not private.pos_can_sell() then
    raise exception 'POS staff permission required' using errcode='42501';
  end if;
  v_admin:=private.pos_require_admin_pin(p_admin_pin,'hold_bill','register:'||coalesce(p_register_session_id::text,''));
  if v_admin is null then return jsonb_build_object('ok',false,'message','Admin PIN incorrect, not configured, or temporarily locked.'); end if;
  if p_cart is null or jsonb_typeof(p_cart)<>'array' or jsonb_array_length(p_cart)<1 or jsonb_array_length(p_cart)>100 then
    raise exception 'A held bill must contain 1 to 100 lines';
  end if;
  if p_tender is null or jsonb_typeof(p_tender)<>'object' then raise exception 'Invalid tender data'; end if;
  if coalesce(p_discount_total,0)<0 then raise exception 'Invalid discount'; end if;
  select * into v_session from public.pos_register_sessions
   where id=p_register_session_id and cashier_id=(select auth.uid()) and status='open' for update;
  if not found then raise exception 'Open register session not found'; end if;
  for v_line in select value from jsonb_array_elements(p_cart) loop
    v_id:=nullif(v_line->>'product_id','')::uuid;
    v_qty:=nullif(v_line->>'quantity','')::integer;
    if v_id is null or v_qty is null or v_qty<1 then raise exception 'Invalid held bill line'; end if;
    select * into v_product from public.products where id=v_id for update;
    if not found or v_product.fulfillment_type<>'own_stock' or not v_product.pos_enabled
       or v_qty>v_product.quantity-v_product.reserved_quantity then
      raise exception 'Held bill contains an unavailable product';
    end if;
  end loop;
  insert into public.pos_held_bills(cashier_id,register_session_id,cart,discount_total,customer_name,customer_phone,tender,approved_by)
  values((select auth.uid()),p_register_session_id,p_cart,round(coalesce(p_discount_total,0),2),
    nullif(left(btrim(coalesce(p_customer_name,'')),160),''),nullif(left(btrim(coalesce(p_customer_phone,'')),40),''),
    p_tender,v_admin) returning id into v_id;
  return jsonb_build_object('ok',true,'held_bill_id',v_id);
end;
$fn$;

create or replace function public.pos_list_held_bills()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if (select auth.uid()) is null or not private.pos_can_sell() then
    raise exception 'POS staff permission required' using errcode='42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'id',h.id,'cashier_id',h.cashier_id,'cart',h.cart,'discount_total',h.discount_total,
    'customer_name',h.customer_name,'customer_phone',h.customer_phone,'tender',h.tender,'created_at',h.created_at
  ) order by h.created_at desc)
  from public.pos_held_bills h
  where h.status='held' and (h.cashier_id=(select auth.uid()) or private.pos_can_manage())), '[]'::jsonb);
end;
$fn$;

create or replace function public.pos_resume_held_bill(p_held_bill_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare v public.pos_held_bills%rowtype;
begin
  if (select auth.uid()) is null or not private.pos_can_sell() then
    raise exception 'POS staff permission required' using errcode='42501';
  end if;
  select * into v from public.pos_held_bills
   where id=p_held_bill_id and status='held'
     and (cashier_id=(select auth.uid()) or private.pos_can_manage())
   for update;
  if not found then raise exception 'Held bill not found or access denied'; end if;
  update public.pos_held_bills set status='resumed',resumed_at=now() where id=v.id;
  return jsonb_build_object('ok',true,'cart',v.cart,'discount_total',v.discount_total,
    'customer_name',v.customer_name,'customer_phone',v.customer_phone,'tender',v.tender);
end;
$fn$;

create or replace function public.pos_lookup_sale(p_receipt_number bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare v_sale public.pos_sales%rowtype;
begin
  if (select auth.uid()) is null or not private.pos_can_sell() then
    raise exception 'POS staff permission required' using errcode='42501';
  end if;
  if p_receipt_number is null or p_receipt_number<1 then raise exception 'Enter a valid receipt number'; end if;
  select * into v_sale from public.pos_sales where receipt_number=p_receipt_number;
  if not found then return jsonb_build_object('found',false); end if;
  return jsonb_build_object(
    'found',true,'sale_id',v_sale.id,'receipt_number',v_sale.receipt_number,
    'created_at',v_sale.created_at,'status',v_sale.status,'customer_name',v_sale.customer_name,
    'customer_phone',v_sale.customer_phone,'grand_total',v_sale.grand_total,
    'items',coalesce((select jsonb_agg(jsonb_build_object(
      'sale_item_id',i.id,'product_id',i.product_id,'name',i.product_name_snapshot,
      'barcode',i.barcode_snapshot,'quantity',i.quantity,'unit_price',i.unit_price,
      'line_total',i.line_total,'unit_cost',i.unit_cost_snapshot,
      'returned_quantity',coalesce((select sum(ri.returned_quantity) from public.pos_sale_return_items ri where ri.sale_item_id=i.id),0)
    ) order by i.id) from public.pos_sale_items i where i.sale_id=v_sale.id),'[]'::jsonb)
  );
end;
$fn$;

create or replace function public.pos_return_sale_item(
  p_admin_pin text,p_sale_id uuid,p_sale_item_id uuid,p_quantity integer,
  p_refund_method text,p_refund_reference text,p_reason text,p_restock boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_admin uuid;
  v_sale public.pos_sales%rowtype;
  v_item public.pos_sale_items%rowtype;
  v_product public.products%rowtype;
  v_return_id uuid;
  v_batch_id uuid;
  v_already integer;
  v_refunded numeric(12,2);
  v_remaining integer;
  v_new_qty bigint;
begin
  if (select auth.uid()) is null or not private.pos_can_sell() then
    raise exception 'POS staff permission required' using errcode='42501';
  end if;
  v_admin:=private.pos_require_admin_pin(p_admin_pin,'sales_return',coalesce(p_sale_id::text,''));
  if v_admin is null then return jsonb_build_object('ok',false,'message','Admin PIN incorrect, not configured, or temporarily locked.'); end if;
  if p_quantity is null or p_quantity<1 or p_refund_method not in ('cash','card','other')
     or nullif(btrim(coalesce(p_reason,'')),'') is null or p_restock is null then
    raise exception 'Return quantity, refund method, reason and restock choice are required';
  end if;
  select * into v_sale from public.pos_sales where id=p_sale_id for update;
  if not found or v_sale.status not in ('completed','partially_returned') then
    raise exception 'Sale is not eligible for a customer return';
  end if;
  select * into v_item from public.pos_sale_items where id=p_sale_item_id and sale_id=p_sale_id for update;
  if not found then raise exception 'Sale item not found'; end if;
  select coalesce(sum(returned_quantity),0) into v_already
    from public.pos_sale_return_items where sale_item_id=v_item.id;
  v_remaining:=v_item.quantity-v_already;
  if p_quantity>v_remaining then raise exception 'Return quantity exceeds the unreturned quantity'; end if;
  if p_restock then
    select * into v_product from public.products where id=v_item.product_id for update;
    if not found or v_product.fulfillment_type<>'own_stock' then
      raise exception 'Only own-stock products can be restocked';
    end if;
  end if;
  if p_quantity=v_remaining then
    select v_item.line_total-coalesce(sum(refund_amount),0) into v_refunded
      from public.pos_sale_return_items where sale_item_id=v_item.id;
  else
    v_refunded:=round(v_item.line_total*p_quantity/v_item.quantity,2);
  end if;
  insert into public.pos_sale_returns(sale_id,refund_method,refund_reference,refund_total,reason,restock,cashier_id,approved_by)
  values(p_sale_id,p_refund_method,nullif(left(btrim(coalesce(p_refund_reference,'')),160),''),v_refunded,
    left(btrim(p_reason),1000),p_restock,(select auth.uid()),v_admin)
  returning id into v_return_id;

  if p_restock then
    v_new_qty:=v_product.quantity::bigint+p_quantity;
    if v_new_qty>2147483647 then raise exception 'Stock quantity overflow'; end if;
    perform pg_catalog.set_config('app.inventory_op','on',true);
    update public.products set quantity=v_new_qty::integer where id=v_product.id;
    insert into public.inventory_batches(product_id,purchase_invoice_id,purchase_invoice_line_id,
      grn_posted_at,received_quantity,remaining_quantity,unit_cost,source_type)
    values(v_product.id,null,null,now(),p_quantity,p_quantity,v_item.unit_cost_snapshot,'customer_return')
    returning id into v_batch_id;
    insert into public.inventory_movements(product_id,movement_type,quantity_change,reserved_change,
      quantity_after,reserved_after,reason,created_by)
    values(v_product.id,'return',p_quantity,0,v_new_qty::integer,v_product.reserved_quantity,
      left('Customer return receipt #'||v_sale.receipt_number,300),(select auth.uid()));
  end if;

  insert into public.pos_sale_return_items(return_id,sale_item_id,product_id,returned_quantity,
    refund_amount,restocked,inventory_batch_id,unit_cost_snapshot)
  values(v_return_id,v_item.id,v_item.product_id,p_quantity,v_refunded,p_restock,v_batch_id,v_item.unit_cost_snapshot);

  if v_refunded>0 then
    insert into public.pos_refunds(sale_id,return_id,refund_method,amount,reference,reason,created_by)
    values(p_sale_id,v_return_id,p_refund_method,v_refunded,
      nullif(left(btrim(coalesce(p_refund_reference,'')),160),''),left(btrim(p_reason),1000),(select auth.uid()));
  end if;

  update public.pos_sales s set status=case
    when not exists (
      select 1 from public.pos_sale_items i
      where i.sale_id=s.id and
        coalesce((select sum(ri.returned_quantity) from public.pos_sale_return_items ri where ri.sale_item_id=i.id),0)<i.quantity
    ) then 'returned'
    else 'partially_returned'
  end where s.id=p_sale_id;

  return jsonb_build_object('ok',true,'return_id',v_return_id,'sale_id',p_sale_id,
    'returned_quantity',p_quantity,'refund_amount',v_refunded,'restocked',p_restock,'inventory_batch_id',v_batch_id);
end;
$fn$;

revoke all on function public.pos_admin_pin_status() from public,anon;
revoke all on function public.pos_admin_pin_set(text,text) from public,anon;
revoke all on function public.pos_admin_pin_authorize(text,text,text) from public,anon;
revoke all on function public.pos_hold_bill(text,uuid,jsonb,numeric,text,text,jsonb) from public,anon;
revoke all on function public.pos_list_held_bills() from public,anon;
revoke all on function public.pos_resume_held_bill(uuid) from public,anon;
revoke all on function public.pos_lookup_sale(bigint) from public,anon;
revoke all on function public.pos_return_sale_item(text,uuid,uuid,integer,text,text,text,boolean) from public,anon;
grant execute on function public.pos_admin_pin_status() to authenticated;
grant execute on function public.pos_admin_pin_set(text,text) to authenticated;
grant execute on function public.pos_admin_pin_authorize(text,text,text) to authenticated;
grant execute on function public.pos_hold_bill(text,uuid,jsonb,numeric,text,text,jsonb) to authenticated;
grant execute on function public.pos_list_held_bills() to authenticated;
grant execute on function public.pos_resume_held_bill(uuid) to authenticated;
grant execute on function public.pos_lookup_sale(bigint) to authenticated;
grant execute on function public.pos_return_sale_item(text,uuid,uuid,integer,text,text,text,boolean) to authenticated;

commit;
