-- FZ POS: secure cashier X-Report data for an individual register shift.
-- Read-only reporting RPC. Does not alter sales, inventory, or shift records.
begin;

create or replace function public.pos_get_x_report(p_session_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_session public.pos_register_sessions%rowtype;
  v_staff record;
  v_sales jsonb;
  v_returns jsonb;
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
      'receipt_number',s.receipt_number,'return_id',r.id,'created_at',r.created_at,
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
$fn$;

revoke all on function public.pos_get_x_report(uuid) from public,anon;
grant execute on function public.pos_get_x_report(uuid) to authenticated;

commit;
