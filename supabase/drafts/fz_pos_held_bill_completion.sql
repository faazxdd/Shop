-- FZ POS: held bills remain recoverable until their sale is committed.
begin;

alter table public.pos_held_bills
  add column if not exists completed_sale_id uuid references public.pos_sales(id) on delete restrict;
alter table public.pos_held_bills drop constraint if exists pos_held_bills_status_check;
alter table public.pos_held_bills
  add constraint pos_held_bills_status_check
  check (status in ('held','resumed','completed','cancelled'));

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
    'customer_name',h.customer_name,'customer_phone',h.customer_phone,'tender',h.tender,
    'status',h.status,'created_at',h.created_at
  ) order by h.created_at desc)
  from public.pos_held_bills h
  where h.status in ('held','resumed')
    and (h.cashier_id=(select auth.uid()) or private.pos_can_manage())), '[]'::jsonb);
end;
$fn$;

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
   where id=p_held_bill_id and status in ('held','resumed')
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
  update public.pos_held_bills set status='resumed' where id=v.id;
  return jsonb_build_object('ok',true,'held_bill_id',v.id,'cart',v_cart,
    'discount_total',v.discount_total,'customer_name',v.customer_name,
    'customer_phone',v.customer_phone,'tender',v.tender);
end;
$fn$;

create or replace function public.pos_mark_held_bill_completed(p_held_bill_id uuid,p_sale_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare v public.pos_held_bills%rowtype; v_sale public.pos_sales%rowtype;
begin
  if (select auth.uid()) is null or not private.pos_can_sell() then
    raise exception 'POS staff permission required' using errcode='42501';
  end if;
  select * into v from public.pos_held_bills
   where id=p_held_bill_id and status in ('resumed','completed')
     and (cashier_id=(select auth.uid()) or private.pos_can_manage())
   for update;
  if not found then raise exception 'Resumed held bill not found'; end if;
  if v.status='completed' then
    if v.completed_sale_id=p_sale_id then return jsonb_build_object('ok',true,'held_bill_id',v.id,'sale_id',p_sale_id,'status','completed','already_completed',true); end if;
    raise exception 'Held bill was already completed by a different sale';
  end if;
  select * into v_sale from public.pos_sales
   where id=p_sale_id and cashier_id=(select auth.uid()) and status='completed';
  if not found then raise exception 'Completed sale for this cashier was not found'; end if;
  update public.pos_held_bills
     set status='completed',completed_sale_id=p_sale_id
   where id=v.id;
  return jsonb_build_object('ok',true,'held_bill_id',v.id,'sale_id',p_sale_id,'status','completed');
end;
$fn$;

revoke all on function public.pos_list_held_bills() from public,anon;
revoke all on function public.pos_resume_held_bill(uuid) from public,anon;
revoke all on function public.pos_mark_held_bill_completed(uuid,uuid) from public,anon;
grant execute on function public.pos_list_held_bills() to authenticated;
grant execute on function public.pos_resume_held_bill(uuid) to authenticated;
grant execute on function public.pos_mark_held_bill_completed(uuid,uuid) to authenticated;
commit;
