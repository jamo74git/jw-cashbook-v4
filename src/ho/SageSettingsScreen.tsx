// HO Sage Settings (/ho/sage) — edit the 10 Sage account codes per Overseership and
// download a Sage-coded cashbook export. Writes route through the HO-gated admin-write
// Edge Function (set_overseership_sage RPC); reads are direct RLS-gated client queries.
// Gate: admin.sage_settings ("M" for HO only) via the permission matrix — no role strings.
import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { adminApi } from "@/ho/adminApi";
import { getHODistrictIds, getUserAccess, hasPermission } from "@/lib/permissions";
import { fetchSageExport, toSageCsv, type ReservedCategories } from "@/lib/sageExport";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Role, UserHierarchyAccess } from "@/lib/types";

interface OverseershipRow {
  overseership_level_id: string;
  name: string;
  sage_congregational_members_tithing_account: string | null;
  sage_congregational_officers_tithing_account: string | null;
  sage_congregational_burial_account: string | null;
  sage_congregational_expenses_account: string | null;
  sage_officers_fund_tithing_account: string | null;
  sage_officers_fund_expenses_account: string | null;
  sage_officers_fund_supplements_account: string | null;
  sage_reserved_account_1: string | null;
  sage_reserved_account_2: string | null;
  sage_reserved_account_3: string | null;
}

interface SageForm {
  members_tithing: string;
  officers_tithing: string;
  burial: string;
  expenses: string;
  officers_fund_tithing: string;
  officers_fund_expenses: string;
  officers_fund_supplements: string;
  reserved_1: string;
  reserved_2: string;
  reserved_3: string;
  reserved_1_label: string;
  reserved_2_label: string;
  reserved_3_label: string;
}

const EMPTY_FORM: SageForm = {
  members_tithing: "", officers_tithing: "", burial: "", expenses: "",
  officers_fund_tithing: "", officers_fund_expenses: "", officers_fund_supplements: "",
  reserved_1: "", reserved_2: "", reserved_3: "",
  reserved_1_label: "", reserved_2_label: "", reserved_3_label: "",
};

function formFor(o: OverseershipRow): SageForm {
  return {
    ...EMPTY_FORM,
    members_tithing: o.sage_congregational_members_tithing_account ?? "",
    officers_tithing: o.sage_congregational_officers_tithing_account ?? "",
    burial: o.sage_congregational_burial_account ?? "",
    expenses: o.sage_congregational_expenses_account ?? "",
    officers_fund_tithing: o.sage_officers_fund_tithing_account ?? "",
    officers_fund_expenses: o.sage_officers_fund_expenses_account ?? "",
    officers_fund_supplements: o.sage_officers_fund_supplements_account ?? "",
    reserved_1: o.sage_reserved_account_1 ?? "",
    reserved_2: o.sage_reserved_account_2 ?? "",
    reserved_3: o.sage_reserved_account_3 ?? "",
  };
}

export function SageSettingsScreen() {
  const supabase = createClient();
  const [access, setAccess] = useState<UserHierarchyAccess | null>(null);
  const [overseerships, setOverseerships] = useState<OverseershipRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string>("");
  const [form, setForm] = useState<SageForm>(EMPTY_FORM);

  const role = access?.role as Role | undefined;

  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(null), 4000); return () => clearTimeout(t); } }, [toast]);

  async function loadData() {
    setLoading(true);
    setError(null);
    const ua = await getUserAccess();
    setAccess(ua);
    if (!ua) { setLoading(false); return; }

    // Scope to the HO's districts: districts -> their congregations -> distinct overseerships.
    const districts = await getHODistrictIds(ua.user_id);
    if (districts.length === 0) { setOverseerships([]); setLoading(false); return; }

    const { data: congs } = await supabase
      .from("congregations")
      .select("overseership_id, district_id")
      .in("district_id", districts);
    const overseershipIds = Array.from(
      new Set((congs ?? []).map((c) => c.overseership_id).filter((x): x is string => !!x))
    );
    if (overseershipIds.length === 0) { setOverseerships([]); setLoading(false); return; }

    const [{ data: overs }, { data: nodes }] = await Promise.all([
      supabase
        .from("overseerships")
        .select(
          "overseership_level_id, sage_congregational_members_tithing_account, " +
            "sage_congregational_officers_tithing_account, sage_congregational_burial_account, " +
            "sage_congregational_expenses_account, sage_officers_fund_tithing_account, " +
            "sage_officers_fund_expenses_account, sage_officers_fund_supplements_account, " +
            "sage_reserved_account_1, sage_reserved_account_2, sage_reserved_account_3"
        )
        .in("overseership_level_id", overseershipIds),
      supabase.from("hierarchy_levels").select("id, name").in("id", overseershipIds),
    ]);
    const nameOf = new Map((nodes ?? []).map((n) => [n.id as string, n.name as string]));
    const overRows = (overs ?? []) as unknown as Omit<OverseershipRow, "name">[];
    const rows: OverseershipRow[] = overRows.map((o) => ({
      ...o,
      name: nameOf.get(o.overseership_level_id) ?? "Unknown",
    }));
    rows.sort((a, b) => a.name.localeCompare(b.name));
    setOverseerships(rows);
    setLoading(false);
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void loadData(); }, []);

  const selected = useMemo(
    () => overseerships.find((o) => o.overseership_level_id === selectedId) ?? null,
    [overseerships, selectedId]
  );

  function select(id: string) {
    setSelectedId(id);
    setError(null);
    const o = overseerships.find((x) => x.overseership_level_id === id);
    setForm(o ? formFor(o) : EMPTY_FORM);
  }

  async function handleSave() {
    if (!selected) return;
    setError(null);
    setSaving(true);
    const res = await adminApi.updateOverseershipSage({
      overseership_level_id: selected.overseership_level_id,
      members_tithing: form.members_tithing || null,
      officers_tithing: form.officers_tithing || null,
      burial: form.burial || null,
      expenses: form.expenses || null,
      officers_fund_tithing: form.officers_fund_tithing || null,
      officers_fund_expenses: form.officers_fund_expenses || null,
      officers_fund_supplements: form.officers_fund_supplements || null,
      reserved_1: form.reserved_1 || null,
      reserved_2: form.reserved_2 || null,
      reserved_3: form.reserved_3 || null,
    });
    setSaving(false);
    if (!res.ok) { setError(res.error ?? "Failed to save Sage settings"); return; }
    setToast(`${selected.name} Sage settings saved`);
    await loadData();
    setSelectedId(selected.overseership_level_id);
  }

  async function handleExport() {
    if (!selected) return;
    setError(null);
    setExporting(true);
    try {
      const reservedCategories: ReservedCategories = {
        reserved_1: form.reserved_1_label || null,
        reserved_2: form.reserved_2_label || null,
        reserved_3: form.reserved_3_label || null,
      };
      const result = await fetchSageExport(selected.overseership_level_id, selected.name, reservedCategories);
      const csv = toSageCsv(result);
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sage-export-${selected.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      const notes: string[] = [];
      if (!result.reconciled) notes.push(`reconciliation mismatch (exported ${result.exportedTotal} vs line items ${result.lineItemTotal})`);
      if (result.missingCodeCategories.length) notes.push(`missing codes: ${result.missingCodeCategories.join(", ")}`);
      setToast(notes.length ? `Export downloaded — ${notes.join("; ")}` : "Sage export downloaded");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Export failed");
    } finally {
      setExporting(false);
    }
  }

  if (loading) return <div className="p-6 text-sm text-muted-foreground">Loading…</div>;
  if (!role || !hasPermission(role, "admin.sage_settings")) {
    return <div className="p-6 text-sm text-destructive">Access denied. HO only.</div>;
  }

  const field = (label: string, key: keyof SageForm, placeholder = "e.g. 001000") => (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <Input
        className="h-8 text-xs font-mono"
        placeholder={placeholder}
        value={form[key]}
        onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
      />
    </div>
  );

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 space-y-4">
      <div>
        <h1 className="text-lg font-bold">Sage Settings</h1>
        <p className="text-xs text-muted-foreground">
          Assign Sage account codes per Overseership and download a Sage-coded cashbook export.
          Codes are stored verbatim as text (leading zeros preserved).
        </p>
      </div>

      {toast && <div className="rounded border border-green-300 bg-green-50 p-2 text-xs text-green-800">{toast}</div>}
      {error && <div role="alert" className="rounded border border-destructive/50 bg-destructive/10 p-2 text-xs text-destructive">{error}</div>}

      <Card>
        <CardContent className="py-3">
          <div className="space-y-1 max-w-sm">
            <Label className="text-xs">Overseership</Label>
            <select
              className="h-8 w-full rounded border border-input bg-background px-2 text-xs"
              value={selectedId}
              onChange={(e) => select(e.target.value)}
            >
              <option value="">Select an overseership…</option>
              {overseerships.map((o) => (
                <option key={o.overseership_level_id} value={o.overseership_level_id}>{o.name}</option>
              ))}
            </select>
            {overseerships.length === 0 && (
              <p className="text-[10px] text-muted-foreground">No overseerships in your assigned districts.</p>
            )}
          </div>
        </CardContent>
      </Card>

      {selected && (
        <Card className="border-primary/50">
          <CardHeader className="pb-2"><CardTitle className="text-sm">Sage accounts — {selected.name}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-2">Congregational</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {field("Members' Tithing", "members_tithing")}
                {field("Officers' Tithing", "officers_tithing")}
                {field("Burial", "burial")}
                {field("Expenses", "expenses")}
              </div>
            </div>

            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-2">Officers' Fund</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {field("Tithing", "officers_fund_tithing")}
                {field("Expenses", "officers_fund_expenses")}
                {field("Supplements", "officers_fund_supplements")}
              </div>
            </div>

            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-2">
                Optional slots <span className="font-normal normal-case">(a slot exports only when it has both a label and a code)</span>
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {field("Slot 1 — Label", "reserved_1_label", "Category name")}
                {field("Slot 1 — Code", "reserved_1")}
                {field("Slot 2 — Label", "reserved_2_label", "Category name")}
                {field("Slot 2 — Code", "reserved_2")}
                {field("Slot 3 — Label", "reserved_3_label", "Category name")}
                {field("Slot 3 — Code", "reserved_3")}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void handleSave()} disabled={saving}>{saving ? "Saving…" : "Save Sage Settings"}</Button>
              <Button size="sm" variant="outline" onClick={() => void handleExport()} disabled={exporting}>{exporting ? "Preparing…" : "Download Sage Export"}</Button>
            </div>
            <p className="text-[10px] text-muted-foreground">
              Note: the final Sage import layout is pending Finance validation. This export is a reconciled, code-tagged intermediate file.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
