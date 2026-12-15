-- Full-sale void/refund RPC. Partial line returns are intentionally not implemented yet.
begin;

create or replace function public.pos_void_sale(p_sale_id uuid,p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_sale public.pos_sales%rowtype;
  v_item public.pos_sale_items%rowtype;
  v_allocation public.pos_sale_item_batches%rowtype;
  v_product public.products%rowtype;
  v_payment public.pos_payments%rowtype;
  v_reason text;
  v_allocated integer;
  v_new_qty bigint;
  v_refunded numeric(12,2):=0;
  v_refund_amount numeric(12,2);
  v_items integer:=0;
begin
  if (select auth.uid()) is null or not private.pos_can_manage() then
    raise exception 'Manager permission required' using errcode='42501';
  end if;
  v_reason:=nullif(left(btrim(coalesce(p_reason,'')),1000),'');
  if p_sale_id is null or v_reason is null then raise exception 'Sale and void reason are required'; end if;

  select * into v_sale from public.pos_sales where id=p_sale_id for update;
  if not found then raise exception 'Sale not found'; end if;
  if v_sale.status<>'completed' then raise exception 'Only a completed sale can be voided'; end if;

  for v_item in
    select * from public.pos_sale_items where sale_id=p_sale_id order by product_id,id for update
  loop
    select * into v_product from public.products where id=v_item.product_id for update;
    if not found then raise exception 'Sale product no longer exists'; end if;
    if v_product.fulfillment_type<>'own_stock' then
      raise exception 'Cannot restore stock while a sold product is configured as dropshipping';
    end if;

    select coalesce(sum(quantity),0) into v_allocated
      from public.pos_sale_item_batches where sale_item_id=v_item.id;
    if v_allocated not in (0,v_item.quantity) then
      raise exception 'Sale FIFO allocation does not reconcile; void blocked';
    end if;

    for v_allocation in
      select * from public.pos_sale_item_batches where sale_item_id=v_item.id order by id for update
    loop
      if v_allocation.source='fifo' then
        update public.inventory_batches
           set remaining_quantity=remaining_quantity+v_allocation.quantity
         where id=v_allocation.batch_id
           and remaining_quantity+v_allocation.quantity<=received_quantity;
        if not found then raise exception 'FIFO batch restoration would exceed received quantity'; end if;
      end if;
    end loop;

    v_new_qty:=v_product.quantity::bigint+v_item.quantity;
    perform pg_catalog.set_config('app.inventory_op','on',true);
    update public.products set quantity=v_new_qty::integer where id=v_product.id;
    insert into public.inventory_movements
      (product_id,movement_type,quantity_change,reserved_change,quantity_after,reserved_after,reason,created_by)
    values
      (v_product.id,'reversal',v_item.quantity,0,v_new_qty::integer,v_product.reserved_quantity,
       left('Void receipt #'||v_sale.receipt_number||' — '||v_reason,300),(select auth.uid()));
    v_items:=v_items+1;
  end loop;

  for v_payment in
    select * from public.pos_payments where sale_id=p_sale_id order by id
  loop
    v_refund_amount:=v_payment.amount;
    if v_payment.payment_method='cash' then
      v_refund_amount:=v_payment.amount-v_sale.change_given;
    end if;
    if v_refund_amount>0 then
      insert into public.pos_refunds(sale_id,refund_method,amount,reference,reason,created_by)
      values(p_sale_id,v_payment.payment_method,v_refund_amount,v_payment.reference,v_reason,(select auth.uid()));
      v_refunded:=v_refunded+v_refund_amount;
    end if;
  end loop;
  if round(v_refunded,2)<>v_sale.grand_total then
    raise exception 'Original payments do not reconcile with sale total; void blocked';
  end if;

  update public.pos_sales
     set status='voided',voided_by=(select auth.uid()),voided_at=now(),void_reason=v_reason
   where id=p_sale_id;

  return jsonb_build_object('sale_id',p_sale_id,'receipt_number',v_sale.receipt_number,
    'status','voided','items_restored',v_items,'refund_total',round(v_refunded,2),
    'refunds_created',true);
end;
$fn$;

revoke all on function public.pos_void_sale(uuid,text) from public,anon;
grant execute on function public.pos_void_sale(uuid,text) to authenticated;

commit;
