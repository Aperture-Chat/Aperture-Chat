/** Keeps what a person is doing on a shared sheet (their selection, the cell
 * they are typing in, the cells they cut) on the same cells when a colleague's
 * change moves those cells: rows or columns inserted, deleted, or sorted. */

import { type CellPoint, type CellRange, MAX_SHEET_COLS, MAX_SHEET_ROWS, normalizeRange } from "./address";
import { cellFollower } from "./alignSheets";
import { rewriteReferences } from "./formula/references";
import type { Workbook } from "./sheetModel";

export type WorkbookFollower = {
  cell(sheetId: string, point: CellPoint): CellPoint;
  range(sheetId: string, range: CellRange): CellRange;
  /** A formula being written on the sheet (without "="), pointing at the same cells. */
  formula(sheetId: string, formula: string): string;
};

const SAME_PLACE = (point: CellPoint) => point;

export function followWorkbook(before: Workbook, after: Workbook): WorkbookFollower {
  const followers = new Map<string, (point: CellPoint) => CellPoint>();
  const followerFor = (sheetId: string) => {
    const known = followers.get(sheetId);
    if (known) return known;
    const was = before.sheets.find((sheet) => sheet.id === sheetId);
    const now = after.sheets.find((sheet) => sheet.id === sheetId);
    const follower = was && now && was.cells !== now.cells ? cellFollower(was, now) : SAME_PLACE;
    followers.set(sheetId, follower);
    return follower;
  };
  const range = (sheetId: string, area: CellRange) => followedRange(area, followerFor(sheetId));
  return {
    cell: (sheetId, point) => followerFor(sheetId)(point),
    range,
    formula: (sheetId, formula) => rewriteReferences(formula, (ref) => {
      const target = ref.sheet === null ? sheetId : before.sheets.find((sheet) => sheet.name.toLowerCase() === ref.sheet!.toLowerCase())?.id;
      return target === undefined ? undefined : { ...ref, ...range(target, ref) };
    }),
  };
}

/** Whole rows and columns stay whole; other ranges go where their corners went. */
function followedRange(area: CellRange, follow: (point: CellPoint) => CellPoint): CellRange {
  const next = normalizeRange(follow({ row: area.r1, col: area.c1 }), follow({ row: area.r2, col: area.c2 }));
  if (area.r1 === 0 && area.r2 === MAX_SHEET_ROWS - 1) Object.assign(next, { r1: area.r1, r2: area.r2 });
  if (area.c1 === 0 && area.c2 === MAX_SHEET_COLS - 1) Object.assign(next, { c1: area.c1, c2: area.c2 });
  return next;
}
