import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { resolveAccess } from "@/lib/routeGuard";
import { getDashboardRoute } from "@/lib/permissions";
import { getSession } from "@/services/authService";
import * as capture from "@/db/captureRepo";
import { refreshReferenceCache } from "@/utils/cacheLoader";
import { syncPeriodsFromServer } from "@/utils/serverPeriodSync";
import { createClient } from "@/lib/supabase/client";
import { db } from "@/db/schema";
import { getOacWeeks, getCurrentOacWeek, isFutureOacService, type OacWeek } from "@/lib/oacWeeks";
import { periodStatusLabel } from "@/lib/statusLabels";
import { CashbookForm } from "@/components/CashbookForm";
import { Button } from "@/components/ui/button";
import type { LocalPeriod, OfficerLookup } from "@/db/schema";
import type { Role } from "@/lib/types";

/**
 * Treasurer capture workspace. Resolves role + congregation, offers OAC week + AM/PM
 * selection, resolves (or creates) the local provisional period, and renders the
 * cashbook form bound to Dexie. Fully offline-capable once reference data is cached.
 */
export function CapturePage() {
  const [ctx, setCtx] = useState<
    | { status: "loading" }
    | { status: "error"; message: string }
    | { status: "ready"; role: Role; congregationId: string; userId: string }
  >({ status: "loading" });

  const [weeks, setWeeks] = useState<OacWeek[]>([]);
  const [base, setBase] = useState<{ year: number; month: number }>({ year: 0, month: 0 });
  const [weekKey, setWeekKey] = useState("");
  const [service, setService] = useState<"AM" | "PM">("AM");
  const [officers, setOfficers] = useState<OfficerLookup[]>([]);
  const [proofMandatory, setProofMandatory] = useState(false);
  const [period, setPeriod] = useState<LocalPeriod | null>(null);
  const [futureBlocked, setFutureBlocked] = useState(false); // Task 2: future service date selected
  // Bug 2: separate error state for priest roster refresh failure (congregation context is valid).
  const [priestRefreshError, setPriestRefreshError] = useState<string | null>(null);
  // Bug 1: non-blocking flag when the online server period refresh could not fetch; capture
  // still proceeds from local Dexie data.
  const [periodRefreshFailed, setPeriodRefreshFailed] = useState(false);
  const { periodLocalId } = useParams<{ periodLocalId?: string }>();
  const navigate = useNavigate();

  // Resolve role + congregation once.
  useEffect(() => {
    (async () => {
      const access = await resolveAccess();
      const session = getSession();
      const role = (access?.role ?? session?.role) as Role | undefined;
      const userId = access?.user_id ?? session?.userId ?? "";
      if (!role) {
        setCtx({ status: "error", message: "No active session." });
        return;
      }
      const existing = await capture.listPeriods();
      const congregationId = access?.congregation_id ?? existing[0]?.congregationId ?? null;
      if (!congregationId) {
        setCtx({
          status: "error",
          message: "No congregation context yet. Connect online once to initialise, then capture offline.",
        });
        return;
      }

      // Bug 1: When online, hydrate Dexie with server records before reading local data.
      // Consume the result so a failed fetch surfaces a non-blocking banner (capture still
      // proceeds from local data) rather than silently appearing empty.
      let periodFetchFailed = false;
      if (typeof navigator === "undefined" || navigator.onLine) {
        try {
          const syncResult = await syncPeriodsFromServer(congregationId);
          if (!syncResult.fetchSucceeded) periodFetchFailed = true;
        } catch (syncErr) {
          console.warn("[CapturePage] server period sync failed; using local data:", syncErr);
          periodFetchFailed = true;
        }
      }
      setPeriodRefreshFailed(periodFetchFailed);

      // Open a specific week by its stable local id when routed as /capture/:id,
      // initialising the month + week + service FROM that period (not the current
      // week) so the correct period opens. Falls back to the current week otherwise.
      let initial = getCurrentOacWeek();
      const targeted = periodLocalId ? await capture.getPeriod(periodLocalId) : undefined;
      if (targeted) {
        initial = { year: targeted.year, month: targeted.month, weekKey: targeted.weekKey };
        setService(targeted.service);
        setPeriod(targeted);
      }
      setBase({ year: initial.year, month: initial.month });
      setWeeks(getOacWeeks(initial.year, initial.month));
      setWeekKey(initial.weekKey);

      // Bug 2: Check for Priest availability, not just empty officer cache.
      let cachedOfficers = await capture.listOfficers(congregationId);
      const isOnline = typeof navigator === "undefined" || navigator.onLine;
      const hasPriest = cachedOfficers.some((o) => o.rank === "Priest" && o.is_active);

      if (isOnline && (!hasPriest)) {
        // No eligible Priest cached (even if Underdeacons are present) — refresh once.
        try {
          setPriestRefreshError(null);
          await refreshReferenceCache();
          cachedOfficers = await capture.listOfficers(congregationId);
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Failed to refresh officer roster";
          console.warn("[CapturePage] priest roster refresh failed:", msg);
          setPriestRefreshError(msg);
          // Keep the existing cache — do not clear cachedOfficers.
        }
      }

      setOfficers(cachedOfficers);
      setProofMandatory(await capture.getProofMandatory(congregationId));
      setCtx({ status: "ready", role, congregationId, userId });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodLocalId]);

  // Retry the priest roster refresh (shown when priestRefreshError is set).
  const retryPriestRefresh = useCallback(async () => {
    if (ctx.status !== "ready") return;
    setPriestRefreshError(null);
    try {
      await refreshReferenceCache();
      const updated = await capture.listOfficers(ctx.congregationId);
      setOfficers(updated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to refresh officer roster";
      setPriestRefreshError(msg);
    }
  }, [ctx]);

  // Resolve/create the local period whenever week or service changes.
  const resolvePeriod = useCallback(async () => {
    if (ctx.status !== "ready" || !weekKey) return;
    const wk = weeks.find((w) => w.weekKey === weekKey);
    // Task 2: do not create/open a future-dated service (the data layer also guards). Current and
    // past (catch-up) weeks are allowed; existing records are never changed here.
    if (isFutureOacService(base.year, base.month, wk?.weekNum ?? 1)) {
      setFutureBlocked(true);
      setPeriod(null);
      return;
    }
    setFutureBlocked(false);

    // Bug 1: when online, check Dexie first by naturalKey; if not found, query the server
    // before creating a new Draft. This avoids creating duplicate empty periods when server
    // records already exist.
    const naturalKey = `${ctx.congregationId}|${weekKey}|${service}`;
    const inDexie = await db.periods.where("naturalKey").equals(naturalKey).first();
    if (inDexie) {
      setPeriod(inDexie);
      return;
    }

    const isOnline = typeof navigator === "undefined" || navigator.onLine;
    if (isOnline) {
      // Not in Dexie — check the server before creating a Draft.
      try {
        const supabase = createClient();
        const { data: serverRows } = await supabase
          .from("cashbook_period")
          .select("id")
          .eq("congregation_id", ctx.congregationId)
          .eq("week_key", weekKey)
          .eq("service", service)
          .limit(1);
        if (serverRows && serverRows.length > 0) {
          // Server has this period — reconcile it into Dexie, then read it back.
          await syncPeriodsFromServer(ctx.congregationId);
          const reconciled = await db.periods.where("naturalKey").equals(naturalKey).first();
          if (reconciled) {
            setPeriod(reconciled);
            return;
          }
        }
      } catch {
        // Network error — fall through to local creation below.
      }
    }

    // Period is confirmed absent on the server (or we are offline): create a Draft.
    const p = await capture.getOrCreateLocalPeriod({
      congregationId: ctx.congregationId,
      weekKey,
      service,
      year: base.year,
      month: base.month,
      week: wk?.weekNum ?? 1,
      userId: ctx.userId,
    });
    setPeriod(p);
  }, [ctx, weekKey, service, weeks, base]);

  useEffect(() => {
    void resolvePeriod();
  }, [resolvePeriod]);

  const reloadPeriod = useCallback(async () => {
    if (period) {
      const p = await capture.getPeriod(period.localId);
      if (p) setPeriod(p);
    }
  }, [period]);

  if (ctx.status === "loading") return <p className="text-sm text-muted-foreground">Loading capture…</p>;
  if (ctx.status === "error") return <p className="text-sm text-destructive">{ctx.message}</p>;

  return (
    <div className="max-w-5xl mx-auto space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h1 className="text-lg font-bold">Cashbook Capture</h1>
        <div className="flex items-center gap-2 text-xs">
          <select
            className="h-8 rounded border border-input bg-background px-2 text-xs max-w-[220px]"
            value={weekKey}
            onChange={(e) => setWeekKey(e.target.value)}
          >
            {weeks.map((w) => (
              <option key={w.weekKey} value={w.weekKey}>
                {w.label}
              </option>
            ))}
          </select>
          <select
            className="h-8 w-16 rounded border border-input bg-background px-2 text-xs font-bold"
            value={service}
            onChange={(e) => setService(e.target.value as "AM" | "PM")}
          >
            <option value="AM">AM</option>
            <option value="PM">PM</option>
          </select>
          {period && (
            <span className="rounded bg-muted px-2 py-1 text-[10px] font-medium">
              {periodStatusLabel(period.status)}
            </span>
          )}
        </div>
      </div>

      {/* Bug 1: non-blocking alert when the server period refresh failed; local data still loads. */}
      {periodRefreshFailed && (
        <div
          role="alert"
          aria-live="polite"
          className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
        >
          Couldn&rsquo;t refresh from the server; showing data saved on this device.
        </div>
      )}

      {/* Bug 2: Inline alert when priest roster refresh failed. */}
      {priestRefreshError && (
        <div
          role="alert"
          aria-live="polite"
          className="flex items-center gap-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
        >
          <span className="flex-1">
            Could not refresh officer roster: {priestRefreshError}. Existing cached data is preserved.
          </span>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-[11px]"
            onClick={() => void retryPriestRefresh()}
          >
            Retry
          </Button>
        </div>
      )}

      {futureBlocked ? (
        <div className="space-y-3">
          <p className="text-sm text-amber-700 dark:text-amber-400">
            This service date is in the future. You can capture the current or a past week (including
            catch-up weeks), but not a future one. Any existing data for it is preserved.
          </p>
          <Button variant="outline" size="sm" onClick={() => navigate(getDashboardRoute(ctx.role))}>
            &larr; Back to dashboard
          </Button>
        </div>
      ) : period ? (
        <CashbookForm
          key={period.localId}
          period={period}
          role={ctx.role}
          officers={officers}
          proofMandatory={proofMandatory}
          onChanged={reloadPeriod}
          onSaveAndReturn={() => navigate(getDashboardRoute(ctx.role))}
        />
      ) : (
        <p className="text-sm text-muted-foreground">Resolving period…</p>
      )}
    </div>
  );
}
