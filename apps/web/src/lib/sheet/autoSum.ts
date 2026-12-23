/** Where AutoSum puts the totals of a selection, and with which formula. */

import { type CellRange, MAX_SHEET_COLS, MAX_SHEET_ROWS, formatRangeRef } from "./address";
import { NO_ROWS, type SkippedRows, hidesRows } from "./visibleRows";

export type TotalFunction = "SUM" | "AVERAGE" | "COUNT" | "MAX" | "MIN";
export type PlannedTotal = { row: number; col: number; formula: string };

/** SUBTOTAL's numbers for the same totals over visible rows only. */
const SUBTOTAL_NUMBERS: Record<TotalFunction, number> = { AVERAGE: 1, COUNT: 2, MAX: 4, MIN: 5, SUM: 9 };

/** A total of a range; in a filtered list Excel totals only what is on screen. */
export function totalFormula(fn: TotalFunction, range: CellRange, skip: SkippedRows = NO_ROWS): string {
  const ref = formatRangeRef(range);
  return hidesRows(range, skip) ? `SUBTOTAL(${SUBTOTAL_NUMBERS[fn]},${ref})` : `${fn}(${ref})`;
}

/** Totals for a selection, as Excel's AutoSum places them: under each column
 * (or to the right of a single row), in the first cells that are empty, so
 * nothing already there is overwritten. A last row (or cell) the author left
 * empty is taken as the place for the total. Null when there is no room. */
export function selectionTotals(range: CellRange, fn: TotalFunction, isEmpty: (row: number, col: number) => boolean, skip: SkippedRows = NO_ROWS): PlannedTotal[] | null {
  return range.r1 === range.r2 ? totalOfRow(range, fn, isEmpty) : totalsOfColumns(range, fn, isEmpty, skip);
}

function totalOfRow(range: CellRange, fn: TotalFunction, isEmpty: (row: number, col: number) => boolean): PlannedTotal[] | null {
  const row = range.r1;
  const leftEmpty = isEmpty(row, range.c2);
  const summed = leftEmpty ? { ...range, c2: range.c2 - 1 } : range;
  let col = leftEmpty ? range.c2 : range.c2 + 1;
  while (col < MAX_SHEET_COLS && !isEmpty(row, col)) col += 1;
  return col < MAX_SHEET_COLS ? [{ row, col, formula: totalFormula(fn, summed) }] : null;
}

function totalsOfColumns(range: CellRange, fn: TotalFunction, isEmpty: (row: number, col: number) => boolean, skip: SkippedRows): PlannedTotal[] | null {
  const cols = Array.from({ length: range.c2 - range.c1 + 1 }, (_, index) => range.c1 + index);
  const free = (row: number) => !skip.has(row) && cols.every((col) => isEmpty(row, col));
  const leftEmpty = free(range.r2);
  const last = leftEmpty ? range.r2 - 1 : range.r2;
  let row = last + 1;
  while (row < MAX_SHEET_ROWS && !free(row)) row += 1;
  if (row >= MAX_SHEET_ROWS) return null;
  return cols.map((col) => ({ row, col, formula: totalFormula(fn, { r1: range.r1, c1: col, r2: last, c2: col }, skip) }));
}
