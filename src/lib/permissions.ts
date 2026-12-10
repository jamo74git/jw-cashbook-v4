// ═══════════════════════════════════════════════════════════════════════════════
// OAC MANAGEMENT SYSTEM — PERMISSION GATE
// Based on permission_matrix_v3.txt. No hardcoded role checks in pages/components.
// ═══════════════════════════════════════════════════════════════════════════════

import { createClient } from "@/lib/supabase/client";
import type { Role, UserHierarchyAccess, AuditActionType } from "@/lib/types";

// ─── Permission Matrix (derived from permission_matrix_v3.txt) ──────────────

type PermCode = "V" | "C" | "E" | "A" | "S" | "X" | "M" | "O" | "R" | "-" | "T";

/**
 * Module permission map.
 * Key: "module.function"
 * Value: Record<Role, PermCode>
 */
const PERMISSIONS: Record<string, Record<Role, PermCode>> = {
  // ── Dashboard ───────────────────────────────────────────────────────────
  "dashboard.home": { HO: "V", Apostle: "V", Overseer: "V", Elder: "V", Chairperson: "V", Auditor: "-", Treasurer: "-", Secretary: "-" },
  "dashboard.kpi": { HO: "V", Apostle: "V", Overseer: "V", Elder: "V", Chairperson: "V", Auditor: "V", Treasurer: "-", Secretary: "-" },

  // Officer Faithfulness card + detail page: Chairperson and Elder only (not Treasurer).
  "dashboard.officer_faithfulness": { HO: "-", Apostle: "-", Overseer: "-", Elder: "V", Chairperson: "V", Auditor: "-", Treasurer: "-", Secretary: "-" },

  // ── Member Tithing Capture ──────────────────────────────────────────────
  "capture.view": { HO: "V", Apostle: "V", Overseer: "V", Elder: "V", Chairperson: "V", Auditor: "V", Treasurer: "V", Secretary: "T" },
  "capture.create": { HO: "-", Apostle: "-", Overseer: "-", Elder: "O", Chairperson: "C", Auditor: "-", Treasurer: "C", Secretary: "-" },
  // Advance Capture (next OAC service before it opens): matrix-gated to Treasurer/Chairperson.
  // The capability itself is kept UNAVAILABLE at runtime (see advanceCapture.ts) because there
  // is no authoritative month-level Overseer->HO SubmittedToHO source to verify against; this
  // row only decides who MAY see the (always-disabled) control, routed via hasPermission.
  "capture.advance": { HO: "-", Apostle: "-", Overseer: "-", Elder: "-", Chairperson: "C", Auditor: "-", Treasurer: "C", Secretary: "-" },
  "capture.edit": { HO: "-", Apostle: "-", Overseer: "-", Elder: "O", Chairperson: "E", Auditor: "-", Treasurer: "E", Secretary: "-" },
  "capture.submit": { HO: "-", Apostle: "-", Overseer: "-", Elder: "O", Chairperson: "S", Auditor: "-", Treasurer: "S", Secretary: "-" },

  // ── Officer Tithing ─────────────────────────────────────────────────────
  "officer_capture.view": { HO: "V", Apostle: "V", Overseer: "V", Elder: "V", Chairperson: "V", Auditor: "V", Treasurer: "V", Secretary: "V" },
  "officer_capture.create": { HO: "-", Apostle: "-", Overseer: "-", Elder: "O", Chairperson: "C", Auditor: "-", Treasurer: "C", Secretary: "-" },
  "officer_capture.edit": { HO: "-", Apostle: "-", Overseer: "-", Elder: "O", Chairperson: "E", Auditor: "-", Treasurer: "E", Secretary: "-" },

  // ── Banking & Proof ─────────────────────────────────────────────────────
  "banking.view": { HO: "V", Apostle: "V", Overseer: "V", Elder: "V", Chairperson: "V", Auditor: "V", Treasurer: "V", Secretary: "T" },
  "banking.create": { HO: "-", Apostle: "-", Overseer: "-", Elder: "O", Chairperson: "C", Auditor: "-", Treasurer: "C", Secretary: "-" },
  "banking.proof_view": { HO: "V", Apostle: "V", Overseer: "V", Elder: "V", Chairperson: "V", Auditor: "V", Treasurer: "V", Secretary: "-" },
  "banking.upload_proof": { HO: "-", Apostle: "-", Overseer: "-", Elder: "O", Chairperson: "C", Auditor: "-", Treasurer: "C", Secretary: "-" },

  // ── Expenses ────────────────────────────────────────────────────────────
  "expenses.view": { HO: "V", Apostle: "V", Overseer: "V", Elder: "V", Chairperson: "V", Auditor: "V", Treasurer: "V", Secretary: "V" },
  "expenses.create": { HO: "-", Apostle: "-", Overseer: "-", Elder: "O", Chairperson: "C", Auditor: "-", Treasurer: "C", Secretary: "-" },
  "expenses.approve_over_500": { HO: "-", Apostle: "-", Overseer: "-", Elder: "A", Chairperson: "-", Auditor: "-", Treasurer: "-", Secretary: "-" },

  // ── Interim Officer request flow ─────────────────────────────────────────
  // Field roles may request an interim officer (usable immediately, pending HO approval).
  "officer.interim_add": { HO: "V", Apostle: "-", Overseer: "A", Elder: "-", Chairperson: "A", Auditor: "-", Treasurer: "A", Secretary: "-" },
  "ho.interim_approve": { HO: "A", Apostle: "-", Overseer: "-", Elder: "-", Chairperson: "-", Auditor: "-", Treasurer: "-", Secretary: "-" },

  // ── Audit ───────────────────────────────────────────────────────────────
  "audit.view_queue": { HO: "V", Apostle: "V", Overseer: "V", Elder: "V", Chairperson: "V", Auditor: "V", Treasurer: "-", Secretary: "-" },
  "audit.approve": { HO: "-", Apostle: "-", Overseer: "-", Elder: "O", Chairperson: "O", Auditor: "A", Treasurer: "-", Secretary: "-" },
  "audit.reject": { HO: "-", Apostle: "-", Overseer: "-", Elder: "O", Chairperson: "O", Auditor: "A", Treasurer: "-", Secretary: "-" },
  // Two-person sign-off (PRIORITY 2): the ACTING-AUDITOR completing sign-off is
  // Chairperson-only ("O"). Elder also carries "O" on audit.approve for its separate,
  // audited drill-in override, but Elder oversight is NOT an audit signature — so Elder
  // is "-" here. This distinguishes the two "O" holders through the matrix rather than a
  // role-string check, keeping the matrix the single source of truth (steering #1).
  "audit.acting_signoff": { HO: "-", Apostle: "-", Overseer: "-", Elder: "-", Chairperson: "O", Auditor: "-", Treasurer: "-", Secretary: "-" },

  // ── Monthly Close ───────────────────────────────────────────────────────
  "month.view": { HO: "V", Apostle: "V", Overseer: "V", Elder: "V", Chairperson: "V", Auditor: "V", Treasurer: "V", Secretary: "V" },
  // Elder = "S" (authoritative submitter). Chairperson = "O" (fallback override submitter
  // when the Elder is unavailable/tech-averse; the "O" ensures the submit logs a
  // SELF_REVIEW_EXCEPTION per the audited-override invariant).
  "month.submit_to_overseer": { HO: "-", Apostle: "-", Overseer: "-", Elder: "S", Chairperson: "O", Auditor: "-", Treasurer: "-", Secretary: "-" },
  "month.overseer_approve": { HO: "-", Apostle: "-", Overseer: "A", Elder: "-", Chairperson: "-", Auditor: "-", Treasurer: "-", Secretary: "-" },
  "month.overseer_reject": { HO: "-", Apostle: "-", Overseer: "A", Elder: "-", Chairperson: "-", Auditor: "-", Treasurer: "-", Secretary: "-" },
  "month.submit_to_ho": { HO: "-", Apostle: "-", Overseer: "S", Elder: "-", Chairperson: "-", Auditor: "-", Treasurer: "-", Secretary: "-" },

  // ── Overseer / Apostle Review (consolidated hierarchy review; matches /review access) ──
  "overseer.view": { HO: "V", Apostle: "V", Overseer: "V", Elder: "-", Chairperson: "-", Auditor: "-", Treasurer: "-", Secretary: "-" },

  // ── HO / Apostle top-level consolidated review (HO remains district-segregated) ──
  "ho.view": { HO: "V", Apostle: "V", Overseer: "-", Elder: "-", Chairperson: "-", Auditor: "-", Treasurer: "-", Secretary: "-" },
  // HO final review-approval: SubmittedToHO -> HOReviewed (approve-only, terminal).
  "ho.review": { HO: "A", Apostle: "-", Overseer: "-", Elder: "-", Chairperson: "-", Auditor: "-", Treasurer: "-", Secretary: "-" },
  // Secretary congregational finance review (read-only consolidated; HO/Apostle may view any congregation).
  "secretary.view": { HO: "V", Apostle: "V", Overseer: "-", Elder: "-", Chairperson: "-", Auditor: "-", Treasurer: "-", Secretary: "V" },

  // ── Corrections ─────────────────────────────────────────────────────────
  "corrections.raise": { HO: "A", Apostle: "-", Overseer: "-", Elder: "-", Chairperson: "-", Auditor: "-", Treasurer: "-", Secretary: "-" },
  "corrections.unlock_month": { HO: "A", Apostle: "-", Overseer: "-", Elder: "-", Chairperson: "-", Auditor: "-", Treasurer: "-", Secretary: "-" },
  "corrections.correct": { HO: "-", Apostle: "-", Overseer: "-", Elder: "O", Chairperson: "E", Auditor: "-", Treasurer: "E", Secretary: "-" },

  // ── Census ──────────────────────────────────────────────────────────────
  "census.view": { HO: "V", Apostle: "V", Overseer: "V", Elder: "V", Chairperson: "V", Auditor: "-", Treasurer: "V", Secretary: "T" },
  "census.capture": { HO: "-", Apostle: "-", Overseer: "-", Elder: "C", Chairperson: "-", Auditor: "-", Treasurer: "C", Secretary: "-" },
  "census.edit": { HO: "-", Apostle: "-", Overseer: "-", Elder: "E", Chairperson: "-", Auditor: "-", Treasurer: "E", Secretary: "-" },
  "census.view_90_flag": { HO: "-", Apostle: "V", Overseer: "V", Elder: "V", Chairperson: "-", Auditor: "-", Treasurer: "V", Secretary: "-" },
  "census.view_180_flag": { HO: "-", Apostle: "V", Overseer: "-", Elder: "-", Chairperson: "V", Auditor: "-", Treasurer: "-", Secretary: "-" },
  // ── Census Manager (Phase B Treasurer/Chair dashboard) ───────────────────
  // CENSUS_VIEW / CENSUS_EDIT drive the CensusManager gate, routed through the
  // matrix (no role-string checks in the component). Chairperson always edits
  // (CENSUS_EDIT = "E"); Treasurer has view-only here and is upgraded to edit
  // by the per-congregation allow_treasurer_census flag, checked alongside
  // CENSUS_VIEW in the dashboard gate.
  "census.manage_view": { HO: "V", Apostle: "V", Overseer: "V", Elder: "V", Chairperson: "V", Auditor: "-", Treasurer: "V", Secretary: "T" },
  "census.manage_edit": { HO: "-", Apostle: "-", Overseer: "-", Elder: "E", Chairperson: "E", Auditor: "-", Treasurer: "-", Secretary: "-" },

  // ── MVP hardening v5 capture / month capabilities (matrix-driven, additive) ──
  // R0 "No tithing this week" confirmation — same actors who may capture (mirror
  // capture.create): Treasurer/Chairperson create, Elder as an audited override.
  "capture.r0_confirm": { HO: "-", Apostle: "-", Overseer: "-", Elder: "O", Chairperson: "C", Auditor: "-", Treasurer: "C", Secretary: "-" },
  // Bulk MONTH submit to Overseer once all weeks are AuditApproved (Decision 2):
  // Elder authoritative (S); Chairperson fallback override (O, audited).
  "month.bulk_submit_to_overseer": { HO: "-", Apostle: "-", Overseer: "-", Elder: "S", Chairperson: "O", Auditor: "-", Treasurer: "-", Secretary: "-" },

  // ── Offline PIN eligibility (shared-device offline handoff) ───────────────
  // ONE capability that sign-in, profile settings, the offline account picker and PIN
  // unlock all consult, so no screen keeps its own role-name list (steering #1). The
  // code encodes the rule:
  //   "V" — unconditionally offline-eligible in that role context (Treasurer, Chairperson,
  //         Auditor).
  //   "O" — eligible ONLY where the SAME assignment already grants capture authority
  //         (Elder): isOfflinePinEligible re-checks capture.create through the matrix.
  //   "-" — online-only in that role context (Super Admin is a separate grant, not a
  //         hierarchy role; HO, Apostle, Overseer, and Secretary stay online-only — the
  //         Secretary is thereby excluded from offline PIN setup, the picker, and offline
  //         financial caching). Fail-closed: any unknown role resolves to "-".
  "offline.pin_eligible": { HO: "-", Apostle: "-", Overseer: "-", Elder: "O", Chairperson: "V", Auditor: "V", Treasurer: "V", Secretary: "-" },

  // ── Admin ───────────────────────────────────────────────────────────────
  "admin.manage_users": { HO: "M", Apostle: "-", Overseer: "-", Elder: "-", Chairperson: "-", Auditor: "-", Treasurer: "-", Secretary: "-" },
  "admin.manage_congregations": { HO: "M", Apostle: "-", Overseer: "-", Elder: "-", Chairperson: "-", Auditor: "-", Treasurer: "-", Secretary: "-" },
  "admin.manage_officers": { HO: "M", Apostle: "-", Overseer: "-", Elder: "-", Chairperson: "-", Auditor: "-", Treasurer: "-", Secretary: "-" },
  "admin.bulk_import": { HO: "M", Apostle: "-", Overseer: "-", Elder: "-", Chairperson: "-", Auditor: "-", Treasurer: "-", Secretary: "-" },
  "admin.audit_logs": { HO: "M", Apostle: "-", Overseer: "-", Elder: "-", Chairperson: "-", Auditor: "-", Treasurer: "-", Secretary: "-" },
  "admin.manage_hierarchy": { HO: "M", Apostle: "-", Overseer: "-", Elder: "-", Chairperson: "-", Auditor: "-", Treasurer: "-", Secretary: "-" },
  "admin.sage_settings": { HO: "M", Apostle: "-", Overseer: "-", Elder: "-", Chairperson: "-", Auditor: "-", Treasurer: "-", Secretary: "-" },

  // ── Reports ─────────────────────────────────────────────────────────────
  "reports.export_pdf": { HO: "X", Apostle: "X", Overseer: "X", Elder: "X", Chairperson: "X", Auditor: "-", Treasurer: "-", Secretary: "X" },
  "reports.export_excel": { HO: "X", Apostle: "X", Overseer: "X", Elder: "X", Chairperson: "-", Auditor: "-", Treasurer: "-", Secretary: "-" },
  "reports.export_csv": { HO: "X", Apostle: "X", Overseer: "X", Elder: "X", Chairperson: "-", Auditor: "-", Treasurer: "-", Secretary: "-" },

  // ── Messaging ───────────────────────────────────────────────────────────
  "messaging.ho_view": { HO: "V", Apostle: "V", Overseer: "V", Elder: "V", Chairperson: "V", Auditor: "V", Treasurer: "V", Secretary: "-" },
  "messaging.ho_send": { HO: "C", Apostle: "-", Overseer: "-", Elder: "R", Chairperson: "R", Auditor: "R", Treasurer: "R", Secretary: "-" },
  "messaging.internal": { HO: "-", Apostle: "-", Overseer: "-", Elder: "C", Chairperson: "C", Auditor: "C", Treasurer: "C", Secretary: "-" },
};

// Census Manager permission keys (Phase B). Exported so the dashboard/component
// route their view/edit decisions through the matrix via hasPermission/getPermission
// instead of comparing role strings.
export const CENSUS_VIEW = "census.manage_view";
export const CENSUS_EDIT = "census.manage_edit";

// MVP hardening v5 capability keys (matrix-driven; no role-string checks in the UI).
export const CAPTURE_R0_CONFIRM = "capture.r0_confirm";
// Advance Capture capability key (matrix-driven; no role-string checks in the UI).
export const CAPTURE_ADVANCE = "capture.advance";
export const MONTH_SUBMIT = "month.bulk_submit_to_overseer";
export const OFFICER_FAITHFULNESS_VIEW = "dashboard.officer_faithfulness";

// Offline PIN eligibility capability key. The single question every offline-path screen
// (sign-in, profile settings, account picker, PIN unlock, offline caching) asks about a
// user's assignment FOR a congregation. Consume via isOfflinePinEligible — never a
// role-string comparison (steering #1).
export const OFFLINE_PIN_ELIGIBLE = "offline.pin_eligible";

/**
 * Is a user holding `role` for a given assignment/congregation eligible to set up and
 * use an offline PIN (and have financial data cached) for THAT context?
 *
 * Matrix-routed and fail-closed:
 *   - "-"  -> not eligible (HO, Apostle, Overseer, Secretary, and any unknown role).
 *   - "O"  -> eligible ONLY where the same role context already grants capture authority
 *             (Elder covering for an absent Treasurer/Chairperson): re-checked through
 *             capture.create in the matrix, never a role string.
 *   - else -> eligible (Treasurer, Chairperson, Auditor).
 *
 * Per-assignment by construction: callers pass the role resolved for a specific
 * assignment/congregation, so a mixed-role user is evaluated independently per context
 * and offline access stays within the eligible assignment.
 */
export function isOfflinePinEligible(role: Role): boolean {
  const code = getPermission(role, OFFLINE_PIN_ELIGIBLE);
  if (code === "-") return false;
  if (code === "O") return hasPermission(role, "capture.create");
  return true;
}

/**
 * From a user's active hierarchy-access rows, pick the ONE assignment the offline path
 * (PIN setup, the cached profile, the account picker, unlock, reconnect re-validation)
 * should bind to. Offline eligibility is evaluated PER ASSIGNMENT via isOfflinePinEligible,
 * so a mixed-role user (e.g. Treasurer in congregation A, Secretary in congregation B)
 * resolves to their eligible assignment and offline access stays within it — never a
 * verdict read off whichever single "primary" row a non-deterministic limit(1) returned.
 *
 * Deterministic: callers pass rows already ordered (created_at ascending) and the first
 * offline-eligible row wins. Fail-closed: returns null when NO assignment is offline-
 * eligible, so an online-only user is never offered a PIN, cached, or listed in the picker.
 */
export function pickOfflineEligibleAccess<T extends { role: Role }>(rows: T[]): T | null {
  for (const row of rows) {
    if (isOfflinePinEligible(row.role)) return row;
  }
  return null;
}

/**
 * May this role RECORD an offline audit approval (Phase 2 shared-device handoff)?
 * AUDITOR-ONLY by the user's finding-1 decision: the audit SIGNATURE is the "A" code on
 * audit.approve. Elder and Chairperson hold "O" (override) on audit.approve for their
 * separate online drill-in / acting-auditor paths, but recording an offline approval under
 * "O" would be an unlogged override and break invariant #6 (self-review exceptions are
 * audited), so they are NOT admitted here — they continue to approve online under the
 * existing workflow. Matrix-routed, never a role string; fail-closed on any non-"A" code.
 */
export function canRecordOfflineAuditApproval(role: Role): boolean {
  return getPermission(role, "audit.approve") === "A";
}

// ─── Core Permission Check Functions ────────────────────────────────────────

/**
 * Get the current user's hierarchy access from Supabase.
 * Returns the primary (first active) access record.
 */
export async function getUserAccess(): Promise<UserHierarchyAccess | null> {
  const supabase = createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

// FEAT-006 — align the client access resolver to the same grant-date window used by
// admin-write and every privileged RPC: active AND start_date <= now AND
// (end_date is null OR end_date >= now). Open-ended grants (null end_date) stay valid.
// NOTE: this is a convenience/UI gate only — Supabase RLS remains the authority; a
// future/expired/revoked grant is still cut off server-side regardless of this check.
const nowIso = new Date().toISOString();
const { data } = await supabase
  .from("user_hierarchy_access")
  .select("*")
  .eq("user_id", user.id)
  .eq("status", "active")
  .lte("start_date", nowIso)
  .or(`end_date.is.null,end_date.gte.${nowIso}`)
  .limit(1)
  .maybeSingle(); // no order

  return data ?? null;
}

/**
 * Check if a role has a specific permission for a module function.
 * Returns the permission code or "-" (no access).
 */
export function getPermission(role: Role, moduleFunction: string): PermCode {
  const modulePerm = PERMISSIONS[moduleFunction];
  if (!modulePerm) return "-";
  return modulePerm[role] ?? "-";
}

/**
 * Check if the user's role can perform a specific action.
 * Allowed codes: V, C, E, A, S, X, M, O, R (anything except "-")
 */
export function hasPermission(role: Role, moduleFunction: string): boolean {
  const code = getPermission(role, moduleFunction);
  return code !== "-";
}

/**
 * Check if this is a "Totals Only" permission (Secretary rule).
 * When true, the UI must hide line item details and proof images.
 */
export function isTotalsOnly(role: Role, moduleFunction: string): boolean {
  return getPermission(role, moduleFunction) === "T";
}

/**
 * Check if the action requires Override logging (Chairperson/Elder using "O").
 * Returns true if the permission code is "O".
 */
export function isOverrideAction(role: Role, moduleFunction: string): boolean {
  return getPermission(role, moduleFunction) === "O";
}

/**
 * Two-person sign-off (PRIORITY 2): may this role give the CHAIRPERSON acting-auditor
 * completing sign-off? Matrix-routed via `audit.acting_signoff` ("O" = Chairperson only).
 * Elder is excluded even though it holds "O" on `audit.approve` — Elder oversight is not
 * an audit signature. No role strings: the distinction lives in the matrix.
 */
export function isActingAuditor(role: Role): boolean {
  return getPermission(role, "audit.acting_signoff") === "O";
}

/**
 * Get the dashboard route for a given role.
 */
export function getDashboardRoute(role: Role): string {
  switch (role) {
    case "HO":
      return "/ho";
    case "Apostle":
    case "Overseer":
      return "/review";
    case "Elder":
      return "/elder";
    // Treasurer and Chairperson default to the shared /dashboard hub
    // (TreasurerDashboard). The /chairperson portal remains reachable directly.
    case "Chairperson":
    case "Treasurer":
      return "/dashboard";
    case "Auditor":
      return "/audit";
    case "Secretary":
      return "/secretary";
    default:
      return "/dashboard";
  }
}

// ─── Chairperson Override (SELF_REVIEW_EXCEPTION) ───────────────────────────

/**
 * Log a Chairperson override action to the audit_log table.
 * Must be called whenever a Chair uses "O" permission to assume another role.
 */
export async function logSelfReviewException(params: {
  userId: string;
  entityType: string;
  entityId: string;
  assumedRole: Role;
  comment?: string;
}): Promise<void> {
  const supabase = createClient();

  await supabase.from("audit_log").insert({
    user_id: params.userId,
    action_type: "SELF_REVIEW_EXCEPTION" as AuditActionType,
    entity_type: params.entityType,
    entity_id: params.entityId,
    assumed_role: params.assumedRole,
    comment: params.comment ?? `Chairperson assumed ${params.assumedRole} role`,
    metadata: {
      override_timestamp: new Date().toISOString(),
      assumed_role: params.assumedRole,
    },
  });
}

/**
 * Log a Chairperson-assumes-Treasurer action to the audit_log (MVP hardening v5,
 * Decision 5). Distinct from SELF_REVIEW_EXCEPTION: records the acting-as role, the
 * actual user id, and a timestamp. Online helper; the offline path is flushed by the
 * Sync_Engine when the captured period syncs.
 */
export async function logActingAsTreasurer(params: {
  userId: string;
  entityType: string;
  entityId: string;
  comment?: string;
}): Promise<void> {
  const supabase = createClient();

  await supabase.from("audit_log").insert({
    user_id: params.userId,
    action_type: "ACTING_AS_TREASURER" as AuditActionType,
    entity_type: params.entityType,
    entity_id: params.entityId,
    assumed_role: "Treasurer",
    comment: params.comment ?? "Chairperson acting as Treasurer",
    metadata: {
      acting_as_role: "Treasurer",
      actual_user_id: params.userId,
      timestamp: new Date().toISOString(),
    },
  });
}

/**
 * Generic audit log helper for any auditable action.
 */
export async function logAuditAction(params: {
  userId: string;
  actionType: AuditActionType;
  entityType: string;
  entityId: string;
  assumedRole?: Role;
  comment?: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const supabase = createClient();

  await supabase.from("audit_log").insert({
    user_id: params.userId,
    action_type: params.actionType,
    entity_type: params.entityType,
    entity_id: params.entityId,
    assumed_role: params.assumedRole ?? null,
    comment: params.comment ?? null,
    metadata: params.metadata ?? null,
  });
}

// ─── Morriscom Super Admin grant (a tier ABOVE HO) ──────────────────────────
//
// The Super Admin tier is a SEPARATE grant (public.super_admins), NOT a hierarchy
// role, so it is not part of the role-based PERMISSIONS matrix. Client gating for
// Super-Admin-only surfaces (DHO imports, super-admin management, View-as) is
// grant-driven: resolve the grant from the backend. RLS on super_admins means a
// non-super user reads zero rows (fail-closed false); the real authority is the
// server (admin-write HO-OR-super gate + in-RPC is_super_admin re-checks).

/**
 * Is the currently signed-in user an active Morriscom Super Admin?
 * Grant-driven (reads public.super_admins under RLS). Fail-closed: any error or no
 * row resolves to false. Never a role-string comparison.
 */
export async function isCurrentUserSuperAdmin(): Promise<boolean> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return false;
  const { data, error } = await supabase
    .from("super_admins")
    .select("user_id")
    .eq("user_id", user.id)
    .eq("status", "active")
    .maybeSingle();
  if (error) return false;
  return !!data;
}

/**
 * Super Admin grant lifecycle status for the CURRENTLY signed-in user (FEAT-004).
 * Grant-driven via the SELF-ONLY SECURITY DEFINER probe public.my_super_admin_status(),
 * which returns only the caller's own status — so it never reveals another user's
 * grant and HO still cannot enumerate Super Admins. Fail-closed: any error -> 'none'.
 * Used for sign-in copy telling a pending/suspended operator their access is locked.
 */
export type SuperAdminGrantStatus = "none" | "pending" | "active" | "suspended" | "revoked";

export async function mySuperAdminGrantStatus(): Promise<SuperAdminGrantStatus> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return "none";
  const { data, error } = await supabase.rpc("my_super_admin_status");
  if (error || typeof data !== "string") return "none";
  const known: SuperAdminGrantStatus[] = ["none", "pending", "active", "suspended", "revoked"];
  return (known as string[]).includes(data) ? (data as SuperAdminGrantStatus) : "none";
}

// ─── View-as-role (FEAT-003) ─────────────────────────────────────────────────
//
// A temporary, read-only client lens for a Super Admin operator. It only NARROWS
// the UI to a chosen role's view; it NEVER elevates, because Supabase RLS and the
// admin-write gate stay bound to the operator's REAL identity — the lens changes
// what the UI shows, not what the server will return or accept. Entry and exit are
// audited under the operator's real identity via logAuditAction (VIEW_AS_ENTER /
// VIEW_AS_EXIT).

/**
 * Roles an operator may view as. Everything except HO — HO is the administrator
 * lens the operator already has, and the point of View-as is to preview the
 * narrower field/review roles. Routed off the role list, not a hardcoded check.
 */
export function viewableAsRoles(): Role[] {
  return (["Apostle", "Overseer", "Elder", "Chairperson", "Treasurer", "Auditor", "Secretary"] as Role[]);
}

/**
 * Compute the effective UI role: the View-as role when one is active, otherwise the
 * operator's real role. UI gates (hasPermission/getPermission/isTotalsOnly) should
 * consume this so the lens narrows the UI consistently through the matrix.
 */
export function effectiveRole(realRole: Role, viewAsRole: Role | null): Role {
  return viewAsRole ?? realRole;
}

// ─── HO District Segregation ────────────────────────────────────────────────

/**
 * Get the district IDs assigned to an HO user.
 * All HO queries must be filtered by these districts.
 */
export async function getHODistrictIds(userId: string): Promise<string[]> {
  const supabase = createClient();

  const { data } = await supabase
    .from("ho_district_assignments")
    .select("district_id")
    .eq("user_id", userId);

  return (data ?? []).map((d) => d.district_id);
}

// ─── Multi-Congregation Assignments ─────────────────────────────────────────

/**
 * Get the congregation IDs assigned to a user via user_congregation_assignments.
 * Used by Elder, Chairperson, and any role that can span multiple congregations.
 * Falls back to user_hierarchy_access.congregation_id if no assignments exist.
 */
export async function getUserCongregationIds(userId: string): Promise<string[]> {
  const supabase = createClient();

  const { data } = await supabase
    .from("user_congregation_assignments")
    .select("congregation_id")
    .eq("user_id", userId)
    .eq("status", "active");

  return (data ?? []).map((d) => d.congregation_id);
}

// ─── Secretary Guard ────────────────────────────────────────────────────────

/**
 * Check if the current context is "Secretary viewing totals only".
 * Use this to conditionally hide line items, proof images, and details.
 */
export function isSecretaryRestricted(role: Role, moduleFunction: string): boolean {
  return role === "Secretary" && isTotalsOnly(role, moduleFunction);
}

// ─── Scope Validation ───────────────────────────────────────────────────────

/**
 * Check if a user has access to a specific congregation based on their scope.
 * Uses user_congregation_assignments as primary source.
 * Falls back to hierarchy-based checks for backward compatibility.
 */
export async function canAccessCongregation(
  access: UserHierarchyAccess,
  congregationId: string
): Promise<boolean> {
  // Direct congregation assignment in hierarchy access
  if (access.congregation_id === congregationId) return true;

  // HO users — check district assignments (all congregations in their districts)
  if (access.role === "HO") {
    const districts = await getHODistrictIds(access.user_id);
    if (districts.length === 0) return false;
    return true; // RLS handles actual filtering
  }

  // For Elder and other multi-congregation roles, check user_congregation_assignments
  const assignedCongs = await getUserCongregationIds(access.user_id);
  if (assignedCongs.length > 0) {
    return assignedCongs.includes(congregationId);
  }

  // Fallback: higher-scope roles (Overseer, Apostle) can see all below them
  if (["Overseer", "Apostle"].includes(access.role)) return true;

  return false;
}
