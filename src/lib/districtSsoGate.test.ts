// ─────────────────────────────────────────────────────────────────────────────
// FEAT-005 — resolveAccess wiring proof. The per-District Entra gate must be inert
// (HO login UNCHANGED) while no granted District is enforced, and must fail closed for
// an HO whose only granted District IS enforced but whose session does not satisfy it.
// The Supabase client is mocked so the gate's data path is deterministic.
// ─────────────────────────────────────────────────────────────────────────────

import { describe, it, expect, beforeEach, vi } from "vitest";

const mock = vi.hoisted(() => ({
  userId: "ho-1",
  accessRow: { user_id: "ho-1", role: "HO", status: "active" } as Record<string, unknown> | null,
  // my_district_entra_gate result rows.
  gateRows: [] as Array<{ district_id: string; idp_connection_ref: string | null }>,
  hoDistricts: [{ district_id: "D1" }] as Array<{ district_id: string }>,
  // Supabase session carried by auth.getSession (password session => no azure identity).
  session: { user: { id: "ho-1", identities: [] as unknown[], app_metadata: {} } } as unknown,
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: mock.userId } }, error: null }),
      getSession: async () => ({ data: { session: mock.session }, error: null }),
    },
    rpc: async (fn: string) =>
      fn === "my_district_entra_gate" ? { data: mock.gateRows, error: null } : { data: null, error: null },
    from: (table: string) => {
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: () => builder,
        lte: () => builder,
        or: () => builder,
        order: () => builder,
        limit: () => builder,
        maybeSingle: async () => ({ data: mock.accessRow, error: null }),
        // Thenable so `await from('ho_district_assignments').select().eq()` resolves a list.
        then: (resolve: (v: unknown) => unknown) =>
          resolve(table === "ho_district_assignments" ? { data: mock.hoDistricts, error: null } : { data: [], error: null }),
      };
      return builder;
    },
  }),
}));

// db is only touched on the offline branch (not exercised here); stub to keep imports light.
vi.mock("@/db/schema", () => ({ db: { offlineUsers: { get: async () => null } } }));

import { resolveAccess } from "@/lib/routeGuard";

describe("resolveAccess + per-District Entra gate (FEAT-005)", () => {
  beforeEach(() => {
    // resolveAccess takes its online branch only when navigator.onLine is truthy.
    if (typeof navigator !== "undefined") {
      Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
    }
    mock.accessRow = { user_id: "ho-1", role: "HO", status: "active" };
    mock.gateRows = [];
    mock.hoDistricts = [{ district_id: "D1" }];
    mock.session = { user: { id: "ho-1", identities: [], app_metadata: {} } };
  });

  it("resolves HO access UNCHANGED when no District is enforced (gate is a no-op)", async () => {
    const access = await resolveAccess();
    expect(access).not.toBeNull();
    expect(access?.role).toBe("HO");
    expect(access?.user_id).toBe("ho-1");
  });

  it("blocks an HO whose only granted District is enforced and whose session fails the gate", async () => {
    mock.gateRows = [{ district_id: "D1", idp_connection_ref: "conn-A" }]; // D1 enforced
    // Session is a plain password session (no azure identity) -> gate denies D1, and D1
    // is the HO's only granted District, so the session resolves to null.
    const access = await resolveAccess();
    expect(access).toBeNull();
  });

  it("still resolves when the HO retains a non-enforced granted District", async () => {
    mock.gateRows = [{ district_id: "D1", idp_connection_ref: "conn-A" }]; // only D1 enforced
    mock.hoDistricts = [{ district_id: "D1" }, { district_id: "D2" }]; // D2 not enforced
    const access = await resolveAccess();
    expect(access).not.toBeNull();
    expect(access?.role).toBe("HO");
  });

  it("leaves a non-HO role untouched by the gate", async () => {
    mock.accessRow = { user_id: "treas-1", role: "Treasurer", status: "active" };
    mock.gateRows = [{ district_id: "D1", idp_connection_ref: "conn-A" }];
    const access = await resolveAccess();
    expect(access?.role).toBe("Treasurer");
  });
});
