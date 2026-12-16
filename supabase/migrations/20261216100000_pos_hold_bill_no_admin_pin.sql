-- FZ POS: holding a bill is a normal cashier action, not an Admin PIN approval.
begin;
alter table public.pos_held_bills alter column approved_by drop not null;
drop function if exists public.pos_hold_bill(text,uuid,jsonb,numeric,text,text,jsonb);
create or replace function public.pos_hold_bill(
  p_register_session_id uuid,p_cart jsonb,p_discount_total numeric,
  p_customer_name text,p_customer_phone text,p_tender jsonb
)
returns jsonb language plpgsql security definer set search_path = ''
as $fn$
declare
  v_session public.pos_register_sessions%rowtype;
  v_line jsonb;
  v_product public.products%rowtype;
  v_id uuid;
  v_qty integer;
begin
  if (select auth.uid()) is null or not private.pos_can_sell() then
    raise exception 'POS staff permission required' using errcode='42501';
  end if;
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
  insert into public.pos_held_bills(cashier_id,register_session_id,cart,discount_total,customer_name,customer_phone,tender)
  values((select auth.uid()),p_register_session_id,p_cart,round(coalesce(p_discount_total,0),2),
    nullif(left(btrim(coalesce(p_customer_name,'')),160),''),nullif(left(btrim(coalesce(p_customer_phone,'')),40),''),p_tender)
  returning id into v_id;
  return jsonb_build_object('ok',true,'held_bill_id',v_id);
end;
$fn$;
revoke all on function public.pos_hold_bill(uuid,jsonb,numeric,text,text,jsonb) from public,anon;
grant execute on function public.pos_hold_bill(uuid,jsonb,numeric,text,text,jsonb) to authenticated;
commit;
