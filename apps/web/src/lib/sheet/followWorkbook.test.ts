import { describe, expect, it } from "vitest";
import { MAX_SHEET_COLS, MAX_SHEET_ROWS, parseRangeRef } from "./address";
import { followWorkbook } from "./followWorkbook";
import { computeWorkbook } from "./recalc";
import { type Workbook, parseWorkbook } from "./sheetModel";
import { deleteCols, deleteRows, insertCols, insertRows, setCellInput, sortRange } from "./sheetOps";

function clients(): Workbook {
  const parsed = parseWorkbook({
    sheets: [
      { id: "s1", name: "Fees", cells: { A1: { v: "Client" }, B1: { v: "Balance" }, A2: { v: "Dunn" }, B2: { v: 400 }, A3: { v: "Baker" }, B3: { v: 200 }, A4: { v: "Cole" }, B4: { v: 300 } } },
      { id: "s2", name: "Notes", cells: { A1: { v: "x" } } },
    ],
  });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.workbook;
}

const at = (address: string) => { const range = parseRangeRef(address)!; return { row: range.r1, col: range.c1 }; };

describe("followWorkbook", () => {
  const before = clients();

  it("follows a cell when rows or columns above or beside it come and go", () => {
    expect(followWorkbook(before, insertRows(before, "s1", 1, 2)).cell("s1", at("B4"))).toEqual(at("B6"));
    expect(followWorkbook(before, deleteRows(before, "s1", 1)).cell("s1", at("B4"))).toEqual(at("B3"));
    expect(followWorkbook(before, insertCols(before, "s1", 0)).cell("s1", at("B4"))).toEqual(at("C4"));
    expect(followWorkbook(before, deleteCols(before, "s1", 0)).cell("s1", at("B4"))).toEqual(at("A4"));
  });

  it("follows cells past the end of the list too, and leaves other sheets alone", () => {
    const follow = followWorkbook(before, insertRows(before, "s1", 1));
    expect(follow.cell("s1", at("A9"))).toEqual(at("A10"));
    expect(follow.cell("s2", at("A9"))).toEqual(at("A9"));
  });

  it("lands on the row that took a deleted row's place", () => {
    expect(followWorkbook(before, deleteRows(before, "s1", 2)).cell("s1", at("B3"))).toEqual(at("B3"));
  });

  it("follows a client a colleague sorted to another row", () => {
    const engine = computeWorkbook(before);
    const sorted = sortRange(before, "s1", parseRangeRef("A1:B4")!, [{ col: 0, desc: false }], (row, col) => engine.value("s1", row, col), true);
    expect(followWorkbook(before, sorted).cell("s1", at("B2"))).toEqual(at("B4"));
  });

  it("moves a selected block and keeps whole columns whole", () => {
    const follow = followWorkbook(before, insertRows(before, "s1", 0));
    expect(follow.range("s1", parseRangeRef("A2:B4")!)).toEqual(parseRangeRef("A3:B5"));
    expect(follow.range("s1", parseRangeRef("B:B")!)).toEqual({ r1: 0, r2: MAX_SHEET_ROWS - 1, c1: 1, c2: 1 });
    expect(followWorkbook(before, insertCols(before, "s1", 0)).range("s1", parseRangeRef("2:2")!)).toEqual({ r1: 1, r2: 1, c1: 0, c2: MAX_SHEET_COLS - 1 });
  });

  it("keeps a half-written formula pointing at the same cells", () => {
    const follow = followWorkbook(before, insertRows(before, "s1", 1));
    expect(follow.formula("s1", "SUM(B2:$B$4)+Notes!A1")).toBe("SUM(B3:$B$5)+Notes!A1");
    expect(follow.formula("s2", "Fees!B2*2")).toBe("Fees!B3*2");
  });

  it("stays put when a colleague only typed", () => {
    expect(followWorkbook(before, setCellInput(before, "s1", 2, 1, "999")).cell("s1", at("B4"))).toEqual(at("B4"));
  });

  it("clamps shifted cells and non-full ranges within sheet bounds", () => {
    const followRows = followWorkbook(before, insertRows(before, "s1", 0, 2));
    expect(followRows.cell("s1", { row: MAX_SHEET_ROWS - 1, col: 0 })).toEqual({ row: MAX_SHEET_ROWS - 1, col: 0 });
    expect(followRows.range("s1", { r1: MAX_SHEET_ROWS - 2, c1: 0, r2: MAX_SHEET_ROWS - 1, c2: 1 })).toEqual({
      r1: MAX_SHEET_ROWS - 1,
      c1: 0,
      r2: MAX_SHEET_ROWS - 1,
      c2: 1,
    });

    const followCols = followWorkbook(before, insertCols(before, "s1", 0, 2));
    expect(followCols.cell("s1", { row: 0, col: MAX_SHEET_COLS - 1 })).toEqual({ row: 0, col: MAX_SHEET_COLS - 1 });
  });
});
