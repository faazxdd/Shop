-- FZ POS: unique return receipt numbers and mandatory separate Admin approval.
-- Customer returns always restock own-stock inventory and remain separate from sale bills.
begin;

create sequence if not exists public.pos_return_receipt_number_seq;
alter table public.pos_sale_returns add column if not exists return_receipt_number bigint;
with numbered as (
  select id,row_number() over(order by created_at,id) as rn
  from public.pos_sale_returns where return_receipt_number is null
)
update public.pos_sale_returns r set return_receipt_number=n.rn
from numbered n where n.id=r.id;
select setval('public.pos_return_receipt_number_seq',
  greatest(coalesce((select max(return_receipt_number) from public.pos_sale_returns),0),1),
  coalesce((select max(return_receipt_number) from public.pos_sale_returns),0)>0);
alter table public.pos_sale_returns
  alter column return_receipt_number set default nextval('public.pos_return_receipt_number_seq'),
  alter column return_receipt_number set not null;
create unique index if not exists pos_sale_returns_return_receipt_number_uidx
  on public.pos_sale_returns(return_receipt_number);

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
  v_return_receipt_number bigint;
  v_batch_id uuid;
  v_already integer;
  v_refunded numeric(12,2);
  v_vat_refunded numeric(12,2);
  v_remaining integer;
  v_new_qty bigint;
begin
  if (select auth.uid()) is null or not private.pos_can_sell() then
    raise exception 'POS staff permission required' using errcode='42501';
  end if;
  v_admin:=private.pos_require_admin_pin(p_admin_pin,'sales_return',coalesce(p_sale_id::text,''));
  if v_admin is null then return jsonb_build_object('ok',false,'message','Admin PIN incorrect, not configured, or temporarily locked.'); end if;
  if v_admin=(select auth.uid()) then
    return jsonb_build_object('ok',false,'message','A different Admin account must approve this return.');
  end if;
  if p_quantity is null or p_quantity<1 or p_refund_method not in ('cash','card','other')
     or nullif(btrim(coalesce(p_reason,'')),'') is null or p_restock is distinct from true then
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
  select * into v_product from public.products where id=v_item.product_id for update;
    if not found or v_product.fulfillment_type<>'own_stock' then
      raise exception 'Only own-stock products can be restocked';
    end if;
  if p_quantity=v_remaining then
    select v_item.line_total-coalesce(sum(refund_amount),0),
           v_item.vat_amount-coalesce(sum(vat_refund_amount),0)
      into v_refunded,v_vat_refunded
      from public.pos_sale_return_items where sale_item_id=v_item.id;
  else
    v_refunded:=round(v_item.line_total*p_quantity/v_item.quantity,2);
    v_vat_refunded:=round(v_item.vat_amount*p_quantity/v_item.quantity,2);
  end if;
  if v_vat_refunded>v_refunded then raise exception 'VAT return allocation exceeds refund total'; end if;

  insert into public.pos_sale_returns(sale_id,return_receipt_number,refund_method,refund_reference,refund_total,reason,restock,cashier_id,approved_by)
  values(p_sale_id,default,p_refund_method,nullif(left(btrim(coalesce(p_refund_reference,'')),160),''),v_refunded,
    left(btrim(p_reason),1000),true,(select auth.uid()),v_admin)
  returning id,return_receipt_number into v_return_id,v_return_receipt_number;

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
  
  insert into public.pos_sale_return_items(return_id,sale_item_id,product_id,returned_quantity,
    refund_amount,vat_refund_amount,restocked,inventory_batch_id,unit_cost_snapshot)
  values(v_return_id,v_item.id,v_item.product_id,p_quantity,v_refunded,v_vat_refunded,
    true,v_batch_id,v_item.unit_cost_snapshot);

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

  return jsonb_build_object('ok',true,'return_id',v_return_id,'return_receipt_number',v_return_receipt_number,
    'original_receipt_number',v_sale.receipt_number,'sale_id',p_sale_id,
    'returned_quantity',p_quantity,'product_name',v_item.product_name_snapshot,
    'refund_method',p_refund_method,'reason',left(btrim(p_reason),1000),
    'cashier_id',(select auth.uid()),'approved_by',v_admin,'created_at',now(),
    'refund_amount',v_refunded,'vat_refund_amount',v_vat_refunded,
    'restocked',true,'inventory_batch_id',v_batch_id);
end;
$fn$;

revoke all on function public.pos_return_sale_item(text,uuid,uuid,integer,text,text,text,boolean) from public,anon;
grant execute on function public.pos_return_sale_item(text,uuid,uuid,integer,text,text,text,boolean) to authenticated;
commit;
