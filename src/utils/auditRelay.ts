// ─────────────────────────────────────────────────────────────────────────────
// OFFLINE AUDIT RELAY (Phase 3) — reconnect finalisation of an Auditor's offline
// decision, under the AUDITOR's OWN authenticated session, via the live server
// chokepoint `cashbook_review_decision` (reused, not re-invented).
//
// The Phase 0 gate (phase0-verification-design.md §8) concluded that a relayed audit
// approval CANNOT be verified from device-local evidence: the server proves origin from
// `auth.uid()` (the JWT), never from a Dexie-stored PIN/user-id. So the offline decision
// is a DRAFT INTENT only; it is finalised here by replaying it into the server RPC while
// the Auditor is authenticated. The dispatch is ACTOR-ISOLATED (mirrors syncActor): an
// intent is only ever submitted under the identity that recorded it — never relayed under
// the reconnecting Treasurer's JWT.
//
// Ordering (one reconnect flow): the Treasurer's capture + proofs must reach the server
// first (cashbook_submit_period freezes the manifest + bumps server_revision); only then
// can the decision bind to the exact revision and pass cashbook_review_ready. If the
// capture has not synced yet (Auditor-first reconnect), the intent is preserved and retried.
//
// Idempotent + resumable: a stable op-ledger id means a replay returns the recorded server
// result and never double-applies; a finalised intent is a no-op. A CHANGED submission or a
// FAILED server verification is FLAGGED for resolution, never silently approved.
//
// The server (cashbook_review_decision + cashbook_review_ready + the GUC-guarded triggers)
// is the authority; this module only decides WHEN to call it and records the outcome.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from "@/lib/supabase/client";
import { db, type LocalPeriod } from "@/db/schema";

type SB = ReturnType<typeof createClient>;

// Fail-closed resolution flags recorded on the local intent when the server refuses or the
// local submission drifted. Mirror the server RPC's raised errcodes/messages plus the
// client-side "changed submission" guard.
export type AuditRelayFlag =
  | "content_changed" // the local submission changed after the offline review (client guard)
  | "rejected_stale" // server_revision/generation advanced since the review (server)
  | "not_review_ready" // required proofs/balance not present for this revision yet (server)
  | "needs_auditor_in_pair" // the completing pair lacks a real Auditor (server)
  | "signer_involved" // the signer prepared/submitted this capture (server, independence)
  | "already_signed" // this signer already signed this revision (server)
  | "not_authorised" // authority re-check failed at decision time (server)
  | "verification_failed"; // any other RPC/verification failure

// Distinct, user-visible states for an offline audit intent.
export type AuditIntentState =
  | "none" // no offline decision recorded
  | "savedOnDevice" // decision recorded, not yet confirmed in an authenticated session
  | "waitingForSync" // confirmed; awaiting the capture upload + the server round-trip
  | "awaitingSecondSignoff" // server recorded the sign-off (1 of 2) — needs an independent 2nd
  | "serverApproved" // server finalised AuditApproved
  | "flagged"; // changed submission or failed verification — needs resolution

type IntentFields = Pick<
  LocalPeriod,
  | "offlineAuditDecision"
  | "offlineAuditConfirmedAt"
  | "offlineAuditServerStatus"
  | "offlineAuditFinalizedAt"
  | "offlineAuditFlagReason"
>;

/** Derive the single display state of an offline audit intent (fail-closed order). */
export function deriveAuditIntentState(p: IntentFields): AuditIntentState {
  if (p.offlineAuditDecision !== "approved") return "none";
  if (p.offlineAuditFinalizedAt && p.offlineAuditServerStatus === "AuditApproved") {
    return "serverApproved";
  }
  if (p.offlineAuditServerStatus === "Submitted") return "awaitingSecondSignoff";
  if (p.offlineAuditFlagReason) return "flagged";
  if (!p.offlineAuditConfirmedAt) return "savedOnDevice";
  return "waitingForSync";
}

/** Human label for a derived intent state. */
export function auditIntentStateLabel(state: AuditIntentState): string {
  switch (state) {
    case "savedOnDevice":
      return "Saved on device";
    case "waitingForSync":
      return "Waiting for sync";
    case "awaitingSecondSignoff":
      return "Recorded — needs independent 2nd sign-off";
    case "serverApproved":
      return "Approved on server";
    case "flagged":
      return "Needs attention";
    default:
      return "";
  }
}

/** Human message for a fail-closed flag. */
export function auditRelayFlagMessage(flag: AuditRelayFlag): string {
  switch (flag) {
    case "content_changed":
      return "This submission changed after it was reviewed. Re-review the current version before approval.";
    case "rejected_stale":
      return "The submission was re-submitted or reopened after your review, so your approval no longer matches it. Re-review the current version.";
    case "not_review_ready":
      return "The server does not yet have the required proofs/balance for this submission. It will retry once the capture and proofs finish syncing.";
    case "needs_auditor_in_pair":
      return "A valid audit pair needs at least one Auditor. A second independent sign-off is required.";
    case "signer_involved":
      return "You took part in preparing or submitting this capture, so you cannot audit it.";
    case "already_signed":
      return "You have already signed off this revision.";
    case "not_authorised":
      return "Your current authority for this congregation could not be confirmed on the server.";
    default:
      return "Server verification failed. The approval was not applied; it is held for resolution.";
  }
}

/**
 * Does the current local submission still match the version the Auditor reviewed? A changed
 * revision or content hash means the Treasurer edited and re-submitted after the review, so
 * the intent must be FLAGGED (changed submission), never relayed. Legacy intents with no
 * recorded hash are treated as matching (the server fresh-revision binding still guards them).
 */
export function auditIntentContentMatches(
  p: Pick<
    LocalPeriod,
    | "offlineAuditReviewedContentHash"
    | "offlineAuditReviewedRevision"
    | "submittedContentHash"
    | "completeCaptureRevision"
  >
): boolean {
  if (p.offlineAuditReviewedContentHash == null) return true; // legacy / no anchor
  return (
    p.offlineAuditReviewedContentHash === (p.submittedContentHash ?? null) &&
    (p.offlineAuditReviewedRevision ?? null) === (p.completeCaptureRevision ?? null)
  );
}

/** The Treasurer's capture must be on the server (with its revision coordinates) first. */
export function captureSyncedForReview(
  p: Pick<LocalPeriod, "serverId" | "serverRevision" | "captureGeneration">
): boolean {
  return !!p.serverId && p.serverRevision != null && p.captureGeneration != null;
}

/**
 * Actor isolation: an offline audit intent may be dispatched ONLY under the identity that
 * recorded it. A missing/empty actor id authorises nothing (fail-closed). This mirrors
 * `filterQueueForActor` so a shared device never submits one person's decision under
 * another's JWT.
 */
export function filterAuditIntentsForActor<
  T extends Pick<LocalPeriod, "offlineAuditDecision" | "offlineAuditByUserId">
>(periods: T[], actorUserId: string | null | undefined): T[] {
  if (!actorUserId) return [];
  return periods.filter(
    (p) => p.offlineAuditDecision === "approved" && p.offlineAuditByUserId === actorUserId
  );
}

/** Map a server RPC error (raised message / errcode text) to a resolution flag. */
export function classifyReviewError(message: string): AuditRelayFlag {
  const m = (message ?? "").toLowerCase();
  if (m.includes("rejected_stale") || m.includes("op_id_fingerprint_conflict")) return "rejected_stale";
  if (m.includes("not_review_ready")) return "not_review_ready";
  if (m.includes("needs_auditor_in_pair")) return "needs_auditor_in_pair";
  if (m.includes("signer_involved")) return "signer_involved";
  if (m.includes("already_signed")) return "already_signed";
  if (m.includes("not_authorised")) return "not_authorised";
  return "verification_failed";
}

export interface AuditRelayReport {
  attempted: number; // intents a decision RPC was issued for
  approved: number; // server finalised AuditApproved
  firstSignoff: number; // server recorded the sign-off (1 of 2)
  waiting: number; // capture not synced yet / not confirmed — preserved + retried
  flagged: number; // changed submission or failed verification
  skipped: number; // already finalised — idempotent no-op
}

function emptyReport(): AuditRelayReport {
  return { attempted: 0, approved: 0, firstSignoff: 0, waiting: 0, flagged: 0, skipped: 0 };
}

async function flagIntent(localId: string, reason: AuditRelayFlag): Promise<void> {
  await db.periods.update(localId, {
    offlineAuditFlagReason: reason,
    updatedAt: new Date().toISOString(),
  });
}

/**
 * Dispatch this actor's CONFIRMED offline audit intents to the server, in order after the
 * capture + proofs have synced. Reuses `cashbook_review_decision` (the live chokepoint) so
 * the server re-derives the Auditor's authority from the JWT, enforces independence + the
 * two-person rule, binds to the exact reviewed revision, and gates the completing sign-off
 * on `cashbook_review_ready`. Idempotent (stable op id) and resumable (waiting intents are
 * preserved and retried); never approves a changed submission or on a failed verification.
 */
export async function dispatchAuditIntents(
  supabaseArg: SB | null,
  actorUserId: string | null | undefined,
  now: Date = new Date()
): Promise<AuditRelayReport> {
  const report = emptyReport();
  if (!actorUserId) return report; // fail-closed: no actor authorises nothing

  const all = await db.periods.toArray();
  const intents = filterAuditIntentsForActor(all, actorUserId);
  if (intents.length === 0) return report;

  const supabase = supabaseArg ?? createClient();

  for (const p of intents) {
    // Idempotent no-op: a finalised intent is never re-submitted.
    if (p.offlineAuditFinalizedAt && p.offlineAuditServerStatus === "AuditApproved") {
      report.skipped++;
      continue;
    }
    // (1) The version the Auditor reviewed must still be the submitted version. A changed
    //     submission is flagged for resolution — never relayed as an approval.
    if (!auditIntentContentMatches(p)) {
      await flagIntent(p.localId, "content_changed");
      report.flagged++;
      continue;
    }
    // (2) Ordered: the Treasurer's capture + proofs must reach the server first so the
    //     decision binds to a real revision and review_ready can pass. Otherwise preserve
    //     and retry (Auditor-first reconnect ordering).
    if (!captureSyncedForReview(p)) {
      report.waiting++;
      continue;
    }
    // (3) Confirmation step: the Auditor must confirm the exact server-held version in their
    //     own authenticated session before the decision is submitted (WYSIWYS). Preserve
    //     the intent until that happens.
    if (!p.offlineAuditConfirmedAt) {
      report.waiting++;
      continue;
    }

    report.attempted++;
    // Stable op-ledger id so a lost-ack replay returns the recorded result (idempotent).
    let opId = p.offlineAuditOpId ?? null;
    if (!opId) {
      opId = globalThis.crypto.randomUUID();
      await db.periods.update(p.localId, { offlineAuditOpId: opId });
    }
    // Stable fingerprint for the op-ledger (fixed once the capture revision is known).
    const fingerprint = `${p.naturalKey}:rev${p.serverRevision}:gen${p.captureGeneration}`;
    const verification = {
      source: "offline_relay",
      offline_decision_at: p.offlineAuditAt ?? null,
      offline_confirmed_at: p.offlineAuditConfirmedAt ?? null,
      reviewed_revision: p.serverRevision,
      capture_generation: p.captureGeneration,
      reviewed_content_hash: p.offlineAuditReviewedContentHash ?? null,
      decision: "approved",
    };

    try {
      const { data, error } = await supabase.rpc("cashbook_review_decision", {
        p_decision_op_id: opId,
        p_period_id: p.serverId,
        p_capture_generation: p.captureGeneration,
        p_decision: "signoff",
        p_reviewed_revision: p.serverRevision,
        p_payload_fingerprint: fingerprint,
        p_acting_as_auditor: false,
        p_acting_reason: null,
        p_reason: p.offlineAuditComment ?? null,
        p_verification: verification,
      });
      if (error) throw new Error((error as { message?: string }).message ?? "review decision failed");

      const status = (data as { status?: string } | null)?.status ?? null;
      const ts = now.toISOString();
      if (status === "AuditApproved") {
        await db.periods.update(p.localId, {
          offlineAuditServerStatus: "AuditApproved",
          offlineAuditFinalizedAt: ts,
          offlineAuditFlagReason: null,
          updatedAt: ts,
        });
        report.approved++;
      } else if (status === "Submitted") {
        // First valid sign-off recorded (1 of 2). The two-person rule is unchanged: the
        // period stays Submitted until an independent second sign-off completes it.
        await db.periods.update(p.localId, {
          offlineAuditServerStatus: "Submitted",
          offlineAuditFlagReason: null,
          updatedAt: ts,
        });
        report.firstSignoff++;
      } else {
        await flagIntent(p.localId, "verification_failed");
        report.flagged++;
      }
    } catch (err) {
      const reason = classifyReviewError(err instanceof Error ? err.message : String(err));
      await flagIntent(p.localId, reason);
      report.flagged++;
    }
  }

  return report;
}
