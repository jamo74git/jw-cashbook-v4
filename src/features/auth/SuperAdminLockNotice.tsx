// ─────────────────────────────────────────────────────────────────────────────
// FEAT-004 — Sign-in notice shown to a Morriscom Super Admin operator whose grant
// is NOT yet active. Grant/status-driven copy (no role-string checks): the operator
// learns that Super Admin access is locked until MFA enrolment + independent
// approval are complete. Their normal role access (if any) still proceeds.
// ─────────────────────────────────────────────────────────────────────────────

import type { SuperAdminGrantStatus } from "@/lib/permissions";

export function SuperAdminLockNotice({
  status,
  onContinue,
}: {
  status: Extract<SuperAdminGrantStatus, "pending" | "suspended">;
  onContinue: () => void;
}) {
  const message =
    status === "pending"
      ? "Your Super Admin access is pending. It stays locked until you enrol multi-factor authentication and a second Super Admin approves your activation."
      : "Your Super Admin access is suspended for factor recovery. It stays locked until a second Super Admin approves your replacement authenticator.";

  return (
    <div className="space-y-3">
      <div role="status" className="rounded border border-amber-500/40 bg-amber-50 px-3 py-2 text-sm text-amber-900">
        <p className="font-medium">Super Admin access locked</p>
        <p className="mt-1 text-xs">{message}</p>
      </div>
      <button
        type="button"
        onClick={onContinue}
        className="w-full rounded border px-3 py-2 text-sm hover:bg-muted"
      >
        Continue
      </button>
    </div>
  );
}
