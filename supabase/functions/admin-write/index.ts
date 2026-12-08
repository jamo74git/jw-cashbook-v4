// ─────────────────────────────────────────────────────────────────────────────
// Supabase Edge Function: admin-write (Deno)
// Privileged writer for Head Office AND the Morriscom Super Admin tier (a separate
// grant ABOVE HO that inherits HO capabilities). Replaces the Next.js /api/admin/*
// routes and preserves the EXACT authorization gate (Req 9, steering "Privileged
// Route Checklist"):
//   service-role key present (else 500)
//   -> Authorization: Bearer <token> (else 401)
//   -> resolve user via auth.getUser (else 401)
//   -> active user_hierarchy_access role 'HO' OR is_super_admin(uid) (else 403)
//   -> validate required body fields (else 400)
//   -> perform write with the service-role client (bypasses RLS)
// Super-admin MANAGEMENT actions (list/grant/revoke_super_admin) are a SEPARATE path
// whose RPCs re-check is_super_admin(p_actor) and are never reachable by an HO.
// The service-role key lives ONLY in the Edge Function runtime, never the client.
//
// Action router — ports the seven handlers from the original /api/admin/* routes
// (f6145ff1): list_users, create_user, update_user, create_officer, update_officer,
// create_hierarchy, update_hierarchy. list_users is a read; the rest are writes.
// create_congregation/update_congregation call the SECURITY DEFINER RPCs
// ho_create_congregation/ho_update_congregation (District-authority re-checked in-RPC).
// ─────────────────────────────────────────────────────────────────────────────

// deno-lint-ignore-file no-explicit-any
import { createClient, SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { authorizePrivilegedWrite, decodeJwtAal } from "../_shared/superadmin-auth.ts";

declare const Deno: { env: { get(k: string): string | undefined }; serve: (h: (r: Request) => Response | Promise<Response>) => void };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}

// ── Action handlers (ported faithfully from the old /api/admin/* routes) ──────

async function listUsers(admin: SupabaseClient): Promise<Response> {
  const { data: listData, error: listErr } = await admin.auth.admin.listUsers({ perPage: 500 });
  if (listErr) return json({ error: listErr.message }, 500);
  const users = listData.users;
  const { data: accessRows } = await admin
    .from("user_hierarchy_access")
    .select("user_id, role, scope_level, congregation_id, hierarchy_id, status")
    .eq("status", "active");
  const userList = (accessRows ?? []).map((a: any) => {
    const authUser = users.find((u: any) => u.id === a.user_id);
    return {
      user_id: a.user_id,
      email: authUser?.email ?? "unknown",
      role: a.role,
      scope_level: a.scope_level,
      congregation_id: a.congregation_id,
      hierarchy_id: a.hierarchy_id,
    };
  });
  return json({ users: userList });
}

async function createUser(admin: SupabaseClient, callerId: string, body: any): Promise<Response> {
  const { email, password, role, congregation_id, scope_level } = body;
  let hierarchy_id = body.hierarchy_id;
  // Validate required fields. NOTE: the client sends hierarchy_id null + congregation_id
  // for congregation-scoped roles, but user_hierarchy_access.hierarchy_id is NOT NULL, so
  // we require a scope target (either hierarchy_id or congregation_id) and derive the
  // missing hierarchy_id from the congregation below — do NOT require hierarchy_id verbatim.
  if (!email || !password || !role || !scope_level) {
    return json({ error: "Missing required fields: email, password, role, scope_level" }, 400);
  }
  if (!hierarchy_id && !congregation_id) {
    return json({ error: "Missing scope target: hierarchy_id or congregation_id required" }, 400);
  }
  // Derive hierarchy_id for congregation-scoped roles (congregations.hierarchy_id is NOT NULL).
  if (!hierarchy_id && congregation_id) {
    const { data: cong, error: congErr } = await admin
      .from("congregations")
      .select("hierarchy_id")
      .eq("id", congregation_id)
      .maybeSingle();
    if (congErr || !cong?.hierarchy_id) {
      return json({ error: "Could not resolve hierarchy_id for the selected congregation" }, 400);
    }
    hierarchy_id = cong.hierarchy_id;
  }
  // Step 1: create the auth user.
  const { data: newUser, error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (createError || !newUser?.user) {
    return json({ error: `Auth creation failed: ${createError?.message ?? "unknown"}` }, 400);
  }
  // Step 2: create the user_hierarchy_access row (rollback the auth user on failure).
  const { error: accessError } = await admin
    .from("user_hierarchy_access")
    .insert({
      user_id: newUser.user.id,
      role,
      hierarchy_id,
      congregation_id: congregation_id || null,
      scope_level,
      status: "active",
      start_date: new Date().toISOString(),
    });
  if (accessError) {
    await admin.auth.admin.deleteUser(newUser.user.id);
    return json({ error: `Access assignment failed: ${accessError.message}` }, 400);
  }
  // Step 3: for an HO, also create the ho_district_assignments row.
  if (role === "HO" && hierarchy_id) {
    await admin
      .from("ho_district_assignments")
      .insert({ user_id: newUser.user.id, district_id: hierarchy_id, assigned_by: callerId });
  }
  return json({ success: true, user: { id: newUser.user.id, email: newUser.user.email, role, scope_level } });
}

async function updateUser(admin: SupabaseClient, body: any): Promise<Response> {
  const { user_id, ...updates } = body;
  if (!user_id) return json({ error: "user_id required" }, 400);
  const allowedFields: Record<string, unknown> = {};
  if ("role" in updates) allowedFields.role = updates.role;
  if ("congregation_id" in updates) allowedFields.congregation_id = updates.congregation_id;
  if ("scope_level" in updates) allowedFields.scope_level = updates.scope_level;
  if ("status" in updates) allowedFields.status = updates.status;
  if ("hierarchy_id" in updates) allowedFields.hierarchy_id = updates.hierarchy_id;
  if (Object.keys(allowedFields).length === 0) {
    return json({ error: "No valid fields to update" }, 400);
  }
  const { error: updateErr } = await admin
    .from("user_hierarchy_access")
    .update(allowedFields)
    .eq("user_id", user_id)
    .eq("status", "active");
  // Pre-existing behavior: if setting inactive, also match any-status rows for the user.
  if (updates.status === "inactive") {
    await admin
      .from("user_hierarchy_access")
      .update({ status: "inactive" })
      .eq("user_id", user_id);
  }
  if (updateErr) return json({ error: updateErr.message }, 400);
  return json({ success: true });
}

async function createOfficer(admin: SupabaseClient, body: any): Promise<Response> {
  const { officer_code, first_name, last_name, rank, congregation_id, service_status, initials, mobile_number } = body;
  if (!officer_code || !first_name || !rank || !congregation_id) {
    return json({ error: "Missing required fields" }, 400);
  }
  const { data: newOfficer, error: insertErr } = await admin
    .from("officers")
    .insert({
      officer_code,
      first_name,
      last_name: last_name || null,
      initials: initials || null,
      rank,
      congregation_id,
      is_active: true,
      service_status: service_status || "serving",
      mobile_number: mobile_number || null,
      start_date: new Date().toISOString().split("T")[0],
    })
    .select("id, officer_code")
    .single();
  if (insertErr) return json({ error: insertErr.message }, 400);
  return json({ success: true, officer: newOfficer });
}

async function updateOfficer(admin: SupabaseClient, body: any): Promise<Response> {
  const { id, ...updates } = body;
  if (!id) return json({ error: "Officer ID required" }, 400);
  const allowedFields: Record<string, unknown> = {};
  if ("is_active" in updates) allowedFields.is_active = updates.is_active;
  if ("congregation_id" in updates) allowedFields.congregation_id = updates.congregation_id;
  if ("rank" in updates) allowedFields.rank = updates.rank;
  if ("service_status" in updates) allowedFields.service_status = updates.service_status;
  if ("first_name" in updates) allowedFields.first_name = updates.first_name;
  if ("last_name" in updates) allowedFields.last_name = updates.last_name;
  if ("initials" in updates) allowedFields.initials = updates.initials;
  if ("mobile_number" in updates) allowedFields.mobile_number = updates.mobile_number;
  if ("start_date" in updates) allowedFields.start_date = updates.start_date;
  if ("end_date" in updates) allowedFields.end_date = updates.end_date;
  if (Object.keys(allowedFields).length === 0) {
    return json({ error: "No valid fields to update" }, 400);
  }
  const { error: updateErr } = await admin.from("officers").update(allowedFields).eq("id", id);
  if (updateErr) return json({ error: updateErr.message }, 400);
  return json({ success: true });
}

async function createCongregation(admin: SupabaseClient, callerId: string, body: any): Promise<Response> {
  const { name, code, overseership_id } = body;
  if (!name || !code || !overseership_id) {
    return json({ error: "Missing required fields: name, code, overseership_id" }, 400);
  }
  const { data, error } = await admin.rpc("ho_create_congregation", {
    p_actor: callerId,
    p_name: name,
    p_code: code,
    p_overseership_level_id: overseership_id,
    p_address: body.physical_address ?? null,
    p_gps: body.gps_location ?? null,
    p_contact: body.contact_number ?? null,
    p_property_status: body.property_status ?? "unknown",
  });
  if (error) {
    return json({ error: error.message }, (error as any).code === "42501" ? 403 : 400);
  }
  return json({ success: true, id: data });
}

async function updateCongregation(admin: SupabaseClient, callerId: string, body: any): Promise<Response> {
  const { id } = body;
  if (!id) return json({ error: "Congregation id required" }, 400);
  const { error } = await admin.rpc("ho_update_congregation", {
    p_actor: callerId,
    p_id: id,
    p_property_status: body.property_status ?? null,
    p_water_meter_number: body.water_meter_number ?? null,
    p_electricity_meter_number: body.electricity_meter_number ?? null,
    p_admin_elder_id: body.admin_elder_id ?? null,
    p_physical_address: body.physical_address ?? null,
    p_contact_number: body.contact_number ?? null,
    p_gps_location: body.gps_location ?? null,
  });
  if (error) {
    return json({ error: error.message }, (error as any).code === "42501" ? 403 : 400);
  }
  return json({ success: true });
}

async function updateOverseershipSage(admin: SupabaseClient, callerId: string, body: any): Promise<Response> {
  const { overseership_level_id } = body;
  if (!overseership_level_id) return json({ error: "overseership_level_id required" }, 400);
  const { error } = await admin.rpc("set_overseership_sage", {
    p_actor: callerId,
    p_overseership_level_id: overseership_level_id,
    p_members_tithing: body.members_tithing ?? null,
    p_officers_tithing: body.officers_tithing ?? null,
    p_burial: body.burial ?? null,
    p_expenses: body.expenses ?? null,
    p_officers_fund_tithing: body.officers_fund_tithing ?? null,
    p_officers_fund_expenses: body.officers_fund_expenses ?? null,
    p_officers_fund_supplements: body.officers_fund_supplements ?? null,
    p_reserved_1: body.reserved_1 ?? null,
    p_reserved_2: body.reserved_2 ?? null,
    p_reserved_3: body.reserved_3 ?? null,
  });
  if (error) {
    return json({ error: error.message }, (error as any).code === "42501" ? 403 : 400);
  }
  return json({ success: true });
}

// ── Super-admin management (SEPARATE path; each RPC re-checks is_super_admin) ──
// An HO passes the gate above as HO, but these RPCs raise 42501 (-> 403) unless the
// caller is itself an active super admin, so an HO can never see or manage super admins.

async function listSuperAdmins(admin: SupabaseClient, callerId: string): Promise<Response> {
  const { data, error } = await admin.rpc("super_admin_list", { p_actor: callerId });
  if (error) return json({ error: error.message }, (error as any).code === "42501" ? 403 : 400);
  return json({ super_admins: data ?? [] });
}

async function grantSuperAdmin(admin: SupabaseClient, callerId: string, body: any): Promise<Response> {
  const { user_id } = body;
  if (!user_id) return json({ error: "user_id required" }, 400);
  const { error } = await admin.rpc("super_admin_grant", {
    p_actor: callerId,
    p_user_id: user_id,
    p_notes: body.notes ?? null,
  });
  if (error) return json({ error: error.message }, (error as any).code === "42501" ? 403 : 400);
  return json({ success: true });
}

async function revokeSuperAdmin(admin: SupabaseClient, callerId: string, body: any): Promise<Response> {
  const { user_id } = body;
  if (!user_id) return json({ error: "user_id required" }, 400);
  const { error } = await admin.rpc("super_admin_revoke", { p_actor: callerId, p_user_id: user_id });
  if (error) return json({ error: error.message }, (error as any).code === "42501" ? 403 : 400);
  return json({ success: true });
}

// ── Super-admin MFA + independent-approval workflow (FEAT-004) ────────────────
// Each RPC re-checks is_super_admin(p_actor) in-DB and forbids self-approval, so an
// HO (even one that passed the gate as HO) can never reach them. The caller already
// cleared the aal2 requirement at the top-level gate (isSuper -> aal2).

async function listSuperAdminApprovals(admin: SupabaseClient, callerId: string): Promise<Response> {
  const { data, error } = await admin.rpc("super_admin_approvals_list", { p_actor: callerId });
  if (error) return json({ error: error.message }, (error as any).code === "42501" ? 403 : 400);
  return json({ approvals: data ?? [] });
}

async function beginSuperAdminActivation(admin: SupabaseClient, callerId: string, body: any): Promise<Response> {
  const { user_id } = body;
  if (!user_id) return json({ error: "user_id required" }, 400);
  const { data, error } = await admin.rpc("super_admin_begin_activation", {
    p_actor: callerId, p_user_id: user_id, p_notes: body.notes ?? null,
  });
  if (error) return json({ error: error.message }, (error as any).code === "42501" ? 403 : 400);
  return json({ success: true, approval_id: data });
}

async function approveSuperAdminActivation(admin: SupabaseClient, callerId: string, body: any): Promise<Response> {
  const { approval_id } = body;
  if (!approval_id) return json({ error: "approval_id required" }, 400);
  const { error } = await admin.rpc("super_admin_approve_activation", { p_actor: callerId, p_approval_id: approval_id });
  if (error) return json({ error: error.message }, (error as any).code === "42501" ? 403 : 400);
  return json({ success: true });
}

async function beginSuperAdminFactorReset(admin: SupabaseClient, callerId: string, body: any): Promise<Response> {
  const { user_id } = body;
  if (!user_id) return json({ error: "user_id required" }, 400);
  const { data, error } = await admin.rpc("super_admin_begin_factor_reset", { p_actor: callerId, p_user_id: user_id });
  if (error) return json({ error: error.message }, (error as any).code === "42501" ? 403 : 400);
  return json({ success: true, approval_id: data });
}

async function approveSuperAdminFactorReset(admin: SupabaseClient, callerId: string, body: any): Promise<Response> {
  const { approval_id } = body;
  if (!approval_id) return json({ error: "approval_id required" }, 400);
  const { error } = await admin.rpc("super_admin_approve_factor_reset", { p_actor: callerId, p_approval_id: approval_id });
  if (error) return json({ error: error.message }, (error as any).code === "42501" ? 403 : 400);
  return json({ success: true });
}

async function beginSuperAdminRevocation(admin: SupabaseClient, callerId: string, body: any): Promise<Response> {
  const { user_id } = body;
  if (!user_id) return json({ error: "user_id required" }, 400);
  const { data, error } = await admin.rpc("super_admin_begin_revocation", { p_actor: callerId, p_user_id: user_id });
  if (error) return json({ error: error.message }, (error as any).code === "42501" ? 403 : 400);
  return json({ success: true, approval_id: data });
}

async function approveSuperAdminRevocation(admin: SupabaseClient, callerId: string, body: any): Promise<Response> {
  const { approval_id } = body;
  if (!approval_id) return json({ error: "approval_id required" }, 400);
  const { error } = await admin.rpc("super_admin_approve_revocation", { p_actor: callerId, p_approval_id: approval_id });
  if (error) return json({ error: error.message }, (error as any).code === "42501" ? 403 : 400);
  return json({ success: true });
}

// ── Per-District Entra "District Setup" (FEAT-005) ────────────────────────────
// SEPARATE super-admin-only path. Each RPC re-checks is_super_admin(p_actor) in-DB and
// raises 42501 (-> 403) for an HO, so District SSO config is never reachable by an HO
// even though an HO clears the top-level gate as HO.

async function listSsoConnections(admin: SupabaseClient, callerId: string): Promise<Response> {
  const { data, error } = await admin.rpc("sso_connection_list", { p_actor: callerId });
  if (error) return json({ error: error.message }, (error as any).code === "42501" ? 403 : 400);
  return json({ connections: data ?? [] });
}

async function upsertSsoConnection(admin: SupabaseClient, callerId: string, body: any): Promise<Response> {
  const { data, error } = await admin.rpc("sso_connection_upsert", {
    p_actor: callerId,
    p_id: body.id ?? null,
    p_entra_tenant_id: body.entra_tenant_id ?? null,
    p_idp_connection_ref: body.idp_connection_ref ?? null,
    p_status: body.status ?? null,
    p_label: body.label ?? null,
    p_notes: body.notes ?? null,
  });
  if (error) return json({ error: error.message }, (error as any).code === "42501" ? 403 : 400);
  return json({ success: true, id: data });
}

async function listDistrictSso(admin: SupabaseClient, callerId: string): Promise<Response> {
  const { data, error } = await admin.rpc("district_sso_list", { p_actor: callerId });
  if (error) return json({ error: error.message }, (error as any).code === "42501" ? 403 : 400);
  return json({ districts: data ?? [] });
}

async function setDistrictSso(admin: SupabaseClient, callerId: string, body: any): Promise<Response> {
  const { district_id } = body;
  if (!district_id) return json({ error: "district_id required" }, 400);
  const { error } = await admin.rpc("district_sso_set", {
    p_actor: callerId,
    p_district_id: district_id,
    p_connection_id: body.connection_id ?? null,
    p_rollout_status: body.rollout_status ?? null,
    p_cutover_date: body.cutover_date ?? null,
    p_enforced: body.enforced ?? false,
  });
  if (error) return json({ error: error.message }, (error as any).code === "42501" ? 403 : 400);
  return json({ success: true });
}

async function createHierarchy(admin: SupabaseClient, body: any): Promise<Response> {
  const { name, code, level_type, parent_id } = body;
  if (!name || !code || !level_type) return json({ error: "name, code, level_type required" }, 400);
  const { error: insertErr } = await admin
    .from("hierarchy_levels")
    .insert({ name, code, level_type, parent_id: parent_id ?? null });
  if (insertErr) return json({ error: insertErr.message }, 400);
  return json({ success: true });
}

async function updateHierarchy(admin: SupabaseClient, body: any): Promise<Response> {
  const { id, name, code } = body;
  if (!id) return json({ error: "id required" }, 400);
  const values: Record<string, unknown> = {};
  if (name) values.name = name;
  if (code) values.code = code;
  if (Object.keys(values).length === 0) return json({ error: "Nothing to update" }, 400);
  const { error: updateErr } = await admin.from("hierarchy_levels").update(values).eq("id", id);
  if (updateErr) return json({ error: updateErr.message }, 400);
  return json({ success: true });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  // 1) Service-role key must be configured.
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  if (!serviceRoleKey || !supabaseUrl) {
    return json({ error: "Server config error" }, 500);
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // 2) Bearer token required.
  const authHeader = req.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return json({ error: "Unauthorized" }, 401);
  }

  // 3) Resolve the caller.
  const token = authHeader.replace("Bearer ", "");
  const { data: userData, error: authErr } = await supabaseAdmin.auth.getUser(token);
  if (authErr || !userData?.user) {
    return json({ error: "Unauthorized" }, 401);
  }

  // 4) Caller must have an active HO access record OR be a Morriscom Super Admin.
  //    The Super Admin tier (separate grant, NOT a hierarchy role) sits ABOVE HO and
  //    inherits all HO capabilities. Super-admin MANAGEMENT actions live on a separate
  //    path below and are re-checked in-RPC (is_super_admin), so an HO that passes this
  //    gate as HO still cannot manage super admins.
  //
  //    FEAT-004 — MFA (AAL2): a Super Admin (resolved for EVERY caller below, not only
  //    non-HO) must present an aal2, MFA-verified session, INCLUDING when exercising
  //    inherited HO authority. A plain HO (not a Super Admin) is unchanged. The `aal`
  //    claim is read from the token already verified by auth.getUser above.
  // FEAT-006 — grant-date enforcement: the access row must be active AND within its
  // effective window (start_date <= now AND (end_date is null OR end_date >= now)). An
  // open-ended grant (null end_date) stays valid. This mirrors the in-RPC predicate used
  // by every privileged SECURITY DEFINER function, so authority is consistent everywhere.
  const nowIso = new Date().toISOString();
  const { data: access } = await supabaseAdmin
    .from("user_hierarchy_access")
    .select("role")
    .eq("user_id", userData.user.id)
    .eq("status", "active")
    .lte("start_date", nowIso)
    .or(`end_date.is.null,end_date.gte.${nowIso}`)
    .limit(1)
    .maybeSingle();
  const isHO = !!access && (access as any).role === "HO";
  const { data: superFlag } = await supabaseAdmin.rpc("is_super_admin", { uid: userData.user.id });
  const isSuper = superFlag === true;
  const authz = authorizePrivilegedWrite({ isHO, isSuper, aal: decodeJwtAal(token) });
  if (!authz.allowed) {
    return json({ error: authz.code === "MFA_REQUIRED" ? "MFA (AAL2) required" : "Forbidden" }, authz.status);
  }

  // 5) Parse the body and dispatch the requested action.
  let payload: any;
  try {
    payload = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }
  const action = payload?.action;
  try {
    switch (action) {
      case "list_users":
        return await listUsers(supabaseAdmin);
      case "create_user":
        return await createUser(supabaseAdmin, userData.user.id, payload);
      case "update_user":
        return await updateUser(supabaseAdmin, payload);
      case "create_officer":
        return await createOfficer(supabaseAdmin, payload);
      case "update_officer":
        return await updateOfficer(supabaseAdmin, payload);
      case "create_congregation":
        return await createCongregation(supabaseAdmin, userData.user.id, payload);
      case "update_congregation":
        return await updateCongregation(supabaseAdmin, userData.user.id, payload);
      case "update_overseership_sage":
        return await updateOverseershipSage(supabaseAdmin, userData.user.id, payload);
      case "list_super_admins":
        return await listSuperAdmins(supabaseAdmin, userData.user.id);
      case "grant_super_admin":
        return await grantSuperAdmin(supabaseAdmin, userData.user.id, payload);
      case "revoke_super_admin":
        return await revokeSuperAdmin(supabaseAdmin, userData.user.id, payload);
      case "list_super_admin_approvals":
        return await listSuperAdminApprovals(supabaseAdmin, userData.user.id);
      case "begin_super_admin_activation":
        return await beginSuperAdminActivation(supabaseAdmin, userData.user.id, payload);
      case "approve_super_admin_activation":
        return await approveSuperAdminActivation(supabaseAdmin, userData.user.id, payload);
      case "begin_super_admin_factor_reset":
        return await beginSuperAdminFactorReset(supabaseAdmin, userData.user.id, payload);
      case "approve_super_admin_factor_reset":
        return await approveSuperAdminFactorReset(supabaseAdmin, userData.user.id, payload);
      case "begin_super_admin_revocation":
        return await beginSuperAdminRevocation(supabaseAdmin, userData.user.id, payload);
      case "approve_super_admin_revocation":
        return await approveSuperAdminRevocation(supabaseAdmin, userData.user.id, payload);
      case "list_sso_connections":
        return await listSsoConnections(supabaseAdmin, userData.user.id);
      case "upsert_sso_connection":
        return await upsertSsoConnection(supabaseAdmin, userData.user.id, payload);
      case "list_district_sso":
        return await listDistrictSso(supabaseAdmin, userData.user.id);
      case "set_district_sso":
        return await setDistrictSso(supabaseAdmin, userData.user.id, payload);
      case "create_hierarchy":
        return await createHierarchy(supabaseAdmin, payload);
      case "update_hierarchy":
        return await updateHierarchy(supabaseAdmin, payload);
      default:
        return json({ error: `Unknown action: ${action}` }, 400);
    }
  } catch (err) {
    return json({ error: `Server error: ${err instanceof Error ? err.message : "Unknown"}` }, 500);
  }
});
