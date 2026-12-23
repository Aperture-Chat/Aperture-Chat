import { describe, expect, it } from "vitest";
import { computeWorkbook } from "./recalc";
import { followRenamedTables } from "./followTables";
import { blankWorkbook, type SheetTable, type Workbook } from "./sheetModel";
import { insertCols, setCellInput, updateSheet } from "./sheetOps";

const FEES: SheetTable = { id: "t1", name: "Fees", ref: "A1:C3", accent: 1, tone: "medium", banded: true, totals: false, filterButtons: true };

function workbook(): Workbook {
  const book = blankWorkbook();
  const cells = {
    A1: { v: "Hours" }, B1: { v: "Rate" }, C1: { v: "Amount" },
    A2: { v: 2 }, B2: { v: 300 }, C2: { f: "[@Hours]*Fees[@Rate]" },
    A3: { v: 5 }, B3: { v: 200 }, C3: { f: "Fees[@[Hours]]*[@Rate]" },
    E1: { f: "SUM(Fees[Rate])" }, E2: { f: "SUM(Fees[[#Data],[Hours]:[Rate]])" }, E3: { f: 'COUNTA(Fees[[#Headers],[Rate]])&" Rate"' },
  };
  const sheet = { ...book.sheets[0], cells, tables: [FEES], conditional: [{ id: "r1", ref: "E1", type: "formula" as const, formula: "SUM(Fees[Rate])>400", style: { bold: true } }] };
  const other = { ...book.sheets[0], id: "s2", name: "Summary", cells: { A1: { f: "SUM(Fees[Amount])" } } };
  return { ...book, sheets: [sheet, other] };
}

const results = (book: Workbook) => {
  const engine = computeWorkbook(book);
  return [engine.value(book.sheets[0].id, 1, 2), engine.value(book.sheets[0].id, 2, 2), engine.value(book.sheets[0].id, 0, 4), engine.value(book.sheets[0].id, 1, 4), engine.value("s2", 0, 0)];
};
const typed = (before: Workbook, row: number, col: number, text: string) => followRenamedTables(before, setCellInput(before, before.sheets[0].id, row, col, text));
const formula = (book: Workbook, address: string) => book.sheets[0].cells[address].f;

describe("followRenamedTables", () => {
  it("keeps every formula working when a heading is renamed, whatever the new name holds", () => {
    const before = workbook();
    expect(results(before)).toEqual([600, 1000, 500, 507, 1600]);
    for (const name of ["Fee", "Hourly rate", "Rate (USD)", "Rate #2", "Partner's rate", "Rate [net]", "Rate @ 2026", "2026", "rate"]) {
      const after = typed(before, 0, 1, name);
      expect([name, ...results(after)]).toEqual([name, 600, 1000, 500, 507, 1600]);
    }
    expect(results(typed(before, 0, 2, "Total due"))).toEqual(results(before));
  });

  it("changes only the references, not words or other columns", () => {
    const after = typed(workbook(), 0, 1, "Fee");
    expect([formula(after, "C2"), formula(after, "C3"), formula(after, "E1"), formula(after, "E3")]).toEqual(["[@Hours]*Fees[@Fee]", "Fees[@[Hours]]*[@Fee]", "SUM(Fees[Fee])", 'COUNTA(Fees[[#Headers],[Fee]])&" Rate"']);
    expect(after.sheets[0].conditional).toMatchObject([{ formula: "SUM(Fees[Fee])>400" }]);
  });

  it("follows two headings that trade places", () => {
    const before = workbook();
    const id = before.sheets[0].id;
    const after = followRenamedTables(before, setCellInput(setCellInput(before, id, 0, 0, "Rate"), id, 0, 1, "Hours"));
    expect([formula(after, "C2"), formula(after, "E1")]).toEqual(["[@Rate]*Fees[@Hours]", "SUM(Fees[Hours])"]);
    expect(results(after)).toEqual(results(before));
  });

  it("keeps headings apart and never blank, as Excel does", () => {
    const twice = typed(workbook(), 0, 1, "hours");
    expect(twice.sheets[0].cells.B1).toEqual({ v: "hours2" });
    expect(results(twice)).toEqual(results(workbook()));
    const cleared = typed(workbook(), 0, 1, "");
    expect(cleared.sheets[0].cells.B1).toEqual({ v: "Column2" });
    expect(results(cleared)).toEqual(results(workbook()));
    expect(results(typed(cleared, 0, 1, "Fee"))).toEqual(results(workbook()));
  });

  it("tells two tables with the same headings apart, wherever they are", () => {
    const book = blankWorkbook();
    const cells = { B3: { v: "Rate" }, C3: { v: "Double" }, B4: { v: 10 }, C4: { f: "[@Rate]*2" }, E7: { v: "Rate" }, F7: { v: "Double" }, E8: { v: 40 }, F8: { f: "[@Rate]*2" }, H1: { f: "SUM(Fees[Rate])&SUM(Costs[Rate])" } };
    const before = { ...book, sheets: [{ ...book.sheets[0], cells, tables: [{ ...FEES, ref: "B3:C4" }, { ...FEES, id: "t2", name: "Costs", ref: "E7:F8" }] }] };
    const lower = typed(before, 6, 4, "Price");
    expect([formula(lower, "C4"), formula(lower, "F8"), formula(lower, "H1")]).toEqual(["[@Rate]*2", "[@Price]*2", "SUM(Fees[Rate])&SUM(Costs[Price])"]);
    const blank = typed(before, 6, 5, "");
    expect([blank.sheets[0].cells.F7, blank.sheets[0].cells.C3]).toEqual([{ v: "Column2" }, { v: "Double" }]);
  });

  it("follows a table's new name", () => {
    const before = workbook();
    const after = followRenamedTables(before, updateSheet(before, before.sheets[0].id, (sheet) => ({ ...sheet, tables: [{ ...FEES, name: "Billing" }] })));
    expect(results(after)).toEqual(results(before));
    expect(formula(after, "E1")).toBe("SUM(Billing[Rate])");
  });

  it("leaves everything alone when no name changed", () => {
    const before = workbook();
    const value = setCellInput(before, before.sheets[0].id, 1, 1, "350");
    expect(followRenamedTables(before, value)).toBe(value);
    const wider = insertCols(before, before.sheets[0].id, 1);
    expect(followRenamedTables(before, wider)).toBe(wider);
    const gone = updateSheet(before, before.sheets[0].id, (sheet) => ({ ...sheet, tables: [] }));
    expect(followRenamedTables(before, gone)).toBe(gone);
  });
});
