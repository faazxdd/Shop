# GRN + Purchase Invoice Staging Test Plan — FZ POS

Status: **Partially executed in isolated staging**. See the execution record below; remaining tests are explicitly listed. Production has not been modified. Apply the three draft SQL files to a disposable/staging database only, in this order: foundation migration, invoice/GRN schema, GRN RPCs.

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
- Purchase returns/reversals, supplier payments, FIFO consumption on sales, and frontend wiring remain separate phases.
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

### Not yet certified
- Full concurrency/race test with parallel sessions.
- Full RLS tests using real browser sessions for admin, manager, cashier and customer.
- Reversal/correction flow and draft GRN cancellation.
- Partial line-level returns and partial refunds (full-sale void is now implemented).
- Additional concurrency/race tests for simultaneous GRN posting and POS sale vs stock-out remain pending; simultaneous POS sales for the final unit passed.
- Browser end-to-end Playwright test passed on GitHub Actions run 49538102869: invoice draft, product lookup, GRN creation, verification, posting, plus mobile/tablet/desktop layout checks (4 tests passed). The browser test uses a mocked Supabase client; actual RPC/database behavior is covered by the separate staging SQL tests.
- This harness is not a full clone of production; production-specific triggers and all surrounding migrations still require a disposable full-schema staging clone or a reviewed migration replay.


## Cancellation and reversal tests (staging only)
- Cancel a draft GRN with a required reason; assert status becomes cancelled, an audit event is appended and product quantity/reserved quantity are unchanged.
- Cancel a verified-but-unposted GRN; assert no stock changes and the audit event records the reason.
- Attempt to cancel a posted GRN; assert it is rejected.
- Reverse a posted GRN with all received units still in its original linked FIFO batch and no other posted GRN for that invoice; assert batch remaining quantity and product quantity decrease atomically, reserved quantity is unchanged, invoice receipt totals are rolled back, GRN status becomes reversed and a reversal movement/event is appended.
- Attempt reversal after any receipt unit has been consumed by a sale or stock-out; assert the entire transaction rolls back and no partial stock/batch/invoice changes occur.
- Attempt reversal when another GRN for the same invoice remains posted; assert reversal is rejected.
- Attempt a second reversal; assert the non-posted status prevents duplicate stock reduction.
