import { describe, it, expect } from "vitest";
import {
  evaluateEnforcedDistrict,
  evaluateHoEntraSession,
  type EntraSessionContext,
} from "@/lib/districtSso";

// A session that authenticated through an approved Entra connection "conn-A".
const entraA: EntraSessionContext = { idpConnectionRef: "conn-A", hasMicrosoftIdentity: true };
// A plain Head Office password session — no Microsoft identity, no connection.
const passwordSession: EntraSessionContext = { idpConnectionRef: null, hasMicrosoftIdentity: false };

describe("evaluateEnforcedDistrict (FEAT-005, single District)", () => {
  it("denies when the District's connection is still 'Pending configuration'", () => {
    expect(evaluateEnforcedDistrict({ districtId: "D1", idpConnectionRef: null }, entraA)).toEqual({
      districtId: "D1", allowed: false, reason: "pending_config",
    });
  });

  it("denies a password session (no approved Microsoft identity)", () => {
    expect(evaluateEnforcedDistrict({ districtId: "D1", idpConnectionRef: "conn-A" }, passwordSession)).toEqual({
      districtId: "D1", allowed: false, reason: "no_microsoft_identity",
    });
  });

  it("denies a Microsoft session that came through a DIFFERENT connection", () => {
    const other: EntraSessionContext = { idpConnectionRef: "conn-B", hasMicrosoftIdentity: true };
    expect(evaluateEnforcedDistrict({ districtId: "D1", idpConnectionRef: "conn-A" }, other)).toEqual({
      districtId: "D1", allowed: false, reason: "wrong_connection",
    });
  });

  it("allows a Microsoft session through the District's approved connection", () => {
    expect(evaluateEnforcedDistrict({ districtId: "D1", idpConnectionRef: "conn-A" }, entraA)).toEqual({
      districtId: "D1", allowed: true, reason: "ok",
    });
  });
});

describe("evaluateHoEntraSession (FEAT-005, composition — GATED OFF by default)", () => {
  it("is a no-op when nothing is enforced: every granted District stays allowed (HO login unchanged)", () => {
    const result = evaluateHoEntraSession({
      grantedDistrictIds: ["D1", "D2"],
      enforcedGates: [],
      session: passwordSession,
    });
    expect(result).toEqual({
      sessionAllowed: true,
      allowedDistrictIds: ["D1", "D2"],
      deniedDistrictIds: [],
    });
  });

  it("requires BOTH a session from the District's connection AND a grant (Rule 1)", () => {
    // Granted + Entra session through the approved connection -> allowed.
    expect(
      evaluateHoEntraSession({
        grantedDistrictIds: ["D1"],
        enforcedGates: [{ districtId: "D1", idpConnectionRef: "conn-A" }],
        session: entraA,
      })
    ).toEqual({ sessionAllowed: true, allowedDistrictIds: ["D1"], deniedDistrictIds: [] });

    // Same grant but only a password session -> denied, session blocked.
    expect(
      evaluateHoEntraSession({
        grantedDistrictIds: ["D1"],
        enforcedGates: [{ districtId: "D1", idpConnectionRef: "conn-A" }],
        session: passwordSession,
      })
    ).toEqual({ sessionAllowed: false, allowedDistrictIds: [], deniedDistrictIds: ["D1"] });
  });

  it("a new HO with a Microsoft identity but NO Cashbook grant is denied (Rule 2)", () => {
    const result = evaluateHoEntraSession({
      grantedDistrictIds: [], // no explicit Cashbook grant
      enforcedGates: [{ districtId: "D1", idpConnectionRef: "conn-A" }],
      session: entraA,
    });
    expect(result).toEqual({ sessionAllowed: false, allowedDistrictIds: [], deniedDistrictIds: ["D1"] });
  });

  it("a SHARED connection grants access only to explicitly-granted Districts (Rule 3)", () => {
    // Districts D1 and D2 share the same approved connection "conn-A". The operator is
    // granted ONLY D1. A session through conn-A satisfies D1 but must NOT leak D2.
    const result = evaluateHoEntraSession({
      grantedDistrictIds: ["D1"],
      enforcedGates: [
        { districtId: "D1", idpConnectionRef: "conn-A" },
        { districtId: "D2", idpConnectionRef: "conn-A" },
      ],
      session: entraA,
    });
    expect(result.sessionAllowed).toBe(true);
    expect(result.allowedDistrictIds).toEqual(["D1"]);
    expect(result.deniedDistrictIds).toEqual(["D2"]);
  });

  it("keeps non-enforced granted Districts available while an enforced one fails", () => {
    // D1 enforced (fails on a password session); D2 not enforced -> session still resolves.
    const result = evaluateHoEntraSession({
      grantedDistrictIds: ["D1", "D2"],
      enforcedGates: [{ districtId: "D1", idpConnectionRef: "conn-A" }],
      session: passwordSession,
    });
    expect(result.sessionAllowed).toBe(true);
    expect(result.allowedDistrictIds).toEqual(["D2"]);
    expect(result.deniedDistrictIds).toEqual(["D1"]);
  });
});
