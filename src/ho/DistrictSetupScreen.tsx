// ─────────────────────────────────────────────────────────────────────────────
// DISTRICT SETUP — per-District Microsoft Entra sign-in config (FEAT-005).
// Reachable only through the Super-Admin-only /superadmin route (grant-gated). The
// server is authoritative: every read/write goes through admin-write, whose RPCs
// re-check is_super_admin(p_actor), so an HO can never reach this data.
//
// Enforcement is IMPLEMENTED but GATED OFF: this screen records the approved Entra
// tenant/connection, rollout status and agreed cutover date. Flipping a District to
// `enforced` is deliberately NOT exposed here — it happens only after pilot acceptance
// and an agreed cutover date, per the task note.
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { adminApi, type SsoConnectionRow, type DistrictSsoRow } from "@/ho/adminApi";
import { useOnlineStatus } from "@/lib/useOnlineStatus";

export function DistrictSetupScreen() {
  const online = useOnlineStatus();

  const [connections, setConnections] = useState<SsoConnectionRow[]>([]);
  const [districts, setDistricts] = useState<DistrictSsoRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  // New-connection form.
  const [tenantId, setTenantId] = useState("");
  const [connRef, setConnRef] = useState("");
  const [connLabel, setConnLabel] = useState("");
  const [connStatus, setConnStatus] = useState("pending");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const [connRes, distRes] = await Promise.all([
      adminApi.listSsoConnections(),
      adminApi.listDistrictSso(),
    ]);
    if (!connRes.ok) setError(connRes.error ?? "Could not load connections.");
    else setConnections(connRes.data?.connections ?? []);
    if (!distRes.ok) setError((prev) => prev || (distRes.error ?? "Could not load districts."));
    else setDistricts(distRes.data?.districts ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (online) void load();
    else setLoading(false);
  }, [online, load]);

  async function createConnection() {
    if (busy) return;
    setBusy(true);
    setError("");
    setStatus("");
    const res = await adminApi.upsertSsoConnection({
      entra_tenant_id: tenantId.trim() || undefined,
      idp_connection_ref: connRef.trim() || undefined,
      label: connLabel.trim() || undefined,
      status: connStatus,
    });
    if (!res.ok) setError(res.error ?? "Could not save the connection.");
    else {
      setStatus("Connection saved.");
      setTenantId("");
      setConnRef("");
      setConnLabel("");
      setConnStatus("pending");
      await load();
    }
    setBusy(false);
  }

  async function saveDistrict(
    districtId: string,
    connectionId: string | null,
    rolloutStatus: string,
    cutoverDate: string | null
  ) {
    if (busy) return;
    setBusy(true);
    setError("");
    setStatus("");
    const res = await adminApi.setDistrictSso({
      district_id: districtId,
      connection_id: connectionId || null,
      rollout_status: rolloutStatus,
      cutover_date: cutoverDate || null,
      // Enforcement stays OFF in the scaffolding phase (flipped only after pilot
      // acceptance + an agreed cutover date; not exposed in this screen).
      enforced: false,
    });
    if (!res.ok) setError(res.error ?? "Could not save the district setup.");
    else {
      setStatus("District setup saved.");
      await load();
    }
    setBusy(false);
  }

  if (!online) {
    return <p className="p-6 text-sm text-amber-700">Offline Unavailable — connect to a stable network to manage District Setup.</p>;
  }

  return (
    <main className="mx-auto max-w-4xl space-y-6 p-6">
      <header className="space-y-1">
        <h1 className="text-xl font-bold">District Setup — Microsoft Entra sign-in</h1>
        <p className="text-sm text-muted-foreground">
          Record each District's approved Entra tenant and IdP connection, its rollout status and the agreed
          cutover date. Enforcement is prepared but stays OFF until pilot acceptance and an agreed cutover date —
          Head Office password login keeps working throughout.
        </p>
      </header>

      <nav className="text-sm">
        <Link to="/superadmin" className="text-primary underline">← Super Admin</Link>
      </nav>

      {error && <p role="alert" className="rounded border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
      {status && <p role="status" className="rounded border border-emerald-500/40 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{status}</p>}

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Districts</h2>
        {loading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : districts.length === 0 ? (
          <p className="text-sm text-muted-foreground">No districts found.</p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b">
                <th className="py-1 pr-2">District</th>
                <th className="py-1 pr-2">Connection</th>
                <th className="py-1 pr-2">Rollout</th>
                <th className="py-1 pr-2">Cutover</th>
                <th className="py-1 pr-2">Enforced</th>
                <th className="py-1" />
              </tr>
            </thead>
            <tbody>
              {districts.map((d) => (
                <DistrictRow
                  key={d.district_id}
                  district={d}
                  connections={connections}
                  busy={busy}
                  onSave={saveDistrict}
                />
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Approved connections</h2>
        {loading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : connections.length === 0 ? (
          <p className="text-sm text-muted-foreground">No connections recorded yet.</p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b">
                <th className="py-1 pr-2">Label</th>
                <th className="py-1 pr-2">Tenant ID</th>
                <th className="py-1 pr-2">IdP ref</th>
                <th className="py-1 pr-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {connections.map((c) => (
                <tr key={c.id} className="border-b">
                  <td className="py-1 pr-2">{c.label ?? "—"}</td>
                  <td className="py-1 pr-2 font-mono">{c.entra_tenant_id ?? "—"}</td>
                  <td className="py-1 pr-2 font-mono">{c.idp_connection_ref ?? "Pending configuration"}</td>
                  <td className="py-1 pr-2">{c.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Add approved connection</h2>
        <p className="text-xs text-muted-foreground">
          Record the approved Entra tenant and the opaque IdP connection reference. Provider secrets are never
          entered or stored here — they live in Supabase Auth provider config / Edge secrets only.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="block text-xs">
            Label
            <input value={connLabel} onChange={(e) => setConnLabel(e.target.value)} className="mt-1 w-48 rounded border px-2 py-1 text-xs" placeholder="Client Entra (pilot)" />
          </label>
          <label className="block text-xs">
            Entra tenant ID
            <input value={tenantId} onChange={(e) => setTenantId(e.target.value)} className="mt-1 w-72 rounded border px-2 py-1 font-mono text-xs" placeholder="00000000-0000-0000-0000-000000000000" />
          </label>
          <label className="block text-xs">
            IdP connection ref
            <input value={connRef} onChange={(e) => setConnRef(e.target.value)} className="mt-1 w-56 rounded border px-2 py-1 font-mono text-xs" placeholder="(from Supabase SSO)" />
          </label>
          <label className="block text-xs">
            Status
            <select value={connStatus} onChange={(e) => setConnStatus(e.target.value)} className="mt-1 rounded border px-2 py-1 text-xs">
              <option value="pending">pending</option>
              <option value="approved">approved</option>
              <option value="disabled">disabled</option>
            </select>
          </label>
          <button type="button" disabled={busy} onClick={() => { void createConnection(); }} className="rounded border px-3 py-1.5 text-xs hover:bg-muted disabled:opacity-50">
            Save connection
          </button>
        </div>
      </section>
    </main>
  );
}

function DistrictRow({
  district,
  connections,
  busy,
  onSave,
}: {
  district: DistrictSsoRow;
  connections: SsoConnectionRow[];
  busy: boolean;
  onSave: (districtId: string, connectionId: string | null, rolloutStatus: string, cutoverDate: string | null) => void;
}) {
  const [connectionId, setConnectionId] = useState(district.connection_id ?? "");
  const [rollout, setRollout] = useState(district.rollout_status ?? "pending");
  const [cutover, setCutover] = useState(district.cutover_date ?? "");

  const configured = !!district.connection_id;

  return (
    <tr className="border-b align-top">
      <td className="py-1 pr-2">
        <div className="font-medium">{district.district_name}</div>
        <div className="font-mono text-[10px] text-muted-foreground">{district.district_code}</div>
      </td>
      <td className="py-1 pr-2">
        <select value={connectionId} onChange={(e) => setConnectionId(e.target.value)} className="rounded border px-2 py-1 text-xs">
          <option value="">Pending configuration</option>
          {connections.map((c) => (
            <option key={c.id} value={c.id}>{c.label ?? c.idp_connection_ref ?? c.id}</option>
          ))}
        </select>
        {!configured && <div className="text-[10px] text-amber-700">Pending configuration</div>}
      </td>
      <td className="py-1 pr-2">
        <select value={rollout} onChange={(e) => setRollout(e.target.value)} className="rounded border px-2 py-1 text-xs">
          <option value="pending">pending</option>
          <option value="configuring">configuring</option>
          <option value="ready">ready</option>
          <option value="enforced">enforced</option>
        </select>
      </td>
      <td className="py-1 pr-2">
        <input type="date" value={cutover} onChange={(e) => setCutover(e.target.value)} className="rounded border px-2 py-1 text-xs" />
      </td>
      <td className="py-1 pr-2">{district.enforced ? "Yes" : "No"}</td>
      <td className="py-1">
        <button
          type="button"
          disabled={busy}
          onClick={() => onSave(district.district_id, connectionId || null, rollout, cutover || null)}
          className="rounded border px-2 py-0.5 text-xs hover:bg-muted disabled:opacity-50"
        >
          Save
        </button>
      </td>
    </tr>
  );
}
