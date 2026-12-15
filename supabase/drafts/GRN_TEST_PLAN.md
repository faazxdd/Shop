# GRN + Purchase Invoice Staging Test Plan — FZ POS

Status: **Not executed**. Production has not been modified. Apply the three draft SQL files to a disposable/staging database only, in this order: foundation migration, invoice/GRN schema, GRN RPCs.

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
- Cancelling a draft GRN needs a dedicated audited RPC; do not delete GRN rows directly.
- Purchase returns/reversals, supplier payments, FIFO consumption on sales, and frontend wiring remain separate phases.
- Legacy stock without receipt layers must display as Legacy / Unaged.