// ─────────────────────────────────────────────────────────────────────────────
// OFFLINE AUDIT RELAY PANEL (Phase 3 — online, authenticated session).
//
// Surfaced on the online Auditor dashboard. It lists the audit decisions THIS auditor
// recorded offline on this device, with their distinct, visible states (saved on device /
// waiting for sync / recorded 1-of-2 / approved on server / needs attention). An offline
// decision is only a DRAFT INTENT: the auditor must confirm, in this authenticated session,
// the exact submitted version they are approving (WYSIWYS) before "Submit for verification"
// replays it into cashbook_review_decision under their own JWT. The server re-derives
// authority, independence, the two-person rule and review-ready; a changed submission or a
// failed verification is flagged here, never silently approved.
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useState } from "react";
import { db, type LocalPeriod } from "@/db/schema";
import { confirmOfflineAuditForSync } from "@/db/captureRepo";
import { syncPending } from "@/utils/syncEngine";
import {
  deriveAuditIntentState,
  auditIntentStateLabel,
  auditRelayFlagMessage,
  type AuditIntentState,
  type AuditRelayFlag,
} from "@/utils/auditRelay";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const periodLabel = (p: LocalPeriod) => `${MONTHS[p.month - 1]} ${p.year} — Week ${p.week} (${p.service})`;

const STATE_BADGE: Record<AuditIntentState, string> = {
  none: "",
  savedOnDevice: "border-slate-300 bg-slate-50 text-slate-700",
  waitingForSync: "border-blue-300 bg-blue-50 text-blue-700",
  awaitingSecondSignoff: "border-amber-300 bg-amber-50 text-amber-700",
  serverApproved: "border-green-300 bg-green-50 text-green-700",
  flagged: "border-red-300 bg-red-50 text-red-700",
};

export function OfflineAuditRelayPanel({
  auditorUserId,
  congregationId,
}: {
  auditorUserId: string;
  congregationId: string | null;
}) {
  const [intents, setIntents] = useState<LocalPeriod[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const rows = await db.periods.toArray();
    setIntents(
      rows.filter((p) => p.offlineAuditDecision === "approved" && p.offlineAuditByUserId === auditorUserId)
    );
  }, [auditorUserId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function confirm(p: LocalPeriod) {
    setBusy(true);
    setNotice(null);
    const res = await confirmOfflineAuditForSync({ periodLocalId: p.localId, auditorUserId });
    setBusy(false);
    if (!res.ok) {
      setNotice(
        res.reason === "content_changed"
          ? "That submission changed after you reviewed it. Re-review the current version before approval."
          : res.reason === "wrong_actor"
            ? "This decision was recorded under a different identity and cannot be confirmed here."
            : "This decision is not available to confirm."
      );
      return;
    }
    await refresh();
  }

  async function submitAll() {
    setBusy(true);
    setNotice(null);
    // Actor-isolated sync run: reconciles this auditor's queue and relays their confirmed
    // audit decisions in order (capture/proofs first, then the approval).
    await syncPending(new Date(), congregationId ?? undefined, { actorUserId: auditorUserId }).catch(() => {});
    setBusy(false);
    await refresh();
  }

  if (intents.length === 0) return null;

  const hasConfirmable = intents.some(
    (p) => deriveAuditIntentState(p) === "savedOnDevice" || deriveAuditIntentState(p) === "waitingForSync"
  );

  return (
    <Card className="border-blue-200 bg-blue-50/30">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">Offline audit decisions on this device</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-[11px] text-muted-foreground">
          Decisions you recorded offline are drafts until you confirm the exact submitted version
          and the server verifies your authority. Confirm each, then submit for verification.
        </p>
        {intents.map((p) => {
          const state = deriveAuditIntentState(p);
          return (
            <div key={p.localId} className="flex items-center justify-between gap-2 rounded border bg-background px-3 py-2 text-xs">
              <div className="min-w-0">
                <div className="font-medium">{periodLabel(p)}</div>
                {state === "flagged" && p.offlineAuditFlagReason && (
                  <div className="text-[10px] text-red-700">
                    {auditRelayFlagMessage(p.offlineAuditFlagReason as AuditRelayFlag)}
                  </div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Badge variant="outline" className={`text-[9px] ${STATE_BADGE[state]}`}>
                  {auditIntentStateLabel(state)}
                </Badge>
                {state === "savedOnDevice" && (
                  <Button size="sm" variant="outline" className="h-6 text-[10px]" disabled={busy} onClick={() => void confirm(p)}>
                    Confirm version
                  </Button>
                )}
              </div>
            </div>
          );
        })}
        {hasConfirmable && (
          <Button size="sm" className="w-full" disabled={busy} onClick={() => void submitAll()}>
            {busy ? "Submitting…" : "Submit confirmed approvals for verification"}
          </Button>
        )}
        {notice && <p role="alert" className="text-[11px] text-destructive">{notice}</p>}
      </CardContent>
    </Card>
  );
}
