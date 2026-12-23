import { describe, expect, it } from "vitest";
import { cellKey, parseRangeRef } from "./address";
import { selectionTotals } from "./autoSum";

const HIDDEN = new Set([2]);

function totals(ref: string, filled: string[], skip?: ReadonlySet<number>, fn: "SUM" | "AVERAGE" = "SUM") {
  const plan = selectionTotals(parseRangeRef(ref)!, fn, (row, col) => !filled.includes(cellKey(row, col)), skip);
  return plan && Object.fromEntries(plan.map(({ row, col, formula }) => [cellKey(row, col), formula]));
}

describe("AutoSum of a selection", () => {
  const COLUMN = ["B2", "B3", "B4"];

  it("puts the total in the cell under the selection when it is empty", () => {
    expect(totals("B2:B4", COLUMN)).toEqual({ B5: "SUM(B2:B4)" });
  });

  it("goes on to the next empty cell, and keeps the totals of several columns in one row", () => {
    expect(totals("B2:B4", [...COLUMN, "B5"])).toEqual({ B6: "SUM(B2:B4)" });
    expect(totals("B2:C4", [...COLUMN, "C2", "C5"])).toEqual({ B6: "SUM(B2:B4)", C6: "SUM(C2:C4)" });
  });

  it("uses the last row of the selection when it was left empty for the total", () => {
    expect(totals("B2:C5", [...COLUMN, "C2"])).toEqual({ B5: "SUM(B2:B4)", C5: "SUM(C2:C4)" });
  });

  it("totals a single row to its right", () => {
    expect(totals("B2:D2", ["B2", "C2", "D2"])).toEqual({ E2: "SUM(B2:D2)" });
    expect(totals("B2:D2", ["B2", "C2", "D2", "E2"], undefined, "AVERAGE")).toEqual({ F2: "AVERAGE(B2:D2)" });
    expect(totals("B2:D2", ["B2", "C2"])).toEqual({ D2: "SUM(B2:C2)" });
  });

  it("does not take a gap inside the selection for the place of the total", () => {
    expect(totals("B2:B4", ["B2", "B4"])).toEqual({ B5: "SUM(B2:B4)" });
    expect(totals("B2:D2", ["B2", "D2"])).toEqual({ E2: "SUM(B2:D2)" });
  });

  it("leaves out rows hidden by a filter, and never writes in one", () => {
    expect(totals("B2:B4", COLUMN, HIDDEN)).toEqual({ B5: "SUBTOTAL(9,B2:B4)" });
    expect(totals("B1:B2", ["B1", "B2"], HIDDEN)).toEqual({ B4: "SUM(B1:B2)" });
  });

  it("gives up at the edge of the sheet", () => {
    expect(selectionTotals(parseRangeRef("B2:B4")!, "SUM", () => false)).toBeNull();
  });
});
