import type { CellRange } from "./address";
import { total } from "./formula/numbers";
import type { WorkbookEngine } from "./recalc";
import { NO_ROWS, type SkippedRows, visibleRows } from "./visibleRows";

/** Excel's status-bar figures for a selection: how many cells are filled,
 * and the sum, count, and bounds of the numbers among them. Rows a filter
 * hides are left out. */
export type SelectionStats = { count: number; numbers: number; sum: number; min: number; max: number };

/** Cells read before the figures stop, so a whole-sheet selection stays fast. */
export const MAX_STAT_CELLS = 200_000;

export function selectionStats(engine: WorkbookEngine, sheetId: string, range: CellRange, skip: SkippedRows = NO_ROWS, cap = MAX_STAT_CELLS): SelectionStats {
  const stats: SelectionStats = { count: 0, numbers: 0, sum: 0, min: Infinity, max: -Infinity };
  const numbers: number[] = [];
  let seen = 0;
  scan: for (const row of visibleRows(range, skip)) {
    for (let col = range.c1; col <= range.c2; col += 1) {
      if (seen === cap) break scan;
      seen += 1;
      tally(stats, numbers, engine.value(sheetId, row, col));
    }
  }
  return { ...stats, numbers: numbers.length, sum: total(numbers) };
}

function tally(stats: SelectionStats, numbers: number[], value: ReturnType<WorkbookEngine["value"]>) {
  if (value === null || value === "") return;
  stats.count += 1;
  if (typeof value !== "number") return;
  numbers.push(value);
  stats.min = Math.min(stats.min, value);
  stats.max = Math.max(stats.max, value);
}
