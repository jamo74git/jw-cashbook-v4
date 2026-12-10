// ─────────────────────────────────────────────────────────────────────────────
// OFFLINE AUDIT REVIEW (Phase 2 — shared-device handoff, no connectivity, no upload).
//
// Lets an Auditor, unlocked under THEIR OWN offline profile, review a period the
// Treasurer captured + submitted into Dexie on this device — the EXACT local
// submission, including its locally-held proof blobs — within their authorised
// congregation scope, and record an approval OFFLINE with a visible
// "Approval pending sync" status.
//
// All gating routes through the permission matrix (steering #1). The decision is
// stored under the Auditor's identity via recordOfflineAuditApproval, which never
// reattributes, uploads, or discards the Treasurer's queued capture + proofs. The
// server performs the authoritative AuditApproved finalisation + actor/authority
// verification on reconnect (Phase 3 — not built here).
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useState } from "react";
import { getCurrentIdentity, type CurrentIdentity } from "@/lib/identity";
import { hasPermission, canRecordOfflineAuditApproval } from "@/lib/permissions";
import {
  getLocalAuditQueue,
  getLineItems,
  recordOfflineAuditApproval,
  offlineAuditStatusLabel,
} from "@/db/captureRepo";
import {
  sectionTotals,
  incomeTotal,
  expensesTotal,
  type CaptureItem,
  type ItemType,
} from "@/lib/captureTotals";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { LocalPeriod, LocalLineItem } from "@/db/schema";
import type { LineSection } from "@/lib/types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const money = (n: number) => `R${n.toFixed(2)}`;
const periodLabel = (p: LocalPeriod) => `${MONTHS[p.month - 1]} ${p.year} — Week ${p.week} (${p.service})`;

/** Open a locally-held proof blob in a new tab (offline-safe; revokes the url after use). */
function LocalProof({ blob, label = "proof" }: { blob: Blob | null; label?: string }) {
  if (!blob) return <span className="text-[10px] text-muted-foreground">no {label}</span>;
  return (
    <button
      type="button"
      className="text-[11px] underline text-blue-700 dark:text-blue-400"
      onClick={() => {
        const url = URL.createObjectURL(blob);
        window.open(url, "_blank", "noopener");
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }}
      title={`View ${label} (held locally on this device)`}
    >
      View {label}
    </button>
  );
}

export function OfflineAuditReview() {
  const [identity, setIdentity] = useState<CurrentIdentity | null | undefined>(undefined);
  const [queue, setQueue] = useState<LocalPeriod[]>([]);
  const [selected, setSelected] = useState<LocalPeriod | null>(null);
  const [items, setItems] = useState<LocalLineItem[]>([]);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Offline scope = the auditor's single cached congregation (fail-closed when absent).
  // KNOWN LIMITATION (by design for Phase 2): a multi-assignment Auditor only sees
  // submissions for the ONE congregation on the active offline profile — this is not full
  // multi-scope support. Reviewing another assignment offline needs that profile unlocked;
  // reconnect (online) resolves the full set. Fail-closed and acceptable for this phase.
  const scope = identity?.congregationId ? [identity.congregationId] : [];

  const refreshQueue = useCallback(async () => {
    setQueue(await getLocalAuditQueue(scope));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity?.congregationId]);

  useEffect(() => {
    (async () => {
      const id = await getCurrentIdentity();
      setIdentity(id);
    })();
  }, []);

  useEffect(() => {
    if (identity) void refreshQueue();
  }, [identity, refreshQueue]);

  async function openPeriod(p: LocalPeriod) {
    setError(null);
    setSelected(p);
    setItems(await getLineItems(p.localId));
  }

  async function approve() {
    if (!selected || !identity) return;
    setProcessing(true);
    setError(null);
    const res = await recordOfflineAuditApproval({
      periodLocalId: selected.localId,
      auditorUserId: identity.userId,
      auditorRole: identity.role,
      congregationIds: scope,
      comment: null,
    });
    setProcessing(false);
    if (!res.ok) {
      setError(
        res.reason === "self_review"
          ? "You submitted this period, so you cannot audit it. A different reviewer must approve."
          : res.reason === "out_of_scope"
            ? "This period is outside your authorised congregation."
            : res.reason === "ineligible_role"
              ? "Your role cannot record an audit approval."
              : res.reason === "content_changed"
                ? "This submission changed after it was handed off. Ask the Treasurer to re-submit before approval."
                : "This period is not available for approval.",
      );
      return;
    }
    setSelected(res.period);
    await refreshQueue();
  }

  if (identity === undefined) return <p className="p-6 text-sm text-muted-foreground">Loading…</p>;
  if (!identity) return null; // route guard handles the redirect to login

  if (!hasPermission(identity.role, "audit.view_queue")) {
    return <p className="p-6 text-sm text-destructive">Access denied. Auditor role required.</p>;
  }

  // Auditor-only (audit.approve "A"), routed through the matrix (finding-1 decision). An
  // Elder/Chairperson "O" override holder may view the queue but cannot record an offline
  // approval; they continue to approve online under the existing workflow.
  const canApprove = canRecordOfflineAuditApproval(identity.role);

  // Totals for the selected period (reuses the shared capture math).
  const ci: CaptureItem[] = items.map((i) => ({
    section: i.section as LineSection,
    item_type: i.item_type as ItemType,
    amount: Number(i.amount),
    proof_status: i.proof_status,
    item_count: i.item_count,
  }));
  const sec = sectionTotals(ci);
  const income = incomeTotal(ci);
  const expensesT = expensesTotal(ci);
  const decided = selected ? offlineAuditStatusLabel(selected) : null;

  return (
    <div className="mx-auto max-w-3xl p-4 space-y-4">
      <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
        Offline audit — reviewing submissions captured on this device. Approvals are recorded
        locally as <b>Approval pending sync</b> and finalised on the server when you reconnect.
      </div>

      <div>
        <h1 className="text-lg font-bold tracking-tight">Offline Audit Queue</h1>
        <p className="text-xs text-muted-foreground">
          {identity.role} · {identity.congregationName ?? "No congregation"}
        </p>
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Submissions on this device</CardTitle></CardHeader>
        <CardContent className="space-y-1">
          {queue.length === 0 ? (
            <p className="text-xs text-muted-foreground">No submitted periods waiting for review on this device.</p>
          ) : (
            queue.map((p) => {
              const label = offlineAuditStatusLabel(p);
              return (
                <button
                  key={p.localId}
                  onClick={() => void openPeriod(p)}
                  className={`w-full flex items-center justify-between rounded border px-3 py-2 text-left text-xs hover:bg-muted ${
                    selected?.localId === p.localId ? "border-primary bg-primary/5" : ""
                  }`}
                >
                  <span className="font-medium">{periodLabel(p)}</span>
                  <Badge variant="outline" className={`text-[9px] ${label ? "border-green-300 bg-green-50 text-green-700" : "border-orange-300 bg-orange-50 text-orange-700"}`}>
                    {label ?? "Pending review"}
                  </Badge>
                </button>
              );
            })
          )}
        </CardContent>
      </Card>

      {selected && (
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm">{periodLabel(selected)}</CardTitle>
              {decided && (
                <Badge variant="outline" className="text-[9px] border-green-300 bg-green-50 text-green-700">
                  {decided}
                </Badge>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="pb-1 pr-2">Section</th>
                  <th className="pb-1 pr-2">Type</th>
                  <th className="pb-1 pr-2 text-right">Amount</th>
                  <th className="pb-1">Proof</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.localId} className="border-b last:border-0">
                    <td className="py-1 pr-2">{i.section}</td>
                    <td className="py-1 pr-2">{i.item_type}</td>
                    <td className="py-1 pr-2 text-right font-medium">{money(Number(i.amount))}</td>
                    <td className="py-1"><LocalProof blob={i.proofBlob} /></td>
                  </tr>
                ))}
                {items.length === 0 && (
                  <tr><td colSpan={4} className="py-2 text-muted-foreground">No line items (zero-value submission).</td></tr>
                )}
              </tbody>
            </table>

            <div className="flex flex-wrap gap-4 text-[11px] text-muted-foreground">
              <span>Members: {money(sec.Members)}</span>
              <span>Officers: {money(sec.Officers)}</span>
              <span>Burial: {money(sec.Burial)}</span>
              <span>Expenses: {money(expensesT)}</span>
              <span className="font-semibold text-foreground">Net: {money(income - expensesT)}</span>
            </div>

            {selected.depositBlob && (
              <div className="text-[11px]">Deposit slip: <LocalProof blob={selected.depositBlob} label="deposit slip" /></div>
            )}

            {error && <p role="alert" className="text-xs text-destructive">{error}</p>}

            {decided ? (
              <p className="text-xs text-green-700 dark:text-green-400">
                Approval recorded offline — it will be submitted for server verification when this device reconnects.
              </p>
            ) : canApprove ? (
              <Button onClick={() => void approve()} disabled={processing} className="w-full">
                {processing ? "Recording…" : "Approve (pending sync)"}
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">Your role can review but not record an audit approval.</p>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
