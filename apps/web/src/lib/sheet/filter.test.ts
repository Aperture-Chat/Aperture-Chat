import { describe, expect, it } from "vitest";
import { computeFilter } from "./decorations";
import { type Scalar, isError } from "./formula/values";
import { computeWorkbook } from "./recalc";
import { parseWorkbook, type Workbook } from "./sheetModel";
import { buildXlsxWorkbook } from "./xlsxExport";
import { importXlsxWorkbook } from "./xlsxImport";

/** Fees by client; the filter shows Abbott only, so rows 3 and 5 (Baker) are hidden. */
function fees(extra: Record<string, unknown> = {}, sheet: Record<string, unknown> = {}): Workbook {
  const parsed = parseWorkbook({
    sheets: [{
      id: "s",
      name: "Fees",
      cells: { A1: { v: "Client" }, B1: { v: "Fee" }, A2: { v: "Abbott" }, B2: { v: 100 }, A3: { v: "Baker" }, B3: { v: 250 }, A4: { v: "Abbott" }, B4: { v: 40 }, A5: { v: "Baker" }, B5: { v: 7 }, ...extra },
      filter: { ref: "A1:B5", criteria: { A: { values: ["Abbott"] } } },
      ...sheet,
    }],
  });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.workbook;
}

function valueOf(workbook: Workbook, row: number, col: number): Scalar {
  const value = computeWorkbook(workbook).value("s", row, col);
  return isError(value) ? value.code : value;
}

const inD1 = (formula: string, sheet: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => valueOf(fees({ D1: { f: formula }, ...extra }, sheet), 0, 3);

describe("SUBTOTAL and filtered rows", () => {
  it("leaves out the rows a filter hides, with either set of function numbers", () => {
    expect(inD1("SUBTOTAL(9,B2:B5)")).toBe(140);
    expect(inD1("SUBTOTAL(109,B2:B5)")).toBe(140);
    expect(inD1("SUBTOTAL(103,A2:A5)")).toBe(2);
    expect(inD1("SUBTOTAL(4,B:B)")).toBe(100);
    expect(inD1("SUM(B2:B5)")).toBe(397);
  });

  it("leaves out rows hidden by hand only with 101 to 111", () => {
    const byHand = { filter: undefined, rows: { 3: { hidden: true } } };
    expect(inD1("SUBTOTAL(9,B2:B5)", byHand)).toBe(397);
    expect(inD1("SUBTOTAL(109,B2:B5)", byHand)).toBe(147);
  });

  it("does not add up other subtotals inside the range", () => {
    const grouped = { B6: { f: "SUBTOTAL(9,B2:B5)" } };
    expect(inD1("SUBTOTAL(9,B2:B6)", { filter: undefined }, grouped)).toBe(397);
    expect(inD1("SUM(B2:B6)", { filter: undefined }, grouped)).toBe(794);
  });

  it("ignores an error in a hidden row", () => {
    expect(inD1("SUBTOTAL(9,B2:B5)", {}, { B3: { f: "1/0" } })).toBe(140);
    expect(inD1("SUBTOTAL(9,B2:B5)", {}, { B2: { f: "1/0" } })).toBe("#DIV/0!");
  });

  it("reads the filter of the sheet the range is on", () => {
    const parsed = parseWorkbook({ sheets: [{ id: "x", name: "Summary", cells: { A1: { f: "SUBTOTAL(9,Fees!B2:B5)" } } }, fees().sheets[0]] });
    if (!parsed.ok) throw new Error(parsed.error);
    expect(computeWorkbook(parsed.workbook).value("x", 0, 0)).toBe(140);
  });

  it("settles when the filtered column itself depends on a subtotal", () => {
    // C is each fee's share of the subtotal above; the filter keeps shares above 20%.
    const shares = { D1: { f: "SUBTOTAL(9,B2:B5)" }, C1: { v: "Share" }, C2: { f: "B2/$D$1" }, C3: { f: "B3/$D$1" }, C4: { f: "B4/$D$1" }, C5: { f: "B5/$D$1" } };
    const workbook = fees(shares, { filter: { ref: "A1:C5", criteria: { C: { condition: { op: "gt", value: "0.2" } } } } });
    const engine = computeWorkbook(workbook);
    expect(engine.value("s", 0, 3)).toBe(350);
    expect(engine.formulaProblems()).toEqual([]);
    expect([...computeFilter(workbook.sheets[0].filter, "s", engine)!.hiddenRows]).toEqual([3, 4]);
  });
});

describe("filter values", () => {
  const hidden = (workbook: Workbook) => [...computeFilter(workbook.sheets[0].filter, "s", computeWorkbook(workbook))!.hiddenRows];

  it("match the text a cell shows as well as its plain value, as an imported Excel filter lists them", () => {
    const money = { B2: { v: 1234.5, s: { format: "$#,##0.00" } }, B3: { v: 9, s: { format: "$#,##0.00" } } };
    expect(hidden(fees(money, { filter: { ref: "A1:B3", criteria: { B: { values: ["$1,234.50"] } } } }))).toEqual([2]);
    expect(hidden(fees(money, { filter: { ref: "A1:B3", criteria: { B: { values: ["1234.5"] } } } }))).toEqual([2]);
  });

  it("compare with a number as Excel's filter does: text never passes, except for not equal", () => {
    const mixed = { B3: { v: "n/a" } };
    const by = (op: string) => hidden(fees(mixed, { filter: { ref: "A1:B5", criteria: { B: { condition: { op, value: "50" } } } } }));
    expect([by("gt"), by("lt"), by("neq")]).toEqual([[2, 3, 4], [1, 2], []]);
  });

  it("read an empty value as blanks", () => {
    expect(hidden(fees({ A4: { s: { bold: true } } }, { filter: { ref: "A1:B5", criteria: { A: { values: [""] } } } }))).toEqual([1, 2, 4]);
  });
});

describe("a filtered list in an Excel file", () => {
  const roundTrip = async (workbook: Workbook) => {
    const { bytes, warnings } = buildXlsxWorkbook(workbook, { title: "Fees" });
    return { ...(await importXlsxWorkbook(bytes)), warnings };
  };

  it("comes back with the same filter, and its rows are hidden by the filter alone", async () => {
    const money = { B2: { v: 1234.5, s: { format: "$#,##0.00" } }, A4: { s: { bold: true } } };
    const criteria = { A: { values: ["Abbott", "(Blanks)"] }, B: { values: ["1234.5", "40"] } };
    const { workbook } = await roundTrip(fees(money, { filter: { ref: "A1:B5", criteria } }));
    const sheet = workbook.sheets[0];
    expect(sheet.filter?.criteria).toEqual({ A: { values: ["Abbott", ""] }, B: { values: ["$1,234.50", "40"] } });
    expect([...computeWorkbook(workbook).filteredRows(sheet.id)]).toEqual([2, 4]);
    expect(sheet.rows).toBeUndefined();
  });

  it("keeps the filter of a table, which Excel stores with the table", async () => {
    const table = { id: "t", name: "FeeTable", ref: "A1:B6", totals: true, filterButtons: true };
    const { workbook, warnings } = await roundTrip(fees({ A6: { v: "Total" }, B6: { f: "SUBTOTAL(109,B2:B5)" } }, { tables: [table], filter: { ref: "A1:B5", criteria: { A: { values: ["Abbott"] } } } }));
    expect(warnings).toEqual([]);
    const sheet = workbook.sheets[0];
    expect(sheet.filter).toEqual({ ref: "A1:B5", criteria: { A: { values: ["Abbott"] } } });
    expect(sheet.tables).toMatchObject([{ ref: "A1:B6", totals: true, filterButtons: true }]);
    expect(computeWorkbook(workbook).value(sheet.id, 5, 1)).toBe(140);
  });
});
