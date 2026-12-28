# Deployment and database migration guide

## Release state

Production database hardening has been applied after the owner confirmed a fresh backup. The database is active and healthy. No schema reset or business-data mutation was performed. The new migration files and regression tests are in PR #32; that PR is not yet merged to `main`, and no frontend redesign or Pages deployment was made.

The production project is Supabase PostgreSQL 17.12 in Mumbai. Its migration history now includes the existing commerce, checkout, review and dropshipping changes plus these 2026-12-04 security migrations: `revoke_anon_is_admin`, `count_all_guest_order_verification_requests`, `fix_track_orders_phone_normalization`, `limit_guest_rpc_execution_to_anon_role`, and `harden_private_schema_access`, `set_public_catalogue_security_barrier`, `deny_client_access_to_rate_limit_state`, `revoke_authenticated_submit_review`, `make_guest_rate_limit_atomic`, and `replace_definer_view_with_public_projection_table`. They preserve product/order/profile IDs, accounts, settings and inventory movement history. Transaction-scoped smoke tests verified guest tracking still matches formatted phone numbers, private rate-limit state is inaccessible to clients, and administrator cost-view permissions remain available.

## 1. Prepare a staging environment

1. Export a current schema and create a verified backup using the Supabase dashboard/your established backup procedure. Verify restore ability before scheduling production work. Do not commit customer exports, Auth data or credentials.
2. Use a separate Supabase staging project with the same schema and synthetic accounts/products. A paid Supabase branch is optional, not required. Do not use production as the test environment.
3. Compare staging/production with `supabase/preflight.sql`. Investigate schema drift rather than blindly continuing. The deployable migration directory does not yet contain the complete exact historical SQL baseline recorded by production. The simplified commerce/checkout/category migrations under `tests/fixtures/migrations/` exist only to construct a disposable CI schema. Recover the exact remote SQL for the earlier review/dropshipping migrations and reconcile versions before using `supabase db push`. **Never run anything under `tests/fixtures/` on a connected Supabase project.**
4. Configure staging Auth email confirmation, password policy and redirects to the staging URL's `account.html`. Ensure the `on_auth_user_created` trigger calls `handle_new_user` and assigns `customer`, regardless of user metadata.
5. Ensure the `product-images` bucket exists, has public read access, and restricts write/delete to `public.is_admin()`. The live `product-images` bucket allows JPEG/PNG/WebP up to 5 MB; `review-photos` allows the same types up to 2 MB. The application compresses uploads but client checks do not replace bucket restrictions.

## 2. Rehearse the migration

- Run `npm ci`, `npm run check`, `npm test`, and `npm run test:browser` locally/CI.
- Rehearse only the exact production-versioned migration files after the historical baseline has been recovered and reviewed. Do not execute the synthetic fixture migrations in `tests/fixtures/migrations/`; they are test scaffolding, not deployable production migrations.
- Run `supabase/postflight.sql`. Confirm `public_products` is an RLS-enabled table containing only the public catalogue projection, then run the Supabase Security Advisor. Review intentional guest RPC warnings in `SECURITY.md`.
- Test anonymous, customer A, customer B and administrator accounts through the real staging REST API. Verify: customer A cannot read B's order or costs; no customer can change prices, quantities, coupons or roles; staff is not automatically admin; public catalogues show published products only.
- Test signup/confirmation/recovery, variant stock, uploads, CSV validation, coupon expiry/limits, free-delivery thresholds, order retry after network failure, cancel/reject release, fulfillment, completed cost reporting and PDF/print/share. Check old `place_order` clients still work.
- Run simultaneous checkouts for the last unit and last coupon use. Local PostgreSQL concurrency tests cover this logic, but real PostgREST/Auth/Storage behavior must also pass.
- Use real iOS Safari, Android Chrome and tablet/desktop browsers for installability, native sharing and printing. The automated viewport tests are not physical-device tests.

## 3. Future production database changes

1. All ten security migrations listed above are already recorded in production. **Do not reapply them** or run `db reset`, `migration down`, or a test baseline against production.
2. For any further schema change, preserve a fresh backup, record table counts and the deployed frontend revision, and rehearse on a separate staging project first.
3. Review the exact migration and Security Advisor output. If the production baseline has changed, repeat staging validation.
4. Apply only the reviewed new migration once using the team's Supabase migration process. Coordinate migration history before later CLI pushes.
5. Run postflight, compare existing row counts and IDs, and verify anonymous/customer/admin access with controlled smoke tests.
6. Confirm the `private` schema remains outside the exposed Data API schemas. Keep public access through explicit projections and RPCs only.

## 4. Frontend release on GitHub Pages

1. Require successful CI on the exact PR head and completed staging acceptance. Review this PR, then authorize merging separately. This task does not merge to `main`.
2. Check Settings → Pages source. It must use the intended production branch (normally `main`), never the development branch `fz-cart-v8`. The supplied CI workflow has no deploy job.
3. Ensure `supabase.js` points at the intended project's **publishable** key. Update the Supabase origin in `scripts/security-headers.mjs` when changing projects. Run `npm run security:headers` and `npm run check` after editing inline scripts or origins.
4. Publish the static repository root using the existing Pages setup, preserving `/Shop/` paths. There is no runtime Node server, build output or online payment setup. Include `vendor/`, icons, manifests and service worker. `.nojekyll` disables unnecessary Jekyll processing.
5. Increment `CACHE_VERSION` in `service-worker.js` for every release. Test existing installed clients and a clean browser. Static shells can work offline; live prices, authentication and checkout require connectivity.
6. Verify catalogue, login, cart/quote/confirmation, admin authorization and invoice download on the deployed revision. Monitor Supabase logs for SQL errors, duplicate attempts, reservation anomalies and unauthorized access.

## Rollback and recovery

Prefer a forward fix. Frontend rollback is possible by redeploying the prior reviewed revision; keep delivery at zero while old clients are in use. Do not delete new columns, snapshots, audit records or coupon data in a rollback. The public five-argument checkout remains compatible. If schema application fails, roll back its transaction and diagnose on staging. Restore production from backup only through the established incident procedure; restoring can lose orders placed after the backup and requires reconciliation.

## Configuration and release gates still requiring the real service

- Staging project URL/public key, email redirect allowlist, working confirmation/recovery email delivery and bucket restrictions.
- Enable leaked-password protection if available on your Supabase plan; review password strength and rate limits.
- Checkout is authenticated-only, but account creation is not phone verification; review account-abuse controls before a public launch (see `SECURITY.md`). Guest order tracking remains a limited order-number/phone disclosure capability. No SMS/email, CAPTCHA, push-delivery or payment provider was configured.
- Physical-device native share/print/PWA testing and hosted load testing.


## WhatsApp Cloud API activation

The repository contains a server-only `whatsapp-order-notify` Edge Function and a private notification deduplication table. It is not active until Meta credentials and three approved templates are configured as described in [WHATSAPP_SETUP.md](WHATSAPP_SETUP.md). Deploy the function with JWT verification disabled only because it validates a separate high-entropy webhook secret; configure the same secret as a custom header on the Supabase Database Webhook. Never put the Meta token or webhook secret in frontend files.
