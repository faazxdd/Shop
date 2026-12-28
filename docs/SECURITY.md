# Security review and operating boundaries

## Trust boundaries

The browser uses a public publishable Supabase key. Every customer/admin authorization decision is enforced in PostgreSQL. Admin access comes from the protected `profiles.role` row, never `user_metadata`. Customers can update their name; the existing profile guard prevents ID/role escalation. Orders and their items use customer ownership RLS; guest tracking remains a separate limited-output RPC. Historical guest orders are not linked to new accounts by guessing phone/email.

Products contain private purchase prices and inventory. Direct customer reads/writes remain denied by RLS. `public_products` is a separate RLS-protected storefront projection table. It contains only the public catalogue columns and derived stock status; it has no purchase cost, raw inventory quantities, supplier references, customer data or profit columns. Private trigger functions synchronize published products and category names. Customers still cannot read the base `products` table. This avoids an owner-rights/security-definer view while preserving the browser API shape. `admin_order_costs` uses security-invoker plus admin-only RLS on private snapshots.

New privileged RPCs revoke PostgreSQL's default `PUBLIC EXECUTE`. Checkout/quote are intentionally anonymous capabilities with bounded inputs and server pricing. Admin RPCs require `is_admin()`. Internal functions use an empty search path and qualified relations; `private.place_order` and other internal private functions are not executable by client roles; anonymous users also lack `USAGE` on the `private` schema. Direct stock writes are blocked even for the browser admin role; inventory mutations go through audited RPCs. On 2026-12-04, production hardening migrations revoked anonymous access to `is_admin()`, counted successful guest verification requests, made the 60-per-10-minute per-IP limiter atomic, fixed phone-digit normalization in `track_orders`, blocked direct client access to rate-limit state, removed the authenticated-role execution path from the guest review RPC, and replaced the SECURITY DEFINER catalogue view with an RLS-protected public projection table. Product, order, profile, inventory, review and storage records were not changed; the catalogue projection was copied and is now trigger-maintained.

## Integrity and data preservation

- Checkout locks by idempotency key, then coupon/settings, then products in deterministic UUID order. Stock reservation, order rows, cost snapshots, discount redemption and audit writes commit together.
- Same-key retries validate request contents and customer identity/coupon. Prices supplied by clients are ignored. Product creation and initial stock are one transaction.
- Reservations release on cancellation/rejection; completion deducts stock once. Existing inventory history remains append-only and products with history cannot be deleted.
- Cost snapshots record the cost at checkout, not today's cost. Unknown historical costs remain unknown; reports flag them rather than invent backfilled values.
- Coupons count successful order placements, including later cancelled orders. They do not silently replenish on cancellation. Free-delivery thresholds apply after discounts. Delivery revenue is separate from merchandise gross profit.
- Audit logs contain actor, entity, action and changed field names, not copies of customer names, phones or addresses.

## Client protections

Text is escaped before HTML rendering; query search terms strip PostgREST grammar punctuation. CSV imports reject invalid money/integer fields and duplicate headers/SKUs; exports neutralize spreadsheet formulas including whitespace-prefixed formulas. Inline scripts are allowlisted by CSP hashes; external script execution and frames/objects are restricted. Images are limited to allowed URL schemes by CSP. Supabase and QR libraries are pinned and vendored with original notices. Credentials/private responses are never stored in the service-worker cache. The cart contains product IDs/quantities only; authoritative prices are always server-side.

GitHub Pages does not support arbitrary response headers. The checked-in meta CSP cannot enforce `frame-ancestors`, HSTS or server-side Permissions-Policy. If stronger header controls are required, configure a suitable proxy/custom hosting response layer. Regenerate CSP hashes after inline code edits.

## Security Advisor interpretation (2026-12-29)

The live advisor reports 51 authenticated-callable SECURITY DEFINER functions and 8 anonymous-callable functions. These counts are not, by themselves, proof of a privilege bypass. The inspected admin RPCs explicitly call `is_admin()`; the POS RPCs check an authenticated identity and `private.pos_can_sell()` / `private.pos_can_manage()`; guest order/review RPCs require order-number plus phone verification and use the private rate limiter. Public catalogue/statistics/review RPCs return bounded, intentionally public data. Keep these grants only while those internal checks and input limits remain in place. Do not blanket-revoke EXECUTE from authenticated users: that would break admin/POS operations. Re-audit function bodies whenever a new SECURITY DEFINER function is added.

The five RLS-enabled tables with no client policies are intentional deny-by-default tables: `private.review_photo_upload_limits`, `public.pos_admin_pin_attempts`, `public.pos_admin_pin_credentials`, `public.pos_held_bills`, and `public.pos_staff_admin_audit`. Their client-facing access must remain through narrowly scoped RPCs; do not add broad SELECT/ALL policies just to silence the advisor.

## Remaining launch risks requiring service configuration

1. Checkout is restricted to the `authenticated` role; anonymous users cannot execute `checkout_v8`. This prevents unauthenticated stock reservations, but account creation is not phone verification. A malicious user could still create accounts and reserve stock with unique request keys. Before an open public launch, select and test a server-verified CAPTCHA/abuse gateway or verified-phone policy; a browser-only CAPTCHA is not sufficient.
2. Guest tracking uses the inherited order-number/phone lookup and rate limiter, not account ownership. Treat the response as a limited disclosure capability; monitor abuse. No direct anonymous order-table reads are granted. The existing rate limiter is not a substitute for a hardened edge gateway. Saved tracking details and checkout contact drafts stay on the customer's device; clear browser storage on shared devices.
3. The `review-photos` bucket is public and currently allows anonymous uploads. JPEG/PNG/WebP MIME restrictions and a 2 MB per-file limit are enforced, but there is no server-side per-order upload authorization or per-IP upload throttle. Use a tokenized upload endpoint before high-volume public launch to prevent orphan-file/storage abuse. Product-photo uploads remain admin-only and capped at 5 MB.
4. Supabase Auth email delivery, signup/recovery redirect allowlists, leaked-password protection, account rate limits, backup retention and realtime publication need staging verification. A GitHub source snapshot branch was created before this change. It is not a database backup; verify Supabase backup/restore retention separately before applying database migrations. Automated daily backups are not configured. Enable leaked-password protection if the current Supabase plan exposes the control; otherwise document the plan limitation rather than weakening other authentication settings.
5. New tables in `private` must stay outside the exposed Data API schemas. Review actual project privileges/advisors after staging application because local Auth/Storage fixtures are simplified.
6. No real production penetration/load test or physical-device certification is claimed. The tests verify critical logic and representative browser behavior, not an absence of all vulnerabilities.

## Dependency scope

`npm` dependencies are test/development tools; the static production runtime vendors the pre-existing Supabase 2.110.1 and QR 1.4.4 client code. Review both npm audit and vendor upstream advisories when updating; `npm audit --omit=dev` alone does not scan vendored JavaScript. Never commit service-role keys, database passwords, auth tokens or private customer exports.


## WhatsApp notification integration

The `whatsapp-order-notify` Edge Function sends approved WhatsApp Cloud API templates only. It requires the Edge Function secrets listed in `docs/WHATSAPP_SETUP.md`, a Meta WhatsApp Business phone-number ID, a permanent access token, approved templates, and a Supabase Database Webhook configured with a separate shared header secret. No token or customer phone list belongs in GitHub or browser code. Until those external credentials and templates are configured, WhatsApp delivery is intentionally inactive.
