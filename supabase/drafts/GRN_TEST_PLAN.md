# GRN RPC Test Plan — FZ POS

Status: **Not executed**. Production has not been modified. Run only against a disposable/staging Supabase database after applying the reviewed draft schema.

## Preconditions
- Apply the foundation schema and GRN RPC draft to staging only.
- Create test users: admin, active POS manager, cashier, ordinary customer.
- Add own-stock test products and one dropshipping test product.
- Create a supplier and draft invoice with at least two lines.
- Capture initial products.quantity, reserved_quantity, movement count and batch count.

## Required cases
1. Draft isolation — invoice and lines do not change stock, reservations, movement count or batch count.
2. Receiving isolation — only invoice-line receipt fields change.
3. Invalid payload — reject empty/malformed payload, duplicate/unknown line IDs, negative quantity and quantity above ordered.
4. Role enforcement — cashier/customer/anonymous cannot record, verify or post; active manager/admin can.
5. Exact match — verification becomes matched; no stock change.
6. Variance gate — quantity/value mismatch becomes variance; posting blocked until manager supplies approval reason.
7. Approval audit — verifier, timestamp and reason are retained.
8. Atomic posting — received quantity only is added, one batch per received line is created, purchase movements appended, invoice marked posted.
9. Reserved-stock protection — reservations unchanged; GRN never reduces stock.
10. Duplicate posting — second post fails without duplicate batches, movements or stock.
11. Dropshipping protection — dropship product invoice rejected without partial changes.
12. Concurrency — two managers post same invoice; exactly one succeeds.
13. Rollback — forced error rolls back invoice, product quantities, movements and batches.
14. Historical date — invoice date remains supplier document date; ageing starts at GRN posting time.
15. Append-only ledger — UPDATE/DELETE on inventory movements remains blocked.

## Known limitations before production
- Invoice totals are compared against received value computed from line unit cost and VAT rate. Invoice-level discounts and supplier rounding need line-level representation before enabling if used in the shop.
- This draft supports one receipt update before verification, not multiple partial deliveries across several GRNs. Model separate GRN receipt documents if partial deliveries are needed.
- Purchase invoice create/edit RPCs, returns/reversals, supplier payment ledger and UI wiring are not implemented in this phase.
- Existing stock has no receipt-batch provenance and must remain Legacy / Unaged.