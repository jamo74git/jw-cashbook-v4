import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { createInvitationClient } from "@/lib/supabase/client";

// The invitation email uses an app URL fragment so the token hash is not sent
// as part of the app's page request. Supabase Auth verifies it on explicit action.
export function AcceptInvitationPage() {
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("token_hash"));
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const invitation = useRef<ReturnType<typeof createInvitationClient> | null>(null);
  const [verifiedId, setVerifiedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  async function accept() {
    if (!token || busy || password !== confirm || password.length < 12) return;
    setError(""); setBusy(true);
    try {
      const supabase = invitation.current ?? (invitation.current = createInvitationClient());
      let id = verifiedId;
      if (!id) {
        const { data, error } = await supabase.auth.verifyOtp({ token_hash: token, type: "invite" });
        if (error || !data.user || !data.session) {
          setError("This invitation could not be verified. Ask DHO to check or renew it."); return;
        }
        id = data.user.id; setVerifiedId(id);
        window.history.replaceState(null, "", window.location.pathname);
      }
      const current = await supabase.auth.getUser();
      if (current.data.user?.id !== id) {
        setError("The invitation session changed. Ask DHO to check your invitation."); return;
      }
      const change = await supabase.auth.updateUser({ password });
      if (change.error) {
        setError("The password could not be set. Choose a stronger password or try again."); return;
      }
      // Sign in normally afterwards to initialise the existing Cashbook offline flow.
      await supabase.auth.signOut({ scope: "local" });
      invitation.current = null;
      setPassword(""); setConfirm(""); setDone(true);
    } catch { setError("Unable to finish setup. Check your connection and try again."); }
    finally { setBusy(false); }
  }
  return <main className="max-w-md mx-auto space-y-4 p-6">
    <h1 className="text-xl font-bold">Set up your Cashbook account</h1>
    {done ? <p>Account setup is complete. <Link to="/login" className="underline">Sign in</Link></p> :
      !token ? <p>Open the invitation link from your email.</p> :
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void accept(); }}>
        <label className="block">New password <input type="password" autoComplete="new-password" required
          minLength={12} value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <label className="block">Confirm password <input type="password" autoComplete="new-password" required
          minLength={12} value={confirm} onChange={(e) => setConfirm(e.target.value)} /></label>
        {error && <p role="alert">{error}</p>}
        <button className="rounded border px-3 py-2" type="submit" disabled={busy || password !== confirm || password.length < 12}>
          {busy ? "Setting up…" : "Accept invitation"}
        </button>
      </form>}
  </main>;
}
