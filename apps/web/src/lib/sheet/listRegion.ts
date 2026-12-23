/** The list a sort or a clean-up is about. Rows of a list belong together, so
 * a selection that takes only some of its columns is told apart. */

import { type CellPoint, type CellRange, cellKey, columnLabel, rangesIntersect } from "./address";
import { currentRegion, rangeHasHeader } from "./decorations";
import { type WorkbookEngine, tableAt, tableRanges } from "./recalc";
import type { Sheet } from "./sheetModel";

/** `list` is what to work on; `part` is the selection when it leaves columns of that list out. */
export type ListChoice = { list: CellRange; part: CellRange | null };

export function listAround(sheet: Sheet, engine: WorkbookEngine, selection: CellRange, active: CellPoint): ListChoice {
  const list = wholeList(sheet, engine, active);
  // Nothing within one row can be sorted, so a cell or a row stands for its list.
  if (selection.r1 === selection.r2) return { list, part: null };
  const leavesOut = rangesIntersect(selection, list) && (selection.c1 > list.c1 || selection.c2 < list.c2);
  return leavesOut ? { list, part: { ...selection, r2: Math.max(selection.r1, Math.min(selection.r2, list.r2)) } } : { list: selection, part: null };
}

/** Whether a range starts with the headings of its list rather than with a row of it. */
export function startsWithHeadings(sheet: Sheet, engine: WorkbookEngine, range: CellRange): boolean {
  const top = { row: range.r1, col: range.c1 };
  return wholeList(sheet, engine, top).r1 === range.r1 && rangeHasHeader(range, sheet.id, engine);
}

/** The table, or else the filled cells, around a cell, without a row of totals at the end. */
function wholeList(sheet: Sheet, engine: WorkbookEngine, active: CellPoint): CellRange {
  const table = tableAt(sheet.tables, active.row, active.col);
  const ranges = table && tableRanges(table);
  if (ranges) return { ...ranges.all, r2: ranges.data.r2 };
  const region = currentRegion(sheet.id, engine, active.row, active.col);
  return region.r2 - region.r1 > 1 && isTotalsRow(sheet, region) ? { ...region, r2: region.r2 - 1 } : region;
}

const TOTALS = /^\s*(SUM|SUBTOTAL|AGGREGATE|AVERAGE|COUNTA?|MAX|MIN)\s*\(/i;

function isTotalsRow(sheet: Sheet, region: CellRange): boolean {
  for (let col = region.c1; col <= region.c2; col += 1) {
    const letters = columnLabel(col);
    const formula = sheet.cells[cellKey(region.r2, col)]?.f ?? "";
    if (TOTALS.test(formula) && new RegExp(`\\b${letters}\\$?\\d+:\\$?${letters}\\$?\\d+`, "i").test(formula)) return true;
  }
  return false;
}
