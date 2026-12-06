// Server-draft integration test for serverPeriodSync.
//
// Seeds Cedar-Glen-shaped server rows using the REAL live-schema column names, incl. a
// Draft period with line items, and proves:
//   - a fresh-device sync lands 7 periods and 45 line items in Dexie as 'synced';
//   - a second sync is idempotent (no duplicate periods/items; the Draft keeps its items);
//   - a pending local draft for the same congregation keeps its contents and pending
//     status across a sync pass (unsynced local work is never overwritten).
//
// Uses the same hardened mock pattern as serverPeriodSync.test.ts: .select(cols) errors
// on any column absent from the real allow-list, so this suite also guards column drift.
import "fake-indexeddb/auto";
import { describe, it, expect, beforeEach, vi } from "vitest";

const mockStore = vi.hoisted(() => ({
  periods: [] as Record<string, unknown>[],
  lineItems: [] as Record<string, unknown>[],
}));

const REAL_PERIOD_COLUMNS = new Set([
  "id", "congregation_id", "year", "month", "week", "service", "status",
  "submitted_by", "submitted_at", "audit_comment", "created_at", "expenses_total",
  "elder_approval_comment", "requestor_comment", "week_key", "server_revision",
  "capture_generation",
]);
const REAL_LINE_ITEM_COLUMNS = new Set([
  "id", "period_id", "section", "officer_id", "item_type", "item_count", "amount",
  "proof_status", "payment_type", "manual_reference", "receipt_number", "is_officer",
  "transaction_date", "proof_reference", "approved",
]);

function firstUnknownColumn(table: string, cols: string): string | null {
  const allow = table === "cashbook_period" ? REAL_PERIOD_COLUMNS : REAL_LINE_ITEM_COLUMNS;
  for (const c of cols.split(",").map((x) => x.trim()).filter(Boolean)) {
    if (!allow.has(c)) return c;
  }
  return null;
}

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: (table: string) => {
      let colError: { message: string } | null = null;
      const b = {
        select(cols?: string) {
          const unknown = firstUnknownColumn(table, cols ?? "");
          if (unknown) colError = { message: `column ${table}.${unknown} does not exist` };
          return b;
        },
        eq() { return b; },
        in() { return b; },
        then(resolve: (v: { data: unknown[]; error: { message: string } | null }) => void) {
          if (colError) return resolve({ data: [], error: colError });
          if (table === "cashbook_period") return resolve({ data: mockStore.periods, error: null });
          if (table === "cashbook_line_item") return resolve({ data: mockStore.lineItems, error: null });
          return resolve({ data: [], error: null });
        },
      };
      return b;
    },
  }),
}));

import { db } from "@/db/schema";
import type { LocalPeriod } from "@/db/schema";
import { syncPeriodsFromServer } from "@/utils/serverPeriodSync";

const CONG_ID = "cong-cedar";

// 7 Cedar-Glen-shaped periods (Nov 2026): weeks 1-5 AM + weeks 1-2 PM. period[0] is the
// Draft that carries 7 line items; the rest carry the remaining 38 (45 total).
const PERIOD_SHAPES: { week: number; service: "AM" | "PM"; status: string; items: number }[] = [
  { week: 1, service: "AM", status: "Draft", items: 7 },
  { week: 2, service: "AM", status: "AuditApproved", items: 7 },
  { week: 3, service: "AM", status: "AuditApproved", items: 7 },
  { week: 4, service: "AM", status: "Submitted", items: 7 },
  { week: 5, service: "AM", status: "Submitted", items: 7 },
  { week: 1, service: "PM", status: "AuditApproved", items: 5 },
  { week: 2, service: "PM", status: "AuditApproved", items: 5 },
];

function seedServerRows() {
  const periods: Record<string, unknown>[] = [];
  const lineItems: Record<string, unknown>[] = [];
  PERIOD_SHAPES.forEach((shape, pi) => {
    const pid = `srv-p${pi + 1}`;
    periods.push({
      id: pid,
      congregation_id: CONG_ID,
      year: 2026,
      month: 11,
      week: shape.week,
      week_key: `2026-11-W${shape.week}`,
      service: shape.service,
      status: shape.status,
      submitted_at: shape.status === "Draft" ? null : "2026-11-20T08:00:00Z",
      submitted_by: shape.status === "Draft" ? null : "user-cedar",
      created_at: "2026-11-01T10:00:00Z",
    });
    for (let i = 0; i < shape.items; i++) {
      lineItems.push({
        id: `srv-li-${pi + 1}-${i + 1}`,
        period_id: pid,
        section: "Members",
        is_officer: false,
        item_type: "Cash",
        payment_type: "Cash",
        officer_id: `officer-${i + 1}`,
        amount: 100 + i,
        item_count: null,
        receipt_number: null,
        manual_reference: null,
        transaction_date: "2026-11-01",
        proof_status: null,
        proof_reference: null,
      });
    }
  });
  return { periods, lineItems };
}

beforeEach(async () => {
  vi.stubGlobal("navigator", { onLine: true });
  const seeded = seedServerRows();
  mockStore.periods = seeded.periods;
  mockStore.lineItems = seeded.lineItems;
  await db.periods.clear();
  await db.lineItems.clear();
  await db.syncMeta.clear();
});

describe("serverPeriodSync — Cedar Glen server draft", () => {
  it("lands 7 periods and 45 line items in Dexie as synced on a fresh profile", async () => {
    const result = await syncPeriodsFromServer(CONG_ID);
    expect(result.fetchSucceeded).toBe(true);
    expect(result.periodsUpserted).toBe(7);
    expect(result.lineItemsUpserted).toBe(45);

    const periods = await db.periods.where("congregationId").equals(CONG_ID).toArray();
    expect(periods).toHaveLength(7);
    expect(periods.every((p) => p.localStatus === "synced")).toBe(true);

    const items = await db.lineItems.toArray();
    expect(items).toHaveLength(45);

    // The Draft period carries its 7 line items.
    const draft = periods.find((p) => p.status === "Draft");
    expect(draft).toBeTruthy();
    const draftItems = await db.lineItems.where("periodLocalId").equals(draft!.localId).toArray();
    expect(draftItems).toHaveLength(7);
  });

  it("is idempotent on a second sync (no duplicate periods/items; Draft keeps 7 items)", async () => {
    await syncPeriodsFromServer(CONG_ID);
    await syncPeriodsFromServer(CONG_ID);

    const periods = await db.periods.where("congregationId").equals(CONG_ID).toArray();
    expect(periods).toHaveLength(7);

    const items = await db.lineItems.toArray();
    expect(items).toHaveLength(45);

    const draft = periods.find((p) => p.status === "Draft")!;
    const draftItems = await db.lineItems.where("periodLocalId").equals(draft.localId).toArray();
    expect(draftItems).toHaveLength(7);
  });

  it("never overwrites a pending local draft for the same congregation", async () => {
    // A pending local draft that does NOT collide with a seeded naturalKey (week 4 PM).
    const ts = "2026-11-10T09:00:00Z";
    const localDraft: LocalPeriod = {
      localId: "local-draft-1",
      naturalKey: `${CONG_ID}|2026-11-W4|PM`,
      serverId: null,
      congregationId: CONG_ID,
      year: 2026,
      month: 11,
      week: 4,
      weekKey: "2026-11-W4",
      service: "PM",
      status: "Draft",
      submittedAt: null,
      capturedByUserId: "user-local",
      requestorComment: "local note",
      elderApprovalComment: null,
      depositBlob: null,
      depositFileName: null,
      depositDate: null,
      depositBankRef: null,
      localStatus: "pending",
      createdAt: ts,
      updatedAt: ts,
      syncAttempts: 0,
      lastError: null,
    };
    await db.periods.add(localDraft);

    await syncPeriodsFromServer(CONG_ID);

    const p = await db.periods.get("local-draft-1");
    expect(p?.localStatus).toBe("pending");
    expect(p?.status).toBe("Draft");
    expect(p?.requestorComment).toBe("local note");
    expect(p?.capturedByUserId).toBe("user-local");

    // 7 server periods + the untouched local pending draft = 8 rows.
    const all = await db.periods.where("congregationId").equals(CONG_ID).toArray();
    expect(all).toHaveLength(8);
  });
});
