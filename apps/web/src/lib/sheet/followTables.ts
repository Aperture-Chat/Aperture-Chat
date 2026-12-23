/** Formulas follow a table or a column that gets a new name, as in Excel. A
 * column is called what its heading cell says, so typing, pasting, or
 * replacing text in a heading renames it. */

import { type CellRange, cellKey, parseCellKey, parseRangeRef, rangeContains } from "./address";
import { type Renamed, renameColumnsInFormula, renameTableInFormula } from "./formula/structuredRefs";
import type { Sheet, SheetTable, Workbook } from "./sheetModel";
import { getCell, mapFormulas, updateSheet, writeCells } from "./sheetOps";

type Kept = { sheet: Sheet; before: SheetTable; table: SheetTable; range: CellRange };

/** `after`, with formulas pointed at the names that tables and columns got
 * since `before`. A heading that is blank or already taken gets a name of its
 * own ("Column2", "Rate2"), so no formula reads the wrong column. */
export function followRenamedTables(before: Workbook, after: Workbook): Workbook {
  let next = after;
  for (const kept of tablesInPlace(before, after)) {
    if (kept.before.name !== kept.table.name) next = mapFormulas(next, (formula) => renameTableInFormula(formula, kept.before.name, kept.table.name));
    next = withRenamedColumns(next, kept);
  }
  return next;
}

/** Tables found on the same cells before and after; elsewhere the columns themselves moved. */
function tablesInPlace(before: Workbook, after: Workbook): Kept[] {
  return before.sheets.flatMap((sheet) => {
    const now = after.sheets.find((item) => item.id === sheet.id);
    if (!now || now === sheet) return [];
    return (sheet.tables ?? []).flatMap((table) => {
      const same = now.tables?.find((item) => item.id === table.id && item.ref === table.ref);
      const range = parseRangeRef(table.ref);
      return same && range ? [{ sheet, before: table, table: same, range }] : [];
    });
  });
}

/** What each heading cell says, or null where a formula works it out. */
function headings(sheet: Sheet, range: CellRange): (string | null)[] {
  return Array.from({ length: range.c2 - range.c1 + 1 }, (_, index) => {
    const cell = getCell(sheet, range.r1, range.c1 + index);
    return cell?.f ? null : String(cell?.v ?? "").trim();
  });
}

function withRenamedColumns(workbook: Workbook, { sheet, table, range }: Kept): Workbook {
  const old = headings(sheet, range);
  const typed = headings(workbook.sheets.find((item) => item.id === sheet.id)!, range);
  const changed = typed.flatMap((name, index) => (name === null || !old[index] || name === old[index] ? [] : [index]));
  if (!changed.length) return workbook;
  const names = distinctNames(typed, changed);
  const renames = new Map(changed.map((index) => [old[index]!.toLowerCase(), names[index]]));
  const renamed: Renamed = (name) => renames.get(name.trim().toLowerCase());
  const inTable = (host: Sheet, address: string | null) => {
    const point = address === null ? null : parseCellKey(address);
    return host.id === sheet.id && point !== null && rangeContains(range, point.row, point.col);
  };
  const pointed = mapFormulas(workbook, (formula, host, address) => renameColumnsInFormula(formula, table.name, inTable(host, address), renamed));
  return withHeadings(pointed, sheet.id, range, names, changed.filter((index) => names[index] !== typed[index]));
}

/** Writes the names a table gave its columns where they differ from what was typed. */
function withHeadings(workbook: Workbook, sheetId: string, { r1: row, c1 }: CellRange, names: string[], indexes: number[]): Workbook {
  return updateSheet(workbook, sheetId, (sheet) => writeCells(sheet, indexes.map((index) => ({ row, col: c1 + index, cell: { ...getCell(sheet, row, c1 + index), v: names[index] } }))));
}

function distinctNames(typed: (string | null)[], changed: number[]): string[] {
  const names = typed.map((name) => name ?? "");
  for (const index of changed) names[index] = ownName(names, index);
  return names;
}

/** The name typed for a column, or the nearest one no other column has. */
function ownName(names: string[], index: number): string {
  const taken = new Set(names.filter((_, other) => other !== index).map((name) => name.toLowerCase()));
  const wanted = names[index] || `Column${index + 1}`;
  let name = wanted;
  for (let count = 2; taken.has(name.toLowerCase()); count += 1) name = `${wanted}${count}`;
  return name;
}
