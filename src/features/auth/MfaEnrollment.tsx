// ─────────────────────────────────────────────────────────────────────────────
// FEAT-004 — TOTP (authenticator app) enrolment entry point for Super Admin
// operators. Super-admin privileged actions require an aal2 (MFA-verified) session
// on the SERVER, so an operator must enrol a TOTP factor and then satisfy a
// challenge at sign-in.
//
// NOTE: live enrolment needs a real authenticator device and (for subsequent
// operators) an independent approver — those steps are a verification BLOCKER that
// cannot be completed headlessly. This component provides the UI; it uses the
// standard supabase.auth.mfa API (enroll -> challenge -> verify).
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

interface EnrollState {
  factorId: string;
  qrCode: string; // SVG data URI from Supabase
  secret: string;
}

export function MfaEnrollment() {
  const supabase = createClient();
  const [verifiedFactors, setVerifiedFactors] = useState<number | null>(null);
  const [enroll, setEnroll] = useState<EnrollState | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const refreshFactors = useCallback(async () => {
    const { data, error: listErr } = await supabase.auth.mfa.listFactors();
    if (listErr) {
      setVerifiedFactors(0);
      return;
    }
    const totp = data?.totp ?? [];
    setVerifiedFactors(totp.filter((f) => f.status === "verified").length);
  }, [supabase]);

  useEffect(() => {
    void refreshFactors();
  }, [refreshFactors]);

  async function startEnrol() {
    setBusy(true);
    setError("");
    setStatus("");
    const { data, error: enrollErr } = await supabase.auth.mfa.enroll({
      factorType: "totp",
      friendlyName: `super-admin-${Date.now()}`,
    });
    setBusy(false);
    if (enrollErr || !data) {
      setError(enrollErr?.message ?? "Could not start MFA enrolment.");
      return;
    }
    setEnroll({ factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret });
  }

  async function verify() {
    if (!enroll || !code.trim() || busy) return;
    setBusy(true);
    setError("");
    const challenge = await supabase.auth.mfa.challenge({ factorId: enroll.factorId });
    if (challenge.error || !challenge.data) {
      setBusy(false);
      setError(challenge.error?.message ?? "Could not create the MFA challenge.");
      return;
    }
    const { error: verifyErr } = await supabase.auth.mfa.verify({
      factorId: enroll.factorId,
      challengeId: challenge.data.id,
      code: code.trim(),
    });
    setBusy(false);
    if (verifyErr) {
      setError(verifyErr.message);
      return;
    }
    setStatus("Authenticator verified. Your session is now MFA-verified.");
    setEnroll(null);
    setCode("");
    await refreshFactors();
  }

  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">Multi-factor authentication (TOTP)</h2>
      <p className="text-xs text-muted-foreground">
        Super Admin actions require an MFA-verified session. Enrol an authenticator app, then
        enter a code to verify. Live enrolment needs a real device.
      </p>

      {error && <p role="alert" className="rounded border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
      {status && <p role="status" className="rounded border border-emerald-500/40 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{status}</p>}

      {verifiedFactors !== null && verifiedFactors > 0 && !enroll && (
        <p className="text-xs text-emerald-700">
          {verifiedFactors} verified authenticator{verifiedFactors === 1 ? "" : "s"} on file.
        </p>
      )}

      {!enroll ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => { void startEnrol(); }}
          className="rounded border px-3 py-1.5 text-xs hover:bg-muted"
        >
          {verifiedFactors && verifiedFactors > 0 ? "Add another authenticator" : "Enrol authenticator"}
        </button>
      ) : (
        <div className="space-y-2 rounded border p-3">
          <p className="text-xs text-muted-foreground">Scan this QR code in your authenticator app, or enter the secret manually.</p>
          {/* Supabase returns an SVG data URI for the QR code. */}
          <img src={enroll.qrCode} alt="TOTP enrolment QR code" width={160} height={160} className="rounded bg-white p-1" />
          <p className="font-mono text-[11px] break-all">{enroll.secret}</p>
          <label className="block text-xs">
            6-digit code
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              className="mt-1 w-32 rounded border px-2 py-1 font-mono text-xs"
              placeholder="000000"
            />
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy || !code.trim()}
              onClick={() => { void verify(); }}
              className="rounded border px-3 py-1.5 text-xs hover:bg-muted"
            >
              Verify
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => { setEnroll(null); setCode(""); setError(""); }}
              className="rounded border px-3 py-1.5 text-xs hover:bg-muted"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
