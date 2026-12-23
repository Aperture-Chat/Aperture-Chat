/** Grid geometry for the spreadsheet editor: column and row offsets (with
 * hidden and filtered rows at zero height), hit testing, and the size of the
 * displayed grid, which grows past the used range as the author scrolls. */

import { MAX_SHEET_COLS, MAX_SHEET_ROWS, type CellPoint, type CellRange, columnLabel } from "./address";
import { DEFAULT_COL_WIDTH, DEFAULT_ROW_HEIGHT, type Sheet } from "./sheetModel";

export const HEADER_WIDTH = 48;
export const HEADER_HEIGHT = 26;

export type GridGeometry = {
  rows: number;
  cols: number;
  zoom: number;
  /** offsets[i] is the top (left) edge of row (column) i; length is count + 1. */
  rowOffsets: Float64Array;
  colOffsets: Float64Array;
  hiddenRows: Set<number>;
  hiddenCols: Set<number>;
  freezeRows: number;
  freezeCols: number;
};

export function displayedSize(used: CellRange | null, minRows: number, minCols: number): { rows: number; cols: number } {
  const rows = Math.min(MAX_SHEET_ROWS, Math.max(minRows, (used?.r2 ?? -1) + 60, 100));
  const cols = Math.min(MAX_SHEET_COLS, Math.max(minCols, (used?.c2 ?? -1) + 8, 26));
  return { rows, cols };
}

export function buildGeometry(
  sheet: Sheet,
  size: { rows: number; cols: number },
  filteredRows: ReadonlySet<number>,
  zoom: number,
): GridGeometry {
  const hiddenRows = new Set(filteredRows);
  const hiddenCols = new Set<number>();
  for (const [label, row] of Object.entries(sheet.rows ?? {})) if (row.hidden) hiddenRows.add(Number(label) - 1);
  const rowOffsets = new Float64Array(size.rows + 1);
  for (let row = 0; row < size.rows; row += 1) {
    const height = hiddenRows.has(row) ? 0 : (sheet.rows?.[String(row + 1)]?.h ?? DEFAULT_ROW_HEIGHT) * zoom;
    rowOffsets[row + 1] = rowOffsets[row] + height;
  }
  const colOffsets = new Float64Array(size.cols + 1);
  for (let col = 0; col < size.cols; col += 1) {
    const entry = sheet.cols?.[columnLabel(col)];
    if (entry?.hidden) hiddenCols.add(col);
    const width = entry?.hidden ? 0 : (entry?.w ?? DEFAULT_COL_WIDTH) * zoom;
    colOffsets[col + 1] = colOffsets[col] + width;
  }
  return {
    rows: size.rows,
    cols: size.cols,
    zoom,
    rowOffsets,
    colOffsets,
    hiddenRows,
    hiddenCols,
    freezeRows: Math.min(sheet.freeze?.rows ?? 0, size.rows - 1),
    freezeCols: Math.min(sheet.freeze?.cols ?? 0, size.cols - 1),
  };
}

/** The grid's four panes: frozen rows sit in "top", frozen columns in "left". */
export type PaneKey = "main" | "top" | "left" | "corner";

/** Every pane a box (in sheet pixels) shows in. A floating object such as a
 * chart that crosses the freeze line is drawn in each pane it reaches, so its
 * frozen part stays put and the rest scrolls, as Excel draws it. Order
 * matches the grid's panes. */
export function panesForRect(geometry: GridGeometry, rect: { x: number; y: number; w: number; h: number }): PaneKey[] {
  const splitX = geometry.colOffsets[geometry.freezeCols];
  const splitY = geometry.rowOffsets[geometry.freezeRows];
  const left = rect.x < splitX;
  const right = rect.x + rect.w > splitX;
  const top = rect.y < splitY;
  const bottom = rect.y + rect.h > splitY;
  const panes: [PaneKey, boolean][] = [["main", right && bottom], ["top", right && top], ["left", left && bottom], ["corner", left && top]];
  return panes.filter(([, shows]) => shows).map(([key]) => key);
}

/** The index whose span contains `position` (binary search over offsets). */
export function indexAt(offsets: Float64Array, position: number): number {
  const count = offsets.length - 1;
  if (position <= 0) return 0;
  if (position >= offsets[count]) return count - 1;
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid] <= position) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function rangeRect(geometry: GridGeometry, range: CellRange): { x: number; y: number; w: number; h: number } {
  const r2 = Math.min(range.r2, geometry.rows - 1);
  const c2 = Math.min(range.c2, geometry.cols - 1);
  const x = geometry.colOffsets[Math.min(range.c1, geometry.cols - 1)];
  const y = geometry.rowOffsets[Math.min(range.r1, geometry.rows - 1)];
  return { x, y, w: geometry.colOffsets[c2 + 1] - x, h: geometry.rowOffsets[r2 + 1] - y };
}

/** Next visible index from `index` moving by `step`, staying in bounds. */
export function nextVisible(hidden: ReadonlySet<number>, index: number, step: number, count: number): number {
  let next = index + step;
  while (next >= 0 && next < count && hidden.has(next)) next += step > 0 ? 1 : -1;
  if (next < 0 || next >= count) return index;
  return next;
}

type HiddenLines = { hiddenRows: ReadonlySet<number>; hiddenCols: ReadonlySet<number> };

/** The nearest cell in view, looking back toward the top left first. */
export function nearestVisible({ hiddenRows, hiddenCols }: HiddenLines, point: CellPoint): CellPoint {
  return { row: nearestShown(hiddenRows, point.row, MAX_SHEET_ROWS), col: nearestShown(hiddenCols, point.col, MAX_SHEET_COLS) };
}

function nearestShown(hidden: ReadonlySet<number>, index: number, count: number): number {
  if (!hidden.has(index)) return index;
  const before = nextVisible(hidden, index, -1, count);
  return hidden.has(before) ? nextVisible(hidden, index, 1, count) : before;
}

const STEPS = { down: { vertical: true, by: 1 }, up: { vertical: true, by: -1 }, right: { vertical: false, by: 1 }, left: { vertical: false, by: -1 } };

/** Enter and Tab inside a selection: the next cell in view, wrapping to the
 * next column (or row) at the end and back to the start after the last. */
export function stepInRange({ hiddenRows, hiddenCols }: HiddenLines, range: CellRange, from: CellPoint, direction: keyof typeof STEPS): CellPoint {
  const rows = shownBetween(hiddenRows, range.r1, range.r2);
  const cols = shownBetween(hiddenCols, range.c1, range.c2);
  if (!rows.length || !cols.length) return from;
  const { vertical, by } = STEPS[direction];
  const [along, across] = vertical ? [rows, cols] : [cols, rows];
  const place = across.indexOf(vertical ? from.col : from.row) * along.length + along.indexOf(vertical ? from.row : from.col);
  const cells = along.length * across.length;
  const next = (place + by + cells) % cells;
  const [a, b] = [along[next % along.length], across[Math.floor(next / along.length)]];
  return vertical ? { row: a, col: b } : { row: b, col: a };
}

function shownBetween(hidden: ReadonlySet<number>, from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, index) => from + index).filter((index) => !hidden.has(index));
}

type Rect = { x: number; y: number; w: number; h: number };
/** Where a cell editor sits in the grid's view, in CSS terms. */
export type EditorBox = { left: number; top?: number; bottom?: number; minWidth: number; minHeight: number; maxWidth: number; maxHeight: number; clipPath: string };

/** Where a list opens beside the field it belongs to, in the window: under it,
 * or above when only that side has room, and always whole from left to right. */
export function besideField(field: { left: number; top: number; bottom: number }, list: { w: number; h: number }, view: { w: number; h: number }): { left: number; top: number; maxHeight: number } {
  const [gap, edge] = [6, 8];
  const below = view.h - edge - (field.bottom + gap);
  const above = field.top - gap - edge;
  const under = list.h <= below || below >= above;
  return {
    left: Math.max(edge, Math.min(field.left, view.w - edge - list.w)),
    top: under ? field.bottom + gap : field.top - gap - Math.min(list.h, above),
    maxHeight: under ? below : above,
  };
}

/** Lines of text an editor should have room for before it grows upward instead. */
const EDITOR_ROOM = 120;

/** The cell editor lies over its cell and grows only as far as the grid goes,
 * so what is being typed wraps and stays in view. A cell near the bottom
 * grows upward. Scrolled away, it goes under the row and column headings and
 * the frozen cells, like its cell. */
export function editorBox(pane: { x: number; y: number; offsetX: number; offsetY: number }, cell: Rect, view: { w: number; h: number }): EditorBox {
  const left = pane.x + pane.offsetX + cell.x;
  const top = pane.y + pane.offsetY + cell.y;
  const bottom = top + cell.h;
  const above = Math.max(0, pane.y - top);
  const before = Math.max(0, pane.x - left);
  const upward = view.h - top < EDITOR_ROOM && bottom > view.h - top;
  return {
    left,
    ...(upward ? { bottom: Math.max(0, view.h - bottom) } : { top }),
    minWidth: cell.w,
    minHeight: cell.h,
    maxWidth: Math.max(cell.w, view.w - left),
    maxHeight: Math.max(cell.h, upward ? bottom - pane.y : view.h - top),
    clipPath: above || before ? `inset(${above}px -100vw -100vh ${before}px)` : "none",
  };
}
