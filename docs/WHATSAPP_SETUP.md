# FZ Cart WhatsApp Cloud API setup

## What is implemented

The `whatsapp-order-notify` Edge Function handles three order events:
- New order inserted → order placed/confirmation template.
- `fulfillment_step` changes to `out_for_delivery` → shipment notification.
- Order `status` changes to `completed` → delivery confirmation.

It sends approved WhatsApp template messages only. A database table stores event keys and delivery state to avoid duplicate sends. No customer data is copied into logs. The browser never sees the Meta token.

## Required Edge Function secrets

In Supabase Dashboard → Project Settings → Edge Functions → Secrets, add:

- `FZ_WEBHOOK_SECRET`: a newly generated random secret with at least 32 bytes of entropy.
- `WHATSAPP_ACCESS_TOKEN`: Meta WhatsApp Cloud API permanent/system-user access token.
- `WHATSAPP_PHONE_NUMBER_ID`: the WhatsApp Business phone-number ID (not the public phone number).
- `WHATSAPP_GRAPH_API_VERSION`: a currently supported Meta Graph API version, e.g. the version shown in your Meta app's API setup.
- `WHATSAPP_TEMPLATE_LANGUAGE`: template language code, e.g. `en`.
- `WHATSAPP_TEMPLATE_ORDER_PLACED`: approved order-confirmation template name.
- `WHATSAPP_TEMPLATE_SHIPPED`: approved shipment template name.
- `WHATSAPP_TEMPLATE_DELIVERED`: approved delivery-confirmation template name.

Never paste these values into GitHub, frontend code or chat.

## Deploy and connect

1. Deploy the Edge Function `whatsapp-order-notify` with JWT verification disabled. The function independently requires `x-fz-webhook-secret`; requests without the correct secret are rejected.
2. In Supabase Dashboard → Database → Webhooks, create a webhook for schema `public`, table `orders`, events INSERT and UPDATE, method POST, URL:
   `https://gcmudhejegesvwdpkkdy.supabase.co/functions/v1/whatsapp-order-notify`
3. Add the custom HTTP header `x-fz-webhook-secret` with exactly the same value as `FZ_WEBHOOK_SECRET`.
4. Use Meta WhatsApp Manager to create and obtain approval for three templates. Their body placeholders must match:
   - order placed: `{{1}}` customer name, `{{2}}` order number, `{{3}}` total amount.
   - shipped: `{{1}}` customer name, `{{2}}` order number, `{{3}}` shipment status.
   - delivered: `{{1}}` customer name, `{{2}}` order number.
5. Test with an opted-in test recipient first. Verify a new order, out-for-delivery transition and completed transition each produce one message. Check the Edge Function logs for operational errors; never log access tokens or full phone numbers.

## Important limitations

- WhatsApp requires recipient opt-in and approved templates for business-initiated messages. The Meta account, phone-number ID, token and templates must be supplied by the shop owner in Supabase secrets / Meta dashboards.
- This function sends shipment notification when the existing order fulfillment step becomes `out_for_delivery`. If a courier integration later writes tracking updates into a separate table, add that webhook event deliberately.
- Delivery confirmation is mapped to order status `completed`; verify that the shop uses this status only after actual delivery.
- The Edge Function and migration are staged in GitHub. They are not active in production until the migration is applied, the function deployed, secrets configured and Database Webhook created.
