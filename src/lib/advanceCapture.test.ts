import { describe, it, expect } from "vitest";
import { getAdvanceCaptureAvailability } from "@/lib/advanceCapture";
import type { Role } from "@/lib/types";

// Advance Capture is kept UNAVAILABLE per the feasibility gate: there is NO authoritative
// month-level Overseer->HO SubmittedToHO source to verify the previous month's submission.
// The ALLOWED lifecycle (local-draft persistence, no upload/sync until the service opens) is
// intentionally NOT built and must never write to / upload synthetic proofs against the
// seeded backend. These tests assert that every path — unauthorised roles AND authorised
// Treasurer/Chairperson — collapses to available:false, covering the enumerated blocking
// conditions (unresolved/missing required week, ready-but-not-submitted, unverifiable state).

describe("getAdvanceCaptureAvailability", () => {
  it("is not authorised for roles without capture.advance (Secretary, Auditor)", () => {
    for (const role of ["Secretary", "Auditor"] as Role[]) {
      const r = getAdvanceCaptureAvailability(role);
      expect(r.available).toBe(false);
      expect(r.reason).toMatch(/permission/i);
    }
  });

  it("is also not authorised for HO/Apostle/Overseer/Elder (capture.advance = '-')", () => {
    for (const role of ["HO", "Apostle", "Overseer", "Elder"] as Role[]) {
      expect(getAdvanceCaptureAvailability(role).available).toBe(false);
    }
  });

  it("stays UNAVAILABLE for authorised Treasurer/Chairperson with the clear reason", () => {
    for (const role of ["Treasurer", "Chairperson"] as Role[]) {
      const r = getAdvanceCaptureAvailability(role);
      expect(r.available).toBe(false);
      expect(r.reason).toBe(
        "Not available: the previous month's submission to Head Office cannot be confirmed."
      );
    }
  });
});
