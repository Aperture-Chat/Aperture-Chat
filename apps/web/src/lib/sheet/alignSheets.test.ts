import { describe, expect, it } from "vitest";
import { type CellRange, cellKey, formatRangeRef } from "./address";
import { alignLines, cellFollower, hasMoves, newIndex, sheetLines, sheetReorder } from "./alignSheets";
import type { Sheet } from "./sheetModel";

type Row = (string | number | null)[];
const FEES: Row[] = [["Client", "Fee"], ["Abbott", 100], ["Baker", 200], ["Cole", 300], ["Dunn", 400]];

function sheetOf(rows: Row[]): Sheet {
  const cells = rows.flatMap((row, r) => row.flatMap((v, c) => (v === null ? [] : [[cellKey(r, c), typeof v === "string" && v.startsWith("=") ? { f: v.slice(1) } : { v }] as const])));
  return { id: "s", name: "S", cells: Object.fromEntries(cells) };
}

const align = (before: Row[], after: Row[], axis: "rows" | "cols" = "rows") => alignLines(sheetLines(sheetOf(before), axis), sheetLines(sheetOf(after), axis));
/** The rows with `count` taken out at `at` and others put in. */
const spliced = (rows: Row[], at: number, count: number, ...added: Row[]) => [...rows.slice(0, at), ...added, ...rows.slice(at + count)];

describe("which rows were inserted or deleted", () => {
  it("finds inserted rows, filled or blank, wherever they are", () => {
    expect(align(FEES, spliced(FEES, 2, 0, [null, null]))).toEqual({ moved: [0, 1, 3, 4, 5], added: [[], [], [2], [], []], shift: 1 });
    expect(align(FEES, spliced(FEES, 0, 0, ["Fees 2026", null], [null, null]))).toMatchObject({ moved: [2, 3, 4, 5, 6], added: [[0, 1], [], [], [], []], shift: 2 });
  });

  it("finds deleted rows, and tells where every other row went", () => {
    const deleted = align(FEES, spliced(FEES, 1, 2));
    expect(deleted).toMatchObject({ moved: [0, null, null, 1, 2], shift: -2 });
    expect([0, 1, 4, 5, 90].map((row) => newIndex(deleted, row))).toEqual([0, null, 2, 3, 88]);
  });

  it("finds inserted and deleted columns", () => {
    const rows: Row[] = [["Client", "Hours", "Fee"], ["Abbott", 2, 100], ["Baker", 3, 200]];
    expect(align(rows, rows.map(([a, b, c]) => [a, null, b, c]), "cols")).toMatchObject({ moved: [0, 2, 3], added: [[], [1], []], shift: 1 });
    expect(align(rows, rows.map(([a, , c]) => [a, c]), "cols")).toMatchObject({ moved: [0, null, 1], shift: -1 });
  });

  it("keeps a row that was edited while its neighbour was deleted or inserted", () => {
    const wide: Row[] = [["Client", "Matter", "Fee"], ["Abbott", "Lease", 100], ["Baker", "Merger", 200], ["Cole", "Appeal", 300], ["Dunn", "Estate", 400]];
    expect(align(wide, spliced(wide, 1, 2, ["Baker", "Merger", 250])).moved).toEqual([0, null, 1, 2, 3]);
    expect(align(wide, spliced(wide, 2, 1, ["New", "Trust", 9], ["Baker", "Merger", 250])).moved).toEqual([0, 1, 3, 4, 5]);
  });

  it("does not see an insert or a delete in ordinary typing", () => {
    const typed = [
      spliced(FEES, 4, 1, ["Dunn", 444]),
      spliced(FEES, 2, 1, ["Bell", 5]),
      [...FEES, ["Evans", 500]] as Row[],
      [...FEES, [null, null], ["Evans", 500]] as Row[],
      spliced(FEES, 4, 1),
      spliced(FEES, 2, 1, [null, null]),
    ];
    for (const after of typed) expect(hasMoves(align(FEES, after))).toBe(false);
  });

  it("does not take a row moved by hand for an insert and a delete", () => {
    expect(hasMoves(align(FEES, [FEES[0], [null, null], FEES[2], FEES[3], FEES[4], FEES[1]]))).toBe(false);
    expect(hasMoves(align(FEES, [FEES[0], FEES[2], FEES[3], FEES[1], FEES[4]]))).toBe(false);
  });

  it("sees through references that moved with their rows", () => {
    const before: Row[] = [["Fee", null], [100, "=A2*2"], [200, "=A3*2"], ["=SUM(A2:A3)", null]];
    expect(align(before, [["Fee", null], [null, null], [100, "=A3*2"], [200, "=A4*2"], ["=SUM(A2:A4)", null]]).moved).toEqual([0, 2, 3, 4]);
  });
});

describe("whether a list was sorted", () => {
  const reorder = (before: Row[], after: Row[]) => {
    const found = sheetReorder(sheetOf(before), sheetOf(after));
    return found && { range: formatRangeRef(found.range as CellRange), order: found.order };
  };
  const swapped = (rows: Row[]) => [rows[0], rows[4], rows[2], rows[3], rows[1]];

  it("tells which old row each row is, and which columns went along", () => {
    expect(reorder(FEES, swapped(FEES))).toEqual({ range: "A2:B5", order: [4, 2, 3, 1] });
    // "Open" is on every row, so those columns look the same but belong to the list.
    const open = FEES.map((row, r) => [r ? "Open" : "State", ...row, r ? "Open" : "State"]);
    expect(reorder(open, swapped(open))).toEqual({ range: "A2:D5", order: [4, 2, 3, 1] });
  });

  it("leaves out a column beside the list that stayed as it was", () => {
    const beside = (rows: Row[]) => rows.map((row, r) => [`No. ${r}`, ...row, `Note ${r}`]);
    expect(reorder(beside(FEES), beside(swapped(FEES)))).toEqual({ range: "B2:C5", order: [4, 2, 3, 1] });
  });

  it("is not a sort when a value changed, or when rows were inserted or deleted", () => {
    expect(reorder(FEES, FEES)).toBeNull();
    expect(reorder(FEES, spliced(FEES, 2, 1, ["Baker", 201]))).toBeNull();
    expect(reorder(FEES, spliced(swapped(FEES), 2, 1, ["Baker", 201]))).toBeNull();
    expect(reorder(FEES, spliced(FEES, 2, 0, [null, null]))).toBeNull();
    expect(reorder(FEES, spliced(FEES, 2, 1))).toBeNull();
  });
});

describe("following a cell", () => {
  const follow = (before: Row[], after: Row[], row: number, col: number) => Object.values(cellFollower(sheetOf(before), sheetOf(after))({ row, col }));

  it("goes with its row and column, and to the next one when its own is gone", () => {
    const inserted = spliced(FEES, 2, 0, [null, null]).map(([a, b]) => [a, null, b]);
    expect([follow(FEES, inserted, 1, 0), follow(FEES, inserted, 2, 1), follow(FEES, inserted, 40, 9)]).toEqual([[1, 0], [3, 2], [41, 10]]);
    const deleted = spliced(FEES, 2, 2);
    expect([follow(FEES, deleted, 2, 1), follow(FEES, deleted, 3, 1), follow(FEES, deleted, 4, 0), follow(FEES, deleted, 7, 0)]).toEqual([[2, 1], [2, 1], [2, 0], [5, 0]]);
  });

  it("goes with its row when the list is sorted", () => {
    const sorted = [FEES[0], FEES[4], FEES[2], FEES[3], FEES[1]];
    expect([follow(FEES, sorted, 1, 1), follow(FEES, sorted, 4, 0), follow(FEES, sorted, 0, 0), follow(FEES, sorted, 1, 5)]).toEqual([[4, 1], [1, 0], [0, 0], [1, 5]]);
  });
});
