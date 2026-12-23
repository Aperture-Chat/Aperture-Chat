/** Merges two people's copies of a shared workbook.
 *
 * A structural merge compares cells by address, so it is right only while
 * both copies agree on what "B5" means. Here each sheet is lined up first:
 * rows and columns either person inserted or deleted are applied to every
 * copy (moving formulas, tables, charts, names, and rules with them), sheets
 * keep one name, and things both people added get ids of their own. Then the
 * structural merge runs on copies that all use the same addresses.
 *
 * Where the two really collide, both people's work is kept: a row one person
 * deleted while the other was changing it stays, and two lines typed into the
 * same empty row become two rows, the shared copy's first.
 */

import { type Alignment, type Line, alignLines, hasMoves, lineAt, lineDifference, newIndex, sheetLines, sheetReorder } from "./alignSheets";
import { MAX_SHEET_COLS, MAX_SHEET_ROWS, parseCellKey } from "./address";
import type { Axis } from "./formula/references";
import { renameTableInFormula } from "./formula/structuredRefs";
import { type Sheet, type SheetCell, type SheetTable, type Workbook, nextObjectId, uniqueSheetName } from "./sheetModel";
import { deleteCols, deleteRows, insertCols, insertRows, mapFormulas, renameSheet, reorderRows, updateSheet } from "./sheetOps";
import { nextTableName } from "./tableStyles";

/** The structural merge: `mine` wins where both sides changed one value. */
export type MergeJson = (base: unknown, mine: unknown, theirs: unknown) => { value: unknown; conflicts: number };

/** The copy both people started from, the one being saved, and the shared one. */
type Copies = { base: Workbook; mine: Workbook; theirs: Workbook };
type Side = "mine" | "theirs";
const SIDES: readonly Side[] = ["mine", "theirs"];
const LIMITS: Record<Axis, number> = { rows: MAX_SHEET_ROWS, cols: MAX_SHEET_COLS };

function mapCopies(copies: Copies, change: (workbook: Workbook) => Workbook): Copies {
  return { base: change(copies.base), mine: change(copies.mine), theirs: change(copies.theirs) };
}

/** Whether a parsed draft is a workbook this can line up. */
export function isWorkbook(value: unknown): value is Workbook {
  const sheets = (value as Workbook | null)?.sheets;
  return Array.isArray(sheets) && sheets.every((sheet) => typeof sheet?.id === "string" && typeof sheet.name === "string" && typeof sheet.cells === "object" && sheet.cells !== null);
}

export function mergeWorkbooks(base: Workbook, mine: Workbook, theirs: Workbook, mergeJson: MergeJson): { value: unknown; conflicts: number } {
  let copies = withOwnObjects(withSharedNames({ base, mine, theirs }), mergeJson);
  const sorts: ((workbook: Workbook) => Workbook)[] = [];
  for (const { id } of base.sheets) {
    const unsorted = withoutSort(copies, id);
    copies = unsorted.copies;
    if (unsorted.sort) sorts.push(unsorted.sort);
    copies = linedUp(copies, id, mergeJson);
  }
  const merged = mergeJson(copies.base, copies.mine, copies.theirs);
  return { ...merged, value: sorts.reduce((workbook, sort) => sort(workbook), merged.value as Workbook) };
}

function sheetsOf(copies: Copies, sheetId: string): Record<keyof Copies, Sheet> | null {
  const find = (workbook: Workbook) => workbook.sheets.find((sheet) => sheet.id === sheetId);
  const base = find(copies.base);
  const mine = find(copies.mine);
  const theirs = find(copies.theirs);
  return base && mine && theirs ? { base, mine, theirs } : null;
}

/* ------------------------------------------------------------------ names and ids */

/** Formulas name sheets, so a sheet one person renamed is renamed in every copy first. */
function withSharedNames(copies: Copies): Copies {
  let next = copies;
  for (const { id, name } of copies.base.sheets) {
    const sheets = sheetsOf(copies, id);
    const renamed = sheets && [sheets.mine.name, sheets.theirs.name].find((item) => item !== name);
    if (renamed) next = mapCopies(next, (workbook) => renameSheet(workbook, id, renamed).workbook);
  }
  return next;
}

/** Ids are numbered ("sheet-2", "chart-1"), so two people adding something at
 * once both take the next number. Mine moves to a free one, unless both are
 * the same thing (a save of mine that already reached the shared copy). */
function withOwnObjects(copies: Copies, mergeJson: MergeJson): Copies {
  const differ = (mine: unknown, theirs: unknown) => mergeJson(undefined, mine, theirs).conflicts > 0;
  const known = new Set(copies.base.sheets.map((sheet) => sheet.id));
  let mine = copies.mine;
  for (const sheet of copies.mine.sheets) {
    const other = copies.theirs.sheets.find((item) => item.id === sheet.id);
    if (!other) continue;
    if (known.has(sheet.id)) mine = withOwnSheetObjects(mine, copies, sheet.id, differ);
    else if (differ(sheet, other)) mine = withOwnSheet(mine, copies.theirs, sheet);
  }
  return { ...copies, mine: withOwnTableNames(mine, copies) };
}

function withOwnSheet(mine: Workbook, theirs: Workbook, sheet: Sheet): Workbook {
  const all = [...theirs.sheets, ...mine.sheets];
  const taken = theirs.sheets.some((item) => item.name.toLowerCase() === sheet.name.toLowerCase());
  const renamed = taken ? renameSheet(mine, sheet.id, uniqueSheetName(sheet.name, all)).workbook : mine;
  const id = nextObjectId("sheet", all);
  return { ...renamed, sheets: renamed.sheets.map((item) => (item.id === sheet.id ? { ...item, id } : item)) };
}

const OBJECT_LISTS = ["tables", "charts", "pivots", "conditional", "validations"] as const;

function withOwnSheetObjects(mine: Workbook, copies: Copies, sheetId: string, differ: (mine: unknown, theirs: unknown) => boolean): Workbook {
  const sheets = sheetsOf(copies, sheetId)!;
  return updateSheet(mine, sheetId, (sheet) => {
    let next = sheet;
    for (const list of OBJECT_LISTS) {
      const own: SheetObject[] = sheet[list] ?? [];
      const renumbered = withOwnIds(list, { base: sheets.base[list] ?? [], mine: own, theirs: sheets.theirs[list] ?? [] }, differ);
      if (renumbered.some((item, index) => item !== own[index])) next = { ...next, [list]: renumbered };
    }
    return next;
  });
}

type SheetObject = { id: string };

/** My objects, with a fresh id for each new one whose id they gave to something else. */
function withOwnIds(list: string, { base, mine, theirs }: Record<"base" | "mine" | "theirs", SheetObject[]>, differ: (mine: unknown, theirs: unknown) => boolean): SheetObject[] {
  const old = new Set(base.map((item) => item.id));
  const taken = [...mine, ...theirs];
  return mine.map((item) => {
    if (old.has(item.id) || !theirs.some((other) => other.id === item.id && differ(item, other))) return item;
    const fresh = { ...item, id: nextObjectId(item.id.replace(/-?\d+$/, "") || list, taken) };
    taken.push(fresh);
    return fresh;
  });
}

/** A table name belongs to one table in the workbook, so of two new tables
 * with one name, mine takes the next free name, in my formulas too. */
function withOwnTableNames(mine: Workbook, copies: Copies): Workbook {
  const tables = (workbook: Workbook) => workbook.sheets.flatMap((sheet) => (sheet.tables ?? []).map((table) => ({ sheet: sheet.id, table })));
  const old = new Set(tables(copies.base).map(({ table }) => table.name.toLowerCase()));
  const theirs = tables(copies.theirs).filter(({ table }) => !old.has(table.name.toLowerCase()));
  let next = mine;
  for (const { sheet, table } of tables(mine)) {
    const rival = theirs.find((item) => item.table.name.toLowerCase() === table.name.toLowerCase());
    if (!rival || (rival.sheet === sheet && rival.table.id === table.id)) continue;
    next = withTableName(next, sheet, table, nextTableName({ ...next, sheets: [...next.sheets, ...copies.theirs.sheets] }));
  }
  return next;
}

function withTableName(workbook: Workbook, sheetId: string, table: SheetTable, name: string): Workbook {
  const renamed = updateSheet(workbook, sheetId, (sheet) => ({ ...sheet, tables: sheet.tables?.map((item) => (item.id === table.id ? { ...item, name } : item)) }));
  return mapFormulas(renamed, (formula) => renameTableInFormula(formula, table.name, name));
}

/* ------------------------------------------------------------------ sorting */

/** Puts a sheet one person sorted back in its old order, so the other's edits
 * meet the rows they were made in; `sort` repeats the sort on the result.
 * Left alone when the other person inserted or deleted there as well. */
function withoutSort(copies: Copies, sheetId: string): { copies: Copies; sort?: (workbook: Workbook) => Workbook } {
  const sheets = sheetsOf(copies, sheetId);
  if (!sheets) return { copies };
  const mine = sheetReorder(sheets.base, sheets.mine);
  const theirs = sheetReorder(sheets.base, sheets.theirs);
  const kept = mine ?? theirs;
  if (!kept || (!mine && isRestructured(sheets.base, sheets.mine)) || (!theirs && isRestructured(sheets.base, sheets.theirs))) return { copies };
  const unsort = (workbook: Workbook, reorder: typeof mine) => {
    if (!reorder) return workbook;
    const { range, order } = reorder;
    return reorderRows(workbook, sheetId, range, order.map((_, index) => range.r1 + order.indexOf(range.r1 + index)));
  };
  return {
    copies: { ...copies, mine: unsort(copies.mine, mine), theirs: unsort(copies.theirs, theirs) },
    sort: (workbook) => reorderRows(workbook, sheetId, kept.range, kept.order),
  };
}

function isRestructured(before: Sheet, after: Sheet): boolean {
  return (["rows", "cols"] as const).some((axis) => hasMoves(alignLines(sheetLines(before, axis), sheetLines(after, axis))));
}

/* ------------------------------------------------------------------ rows and columns */

/** One row or column of the merged sheet, and where each copy has it (null where it does not). */
type MergedLine = {
  base: number | null;
  mine: number | null;
  theirs: number | null;
  /** False when it was deleted and nobody was working in it. */
  kept: boolean;
  /** The side that deleted or emptied it while the other was changing it. */
  restoreFor?: Side;
};

/** Every copy's lines; `was` is the base as each side saw it, without the
 * rows that side deleted and is getting back. */
type AxisLines = { base: Line[]; mine: Line[]; theirs: Line[]; was: Record<Side, Line[]> };

/** The merged rows (or columns) each side gets back: it deleted or emptied
 * them while the other person was changing them. */
type Restored = Record<Side, Set<number>>;
const NOTHING_RESTORED: Restored = { mine: new Set(), theirs: new Set() };

/** The three copies with one set of rows and columns between them. */
function linedUp(copies: Copies, sheetId: string, mergeJson: MergeJson): Copies {
  if (!sheetsOf(copies, sheetId)) return copies;
  const rows = linedUpAxis(copies, sheetId, "rows", NOTHING_RESTORED, mergeJson);
  const cols = linedUpAxis(rows.copies, sheetId, "cols", rows.restored, mergeJson);
  return withRestoredLines(withRestoredLines(cols.copies, sheetId, "rows", rows.restored), sheetId, "cols", cols.restored);
}

function linedUpAxis(copies: Copies, sheetId: string, axis: Axis, restoredRows: Restored, mergeJson: MergeJson): { copies: Copies; restored: Restored } {
  const sheets = sheetsOf(copies, sheetId)!;
  const base = sheetLines(sheets.base, axis);
  const seenBy = (side: Side) => (restoredRows[side].size ? sheetLines(sheets.base, axis, (cross) => (restoredRows[side].has(cross) ? null : cross)) : base);
  const lines: AxisLines = {
    base,
    mine: sheetLines(sheets.mine, axis),
    theirs: sheetLines(sheets.theirs, axis),
    was: { mine: seenBy("mine"), theirs: seenBy("theirs") },
  };
  const merged = mergedLines(lines, { mine: sideAlignment(sheets, lines, axis, "mine"), theirs: sideAlignment(sheets, lines, axis, "theirs") });
  const kept = merged.filter((line) => line.kept);
  const settled = merged.every((line, index) => line.kept && line.base === index && line.mine === index && line.theirs === index);
  if (kept.length > LIMITS[axis]) return { copies, restored: NOTHING_RESTORED };
  const restoredFor = (side: Side) => new Set(kept.flatMap((line, index) => (line.restoreFor === side ? [index] : [])));
  const restored = { mine: restoredFor("mine"), theirs: restoredFor("theirs") };
  return { copies: settled ? copies : withEmptyLines(onMergedLines(copies, { sheetId, axis, lines: merged }, mergeJson), sheetId, axis, restored), restored };
}

/** Columns are matched on the rows that were there before, whatever the new rows hold. */
function sideAlignment(sheets: Record<keyof Copies, Sheet>, lines: AxisLines, axis: Axis, side: Side): Alignment {
  if (axis === "rows") return alignLines(lines.base, lines[side]);
  const oldRows = crossUsed(lines.was[side]);
  return alignLines(lines.was[side], sheetLines(sheets[side], axis, (row) => (oldRows.has(row) ? row : null)));
}

/** The columns (for rows) or rows (for columns) that hold anything. */
function crossUsed(lines: Line[]): Set<number> {
  return new Set(lines.flatMap((line) => Array.from(line.cells.keys())));
}

function mergedLines(lines: AxisLines, alignments: Record<Side, Alignment>): MergedLine[] {
  const used = crossUsed(lines.base);
  const count = Math.max(lines.base.length, ...SIDES.map((side) => Math.max(alignments[side].moved.length, lines[side].length - alignments[side].shift)));
  const merged: MergedLine[] = [];
  let run: MergedLine[] = [];
  for (let index = 0; index < count; index += 1) {
    const line = keptLine({ base: index, mine: newIndex(alignments.mine, index), theirs: newIndex(alignments.theirs, index), kept: true }, lines, used);
    const added = addedLines(alignments.mine.added[index] ?? [], alignments.theirs.added[index] ?? [], lines);
    const typedInto = filledIn(line, lines);
    if (typedInto && !added.length) {
      run.push(line);
      continue;
    }
    merged.push(...separateLines(run, lines), ...added);
    run = typedInto ? [line] : [];
    if (!typedInto) merged.push(line);
  }
  return [...merged, ...separateLines(run, lines)];
}

/** Whether someone wrote in a line that was empty. */
function filledIn(line: MergedLine, lines: AxisLines): boolean {
  if (lineAt(lines.base, line.base).text) return false;
  return Boolean(lineAt(lines.mine, line.mine).text || lineAt(lines.theirs, line.theirs).text);
}

/** Whether a deleted line goes, or stays because the other person was changing it. */
function keptLine(line: MergedLine, lines: AxisLines, used: Set<number>): MergedLine {
  for (const [side, other] of [["mine", "theirs"], ["theirs", "mine"]] as const) {
    const was = lineAt(lines.was[side], line.base);
    if (line[side] !== null && (!was.cells.size || lineAt(lines[side], line[side]).cells.size)) continue;
    if (isEdited(lineAt(lines.was[other], line.base), lineAt(lines[other], line[other]), used)) return { ...line, restoreFor: side };
    if (line[side] === null) return { ...line, kept: false };
  }
  return line;
}

/** Whether someone changed a cell of a line, or filled one in a column (or
 * row) already in use. A whole new column beside the list is not an edit to
 * every row it crosses. */
function isEdited(was: Line, now: Line, used: Set<number>): boolean {
  if (!now.cells.size) return false;
  const gone = (lineDifference(was, now) + was.cells.size - now.cells.size) / 2;
  return gone > 0 || Array.from(now.cells.keys()).some((cross) => used.has(cross) && !was.cells.has(cross));
}

/** Whether two lines disagree about some cell. */
function linesClash(a: Line, b: Line): boolean {
  return Array.from(a.cells).some(([cross, content]) => b.cells.has(cross) && b.cells.get(cross) !== content);
}

/** Lines both people inserted at one spot: the shared copy's first, then mine.
 * A line both copies already have (an earlier save of mine) counts once. */
function addedLines(mine: number[], theirs: number[], lines: AxisLines): MergedLine[] {
  const added: MergedLine[] = [];
  let waiting: MergedLine[] = [];
  let next = 0;
  for (const own of mine) {
    const line = lineAt(lines.mine, own);
    const same = theirs.findIndex((other, index) => index >= next && isSameAddition(line, lineAt(lines.theirs, other)));
    if (same < 0) {
      waiting.push({ base: null, mine: own, theirs: null, kept: true });
      continue;
    }
    added.push(...theirs.slice(next, same).map(theirLine), ...waiting, { base: null, mine: own, theirs: theirs[same], kept: true });
    waiting = [];
    next = same + 1;
  }
  return [...added, ...theirs.slice(next).map(theirLine), ...waiting];
}

function theirLine(theirs: number): MergedLine {
  return { base: null, mine: null, theirs, kept: true };
}

function isSameAddition(a: Line, b: Line): boolean {
  return !linesClash(a, b) && Array.from(a.cells.keys()).some((cross) => b.cells.has(cross));
}

/** Empty lines in a row that people typed into. Where both typed into the same
 * cells, each keeps their own lines; otherwise the lines stay shared. */
function separateLines(run: MergedLine[], lines: AxisLines): MergedLine[] {
  if (!run.some((line) => linesClash(lineAt(lines.mine, line.mine), lineAt(lines.theirs, line.theirs)))) return run;
  const filled = (side: Side) => run.flatMap((line) => (lineAt(lines[side], line[side]).text ? [line[side]!] : []));
  const separate = addedLines(filled("mine"), filled("theirs"), lines);
  return [
    ...separate.map((line, index) => ({ ...line, base: run[index]?.base ?? null })),
    ...run.slice(separate.length).map((line) => ({ ...line, mine: null, theirs: null, kept: false })),
  ];
}

/* ------------------------------------------------------------------ moving a copy onto the merged lines */

type LinePlan = { sheetId: string; axis: Axis; lines: MergedLine[] };
const INSERTS = { rows: insertRows, cols: insertCols };
const DELETES = { rows: deleteRows, cols: deleteCols };

function onMergedLines(copies: Copies, plan: LinePlan, mergeJson: MergeJson): Copies {
  const kept = (line: MergedLine) => line.kept;
  const base = withLines(copies.base, plan, "base", kept);
  const rebased = (side: Side): Workbook => {
    // What this side changed beyond moving lines: its copy against the base
    // with the same lines moved. Everything else reads as the base does.
    const asSideHasIt = withLines(copies.base, plan, "base", (line) => line[side] !== null);
    const moved = withLines(copies[side], plan, side, kept);
    if (asSideHasIt === copies.base) return moved;
    return mergeJson(withLines(asSideHasIt, plan, side, kept), moved, base).value as Workbook;
  };
  return { base, mine: rebased("mine"), theirs: rebased("theirs") };
}

/** Deletes and inserts lines so a copy that has `from` has the lines `wanted`
 * answers for, from the end up so earlier positions stay put. */
function withLines(workbook: Workbook, { sheetId, axis, lines }: LinePlan, from: keyof Copies, wanted: (line: MergedLine) => boolean): Workbook {
  let next = workbook;
  let position = lines.reduce((end, line) => Math.max(end, (line[from] ?? -1) + 1), 0);
  let count = 0;
  let inserting = false;
  const flush = () => {
    if (count) next = (inserting ? INSERTS : DELETES)[axis](next, sheetId, position, count);
    count = 0;
  };
  for (const line of [...lines].reverse()) {
    const has = line[from] !== null;
    const wants = wanted(line);
    if (has === wants || inserting === has) flush();
    if (has) position = line[from]!;
    if (has === wants) continue;
    inserting = wants;
    count += 1;
  }
  flush();
  return next;
}

/** The cells of a sheet that sit in the given rows (or columns). */
function cellsIn(sheet: Sheet, axis: Axis, lines: Set<number>): [string, SheetCell][] {
  if (!lines.size) return [];
  return Object.entries(sheet.cells).filter(([address]) => {
    const point = parseCellKey(address);
    return point && lines.has(axis === "rows" ? point.row : point.col);
  });
}

function changeSides(copies: Copies, sheetId: string, change: (sheet: Sheet, side: Side) => Sheet): Copies {
  const changed = (side: Side) => updateSheet(copies[side], sheetId, (sheet) => change(sheet, side));
  return { ...copies, mine: changed("mine"), theirs: changed("theirs") };
}

/** Lines a side is getting back stay empty until its columns are lined up too. */
function withEmptyLines(copies: Copies, sheetId: string, axis: Axis, restored: Restored): Copies {
  return changeSides(copies, sheetId, (sheet, side) => {
    const emptied = new Set(cellsIn(sheet, axis, restored[side]).map(([address]) => address));
    return emptied.size ? { ...sheet, cells: Object.fromEntries(Object.entries(sheet.cells).filter(([address]) => !emptied.has(address))) } : sheet;
  });
}

/** Fills the lines a side deleted or emptied, and the other person was
 * changing, with what they held, so the other's change is what remains. */
function withRestoredLines(copies: Copies, sheetId: string, axis: Axis, restored: Restored): Copies {
  const source = copies.base.sheets.find((sheet) => sheet.id === sheetId)!;
  return changeSides(copies, sheetId, (sheet, side) => ({ ...sheet, cells: { ...sheet.cells, ...Object.fromEntries(cellsIn(source, axis, restored[side])) } }));
}
