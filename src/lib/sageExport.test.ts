import { describe, it, expect } from "vitest";
import { buildSageExport, toSageCsv, type SageCodes } from "@/lib/sageExport";

function codes(partial: Partial<SageCodes> = {}): SageCodes {
  return {
    members_tithing: null,
    officers_tithing: null,
    burial: null,
    expenses: null,
    officers_fund_tithing: null,
    officers_fund_expenses: null,
    officers_fund_supplements: null,
    reserved_1: null,
    reserved_2: null,
    reserved_3: null,
    ...partial,
  };
}

describe("buildSageExport", () => {
  it("maps each line section to its account and reconciles to the summed amounts", () => {
    const result = buildSageExport({
      overseershipName: "Westrand",
      codes: codes({
        members_tithing: "1000",
        officers_tithing: "1100",
        burial: "1200",
        expenses: "2000",
      }),
      lineItems: [
        { section: "Members", amount: 100 },
        { section: "Members", amount: 50.5 },
        { section: "Officers", amount: 40 },
        { section: "Burial", amount: 25 },
        { section: "Expenses", amount: 10.25 },
      ],
    });

    const byCat = Object.fromEntries(result.rows.map((r) => [r.category, r]));
    expect(byCat["Congregational — Members' Tithing"]).toMatchObject({ sage_account: "1000", total: 150.5, flag: "" });
    expect(byCat["Congregational — Officers' Tithing"]).toMatchObject({ sage_account: "1100", total: 40, flag: "" });
    expect(byCat["Congregational — Burial"]).toMatchObject({ sage_account: "1200", total: 25, flag: "" });
    expect(byCat["Congregational — Expenses"]).toMatchObject({ sage_account: "2000", total: 10.25, flag: "" });

    expect(result.exportedTotal).toBe(225.75);
    expect(result.lineItemTotal).toBe(225.75);
    expect(result.reconciled).toBe(true);
  });

  it("preserves leading-zero codes as text", () => {
    const result = buildSageExport({
      overseershipName: "Westrand",
      codes: codes({ members_tithing: "000123" }),
      lineItems: [{ section: "Members", amount: 10 }],
    });
    const row = result.rows.find((r) => r.category === "Congregational — Members' Tithing");
    expect(row?.sage_account).toBe("000123");

    const csv = toSageCsv(result);
    expect(csv).toContain("000123");
  });

  it("skips an optional slot that has a code but no category", () => {
    const result = buildSageExport({
      overseershipName: "Westrand",
      codes: codes({ reserved_1: "9000", reserved_2: "9001" }),
      lineItems: [],
      reservedCategories: { reserved_2: "Special Project" }, // only slot 2 has a label
    });
    const reservedRows = result.rows.filter((r) => r.sage_account === "9000" || r.sage_account === "9001");
    // reserved_1 (code 9000, no label) skipped; reserved_2 (code 9001 + label) included.
    expect(reservedRows).toHaveLength(1);
    expect(reservedRows[0]).toMatchObject({ category: "Special Project", sage_account: "9001", flag: "NO_TXN_SOURCE" });
  });

  it("flags a category with activity but no code", () => {
    const result = buildSageExport({
      overseershipName: "Westrand",
      codes: codes(), // no members_tithing code
      lineItems: [{ section: "Members", amount: 75 }],
    });
    const row = result.rows.find((r) => r.category === "Congregational — Members' Tithing");
    expect(row).toMatchObject({ sage_account: "", total: 75, flag: "MISSING_CODE" });
    expect(result.missingCodeCategories).toContain("Congregational — Members' Tithing");
    // Activity is still counted toward reconciliation even though the code is missing.
    expect(result.reconciled).toBe(true);
  });

  it("emits Officers' Fund categories as zero + flagged (no transaction source)", () => {
    const result = buildSageExport({
      overseershipName: "Westrand",
      codes: codes({ officers_fund_tithing: "3000" }),
      lineItems: [{ section: "Members", amount: 10 }],
      // members_tithing is uncoded, but Members has activity -> that is the only MISSING_CODE
    });
    const of = result.rows.find((r) => r.category === "Officers' Fund — Tithing");
    expect(of).toMatchObject({ sage_account: "3000", total: 0, flag: "NO_TXN_SOURCE" });
  });
});
