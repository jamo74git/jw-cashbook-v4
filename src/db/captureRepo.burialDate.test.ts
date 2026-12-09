// ─────────────────────────────────────────────────────────────────────────────
// Phase 1b — Burial capture-date regression (scoped to Burial).
//
// The Burial line is dated at the DATE OF CAPTURE. It must use the LOCAL device date
// (localTodayISO), matching the future-date guard's local-date comparison, rather than
// the UTC calendar date from toISOString(). The two diverge in the local-midnight..
// UTC-midnight window, so a UTC stamp can record the wrong calendar day at month-end.
//
// These tests are DETERMINISTIC and timezone-independent: localTodayISO only reads
// getFullYear/getMonth/getDate, so a minimal Date-like that returns Africa/Johannesburg
// (SAST = UTC+2, no DST) local components for a chosen UTC instant exercises the exact
// boundary without depending on the machine/CI timezone.
// ─────────────────────────────────────────────────────────────────────────────

import "fake-indexeddb/auto";
import { describe, it, expect, beforeEach } from "vitest";
import { db } from "@/db/schema";
import { localTodayISO } from "@/lib/captureTotals";
import { getOrCreateLocalPeriod, addLineItem } from "@/db/captureRepo";

const SAST_OFFSET_MIN = 120; // Africa/Johannesburg, UTC+2, no daylight saving.

/** A Date-like exposing SAST local y/m/d for a given UTC instant (deterministic). */
function sastLocalDate(utcIso: string): Date {
  const shifted = new Date(new Date(utcIso).getTime() + SAST_OFFSET_MIN * 60_000);
  return {
    getFullYear: () => shifted.getUTCFullYear(),
    getMonth: () => shifted.getUTCMonth(),
    getDate: () => shifted.getUTCDate(),
  } as unknown as Date;
}

/** The old (buggy) behaviour: the UTC calendar date from toISOString(). */
function utcDate(utcIso: string): string {
  return new Date(utcIso).toISOString().slice(0, 10);
}

describe("Phase 1b — Burial date uses the local device date (SAST regression)", () => {
  // Local midnight just past in SAST: 00:00 on 1 Dec local == 22:00Z on 30 Nov. The local
  // capture day is 1 Dec; the UTC date is still 30 Nov. localTodayISO must record 1 Dec.
  it("records the LOCAL date at SAST midnight, not the lagging UTC date", () => {
    const instant = "2026-11-30T22:00:00Z"; // 2026-12-01 00:00 SAST
    expect(localTodayISO(sastLocalDate(instant))).toBe("2026-12-01");
    expect(utcDate(instant)).toBe("2026-11-30"); // what the old UTC stamp would record (wrong)
  });

  // Month-end divergence window: 00:30 on 1 Dec local == 22:30Z on 30 Nov. The old UTC stamp
  // would wrongly roll the burial back to 30 Nov; the local date correctly stays 1 Dec.
  it("stamps the month-end crossing by local date (1 Dec), not the UTC previous day", () => {
    const instant = "2026-11-30T22:30:00Z"; // 2026-12-01 00:30 SAST
    expect(localTodayISO(sastLocalDate(instant))).toBe("2026-12-01");
    expect(utcDate(instant)).toBe("2026-11-30");
  });

  // Literal task example: 23:30 on 30 Nov SAST == 21:30Z on 30 Nov. Both agree on 30 Nov, so
  // the burial must record 2026-11-30 and must NOT roll into December.
  it("keeps 23:30 SAST on month-end on the same day (2026-11-30, no roll to Dec)", () => {
    const instant = "2026-11-30T21:30:00Z"; // 2026-11-30 23:30 SAST
    expect(localTodayISO(sastLocalDate(instant))).toBe("2026-11-30");
    expect(utcDate(instant)).toBe("2026-11-30");
  });
});

describe("Phase 1b — addLineItem Burial path uses localTodayISO (not UTC)", () => {
  beforeEach(async () => {
    await db.periods.clear();
    await db.lineItems.clear();
    await db.syncMeta.clear();
  });

  it("dates a Burial line at the local device date, ignoring any supplied date", async () => {
    const p = await getOrCreateLocalPeriod({
      congregationId: "c1", weekKey: "2026-11-W5", service: "AM",
      year: 2026, month: 11, week: 5, userId: "u1",
    });
    // A supplied date is ignored (date-of-capture governance); the stamp is localTodayISO().
    const id = await addLineItem(p.localId, "Burial", { amount: 50, receipt_number: "R1", transaction_date: "2020-01-05" });
    const item = await db.lineItems.get(id);
    expect(item?.transaction_date).toBe(localTodayISO());
  });
});
