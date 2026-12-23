/** Changes to a table that also touch the cells around it. */

import { type CellRange, cellKey, formatRangeRef, parseRangeRef } from "./address";
import type { Scalar } from "./formula/values";
import type { SheetTable, Workbook } from "./sheetModel";
import { getCell, insertRows, setCellInput, updateSheet } from "./sheetOps";

type Changed = { workbook: Workbook; table: SheetTable };

/** Puts a row of headings above a list that has none, moving the list down a row. */
export function withHeadingRow(workbook: Workbook, sheetId: string, table: SheetTable): Changed {
  const range = parseRangeRef(table.ref)!;
  let next = insertRows(workbook, sheetId, range.r1);
  for (let col = range.c1; col <= range.c2; col += 1) next = setCellInput(next, sheetId, range.r1, col, `Column${col - range.c1 + 1}`);
  return { workbook: next, table: { ...table, ref: formatRangeRef({ ...range, r2: range.r2 + 1 }) } };
}

/** Adds a totals row with SUBTOTAL formulas under the columns of numbers. What was under the table moves down a row. */
export function withTotalsRow(workbook: Workbook, sheetId: string, table: SheetTable, valueOf: (row: number, col: number) => Scalar): Changed {
  const range = parseRangeRef(table.ref)!;
  const row = range.r2 + 1;
  let next = rowIsEmpty(workbook, sheetId, { ...range, r1: row, r2: row }) ? workbook : insertRows(workbook, sheetId, row);
  for (let col = range.c1; col <= range.c2; col += 1) {
    const isNumber = typeof valueOf(range.r1 + 1, col) === "number";
    if (isNumber) next = setCellInput(next, sheetId, row, col, `=SUBTOTAL(109,${cellKey(range.r1 + 1, col)}:${cellKey(range.r2, col)})`);
    else if (col === range.c1) next = setCellInput(next, sheetId, row, col, "Total");
  }
  return { workbook: next, table: { ...table, ref: formatRangeRef({ ...range, r2: row }) } };
}

function rowIsEmpty(workbook: Workbook, sheetId: string, range: CellRange): boolean {
  const sheet = workbook.sheets.find((item) => item.id === sheetId)!;
  for (let col = range.c1; col <= range.c2; col += 1) if (getCell(sheet, range.r1, col)) return false;
  return true;
}

/** Takes the totals row off the table, with what it held. */
export function withoutTotalsRow(workbook: Workbook, sheetId: string, table: SheetTable): Changed {
  const range = parseRangeRef(table.ref)!;
  const next = updateSheet(workbook, sheetId, (sheet) => {
    const cells = { ...sheet.cells };
    for (let col = range.c1; col <= range.c2; col += 1) delete cells[cellKey(range.r2, col)];
    return { ...sheet, cells };
  });
  return { workbook: next, table: { ...table, ref: formatRangeRef({ ...range, r2: range.r2 - 1 }) } };
}
