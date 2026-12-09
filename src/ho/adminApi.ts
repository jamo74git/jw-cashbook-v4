// ─────────────────────────────────────────────────────────────────────────────
// HO ADMIN WRITE CLIENT. The old Next.js app used privileged `/api/admin/*` routes
// (service-role, HO-gated). In the Vite app those are consolidated into the
// `admin-write` Supabase Edge Function (steering Req 4). This wraps the invoke so
// screens never see the service-role key. Reads stay as direct RLS-gated client
// queries; only mutations that must bypass RLS go through here.
//
// NOTE: `admin-write` must be deployed with these action handlers for writes to work
// at runtime. Congregation create/update also route through here (the HO-gated Edge
// Function calls the ho_create_congregation/ho_update_congregation RPCs) because
// congregations has SELECT-only RLS, so a direct client write cannot insert/update.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from "@/lib/supabase/client";

export interface AdminResult<T = unknown> { ok: boolean; data?: T; error?: string; }
export interface AdminUserRow {
  user_id: string; email: string; role: string; scope_level: string;
  congregation_id: string | null; hierarchy_id: string | null; status?: string;
}

async function invoke<T = unknown>(action: string, payload: Record<string, unknown>): Promise<AdminResult<T>> {
  const supabase = createClient();
  const { data, error } = await supabase.functions.invoke("admin-write", { body: { action, ...payload } });
  if (error) return { ok: false, error: error.message };
  const d = data as { error?: string } | null;
  if (d && typeof d === "object" && "error" in d && d.error) return { ok: false, error: String(d.error) };
  return { ok: true, data: data as T };
}

export const adminApi = {
  listUsers: () => invoke<{ users: AdminUserRow[] }>("list_users", {}),
  createUser: (p: Record<string, unknown>) => invoke("create_user", p),
  updateUser: (p: Record<string, unknown>) => invoke("update_user", p),
  createOfficer: (p: Record<string, unknown>) => invoke("create_officer", p),
  updateOfficer: (p: Record<string, unknown>) => invoke("update_officer", p),
  createCongregation: (p: Record<string, unknown>) => invoke<{ id: string }>("create_congregation", p),
  updateCongregation: (p: Record<string, unknown>) => invoke("update_congregation", p),
  updateOverseershipSage: (p: Record<string, unknown>) => invoke("update_overseership_sage", p),
  createHierarchy: (p: Record<string, unknown>) => invoke("create_hierarchy", p),
  updateHierarchy: (p: Record<string, unknown>) => invoke("update_hierarchy", p),
  // Super-admin management (separate path; admin-write RPCs re-check is_super_admin).
  listSuperAdmins: () => invoke<{ super_admins: SuperAdminRow[] }>("list_super_admins", {}),
  // No direct-grant method: subsequent operators are added only via the MFA +
  // independent-approval workflow below. The server also gates grant_super_admin to
  // the bootstrap case (no active super admin) as defence in depth.
  revokeSuperAdmin: (p: { user_id: string }) => invoke("revoke_super_admin", p),
  // MFA + independent-approval workflow (FEAT-004). A DIFFERENT super admin must
  // approve; the server enforces approver != operator and (for super callers) aal2.
  listSuperAdminApprovals: () => invoke<{ approvals: SuperAdminApprovalRow[] }>("list_super_admin_approvals", {}),
  beginSuperAdminActivation: (p: { user_id: string; notes?: string }) => invoke<{ approval_id: string }>("begin_super_admin_activation", p),
  approveSuperAdminActivation: (p: { approval_id: string }) => invoke("approve_super_admin_activation", p),
  beginSuperAdminFactorReset: (p: { user_id: string }) => invoke<{ approval_id: string }>("begin_super_admin_factor_reset", p),
  approveSuperAdminFactorReset: (p: { approval_id: string }) => invoke("approve_super_admin_factor_reset", p),
  beginSuperAdminRevocation: (p: { user_id: string }) => invoke<{ approval_id: string }>("begin_super_admin_revocation", p),
  approveSuperAdminRevocation: (p: { approval_id: string }) => invoke("approve_super_admin_revocation", p),
  // Per-District Entra "District Setup" (FEAT-005). Super-Admin-only; the admin-write
  // RPCs re-check is_super_admin, so an HO is denied (42501 -> 403) even by direct call.
  listSsoConnections: () => invoke<{ connections: SsoConnectionRow[] }>("list_sso_connections", {}),
  upsertSsoConnection: (p: {
    id?: string; entra_tenant_id?: string; idp_connection_ref?: string; status?: string; label?: string; notes?: string;
  }) => invoke<{ id: string }>("upsert_sso_connection", p),
  listDistrictSso: () => invoke<{ districts: DistrictSsoRow[] }>("list_district_sso", {}),
  setDistrictSso: (p: {
    district_id: string; connection_id?: string | null; rollout_status?: string; cutover_date?: string | null; enforced?: boolean;
  }) => invoke("set_district_sso", p),
};

export interface SuperAdminRow {
  user_id: string;
  status: string;
  approved_by: string | null;
  created_at: string;
  notes: string | null;
}

export interface SuperAdminApprovalRow {
  id: string;
  operator_id: string;
  approver_id: string | null;
  kind: "activation" | "factor_reset" | "revocation";
  status: "pending" | "approved" | "rejected";
  created_at: string;
  decided_at: string | null;
}

export interface SsoConnectionRow {
  id: string;
  entra_tenant_id: string | null;
  idp_connection_ref: string | null;
  status: string;
  label: string | null;
  notes: string | null;
  created_at: string;
}

export interface DistrictSsoRow {
  district_id: string;
  district_name: string;
  district_code: string;
  connection_id: string | null;
  entra_tenant_id: string | null;
  idp_connection_ref: string | null;
  connection_status: string | null;
  rollout_status: string | null;
  cutover_date: string | null;
  enforced: boolean | null;
}
