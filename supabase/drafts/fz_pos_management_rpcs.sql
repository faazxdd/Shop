-- FZ POS supplier balances, ledger and management reports. DRAFT ONLY.
begin;

create or replace function public.pos_supplier_balances()
returns table(
 supplier_id uuid,supplier_name text,opening_balance numeric,
 posted_purchases numeric,net_payments numeric,outstanding_balance numeric
)
language plpgsql stable security definer set search_path=''
as $fn$
begin
 if (select auth.uid()) is null or not private.pos_can_manage() then raise exception 'Manager permission required' using errcode='42501'; end if;
 return query
 select s.id,s.name,s.opening_balance::numeric,
   coalesce(i.total,0)::numeric,
   coalesce(p.total,0)::numeric,
   (s.opening_balance+coalesce(i.total,0)-coalesce(p.total,0))::numeric
 from public.suppliers s
 left join lateral(select sum(pi.invoice_total) total from public.purchase_invoices pi where pi.supplier_id=s.id and pi.status='posted') i on true
 left join lateral(select sum(case when e.entry_type='payment' then e.amount else -e.amount end) total from public.supplier_payment_entries e where e.supplier_id=s.id) p on true
 where s.active or s.opening_balance>0 or exists(select 1 from public.purchase_invoices pi2 where pi2.supplier_id=s.id) or exists(select 1 from public.supplier_payment_entries pe where pe.supplier_id=s.id)
 order by s.name;
end;
$fn$;

create or replace function public.pos_supplier_ledger(p_supplier_id uuid)
returns table(id uuid,entry_type text,payment_date date,amount numeric,payment_method text,reference text,notes text,reverses_entry_id uuid,created_at timestamptz)
language plpgsql stable security definer set search_path=''
as $fn$
begin
 if (select auth.uid()) is null or not private.pos_can_manage() then raise exception 'Manager permission required' using errcode='42501'; end if;
 if p_supplier_id is null then raise exception 'Supplier is required'; end if;
 return query select e.id,e.entry_type,e.payment_date,e.amount,e.payment_method,e.reference,e.notes,e.reverses_entry_id,e.created_at
 from public.supplier_payment_entries e where e.supplier_id=p_supplier_id
 order by e.payment_date desc,e.created_at desc;
end;
$fn$;

create or replace function public.pos_record_supplier_payment(
 p_supplier_id uuid,p_payment_date date,p_amount numeric,p_payment_method text,p_reference text,p_notes text
)
returns jsonb language plpgsql security definer set search_path=''
as $fn$
declare v_id uuid; v_name text;
begin
 if (select auth.uid()) is null or not private.pos_can_manage() then raise exception 'Manager permission required' using errcode='42501'; end if;
 if p_supplier_id is null or p_payment_date is null or p_amount is null or p_amount<=0 or p_amount>100000000 then raise exception 'Valid supplier, date and positive payment amount are required'; end if;
 if p_payment_method is null or p_payment_method not in ('cash','bank_transfer','card','cheque','other') then raise exception 'Invalid payment method'; end if;
 select name into v_name from public.suppliers where id=p_supplier_id and active for update;
 if not found then raise exception 'Active supplier not found'; end if;
 insert into public.supplier_payment_entries(supplier_id,entry_type,payment_date,amount,payment_method,reference,notes,created_by)
 values(p_supplier_id,'payment',p_payment_date,round(p_amount,2),p_payment_method,nullif(left(btrim(coalesce(p_reference,'')),120),''),nullif(left(btrim(coalesce(p_notes,'')),1000),''),(select auth.uid()))
 returning id into v_id;
 return jsonb_build_object('entry_id',v_id,'supplier_id',p_supplier_id,'supplier_name',v_name,'amount',round(p_amount,2),'entry_type','payment');
end;
$fn$;

create or replace function public.pos_reverse_supplier_payment(p_entry_id uuid,p_reason text)
returns jsonb language plpgsql security definer set search_path=''
as $fn$
declare v public.supplier_payment_entries%rowtype; v_id uuid;
begin
 if (select auth.uid()) is null or not private.pos_can_manage() then raise exception 'Manager permission required' using errcode='42501'; end if;
 if p_entry_id is null or nullif(btrim(coalesce(p_reason,'')),'') is null then raise exception 'Payment and reversal reason are required'; end if;
 select * into v from public.supplier_payment_entries where id=p_entry_id for update;
 if not found or v.entry_type<>'payment' then raise exception 'Original supplier payment not found'; end if;
 if exists(select 1 from public.supplier_payment_entries where reverses_entry_id=v.id) then raise exception 'Supplier payment has already been reversed'; end if;
 insert into public.supplier_payment_entries(supplier_id,entry_type,payment_date,amount,payment_method,reference,notes,reverses_entry_id,created_by)
 values(v.supplier_id,'reversal',current_date,v.amount,v.payment_method,
   'REVERSAL '||coalesce(v.reference,v.id::text),left(btrim(p_reason),1000),v.id,(select auth.uid()))
 returning id into v_id;
 return jsonb_build_object('reversal_id',v_id,'original_entry_id',v.id,'amount',v.amount,'reversed',true);
end;
$fn$;

create or replace function public.pos_get_management_reports(p_from date,p_to date)
returns jsonb language plpgsql stable security definer set search_path=''
as $fn$
declare v_result jsonb;
begin
 if (select auth.uid()) is null or not private.pos_can_manage() then raise exception 'Manager permission required' using errcode='42501'; end if;
 if p_from is null or p_to is null or p_from>p_to or p_to-p_from>366 then raise exception 'Report date range must be valid and no longer than 367 days'; end if;
 select jsonb_build_object(
  'from_date',p_from,'to_date',p_to,
  'sales',jsonb_build_object(
   'count',count(distinct s.id),
   'gross_subtotal',coalesce(sum(s.subtotal),0),
   'discounts',coalesce(sum(s.discount_total),0),
   'vat',coalesce(sum(s.vat_total),0),
   'net_sales',coalesce(sum(s.grand_total-s.vat_total),0),
   'grand_total',coalesce(sum(s.grand_total),0),
   'cost_of_goods',coalesce(sum(x.cost_total),0),
   'gross_profit',coalesce(sum(x.gp_total),0),
   'margin_percent',case when coalesce(sum(s.grand_total-s.vat_total),0)=0 then 0 else round(sum(x.gp_total)/sum(s.grand_total-s.vat_total)*100,2) end
  ),
  'purchases',jsonb_build_object('count',coalesce(max(pi.invoice_count),0),'posted_total',coalesce(max(pi.posted_total),0)),
  'inventory',jsonb_build_object(
   'on_hand_units',coalesce(max(inv.units),0),
   'reserved_units',coalesce(max(inv.reserved),0),
   'available_units',coalesce(max(inv.available),0),
   'valuation',coalesce(max(inv.valuation),0),
   'low_stock_products',coalesce(max(inv.low_stock),0),
   'aging_90_plus_units',coalesce(max(inv.aging_90_plus),0),
   'legacy_unaged_units',coalesce(max(inv.legacy_units),0)
  ),
  'daily_sales',coalesce((select jsonb_agg(jsonb_build_object('date',d.sales_date,'net_sales',d.net_sales,'gross_profit',d.gp) order by d.sales_date)
    from (select s2.created_at::date as sales_date,sum(s2.grand_total-s2.vat_total) net_sales,sum(coalesce(x2.gp_total,0)) gp
      from public.pos_sales s2 left join lateral(
       select sum(si.line_total-si.vat_amount-si.unit_cost_snapshot*si.quantity) gp_total
       from public.pos_sale_items si where si.sale_id=s2.id
      ) x2 on true
      where s2.status='completed' and s2.created_at>=(p_from::timestamp at time zone 'Asia/Dubai') and s2.created_at<((p_to+1)::timestamp at time zone 'Asia/Dubai')
      group by s2.created_at::date) d),'[]'::jsonb),
  'recent_sales',coalesce((select jsonb_agg(jsonb_build_object('sale_id',q.id,'receipt_number',q.receipt_number,'created_at',q.created_at,'grand_total',q.grand_total,'status',q.status,'gp',coalesce(x.gp,0)) order by q.created_at desc)
    from (select s3.id,s3.receipt_number,s3.created_at,s3.grand_total,s3.status from public.pos_sales s3
      where s3.created_at>=(p_from::timestamp at time zone 'Asia/Dubai')
        and s3.created_at<((p_to+1)::timestamp at time zone 'Asia/Dubai')
      order by s3.created_at desc limit 10) q
    left join lateral(select sum(si.line_total-si.vat_amount-si.unit_cost_snapshot*si.quantity) gp
      from public.pos_sale_items si where si.sale_id=q.id) x on true),'[]'::jsonb),
  'top_products',coalesce((select jsonb_agg(jsonb_build_object('product_name',q.product_name,'units',q.units,'net_sales',q.net_sales,'gross_profit',q.gp) order by q.net_sales desc)
   from (select si.product_name_snapshot product_name,sum(si.quantity) units,sum(si.line_total-si.vat_amount) net_sales,
     sum(si.line_total-si.vat_amount-si.unit_cost_snapshot*si.quantity) gp
     from public.pos_sale_items si join public.pos_sales s2 on s2.id=si.sale_id
     where s2.status='completed' and s2.created_at>=(p_from::timestamp at time zone 'Asia/Dubai') and s2.created_at<((p_to+1)::timestamp at time zone 'Asia/Dubai')
     group by si.product_name_snapshot order by sum(si.line_total-si.vat_amount) desc limit 10) q),'[]'::jsonb)
 ) into v_result
 from public.pos_sales s
 left join lateral(select sum(si.unit_cost_snapshot*si.quantity) cost_total,
   sum(si.line_total-si.vat_amount-si.unit_cost_snapshot*si.quantity) gp_total
   from public.pos_sale_items si where si.sale_id=s.id) x on true
 left join lateral(select count(*) invoice_count,sum(invoice_total) posted_total
   from public.purchase_invoices where status='posted' and posted_at>=(p_from::timestamp at time zone 'Asia/Dubai') and posted_at<((p_to+1)::timestamp at time zone 'Asia/Dubai')) pi on true
 left join lateral(select sum(p.quantity) units,sum(p.reserved_quantity) reserved,
   sum(p.quantity-p.reserved_quantity) available,
   sum(coalesce(b.batch_value,0)+greatest(0,p.quantity-coalesce(b.batch_units,0))*p.purchase_price) valuation,
   count(*) filter(where p.quantity<=p.min_stock_alert) low_stock,
   sum(coalesce(b.aging_90_plus,0)) aging_90_plus,
   sum(greatest(0,p.quantity-coalesce(b.batch_units,0))) legacy_units
   from public.products p left join lateral(select sum(ib.remaining_quantity) batch_units,sum(ib.remaining_quantity*ib.unit_cost) batch_value,
     sum(ib.remaining_quantity) filter(where ib.grn_posted_at<now()-interval '90 days') aging_90_plus
     from public.inventory_batches ib where ib.product_id=p.id) b on true
   where p.fulfillment_type='own_stock') inv on true
 where s.status='completed' and s.created_at>=(p_from::timestamp at time zone 'Asia/Dubai') and s.created_at<((p_to+1)::timestamp at time zone 'Asia/Dubai');
 return v_result;
end;
$fn$;

revoke all on function public.pos_supplier_balances() from public,anon;
revoke all on function public.pos_supplier_ledger(uuid) from public,anon;
revoke all on function public.pos_record_supplier_payment(uuid,date,numeric,text,text,text) from public,anon;
revoke all on function public.pos_reverse_supplier_payment(uuid,text) from public,anon;
revoke all on function public.pos_get_management_reports(date,date) from public,anon;
grant execute on function public.pos_supplier_balances() to authenticated;
grant execute on function public.pos_supplier_ledger(uuid) to authenticated;
grant execute on function public.pos_record_supplier_payment(uuid,date,numeric,text,text,text) to authenticated;
grant execute on function public.pos_reverse_supplier_payment(uuid,text) to authenticated;
grant execute on function public.pos_get_management_reports(date,date) to authenticated;
commit;
