/** Works out how one copy of a sheet became another: which rows and columns
 * were inserted or deleted, and whether a list was sorted. Two copies are all
 * there is to go on (a shared draft stores the workbook, not the commands that
 * made it), so a row counts as inserted or deleted only when that explains the
 * change better than typing does. */

import { commonSubsequence } from "../commonSubsequence";
import { type CellPoint, type CellRange, MAX_SHEET_COLS, MAX_SHEET_ROWS, parseCellKey, rangeContains } from "./address";
import type { Axis } from "./formula/references";
import type { Sheet, SheetCell } from "./sheetModel";

/** One row or column: what its cells hold, keyed by where they sit along it. */
export type Line = { cells: Map<number, string>; counts: Map<string, number>; text: string };

/** Where each line of one copy sits in the other. */
export type Alignment = {
  /** The new index of each old line; null when it was deleted. */
  moved: (number | null)[];
  /** New lines that were inserted before each old line. */
  added: number[][];
  /** How far every line past the listed ones moved. */
  shift: number;
};

const UNMOVED: Alignment = { moved: [], added: [], shift: 0 };
const EMPTY_LINE: Line = { cells: new Map(), counts: new Map(), text: "" };

/** Gaps larger than this (old lines times new) pair up in order instead of by likeness. */
const MAX_GAP_CELLS = 160_000;

export function newIndex(alignment: Alignment, index: number): number | null {
  return index < alignment.moved.length ? alignment.moved[index] : index + alignment.shift;
}

export function hasMoves(alignment: Alignment): boolean {
  return alignment.shift !== 0 || alignment.moved.some((to, from) => to !== from);
}

/* ------------------------------------------------------------------ lines */

// References change when rows move, so they never make two formulas differ.
const REFERENCE = /#REF!|\$?[A-Za-z]{1,3}\$?\d{1,7}(?::\$?[A-Za-z]{1,3}\$?\d{1,7})?|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}|\$?\d+:\$?\d+/g;

/** What a cell holds, as text to compare; null for an empty cell (a style or note alone does not count). */
export function cellContent(cell: SheetCell | undefined): string | null {
  if (cell?.f !== undefined) return `=${cell.f.replace(REFERENCE, "#")}`;
  return cell?.v === undefined ? null : `${typeof cell.v}:${cell.v}`;
}

type FilledCell = { row: number; col: number; content: string };

// A merge reads the same few sheets many times over, and one can hold
// 200,000 cells, so each sheet's cells are read out once.
const filledCache = new WeakMap<Sheet["cells"], FilledCell[]>();

/** The sheet's filled cells, column by column. */
function filledCells(sheet: Sheet): FilledCell[] {
  const cached = filledCache.get(sheet.cells);
  if (cached) return cached;
  const filled: FilledCell[] = [];
  for (const address in sheet.cells) {
    const content = cellContent(sheet.cells[address]);
    const point = content === null ? null : parseCellKey(address);
    if (point) filled.push({ row: point.row, col: point.col, content: content! });
  }
  filled.sort((a, b) => a.col - b.col || a.row - b.row);
  filledCache.set(sheet.cells, filled);
  return filled;
}

/** The sheet's rows or columns, as far as its last filled one. A column's
 * cells count by row (rows are lined up first); a row's cells count wherever
 * they sit, so an inserted column does not hide which row is which. */
export function sheetLines(sheet: Sheet, axis: Axis, crossIndex: (index: number) => number | null = (index) => index): Line[] {
  const lines: Line[] = [];
  for (const { row, col, content } of filledCells(sheet)) {
    const cross = crossIndex(axis === "rows" ? col : row);
    if (cross === null) continue;
    const index = axis === "rows" ? row : col;
    while (lines.length <= index) lines.push({ cells: new Map(), counts: new Map(), text: "" });
    const line = lines[index];
    const token = axis === "rows" ? content : `${cross} ${content}`;
    line.cells.set(cross, content);
    line.counts.set(token, (line.counts.get(token) ?? 0) + 1);
    line.text += `${token}\u0001`;
  }
  return lines;
}

export function lineAt(lines: Line[], index: number | null): Line {
  return (index === null ? undefined : lines[index]) ?? EMPTY_LINE;
}

/** How many cells two lines do not have in common. */
export function lineDifference(a: Line, b: Line): number {
  let common = 0;
  for (const [token, count] of a.counts) common += Math.min(count, b.counts.get(token) ?? 0);
  return a.cells.size + b.cells.size - 2 * common;
}

/* ------------------------------------------------------------------ alignment */

type Pair = { from: number | null; to: number | null };

/** Lines up `before` with `after`; every line stays put unless inserts and
 * deletes explain the change with fewer changed cells. */
export function alignLines(before: Line[], after: Line[]): Alignment {
  const pairs = pairedLines(before, after);
  if (pairs.every((pair) => pair.from === pair.to) || holdsMovedLine(pairs, before, after)) return UNMOVED;
  let unmoved = 0;
  for (let index = 0; index < Math.max(before.length, after.length); index += 1) unmoved += lineDifference(lineAt(before, index), lineAt(after, index));
  return changeCost(pairs, before, after) < unmoved ? alignmentOf(pairs) : UNMOVED;
}

/** Cells that differ between paired lines, and one for every run of lines inserted or deleted. */
function changeCost(pairs: Pair[], before: Line[], after: Line[]): number {
  let cost = 0;
  pairs.forEach((pair, index) => {
    const last = pairs[index - 1];
    if (pair.from === null && last?.from !== null) cost += 1;
    if (pair.to === null && last?.to !== null) cost += 1;
    cost += lineDifference(lineAt(before, pair.from), lineAt(after, pair.to));
  });
  return cost;
}

function alignmentOf(pairs: Pair[]): Alignment {
  const moved: (number | null)[] = [];
  const added: number[][] = [];
  let pending: number[] = [];
  let next = 0;
  for (const { from, to } of pairs) {
    if (to !== null) next = to + 1;
    if (from === null) {
      pending.push(to!);
      continue;
    }
    moved.push(to);
    added.push(pending);
    pending = [];
  }
  return { moved, added, shift: next - moved.length };
}

/** A line that left one place and turned up in another was moved by hand,
 * which inserting and deleting around it would wrongly undo or repeat. */
function holdsMovedLine(pairs: Pair[], before: Line[], after: Line[]): boolean {
  const gone = new Set(pairs.filter((pair) => pair.to === null).map((pair) => lineAt(before, pair.from).text).filter(Boolean));
  return gone.size > 0 && pairs.some((pair) => {
    const line = lineAt(after, pair.to);
    return gone.has(line.text) && line.text !== lineAt(before, pair.from).text;
  });
}

/** Equal lines matched in order, and the lines between them matched by likeness. */
function pairedLines(before: Line[], after: Line[]): Pair[] {
  const pairs: Pair[] = [];
  let from = 0;
  let to = 0;
  for (const [nextFrom, nextTo] of commonSubsequence(before, after, (a, b) => a.text === b.text)) {
    pairs.push(...gapPairs(before, after, { from, to, fromEnd: nextFrom, toEnd: nextTo }), { from: nextFrom, to: nextTo });
    from = nextFrom + 1;
    to = nextTo + 1;
  }
  return [...pairs, ...tailPairs(gapPairs(before, after, { from, to, fromEnd: before.length, toEnd: after.length }), before.length, after.length)];
}

/** Below the last line both copies share there is nothing left to push down:
 * a line only one copy has was typed into empty cells, or cleared. */
function tailPairs(pairs: Pair[], fromEnd: number, toEnd: number): Pair[] {
  let split = pairs.length;
  while (split > 0 && (pairs[split - 1].from === null || pairs[split - 1].to === null)) split -= 1;
  let nextFrom = fromEnd;
  let nextTo = toEnd;
  const tail = pairs.slice(split);
  const removed = tail.flatMap((pair) => (pair.from === null ? [] : [pair.from]));
  const typed = tail.flatMap((pair) => (pair.to === null ? [] : [pair.to]));
  const count = Math.max(removed.length, typed.length);
  return [...pairs.slice(0, split), ...Array.from({ length: count }, (_, index) => ({ from: removed[index] ?? nextFrom++, to: typed[index] ?? nextTo++ }))];
}

type Gap = { from: number; to: number; fromEnd: number; toEnd: number };

/** Matches the lines of a gap so the fewest cells differ. A line with no
 * partner costs a little more, so lines edited in place stay paired. */
function gapPairs(before: Line[], after: Line[], gap: Gap): Pair[] {
  const rows = gap.fromEnd - gap.from;
  const cols = gap.toEnd - gap.to;
  if (!(rows * cols) || rows * cols > MAX_GAP_CELLS) return pairsInOrder(gap);
  const width = cols + 1;
  const cost = new Float64Array((rows + 1) * width);
  for (let r = 0; r <= rows; r += 1) {
    for (let c = 0; c <= cols; c += 1) {
      if (!r && !c) continue;
      const at = r * width + c;
      cost[at] = cheapestStep(r ? before[gap.from + r - 1] : null, c ? after[gap.to + c - 1] : null, { both: cost[at - width - 1], a: cost[at - width], b: cost[at - 1] });
    }
  }
  return tracedPairs(before, after, gap, cost);
}

/** The cost of getting past two lines: as a pair, or with one of them on its own. */
function cheapestStep(a: Line | null, b: Line | null, so: { both: number; a: number; b: number }): number {
  const alone = (line: Line) => line.cells.size + 0.5;
  return Math.min(
    a && b ? so.both + lineDifference(a, b) : Infinity,
    a ? so.a + alone(a) : Infinity,
    b ? so.b + alone(b) : Infinity,
  );
}

function pairsInOrder(gap: Gap): Pair[] {
  const rows = gap.fromEnd - gap.from;
  const cols = gap.toEnd - gap.to;
  return Array.from({ length: Math.max(rows, cols) }, (_, index) => ({ from: index < rows ? gap.from + index : null, to: index < cols ? gap.to + index : null }));
}

function tracedPairs(before: Line[], after: Line[], gap: Gap, cost: Float64Array): Pair[] {
  const width = gap.toEnd - gap.to + 1;
  const pairs: Pair[] = [];
  let r = gap.fromEnd - gap.from;
  let c = gap.toEnd - gap.to;
  while (r > 0 || c > 0) {
    const from = gap.from + r - 1;
    const to = gap.to + c - 1;
    if (r > 0 && c > 0 && cost[r * width + c] === cost[(r - 1) * width + c - 1] + lineDifference(before[from], after[to])) {
      pairs.push({ from, to });
      r -= 1;
      c -= 1;
    } else if (r > 0 && cost[r * width + c] === cost[(r - 1) * width + c] + before[from].cells.size + 0.5) {
      pairs.push({ from, to: null });
      r -= 1;
    } else {
      pairs.push({ from: null, to });
      c -= 1;
    }
  }
  return pairs.reverse();
}

/* ------------------------------------------------------------------ sorting */

/** A list whose rows changed places: `order[i]` is the old row now `i` rows into `range`. */
export type Reorder = { range: CellRange; order: number[] };

/** The sort (or hand-made move of whole rows) that turned `before` into
 * `after`, when that is all that changed; null otherwise. */
export function sheetReorder(before: Sheet, after: Sheet): Reorder | null {
  const changed = changedArea(before, after);
  if (!changed || changed.r1 === changed.r2) return null;
  const order = rowOrder(before, after, changed);
  return order ? { range: { ...changed, ...listColumns(before, after, changed, order) }, order } : null;
}

function changedArea(before: Sheet, after: Sheet): CellRange | null {
  const area = { r1: Infinity, c1: Infinity, r2: -1, c2: -1 };
  const place = ({ row, col }: CellPoint) => row * MAX_SHEET_COLS + col;
  const was = new Map(filledCells(before).map((cell) => [place(cell), cell]));
  const include = ({ row, col }: CellPoint) => {
    area.r1 = Math.min(area.r1, row);
    area.c1 = Math.min(area.c1, col);
    area.r2 = Math.max(area.r2, row);
    area.c2 = Math.max(area.c2, col);
  };
  for (const cell of filledCells(after)) {
    if (was.get(place(cell))?.content !== cell.content) include(cell);
    was.delete(place(cell));
  }
  was.forEach(include);
  return area.r2 < 0 ? null : area;
}

/** Each row of `area` as one text, blank rows as "". */
function rowTexts(sheet: Sheet, area: CellRange): string[] {
  const texts: string[] = new Array<string>(area.r2 - area.r1 + 1).fill("");
  for (const { row, col, content } of filledCells(sheet)) if (rangeContains(area, row, col)) texts[row - area.r1] += `${col} ${content}\u0001`;
  return texts;
}

/** Which old row each new row came from; null when some row is new, or when
 * the filled rows kept their order (rows were inserted or deleted). */
function rowOrder(before: Sheet, after: Sheet, area: CellRange): number[] | null {
  const places = new Map<string, number[]>();
  // Read from the end so taking a row's first place is a cheap pop().
  rowTexts(before, area).map((text, index) => ({ text, index })).reverse().forEach(({ text, index }) => {
    const listed = places.get(text);
    if (listed) listed.push(index);
    else places.set(text, [index]);
  });
  const order: number[] = [];
  let last = -1;
  let reordered = false;
  for (const text of rowTexts(after, area)) {
    const index = places.get(text)?.pop();
    if (index === undefined) return null;
    order.push(area.r1 + index);
    if (!text) continue;
    if (index < last) reordered = true;
    last = index;
  }
  return reordered ? order : null;
}

/** The list's own columns: the changed ones, and the filled ones beside them
 * that moved along without looking different (a column of equal values). */
function listColumns(before: Sheet, after: Sheet, area: CellRange, order: number[]): { c1: number; c2: number } {
  const movedAlong = (col: number) => {
    const column = { ...area, c1: col, c2: col };
    const was = rowTexts(before, column);
    return was.some(Boolean) && rowTexts(after, column).every((text, index) => text === was[order[index] - area.r1]);
  };
  let { c1, c2 } = area;
  while (c1 > 0 && movedAlong(c1 - 1)) c1 -= 1;
  while (movedAlong(c2 + 1)) c2 += 1;
  return { c1, c2 };
}

/* ------------------------------------------------------------------ following a cell */

/** Where the cells of `before` sit in `after`. A deleted row or column answers
 * with the one now in its place. */
export function cellFollower(before: Sheet, after: Sheet): (point: CellPoint) => CellPoint {
  const reorder = sheetReorder(before, after);
  if (reorder) {
    return (point) => (rangeContains(reorder.range, point.row, point.col) ? { ...point, row: reorder.range.r1 + reorder.order.indexOf(point.row) } : point);
  }
  const rows = alignLines(sheetLines(before, "rows"), sheetLines(after, "rows"));
  const oldRow = new Map<number, number>();
  rows.moved.forEach((to, from) => { if (to !== null) oldRow.set(to, from); });
  const oldRowOf = (row: number) => (row < rows.moved.length + rows.shift ? oldRow.get(row) ?? null : row - rows.shift);
  const cols = alignLines(sheetLines(before, "cols"), sheetLines(after, "cols", oldRowOf));
  return (point) => ({
    row: followed(rows, point.row, MAX_SHEET_ROWS - 1),
    col: followed(cols, point.col, MAX_SHEET_COLS - 1),
  });
}

function followed(alignment: Alignment, index: number, maxIndex: number): number {
  const to = newIndex(alignment, index);
  const raw = to !== null
    ? to
    : (() => {
        const next = alignment.moved.findIndex((item, from) => from > index && item !== null);
        return next >= 0 ? alignment.moved[next]! : alignment.moved.length + alignment.shift;
      })();
  return Math.max(0, Math.min(maxIndex, raw));
}
