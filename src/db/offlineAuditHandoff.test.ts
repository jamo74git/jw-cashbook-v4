// ─────────────────────────────────────────────────────────────────────────────
// Phase 2 — shared-device offline audit handoff (LOCAL only; no upload).
//
// Proves the data-layer guarantees for the no-connectivity handoff:
//   - the Treasurer captures + submits into Dexie under the TREASURER's identity;
//   - the Auditor records approval OFFLINE under the AUDITOR's identity, with a visible
//     "Approval pending sync" status;
//   - switching the active offline profile (Treasurer -> Auditor) NEVER reattributes,
//     uploads, or discards the other person's queued capture + proofs;
//   - the Auditor may act ONLY on a submitted period within their authorised scope
//     (fail-closed on out-of-scope / not-submitted / self-review / ineligible role);
//   - mixed roles and multiple congregation assignments are honoured per scope.
//
// Pure Dexie on fake-indexeddb; no Supabase, no network.
// ─────────────────────────────────────────────────────────────────────────────

import "fake-indexeddb/auto";
import { describe, it, expect, beforeEach } from "vitest";
import { db, type LocalPeriod } from "@/db/schema";
import {
  getOrCreateLocalPeriod,
  addLineItem,
  submitPeriod,
  getLocalAuditQueue,
  recordOfflineAuditApproval,
  offlineAuditStatusLabel,
} from "@/db/captureRepo";
import { filterQueueForActor } from "@/utils/syncActor";

const TREASURER = "treasurer-user";
const AUDITOR = "auditor-user";
const CONG_A = "cong-A";
const CONG_B = "cong-B";

/** Treasurer captures a period with a proof, then submits it (hands it off locally). */
async function captureAndSubmit(opts: {
  userId: string;
  congregationId: string;
  weekKey: string;
  week: number;
}): Promise<LocalPeriod> {
  const p = await getOrCreateLocalPeriod({
    congregationId: opts.congregationId,
    weekKey: opts.weekKey,
    service: "AM",
    year: 2020,
    month: 1,
    week: opts.week,
    userId: opts.userId,
  });
  const lineId = await addLineItem(p.localId, "Members", { officer_id: "o1", type: "EFT", amount: 100, transaction_date: "2020-01-01" });
  // Attach a proof blob so the audit review has evidence to inspect.
  await db.lineItems.update(lineId, {
    proofBlob: new Blob(["proof-bytes"], { type: "image/jpeg" }),
    proofFileName: "proof.jpg",
    proof_status: "Pending",
  });
  await submitPeriod(p.localId, {
    signOff: { role: "Treasurer", isException: false, completedByUserId: opts.userId },
  });
  return (await db.periods.get(p.localId))!;
}

beforeEach(async () => {
  await db.periods.clear();
  await db.lineItems.clear();
  await db.syncMeta.clear();
});

describe("getLocalAuditQueue — scope + submitted-only", () => {
  it("returns only locally-submitted periods inside the auditor's scope", async () => {
    const submittedA = await captureAndSubmit({ userId: TREASURER, congregationId: CONG_A, weekKey: "2020-01-W1", week: 1 });
    // A draft (not handed off) and an out-of-scope submission must be excluded.
    await getOrCreateLocalPeriod({ congregationId: CONG_A, weekKey: "2020-01-W2", service: "AM", year: 2020, month: 1, week: 2, userId: TREASURER });
    await captureAndSubmit({ userId: TREASURER, congregationId: CONG_B, weekKey: "2020-01-W1", week: 1 });

    const queue = await getLocalAuditQueue([CONG_A]);
    expect(queue.map((p) => p.localId)).toEqual([submittedA.localId]);
  });

  it("is fail-closed: an empty scope yields an empty queue", async () => {
    await captureAndSubmit({ userId: TREASURER, congregationId: CONG_A, weekKey: "2020-01-W1", week: 1 });
    expect(await getLocalAuditQueue([])).toEqual([]);
  });
});

describe("recordOfflineAuditApproval — identity + queue preservation (Treasurer -> Auditor)", () => {
  it("records approval under the auditor and preserves the treasurer's queue + proofs + identity", async () => {
    const submitted = await captureAndSubmit({ userId: TREASURER, congregationId: CONG_A, weekKey: "2020-01-W1", week: 1 });
    // The Treasurer also has an unrelated draft queued — their own work, must survive.
    const draft = await getOrCreateLocalPeriod({ congregationId: CONG_A, weekKey: "2020-01-W2", service: "AM", year: 2020, month: 1, week: 2, userId: TREASURER });

    const res = await recordOfflineAuditApproval({
      periodLocalId: submitted.localId,
      auditorUserId: AUDITOR,
      auditorRole: "Auditor",
      congregationIds: [CONG_A],
      comment: "Verified on shared device",
    });
    expect(res.ok).toBe(true);

    const after = (await db.periods.get(submitted.localId))!;
    // Audit decision under the AUDITOR's identity.
    expect(after.offlineAuditDecision).toBe("approved");
    expect(after.offlineAuditByUserId).toBe(AUDITOR);
    expect(after.offlineAuditByRole).toBe("Auditor");
    expect(after.offlineAuditComment).toBe("Verified on shared device");
    expect(offlineAuditStatusLabel(after)).toBe("Approval pending sync");

    // Treasurer's capture identity + sync queue are UNTOUCHED (no reattribution/upload/discard).
    expect(after.capturedByUserId).toBe(TREASURER);
    expect(after.localStatus).toBe("pending"); // still the Treasurer's capture to sync
    expect(after.status).toBe("Submitted"); // not locally flipped to AuditApproved
    expect(after.syncAttempts).toBe(submitted.syncAttempts);

    // Proof blob survives intact under the submitted period.
    const items = await db.lineItems.where("periodLocalId").equals(submitted.localId).toArray();
    expect(items[0].proofBlob).toBeInstanceOf(Blob);

    // The Treasurer's own draft is still their work.
    const draftAfter = (await db.periods.get(draft.localId))!;
    expect(draftAfter.capturedByUserId).toBe(TREASURER);

    // A sync pass under EITHER identity only ever sees that identity's captures; the audit
    // decision never turns the Treasurer's queue into the Auditor's (shared-device isolation).
    const all = await db.periods.toArray();
    const treasurerQueue = filterQueueForActor(all, { actorUserId: TREASURER });
    const auditorQueue = filterQueueForActor(all, { actorUserId: AUDITOR });
    expect(treasurerQueue.map((p) => p.localId).sort()).toEqual([submitted.localId, draft.localId].sort());
    expect(auditorQueue).toEqual([]); // the Auditor captured nothing
  });

  it("is idempotent-safe: re-recording keeps the same auditor attribution", async () => {
    const submitted = await captureAndSubmit({ userId: TREASURER, congregationId: CONG_A, weekKey: "2020-01-W1", week: 1 });
    await recordOfflineAuditApproval({ periodLocalId: submitted.localId, auditorUserId: AUDITOR, auditorRole: "Auditor", congregationIds: [CONG_A] });
    const again = await recordOfflineAuditApproval({ periodLocalId: submitted.localId, auditorUserId: AUDITOR, auditorRole: "Auditor", congregationIds: [CONG_A] });
    expect(again.ok).toBe(true);
    const after = (await db.periods.get(submitted.localId))!;
    expect(after.offlineAuditByUserId).toBe(AUDITOR);
    expect(after.capturedByUserId).toBe(TREASURER);
  });
});

describe("recordOfflineAuditApproval — fail-closed guards", () => {
  it("refuses an out-of-scope period", async () => {
    const submitted = await captureAndSubmit({ userId: TREASURER, congregationId: CONG_B, weekKey: "2020-01-W1", week: 1 });
    const res = await recordOfflineAuditApproval({ periodLocalId: submitted.localId, auditorUserId: AUDITOR, auditorRole: "Auditor", congregationIds: [CONG_A] });
    expect(res).toEqual({ ok: false, reason: "out_of_scope" });
    expect((await db.periods.get(submitted.localId))!.offlineAuditDecision ?? null).toBeNull();
  });

  it("refuses a period that was never submitted (still a local draft)", async () => {
    const draft = await getOrCreateLocalPeriod({ congregationId: CONG_A, weekKey: "2020-01-W1", service: "AM", year: 2020, month: 1, week: 1, userId: TREASURER });
    const res = await recordOfflineAuditApproval({ periodLocalId: draft.localId, auditorUserId: AUDITOR, auditorRole: "Auditor", congregationIds: [CONG_A] });
    expect(res).toEqual({ ok: false, reason: "not_submitted" });
  });

  it("refuses self-review (the capturer may not approve their own submission)", async () => {
    const submitted = await captureAndSubmit({ userId: TREASURER, congregationId: CONG_A, weekKey: "2020-01-W1", week: 1 });
    const res = await recordOfflineAuditApproval({ periodLocalId: submitted.localId, auditorUserId: TREASURER, auditorRole: "Auditor", congregationIds: [CONG_A] });
    expect(res).toEqual({ ok: false, reason: "self_review" });
  });

  it("is Auditor-only: refuses Treasurer/Secretary AND the Elder/Chairperson 'O' override holders (finding 1)", async () => {
    const submitted = await captureAndSubmit({ userId: TREASURER, congregationId: CONG_A, weekKey: "2020-01-W1", week: 1 });
    // No audit.approve at all (Treasurer/Secretary) AND 'O' override holders (Elder/Chairperson):
    // an unlogged offline override would break invariant #6, so offline approval is the
    // Auditor's 'A' signature only — all routed through the matrix, never a role string.
    for (const role of ["Treasurer", "Secretary", "Elder", "Chairperson"] as const) {
      const res = await recordOfflineAuditApproval({ periodLocalId: submitted.localId, auditorUserId: "other-user", auditorRole: role, congregationIds: [CONG_A] });
      expect(res).toEqual({ ok: false, reason: "ineligible_role" });
    }
    // The Auditor ('A') is admitted.
    const ok = await recordOfflineAuditApproval({ periodLocalId: submitted.localId, auditorUserId: AUDITOR, auditorRole: "Auditor", congregationIds: [CONG_A] });
    expect(ok.ok).toBe(true);
  });

  it("refuses a non-existent period", async () => {
    const res = await recordOfflineAuditApproval({ periodLocalId: "nope", auditorUserId: AUDITOR, auditorRole: "Auditor", congregationIds: [CONG_A] });
    expect(res).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("content anchor — Auditor approves the EXACT submitted version", () => {
  it("freezes submittedContentHash at submit and approves when content is unchanged", async () => {
    const submitted = await captureAndSubmit({ userId: TREASURER, congregationId: CONG_A, weekKey: "2020-01-W1", week: 1 });
    expect(submitted.submittedContentHash).toBeTruthy();
    // A proof finishing its upload after submit must NOT be treated as content drift.
    const items = await db.lineItems.where("periodLocalId").equals(submitted.localId).toArray();
    await db.lineItems.update(items[0].localId, { proof_status: "Uploaded", serverId: "srv-1", localStatus: "synced" });
    const res = await recordOfflineAuditApproval({ periodLocalId: submitted.localId, auditorUserId: AUDITOR, auditorRole: "Auditor", congregationIds: [CONG_A] });
    expect(res.ok).toBe(true);
  });

  it("fails closed when the line-item content drifts after submit (amount changed)", async () => {
    const submitted = await captureAndSubmit({ userId: TREASURER, congregationId: CONG_A, weekKey: "2020-01-W1", week: 1 });
    const items = await db.lineItems.where("periodLocalId").equals(submitted.localId).toArray();
    await db.lineItems.update(items[0].localId, { amount: 999 });
    const res = await recordOfflineAuditApproval({ periodLocalId: submitted.localId, auditorUserId: AUDITOR, auditorRole: "Auditor", congregationIds: [CONG_A] });
    expect(res).toEqual({ ok: false, reason: "content_changed" });
    // No decision recorded; the Treasurer's capture is untouched.
    const after = (await db.periods.get(submitted.localId))!;
    expect(after.offlineAuditDecision ?? null).toBeNull();
    expect(after.capturedByUserId).toBe(TREASURER);
  });

  it("fails closed when a new line item is added after submit", async () => {
    const submitted = await captureAndSubmit({ userId: TREASURER, congregationId: CONG_A, weekKey: "2020-01-W1", week: 1 });
    await addLineItem(submitted.localId, "Members", { officer_id: "o2", type: "Cash", amount: 50 });
    const res = await recordOfflineAuditApproval({ periodLocalId: submitted.localId, auditorUserId: AUDITOR, auditorRole: "Auditor", congregationIds: [CONG_A] });
    expect(res).toEqual({ ok: false, reason: "content_changed" });
  });
});

describe("mixed roles / multiple congregation assignments", () => {
  it("an auditor assigned to several congregations sees submissions across exactly those scopes", async () => {
    const a = await captureAndSubmit({ userId: TREASURER, congregationId: CONG_A, weekKey: "2020-01-W1", week: 1 });
    const b = await captureAndSubmit({ userId: "chair-user", congregationId: CONG_B, weekKey: "2020-01-W1", week: 1 });
    await captureAndSubmit({ userId: TREASURER, congregationId: "cong-C", weekKey: "2020-01-W1", week: 1 }); // not in scope

    const queue = await getLocalAuditQueue([CONG_A, CONG_B]);
    expect(queue.map((p) => p.localId).sort()).toEqual([a.localId, b.localId].sort());

    // Approving each stays within its own congregation and under the auditor's identity.
    expect((await recordOfflineAuditApproval({ periodLocalId: a.localId, auditorUserId: AUDITOR, auditorRole: "Auditor", congregationIds: [CONG_A, CONG_B] })).ok).toBe(true);
    expect((await recordOfflineAuditApproval({ periodLocalId: b.localId, auditorUserId: AUDITOR, auditorRole: "Auditor", congregationIds: [CONG_A, CONG_B] })).ok).toBe(true);
    expect((await db.periods.get(a.localId))!.offlineAuditByUserId).toBe(AUDITOR);
    expect((await db.periods.get(b.localId))!.capturedByUserId).toBe("chair-user");
  });
});
