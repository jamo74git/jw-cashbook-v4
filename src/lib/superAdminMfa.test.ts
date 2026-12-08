import { describe, it, expect } from "vitest";
import {
  decodeJwtAal,
  isAal2,
  authorizePrivilegedWrite,
} from "../../supabase/functions/_shared/superadmin-auth";
import { AUDIT_ACTION_TYPES } from "@/lib/types";

// Build a minimal, UNSIGNED JWT carrying the given payload (the gate reads the `aal`
// claim from a token whose authenticity auth.getUser already established).
function jwt(payload: Record<string, unknown>): string {
  const b64url = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64url(JSON.stringify(payload))}.sig`;
}

describe("decodeJwtAal (FEAT-004)", () => {
  it("reads the aal claim from a well-formed token", () => {
    expect(decodeJwtAal(jwt({ aal: "aal2", sub: "u1" }))).toBe("aal2");
    expect(decodeJwtAal(jwt({ aal: "aal1" }))).toBe("aal1");
  });

  it("fails closed to null for a missing claim or malformed token", () => {
    expect(decodeJwtAal(jwt({ sub: "u1" }))).toBeNull();
    expect(decodeJwtAal("not-a-jwt")).toBeNull();
    expect(decodeJwtAal("a.b")).toBeNull();
    expect(decodeJwtAal("a.$$$.c")).toBeNull();
  });

  it("isAal2 is true only for aal2", () => {
    expect(isAal2("aal2")).toBe(true);
    expect(isAal2("aal1")).toBe(false);
    expect(isAal2(null)).toBe(false);
  });
});

describe("authorizePrivilegedWrite (FEAT-004)", () => {
  it("denies a caller who is neither HO nor Super Admin", () => {
    expect(authorizePrivilegedWrite({ isHO: false, isSuper: false, aal: "aal2" })).toEqual({
      allowed: false,
      status: 403,
      code: "FORBIDDEN",
    });
  });

  it("requires aal2 for a Super Admin (aal1 denied)", () => {
    expect(authorizePrivilegedWrite({ isHO: false, isSuper: true, aal: "aal1" })).toEqual({
      allowed: false,
      status: 403,
      code: "MFA_REQUIRED",
    });
    expect(authorizePrivilegedWrite({ isHO: false, isSuper: true, aal: null })).toEqual({
      allowed: false,
      status: 403,
      code: "MFA_REQUIRED",
    });
  });

  it("requires aal2 for a Super Admin exercising INHERITED HO authority (aal1 denied)", () => {
    expect(authorizePrivilegedWrite({ isHO: true, isSuper: true, aal: "aal1" })).toEqual({
      allowed: false,
      status: 403,
      code: "MFA_REQUIRED",
    });
  });

  it("allows a Super Admin with an aal2 session", () => {
    expect(authorizePrivilegedWrite({ isHO: false, isSuper: true, aal: "aal2" }).allowed).toBe(true);
    expect(authorizePrivilegedWrite({ isHO: true, isSuper: true, aal: "aal2" }).allowed).toBe(true);
  });

  it("leaves a plain HO (not a Super Admin) on aal1 unchanged", () => {
    expect(authorizePrivilegedWrite({ isHO: true, isSuper: false, aal: "aal1" }).allowed).toBe(true);
    expect(authorizePrivilegedWrite({ isHO: true, isSuper: false, aal: null }).allowed).toBe(true);
  });
});

describe("Super Admin workflow audit action types (FEAT-004)", () => {
  it("exposes approve/factor-reset/revoke audit action types", () => {
    expect(AUDIT_ACTION_TYPES).toContain("SUPER_ADMIN_APPROVE_ACTIVATION");
    expect(AUDIT_ACTION_TYPES).toContain("SUPER_ADMIN_FACTOR_RESET");
    expect(AUDIT_ACTION_TYPES).toContain("SUPER_ADMIN_REVOKE");
  });
});
