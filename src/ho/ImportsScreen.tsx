import { useEffect, useState } from "react";
import Papa from "papaparse";
import { createClient } from "@/lib/supabase/client";

type Kind = keyof typeof templates;
type Row = Record<string, string | number>;
type Result = { can_commit: boolean; preview_hash: string; rows: { row_number: number; status: string }[] };
const templates = {
  congregations: {
    required: ["overseership_code", "congregation_code", "congregation_name"], optional: [],
    example: ["TEST-OV-01", "000101", "Example Congregation"], limit: 100,
  },
  officers: {
    required: ["overseership_code", "congregation_code", "officer_code", "first_name", "rank"],
    optional: ["last_name", "service_status", "start_date", "end_date"],
    example: ["TEST-OV-01", "000101", "0007", "Sample", "Priest", "Officer", "serving", "2026-01-01", ""],
    limit: 100,
  },
  users: {
    required: ["email", "role", "scope_level", "scope_code", "approval_reference"], optional: [],
    example: ["treasurer@example.invalid", "Treasurer", "Congregation", "000101", "TEST-APPROVAL-01"],
    limit: 20,
  },
};
const labels: Record<string, string> = {
  ready: "Ready", created: "Created", already_present: "Already present",
  invalid_fields: "Check missing fields, types, or values", invalid_hierarchy: "Hierarchy not found in selected Apostleship",
  existing_record_conflict: "Code conflicts with an existing record", existing_account_review: "Account needs separate review",
  duplicate_in_file: "Duplicate in file", duplicate_row_number: "Duplicate row number",
  reserved: "Waiting to send", complete: "Invitation sent and access configured",
  needs_review: "Check invitation before retrying", check_or_resume: "Check or resume this import",
  scope_changed: "Authorised scope changed", invited: "Invitation sent; access pending",
};
function download(name: string, value: string) {
  const url = URL.createObjectURL(new Blob([value], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ImportsScreen() {
  const [kind, setKind] = useState<Kind>("congregations");
  const [scope, setScope] = useState("");
  const [options, setOptions] = useState<{ code: string; name: string }[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [scopeError, setScopeError] = useState("");
  const [checking, setChecking] = useState(true);
  const [operation, setOperation] = useState("");
  const [previewHash, setPreviewHash] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data, error } = await createClient().rpc("dho_import_apostleships");
        if (error) throw error;
        if (active) setOptions(data ?? []);
      } catch { if (active) setScopeError("Could not load authorised Apostleships. Check your connection and access."); }
      finally { if (active) setChecking(false); }
    })();
    return () => { active = false; };
  }, []);

  function reset() {
    setRows([]); setResult(null); setError(""); setOperation(""); setPreviewHash(""); setAttempted(false); setRestored(false);
  }

  async function load(file?: File) {
    reset();
    if (!file) return;
    const template = templates[kind];
    if (file.size > 128 * 1024) { setError("The CSV must be 128 KiB or less."); return; }
    setBusy(true);
    try {
      const parsed = Papa.parse<string[]>((await file.text()).replace(/^\uFEFF/, ""), {
        skipEmptyLines: "greedy", delimiter: ",", dynamicTyping: false,
      });
      const [headers, ...data] = parsed.data;
      const allowed = [...template.required, ...template.optional];
      if (parsed.errors.length || !headers || new Set(headers).size !== headers.length ||
        template.required.some((h) => !headers.includes(h)) ||
        headers.some((h) => !allowed.includes(h)) ||
        !data.length || data.length > template.limit || data.some((row) => row.length !== headers.length)) {
        setError(`Use the downloaded CSV columns and between 1 and ${template.limit} rows.`);
        return;
      }
      setRows(data.map((row, i) => ({
        ...Object.fromEntries(headers.map((h, j) => [h, row[j]])),
        row_number: i + 2,
      })));
    } catch { setError("Unable to read that CSV."); }
    finally { setBusy(false); }
  }

  async function run(mode: "validate" | "commit") {
    setBusy(true); setError("");
    try {
      const id = operation || crypto.randomUUID();
      if (mode === "commit") {
        setOperation(id);
        setAttempted(true);
        setRestored(false);
        // Save only a payload fingerprint and operation ID in this browser tab. If
        // a refresh occurs, upload and validate the same file again to resume it.
        sessionStorage.setItem(`cashbook-import:${kind}:${scope}:${previewHash}`, id);
      }
      const { data, error } = await createClient().functions.invoke(`import-${kind}`, {
        body: { mode, apostleship_code: scope, rows,
          ...(mode === "commit" ? { operation_id: id, preview_hash: previewHash } : {}) },
      });
      if (error) {
        const response = (error as { context?: Response }).context;
        const payload = await response?.json().catch(() => null) as { error?: { code?: string } } | null;
        const code = payload?.error?.code;
        if (code === "IMPORT_CONFLICT_REVALIDATE") {
          sessionStorage.removeItem(`cashbook-import:${kind}:${scope}:${previewHash}`);
          setRestored(false);
          setResult(null); setPreviewHash(""); setOperation(""); setAttempted(false);
          setError("The data changed during the import. Validate the file again before continuing.");
          return;
        }
        throw new Error(code === "IMPORT_SCOPE_FORBIDDEN" ? "You are not authorised for this Apostleship." :
          mode === "commit" ? "The result could not be confirmed. Retry this same import before starting another." :
          "Validation failed. Check your connection and try again.");
      }
      const received = data as Result;
      setResult(received);
      if (mode === "validate") {
        setPreviewHash(received.preview_hash);
        const previous = sessionStorage.getItem(`cashbook-import:${kind}:${scope}:${received.preview_hash}`);
        setOperation(previous ?? "");
        setAttempted(Boolean(previous));
        setRestored(Boolean(previous));
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Import unavailable."); }
    finally { setBusy(false); }
  }

  const mayResume = attempted && (restored || !result || result.rows.some((row) =>
    ["reserved", "ready", "check_or_resume", "scope_changed", "invited"].includes(row.status)));
  if (checking) return <p className="p-6">Checking import access…</p>;
  if (scopeError || !options.length) return <p className="p-6" role="status">{scopeError || "No Apostleship is assigned for DHO imports."}</p>;
  return <main className="max-w-4xl mx-auto space-y-4 p-6">
    <h1 className="text-xl font-bold">DHO imports</h1>
    <p>Validate the file, review its rows, then confirm. New congregations do not require an Eldership code.</p>
    <div className="flex flex-wrap gap-4">
      <label>Import type <select disabled={busy} value={kind} onChange={(e) => {
        setKind(e.target.value as Kind); reset();
      }}>
        <option value="congregations">Congregations</option><option value="officers">Officers</option><option value="users">Approved user roster</option>
      </select></label>
      <label>Apostleship <select disabled={busy} value={scope} onChange={(e) => { setScope(e.target.value); reset(); }}>
        <option value="">Select…</option>
        {options.map((item) => <option key={item.code} value={item.code}>{item.name} ({item.code})</option>)}
      </select></label>
    </div>
    <button className="underline" type="button" onClick={() => {
      const t = templates[kind];
      download(`cashbook-${kind}-template.csv`, Papa.unparse([[...t.required, ...t.optional], t.example]));
    }}>Download CSV template</button>
    <p className="text-sm">Replace the example row. In Excel, keep code columns formatted as text so leading zeros are preserved.</p>
    {kind === "users" && <p className="text-sm">Use one approved assignment per email. Confirming sends invitations to new users.</p>}
    <label className="block">CSV file <input key={`${kind}:${scope}`} type="file" accept=".csv,text/csv"
      disabled={busy || !scope} onChange={(e) => { void load(e.target.files?.[0]); }} /></label>
    {error && <p role="alert">{error}</p>}
    <p role="status">{busy ? "Working…" : `${rows.length} row(s) loaded`}</p>
    <div className="flex flex-wrap gap-3">
      <button type="button" className="rounded border px-3 py-2" disabled={busy || !scope || !rows.length}
        onClick={() => { void run("validate"); }}>Validate</button>
      <button type="button" className="rounded border px-3 py-2"
        disabled={busy || !previewHash || (!mayResume && (!result?.can_commit || attempted))}
        onClick={() => { void run("commit"); }}>{mayResume ? "Resume same import" : "Confirm import"}</button>
    </div>
    {restored && <p role="status">An earlier attempt used this file. Resume it to check the outcome.</p>}
    {result && <section aria-label="Import results">
      <table className="w-full text-left">
        <thead><tr><th>File row</th><th>Result</th></tr></thead>
        <tbody>{result.rows.map((r, i) => <tr key={i}><td>{r.row_number}</td><td>{labels[r.status] ?? r.status}</td></tr>)}</tbody>
      </table>
      <button className="underline" type="button" onClick={() => download(`cashbook-${kind}-results.csv`,
        Papa.unparse(result.rows.map((r) => ({ row: r.row_number, result: labels[r.status] ?? r.status })), { escapeFormulae: true }))}>Download results</button>
    </section>}
  </main>;
}
