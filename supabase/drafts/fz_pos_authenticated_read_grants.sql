-- FZ POS production stabilization patch.
-- Applied to production on 2026-12-16 after the user's approved backup.
-- Existing SELECT RLS policies remain the authorization boundary.
-- This restores missing table-level SELECT privileges required by POS screens.
grant select on table
  public.pos_sales,
  public.pos_sale_items,
  public.pos_payments,
  public.pos_refunds,
  public.pos_register_sessions,
  public.pos_sale_item_batches,
  public.pos_shop_settings,
  public.pos_stock_outs,
  public.purchase_invoices,
  public.purchase_invoice_lines,
  public.purchase_grns,
  public.purchase_grn_lines,
  public.inventory_batches
to authenticated;
