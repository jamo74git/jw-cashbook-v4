// Tests for serverPeriodSync — hydrates Dexie from Supabase without duplicating
// rows or upload-queue entries, preserving unsynced local edits and proof blobs.
// vitest environment = 'node'; uses fake-indexeddb.
import "fake-indexeddb/auto";
import { describe, it, expect, beforeEach, vi } from "vitest";

const mockStore = vi.hoisted(() => ({
  periods: [] as Record<string, unknown>[],
  lineItems: [] as Record<string, unknown>[],
  periodsError: null as { message: string } | null,
  lineItemsError: null as { message: string } | null,
}));

// Hardened mock: .select(cols) records the requested column string and the resolver
// returns a PostgREST-style "column ... does not exist" error whenever any requested
// column is NOT in the real live-schema allow-list below. This makes the unit suite
// fail if the production SELECT ever drifts back to non-existent columns (the exact
// defect this fix addresses: captured_by_user_id / updated_at / created_at).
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
  const requested = cols.split(",").map((c) => c.trim()).filter(Boolean);
  for (const c of requested) {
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
          if (unknown) {
            colError = { message: `column ${table}.${unknown} does not exist` };
          }
          return b;
        },
        eq() { return b; },
        in() { return b; },
        then(resolve: (v: { data: unknown[]; error: { message: string } | null }) => void) {
          if (table === "cashbook_period") {
            if (colError) return resolve({ data: [], error: colError });
            if (mockStore.periodsError) {
              return resolve({ data: [], error: mockStore.periodsError });
            }
            return resolve({ data: mockStore.periods, error: null });
          }
          if (table === "cashbook_line_item") {
            if (colError) return resolve({ data: [], error: colError });
            if (mockStore.lineItemsError) {
              return resolve({ data: [], error: mockStore.lineItemsError });
            }
            return resolve({ data: mockStore.lineItems, error: null });
          }
          return resolve({ data: [], error: null });
        },
      };
      return b;
    },
  }),
}));

import { db } from "@/db/schema";
import type { LocalPeriod, LocalLineItem } from "@/db/schema";
import { syncPeriodsFromServer } from "@/utils/serverPeriodSync";

const CONG_ID = "cong-1";

function makeServerPeriod(over: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: "srv-p1",
    congregation_id: CONG_ID,
    year: 2026,
    month: 11,
    week: 1,
    week_key: "2026-11-W1",
    service: "AM",
    status: "Draft",
    submitted_at: null,
    submitted_by: "user-1",
    created_at: "2026-11-01T10:00:00Z",
    ...over,
  };
}

function makeServerLineItem(over: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: "srv-li-1",
    period_id: "srv-p1",
    section: "Members",
    is_officer: false,
    item_type: "Cash",
    payment_type: "Cash",
    officer_id: "officer-1",
    amount: 100,
    item_count: null,
    receipt_number: null,
    manual_reference: null,
    transaction_date: "2026-11-01",
    proof_status: null,
    proof_reference: null,
    ...over,
  };
}

function makeLocalPeriod(over: Partial<LocalPeriod> = {}): LocalPeriod {
  const ts = "2026-11-01T10:00:00Z";
  return {
    localId: "local-p1",
    naturalKey: `${CONG_ID}|2026-11-W1|AM`,
    serverId: null,
    congregationId: CONG_ID,
    year: 2026,
    month: 11,
    week: 1,
    weekKey: "2026-11-W1",
    service: "AM",
    status: "Draft",
    submittedAt: null,
    capturedByUserId: "user-1",
    requestorComment: null,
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
    ...over,
  };
}

beforeEach(async () => {
  vi.stubGlobal("navigator", { onLine: true });
  mockStore.periods = [];
  mockStore.lineItems = [];
  mockStore.periodsError = null;
  mockStore.lineItemsError = null;
  await db.periods.clear();
  await db.lineItems.clear();
  await db.syncMeta.clear();
});

describe("syncPeriodsFromServer", () => {
  it("creates periods and line items in Dexie from server rows on a fresh profile", async () => {
    mockStore.periods = [makeServerPeriod()];
    mockStore.lineItems = [makeServerLineItem()];

    const result = await syncPeriodsFromServer(CONG_ID);
    expect(result.fetchSucceeded).toBe(true);
    expect(result.periodsUpserted).toBe(1);
    expect(result.lineItemsUpserted).toBe(1);

    const p = await db.periods.where("naturalKey").equals(`${CONG_ID}|2026-11-W1|AM`).first();
    expect(p).toBeTruthy();
    expect(p?.serverId).toBe("srv-p1");
    expect(p?.localStatus).toBe("synced");
    expect(p?.status).toBe("Draft");

    const items = await db.lineItems.where("periodLocalId").equals(p!.localId).toArray();
    expect(items).toHaveLength(1);
    expect(items[0].serverId).toBe("srv-li-1");
    expect(items[0].localStatus).toBe("synced");
    expect(items[0].amount).toBe(100);
  });

  it("does NOT overwrite a pending local period (preserves unsynced edits)", async () => {
    // Local period with pending edits.
    const localPeriod = makeLocalPeriod({ localStatus: "pending" });
    await db.periods.add(localPeriod);

    mockStore.periods = [makeServerPeriod({ status: "Submitted" })];
    mockStore.lineItems = [];

    const result = await syncPeriodsFromServer(CONG_ID);
    expect(result.fetchSucceeded).toBe(true);

    // The local period must NOT have its status overwritten.
    const p = await db.periods.get("local-p1");
    expect(p?.localStatus).toBe("pending");
    expect(p?.status).toBe("Draft"); // local value preserved
  });

  it("does NOT overwrite a failed local period", async () => {
    const localPeriod = makeLocalPeriod({ localStatus: "failed", lastError: "some error" });
    await db.periods.add(localPeriod);

    mockStore.periods = [makeServerPeriod({ status: "Submitted" })];
    mockStore.lineItems = [];

    await syncPeriodsFromServer(CONG_ID);

    const p = await db.periods.get("local-p1");
    expect(p?.localStatus).toBe("failed");
    expect(p?.lastError).toBe("some error");
  });

  it("preserves proof blobs on existing local line items", async () => {
    const localPeriod = makeLocalPeriod({ serverId: "srv-p1", localStatus: "synced" });
    await db.periods.add(localPeriod);

    const proofBlob = new Blob(["proof"], { type: "image/jpeg" });
    const localItem: LocalLineItem = {
      localId: "local-li-1",
      periodLocalId: "local-p1",
      serverId: "srv-li-1",
      section: "Members",
      is_officer: false,
      item_type: "Cash",
      payment_type: "Cash",
      officer_id: "officer-1",
      amount: 100,
      item_count: null,
      receipt_number: null,
      manual_reference: null,
      transaction_date: "2026-11-01",
      proof_status: null,
      proof_reference: null,
      proofBlob,
      proofFileName: "proof.jpg",
      proofBankRef: null,
      proofDate: null,
      localStatus: "synced",
    };
    await db.lineItems.add(localItem);

    mockStore.periods = [makeServerPeriod()];
    mockStore.lineItems = [makeServerLineItem({ amount: 150 })]; // server has updated amount

    await syncPeriodsFromServer(CONG_ID);

    // Amount updated from server.
    const item = await db.lineItems.get("local-li-1");
    expect(item?.amount).toBe(150);
    // Proof blob must be preserved (never cleared).
    expect(item?.proofBlob).toBeTruthy();
    expect(item?.proofFileName).toBe("proof.jpg");
  });

  it("does NOT create duplicate periods when called twice with the same server data", async () => {
    mockStore.periods = [makeServerPeriod()];
    mockStore.lineItems = [makeServerLineItem()];

    await syncPeriodsFromServer(CONG_ID);
    await syncPeriodsFromServer(CONG_ID);

    const all = await db.periods.where("congregationId").equals(CONG_ID).toArray();
    expect(all).toHaveLength(1);

    const items = await db.lineItems.where("serverId").equals("srv-li-1").toArray();
    expect(items).toHaveLength(1);
  });

  it("sets serverId on a pending local period without overwriting its edits", async () => {
    // A pending local period that has no serverId yet but matches by naturalKey.
    const localPeriod = makeLocalPeriod({ serverId: null, localStatus: "pending" });
    await db.periods.add(localPeriod);

    mockStore.periods = [makeServerPeriod()];
    mockStore.lineItems = [];

    await syncPeriodsFromServer(CONG_ID);

    // serverId should be set; pending edits preserved.
    const p = await db.periods.get("local-p1");
    expect(p?.serverId).toBe("srv-p1");
    expect(p?.localStatus).toBe("pending");
    expect(p?.status).toBe("Draft");
  });

  it("returns fetchSucceeded:false and an error when the periods query fails", async () => {
    mockStore.periodsError = { message: "RLS denied" };

    const result = await syncPeriodsFromServer(CONG_ID);
    expect(result.fetchSucceeded).toBe(false);
    expect(result.error).toBe("RLS denied");
    expect(result.periodsUpserted).toBe(0);
  });

  it("returns fetchSucceeded:true with zero upserts when server has no records", async () => {
    mockStore.periods = [];
    mockStore.lineItems = [];

    const result = await syncPeriodsFromServer(CONG_ID);
    expect(result.fetchSucceeded).toBe(true);
    expect(result.periodsUpserted).toBe(0);
    expect(result.lineItemsUpserted).toBe(0);
  });

  it("derives weekKey from year/month/week when server row has no week_key", async () => {
    mockStore.periods = [makeServerPeriod({ week_key: null })];
    mockStore.lineItems = [];

    const result = await syncPeriodsFromServer(CONG_ID);
    expect(result.fetchSucceeded).toBe(true);
    expect(result.periodsUpserted).toBe(1);

    const p = await db.periods.where("naturalKey").equals(`${CONG_ID}|2026-11-W1|AM`).first();
    expect(p).toBeTruthy();
    expect(p?.weekKey).toBe("2026-11-W1");
  });

  it("does not add server rows to the upload queue (localStatus is synced, not pending)", async () => {
    mockStore.periods = [makeServerPeriod()];
    mockStore.lineItems = [makeServerLineItem()];

    await syncPeriodsFromServer(CONG_ID);

    const pending = await db.periods
      .where("congregationId")
      .equals(CONG_ID)
      .and((p) => p.localStatus === "pending")
      .toArray();
    expect(pending).toHaveLength(0);

    const pendingItems = await db.lineItems
      .where("localStatus")
      .equals("pending")
      .toArray();
    expect(pendingItems).toHaveLength(0);
  });

  it("maps submitted_by -> capturedByUserId (real column, not captured_by_user_id)", async () => {
    mockStore.periods = [makeServerPeriod({ submitted_by: "secretary-9" })];
    mockStore.lineItems = [];

    const result = await syncPeriodsFromServer(CONG_ID);
    expect(result.fetchSucceeded).toBe(true);

    const p = await db.periods.where("naturalKey").equals(`${CONG_ID}|2026-11-W1|AM`).first();
    expect(p?.capturedByUserId).toBe("secretary-9");
  });
});

// Column-drift guard. The mock resolver errors on any requested column absent from the
// real live schema, so the production SELECT in serverPeriodSync.ts is validated against
// the real cashbook_period/cashbook_line_item columns by every test above. These tests
// assert the guard itself is real: the corrected columns succeed, and the exact columns
// that caused the fresh-device blank dashboard (captured_by_user_id / updated_at on
// cashbook_period, created_at on cashbook_line_item) now yield fetchSucceeded:false.
describe("serverPeriodSync column-drift guard", () => {
  it("the corrected production SELECT succeeds against the real schema allow-list", async () => {
    mockStore.periods = [makeServerPeriod()];
    mockStore.lineItems = [makeServerLineItem()];

    const result = await syncPeriodsFromServer(CONG_ID);
    expect(result.fetchSucceeded).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.periodsUpserted).toBe(1);
    expect(result.lineItemsUpserted).toBe(1);
  });

  it("requesting a non-existent cashbook_period column yields a fetch error", async () => {
    const { createClient } = await import("@/lib/supabase/client");
    const supabase = createClient();
    const res = (await supabase
      .from("cashbook_period")
      .select("id, captured_by_user_id, updated_at")
      .eq("congregation_id", CONG_ID)) as unknown as {
      data: unknown[];
      error: { message: string } | null;
    };
    expect(res.error).toBeTruthy();
    expect(res.error?.message).toMatch(/does not exist/);
  });

  it("requesting a non-existent cashbook_line_item column yields a fetch error", async () => {
    const { createClient } = await import("@/lib/supabase/client");
    const supabase = createClient();
    const res = (await supabase
      .from("cashbook_line_item")
      .select("id, created_at")
      .in("period_id", ["srv-p1"])) as unknown as {
      data: unknown[];
      error: { message: string } | null;
    };
    expect(res.error).toBeTruthy();
    expect(res.error?.message).toMatch(/does not exist/);
  });
});
