# GRN + Purchase Invoice Staging Test Plan — FZ POS

Status: **Draft SQL replay and core staging scenarios executed**. Remaining release gates are explicitly listed below. Production has not been modified. Apply all 12 draft SQL files only to a disposable/staging database, in the order documented in `pos/DATABASE_DESIGN.md`.

## Test setup
- Create users: admin, active POS manager, cashier, ordinary customer.
- Add two own-stock products and one dropshipping product.
- Add a supplier and test invoice lines with different VAT rates.
- Capture starting product quantities, reserved quantities, movement count and batch count.

## Purchase invoice tests
1. Create invoice: server calculates line subtotal, VAT and total; browser-supplied total mismatch is rejected.
2. Edit draft invoice: line changes persist; stock, movements and batches remain unchanged.
3. Block edit after any GRN exists, and block edit after invoice leaves draft.
4. Reject unknown product, dropshipping product, invalid quantity/cost/VAT and malformed/empty line arrays.
5. Reject duplicate supplier invoice numbers even when case or whitespace differs.
6. Cashier, customer and anonymous users cannot create/edit invoices.

## GRN receipt and verification tests
7. Create GRN draft: no stock or movement changes.
8. Partial receipt: received quantity cannot exceed remaining ordered quantity.
9. Reject duplicate invoice-line IDs, unknown line IDs, zero/negative quantities and invalid cost/VAT.
10. Only one open draft/verified GRN per invoice; finish or cancel it before creating the next partial delivery.
11. Non-final partial delivery can be verified without falsely treating unreceived units as a shortage.
12. Cost/VAT mismatch creates variance and requires manager approval plus a reason.
13. Final delivery with remaining quantity creates variance and requires manager approval plus a reason.
14. Verification records verifier, timestamp and reason; no stock change.

## GRN posting tests
15. Posting adds only this GRN's received units to shared products.quantity; reserved_quantity is unchanged.
16. Posting creates one FIFO batch per GRN line and one purchase movement per product.
17. Posting updates cumulative purchase_invoice_lines.quantity_received.
18. Partial GRN leaves invoice open; all quantities received or approved final delivery closes invoice.
19. Duplicate GRN posting is rejected without duplicate stock, batches or movements.
20. Dropship item cannot enter physical GRN; a failure on any line rolls back the entire transaction.
21. Two managers posting the same GRN concurrently result in one successful post only.
22. Movement ledger and invoice event audit are append-only.

## Current limitations / decisions
- Invoice discounts, credit notes, freight and invoice-level rounding are not modelled yet; current invoice total must equal sum of line subtotal plus line VAT.
- The current workflow allows one open GRN per invoice at a time, but supports sequential partial deliveries.
- Draft/verified GRN cancellation is handled by `pos_cancel_grn`; it requires a reason, preserves lines and audit history, and never changes stock. Posted GRNs remain immutable. Staging tests passed for successful cancellation, unchanged quantity/reservations, one audit event, missing-reason rejection, posted-GRN rejection, cashier denial and anon execute denial.
- Posted-GRN reversal is supported only when the receipt is the invoice's only posted GRN and all units remain unused in their original FIFO batches. Full-sale POS void/refund is supported; partial line returns remain deferred. Supplier-level payments/reversals and outstanding balances are implemented. FIFO batch consumption on POS sale is implemented.
- Legacy stock without receipt layers must display as Legacy / Unaged.

## Follow-up implementation
- Added `pos_cancel_grn(p_grn_id, p_reason)` as a manager/admin-only RPC. It locks the GRN and invoice, permits only draft/verified GRNs, requires a reason, marks the GRN cancelled, and appends an immutable invoice event. It does not touch product quantity, reservations, movements or batches.
- Added the cancellation action to the Purchase & GRN manager UI; posted GRNs have no cancellation control.
- Added the RPC grant/revoke alongside the other authenticated-only operational RPCs.

## Stock-out implementation and staging verification
- Added `supabase/drafts/fz_pos_inventory_rpcs.sql` with manager/admin-only `pos_record_stock_out`.
- The RPC locks the product, protects reserved quantity, rejects dropshipping products, consumes unreserved FIFO receipt layers first, then legacy/unaged stock, and atomically writes `pos_stock_outs` plus an append-only inventory movement.
- Added a standalone responsive Stock Out workspace with manager/admin sign-in, live product availability, reason/notes, confirmation, recent history and RPC-only posting. No client-side stock writes.
- Staging tests passed: FIFO + legacy consumption (10 units removed = 9 FIFO + 1 legacy), quantity 16→6, reserved remains 2; stock-out beyond available stock rejected; cashier denied. This is disposable staging data only.
- Added Playwright coverage for the Stock Out UI and expanded CI to syntax-check POS JavaScript and run all `*.browser.test.cjs` tests.
- Added an authenticated manager/admin Aging Stock report that groups remaining receipt-batch quantities into 0–30, 31–60, 61–90 and 90+ day buckets, reports legacy/unaged quantities separately, and preserves reserved quantity as its own column. It is read-only and never invents dates for existing stock.
- Added a manager/admin read-only Stock Movement ledger page with product/reason search, movement-type filter, before/after quantity and reservation values, timestamp and order reference. Added a manager SELECT-only RLS policy for the append-only ledger; no manager write policy was added.
- Added supplier master management: create/edit, deactivate/reactivate (no hard delete), supplier details and opening balance. Added CSV import with server-side atomic batch validation (1–500 rows; duplicate names and invalid rows reject the whole batch). Staging tests passed for create, edit, deactivate, two-row bulk import, duplicate-row rejection and cashier denial.
- Added supplier payment ledger: append-only payment and reversal entries, payment methods/date/reference/notes, supplier balance roll-up (opening balance + posted purchases − net payments), and a read-only ledger view. Staging payment of AED 50 reduced opening balance AED 200 to AED 150; reversal restored outstanding to AED 200 and preserved both ledger entries. Supplier payment ledger and outstanding-balance reconciliation remain pending.
- Added Product Register: manager/admin create and update, barcode/SKU, brand, cost/selling prices, minimum stock, own-stock vs dropshipping and POS enablement. New products are forced to storefront `draft`; updates do not change storefront status. Initial stock is recorded as legacy/unaged with a movement; dated FIFO layers are created only by posted GRNs. Added atomic CSV bulk registration. Staging tests passed for create, update preserving draft status, two-row import and cashier-safe `pos_search_products` output (no purchase cost field).

## Execution record — 2026-12-15

Environment: isolated free-tier Supabase project FZ POS Staging (tvxowtexxhhlzvbgvoau, ap-south-1). This is a schema-compatible test harness based on the existing FZ Cart product/supplier/inventory columns and auth role function. No production records were copied. Production schema was checked read-only before and after; POS columns/tables remain absent there.

### Passed in staging
- Draft invoice saves and server-side totals are calculated.
- Draft invoice save does not change stock.
- Supplier invoice duplicate detection is case/whitespace normalized.
- Incorrect invoice total is rejected.
- Dropshipping products are rejected from physical purchase invoices.
- Partial GRN creation does not change stock.
- Matching partial GRN verification and posting.
- Final GRN verification and posting closes the invoice.
- Stock quantity increases while reserved quantity remains unchanged.
- Each posted receipt creates a FIFO inventory batch and purchase movement.
- Duplicate GRN posting is rejected.
- Invoice event audit is append-only.
- Cashier role is denied manager purchasing RPC access.
- Cost/final-quantity variance is detected; posting is blocked until manager approval and reason.
- Actual received unit cost is preserved in the batch.
- Over-receipt is rejected and failed GRN creation leaves no partial GRN header.
- Invoice editing is blocked after a GRN exists.
- Function privileges checked: anon cannot execute the POS RPCs; authenticated can invoke them but the RPCs enforce manager/admin authorization.
- Manager RLS reads were tested for products, suppliers and purchase invoices; cashier RLS reads returned zero purchase/supplier rows.

### Staging data snapshot after tests
- 4 test invoices, 4 GRNs, 3 FIFO batches, 3 purchase movements, 14 invoice audit events.
- Test product quantity: 18; reserved quantity: 2.
- All records are disposable test data in staging.

### Follow-up cancellation test results
- Staging RPC `pos_cancel_grn` installed and exercised using the isolated admin/cashier test identities.
- Draft GRN cancelled with a required reason; resulting status `cancelled`, verification status `rejected`, one `cancelled` audit event.
- Product stock remained quantity `18`, reserved quantity `2` before/after.
- Empty reason rejected; posted GRN cancellation rejected; cashier invocation rejected with manager permission error; `anon` lacks EXECUTE.
- GitHub Actions browser run 49612544338 completed successfully after the UI addition.

## POS billing and shift staging verification
- Added `fz_pos_sales_schema.sql` and `fz_pos_sales_rpcs.sql`: shop VAT configuration, register sessions, atomic POS sale, split payments, idempotency fingerprint/lock, server-side prices, cashier-safe product lookup, FIFO batch consumption and per-sale cost snapshots.
- Staging sale passed: cashier opened a shift, sold 2 units, stock 3→1, reserved unchanged, cost snapshot AED 4.50, receipt generated, cash payment reconciled and shift closed with zero variance.
- Idempotent retry returned the same receipt/sale with `idempotent_replay=true`; no duplicate sale/movement.
- Staging VAT test used a temporary 5% rate (not a production setting): exclusive VAT produced AED 5.00 VAT on AED 100.00 net, grand total AED 105.00; split cash/card payments reconciled.
- Cashier discount above configured limit rejected; sale quantity exceeding available stock rejected; payment mismatch rejected with no stock change; register cash close matched expected cash.
- Cash tender/change test: AED 120 cash tender for AED 100 sale generated AED 20 change; full void refunded net AED 100, restored stock, and register cash reconciled to the original AED 50 float.
- Concurrent checkout test: two simultaneous sales attempted the final available unit. Exactly one transaction succeeded, the other was rejected for insufficient available stock, product quantity ended at zero (not negative), and shift cash reconciled with zero variance.
- VAT was reset in staging to disabled with no configured rate after the test. Production VAT remains unconfigured until explicitly confirmed.
- Added exact sale-item batch allocation records and manager-only full-sale void: original FIFO layers are restored, legacy units return as unaged stock, refunds are recorded against original payment methods, and the sale is marked voided. Staging tested mixed FIFO + legacy consumption and exact restoration, duplicate-void protection path, refund ledger and shift cash reconciliation after void.
- Added manager-only reporting RPC for net sales ex VAT, GP/margin, COGS, posted purchases, current FIFO/legacy inventory valuation, daily sales, top products and recent receipts/voids. Staging report query returned expected totals and separated voided receipts from completed sales.
- Added Settings UI for manager/admin VAT mode, inclusive/exclusive pricing, cashier discount cap and receipt footer. Added Staff & Shifts UI, admin-only role assignment by existing Auth email, manager/admin roster and shift oversight. Staff RPC staging test passed; manager roster access verified and the test account restored to cashier.
- Added Playwright browser tests for POS Billing and Settings in addition to GRN, Stock Out, Suppliers and Product Register.
- Added Purchase History invoice/line view and Reports & GP dashboard: completed sales, net revenue ex VAT, COGS from sale cost snapshots, gross profit/margin, posted purchases, FIFO/legacy inventory valuation and low-stock alerts. Both are manager/admin only. Supplier payment allocation/outstanding balances are not represented as complete.

### Not yet certified / remaining release gates
- Additional concurrency/race tests for simultaneous GRN posting and POS sale vs stock-out. Simultaneous POS sales competing for the final unit passed in staging; exactly one transaction succeeded.
- Full RLS tests using real browser sessions for admin, manager, cashier and ordinary customer. Current Playwright UI tests use a mocked Supabase client; they are not real-auth integration tests.
- Production-compatible full-schema clone, backup/restore rehearsal and full security review. The 12 draft SQL files have been replayed successfully in order on the isolated schema-compatible staging harness, but this is not a byte-for-byte clone of production.
- Partial line-level returns, partial refunds, supplier credit notes and invoice-level supplier payment allocation remain deferred. Full-sale void/refund, supplier-level payment ledger and outstanding balance are implemented.
- Offline billing and branch transfers remain deferred by the online-first, single-shop scope.
- The expanded GitHub Actions browser suite for the latest branch revision is still awaiting a completed green run; the earlier successful run 49538102869 covered the initial GRN flow and responsive layouts only.


## Cancellation and reversal tests (staging only)
- Cancel a draft GRN with a required reason; assert status becomes cancelled, an audit event is appended and product quantity/reserved quantity are unchanged.
- Cancel a verified-but-unposted GRN; assert no stock changes and the audit event records the reason.
- Attempt to cancel a posted GRN; assert it is rejected.
- Reverse a posted GRN with all received units still in its original linked FIFO batch and no other posted GRN for that invoice; assert batch remaining quantity and product quantity decrease atomically, reserved quantity is unchanged, invoice receipt totals are rolled back, GRN status becomes reversed and a reversal movement/event is appended.
- Attempt reversal after any receipt unit has been consumed by a sale or stock-out; assert the entire transaction rolls back and no partial stock/batch/invoice changes occur.
- Attempt reversal when another GRN for the same invoice remains posted; assert reversal is rejected.
- Attempt a second reversal; assert the non-posted status prevents duplicate stock reduction.


## Additional completion record — staging replay and accounting
- Replayed all 12 draft SQL files in the documented order against the isolated FZ POS Staging project. Every script completed successfully on the existing schema-compatible harness.
- Added GRN-to-FIFO-batch provenance. Posted-GRN reversal now refuses if any unit has been consumed/adjusted or if another GRN for the same invoice remains posted. Staging posted one test GRN and reversed it successfully; product stock, batch remaining quantity, invoice received quantity, movement and audit event were updated atomically.
- Simultaneous GRN posting test: two concurrent RPC calls attempted to post the same verified GRN. Exactly one succeeded and created one receipt batch/stock movement; the other was rejected with `GRN already posted`.
- Staging cancelled a second draft GRN with a reason; status changed to cancelled and stock stayed unchanged.
- Added supplier payment/reversal entries with append-only trigger. Staging recorded and reversed supplier payments; net payments returned to zero and outstanding balance returned to posted purchases plus opening balance.
- Added UAE-local date boundaries for reports and movement filters. Reports include recent receipts/voids, low-stock count, 90+ day FIFO units and legacy/unaged units.
- Production verification remained read-only: POS barcode/enablement columns and POS purchase/sales/payment tables are still absent from production.
