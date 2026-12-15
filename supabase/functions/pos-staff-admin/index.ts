import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
  if (!token) return reply({ error: "Admin sign-in required" }, 401);

  const authClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await authClient.auth.getUser(token);
  if (authError || !authData.user) return reply({ error: "Invalid session" }, 401);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: profile, error: profileError } = await admin.from("profiles")
    .select("role").eq("id", authData.user.id).maybeSingle();
  if (profileError || profile?.role !== "admin") return reply({ error: "Admin access required" }, 403);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return reply({ error: "Invalid JSON body" }, 400); }
  const action = String(body.action || "");
  const staffId = String(body.staff_id || "").trim();
  if (!/^[0-9]{4,12}$/.test(staffId)) return reply({ error: "Staff ID must contain 4 to 12 digits" }, 400);

  const { data: staffRow, error: staffLookupError } = await admin.from("pos_staff")
    .select("user_id,staff_role,active,staff_code").eq("staff_code", staffId).maybeSingle();
  if (staffLookupError) return reply({ error: "Could not check staff ID" }, 500);

  if (action === "create") {
    if (staffRow) return reply({ error: "That Staff ID is already in use" }, 409);
    const name = String(body.display_name || "").trim().slice(0, 120);
    const role = String(body.staff_role || "");
    const password = String(body.temporary_password || "");
    if (!name) return reply({ error: "Staff name is required" }, 400);
    if (role !== "cashier") return reply({ error: "Only Cashier accounts can be created for the Billing POS" }, 400);
    if (password.length < 8 || password.length > 72) return reply({ error: "Temporary password must be 8 to 72 characters" }, 400);

    const email = `staff-${staffId}@pos.fzcart.test`;
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email, password, email_confirm: true,
      user_metadata: { full_name: name, pos_staff_id: staffId, must_change_password: true },
    });
    if (createError || !created.user) return reply({ error: createError?.message || "Could not create staff login" }, 400);

    const { error: insertError } = await admin.from("pos_staff").insert({
      user_id: created.user.id, staff_code: staffId, staff_role: role, display_name: name,
      active: true, created_by: authData.user.id,
    });
    if (insertError) {
      await admin.auth.admin.deleteUser(created.user.id);
      return reply({ error: insertError.code === "23505" ? "That Staff ID is already in use" : "Could not save staff assignment" }, 409);
    }
    await admin.from("pos_staff_admin_audit").insert({
      actor_id: authData.user.id, staff_user_id: created.user.id, staff_code: staffId,
      staff_role: role, action: "created",
    });
    return reply({ ok: true, staff_id: staffId, display_name: name, staff_role: role });
  }

  if (!staffRow) return reply({ error: "Staff ID not found" }, 404);
  if (action === "set_active") {
    const active = body.active === true;
    const { error } = await admin.from("pos_staff").update({ active, updated_at: new Date().toISOString() })
      .eq("user_id", staffRow.user_id);
    if (error) return reply({ error: "Could not update staff status" }, 500);
    await admin.from("pos_staff_admin_audit").insert({
      actor_id: authData.user.id, staff_user_id: staffRow.user_id, staff_code: staffId,
      staff_role: staffRow.staff_role, action: active ? "activated" : "deactivated",
    });
    return reply({ ok: true, active });
  }

  if (action === "reset_password") {
    const password = String(body.temporary_password || "");
    if (password.length < 8 || password.length > 72) return reply({ error: "Temporary password must be 8 to 72 characters" }, 400);
    const { data: existingUser, error: getUserError } = await admin.auth.admin.getUserById(staffRow.user_id);
    if (getUserError || !existingUser.user) return reply({ error: "Could not load staff account" }, 500);
    const { error } = await admin.auth.admin.updateUserById(staffRow.user_id, {
      password,
      user_metadata: { ...(existingUser.user.user_metadata || {}), must_change_password: true },
    });
    if (error) return reply({ error: "Could not reset staff password" }, 400);
    await admin.from("pos_staff_admin_audit").insert({
      actor_id: authData.user.id, staff_user_id: staffRow.user_id, staff_code: staffId,
      staff_role: staffRow.staff_role, action: "password_reset",
    });
    return reply({ ok: true });
  }

  return reply({ error: "Unsupported action" }, 400);
});
