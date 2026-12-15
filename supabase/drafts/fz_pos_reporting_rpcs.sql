-- Manager/admin financial and inventory reporting RPC.
begin;

create or replace function public.pos_get_management_reports(p_from date,p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_sales jsonb;
  v_inventory jsonb;
  v_purchases jsonb;
  v_top jsonb;
  v_daily jsonb;
  v_recent jsonb;
  v_net numeric(14,2):=0;
  v_cogs numeric(14,2):=0;
  v_gp numeric(14,2):=0;
  v_margin numeric(8,2):=0;
  v_grand numeric(14,2):=0;
  v_vat numeric(14,2):=0;
  v_discounts numeric(14,2):=0;
  v_count bigint:=0;
  v_from timestamptz;
  v_to_exclusive timestamptz;
begin
  if (select auth.uid()) is null or not private.pos_can_manage() then
    raise exception 'Manager permission required' using errcode='42501';
  end if;
  if p_from is null or p_to is null or p_from>p_to or p_to-p_from>366 then
    raise exception 'Select a valid report date range (maximum 367 days)';
  end if;
  v_from:=p_from::timestamp at time zone 'Asia/Dubai';
  v_to_exclusive:=(p_to+1)::timestamp at time zone 'Asia/Dubai';

  select coalesce(sum(s.grand_total),0),coalesce(sum(s.vat_total),0),
         coalesce(sum(s.discount_total),0),count(*)
    into v_grand,v_vat,v_discounts,v_count
    from public.pos_sales s
   where s.status='completed'
     and s.created_at>=(p_from::timestamp at time zone 'Asia/Dubai')
     and s.created_at<((p_to+1)::timestamp at time zone 'Asia/Dubai');

  select coalesce(sum(i.line_total-i.vat_amount),0),
         coalesce(sum(i.unit_cost_snapshot*i.quantity),0)
    into v_net,v_cogs
    from public.pos_sale_items i
    join public.pos_sales s on s.id=i.sale_id
   where s.status='completed'
     and s.created_at>=(p_from::timestamp at time zone 'Asia/Dubai')
     and s.created_at<((p_to+1)::timestamp at time zone 'Asia/Dubai');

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
    'on_hand_units',coalesce(sum(p.quantity),0),
    'reserved_units',coalesce(sum(p.reserved_quantity),0),
    'available_units',coalesce(sum(greatest(0,p.quantity-p.reserved_quantity)),0),
    'valuation',round(coalesce(sum(coalesce(b.batch_value,0)+
      greatest(0,p.quantity-coalesce(b.batch_qty,0))*p.purchase_price),0),2),
    'low_stock_products',count(*) filter(where p.quantity-p.reserved_quantity<=p.min_stock_alert),
    'aging_90_plus_units',coalesce(sum(b.aged_90_plus),0),
    'legacy_unaged_units',coalesce(sum(greatest(0,p.quantity-coalesce(b.batch_qty,0))),0)
  )
  into v_inventory
  from public.products p
  left join batch_totals b on b.product_id=p.id
  where p.fulfillment_type='own_stock';

  select jsonb_build_object('posted_total',coalesce(sum(i.invoice_total),0),'count',count(*))
    into v_purchases
    from public.purchase_invoices i
   where i.status='posted'
     and i.posted_at>=(p_from::timestamp at time zone 'Asia/Dubai')
     and i.posted_at<((p_to+1)::timestamp at time zone 'Asia/Dubai');

  select coalesce(jsonb_agg(jsonb_build_object('product_name',x.product_name,'units',x.units,
      'net_sales',x.net_sales,'gp',x.gp) order by x.net_sales desc),'[]'::jsonb)
    into v_top
    from (
      select i.product_name_snapshot as product_name,sum(i.quantity)::bigint as units,
        round(sum(i.line_total-i.vat_amount),2) as net_sales,
        round(sum(i.line_total-i.vat_amount-i.unit_cost_snapshot*i.quantity),2) as gp
        from public.pos_sale_items i
        join public.pos_sales s on s.id=i.sale_id
       where s.status='completed'
         and s.created_at>=(p_from::timestamp at time zone 'Asia/Dubai')
         and s.created_at<((p_to+1)::timestamp at time zone 'Asia/Dubai')
       group by i.product_name_snapshot
       order by sum(i.line_total-i.vat_amount) desc
       limit 20
    ) x;

  select coalesce(jsonb_agg(jsonb_build_object('date',d.day,'net_sales',d.net_sales,'gp',d.gp)
           order by d.day),'[]'::jsonb)
    into v_daily
    from (
      select timezone('Asia/Dubai',s.created_at)::date as day,
        round(sum(i.line_total-i.vat_amount),2) as net_sales,
        round(sum(i.line_total-i.vat_amount-i.unit_cost_snapshot*i.quantity),2) as gp
        from public.pos_sales s
        join public.pos_sale_items i on i.sale_id=s.id
       where s.status='completed'
         and s.created_at>=(p_from::timestamp at time zone 'Asia/Dubai')
         and s.created_at<((p_to+1)::timestamp at time zone 'Asia/Dubai')
       group by timezone('Asia/Dubai',s.created_at)::date
    ) d;

  with sale_metrics as (
    select s.id,s.receipt_number,s.created_at,s.grand_total,s.status,
      case when s.status='completed' then round(coalesce(sum(i.line_total-i.vat_amount-i.unit_cost_snapshot*i.quantity),0),2) else 0 end as gp,
      case when s.status='completed' and coalesce(sum(i.line_total-i.vat_amount),0)<>0
        then round(coalesce(sum(i.line_total-i.vat_amount-i.unit_cost_snapshot*i.quantity),0)/
          sum(i.line_total-i.vat_amount)*100,2) else 0 end as margin_percent
      from public.pos_sales s
      left join public.pos_sale_items i on i.sale_id=s.id
     where s.created_at>=(p_from::timestamp at time zone 'Asia/Dubai')
       and s.created_at<((p_to+1)::timestamp at time zone 'Asia/Dubai')
       and s.status in ('completed','voided','partially_returned','returned')
     group by s.id
     order by s.created_at desc
     limit 100
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'sale_id',id,'receipt_number',receipt_number,'created_at',created_at,
      'grand_total',grand_total,'status',status,'gp',gp,'margin_percent',margin_percent
    ) order by created_at desc),'[]'::jsonb)
    into v_recent
    from sale_metrics;

  return jsonb_build_object('sales',v_sales,'inventory',v_inventory,
    'purchases',v_purchases,'top_products',v_top,'daily_sales',v_daily,
    'recent_sales',v_recent,'from',p_from,'to',p_to);
end;
$fn$;

revoke all on function public.pos_get_management_reports(date,date) from public,anon;
grant execute on function public.pos_get_management_reports(date,date) to authenticated;

commit;
