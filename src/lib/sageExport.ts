// ─────────────────────────────────────────────────────────────────────────────
// SAGE-CODED CASHBOOK EXPORT.
//
// Builds a Sage-import-shaped CSV from captured cashbook activity for one Overseership.
// Each exported total is tagged with the Overseership's Sage account code. The four
// congregational categories map 1:1 to the cashbook line sections:
//   Members  -> members' tithing
//   Officers -> officers' tithing
//   Burial   -> burial
//   Expenses -> expenses
// The three Officers' Fund categories (tithing / expenses / supplements) have NO
// transaction source on this branch (a separate workstream) — they are emitted with a
// zero total and flagged, never errored. The three optional (reserved) slots appear only
// when they have BOTH a defined category label AND a code; the reserved slots carry no
// DB category column on this branch, so a caller must supply the label or the slot is
// skipped.
//
// WARNING: the final Sage import LAYOUT is PENDING Finance validation. This module
// produces a reconciled, code-tagged intermediate export; it is NOT the finalised Sage
// import file format.
// ─────────────────────────────────────────────────────────────────────────────

import Papa from "papaparse";
import type { LineSection } from "@/lib/types";
import { createClient } from "@/lib/supabase/client";

/** The 10 Sage account codes stored on public.overseerships (text, leading zeros kept). */
export interface SageCodes {
  members_tithing: string | null;
  officers_tithing: string | null;
  burial: string | null;
  expenses: string | null;
  officers_fund_tithing: string | null;
  officers_fund_expenses: string | null;
  officers_fund_supplements: string | null;
  reserved_1: string | null;
  reserved_2: string | null;
  reserved_3: string | null;
}

/**
 * Optional-slot category labels. The reserved slots have no transaction source and no DB
 * category column on this branch, so a label must be supplied here for the slot to be
 * exported; an absent/blank label means the slot is skipped (even if it has a code).
 */
export interface ReservedCategories {
  reserved_1?: string | null;
  reserved_2?: string | null;
  reserved_3?: string | null;
}

/** A minimal cashbook_line_item projection — only what the export needs. */
export interface SageLineItem {
  section: LineSection;
  amount: number;
}

export interface SageExportInput {
  overseershipName: string;
  codes: SageCodes;
  lineItems: SageLineItem[];
  reservedCategories?: ReservedCategories;
}

export type SageExportFlag = "" | "MISSING_CODE" | "NO_TXN_SOURCE";

export interface SageExportRow {
  overseership: string;
  category: string;
  /** Sage account code as text (leading zeros preserved); "" when no code is set. */
  sage_account: string;
  total: number;
  flag: SageExportFlag;
}

export interface SageExportResult {
  rows: SageExportRow[];
  /** True when the exported congregational totals equal the summed line-item amounts. */
  reconciled: boolean;
  lineItemTotal: number;
  exportedTotal: number;
  /** Category labels that have activity but no required Sage code. */
  missingCodeCategories: string[];
}

interface CongregationalDef {
  key: keyof SageCodes;
  label: string;
  section: LineSection;
}

const CONGREGATIONAL: CongregationalDef[] = [
  { key: "members_tithing", label: "Congregational — Members' Tithing", section: "Members" },
  { key: "officers_tithing", label: "Congregational — Officers' Tithing", section: "Officers" },
  { key: "burial", label: "Congregational — Burial", section: "Burial" },
  { key: "expenses", label: "Congregational — Expenses", section: "Expenses" },
];

const OFFICERS_FUND: { key: keyof SageCodes; label: string }[] = [
  { key: "officers_fund_tithing", label: "Officers' Fund — Tithing" },
  { key: "officers_fund_expenses", label: "Officers' Fund — Expenses" },
  { key: "officers_fund_supplements", label: "Officers' Fund — Supplements" },
];

const RESERVED: { key: keyof SageCodes; slot: keyof ReservedCategories }[] = [
  { key: "reserved_1", slot: "reserved_1" },
  { key: "reserved_2", slot: "reserved_2" },
  { key: "reserved_3", slot: "reserved_3" },
];

function code(value: string | null | undefined): string {
  return value == null ? "" : String(value);
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Build the Sage-coded export from an Overseership's codes and its captured line items.
 * Pure and deterministic — the reconciliation and flagging logic live here so they can be
 * tested without a database.
 */
export function buildSageExport(input: SageExportInput): SageExportResult {
  const { overseershipName, codes, lineItems, reservedCategories } = input;

  // Section totals from the underlying cashbook_line_item amounts.
  const sectionTotals: Record<LineSection, number> = {
    Members: 0,
    Officers: 0,
    Burial: 0,
    Expenses: 0,
  };
  let lineItemTotal = 0;
  for (const li of lineItems) {
    const amount = Number.isFinite(li.amount) ? li.amount : 0;
    if (li.section in sectionTotals) sectionTotals[li.section] += amount;
    lineItemTotal += amount;
  }

  const rows: SageExportRow[] = [];
  const missingCodeCategories: string[] = [];
  let exportedTotal = 0;

  // Four congregational categories — always emitted; flagged when active but un-coded.
  for (const def of CONGREGATIONAL) {
    const total = round2(sectionTotals[def.section]);
    const accountCode = code(codes[def.key]);
    const hasActivity = total !== 0;
    const flag: SageExportFlag = hasActivity && accountCode === "" ? "MISSING_CODE" : "";
    if (flag === "MISSING_CODE") missingCodeCategories.push(def.label);
    rows.push({ overseership: overseershipName, category: def.label, sage_account: accountCode, total, flag });
    exportedTotal += total;
  }

  // Officers' Fund categories — no transaction source on this branch -> zero + flagged.
  for (const def of OFFICERS_FUND) {
    rows.push({
      overseership: overseershipName,
      category: def.label,
      sage_account: code(codes[def.key]),
      total: 0,
      flag: "NO_TXN_SOURCE",
    });
  }

  // Optional (reserved) slots — included only when they have BOTH a category label AND a
  // code; no transaction source on this branch -> zero + flagged.
  for (const def of RESERVED) {
    const label = reservedCategories?.[def.slot];
    const accountCode = code(codes[def.key]);
    const hasCategory = typeof label === "string" && label.trim() !== "";
    if (!hasCategory || accountCode === "") continue;
    rows.push({
      overseership: overseershipName,
      category: (label as string).trim(),
      sage_account: accountCode,
      total: 0,
      flag: "NO_TXN_SOURCE",
    });
  }

  exportedTotal = round2(exportedTotal);
  const reconciled = round2(lineItemTotal) === exportedTotal;

  return { rows, reconciled, lineItemTotal: round2(lineItemTotal), exportedTotal, missingCodeCategories };
}

/** Serialise an export result to CSV. escapeFormulae guards against CSV-injection. */
export function toSageCsv(result: SageExportResult): string {
  return Papa.unparse(
    result.rows.map((r) => ({
      Overseership: r.overseership,
      Category: r.category,
      "Sage Account": r.sage_account,
      Total: r.total.toFixed(2),
      Flag: r.flag,
    })),
    { escapeFormulae: true }
  );
}

/**
 * Fetch the Overseership's Sage codes + captured cashbook activity and build the export.
 * RLS limits the reads to what the signed-in HO may see.
 */
export async function fetchSageExport(
  overseershipLevelId: string,
  overseershipName: string,
  reservedCategories?: ReservedCategories
): Promise<SageExportResult> {
  const supabase = createClient();

  const { data: overData, error: overErr } = await supabase
    .from("overseerships")
    .select(
      "sage_congregational_members_tithing_account, sage_congregational_officers_tithing_account, " +
        "sage_congregational_burial_account, sage_congregational_expenses_account, " +
        "sage_officers_fund_tithing_account, sage_officers_fund_expenses_account, " +
        "sage_officers_fund_supplements_account, " +
        "sage_reserved_account_1, sage_reserved_account_2, sage_reserved_account_3"
    )
    .eq("overseership_level_id", overseershipLevelId)
    .maybeSingle();
  if (overErr) throw new Error(overErr.message);
  const over = (overData as unknown as Record<keyof SageCodes | string, string | null> | null) ?? null;

  const codes: SageCodes = {
    members_tithing: over?.sage_congregational_members_tithing_account ?? null,
    officers_tithing: over?.sage_congregational_officers_tithing_account ?? null,
    burial: over?.sage_congregational_burial_account ?? null,
    expenses: over?.sage_congregational_expenses_account ?? null,
    officers_fund_tithing: over?.sage_officers_fund_tithing_account ?? null,
    officers_fund_expenses: over?.sage_officers_fund_expenses_account ?? null,
    officers_fund_supplements: over?.sage_officers_fund_supplements_account ?? null,
    reserved_1: over?.sage_reserved_account_1 ?? null,
    reserved_2: over?.sage_reserved_account_2 ?? null,
    reserved_3: over?.sage_reserved_account_3 ?? null,
  };

  // Congregations under this Overseership.
  const { data: congs, error: congErr } = await supabase
    .from("congregations")
    .select("id")
    .eq("overseership_id", overseershipLevelId);
  if (congErr) throw new Error(congErr.message);
  const congIds = (congs ?? []).map((c) => c.id as string);

  let lineItems: SageLineItem[] = [];
  if (congIds.length > 0) {
    const { data: periods, error: perErr } = await supabase
      .from("cashbook_period")
      .select("id")
      .in("congregation_id", congIds);
    if (perErr) throw new Error(perErr.message);
    const periodIds = (periods ?? []).map((p) => p.id as string);

    if (periodIds.length > 0) {
      const { data: items, error: itemErr } = await supabase
        .from("cashbook_line_item")
        .select("section, amount")
        .in("period_id", periodIds);
      if (itemErr) throw new Error(itemErr.message);
      lineItems = (items ?? []).map((i) => ({
        section: i.section as LineSection,
        amount: Number(i.amount) || 0,
      }));
    }
  }

  return buildSageExport({ overseershipName, codes, lineItems, reservedCategories });
}
