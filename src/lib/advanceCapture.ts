// ─────────────────────────────────────────────────────────────────────────────
// ADVANCE CAPTURE GATE (pure, always-unavailable)
//
// Advance Capture would let an authorised Treasurer/Chairperson record Members' tithes
// and attach proof for the NEXT scheduled OAC service before it opens — but ONLY once the
// Overseer has actually submitted the ENTIRE previous OAC month for that congregation to
// Head Office (SubmittedToHO at month grain).
//
// Feasibility gate conclusion (see task context): there is NO authoritative month-level
// Overseer->HO SubmittedToHO source. period_status carries SubmittedToHO only at per-period
// grain; there is no month table/RPC; cashbook_op_ledger is RLS-enabled with 0 policies
// (unreadable); cashbook_submission_manifest is per-period; the Overseer->HO path is
// unimplemented. Making the condition authoritative needs a schema change, which is OUT OF
// SCOPE for this app-only task. The original request is explicit: "If the condition cannot
// be verified, do not unlock advance capture."
//
// Therefore this gate ALWAYS returns available:false for everyone. The enumerated blocking
// conditions (unauthorised user, unresolved/missing required previous-month week, a month
// that is ready but not submitted, and an unverifiable submission state) all collapse to the
// same unavailable result here, because none of them can be positively verified without the
// missing authoritative source.
//
// The ALLOWED lifecycle (persisting advance entries/proofs to a local draft, keeping them out
// of current-period figures, and blocking all upload/sync until the service opens) is
// INTENTIONALLY NOT BUILT per the feasibility gate. It must never write to or upload synthetic
// proofs against the seeded backend.
// ─────────────────────────────────────────────────────────────────────────────

import { hasPermission, CAPTURE_ADVANCE } from "@/lib/permissions";
import type { Role } from "@/lib/types";

export interface AdvanceCaptureAvailability {
  available: boolean;
  reason: string;
}

const UNAVAILABLE_REASON =
  "Not available: the previous month's submission to Head Office cannot be confirmed.";
const NOT_AUTHORISED_REASON = "You do not have permission to use Advance Capture.";

/**
 * Decide whether Advance Capture is available for `role`. Pure: no network, no Dexie writes.
 *
 * - Roles without the `capture.advance` matrix permission get a not-authorised result.
 * - Every authorised role (Treasurer/Chairperson) still gets available:false with the clear
 *   "cannot be confirmed" reason, because no authoritative month-level SubmittedToHO source
 *   exists to unlock the capability (see the module header).
 */
export function getAdvanceCaptureAvailability(role: Role): AdvanceCaptureAvailability {
  if (!hasPermission(role, CAPTURE_ADVANCE)) {
    return { available: false, reason: NOT_AUTHORISED_REASON };
  }
  return { available: false, reason: UNAVAILABLE_REASON };
}
