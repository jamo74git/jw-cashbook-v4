import { describe, it, expect } from "vitest";
import { effectiveRole, viewableAsRoles } from "@/lib/permissions";
import { AUDIT_ACTION_TYPES } from "@/lib/types";

describe("View-as-role helpers (FEAT-003)", () => {
  it("never offers HO as a view-as target (the lens only narrows below the operator)", () => {
    expect(viewableAsRoles()).not.toContain("HO");
  });

  it("offers the field/review roles to preview", () => {
    const roles = viewableAsRoles();
    for (const r of ["Treasurer", "Chairperson", "Auditor", "Secretary", "Elder", "Overseer", "Apostle"] as const) {
      expect(roles).toContain(r);
    }
  });

  it("effectiveRole uses the view-as role when a lens is active, else the real role", () => {
    expect(effectiveRole("HO", "Treasurer")).toBe("Treasurer");
    expect(effectiveRole("HO", null)).toBe("HO");
  });

  it("exposes VIEW_AS_ENTER / VIEW_AS_EXIT audit action types", () => {
    expect(AUDIT_ACTION_TYPES).toContain("VIEW_AS_ENTER");
    expect(AUDIT_ACTION_TYPES).toContain("VIEW_AS_EXIT");
  });
});
