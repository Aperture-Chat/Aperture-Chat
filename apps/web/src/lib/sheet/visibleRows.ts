/** The rows a command acts on while a list is filtered. As in Excel, a command
 * on a filtered list touches only the rows on screen: copying, clearing,
 * deleting, filling, and formatting step over the rows the filter hides. */

import type { CellRange } from "./address";

/** Rows (0-based) a command must leave alone. */
export type SkippedRows = ReadonlySet<number>;

export const NO_ROWS: SkippedRows = new Set();

export function visibleRows(range: Pick<CellRange, "r1" | "r2">, skip: SkippedRows): number[] {
  const rows: number[] = [];
  for (let row = range.r1; row <= range.r2; row += 1) if (!skip.has(row)) rows.push(row);
  return rows;
}

/** The visible rows as unbroken stretches of the range, top to bottom. */
export function visibleBands(range: CellRange, skip: SkippedRows): CellRange[] {
  if (!skip.size) return [range];
  const bands: CellRange[] = [];
  for (const row of visibleRows(range, skip)) {
    const last = bands.at(-1);
    if (last && last.r2 === row - 1) last.r2 = row;
    else bands.push({ ...range, r1: row, r2: row });
  }
  return bands;
}

/** `count` rows from `from` down, stepping over skipped ones. */
export function rowsFrom(from: number, count: number, skip: SkippedRows): number[] {
  const rows: number[] = [];
  for (let row = from; rows.length < count; row += 1) if (!skip.has(row)) rows.push(row);
  return rows;
}

/** Whether a skipped row lies in the range. */
export function hidesRows(range: Pick<CellRange, "r1" | "r2">, skip: SkippedRows): boolean {
  for (const row of skip) if (row >= range.r1 && row <= range.r2) return true;
  return false;
}
