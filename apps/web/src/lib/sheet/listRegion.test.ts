import { describe, expect, it } from "vitest";
import { formatRangeRef, parseRangeRef } from "./address";
import { workbookOf } from "./formula/functions/testWorkbook";
import { listAround, startsWithHeadings } from "./listRegion";
import { computeWorkbook } from "./recalc";
import type { SheetTable } from "./sheetModel";

const LIST = { A1: "Client", B1: "Fee", C1: "Due", A2: "Cole", B2: 300, C2: "March", A3: "Acme", B3: 100, C3: "January", A4: "Beta", B4: 200, C4: "February", A5: "Total", B5: "=SUM(B2:B4)" };

function around(selection: string, cells: Record<string, string | number> = LIST, tables?: SheetTable[]) {
  const workbook = workbookOf({ Fees: cells });
  const sheet = { ...workbook.sheets[0], ...(tables ? { tables } : {}) };
  const range = parseRangeRef(selection)!;
  const { list, part } = listAround(sheet, computeWorkbook({ ...workbook, sheets: [sheet] }), range, { row: range.r1, col: range.c1 });
  return [formatRangeRef(list), part && formatRangeRef(part)];
}

describe("listAround", () => {
  it("finds the whole list from one cell or one row of it, without its total", () => {
    expect(around("B3")).toEqual(["A1:C4", null]);
    expect(around("A3:B3")).toEqual(["A1:C4", null]);
    expect(around("B3", { ...LIST, B5: 600 })).toEqual(["A1:C5", null]);
  });

  it("knows a row of totals from a row that adds up its own cells", () => {
    expect(around("A2", { A1: "Client", B1: "Hours", C1: "Fee", A2: "Cole", B2: 3, C2: 300, A3: "Total", C3: "=SUM(C2:C2)" })).toEqual(["A1:C2", null]);
    expect(around("A2", { A1: "May", B1: "June", C1: "Both", A2: 1, B2: 2, C2: "=SUM(A2:B2)", A3: 3, B3: 4, C3: "=SUM(A3:B3)" })).toEqual(["A1:C3", null]);
    expect(around("B4", { B4: 5, B5: "=SUM(B4:B4)" })).toEqual(["B4:B5", null]);
  });

  it("tells a selection that leaves columns of the list out", () => {
    expect(around("B2:B4")).toEqual(["A1:C4", "B2:B4"]);
    expect(around("A1:B5")).toEqual(["A1:C4", "A1:B4"]);
    expect(around("B1:B5", { ...LIST, B5: "=B4/2" })).toEqual(["A1:C5", "B1:B5"]);
  });

  it("takes a selection across the list as it is", () => {
    expect(around("A2:C3")).toEqual(["A2:C3", null]);
    expect(around("A1:C5")).toEqual(["A1:C5", null]);
    expect(around("E8:F9")).toEqual(["E8:F9", null]);
    expect(around("A1:A3", { A1: "b", A2: "a", A3: "c" })).toEqual(["A1:A3", null]);
  });

  it("takes the first row for headings only at the top of the list", () => {
    const workbook = workbookOf({ Fees: LIST });
    const headed = (ref: string) => startsWithHeadings(workbook.sheets[0], computeWorkbook(workbook), parseRangeRef(ref)!);
    expect([headed("A1:C4"), headed("A2:C4"), headed("A2:A4"), headed("A1:A4"), headed("B2:B4")]).toEqual([true, false, false, true, false]);
  });

  it("goes by the table, not by what touches it", () => {
    const table: SheetTable = { id: "t", name: "T", ref: "A1:B5", accent: 1, tone: "medium", banded: true, totals: true, filterButtons: true };
    expect(around("B3", LIST, [table])).toEqual(["A1:B4", null]);
    expect(around("B2:B5", LIST, [table])).toEqual(["A1:B4", "B2:B4"]);
  });
});
