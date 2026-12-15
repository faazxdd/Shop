-- FZ POS follow-up: accurate held-bill resume snapshots and protected audit visibility.
begin;

create or replace function public.pos_resume_held_bill(p_held_bill_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare v public.pos_held_bills%rowtype; v_cart jsonb;
begin
  if (select auth.uid()) is null or not private.pos_can_sell() then
    raise exception 'POS staff permission required' using errcode='42501';
  end if;
  select * into v from public.pos_held_bills
   where id=p_held_bill_id and status='held'
     and (cashier_id=(select auth.uid()) or private.pos_can_manage())
   for update;
  if not found then raise exception 'Held bill not found or access denied'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'product_id',p.id,'id',p.id,'name',p.name,'sku',p.sku,'barcode',p.barcode,
    'price',p.selling_price,'available',greatest(p.quantity-p.reserved_quantity,0),
    'quantity',(x.value->>'quantity')::integer
  ) order by x.ordinality),'[]'::jsonb)
  into v_cart
  from jsonb_array_elements(v.cart) with ordinality x(value,ordinality)
  join public.products p on p.id=(x.value->>'product_id')::uuid;

  if jsonb_array_length(v_cart)=0 then raise exception 'Held bill has no valid products remaining'; end if;
  update public.pos_held_bills set status='resumed',resumed_at=now() where id=v.id;
  return jsonb_build_object('ok',true,'cart',v_cart,'discount_total',v.discount_total,
    'customer_name',v.customer_name,'customer_phone',v.customer_phone,'tender',v.tender);
end;
$fn$;

drop policy if exists pos_admin_pin_audit_admin_read on public.pos_admin_pin_audit;
create policy pos_admin_pin_audit_admin_read on public.pos_admin_pin_audit
for select to authenticated using ((select public.is_admin()));
grant select on public.pos_admin_pin_audit to authenticated;

drop policy if exists pos_sale_returns_manager_read on public.pos_sale_returns;
create policy pos_sale_returns_manager_read on public.pos_sale_returns
for select to authenticated
using (
  (select public.is_admin())
  or exists(select 1 from public.pos_staff s where s.user_id=(select auth.uid()) and s.active and s.staff_role='manager')
  or cashier_id=(select auth.uid())
);
drop policy if exists pos_sale_return_items_manager_read on public.pos_sale_return_items;
create policy pos_sale_return_items_manager_read on public.pos_sale_return_items
for select to authenticated
using (
  (select public.is_admin())
  or exists(select 1 from public.pos_staff s where s.user_id=(select auth.uid()) and s.active and s.staff_role='manager')
  or exists(select 1 from public.pos_sale_returns r where r.id=return_id and r.cashier_id=(select auth.uid()))
);
grant select on public.pos_sale_returns,public.pos_sale_return_items to authenticated;

revoke all on function public.pos_resume_held_bill(uuid) from public,anon;
grant execute on function public.pos_resume_held_bill(uuid) to authenticated;
commit;
