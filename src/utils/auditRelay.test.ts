// ─────────────────────────────────────────────────────────────────────────────
// Phase 3 — offline audit RELAY: reconnect finalisation of an Auditor's offline
// decision under the Auditor's OWN authenticated session, via cashbook_review_decision.
//
// Proves the required reconnect behaviours (brief + Phase 0 §8.1/§8.3):
//   - unsynced capture + proofs with both users offline on the same device and the Auditor
//     decision recorded BEFORE the first upload: the decision is NOT relayed until the
//     capture has synced (ordered), then it finalises;
//   - interrupted sync resumes correctly (waiting then completes on a later run);
//   - repeated sync is a no-op (idempotent; the RPC is not re-issued once finalised);
//   - a submission changed after review is FLAGGED, not approved;
//   - a server verification failure is FLAGGED, not approved;
//   - actor isolation: a decision is only dispatched under the identity that recorded it.
//
// Dexie on fake-indexeddb; the Supabase client is mocked with a configurable rpc result and
// a call spy so ordering + idempotency are observable.
// ─────────────────────────────────────────────────────────────────────────────

import "fake-indexeddb/auto";
import { describe, it, expect, beforeEach, vi } from "vitest";

const rpcMock = vi.hoisted(() => ({
  // Default: a single-slot sign-off recorded (1 of 2) — the two-person rule keeps it Submitted.
  result: { data: { status: "Submitted", signoffs: 1 } as unknown, error: null as unknown },
  calls: [] as { fn: string; args: unknown }[],
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc: async (fn: string, args: unknown) => {
      rpcMock.calls.push({ fn, args });
      return rpcMock.result;
    },
  }),
}));

import { db, type LocalPeriod } from "@/db/schema";
import {
  getOrCreateLocalPeriod,
  addLineItem,
  submitPeriod,
  recordOfflineAuditApproval,
  confirmOfflineAuditForSync,
} from "@/db/captureRepo";
import {
  dispatchAuditIntents,
  deriveAuditIntentState,
  auditIntentContentMatches,
  filterAuditIntentsForActor,
  captureSyncedForReview,
  classifyReviewError,
} from "@/utils/auditRelay";

const TREASURER = "treasurer-user";
const AUDITOR = "auditor-user";
const CONG_A = "cong-A";

/** Treasurer captures a period with a proof, then submits it (hands it off locally). */
async function captureAndSubmit(): Promise<LocalPeriod> {
  const p = await getOrCreateLocalPeriod({
    congregationId: CONG_A,
    weekKey: "2020-01-W1",
    service: "AM",
    year: 2020,
    month: 1,
    week: 1,
    userId: TREASURER,
  });
  const lineId = await addLineItem(p.localId, "Members", {
    officer_id: "o1",
    type: "EFT",
    amount: 100,
    transaction_date: "2020-01-01",
  });
  await db.lineItems.update(lineId, {
    proofBlob: new Blob(["proof-bytes"], { type: "image/jpeg" }),
    proofFileName: "proof.jpg",
    proof_status: "Pending",
  });
  await submitPeriod(p.localId, {
    signOff: { role: "Treasurer", isException: false, completedByUserId: TREASURER },
  });
  return (await db.periods.get(p.localId))!;
}

/** Record the Auditor's offline decision, then simulate the capture reaching the server. */
async function recordAndConfirm(localId: string): Promise<void> {
  await recordOfflineAuditApproval({
    periodLocalId: localId,
    auditorUserId: AUDITOR,
    auditorRole: "Auditor",
    congregationIds: [CONG_A],
  });
  await confirmOfflineAuditForSync({ periodLocalId: localId, auditorUserId: AUDITOR });
}

/** Mark the period as if the Treasurer's capture has synced (server revision coordinates). */
async function markCaptureSynced(localId: string): Promise<void> {
  await db.periods.update(localId, {
    serverId: "srv-p1",
    serverRevision: 1,
    captureGeneration: 1,
    localStatus: "synced",
  });
}

beforeEach(async () => {
  await db.periods.clear();
  await db.lineItems.clear();
  await db.syncMeta.clear();
  rpcMock.calls = [];
  rpcMock.result = { data: { status: "Submitted", signoffs: 1 }, error: null };
});

describe("pure helpers", () => {
  it("filterAuditIntentsForActor is actor-isolated + fail-closed", async () => {
    const rows = [
      { offlineAuditDecision: "approved" as const, offlineAuditByUserId: AUDITOR },
      { offlineAuditDecision: "approved" as const, offlineAuditByUserId: TREASURER },
      { offlineAuditDecision: null, offlineAuditByUserId: AUDITOR },
    ];
    expect(filterAuditIntentsForActor(rows, AUDITOR)).toHaveLength(1);
    expect(filterAuditIntentsForActor(rows, "")).toEqual([]);
    expect(filterAuditIntentsForActor(rows, null)).toEqual([]);
  });

  it("captureSyncedForReview requires a server id AND revision coordinates", () => {
    expect(captureSyncedForReview({ serverId: null, serverRevision: 1, captureGeneration: 1 })).toBe(false);
    expect(captureSyncedForReview({ serverId: "x", serverRevision: null, captureGeneration: 1 })).toBe(false);
    expect(captureSyncedForReview({ serverId: "x", serverRevision: 1, captureGeneration: 1 })).toBe(true);
  });

  it("auditIntentContentMatches detects a changed revision/hash", () => {
    expect(
      auditIntentContentMatches({
        offlineAuditReviewedContentHash: "h1",
        offlineAuditReviewedRevision: 1,
        submittedContentHash: "h1",
        completeCaptureRevision: 1,
      })
    ).toBe(true);
    expect(
      auditIntentContentMatches({
        offlineAuditReviewedContentHash: "h1",
        offlineAuditReviewedRevision: 1,
        submittedContentHash: "h2",
        completeCaptureRevision: 2,
      })
    ).toBe(false);
  });

  it("classifyReviewError maps the server errcodes to resolution flags", () => {
    expect(classifyReviewError("rejected_stale")).toBe("rejected_stale");
    expect(classifyReviewError("not_review_ready")).toBe("not_review_ready");
    expect(classifyReviewError("signer_involved")).toBe("signer_involved");
    expect(classifyReviewError("boom")).toBe("verification_failed");
  });
});

describe("ordering — decision recorded BEFORE the capture uploads", () => {
  it("does NOT relay until the capture has synced, then finalises on the next run", async () => {
    const submitted = await captureAndSubmit();
    await recordAndConfirm(submitted.localId);

    // Capture not synced yet (Auditor-first reconnect): the decision is held, no RPC issued.
    let report = await dispatchAuditIntents(null, AUDITOR);
    expect(report).toMatchObject({ attempted: 0, waiting: 1, approved: 0, firstSignoff: 0 });
    expect(rpcMock.calls).toHaveLength(0);
    expect(deriveAuditIntentState((await db.periods.get(submitted.localId))!)).toBe("waitingForSync");

    // Treasurer's capture reaches the server; now the decision can be submitted.
    await markCaptureSynced(submitted.localId);
    report = await dispatchAuditIntents(null, AUDITOR);
    expect(report).toMatchObject({ attempted: 1, firstSignoff: 1 });
    expect(rpcMock.calls).toHaveLength(1);
    expect(rpcMock.calls[0].fn).toBe("cashbook_review_decision");
    const args = rpcMock.calls[0].args as Record<string, unknown>;
    expect(args.p_decision).toBe("signoff");
    expect(args.p_period_id).toBe("srv-p1");
    expect(args.p_reviewed_revision).toBe(1);
    expect(args.p_capture_generation).toBe(1);
    // The two-person rule is unchanged: one sign-off leaves it awaiting an independent 2nd.
    expect(deriveAuditIntentState((await db.periods.get(submitted.localId))!)).toBe("awaitingSecondSignoff");
  });

  it("does NOT relay a recorded-but-unconfirmed decision (confirmation step preserves the queue)", async () => {
    const submitted = await captureAndSubmit();
    await recordOfflineAuditApproval({
      periodLocalId: submitted.localId,
      auditorUserId: AUDITOR,
      auditorRole: "Auditor",
      congregationIds: [CONG_A],
    });
    await markCaptureSynced(submitted.localId);

    const report = await dispatchAuditIntents(null, AUDITOR);
    expect(report).toMatchObject({ attempted: 0, waiting: 1 });
    expect(rpcMock.calls).toHaveLength(0);
    expect(deriveAuditIntentState((await db.periods.get(submitted.localId))!)).toBe("savedOnDevice");
  });
});

describe("completing sign-off (independent second reviewer present)", () => {
  it("finalises AuditApproved when the server returns it", async () => {
    const submitted = await captureAndSubmit();
    await recordAndConfirm(submitted.localId);
    await markCaptureSynced(submitted.localId);
    rpcMock.result = { data: { status: "AuditApproved", signoffs: 2 }, error: null };

    const report = await dispatchAuditIntents(null, AUDITOR);
    expect(report).toMatchObject({ attempted: 1, approved: 1 });
    const after = (await db.periods.get(submitted.localId))!;
    expect(after.offlineAuditServerStatus).toBe("AuditApproved");
    expect(after.offlineAuditFinalizedAt).toBeTruthy();
    expect(deriveAuditIntentState(after)).toBe("serverApproved");
  });
});

describe("idempotency / resumability", () => {
  it("is a no-op once finalised — repeated sync does not re-issue the RPC", async () => {
    const submitted = await captureAndSubmit();
    await recordAndConfirm(submitted.localId);
    await markCaptureSynced(submitted.localId);
    rpcMock.result = { data: { status: "AuditApproved", signoffs: 2 }, error: null };

    await dispatchAuditIntents(null, AUDITOR);
    expect(rpcMock.calls).toHaveLength(1);
    const opId = (rpcMock.calls[0].args as Record<string, unknown>).p_decision_op_id;

    // A repeated run finds the finalised intent and skips it — no further RPC.
    const report = await dispatchAuditIntents(null, AUDITOR);
    expect(report).toMatchObject({ skipped: 1, attempted: 0 });
    expect(rpcMock.calls).toHaveLength(1);

    // The op-ledger id is stable (set at record time), so any replay carries the same id.
    expect((await db.periods.get(submitted.localId))!.offlineAuditOpId).toBe(opId);
  });

  it("reuses the SAME op id across retries (stable idempotency key)", async () => {
    const submitted = await captureAndSubmit();
    await recordAndConfirm(submitted.localId);
    await markCaptureSynced(submitted.localId);
    // Stays a first sign-off on both runs; the op id must not change between attempts.
    await dispatchAuditIntents(null, AUDITOR);
    const firstOpId = (rpcMock.calls[0].args as Record<string, unknown>).p_decision_op_id;
    // Clear the recorded "Submitted" state to force a second dispatch of the same intent.
    await db.periods.update(submitted.localId, { offlineAuditServerStatus: null });
    await dispatchAuditIntents(null, AUDITOR);
    const secondOpId = (rpcMock.calls[1].args as Record<string, unknown>).p_decision_op_id;
    expect(secondOpId).toBe(firstOpId);
  });
});

describe("changed submission — flagged, not approved", () => {
  it("flags content_changed and never calls the RPC when the local submission drifted", async () => {
    const submitted = await captureAndSubmit();
    await recordAndConfirm(submitted.localId);
    await markCaptureSynced(submitted.localId);
    // Simulate a re-submission after review: the frozen content hash + revision advance.
    await db.periods.update(submitted.localId, {
      submittedContentHash: "different-hash",
      completeCaptureRevision: 2,
    });

    const report = await dispatchAuditIntents(null, AUDITOR);
    expect(report).toMatchObject({ flagged: 1, approved: 0, attempted: 0 });
    expect(rpcMock.calls).toHaveLength(0);
    const after = (await db.periods.get(submitted.localId))!;
    expect(after.offlineAuditFlagReason).toBe("content_changed");
    expect(after.offlineAuditServerStatus ?? null).toBeNull();
    expect(deriveAuditIntentState(after)).toBe("flagged");
  });
});

describe("server verification failure — flagged, not approved", () => {
  it("flags the server errcode and does not approve", async () => {
    const submitted = await captureAndSubmit();
    await recordAndConfirm(submitted.localId);
    await markCaptureSynced(submitted.localId);
    rpcMock.result = { data: null, error: { message: "not_review_ready" } };

    const report = await dispatchAuditIntents(null, AUDITOR);
    expect(report).toMatchObject({ flagged: 1, approved: 0, attempted: 1 });
    const after = (await db.periods.get(submitted.localId))!;
    expect(after.offlineAuditFlagReason).toBe("not_review_ready");
    expect(after.offlineAuditServerStatus ?? null).toBeNull();
    expect(deriveAuditIntentState(after)).toBe("flagged");

    // The flag is recoverable: a later successful run clears it and finalises.
    rpcMock.result = { data: { status: "AuditApproved", signoffs: 2 }, error: null };
    const retry = await dispatchAuditIntents(null, AUDITOR);
    expect(retry).toMatchObject({ approved: 1 });
    expect((await db.periods.get(submitted.localId))!.offlineAuditFlagReason ?? null).toBeNull();
  });
});

describe("actor isolation — a decision is only relayed under the identity that recorded it", () => {
  it("does not dispatch the Auditor's intent under the Treasurer's reconnect", async () => {
    const submitted = await captureAndSubmit();
    await recordAndConfirm(submitted.localId);
    await markCaptureSynced(submitted.localId);

    const report = await dispatchAuditIntents(null, TREASURER);
    expect(report).toMatchObject({ attempted: 0, approved: 0, firstSignoff: 0, waiting: 0 });
    expect(rpcMock.calls).toHaveLength(0);
    expect((await db.periods.get(submitted.localId))!.offlineAuditServerStatus ?? null).toBeNull();
  });

  it("fail-closed: a missing actor dispatches nothing", async () => {
    const submitted = await captureAndSubmit();
    await recordAndConfirm(submitted.localId);
    await markCaptureSynced(submitted.localId);
    const report = await dispatchAuditIntents(null, null);
    expect(rpcMock.calls).toHaveLength(0);
    expect(report).toMatchObject({ attempted: 0, waiting: 0, approved: 0 });
  });
});
