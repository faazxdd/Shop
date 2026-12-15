-- FZ POS: account for customer returns in VAT, net sales, COGS, GP and margin.
-- Staging first. Production rollout requires final regression and explicit go-live approval.
begin;

alter table public.pos_sale_return_items
  add column if not exists vat_refund_amount numeric(12,2) not null default 0
    check (vat_refund_amount>=0);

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
  v_vat_refunded numeric(12,2);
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
    select v_item.line_total-coalesce(sum(refund_amount),0),
           v_item.vat_amount-coalesce(sum(vat_refund_amount),0)
      into v_refunded,v_vat_refunded
      from public.pos_sale_return_items where sale_item_id=v_item.id;
  else
    v_refunded:=round(v_item.line_total*p_quantity/v_item.quantity,2);
    v_vat_refunded:=round(v_item.vat_amount*p_quantity/v_item.quantity,2);
  end if;
  if v_vat_refunded>v_refunded then raise exception 'VAT return allocation exceeds refund total'; end if;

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
    refund_amount,vat_refund_amount,restocked,inventory_batch_id,unit_cost_snapshot)
  values(v_return_id,v_item.id,v_item.product_id,p_quantity,v_refunded,v_vat_refunded,
    p_restock,v_batch_id,v_item.unit_cost_snapshot);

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
    'returned_quantity',p_quantity,'refund_amount',v_refunded,'vat_refund_amount',v_vat_refunded,
    'restocked',p_restock,'inventory_batch_id',v_batch_id);
end;
$fn$;

create or replace function public.pos_get_management_reports(p_from date,p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_sales jsonb; v_inventory jsonb; v_purchases jsonb; v_top jsonb; v_daily jsonb; v_recent jsonb;
  v_net numeric(14,2):=0; v_cogs numeric(14,2):=0; v_gp numeric(14,2):=0;
  v_margin numeric(8,2):=0; v_grand numeric(14,2):=0; v_vat numeric(14,2):=0;
  v_discounts numeric(14,2):=0; v_count bigint:=0;
begin
  if (select auth.uid()) is null or not private.pos_can_manage() then
    raise exception 'Manager permission required' using errcode='42501';
  end if;
  if p_from is null or p_to is null or p_from>p_to or p_to-p_from>366 then
    raise exception 'Select a valid report date range (maximum 367 days)';
  end if;

  select coalesce(sum(s.grand_total),0),coalesce(sum(s.vat_total),0),
         coalesce(sum(s.discount_total),0),count(*)
    into v_grand,v_vat,v_discounts,v_count
    from public.pos_sales s
   where s.status in ('completed','partially_returned','returned')
     and s.created_at>=(p_from::timestamp at time zone 'Asia/Dubai')
     and s.created_at<((p_to+1)::timestamp at time zone 'Asia/Dubai');

  select coalesce(sum(i.line_total-i.vat_amount),0)
           -coalesce((select sum(ri.refund_amount-ri.vat_refund_amount)
             from public.pos_sale_return_items ri join public.pos_sale_returns r on r.id=ri.return_id
             where r.created_at>=(p_from::timestamp at time zone 'Asia/Dubai')
               and r.created_at<((p_to+1)::timestamp at time zone 'Asia/Dubai')),0),
         coalesce(sum(i.unit_cost_snapshot*i.quantity),0)
           -coalesce((select sum(ri.unit_cost_snapshot*ri.returned_quantity)
             from public.pos_sale_return_items ri join public.pos_sale_returns r on r.id=ri.return_id
             where ri.restocked
               and r.created_at>=(p_from::timestamp at time zone 'Asia/Dubai')
               and r.created_at<((p_to+1)::timestamp at time zone 'Asia/Dubai')),0)
    into v_net,v_cogs
    from public.pos_sale_items i
    join public.pos_sales s on s.id=i.sale_id
   where s.status in ('completed','partially_returned','returned')
     and s.created_at>=(p_from::timestamp at time zone 'Asia/Dubai')
     and s.created_at<((p_to+1)::timestamp at time zone 'Asia/Dubai');

  select v_grand-coalesce(sum(r.refund_total),0),
         v_vat-coalesce(sum(ri.vat_refund_amount),0)
    into v_grand,v_vat
    from public.pos_sale_returns r
    join public.pos_sale_return_items ri on ri.return_id=r.id
   where r.created_at>=(p_from::timestamp at time zone 'Asia/Dubai')
     and r.created_at<((p_to+1)::timestamp at time zone 'Asia/Dubai');

  v_gp:=v_net-v_cogs;
  if v_net<>0 then v_margin:=round(v_gp/v_net*100,2); end if;
  v_sales:=jsonb_build_object('net_sales',round(v_net,2),'gross_profit',round(v_gp,2),
    'margin_percent',v_margin,'cost_of_goods',round(v_cogs,2),'grand_total',round(v_grand,2),
    'vat',round(v_vat,2),'discounts',round(v_discounts,2),'count',v_count);

  with batch_totals as (
    select product_id,sum(remaining_quantity)::bigint as batch_qty,
      sum(remaining_quantity*unit_cost)::numeric(14,2) as batch_value,
      sum(remaining_quantity) filter(where grn_posted_at<now()-interval '90 days')::bigint as aged_90_plus
    from public.inventory_batches where remaining_quantity>0 group by product_id
  )
  select jsonb_build_object(
    'on_hand_units',coalesce(sum(p.quantity),0),'reserved_units',coalesce(sum(p.reserved_quantity),0),
    'available_units',coalesce(sum(greatest(0,p.quantity-p.reserved_quantity)),0),
    'valuation',round(coalesce(sum(coalesce(b.batch_value,0)+greatest(0,p.quantity-coalesce(b.batch_qty,0))*p.purchase_price),0),2),
    'low_stock_products',count(*) filter(where p.quantity-p.reserved_quantity<=p.min_stock_alert),
    'aging_90_plus_units',coalesce(sum(b.aged_90_plus),0),
    'legacy_unaged_units',coalesce(sum(greatest(0,p.quantity-coalesce(b.batch_qty,0))),0)
  ) into v_inventory
  from public.products p left join batch_totals b on b.product_id=p.id
  where p.fulfillment_type='own_stock';

  select jsonb_build_object('posted_total',coalesce(sum(i.invoice_total),0),'count',count(*))
    into v_purchases from public.purchase_invoices i
   where i.status='posted'
     and i.posted_at>=(p_from::timestamp at time zone 'Asia/Dubai')
     and i.posted_at<((p_to+1)::timestamp at time zone 'Asia/Dubai');

  with sold as (
    select i.product_id,i.product_name_snapshot as product_name,sum(i.quantity)::bigint units,
      sum(i.line_total-i.vat_amount)::numeric net_sales,
      sum(i.line_total-i.vat_amount-i.unit_cost_snapshot*i.quantity)::numeric gp
    from public.pos_sale_items i join public.pos_sales s on s.id=i.sale_id
    where s.status in ('completed','partially_returned','returned')
      and s.created_at>=(p_from::timestamp at time zone 'Asia/Dubai')
      and s.created_at<((p_to+1)::timestamp at time zone 'Asia/Dubai')
    group by i.product_id,i.product_name_snapshot
  ), returned as (
    select ri.product_id,sum(ri.returned_quantity)::bigint units,
      sum(ri.refund_amount-ri.vat_refund_amount)::numeric net_refund,
      sum(case when ri.restocked then ri.unit_cost_snapshot*ri.returned_quantity else 0 end)::numeric cogs_reversal
    from public.pos_sale_return_items ri join public.pos_sale_returns r on r.id=ri.return_id
    where r.created_at>=(p_from::timestamp at time zone 'Asia/Dubai')
      and r.created_at<((p_to+1)::timestamp at time zone 'Asia/Dubai')
    group by ri.product_id
  ), combined as (
    select coalesce(s.product_id,r.product_id) product_id,
      coalesce(s.product_name,(select p.name from public.products p where p.id=r.product_id),'Returned item') product_name,
      coalesce(s.units,0)-coalesce(r.units,0) units,
      coalesce(s.net_sales,0)-coalesce(r.net_refund,0) net_sales,
      coalesce(s.gp,0)-coalesce(r.net_refund,0)+coalesce(r.cogs_reversal,0) gp
    from sold s full join returned r on r.product_id=s.product_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('product_name',x.product_name,'units',x.units,
      'net_sales',round(x.net_sales,2),'gp',round(x.gp,2)) order by x.net_sales desc),'[]'::jsonb)
    into v_top from (select * from combined order by net_sales desc limit 20) x;

  with sold_days as (
    select timezone('Asia/Dubai',s.created_at)::date as day_key,
      sum(i.line_total-i.vat_amount)::numeric net_sales,
      sum(i.line_total-i.vat_amount-i.unit_cost_snapshot*i.quantity)::numeric gp
    from public.pos_sales s join public.pos_sale_items i on i.sale_id=s.id
    where s.status in ('completed','partially_returned','returned')
      and s.created_at>=(p_from::timestamp at time zone 'Asia/Dubai')
      and s.created_at<((p_to+1)::timestamp at time zone 'Asia/Dubai')
    group by timezone('Asia/Dubai',s.created_at)::date
  ), return_days as (
    select timezone('Asia/Dubai',r.created_at)::date as day_key,
      -sum(ri.refund_amount-ri.vat_refund_amount)::numeric net_sales,
      -sum(ri.refund_amount-ri.vat_refund_amount)
        +sum(case when ri.restocked then ri.unit_cost_snapshot*ri.returned_quantity else 0 end)::numeric gp
    from public.pos_sale_returns r join public.pos_sale_return_items ri on ri.return_id=r.id
    where r.created_at>=(p_from::timestamp at time zone 'Asia/Dubai')
      and r.created_at<((p_to+1)::timestamp at time zone 'Asia/Dubai')
    group by timezone('Asia/Dubai',r.created_at)::date
  ), all_days as (
    select day_key,sum(net_sales) net_sales,sum(gp) gp from (
      select * from sold_days union all select * from return_days
    ) x group by day_key
  )
  select coalesce(jsonb_agg(jsonb_build_object('date',d.day_key,'net_sales',round(d.net_sales,2),'gp',round(d.gp,2)) order by d.day_key),'[]'::jsonb)
    into v_daily from all_days d;

  with sale_metrics as (
    select s.id,s.receipt_number,s.created_at,(s.grand_total-coalesce((select sum(r.refund_total) from public.pos_sale_returns r where r.sale_id=s.id),0)) net_grand_total,s.status,
      round(coalesce(sum(i.line_total-i.vat_amount),0)
        -coalesce((select sum(ri.refund_amount-ri.vat_refund_amount)
          from public.pos_sale_return_items ri where ri.sale_item_id in
            (select si.id from public.pos_sale_items si where si.sale_id=s.id)),0),2) net_sales,
      round(coalesce(sum(i.line_total-i.vat_amount-i.unit_cost_snapshot*i.quantity),0)
        -coalesce((select sum(ri.refund_amount-ri.vat_refund_amount)
          from public.pos_sale_return_items ri where ri.sale_item_id in
            (select si.id from public.pos_sale_items si where si.sale_id=s.id)),0)
        +coalesce((select sum(ri.unit_cost_snapshot*ri.returned_quantity)
          from public.pos_sale_return_items ri where ri.restocked and ri.sale_item_id in
            (select si.id from public.pos_sale_items si where si.sale_id=s.id)),0),2) gp
    from public.pos_sales s left join public.pos_sale_items i on i.sale_id=s.id
    where s.created_at>=(p_from::timestamp at time zone 'Asia/Dubai')
      and s.created_at<((p_to+1)::timestamp at time zone 'Asia/Dubai')
      and s.status in ('completed','voided','partially_returned','returned')
    group by s.id
    order by s.created_at desc limit 100
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'sale_id',id,'receipt_number',receipt_number,'created_at',created_at,
    'grand_total',case when status='voided' then 0 else net_grand_total end,'status',status,'gp',case when status='voided' then 0 else gp end,
    'net_sales',case when status='voided' then 0 else net_sales end,
    'margin_percent',case when status<>'voided' and net_sales<>0 then round(gp/net_sales*100,2) else 0 end
  ) order by created_at desc),'[]'::jsonb)
  into v_recent from sale_metrics;

  return jsonb_build_object('sales',v_sales,'inventory',v_inventory,
    'purchases',v_purchases,'top_products',v_top,'daily_sales',v_daily,
    'recent_sales',v_recent,'from',p_from,'to',p_to);
end;
$fn$;

revoke all on function public.pos_get_management_reports(date,date) from public,anon;
grant execute on function public.pos_get_management_reports(date,date) to authenticated;
revoke all on function public.pos_return_sale_item(text,uuid,uuid,integer,text,text,text,boolean) from public,anon;
grant execute on function public.pos_return_sale_item(text,uuid,uuid,integer,text,text,text,boolean) to authenticated;

commit;
