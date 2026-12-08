// ─────────────────────────────────────────────────────────────────────────────
// MORRISCOM SUPER ADMIN — management + read-only View-as (FEAT-003).
// Reachable only through the Super-Admin-only /superadmin route (grant-gated). The
// server is authoritative: list/grant/revoke go through admin-write, whose RPCs
// re-check is_super_admin(p_actor), and an HO can never reach this data.
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { adminApi, type SuperAdminRow } from "@/ho/adminApi";
import { getDashboardRoute, viewableAsRoles } from "@/lib/permissions";
import { useViewAs } from "@/lib/viewAsContext";
import { useOnlineStatus } from "@/lib/useOnlineStatus";
import type { Role } from "@/lib/types";

export function SuperAdminScreen() {
  const online = useOnlineStatus();
  const navigate = useNavigate();
  const { enter } = useViewAs();

  const [rows, setRows] = useState<SuperAdminRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const [newUserId, setNewUserId] = useState("");
  const [newNotes, setNewNotes] = useState("");
  const [viewRole, setViewRole] = useState<Role>("Treasurer");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const res = await adminApi.listSuperAdmins();
    if (!res.ok) setError(res.error ?? "Could not load super admins.");
    else setRows(res.data?.super_admins ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (online) void load();
    else setLoading(false);
  }, [online, load]);

  async function grant() {
    if (!newUserId.trim() || busy) return;
    setBusy(true);
    setError("");
    setStatus("");
    const res = await adminApi.grantSuperAdmin({ user_id: newUserId.trim(), notes: newNotes.trim() || undefined });
    if (!res.ok) setError(res.error ?? "Grant failed.");
    else {
      setStatus("Super Admin granted.");
      setNewUserId("");
      setNewNotes("");
      await load();
    }
    setBusy(false);
  }

  async function revoke(userId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setStatus("");
    const res = await adminApi.revokeSuperAdmin({ user_id: userId });
    if (!res.ok) setError(res.error ?? "Revoke failed.");
    else {
      setStatus("Super Admin revoked.");
      await load();
    }
    setBusy(false);
  }

  async function startViewAs() {
    await enter(viewRole);
    navigate(getDashboardRoute(viewRole));
  }

  if (!online) {
    return <p className="p-6 text-sm text-amber-700">Offline Unavailable — connect to a stable network to manage Super Admins.</p>;
  }

  return (
    <main className="mx-auto max-w-4xl space-y-6 p-6">
      <header className="space-y-1">
        <h1 className="text-xl font-bold">Morriscom Super Admin</h1>
        <p className="text-sm text-muted-foreground">
          The Super Admin tier sits above Head Office and is the only tier that may validate and run bulk imports.
          Head Office cannot see or manage this list.
        </p>
      </header>

      <nav className="text-sm">
        <Link to="/superadmin/imports" className="text-primary underline">DHO Imports →</Link>
      </nav>

      {error && <p role="alert" className="rounded border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
      {status && <p role="status" className="rounded border border-emerald-500/40 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{status}</p>}

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Current Super Admins</h2>
        {loading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No super admins are listed.</p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b">
                <th className="py-1 pr-2">User ID</th>
                <th className="py-1 pr-2">Status</th>
                <th className="py-1 pr-2">Created</th>
                <th className="py-1 pr-2">Notes</th>
                <th className="py-1" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.user_id} className="border-b">
                  <td className="py-1 pr-2 font-mono">{r.user_id}</td>
                  <td className="py-1 pr-2">{r.status}</td>
                  <td className="py-1 pr-2">{new Date(r.created_at).toLocaleDateString()}</td>
                  <td className="py-1 pr-2">{r.notes ?? ""}</td>
                  <td className="py-1">
                    {r.status === "active" && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => { void revoke(r.user_id); }}
                        className="rounded border px-2 py-0.5 text-xs hover:bg-muted"
                      >
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Grant Super Admin</h2>
        <p className="text-xs text-muted-foreground">
          Enter the Supabase Auth user id. Subsequent operators should go through the MFA + independent-approval
          process (FEAT-004) before activation.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="block text-xs">
            Auth user id
            <input
              value={newUserId}
              onChange={(e) => setNewUserId(e.target.value)}
              className="mt-1 w-80 rounded border px-2 py-1 font-mono text-xs"
              placeholder="00000000-0000-0000-0000-000000000000"
            />
          </label>
          <label className="block text-xs">
            Notes
            <input
              value={newNotes}
              onChange={(e) => setNewNotes(e.target.value)}
              className="mt-1 w-64 rounded border px-2 py-1 text-xs"
              placeholder="Approval reference"
            />
          </label>
          <button
            type="button"
            disabled={busy || !newUserId.trim()}
            onClick={() => { void grant(); }}
            className="rounded border px-3 py-1.5 text-xs hover:bg-muted"
          >
            Grant
          </button>
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">View as role (read-only preview)</h2>
        <p className="text-xs text-muted-foreground">
          Preview the app as another role. This only narrows the UI — your real access is unchanged because the
          server still answers under your identity. Entering and exiting are recorded in the audit log.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="block text-xs">
            Role
            <select
              value={viewRole}
              onChange={(e) => setViewRole(e.target.value as Role)}
              className="mt-1 rounded border px-2 py-1 text-xs"
            >
              {viewableAsRoles().map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={() => { void startViewAs(); }}
            className="rounded border px-3 py-1.5 text-xs hover:bg-muted"
          >
            Enter preview
          </button>
        </div>
      </section>
    </main>
  );
}
