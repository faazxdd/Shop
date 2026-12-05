// Guest review photo upload endpoint.
// The caller must prove order access through order_review_items before Storage is touched.
// Storage writes use server-only credentials from the Supabase function environment.
const PROJECT_URL = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");

function keyFromEnv(jsonName: string, legacyName: string): string {
  const raw = Deno.env.get(jsonName);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.default === "string") return parsed.default;
    } catch {
      // Fall through to the legacy environment variable.
    }
  }
  return Deno.env.get(legacyName) ?? "";
}

const PUBLISHABLE_KEY = keyFromEnv("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
const STORAGE_SECRET = keyFromEnv("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_ORIGINS = new Set([
  "https://faazxdd.github.io",
  "http://localhost:4173",
  "http://127.0.0.1:4173",
]);

function cors(req: Request): Headers {
  const headers = new Headers({
    "Access-Control-Allow-Headers": "apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  });
  const origin = req.headers.get("origin");
  if (origin && ALLOWED_ORIGINS.has(origin)) headers.set("Access-Control-Allow-Origin", origin);
  return headers;
}

function json(req: Request, body: unknown, status = 200): Response {
  const headers = cors(req);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(body), { status, headers });
}

function apiHeaders(key: string, contentType?: string): Headers {
  const headers = new Headers({ apikey: key });
  // Legacy Supabase keys are JWTs. New publishable/secret keys must be sent only
  // in the apikey header, never as Authorization: Bearer <key>.
  if (key.startsWith("eyJ")) headers.set("Authorization", "Bearer " + key);
  if (contentType) headers.set("Content-Type", contentType);
  return headers;
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

async function verifyOrderProduct(orderNumber: string, phone: string, productId: string, clientIp: string | null): Promise<string | null> {
  const headers = apiHeaders(PUBLISHABLE_KEY, "application/json");
  // Supabase/Cloudflare supplies this address; browsers cannot set this header.
  if (clientIp && /^[0-9a-fA-F:.]+$/.test(clientIp)) headers.set("cf-connecting-ip", clientIp);
  const response = await fetch(PROJECT_URL + "/rest/v1/rpc/authorize_review_photo_upload", {
    method: "POST",
    headers,
    body: JSON.stringify({
      p_order_number: orderNumber,
      p_phone: phone,
      p_product_id: productId,
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) return false;
  const orderId = await response.json();
  return typeof orderId === "string" && UUID.test(orderId) ? orderId : null;
}

Deno.serve(async (req: Request) => {
  const headers = cors(req);
  const origin = req.headers.get("origin");
  if (origin && !ALLOWED_ORIGINS.has(origin)) return json(req, { error: "Origin not allowed" }, 403);
  if (req.method === "OPTIONS") return new Response("ok", { status: 204, headers });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);
  if (!PROJECT_URL || !PUBLISHABLE_KEY || !STORAGE_SECRET) {
    return json(req, { error: "Photo upload is temporarily unavailable" }, 503);
  }

  const declaredLength = Number(req.headers.get("content-length") || 0);
  if (declaredLength > MAX_FILE_BYTES + 64 * 1024) {
    return json(req, { error: "Photo must be 2 MB or smaller" }, 413);
  }

  try {
    const form = await req.formData();
    const orderNumber = String(form.get("order_number") ?? "").trim();
    const phone = String(form.get("phone") ?? "").trim();
    const productId = String(form.get("product_id") ?? "").trim().toLowerCase();
    const photo = form.get("photo");

    if (!/^[0-9]{1,18}$/.test(orderNumber) || !/^[0-9+()\s.-]{7,32}$/.test(phone) || !UUID.test(productId)) {
      return json(req, { error: "Could not verify this order." }, 400);
    }
    if (!(photo instanceof File) || photo.size < 3 || photo.size > MAX_FILE_BYTES || photo.type !== "image/jpeg") {
      return json(req, { error: "Only JPEG photos up to 2 MB are accepted." }, 400);
    }

    const bytes = new Uint8Array(await photo.arrayBuffer());
    if (!isJpeg(bytes)) return json(req, { error: "The uploaded file is not a valid JPEG image." }, 415);

    // This RPC validates order number + phone, completed status and product membership.
    // It also applies the existing per-IP guest-request rate limit.
    const orderId = await verifyOrderProduct(orderNumber, phone, productId, req.headers.get('cf-connecting-ip'));
    if (!orderId) return json(req, { error: "This order cannot upload a photo for that product." }, 403);

    // Use the random internal order UUID, not the sequential public order number.
    const path = orderId + "/" + productId + "/" + crypto.randomUUID() + ".jpg";
    const storageHeaders = apiHeaders(STORAGE_SECRET, "image/jpeg");
    storageHeaders.set("x-upsert", "false");
    storageHeaders.set("cache-control", "31536000");
    const storageResponse = await fetch(
      PROJECT_URL + "/storage/v1/object/review-photos/" + path,
      {
        method: "POST",
        headers: storageHeaders,
        body: bytes,
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!storageResponse.ok) {
      // Do not return internal Storage details or server credentials to the browser.
      return json(req, { error: "Photo upload failed. Please try again." }, 502);
    }

    return json(req, { name: path });
  } catch {
    return json(req, { error: "Photo upload failed. Check your connection and try again." }, 400);
  }
});
