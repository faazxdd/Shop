import { createClient } from "https://esm.sh/@supabase/supabase-js@2.110.1";

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });

  const webhookSecret = Deno.env.get("FZ_WEBHOOK_SECRET") ?? "";
  const suppliedSecret = req.headers.get("x-fz-webhook-secret") ?? "";
  if (!webhookSecret || !safeEqual(suppliedSecret, webhookSecret)) {
    return json(401, { error: "unauthorized" });
  }

  let payload: any;
  try { payload = await req.json(); } catch { return json(400, { error: "invalid_json" }); }
  if (payload?.schema !== "public" || payload?.table !== "orders" || !payload?.record?.id) {
    return json(400, { error: "unsupported_event" });
  }

  const current = payload.record;
  const previous = payload.old_record ?? {};
  let eventType: "order_placed" | "shipped" | "delivered" | null = null;
  if (payload.type === "INSERT") eventType = "order_placed";
  if (payload.type === "UPDATE" && current.fulfillment_step === "out_for_delivery" &&
      previous.fulfillment_step !== "out_for_delivery") eventType = "shipped";
  if (payload.type === "UPDATE" && current.status === "completed" &&
      previous.status !== "completed") eventType = "delivered";
  if (!eventType) return json(200, { ok: true, skipped: true });

  const phone = String(current.customer_phone ?? "").replace(/\D/g, "");
  if (phone.length < 8 || phone.length > 15) return json(422, { error: "invalid_customer_phone" });

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const accessToken = Deno.env.get("WHATSAPP_ACCESS_TOKEN") ?? "";
  const phoneNumberId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") ?? "";
  const graphVersion = Deno.env.get("WHATSAPP_GRAPH_API_VERSION") ?? "";
  const language = Deno.env.get("WHATSAPP_TEMPLATE_LANGUAGE") ?? "en";
  const templateName = Deno.env.get(
    eventType === "order_placed" ? "WHATSAPP_TEMPLATE_ORDER_PLACED" :
    eventType === "shipped" ? "WHATSAPP_TEMPLATE_SHIPPED" : "WHATSAPP_TEMPLATE_DELIVERED"
  ) ?? "";
  if (!url || !serviceKey || !accessToken || !phoneNumberId || !graphVersion || !templateName) {
    return json(503, { error: "whatsapp_secrets_not_configured" });
  }

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const eventKey = String(current.id) + ":" + eventType;
  const { error: insertError } = await admin.from("whatsapp_notification_events").insert({
    event_key: eventKey, order_id: current.id, event_type: eventType, status: "pending"
  });

  if (insertError) {
    const { data: existing, error: readError } = await admin.from("whatsapp_notification_events")
      .select("status").eq("event_key", eventKey).maybeSingle();
    if (readError || !existing) return json(500, { error: "notification_claim_failed" });
    if (existing.status === "sent" || existing.status === "pending") {
      return json(200, { ok: true, duplicate: true });
    }
    const { data: retry, error: retryError } = await admin.from("whatsapp_notification_events")
      .update({ status: "pending", last_error_code: null, updated_at: new Date().toISOString() })
      .eq("event_key", eventKey).eq("status", "failed").select("event_key").maybeSingle();
    if (retryError || !retry) return json(200, { ok: true, duplicate: true });
  }

  const params = eventType === "order_placed"
    ? [String(current.customer_name ?? "Customer"), String(current.order_number), "AED " + Number(current.total ?? 0).toFixed(2)]
    : eventType === "shipped"
      ? [String(current.customer_name ?? "Customer"), String(current.order_number), "Out for delivery"]
      : [String(current.customer_name ?? "Customer"), String(current.order_number)];

  const body = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: phone,
    type: "template",
    template: {
      name: templateName,
      language: { code: language },
      components: [{ type: "body", parameters: params.map(text => ({ type: "text", text })) }]
    }
  };

  try {
    const response = await fetch(`https://graph.facebook.com/${graphVersion}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
      body: JSON.stringify(body)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      await admin.from("whatsapp_notification_events").update({
        status: "failed", last_error_code: String(result?.error?.code ?? response.status),
        updated_at: new Date().toISOString()
      }).eq("event_key", eventKey);
      return json(502, { error: "whatsapp_provider_rejected_message", provider_status: response.status });
    }
    const messageId = result?.messages?.[0]?.id ?? null;
    await admin.from("whatsapp_notification_events").update({
      status: "sent", provider_message_id: messageId, last_error_code: null,
      updated_at: new Date().toISOString()
    }).eq("event_key", eventKey);
    return json(200, { ok: true, event: eventType, message_id: messageId });
  } catch {
    await admin.from("whatsapp_notification_events").update({
      status: "failed", last_error_code: "network_error", updated_at: new Date().toISOString()
    }).eq("event_key", eventKey);
    return json(502, { error: "whatsapp_delivery_failed" });
  }
});
