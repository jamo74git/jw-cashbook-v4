// ─────────────────────────────────────────────────────────────────────────────
// PER-DISTRICT MICROSOFT ENTRA SIGN-IN — enforcement gate (FEAT-005).
//
// The enforcement rules are IMPLEMENTED here but GATED OFF: a District is subject to
// Entra sign-in only when it is explicitly `enforced = true` in district_sso_connections
// (default false). While no District the caller is granted is enforced, the gate is a
// pure no-op and existing Head Office password login resolves UNCHANGED.
//
// Rules (enforced per District, each unit-proven below):
//   1. Mandatory Entra per District requires BOTH a session from the District's
//      APPROVED connection AND an active HO grant for that District.
//   2. A new HO user needs an approved Microsoft identity AND an explicit Cashbook
//      grant (ho_district_assignments) — one without the other is denied.
//   3. A tenant/connection SHARED by two Districts grants access only to the
//      explicitly-granted Districts; the shared connection never widens the grant.
//
// The data-loading + session-context helpers at the bottom wire the PURE composition
// into routeGuard.resolveAccess and authService reconnect revalidation. Supabase RLS
// and the admin-write gate remain the authoritative server-side controls; this client
// gate only narrows what a browser will resolve.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from "@/lib/supabase/client";
import { getHODistrictIds } from "@/lib/permissions";

/** An enforced District with its approved connection's opaque IdP reference. */
export interface EnforcedDistrictGate {
  districtId: string;
  /** The approved connection's IdP reference, or null when still "Pending configuration". */
  idpConnectionRef: string | null;
}

/** What the current Supabase session proves about its Entra origin. */
export interface EntraSessionContext {
  /** The IdP connection reference the session authenticated through, or null (e.g. password). */
  idpConnectionRef: string | null;
  /** Whether the session carries an approved Microsoft identity. */
  hasMicrosoftIdentity: boolean;
}

export type DistrictGateReason =
  | "ok"
  | "pending_config"
  | "no_microsoft_identity"
  | "wrong_connection";

export interface DistrictGateDecision {
  districtId: string;
  allowed: boolean;
  reason: DistrictGateReason;
}

export interface HoEntraSessionResult {
  /** The session may resolve iff it retains access to at least one District. */
  sessionAllowed: boolean;
  allowedDistrictIds: string[];
  deniedDistrictIds: string[];
}

/**
 * Decide a SINGLE enforced District (Rule 1 + Rule 2, minus the grant check which the
 * composition below applies). Allowed only when the District's connection is configured,
 * the session carries an approved Microsoft identity, and the session authenticated
 * through this District's approved connection. Pure + fail-closed.
 */
export function evaluateEnforcedDistrict(
  gate: EnforcedDistrictGate,
  session: EntraSessionContext
): DistrictGateDecision {
  if (!gate.idpConnectionRef) {
    return { districtId: gate.districtId, allowed: false, reason: "pending_config" };
  }
  if (!session.hasMicrosoftIdentity || !session.idpConnectionRef) {
    return { districtId: gate.districtId, allowed: false, reason: "no_microsoft_identity" };
  }
  if (session.idpConnectionRef !== gate.idpConnectionRef) {
    return { districtId: gate.districtId, allowed: false, reason: "wrong_connection" };
  }
  return { districtId: gate.districtId, allowed: true, reason: "ok" };
}

/**
 * Compose the per-District decisions for an HO session (pure).
 *
 * - Districts the caller is granted but NOT enforced keep existing behaviour (always
 *   allowed) — this is what keeps HO login unchanged while enforcement is gated off.
 * - An enforced District is allowed only when the caller HOLDS the grant for it AND the
 *   session passes evaluateEnforcedDistrict. Requiring the grant here is what isolates a
 *   SHARED connection: District B sharing District A's connection is still denied unless
 *   B is explicitly granted (Rule 3).
 * - The session resolves iff at least one District remains accessible.
 */
export function evaluateHoEntraSession(params: {
  grantedDistrictIds: string[];
  enforcedGates: EnforcedDistrictGate[];
  session: EntraSessionContext;
}): HoEntraSessionResult {
  const { grantedDistrictIds, enforcedGates, session } = params;
  const grantedSet = new Set(grantedDistrictIds);
  const enforcedSet = new Set(enforcedGates.map((g) => g.districtId));

  const allowedDistrictIds: string[] = [];
  const deniedDistrictIds: string[] = [];

  // Non-enforced granted Districts are unchanged (always allowed).
  for (const id of grantedDistrictIds) {
    if (!enforcedSet.has(id)) allowedDistrictIds.push(id);
  }

  for (const gate of enforcedGates) {
    const hasGrant = grantedSet.has(gate.districtId);
    const decision = evaluateEnforcedDistrict(gate, session);
    if (hasGrant && decision.allowed) allowedDistrictIds.push(gate.districtId);
    else deniedDistrictIds.push(gate.districtId);
  }

  return {
    sessionAllowed: allowedDistrictIds.length > 0,
    allowedDistrictIds,
    deniedDistrictIds,
  };
}

// ─── Live wiring (gated off by default) ──────────────────────────────────────

/**
 * Read what the current Supabase session proves about its Entra origin.
 *
 * NOTE: live Entra provider routing is PENDING (see the task note). Until a provider is
 * wired, a password session carries no Microsoft identity and no connection ref, so an
 * enforced District correctly denies. The claim locations read here (the `azure`
 * identity + its connection reference) are provisional and finalised during live
 * integration; they are consulted only when a District is actually enforced.
 */
export async function getEntraSessionContext(): Promise<EntraSessionContext> {
  try {
    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) return { idpConnectionRef: null, hasMicrosoftIdentity: false };

    const identities = (user.identities ?? []) as Array<{
      provider?: string;
      identity_data?: Record<string, unknown> | null;
    }>;
    const entra = identities.find((i) => i.provider === "azure");
    const hasMicrosoftIdentity = !!entra;
    const appMeta = (user.app_metadata ?? {}) as Record<string, unknown>;
    const idpConnectionRef =
      (entra?.identity_data?.["connection_ref"] as string | undefined) ??
      (appMeta["sso_connection_ref"] as string | undefined) ??
      null;
    return { idpConnectionRef, hasMicrosoftIdentity };
  } catch {
    return { idpConnectionRef: null, hasMicrosoftIdentity: false };
  }
}

/**
 * Whether an HO session may resolve under per-District Entra enforcement.
 *
 * FAIL-SAFE to true when nothing is enforced or the gate cannot be evaluated: Entra
 * enforcement is an OPT-IN additional restriction (default OFF), and the baseline RLS +
 * reconnect auth remain authoritative and UNCHANGED. Only an actually-enforced District
 * (returned by the self-scoped my_district_entra_gate probe) can deny.
 */
export async function isHoSessionEntraAllowed(userId: string): Promise<boolean> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("my_district_entra_gate");
  // DEFAULT path: no enforced District for this caller (or the probe is unavailable) ->
  // existing behaviour, unchanged.
  if (error || !Array.isArray(data) || data.length === 0) return true;

  const enforcedGates: EnforcedDistrictGate[] = data.map((r: { district_id: string; idp_connection_ref: string | null }) => ({
    districtId: r.district_id,
    idpConnectionRef: r.idp_connection_ref ?? null,
  }));
  const grantedDistrictIds = await getHODistrictIds(userId);
  const session = await getEntraSessionContext();
  return evaluateHoEntraSession({ grantedDistrictIds, enforcedGates, session }).sessionAllowed;
}
