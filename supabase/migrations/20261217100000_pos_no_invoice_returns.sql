-- FZ POS: controlled no-invoice customer returns.
-- Separate audit trail; Admin PIN required; stock is restored only when approved as sellable.
begin;
create table if not exists public.pos_no_invoice_returns (
 id uuid primary key default gen_random_uuid(), return_receipt_number bigint not null default nextval('public.pos_return_receipt_number_seq'),
 register_session_id uuid not null references public.pos_register_sessions(id), cashier_id uuid not null references auth.users(id), approved_by uuid not null references auth.users(id),
 refund_method text not null check(refund_method in ('cash','card','other')), refund_reference text,
 refund_total numeric(12,2) not null check(refund_total>=0), reason text not null, created_at timestamptz not null default now(),
 constraint pos_no_invoice_returns_receipt_uidx unique(return_receipt_number));
create table if not exists public.pos_no_invoice_return_items (
 id uuid primary key default gen_random_uuid(), return_id uuid not null references public.pos_no_invoice_returns(id) on delete restrict,
 product_id uuid not null references public.products(id), product_name_snapshot text not null, barcode_snapshot text,
 returned_quantity integer not null check(returned_quantity>0), unit_price numeric(12,2) not null check(unit_price>=0),
 refund_amount numeric(12,2) not null check(refund_amount>=0), unit_cost_snapshot numeric(12,2) not null check(unit_cost_snapshot>=0),
 restocked boolean not null default false, inventory_batch_id uuid references public.inventory_batches(id), created_at timestamptz not null default now());
create index if not exists pos_no_invoice_returns_session_idx on public.pos_no_invoice_returns(register_session_id,created_at);
create index if not exists pos_no_invoice_return_items_return_idx on public.pos_no_invoice_return_items(return_id);
alter table public.pos_no_invoice_returns enable row level security; alter table public.pos_no_invoice_return_items enable row level security;
revoke all on public.pos_no_invoice_returns,public.pos_no_invoice_return_items from anon,authenticated;
create or replace function public.pos_search_return_products(p_query text)
returns table(id uuid,name text,sku text,barcode text,selling_price numeric,purchase_price numeric,quantity integer)
language sql stable security definer set search_path=''
as $fn$ select p.id,p.name,p.sku,p.barcode,p.selling_price,p.purchase_price,p.quantity from public.products p
where (select auth.uid()) is not null and private.pos_can_sell() and p.fulfillment_type='own_stock' and p.pos_enabled=true
and nullif(btrim(coalesce(p_query,'')),'') is not null and (p.barcode=btrim(p_query) or coalesce(p.sku,'')=btrim(p_query) or p.name ilike '%'||left(btrim(p_query),80)||'%')
order by case when p.barcode=btrim(p_query) then 0 when p.sku=btrim(p_query) then 1 else 2 end,p.name limit 30; $fn$;
revoke all on function public.pos_search_return_products(text) from public,anon; grant execute on function public.pos_search_return_products(text) to authenticated;
create or replace function public.pos_process_no_invoice_return(p_admin_pin text,p_register_session_id uuid,p_product_id uuid,p_quantity integer,p_refund_method text,p_refund_reference text,p_refund_amount numeric,p_reason text,p_restock boolean)
returns jsonb language plpgsql security definer set search_path=''
as $fn$
declare v_actor uuid := (select auth.uid()); v_admin uuid; v_session public.pos_register_sessions%rowtype; v_product public.products%rowtype; v_return_id uuid; v_receipt bigint; v_batch uuid; v_stock bigint; v_refund numeric(12,2);
begin
if v_actor is null or not private.pos_can_sell() then raise exception 'POS staff permission required' using errcode='42501'; end if;
select * into v_session from public.pos_register_sessions where id=p_register_session_id and cashier_id=v_actor and status='open' for update;
if not found then raise exception 'Open register shift not found for this cashier'; end if;
if p_quantity is null or p_quantity<1 or p_quantity>1000 or p_refund_method not in ('cash','card','other') or p_refund_amount is null or p_refund_amount<0 or p_refund_amount>999999 or nullif(btrim(coalesce(p_reason,'')),'') is null or p_restock is null then raise exception 'Return quantity, refund amount, method, reason and stock decision are required'; end if;
select * into v_product from public.products where id=p_product_id for update;
if not found or v_product.fulfillment_type<>'own_stock' or not v_product.pos_enabled then raise exception 'Only POS-enabled own-stock products can be returned'; end if;
v_admin:=private.pos_require_admin_pin(p_admin_pin,'sales_return','NO-INVOICE:'||p_product_id::text);
if v_admin is null then return jsonb_build_object('ok',false,'message','Admin PIN incorrect, not configured, or temporarily locked.'); end if;
if v_admin=v_actor then return jsonb_build_object('ok',false,'message','A different Admin account must approve this return.'); end if;
v_refund:=round(p_refund_amount,2);
insert into public.pos_no_invoice_returns(register_session_id,cashier_id,approved_by,refund_method,refund_reference,refund_total,reason) values(p_register_session_id,v_actor,v_admin,p_refund_method,nullif(left(btrim(coalesce(p_refund_reference,'')),160),''),v_refund,left(btrim(p_reason),1000)) returning id,return_receipt_number into v_return_id,v_receipt;
if p_restock then v_stock:=v_product.quantity::bigint+p_quantity; if v_stock>2147483647 then raise exception 'Stock quantity overflow'; end if; perform pg_catalog.set_config('app.inventory_op','on',true); update public.products set quantity=v_stock::integer where id=v_product.id;
insert into public.inventory_batches(product_id,purchase_invoice_id,purchase_invoice_line_id,grn_posted_at,received_quantity,remaining_quantity,unit_cost,source_type) values(v_product.id,null,null,now(),p_quantity,p_quantity,v_product.purchase_price,'customer_return') returning id into v_batch;
insert into public.inventory_movements(product_id,movement_type,quantity_change,reserved_change,quantity_after,reserved_after,reason,created_by) values(v_product.id,'return',p_quantity,0,v_stock::integer,v_product.reserved_quantity,left('No-invoice customer return receipt #'||v_receipt,300),v_actor); end if;
insert into public.pos_no_invoice_return_items(return_id,product_id,product_name_snapshot,barcode_snapshot,returned_quantity,unit_price,refund_amount,unit_cost_snapshot,restocked,inventory_batch_id) values(v_return_id,v_product.id,v_product.name,v_product.barcode,p_quantity,v_product.selling_price,v_refund,v_product.purchase_price,p_restock,v_batch);
return jsonb_build_object('ok',true,'return_id',v_return_id,'return_receipt_number',v_receipt,'original_receipt_number',null,'product_name',v_product.name,'barcode',v_product.barcode,'returned_quantity',p_quantity,'unit_price',v_product.selling_price,'refund_amount',v_refund,'refund_method',p_refund_method,'reason',left(btrim(p_reason),1000),'cashier_id',v_actor,'approved_by',v_admin,'created_at',now(),'restocked',p_restock,'inventory_batch_id',v_batch);
end; $fn$;
revoke all on function public.pos_process_no_invoice_return(text,uuid,uuid,integer,text,text,numeric,text,boolean) from public,anon; grant execute on function public.pos_process_no_invoice_return(text,uuid,uuid,integer,text,text,numeric,text,boolean) to authenticated;
CREATE OR REPLACE FUNCTION public.pos_get_x_report(p_session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_session public.pos_register_sessions%rowtype;
  v_staff record;
  v_sales jsonb;
  v_returns jsonb;
  v_no_invoice_returns jsonb;
  v_no_invoice_cash_refunds numeric(12,2);
  v_no_invoice_refunds numeric(12,2);
  v_summary jsonb;
  v_expected numeric(12,2);
  v_cash_refunds numeric(12,2);
  v_refund_total numeric(12,2);
  v_cash_payments numeric(12,2);
  v_card_payments numeric(12,2);
  v_other_payments numeric(12,2);
begin
  if (select auth.uid()) is null or not private.pos_can_sell() then
    raise exception 'POS staff permission required' using errcode='42501';
  end if;

  select * into v_session
    from public.pos_register_sessions
   where id=p_session_id
   ;
  if not found then raise exception 'Register shift not found'; end if;
  if v_session.cashier_id<>(select auth.uid()) and not private.pos_can_manage() then
    raise exception 'You can view only your own register shift' using errcode='42501';
  end if;

  select s.staff_code,s.display_name,s.staff_role
    into v_staff from public.pos_staff s where s.user_id=v_session.cashier_id;

  select coalesce(sum(p.amount) filter(where p.payment_method='cash'),0),
         coalesce(sum(p.amount) filter(where p.payment_method='card'),0),
         coalesce(sum(p.amount) filter(where p.payment_method='other'),0)
    into v_cash_payments,v_card_payments,v_other_payments
    from public.pos_payments p
    join public.pos_sales s on s.id=p.sale_id
   where s.register_session_id=p_session_id and s.status in ('completed','voided','partially_returned','returned');

  select coalesce(sum(r.amount) filter(where r.refund_method='cash'),0),
         coalesce(sum(r.amount),0)
    into v_cash_refunds,v_refund_total
    from public.pos_refunds r
    join public.pos_sales s on s.id=r.sale_id
   where s.register_session_id=p_session_id;

  v_expected:=round(v_session.opening_cash+v_cash_payments
    -coalesce((select sum(s.change_given) from public.pos_sales s
       where s.register_session_id=p_session_id and s.status in ('completed','voided','partially_returned','returned')
         and exists(select 1 from public.pos_payments p where p.sale_id=s.id and p.payment_method='cash')),0)
    -v_cash_refunds,2);

  select coalesce(jsonb_agg(jsonb_build_object(
      'receipt_number',s.receipt_number,'created_at',s.created_at,'status',s.status,
      'subtotal',s.subtotal,'discount_total',s.discount_total,'vat_total',s.vat_total,
      'grand_total',s.grand_total,'change_given',s.change_given,
      'items',coalesce((select jsonb_agg(jsonb_build_object(
        'name',i.product_name_snapshot,'barcode',i.barcode_snapshot,
        'quantity',i.quantity,'unit_price',i.unit_price,'discount',i.discount_amount,
        'vat',i.vat_amount,'line_total',i.line_total) order by i.id)
        from public.pos_sale_items i where i.sale_id=s.id),'[]'::jsonb),
      'payments',coalesce((select jsonb_agg(jsonb_build_object(
        'method',p.payment_method,'amount',p.amount,'reference',p.reference) order by p.created_at,p.id)
        from public.pos_payments p where p.sale_id=s.id),'[]'::jsonb)
    ) order by s.created_at,s.receipt_number),'[]'::jsonb)
    into v_sales
    from public.pos_sales s
   where s.register_session_id=p_session_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'receipt_number',s.receipt_number,'return_receipt_number',r.return_receipt_number,'return_id',r.id,'created_at',r.created_at,
      'refund_method',r.refund_method,'refund_reference',r.refund_reference,
      'refund_total',r.refund_total,'reason',r.reason,'restock',r.restock,
      'items',coalesce((select jsonb_agg(jsonb_build_object(
        'name',i.product_name_snapshot,'quantity',ri.returned_quantity,
        'refund_amount',ri.refund_amount,'restocked',ri.restocked)
        order by ri.id)
        from public.pos_sale_return_items ri
        join public.pos_sale_items i on i.id=ri.sale_item_id
        where ri.return_id=r.id),'[]'::jsonb)
    ) order by r.created_at,r.id),'[]'::jsonb)
    into v_returns
    from public.pos_sale_returns r
    join public.pos_sales s on s.id=r.sale_id
   where s.register_session_id=p_session_id;

  select coalesce(sum(r.refund_total) filter(where r.refund_method='cash'),0),coalesce(sum(r.refund_total),0)
   into v_no_invoice_cash_refunds,v_no_invoice_refunds from public.pos_no_invoice_returns r where r.register_session_id=p_session_id;
  v_cash_refunds:=v_cash_refunds+v_no_invoice_cash_refunds; v_refund_total:=v_refund_total+v_no_invoice_refunds;
  v_expected:=round(v_session.opening_cash+v_cash_payments
    -coalesce((select sum(s.change_given) from public.pos_sales s
       where s.register_session_id=p_session_id and s.status in ('completed','voided','partially_returned','returned')
         and exists(select 1 from public.pos_payments p where p.sale_id=s.id and p.payment_method='cash')),0)
    -v_cash_refunds,2);
  select coalesce(jsonb_agg(jsonb_build_object('receipt_number',null,'return_receipt_number',r.return_receipt_number,'return_id',r.id,
   'created_at',r.created_at,'refund_method',r.refund_method,'refund_reference',r.refund_reference,'refund_total',r.refund_total,'reason',r.reason,
   'restock',coalesce((select bool_and(i.restocked) from public.pos_no_invoice_return_items i where i.return_id=r.id),false),
   'items',coalesce((select jsonb_agg(jsonb_build_object('name',i.product_name_snapshot,'quantity',i.returned_quantity,'refund_amount',i.refund_amount,'restocked',i.restocked) order by i.id)
    from public.pos_no_invoice_return_items i where i.return_id=r.id),'[]'::jsonb)) order by r.created_at,r.id),'[]'::jsonb)
   into v_no_invoice_returns from public.pos_no_invoice_returns r where r.register_session_id=p_session_id;
  v_returns:=v_returns||v_no_invoice_returns;

  select jsonb_build_object(
    'bill_count',count(*) filter(where s.status<>'voided'),
    'voided_bills',count(*) filter(where s.status='voided'),
    'gross_sales',coalesce(sum(s.subtotal) filter(where s.status<>'voided'),0),
    'discounts',coalesce(sum(s.discount_total) filter(where s.status<>'voided'),0),
    'vat',coalesce(sum(s.vat_total) filter(where s.status<>'voided'),0),
    'sales_total',coalesce(sum(s.grand_total) filter(where s.status<>'voided'),0),
    'change_given',coalesce(sum(s.change_given) filter(where s.status<>'voided'),0),
    'units_sold',coalesce((select sum(i.quantity) from public.pos_sale_items i
      join public.pos_sales sx on sx.id=i.sale_id
      where sx.register_session_id=p_session_id and sx.status in ('completed','partially_returned','returned')),0),
    'cash_payments',v_cash_payments,'card_payments',v_card_payments,
    'other_payments',v_other_payments,'refund_total',v_refund_total,
    'cash_refunds',v_cash_refunds,
    'net_collection',coalesce(sum(s.grand_total) filter(where s.status<>'voided'),0)-v_refund_total,
    'expected_cash',case when v_session.status='closed' then v_session.expected_cash else v_expected end,
    'counted_cash',v_session.closing_cash,
    'cash_difference',v_session.cash_difference,
    'held_bills',(select count(*) from public.pos_held_bills h
      where h.register_session_id=p_session_id and h.status='held')
  ) into v_summary
  from public.pos_sales s where s.register_session_id=p_session_id;

  return jsonb_build_object(
    'session_id',v_session.id,'staff_code',v_staff.staff_code,
    'staff_name',coalesce(v_staff.display_name,(select u.email from auth.users u where u.id=v_session.cashier_id),'Cashier'),
    'staff_role',v_staff.staff_role,'opened_at',v_session.opened_at,
    'closed_at',v_session.closed_at,'status',v_session.status,
    'opening_cash',v_session.opening_cash,'summary',v_summary,
    'sales',v_sales,'returns',v_returns,
    'generated_at',now(),'timezone','Asia/Dubai'
  );
end;
$function$;

revoke all on function public.pos_get_x_report(uuid) from public,anon; grant execute on function public.pos_get_x_report(uuid) to authenticated;
commit;
