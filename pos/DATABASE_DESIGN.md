# FZ POS — Database Integration Design (review draft)

## Confirmed production model (read-only audit)
- `products.quantity` and `products.reserved_quantity` remain the shared FZ Cart / FZ POS stock source of truth.
- `inventory_movements` is append-only; POS operational writes are through reviewed server-side RPCs.
- Online checkout reserves stock; order completion consumes stock and reservation; cancellation releases reservations.
- `products.status` remains storefront publication state (`draft/published/archived`). POS enablement is a separate `pos_enabled` flag.
- `fulfillment_type='dropshipping'` products are excluded from physical POS stock, GRN and stock-out operations.
- Production was audited read-only. No POS schema or data changes have been applied to the production Supabase project.

## Design rules
1. Shared stock only. Never create a second stock counter.
2. Draft invoices and GRNs never change stock. Only a verified, posted GRN changes stock.
3. GRN posting locks the invoice/products, validates received quantities, updates shared stock, writes an inventory movement and creates a FIFO batch atomically.
4. POS sales lock products in stable ID order, protect reserved stock, validate prices/tax/discount/payment server-side and use an idempotency key.
5. FIFO receipt batches supply age and cost provenance. Legacy inventory without a trustworthy GRN date remains **Legacy / Unaged**.
6. GP = net sales excluding VAT less sale-line cost snapshots. Margin % = GP / net sales × 100. Historical GP must not change when today's product cost changes.
7. Posted GRNs, sales, payments and audit entries are not deleted. Safe GRN reversal is permitted only when its units remain unused in the original FIFO batches and it is the invoice's only posted GRN.
8. Cashiers use a safe product-search RPC that does not expose purchase cost, supplier balances or GP reports. Manager/admin financial access is separate.
9. Cash tender records the amount received and calculates change server-side; shift cash reconciliation subtracts change and recorded cash refunds. Full-sale void refunds net cash tender after change, while card/bank refunds still require processing in the external payment provider.
10. Supplier payments are append-only; corrections are reversal entries. Supplier balance = opening balance + posted purchase invoices − net payments.
11. Single shop and online-first are the initial scope. Branch transfer and offline billing are deferred.
10. Single shop and online-first are the initial scope. Branch transfer and offline billing are deferred.

## Draft SQL files and apply order (staging only)
These files are kept in `supabase/drafts/`, not `supabase/migrations/`. They must not be applied to production until a full backup, complete staging replay, review and separate explicit production approval are complete.

1. `20261215000000_fz_pos_foundation_draft.sql` — product barcode/POS flag, staff, purchase invoice, FIFO batch, stock-out, sales, payments and register tables with RLS.
2. `fz_pos_invoice_grn_schema.sql` — GRN headers/lines, invoice audit events, GRN-linked batch provenance and reversal event constraints.
3. `fz_pos_grn_rpcs.sql` — invoice draft, partial/final GRN, verification, posting, cancellation and guarded posted-GRN reversal.
4. `fz_pos_inventory_rpcs.sql` — stock-out, supplier master, supplier bulk import, product register, product bulk import and cashier-safe product search.
5. `fz_pos_staff_rpcs.sql` — manager/admin staff assignment and staff roster; grants manager helper access needed by staff RLS.
6. `fz_pos_returns_schema.sql` — sale-to-FIFO-batch allocation history and refund ledger.
7. `fz_pos_sales_schema.sql` — register session extensions, VAT settings and cashier read policies.
8. `fz_pos_sales_rpcs.sql` — register open/close, settings, server-side POS sale, split payments, discount permission, FIFO batch consumption and cost snapshots.
9. `fz_pos_returns_rpcs.sql` — manager-only full-sale void/refund with FIFO stock restoration. Partial item returns remain deferred.
10. `fz_pos_supplier_ledger_schema.sql` — append-only supplier payment ledger.
11. `fz_pos_supplier_payment_rpcs.sql` — supplier balance, payment, reversal and ledger RPCs.
12. `fz_pos_reporting_rpcs.sql` — manager-only sales, GP, margin, current stock valuation, low-stock, ageing and recent-receipt reports using UAE local-day boundaries.

## Staging verification completed
The isolated free-tier `FZ POS Staging` project (ref `tvxowtexxhhlzvbgvoau`) has been used for SQL exercises. No production records were copied. Tested cases include:
- Invoice draft totals and duplicate supplier invoice protection.
- Draft GRN no-stock-change, partial/final receipts, verify/post, reserved quantity preservation and duplicate post rejection.
- FIFO batch creation and actual received cost snapshots.
- GRN cancellation with no stock change; guarded posted-GRN reversal with stock/movement/batch history preserved.
- Product registration as storefront draft, legacy/unaged opening stock and stock-out movement.
- POS sale, VAT settings, split payments, cash register open/close, idempotency and cashier discount/reserved-stock guards.
- Full-sale void with FIFO batch restoration, cash/card refund ledger entries and cashier-shift cash reconciliation; partial line returns remain deferred.
- Supplier master import, payment record/reversal and outstanding-balance calculation.
- Manager-only reports, cashier-safe product search and denial of cashier access to stock-out, supplier balances and GP reports.

All 12 draft SQL files were replayed successfully, in the documented order, against the isolated staging harness. This validates that the draft set is internally compatible and repeatable there; the harness is still not a byte-for-byte production schema clone. Concurrency/race testing, full role sessions against real staging Auth, backup/restore rehearsal and a full security review remain release gates.

## Frontend status
The feature branch includes the authenticated POS dashboard, billing, purchase/GRN, supplier master/payment ledger, product register, stock-out, aging, movement history, purchase history, reports/GP, staff/shifts and settings pages. Browser regression tests are run through GitHub Actions. The pages must not be described as live production until the matching reviewed SQL is installed and tested in the correct environment.

## Known deferred scope / release gates
- Branch transfers (deferred by the single-shop decision).
- Offline billing (online-first).
- Full-sale void/refund is implemented with exact FIFO/legacy stock restoration and original-payment-method refund entries. Partial line-level returns and supplier credit notes remain deferred.
- Full staging replay against the actual production schema, concurrency testing and real-login browser tests.
- Production backup, migration review and explicit production approval. Leaked-password protection remains disabled on the current production Free plan; no paid plan change is assumed.
- GitHub Pages deployment must be checked after code merge; merging code alone does not install database schema or grant POS access.

## Stock provenance
Existing on-hand inventory without reliable receipt provenance is shown as **Legacy / Unaged**. Do not create historical FIFO batches from current quantity or invent GRN dates.
