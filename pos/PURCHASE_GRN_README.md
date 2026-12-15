# FZ POS Purchase & GRN workspace

Entry page: `pos/purchase-grn.html`.

## Current UI capabilities
- Authenticated sign-in for an existing admin or an active POS manager.
- Supplier selector and own-stock product lookup by product name, SKU or barcode.
- Purchase invoice draft with quantity, unit cost, VAT, subtotal and server-validated total.
- Invoice history and draft edit; invoice becomes read-only after a GRN is created or posted.
- Partial/final GRN creation, actual received quantities, received unit cost and VAT.
- GRN variance verification with manager approval and reason.
- Explicit Post GRN action calls the server RPC; it never writes product quantity directly from the browser.

## Backend dependency
The UI expects the reviewed draft SQL in this order on a disposable staging project:
1. `supabase/drafts/20261215000000_fz_pos_foundation_draft.sql`
2. `supabase/drafts/fz_pos_invoice_grn_schema.sql`
3. `supabase/drafts/fz_pos_grn_rpcs.sql`

Use the staging test plan at `supabase/drafts/GRN_TEST_PLAN.md`. The SQL is not applied to production and is not yet certified by a staging test.

## Deployment note
This page loads the existing FZ Cart Supabase client from `../supabase.js` and the pinned local Supabase JS bundle from `../vendor/`. It is intended for same-origin GitHub Pages deployment after review. The current development branch is not the live GitHub Pages site.

## Current limits
- No supplier creation/edit UI or bulk import yet; it selects existing active suppliers.
- No new-product creation from barcode scan; missing products must be registered through the product module.
- No draft GRN cancellation UI, invoice discount/freight/credit-note handling, supplier payments, or partial receipt reversal.
- Only admin and active manager accounts can access this workspace. Cashiers cannot view purchase costs.
- VAT defaults to 0% and must be entered from the supplier invoice; no UAE VAT rate is assumed.