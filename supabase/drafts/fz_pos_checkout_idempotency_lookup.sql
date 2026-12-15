-- Read-only idempotency lookup used before clearing an uncertain checkout.
begin;
create or replace function public.pos_get_sale_by_idempotency_key(p_idempotency_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare v public.pos_sales%rowtype;
begin
  if (select auth.uid()) is null or not private.pos_can_sell() then
    raise exception 'POS staff permission required' using errcode='42501';
  end if;
  if nullif(btrim(coalesce(p_idempotency_key,'')),'') is null or length(p_idempotency_key)>120 then
    raise exception 'Valid idempotency key is required';
  end if;
  select * into v from public.pos_sales
   where idempotency_key=p_idempotency_key and cashier_id=(select auth.uid());
  if not found then return jsonb_build_object('found',false); end if;
  return jsonb_build_object('found',true,'sale_id',v.id,'receipt_number',v.receipt_number,
    'status',v.status,'grand_total',v.grand_total,'created_at',v.created_at);
end;
$fn$;
revoke all on function public.pos_get_sale_by_idempotency_key(text) from public,anon;
grant execute on function public.pos_get_sale_by_idempotency_key(text) to authenticated;
commit;
