-- FZ Cart: additive security and query-performance hardening.
-- Safe to apply to the current production schema: no rows are deleted or modified.
-- Keep authenticated execution of is_admin() because RLS policies call it.
-- Public RPCs that intentionally support guest catalogue/quote/tracking/reviews
-- are reviewed separately; do not blanket-revoke their EXECUTE privileges.

create index if not exists dropship_orders_product_id_idx
  on public.dropship_orders (product_id);

create index if not exists dropship_orders_supplier_id_idx
  on public.dropship_orders (supplier_id);

create index if not exists inventory_movements_order_id_idx
  on public.inventory_movements (order_id);

create index if not exists notification_tokens_user_id_idx
  on public.notification_tokens (user_id);

create index if not exists products_supplier_id_idx
  on public.products (supplier_id);

-- is_admin() is only needed by signed-in RLS policies and authenticated admin
-- RPCs. Anonymous callers only receive a boolean and do not need this RPC.
revoke execute on function public.is_admin() from anon;
