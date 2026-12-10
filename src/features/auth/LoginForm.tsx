import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { createClient } from "@/lib/supabase/client";
import { getDashboardRoute, mySuperAdminGrantStatus, pickOfflineEligibleAccess } from "@/lib/permissions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Turnstile } from "@/components/Turnstile";
import { turnstileFailureMessage } from "@/lib/auth/turnstile";
import { SuperAdminLockNotice } from "@/features/auth/SuperAdminLockNotice";
import type { Role, HierarchyLevel } from "@/lib/types";

export interface AuthenticatedContext {
  userId: string;
  email: string;
  password: string;
  role: Role;
  turnstileToken: string | null;
  // Scope captured for the offline profile / breadcrumb (offline-pin-multiuser). These
  // reflect the PRIMARY (earliest) active assignment and drive online routing/display.
  congregationId: string | null;
  hierarchyId: string | null;
  scopeLevel: HierarchyLevel;
  accessStartDate: string | null;
  accessEndDate: string | null;
  // The OFFLINE-eligible assignment resolved PER ASSIGNMENT (matrix-routed), or null when
  // the user is online-only in every assignment. The offline profile + PIN setup bind to
  // THIS assignment so a mixed-role user's offline access stays within their eligible
  // congregation rather than following whichever single primary row won.
  offlineAccess: {
    role: Role;
    congregationId: string | null;
    hierarchyId: string | null;
    scopeLevel: HierarchyLevel;
  } | null;
}

interface LoginFormProps {
  /**
   * If provided, called on successful online authentication instead of navigating,
   * so the parent can offer offline-PIN setup. Password is passed transiently in
   * memory so activateOffline can re-authenticate; it is not persisted.
   */
  onAuthenticated?: (ctx: AuthenticatedContext) => void;
}

export function LoginForm({ onAuthenticated }: LoginFormProps) {
  const navigate = useNavigate();
  const supabase = createClient();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  // Super Admin sign-in lock (FEAT-004): set when the operator's grant is pending/
  // suspended so their Super Admin access is clearly flagged as locked before they
  // proceed with their normal role access.
  const [lock, setLock] = useState<"pending" | "suspended" | null>(null);
  const [proceed, setProceed] = useState<(() => void) | null>(null);

  const siteKey = import.meta.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    // Step 0: Turnstile (if configured) — verified server-side via Edge Function.
    if (siteKey && !turnstileToken) {
      setLoading(false);
      setError("Please complete the security verification.");
      return;
    }
    if (turnstileToken) {
      const { data, error: verifyErr } = await supabase.functions.invoke("verify-turnstile", {
        body: { token: turnstileToken },
      });
      if (verifyErr || !data?.success) {
        setLoading(false);
        setError(await turnstileFailureMessage(data, verifyErr));
        return;
      }
    }

    // Step 1: authenticate.
    const { data, error: authError } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (authError || !data.user) {
      setLoading(false);
      setError("Invalid email or password");
      return;
    }

    // Step 2: active access records. Fetch ALL (deterministically ordered) so offline
    // eligibility can be resolved per assignment; the PRIMARY (earliest) row still drives
    // the online date-window check and dashboard routing, unchanged.
    const { data: accessRows, error: accessError } = await supabase
      .from("user_hierarchy_access")
      .select("role, status, start_date, end_date, congregation_id, hierarchy_id, scope_level")
      .eq("user_id", data.user.id)
      .eq("status", "active")
      .order("created_at", { ascending: true });

    if (accessError || !accessRows || accessRows.length === 0) {
      await supabase.auth.signOut();
      setLoading(false);
      setError("Access is restricted to registered congregation members.");
      return;
    }
    const access = accessRows[0];

    // Step 3: date window.
    const nowIso = new Date().toISOString();
    if (access.start_date && access.start_date > nowIso) {
      await supabase.auth.signOut();
      setLoading(false);
      setError("Your access has not yet started. Contact your administrator.");
      return;
    }
    if (access.end_date && access.end_date < nowIso) {
      await supabase.auth.signOut();
      setLoading(false);
      setError("Your access has expired. Contact your administrator.");
      return;
    }

    // Step 4: HO users must have >= 1 district assignment.
    if (access.role === "HO") {
      const { data: districts } = await supabase
        .from("ho_district_assignments")
        .select("district_id")
        .eq("user_id", data.user.id)
        .limit(1);
      if (!districts || districts.length === 0) {
        await supabase.auth.signOut();
        setLoading(false);
        setError("No district assignment found. Contact Head Office.");
        return;
      }
    }

    const role = access.role as Role;

    // Resolve the offline-eligible assignment PER ASSIGNMENT (matrix-routed). null when the
    // user is online-only everywhere; otherwise the offline profile + PIN bind to this row.
    const eligibleRow = pickOfflineEligibleAccess(
      accessRows as Array<{ role: Role } & Record<string, unknown>>
    );
    const offlineAccess = eligibleRow
      ? {
          role: eligibleRow.role as Role,
          congregationId: (eligibleRow.congregation_id as string | null) ?? null,
          hierarchyId: (eligibleRow.hierarchy_id as string | null) ?? null,
          scopeLevel: (eligibleRow.scope_level as HierarchyLevel) ?? "Congregation",
        }
      : null;

    // Resolve how to continue once (PIN setup hand-off, or route to the dashboard).
    const continueSignIn = () => {
      if (onAuthenticated) {
        onAuthenticated({
          userId: data.user.id,
          email: email.trim(),
          password,
          role,
          turnstileToken,
          congregationId: (access.congregation_id as string | null) ?? null,
          hierarchyId: (access.hierarchy_id as string | null) ?? null,
          scopeLevel: (access.scope_level as HierarchyLevel) ?? "Congregation",
          accessStartDate: (access.start_date as string | null) ?? null,
          accessEndDate: (access.end_date as string | null) ?? null,
          offlineAccess,
        });
      } else {
        navigate(getDashboardRoute(role));
      }
    };

    // Super Admin lock (FEAT-004): a pending/suspended operator is told their Super
    // Admin access is locked (MFA + approval outstanding) before proceeding. Normal
    // (non-super) users get 'none' here and continue without interruption.
    const grantStatus = await mySuperAdminGrantStatus();
    setLoading(false);
    if (grantStatus === "pending" || grantStatus === "suspended") {
      setProceed(() => continueSignIn);
      setLock(grantStatus);
      return;
    }
    continueSignIn();
  }

  if (lock && proceed) {
    return <SuperAdminLockNotice status={lock} onContinue={proceed} />;
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="email">Email address</Label>
        <Input
          id="email"
          type="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoComplete="email"
          aria-describedby={error ? "login-error" : undefined}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="password">Password</Label>
        <Input
          id="password"
          type="password"
          placeholder="Enter your password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          autoComplete="current-password"
        />
      </div>

      {/* Renders only if NEXT_PUBLIC_TURNSTILE_SITE_KEY is set */}
      <Turnstile
        onVerify={(token) => setTurnstileToken(token)}
        onError={() => setError("Security verification failed. Please refresh.")}
      />

      {error && (
        <p id="login-error" role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <Button type="submit" className="w-full" disabled={loading}>
        {loading ? "Signing in..." : "Sign In"}
      </Button>
    </form>
  );
}
