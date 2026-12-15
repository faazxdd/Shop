# FZ POS — Database Integration Design (review draft)

## Current production model confirmed by read-only audit
- `products.quantity` and `products.reserved_quantity` are the shared stock counters.
- `inventory_movements` is append-only (UPDATE/DELETE trigger blocks edits).
- Existing `admin_stock_move` locks product rows, checks reservations and writes a movement.
- Online checkout reserves stock; order completion consumes quantity and reservation; cancellation/rejection releases reservation.
- `products.status` is storefront state (`draft/published/archived`); POS enablement must remain independent.
- `products.fulfillment_type` distinguishes `own_stock` and `dropshipping`; dropship items must not consume shop stock by default.
- `suppliers` currently has name, website, contact, notes, active and timestamps; add detailed fields without replacing existing supplier records.
- Key tables already have RLS enabled. Inventory movements are admin-readable and append-only.

## Design rules
1. One shared inventory source; do not create a second quantity counter.
2. GRN drafts and verification do not change stock. Only the authorized posting transaction changes stock.
3. GRN posting must lock invoice and products, validate received quantities, prevent duplicate posting, create receipt batches, update product quantities and append movement records atomically.
4. Aging is FIFO receipt-layer based. New receipts create layers; sales consume the oldest available layers. Historical inventory without batch records must be shown as **legacy/unaged**, never assigned a fabricated GRN date.
5. GP% = (net selling price - cost basis) / net selling price × 100. Store cost snapshots per sale line; use FIFO batch cost for new POS sales. Clearly label margin vs markup.
6. POS sale completion must lock products in deterministic product-id order, respect reserved quantities, write sale/payment/item records and stock movements in one transaction, and use idempotency keys.
7. Stock out requires an allowed reason and manager authorization; use a reversal/correction record rather than deleting posted records.
8. Staff role records are separate from storefront customer profile roles. Never elevate a customer profile to manager implicitly.
9. Product archive/publication is not changed by POS activation. A separate `pos_enabled` flag controls counter availability.
10. Branch transfers are deliberately deferred; schema starts with single-shop operation.

## Migration draft status
`supabase/drafts/20261215000000_fz_pos_foundation_draft.sql` is additive and NOT APPLIED. It is intentionally stored outside `supabase/migrations/` so it cannot be picked up accidentally by a normal migration push.
It creates purchasing, batch ageing, POS sales/payment/session structures and adds product barcode/POS enablement and supplier detail fields. It intentionally does not expose client-side write policies.

Additional draft files:
- `supabase/drafts/fz_pos_invoice_grn_schema.sql`: separate GRN headers/lines for sequential partial deliveries and append-only invoice event history.
- `supabase/drafts/fz_pos_grn_rpcs.sql`: manager-only invoice create/edit, server-calculated line totals, normalized duplicate invoice-number check, GRN creation, verification, and atomic posting.
- `supabase/drafts/GRN_TEST_PLAN.md`: staging-only validation cases.

Workflow: save/edit invoice draft → create a GRN for actual received quantities → verify cost/VAT and final-delivery variance → manager approval where needed → post GRN. Only posting increments shared stock. Partial receipts create separate FIFO layers and can be posted sequentially; only one draft/verified GRN is allowed per invoice at a time. Invoice editing is blocked after the first GRN is created. The invoice closes after all ordered quantities are received or a manager approves a final short delivery.

These SQL files are review drafts, not tested or production-ready. They require a disposable staging database, role tests, concurrency/rollback tests and a full SQL/security review before production approval. Frontend wiring, audited draft-GRN cancellation, invoice discounts/freight/credit notes, supplier payments, FIFO consumption on sale, returns/void and import validation remain follow-up work.

## Known rollout gap
Existing on-hand stock has no reliable receipt-batch provenance in the current schema. It must be presented as legacy/unaged until new GRNs are posted; do not manufacture historical batches from current quantity.
