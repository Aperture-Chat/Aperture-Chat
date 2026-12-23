import { describe, expect, it } from "vitest";
import { parseRangeRef } from "./address";
import { copyBlock, pasteBlock } from "./clipboard";
import { fillFromEdge, fillRange } from "./fillSeries";
import { computeWorkbook } from "./recalc";
import { selectionStats } from "./selectionStats";
import { parseWorkbook, type Workbook } from "./sheetModel";
import { applyBorders, applyStyle, clearRange, deleteVisibleRows, setRangeInput } from "./sheetOps";
import { hidesRows, visibleBands, visibleRows } from "./visibleRows";

const range = (ref: string) => parseRangeRef(ref)!;
/** Rows 3 and 5 are hidden by a filter. */
const HIDDEN = new Set([2, 4]);

function sheetOf(cells: Record<string, unknown>): Workbook {
  const parsed = parseWorkbook({ sheets: [{ id: "s", name: "Fees", cells }] });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.workbook;
}

const COLUMN = { A1: { v: "Fee" }, A2: { v: 10 }, A3: { v: 20 }, A4: { v: 30 }, A5: { v: 40 }, A6: { v: 50 } };
const cellsOf = (workbook: Workbook) => workbook.sheets[0].cells;
const columnA = (workbook: Workbook) => [1, 2, 3, 4, 5, 6].map((row) => cellsOf(workbook)[`A${row}`]?.v ?? null);

describe("visible rows", () => {
  it("lists them, and groups them into unbroken stretches", () => {
    expect(visibleRows(range("A2:B6"), HIDDEN)).toEqual([1, 3, 5]);
    expect(visibleBands(range("A2:B7"), HIDDEN)).toEqual([range("A2:B2"), range("A4:B4"), range("A6:B7")]);
    expect(visibleBands(range("A3"), HIDDEN)).toEqual([]);
  });
});

describe("commands on a filtered list leave hidden rows alone", () => {
  it("clears only visible cells", () => {
    expect(columnA(clearRange(sheetOf(COLUMN), "s", range("A2:A6"), "contents", HIDDEN))).toEqual(["Fee", null, 20, null, 40, null]);
  });

  it("formats, draws borders, and types only into visible cells", () => {
    const styled = cellsOf(applyStyle(sheetOf(COLUMN), "s", range("A2:A4"), { bold: true }, HIDDEN));
    expect([styled.A2.s, styled.A3.s, styled.A4.s]).toEqual([{ bold: true }, undefined, { bold: true }]);
    const boxed = cellsOf(applyBorders(sheetOf(COLUMN), "s", range("A2:A5"), "outer", undefined, HIDDEN));
    // The box closes around what is on screen: row 4 is the last visible row.
    expect(Object.keys(boxed.A2.s!.border!).sort()).toEqual(["left", "right", "top"]);
    expect(boxed.A3.s).toBeUndefined();
    expect(Object.keys(boxed.A4.s!.border!).sort()).toEqual(["bottom", "left", "right"]);
    expect(columnA(setRangeInput(sheetOf(COLUMN), "s", range("A2:A6"), "7", HIDDEN))).toEqual(["Fee", 7, 20, 7, 40, 7]);
  });

  it("deletes only visible rows", () => {
    const left = deleteVisibleRows(sheetOf({ ...COLUMN, C7: { f: "SUM(A2:A6)" } }), "s", range("A2:A6"), HIDDEN);
    expect(columnA(left)).toEqual(["Fee", 20, 40, null, null, null]);
    expect(cellsOf(left).C4).toEqual({ f: "SUM(A2:A3)" });
  });

  it("copies visible rows only, and pastes them together with formulas pointing at their own row", () => {
    const workbook = sheetOf({ ...COLUMN, B2: { f: "A2*2" }, B3: { f: "A3*2" }, B4: { f: "A4*2" } });
    const block = copyBlock(workbook.sheets[0], range("A2:B4"), false, undefined, HIDDEN);
    expect(block.cells.map((line) => line[0]?.v)).toEqual([10, 30]);
    const pasted = pasteBlock(workbook, "s", range("D10"), block);
    expect(pasted.range).toEqual(range("D10:E11"));
    expect(cellsOf(pasted.workbook)).toMatchObject({ D10: { v: 10 }, E10: { f: "D10*2" }, D11: { v: 30 }, E11: { f: "D11*2" } });
  });

  it("pastes into visible rows and steps over the hidden ones", () => {
    const workbook = sheetOf({ ...COLUMN, C1: { v: 1 }, C2: { v: 2 }, D1: { f: "C1+1" }, D2: { f: "C2+1" } });
    const block = copyBlock(workbook.sheets[0], range("C1:D2"));
    const pasted = pasteBlock(workbook, "s", range("A2"), block, "all", HIDDEN);
    expect(columnA(pasted.workbook)).toEqual(["Fee", 1, 20, 2, 40, 50]);
    expect(cellsOf(pasted.workbook)).toMatchObject({ B2: { f: "A2+1" }, B4: { f: "A4+1" } });
    expect(cellsOf(pasted.workbook).B3).toBeUndefined();
    expect(pasted.range).toEqual(range("A2:B4"));
  });

  it("repeats a single copied cell over the visible rows of the selection", () => {
    const workbook = sheetOf({ ...COLUMN, C1: { v: "Paid" } });
    const pasted = pasteBlock(workbook, "s", range("A2:A6"), copyBlock(workbook.sheets[0], range("C1")), "all", HIDDEN);
    expect(columnA(pasted.workbook)).toEqual(["Fee", "Paid", 20, "Paid", 40, "Paid"]);
  });

  it("fills down through visible rows only", () => {
    const workbook = sheetOf({ ...COLUMN, B2: { f: "A2*2" }, C2: { v: "Item 1" } });
    const dragged = cellsOf(fillRange(workbook, "s", range("B2:C2"), range("B2:C6"), HIDDEN));
    expect([dragged.B3, dragged.B4, dragged.B5, dragged.B6]).toEqual([undefined, { f: "A4*2" }, undefined, { f: "A6*2" }]);
    expect([dragged.C3, dragged.C4, dragged.C6]).toEqual([undefined, { v: "Item 2" }, { v: "Item 3" }]);
    const keyed = cellsOf(fillFromEdge(workbook, "s", range("B2:B6"), "down", HIDDEN));
    expect([keyed.B3, keyed.B4, keyed.B5, keyed.B6]).toEqual([undefined, { f: "A4*2" }, undefined, { f: "A6*2" }]);
  });

  it("takes the pattern from visible rows only, and fills right on visible rows only", () => {
    const workbook = sheetOf(COLUMN);
    // Visible 10 and 30 (rows 2 and 4) continue 50, 70 in rows 6 and 7.
    const dragged = cellsOf(fillRange(workbook, "s", range("A2:A4"), range("A2:A7"), HIDDEN));
    expect([dragged.A5.v, dragged.A6.v, dragged.A7.v]).toEqual([40, 50, 70]);
    const right = cellsOf(fillRange(workbook, "s", range("A2:A4"), range("A2:B4"), HIDDEN));
    expect([right.B2, right.B3, right.B4]).toEqual([{ v: 10 }, undefined, { v: 30 }]);
  });

  it("knows when a selection has hidden rows inside it", () => {
    const rows = (r1: number, r2: number) => hidesRows({ r1, r2 }, new Set([3]));
    expect([rows(0, 2), rows(4, 9), rows(3, 3), rows(0, 3), rows(3, 9)]).toEqual([false, false, true, true, true]);
  });

  it("totals only visible rows in the status bar", () => {
    const engine = computeWorkbook(sheetOf(COLUMN));
    expect(selectionStats(engine, "s", range("A1:A6"), HIDDEN)).toEqual({ count: 4, numbers: 3, sum: 90, min: 10, max: 50 });
  });
});
