/** Everything that has to follow cells that were cut and pasted, as in Excel:
 * formulas and rules that refer to them, and the names, chart and pivot
 * sources, merged cells, tables, rules, and filter whose whole range was in
 * the cut cells. */

import { type CellRange, columnIndex, columnLabel, formatRangeRef, parseRangeRef, quoteSheetName, rangesIntersect, splitSheetQualifiedRef } from "./address";
import { type BlockMove, adjustFormulaForBlockMove } from "./formula/references";
import { type ConditionalRule, type Sheet, type SheetFilter, type SheetTable, type SheetValidation, type Workbook, nextObjectId } from "./sheetModel";
import { mapFormulas, mappedRules } from "./sheetOps";

/** The workbook with every reference to the cut cells following them; the cells themselves are the caller's to move. */
export function followCutCells(workbook: Workbook, move: BlockMove): Workbook {
  const from = workbook.sheets.find((sheet) => sameName(sheet.name, move.fromSheet));
  const to = workbook.sheets.find((sheet) => sameName(sheet.name, move.toSheet));
  if (!from || !to) return workbook;
  const plan: MovePlan = { from: from.id, to: to.id, move, moves: movingObjects(from, to, move), arriving: arrivingObjects(from, to, move) };
  const repointed = mapFormulas(workbook, (formula, sheet) => adjustFormulaForBlockMove(formula, sheet.name, move));
  const sheets = repointed.sheets.map((sheet) => {
    const next = sheet.id === from.id || sheet.id === to.id ? withObjects(sheet, objectsAfter(sheet, plan)) : sheet;
    return withSources(next, (text) => movedSource(text, sheet.name, sheet.name, move));
  });
  // A name is not on any sheet, so its range always carries the sheet's name.
  const names = workbook.names?.map((name) => ({ ...name, ref: movedSource(name.ref, workbook.sheets[0].name, "", move) }));
  return { ...workbook, sheets, ...(names ? { names } : {}) };
}

function sameName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function within(range: CellRange, source: CellRange): boolean {
  return range.r1 >= source.r1 && range.r2 <= source.r2 && range.c1 >= source.c1 && range.c2 <= source.c2;
}

function shifted(range: CellRange, move: BlockMove): CellRange {
  return { r1: range.r1 + move.dRow, c1: range.c1 + move.dCol, r2: range.r2 + move.dRow, c2: range.c2 + move.dCol };
}

/* ------------------------------------------------------------------ references to the cut cells */

/** A range such as a chart's source, written on `host` and read on `newHost`, after the move. */
function movedSource(text: string, host: string, newHost: string, move: BlockMove): string {
  const { sheet, ref } = splitSheetQualifiedRef(text);
  const range = parseRangeRef(ref);
  if (!range) return text;
  const home = sheet ?? host;
  const follows = sameName(home, move.fromSheet) && within(range, move.source);
  const nextHome = follows ? move.toSheet : home;
  const nextRef = follows ? formatRangeRef(shifted(range, move)) : ref;
  const staysNamed = sheet !== null && sameName(home, nextHome);
  return staysNamed || !sameName(nextHome, newHost) ? `${quoteSheetName(nextHome)}!${nextRef}` : nextRef;
}

function withSources(sheet: Sheet, moved: (text: string) => string): Sheet {
  return {
    ...sheet,
    ...(sheet.charts ? { charts: sheet.charts.map((chart) => ({ ...chart, source: moved(chart.source) })) } : {}),
    ...(sheet.pivots ? { pivots: sheet.pivots.map((pivot) => ({ ...pivot, source: moved(pivot.source) })) } : {}),
    ...(sheet.validations ? { validations: sheet.validations.map((rule) => (rule.source ? { ...rule, source: moved(rule.source) } : rule)) } : {}),
  };
}

/* ------------------------------------------------------------------ objects on the cut cells */

type Objects = { merges: { ref: string }[]; tables: SheetTable[]; conditional: ConditionalRule[]; validations: SheetValidation[]; filter?: SheetFilter };

function objectsOf(sheet: Sheet): Objects {
  const { merges = [], tables = [], conditional = [], validations = [], filter } = sheet;
  return { merges: merges.map((ref) => ({ ref })), tables, conditional, validations, filter };
}

function withObjects(sheet: Sheet, objects: Objects): Sheet {
  const next: Sheet = { ...sheet, ...objects, merges: objects.merges.map((merge) => merge.ref) };
  for (const key of ["merges", "tables", "conditional", "validations"] as const) if (!next[key]?.length) delete next[key];
  if (!next.filter) delete next.filter;
  return next;
}

/** Tells the objects that move: those lying wholly in the cut cells. Tables
 * cannot overlap and a sheet has one filter, so a table that would land on
 * another, or a filter on a sheet that has its own, stays where it was. */
function movingObjects(from: Sheet, to: Sheet, move: BlockMove): (item: { ref: string }) => boolean {
  const inBlock = (item: { ref: string }) => within(parseRangeRef(item.ref)!, move.source);
  const settled = (to.tables ?? []).filter((table) => from !== to || !inBlock(table)).map((table) => parseRangeRef(table.ref)!);
  const blocked = new Set<{ ref: string }>((from.tables ?? []).filter((table) => settled.some((other) => rangesIntersect(other, shifted(parseRangeRef(table.ref)!, move)))));
  if (from.filter && to !== from && to.filter) blocked.add(from.filter);
  return (item) => inBlock(item) && !blocked.has(item);
}

type MovePlan = {
  /** Ids of the sheet the cells left and the sheet they reached. */
  from: string;
  to: string;
  move: BlockMove;
  moves: (item: { ref: string }) => boolean;
  /** The cut sheet's objects as they read on the sheet they reach. */
  arriving: Objects;
};

function arrivingObjects(from: Sheet, to: Sheet, move: BlockMove): Objects {
  const rules = mappedRules(from, (formula) => adjustFormulaForBlockMove(formula, from.name, move, to.name));
  return objectsOf(withSources({ ...from, ...rules }, (text) => movedSource(text, from.name, to.name, move)));
}

/** The objects of the sheet the cells left or reached. */
function objectsAfter(sheet: Sheet, plan: MovePlan): Objects {
  const here = objectsOf(sheet);
  return {
    merges: itemsAfter(sheet, mergesLeftAlone(sheet, here.merges, plan), plan.arriving.merges, plan),
    tables: itemsAfter(sheet, here.tables, plan.arriving.tables, plan),
    conditional: itemsAfter(sheet, here.conditional, plan.arriving.conditional, plan),
    validations: itemsAfter(sheet, here.validations, plan.arriving.validations, plan),
    filter: filterAfter(sheet, plan),
  };
}

/** Moved items keep their place in the list on the same sheet and join the end of the list on another. */
function itemsAfter<T extends { ref: string; id?: string }>(sheet: Sheet, own: T[], arriving: T[], { from, to, move, moves }: MovePlan): T[] {
  const moved = (item: T): T => ({ ...item, ref: formatRangeRef(shifted(parseRangeRef(item.ref)!, move)) });
  if (from === to) return own.map((item) => (moves(item) ? moved(item) : item));
  if (sheet.id === from) return own.filter((item) => !moves(item));
  return arriving.filter(moves).map(moved).reduce((list, item) => [...list, withFreeId(item, list)], own);
}

function withFreeId<T extends { id?: string }>(item: T, taken: T[]): T {
  const { id } = item;
  if (!id || !taken.some((other) => other.id === id)) return item;
  return { ...item, id: nextObjectId(id.replace(/-?\d+$/, ""), taken as { id: string }[]) };
}

/** Merged cells the block lands on are split, so nothing pasted is out of sight. */
function mergesLeftAlone(sheet: Sheet, merges: Objects["merges"], { from, to, move, moves }: MovePlan): Objects["merges"] {
  if (sheet.id !== to) return merges;
  const target = shifted(move.source, move);
  return merges.filter((merge) => (from === to && moves(merge)) || !rangesIntersect(parseRangeRef(merge.ref)!, target));
}

function filterAfter(sheet: Sheet, { from, to, move, moves, arriving }: MovePlan): SheetFilter | undefined {
  if (!arriving.filter || !moves(arriving.filter)) return sheet.filter;
  if (sheet.id === to) return movedFilter(arriving.filter, move);
  return sheet.id === from ? undefined : sheet.filter;
}

function movedFilter(filter: SheetFilter, move: BlockMove): SheetFilter {
  const letter = (col: string) => columnLabel(columnIndex(col) + move.dCol);
  const criteria = Object.fromEntries(Object.entries(filter.criteria).map(([col, item]) => [letter(col), item]));
  return { ref: formatRangeRef(shifted(parseRangeRef(filter.ref)!, move)), criteria, ...(filter.sort ? { sort: { ...filter.sort, col: letter(filter.sort.col) } } : {}) };
}
