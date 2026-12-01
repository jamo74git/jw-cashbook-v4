// ─────────────────────────────────────────────────────────────────────────────
// SERVER PERIOD SYNC — hydrates Dexie from Supabase when online.
//
// On a fresh browser profile Dexie is empty, so the dashboard and capture page
// show nothing even when the user has authorised server records. This module
// fetches the user's cashbook_period + cashbook_line_item rows for their
// congregation and reconciles them into Dexie without duplicating rows or
// upload-queue entries.
//
// Guarantees:
//  - Rows with localStatus 'pending' or 'failed' are NEVER overwritten.
//  - Proof blobs on existing rows are NEVER cleared.
//  - Server rows are written as localStatus 'synced' (not retried by sync engine).
//  - naturalKey uniqueness is preserved; duplicates are skipped.
//  - A network/RLS error is DISTINCT from a successful fetch with zero records.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from "@/lib/supabase/client";
import { db, type LocalPeriod, type LocalLineItem } from "@/db/schema";
import type { PeriodStatus } from "@/db/schema";

function uuid(): string {
  return globalThis.crypto.randomUUID();
}

function now(): string {
  return new Date().toISOString();
}

/** Derive a weekKey from year/month/week when the server row has no week_key. */
function deriveWeekKey(year: number, month: number, week: number): string {
  return `${year}-${String(month).padStart(2, "0")}-W${week}`;
}

export interface ServerSyncResult {
  periodsUpserted: number;
  lineItemsUpserted: number;
  /** True when the fetch succeeded (even if zero records were returned). */
  fetchSucceeded: boolean;
  error?: string;
}

/** Raw shape returned by Supabase for cashbook_period rows. */
interface ServerPeriod {
  id: string;
  congregation_id: string;
  year: number;
  month: number;
  week: number;
  week_key: string | null;
  service: "AM" | "PM";
  status: string;
  submitted_at: string | null;
  captured_by_user_id: string | null;
  created_at: string;
  updated_at: string;
}

/** Raw shape returned by Supabase for cashbook_line_item rows. */
interface ServerLineItem {
  id: string;
  period_id: string;
  section: string;
  is_officer: boolean;
  item_type: string;
  payment_type: string | null;
  officer_id: string | null;
  amount: number;
  item_count: number | null;
  receipt_number: string | null;
  manual_reference: string | null;
  transaction_date: string | null;
  proof_status: string | null;
  proof_reference: string | null;
  created_at: string;
}

/**
 * Fetch and reconcile server cashbook_period + cashbook_line_item rows for the
 * given congregation into Dexie. Safe to call on every dashboard/capture load;
 * idempotent for already-reconciled rows.
 *
 * @param congregationId The congregation whose records to fetch.
 * @returns A result describing what was written and whether the fetch succeeded.
 */
export async function syncPeriodsFromServer(
  congregationId: string
): Promise<ServerSyncResult> {
  const supabase = createClient();

  // Fetch periods for this congregation. RLS limits results to what the signed-in
  // user may read; we do not add further filters here.
  const { data: serverPeriods, error: periodsError } = await supabase
    .from("cashbook_period")
    .select(
      "id, congregation_id, year, month, week, week_key, service, status, " +
        "submitted_at, captured_by_user_id, created_at, updated_at"
    )
    .eq("congregation_id", congregationId);

  if (periodsError) {
    return {
      periodsUpserted: 0,
      lineItemsUpserted: 0,
      fetchSucceeded: false,
      error: periodsError.message,
    };
  }

  const periods = (serverPeriods ?? []) as unknown as ServerPeriod[];
  if (periods.length === 0) {
    return { periodsUpserted: 0, lineItemsUpserted: 0, fetchSucceeded: true };
  }

  // Fetch line items for all retrieved periods in one query.
  const serverPeriodIds = periods.map((p) => p.id);
  const { data: serverLineItems, error: itemsError } = await supabase
    .from("cashbook_line_item")
    .select(
      "id, period_id, section, is_officer, item_type, payment_type, officer_id, " +
        "amount, item_count, receipt_number, manual_reference, transaction_date, " +
        "proof_status, proof_reference, created_at"
    )
    .in("period_id", serverPeriodIds);

  if (itemsError) {
    return {
      periodsUpserted: 0,
      lineItemsUpserted: 0,
      fetchSucceeded: false,
      error: itemsError.message,
    };
  }

  const lineItems = (serverLineItems ?? []) as unknown as ServerLineItem[];

  let periodsUpserted = 0;
  let lineItemsUpserted = 0;
  const ts = now();

  await db.transaction("rw", db.periods, db.lineItems, async () => {
    // Build a map of existing local periods by naturalKey and by serverId so we can
    // skip or update without scanning the full table on every iteration.
    const allLocalPeriods = await db.periods
      .where("congregationId")
      .equals(congregationId)
      .toArray();
    const byNaturalKey = new Map<string, LocalPeriod>();
    const byServerId = new Map<string, LocalPeriod>();
    for (const lp of allLocalPeriods) {
      byNaturalKey.set(lp.naturalKey, lp);
      if (lp.serverId) byServerId.set(lp.serverId, lp);
    }

    // Build a map of existing local line items by serverId.
    const serverIdList = lineItems.map((li) => li.id);
    const existingByServerId = new Map<string, LocalLineItem>();
    if (serverIdList.length > 0) {
      const existingItems = await db.lineItems
        .where("serverId")
        .anyOf(serverIdList)
        .toArray();
      for (const eli of existingItems) {
        if (eli.serverId) existingByServerId.set(eli.serverId, eli);
      }
    }

    // Map from server period.id -> localId for line-item FK resolution.
    const serverIdToLocalId = new Map<string, string>();

    for (const sp of periods) {
      const weekKey = sp.week_key ?? deriveWeekKey(sp.year, sp.month, sp.week);
      const naturalKey = `${sp.congregation_id}|${weekKey}|${sp.service}`;
      const status = (sp.status as PeriodStatus) ?? "Draft";

      // Check if we already have this period locally.
      const byNk = byNaturalKey.get(naturalKey);
      const bySid = byServerId.get(sp.id);
      const existing = byNk ?? bySid;

      if (existing) {
        serverIdToLocalId.set(sp.id, existing.localId);

        // Never overwrite a row that has unsynced local edits.
        if (existing.localStatus === "pending" || existing.localStatus === "failed") {
          // Still record the serverId mapping if it was missing.
          if (!existing.serverId) {
            await db.periods.update(existing.localId, { serverId: sp.id });
          }
          continue;
        }

        // Update the existing row with the latest server state, preserving proof blobs.
        await db.periods.update(existing.localId, {
          serverId: sp.id,
          naturalKey,
          weekKey,
          year: sp.year,
          month: sp.month,
          week: sp.week,
          service: sp.service as "AM" | "PM",
          status,
          submittedAt: sp.submitted_at,
          localStatus: "synced",
          updatedAt: sp.updated_at ?? ts,
        });
        periodsUpserted++;
      } else {
        // Create a new local period from the server row.
        const localId = uuid();
        serverIdToLocalId.set(sp.id, localId);
        const localPeriod: LocalPeriod = {
          localId,
          naturalKey,
          serverId: sp.id,
          congregationId: sp.congregation_id,
          year: sp.year,
          month: sp.month,
          week: sp.week,
          weekKey,
          service: sp.service as "AM" | "PM",
          status,
          submittedAt: sp.submitted_at,
          capturedByUserId: sp.captured_by_user_id ?? "",
          requestorComment: null,
          elderApprovalComment: null,
          depositBlob: null,
          depositFileName: null,
          depositDate: null,
          depositBankRef: null,
          localStatus: "synced",
          createdAt: sp.created_at ?? ts,
          updatedAt: sp.updated_at ?? ts,
          syncAttempts: 0,
          lastError: null,
          r0ConfirmedBy: null,
          r0ConfirmedAt: null,
          r0DeviceId: null,
          actingAsRole: null,
          actingAsAuditedAt: null,
          captureDeviceId: null,
          closedAt: null,
          monthStatus: "Open",
          monthSubmittedToOverseerAt: null,
          monthSubmittedBy: null,
        };
        await db.periods.add(localPeriod);
        periodsUpserted++;
      }
    }

    // Reconcile line items.
    for (const sli of lineItems) {
      const periodLocalId = serverIdToLocalId.get(sli.period_id);
      if (!periodLocalId) continue; // parent period not in scope

      const existingItem = existingByServerId.get(sli.id);
      if (existingItem) {
        // Preserve unsynced local edits and proof blobs.
        if (existingItem.localStatus === "pending" || existingItem.localStatus === "failed") {
          continue;
        }
        await db.lineItems.update(existingItem.localId, {
          serverId: sli.id,
          periodLocalId,
          section: sli.section as LocalLineItem["section"],
          is_officer: sli.is_officer,
          item_type: sli.item_type as LocalLineItem["item_type"],
          payment_type: sli.payment_type,
          officer_id: sli.officer_id,
          amount: sli.amount,
          item_count: sli.item_count,
          receipt_number: sli.receipt_number,
          manual_reference: sli.manual_reference,
          transaction_date: sli.transaction_date,
          proof_status: sli.proof_status,
          proof_reference: sli.proof_reference,
          localStatus: "synced",
        });
        lineItemsUpserted++;
      } else {
        // Create a new local line item from the server row.
        const localLineItem: LocalLineItem = {
          localId: uuid(),
          periodLocalId,
          serverId: sli.id,
          section: sli.section as LocalLineItem["section"],
          is_officer: sli.is_officer,
          item_type: sli.item_type as LocalLineItem["item_type"],
          payment_type: sli.payment_type,
          officer_id: sli.officer_id,
          amount: sli.amount,
          item_count: sli.item_count,
          receipt_number: sli.receipt_number,
          manual_reference: sli.manual_reference,
          transaction_date: sli.transaction_date,
          proof_status: sli.proof_status,
          proof_reference: sli.proof_reference,
          proofBlob: null,
          proofFileName: null,
          proofBankRef: null,
          proofDate: null,
          localStatus: "synced",
        };
        await db.lineItems.add(localLineItem);
        lineItemsUpserted++;
      }
    }
  });

  return {
    periodsUpserted,
    lineItemsUpserted,
    fetchSucceeded: true,
  };
}
