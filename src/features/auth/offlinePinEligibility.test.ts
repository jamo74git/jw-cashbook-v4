// ─────────────────────────────────────────────────────────────────────────────
// Phase 1 — one permission-matrix capability for offline PIN eligibility.
//
// Proves the single source of truth (offline.pin_eligible + isOfflinePinEligible):
//   - each role's eligibility (Treasurer/Chairperson/Auditor/Elder eligible; Super
//     Admin is a separate grant, HO/Apostle/Overseer/Secretary online-only);
//   - Elder is eligible ONLY where it already holds capture authority (capture.create),
//     expressed through the matrix "O" code, never a role-string check;
//   - the offline path (account picker + unlock + activation) is routed through the
//     SAME capability, so a mixed-role / multi-assignment cache shows only the eligible
//     congregations and the Secretary is excluded everywhere offline. Fail-closed.
// ─────────────────────────────────────────────────────────────────────────────

import "fake-indexeddb/auto";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// Controllable Supabase mock (hoisted so vi.mock's factory can see it).
const mock = vi.hoisted(() => ({
  signInResult: { data: { user: { id: "user-default" } as { id: string } | null }, error: null as unknown },
  accessResult: { data: null as unknown, error: null as unknown },
  signOutCount: 0,
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    functions: { invoke: async () => ({ data: { success: true }, error: null }) },
    auth: {
      signInWithPassword: async () => mock.signInResult,
      signOut: async () => {
        mock.signOutCount++;
        return { error: null };
      },
    },
    from: () => {
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: () => builder,
        order: () => builder,
        limit: () => builder,
        maybeSingle: async () => mock.accessResult,
        // Thenable: awaiting the builder (the multi-row active-access query) resolves to the
        // configured rows, so activateOffline can resolve eligibility per assignment.
        then: (resolve: (v: unknown) => unknown) => resolve(mock.accessResult),
      };
      return builder;
    },
  }),
}));

import { isOfflinePinEligible, getPermission, hasPermission, pickOfflineEligibleAccess } from "@/lib/permissions";
import {
  activateOffline,
  unlockOffline,
  persistOfflineUserProfile,
  getOfflineUsers,
} from "@/services/authService";
import { db } from "@/db/schema";
import type { Role } from "@/lib/types";

const LOW_ITERS = 1000;
const FAR_PAST = "2000-01-01T00:00:00.000Z";
const FAR_FUTURE = "2999-01-01T00:00:00.000Z";

const ELIGIBLE: Role[] = ["Treasurer", "Chairperson", "Auditor", "Elder"];
const ONLINE_ONLY: Role[] = ["HO", "Apostle", "Overseer", "Secretary"];

/** Seed a real CachedCredential for `userId` via the production activation path. */
async function activate(userId: string, pin: string, role: Role) {
  mock.signInResult = { data: { user: { id: userId } }, error: null };
  mock.accessResult = {
    data: [{ role, status: "active", start_date: FAR_PAST, end_date: FAR_FUTURE }],
    error: null,
  };
  return activateOffline({ email: `${userId}@test`, password: "pw", pin, iterations: LOW_ITERS });
}

beforeEach(async () => {
  vi.stubGlobal("navigator", { onLine: true });
  mock.signInResult = { data: { user: { id: "user-default" } }, error: null };
  mock.accessResult = { data: null, error: null };
  mock.signOutCount = 0;
  await db.credentials.clear();
  await db.offlineUsers.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("isOfflinePinEligible — per-role eligibility (matrix single source of truth)", () => {
  it("grants offline eligibility to Treasurer, Chairperson, Auditor and Elder", () => {
    for (const role of ELIGIBLE) expect(isOfflinePinEligible(role)).toBe(true);
  });

  it("keeps HO, Apostle, Overseer and Secretary online-only", () => {
    for (const role of ONLINE_ONLY) expect(isOfflinePinEligible(role)).toBe(false);
  });

  it("fails closed for an unknown role", () => {
    expect(isOfflinePinEligible("Nope" as Role)).toBe(false);
  });
});

describe("isOfflinePinEligible — Elder is contingent on capture authority", () => {
  it("expresses the Elder rule through the matrix 'O' code gated by capture.create", () => {
    // Elder's eligibility is conditional ("O"), and the condition — capture authority —
    // is satisfied in the Elder role context, so the Elder is eligible.
    expect(getPermission("Elder", "offline.pin_eligible")).toBe("O");
    expect(hasPermission("Elder", "capture.create")).toBe(true);
    expect(isOfflinePinEligible("Elder")).toBe(true);
  });

  it("unconditional holders (Auditor) are eligible even without capture.create", () => {
    // Auditor has NO capture.create but IS offline-eligible (needed for offline audit
    // review), proving the capability — not capture rights — is the source of truth.
    expect(hasPermission("Auditor", "capture.create")).toBe(false);
    expect(getPermission("Auditor", "offline.pin_eligible")).toBe("V");
    expect(isOfflinePinEligible("Auditor")).toBe(true);
  });
});

describe("offline path routes through the capability", () => {
  it("activateOffline refuses an online-only role (Secretary) and mints no credential", async () => {
    const res = await activate("sec-1", "1234", "Secretary");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("ineligible");
    expect(await db.credentials.get("sec-1")).toBeUndefined();
    expect(mock.signOutCount).toBeGreaterThan(0); // signed out, fail-closed
  });

  it("activateOffline allows eligible roles (Treasurer, Auditor, Elder, Chairperson)", async () => {
    for (const role of ELIGIBLE) {
      const uid = `ok-${role}`;
      const res = await activate(uid, "1234", role);
      expect(res.ok).toBe(true);
      expect(await db.credentials.get(uid)).toBeTruthy();
    }
  });

  it("unlockOffline fails closed ('ineligible') if a credential's role is online-only", async () => {
    // Force a stale online-only credential straight into Dexie (bypassing activation) to
    // prove unlock re-checks eligibility as defence in depth.
    await db.credentials.put({
      userId: "stale-sec",
      pinHash: "x", salt: "y", kdfIterations: LOW_ITERS, hmac: "z",
      role: "Secretary",
      accessStartDate: FAR_PAST, accessEndDate: FAR_FUTURE, activatedAt: FAR_PAST,
      failedAttempts: 0, lockedUntil: null,
    });
    const res = await unlockOffline("1234", "stale-sec");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("ineligible");
  });
});

describe("pickOfflineEligibleAccess — per-assignment resolution (finding 2)", () => {
  it("returns the FIRST offline-eligible assignment, skipping online-only rows", () => {
    const rows = [
      { role: "Secretary" as Role, congregation_id: "cong-B" },
      { role: "Treasurer" as Role, congregation_id: "cong-A" },
      { role: "Auditor" as Role, congregation_id: "cong-C" },
    ];
    expect(pickOfflineEligibleAccess(rows)?.role).toBe("Treasurer");
    expect(pickOfflineEligibleAccess(rows)?.congregation_id).toBe("cong-A");
  });

  it("returns null when every assignment is online-only (fail-closed)", () => {
    const rows = [{ role: "Secretary" as Role }, { role: "HO" as Role }, { role: "Overseer" as Role }];
    expect(pickOfflineEligibleAccess(rows)).toBeNull();
  });
});

describe("activateOffline resolves eligibility per assignment (mixed-role — finding 2)", () => {
  it("mints the credential for the ELIGIBLE assignment even when the primary row is online-only", async () => {
    // Earliest (primary) row is an online-only Secretary; a later row is an eligible Treasurer.
    mock.signInResult = { data: { user: { id: "mixed-user" } }, error: null };
    mock.accessResult = {
      data: [
        { role: "Secretary", status: "active", start_date: FAR_PAST, end_date: FAR_FUTURE },
        { role: "Treasurer", status: "active", start_date: FAR_PAST, end_date: FAR_FUTURE },
      ],
      error: null,
    };
    const res = await activateOffline({ email: "mixed@test", password: "pw", pin: "1234", iterations: LOW_ITERS });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.credential.role).toBe("Treasurer"); // bound to the eligible assignment
  });

  it("refuses ('ineligible') when EVERY assignment is online-only, minting no credential", async () => {
    mock.signInResult = { data: { user: { id: "online-only-user" } }, error: null };
    mock.accessResult = {
      data: [
        { role: "Secretary", status: "active", start_date: FAR_PAST, end_date: FAR_FUTURE },
        { role: "HO", status: "active", start_date: FAR_PAST, end_date: FAR_FUTURE },
      ],
      error: null,
    };
    const res = await activateOffline({ email: "oo@test", password: "pw", pin: "1234", iterations: LOW_ITERS });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("ineligible");
    expect(await db.credentials.get("online-only-user")).toBeUndefined();
    expect(mock.signOutCount).toBeGreaterThan(0);
  });
});

describe("account picker shows only eligible congregations (mixed-role / multi-assignment)", () => {
  it("lists eligible credential-backed profiles and excludes the Secretary everywhere offline", async () => {
    // A shared device with four distinct assignments/identities, each in its own congregation.
    await activate("t-user", "1111", "Treasurer");
    await activate("a-user", "2222", "Auditor");
    await activate("e-user", "3333", "Elder");
    // Secretary: give a credential too (stale) to prove the filter, not the credential, excludes it.
    await db.credentials.put({
      userId: "s-user",
      pinHash: "x", salt: "y", kdfIterations: LOW_ITERS, hmac: "z",
      role: "Secretary",
      accessStartDate: FAR_PAST, accessEndDate: FAR_FUTURE, activatedAt: FAR_PAST,
      failedAttempts: 0, lockedUntil: null,
    });

    const rows: Array<[string, Role, string]> = [
      ["t-user", "Treasurer", "cong-A"],
      ["a-user", "Auditor", "cong-B"],
      ["e-user", "Elder", "cong-C"],
      ["s-user", "Secretary", "cong-D"],
    ];
    for (const [userId, role, congregationId] of rows) {
      await persistOfflineUserProfile({
        userId, email: `${userId}@test`, role,
        congregationId, hierarchyId: null, scopeLevel: "Congregation",
      });
    }

    const users = await getOfflineUsers();
    const ids = users.map((u) => u.userId).sort();
    expect(ids).toEqual(["a-user", "e-user", "t-user"]); // no s-user (Secretary)
    expect(users.every((u) => u.role !== "Secretary")).toBe(true);
    // Only eligible congregations are offered for offline unlock.
    expect(users.map((u) => u.congregationId).sort()).toEqual(["cong-A", "cong-B", "cong-C"]);
  });
});
