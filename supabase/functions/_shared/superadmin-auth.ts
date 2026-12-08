// ─────────────────────────────────────────────────────────────────────────────
// FEAT-004 — Pure, runtime-agnostic helpers for the Morriscom Super Admin MFA
// (AAL2) server gate. NO Deno / Node / jsr imports, so the admin-write and import-*
// Edge Functions AND the Vitest suite can share ONE implementation of the gate.
//
// SECURITY: decodeJwtAal only READS the `aal` claim from an access token whose
// authenticity the caller has ALREADY established via auth.getUser(token). It must
// never be used to authenticate — only to read a claim from an already-trusted
// token. Fail-closed: anything unreadable returns null, which the gate treats as
// "not aal2" and therefore denies a Super Admin.
// ─────────────────────────────────────────────────────────────────────────────

export type Aal = string | null;

/**
 * Read the Authenticator Assurance Level (`aal`) claim from a Supabase access token
 * (JWT). Returns the claim string ('aal1' | 'aal2' | ...) or null when the token is
 * malformed or carries no string `aal`. Does NOT verify the signature — verify the
 * token with auth.getUser FIRST, then read the claim here.
 */
export function decodeJwtAal(token: string): Aal {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const claims = decodeJwtPayload(parts[1]) as { aal?: unknown };
    return typeof claims.aal === "string" ? claims.aal : null;
  } catch {
    return null;
  }
}

function decodeJwtPayload(segment: string): unknown {
  let b64 = segment.replace(/-/g, "+").replace(/_/g, "/");
  while (b64.length % 4 !== 0) b64 += "=";
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return JSON.parse(new TextDecoder().decode(bytes));
}

/** True only for an MFA-verified (aal2) session. */
export function isAal2(aal: Aal): boolean {
  return aal === "aal2";
}

export interface PrivilegedAuthzInput {
  /** Caller holds an active HO user_hierarchy_access role. */
  isHO: boolean;
  /** Caller is an active Morriscom Super Admin (is_super_admin === true). */
  isSuper: boolean;
  /** The `aal` claim read from the caller's verified access token. */
  aal: Aal;
}

export interface PrivilegedAuthzResult {
  allowed: boolean;
  /** 200 when allowed; 403 when denied. */
  status: number;
  code?: "FORBIDDEN" | "MFA_REQUIRED";
}

/**
 * Decide whether a privileged admin-write action may proceed. Fail-closed.
 *   - Neither HO nor Super Admin → 403 FORBIDDEN.
 *   - A Super Admin — INCLUDING a Super Admin exercising inherited HO authority —
 *     MUST present an aal2 (MFA-verified) session, else 403 MFA_REQUIRED.
 *   - A plain HO (not a Super Admin) is unchanged (aal1 is accepted).
 */
export function authorizePrivilegedWrite(input: PrivilegedAuthzInput): PrivilegedAuthzResult {
  if (!input.isHO && !input.isSuper) {
    return { allowed: false, status: 403, code: "FORBIDDEN" };
  }
  if (input.isSuper && !isAal2(input.aal)) {
    return { allowed: false, status: 403, code: "MFA_REQUIRED" };
  }
  return { allowed: true, status: 200 };
}
