/** The fill handle: extends a selection down, up, right, or left the way
 * Excel's AutoFill does. Numbers follow their linear trend, a single date
 * steps by a day (monthly or yearly when the examples do), "Item 3" counts
 * on, month and weekday names cycle, formulas shift their relative
 * references, and anything else repeats. Styles repeat with the pattern.
 * Rows hidden by a filter are stepped over: they neither shape the pattern
 * nor receive it. */

import { type CellRange, cellKey } from "./address";
import { shiftFormula } from "./formula/references";
import { dateToSerial, serialToDate } from "./formula/values";
import { isDateFormat } from "./numberFormat";
import { getCell, updateSheet, writeCells } from "./sheetOps";
import type { Sheet, SheetCell, Workbook } from "./sheetModel";
import { NO_ROWS, type SkippedRows, visibleRows } from "./visibleRows";

export type FillDirection = "down" | "up" | "right" | "left";

const MONTHS_SHORT = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTHS_LONG = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const DAYS_SHORT = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAYS_LONG = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const CYCLES = [MONTHS_LONG, MONTHS_SHORT, DAYS_LONG, DAYS_SHORT];

function matchCase(template: string, word: string): string {
  if (template === template.toUpperCase()) return word.toUpperCase();
  if (template[0] === template[0].toUpperCase()) return word[0].toUpperCase() + word.slice(1);
  return word;
}

function cycleIndex(text: string): { cycle: string[]; index: number } | null {
  const lower = text.trim().toLowerCase();
  for (const cycle of CYCLES) {
    const index = cycle.indexOf(lower);
    if (index >= 0) return { cycle, index };
  }
  return null;
}

const QUARTER = /^(Q|Qtr\s?|Quarter\s)([1-4])$/i;
const TRAILING_NUMBER = /^(.*?)(\d+)$/;

/** The cell `step` places past the source, which lands on row or column `at`. */
type Generator = (step: number, at: number) => SheetCell;
/** Shifts a formula by how far its copy lands from the cell at `index` of the source. */
type Shift = (cell: SheetCell, index: number, at: number) => SheetCell;
/** A source cell holding a typed value (no formula). */
type LiteralCell = SheetCell & { v: string | number | boolean };
/** Writes a generated value into the source cell the pattern lines up with. */
type ValueWriter = (value: string | number, index: number) => SheetCell;

/** Builds a generator for one line of source cells (in fill order). `step` is
 * 1 for the first cell past the source, 2 for the next, and so on. */
function seriesFor(cells: (SheetCell | undefined)[], shift: Shift): Generator {
  const repeat = repeatSeries(cells, shift);
  if (!cells.every((cell): cell is LiteralCell => cell !== undefined && cell.f === undefined && cell.v !== undefined)) return repeat;
  const values = cells.map((cell) => cell.v);
  const withValue = valueWriter(cells);
  if (values.every((value): value is number => typeof value === "number")) return numberSeries(cells, values, withValue) ?? repeat;
  if (values.every((value): value is string => typeof value === "string")) return textSeries(values, withValue) ?? repeat;
  return repeat;
}

/** Repeats the source cells in order, shifting formulas by how far each copy lands. */
function repeatSeries(cells: (SheetCell | undefined)[], shift: Shift): Generator {
  const n = cells.length;
  return (step, at) => {
    const index = (n + step - 1) % n;
    const cell = cells[index];
    return cell ? shift(cell, index, at) : {};
  };
}

function shiftedCopy(cell: SheetCell, dRow: number, dCol: number): SheetCell {
  return cell.f ? { ...cell, f: shiftFormula(cell.f, dRow, dCol) } : { ...cell };
}

function valueWriter(cells: LiteralCell[]): ValueWriter {
  const n = cells.length;
  const style = cells[n - 1].s;
  return (value, index) => {
    const template = cells[(index + n) % n];
    return { ...template, v: value, ...(template.s ?? style ? { s: template.s ?? style } : {}) };
  };
}

function numberSeries(cells: LiteralCell[], numbers: number[], withValue: ValueWriter): Generator | null {
  if (isDateFormat(cells[0].s?.format)) return dateSeries(numbers, withValue);
  if (numbers.length === 1) return null;
  return trendSeries(numbers, withValue);
}

/** Dates step by month or year when the examples share a day of the month, else by days. */
function dateSeries(numbers: number[], withValue: ValueWriter): Generator {
  const n = numbers.length;
  const parts = numbers.map((serial) => serialToDate(serial));
  const stepMonths = monthStep(parts);
  if (stepMonths !== null) return monthSeries(parts, numbers, stepMonths, withValue);
  const stepDays = n >= 2 ? numbers[n - 1] - numbers[n - 2] : 1;
  return (step) => withValue(numbers[n - 1] + stepDays * step, n - 1 + step);
}

type DateParts = ReturnType<typeof serialToDate>;

/** Months between the first two examples when they step by whole months or years; null otherwise. */
function monthStep(parts: DateParts[]): number | null {
  if (parts.length < 2) return null;
  const yearly = parts.every((part) => part.day === parts[0].day && part.month === parts[0].month);
  const years = (parts[1].year - parts[0].year) * 12;
  if (yearly) return years;
  const monthly = parts.every((part) => part.day === parts[0].day) && parts.some((part, i) => i > 0 && part.month !== parts[i - 1].month);
  return monthly ? years + parts[1].month - parts[0].month : null;
}

/** Steps whole months from the last example, keeping its day (clamped to short months) and time. */
function monthSeries(parts: DateParts[], numbers: number[], stepMonths: number, withValue: ValueWriter): Generator {
  const n = parts.length;
  const last = parts[n - 1];
  return (step) => {
    const total = last.month - 1 + stepMonths * step;
    const year = last.year + Math.floor(total / 12);
    const month = ((total % 12) + 12) % 12 + 1;
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return withValue(dateToSerial(year, month, Math.min(last.day, daysInMonth)) + (numbers[n - 1] % 1), n - 1 + step);
  };
}

/** Least-squares trend, as Excel's AutoFill uses for 2+ numbers. */
function trendSeries(numbers: number[], withValue: ValueWriter): Generator {
  const n = numbers.length;
  const meanX = (n - 1) / 2;
  const meanY = numbers.reduce((total, item) => total + item, 0) / n;
  let num = 0;
  let den = 0;
  numbers.forEach((y, x) => { num += (x - meanX) * (y - meanY); den += (x - meanX) ** 2; });
  const slope = den ? num / den : 0;
  const intercept = meanY - slope * meanX;
  return (step) => withValue(Number((intercept + slope * (n - 1 + step)).toPrecision(15)), n - 1 + step);
}

function textSeries(texts: string[], withValue: ValueWriter): Generator | null {
  return cycleSeries(texts, withValue) ?? quarterSeries(texts, withValue) ?? numberedSeries(texts, withValue);
}

/** Month or weekday names from one cycle, stepping by the gap between the last two. */
function cycleSeries(texts: string[], withValue: ValueWriter): Generator | null {
  const n = texts.length;
  const cycles = texts.map(cycleIndex);
  if (!cycles.every((item) => item && item.cycle === cycles[0]!.cycle)) return null;
  const indexes = cycles.map((item) => item!.index);
  const cycle = cycles[0]!.cycle;
  const size = cycle.length;
  const stepSize = n >= 2 ? (((indexes[n - 1] - indexes[n - 2]) % size) + size) % size || 1 : 1;
  return (step) => withValue(matchCase(texts[n - 1], cycle[(indexes[n - 1] + stepSize * step) % size]), n - 1 + step);
}

function quarterSeries(texts: string[], withValue: ValueWriter): Generator | null {
  const quarters = texts.map((text) => QUARTER.exec(text.trim()));
  if (!quarters.every(Boolean)) return null;
  const last = quarters[texts.length - 1]!;
  return (step) => withValue(`${last[1]}${((Number(last[2]) - 1 + step) % 4) + 1}`, texts.length - 1 + step);
}

/** "Item 3" counts on by the last gap, keeping zero padding and never going below 0. */
function numberedSeries(texts: string[], withValue: ValueWriter): Generator | null {
  const n = texts.length;
  const numbered = texts.map((text) => TRAILING_NUMBER.exec(text));
  if (!numbered.every(Boolean) || !numbered.every((match) => match![1] === numbered[0]![1])) return null;
  const counts = numbered.map((match) => Number(match![2]));
  const stepSize = n >= 2 ? counts[n - 1] - counts[n - 2] : 1;
  const digits = numbered[n - 1]![2];
  return (step) => {
    const next = Math.max(0, counts[n - 1] + stepSize * step);
    const shown = digits.startsWith("0") ? String(next).padStart(digits.length, "0") : String(next);
    return withValue(`${numbered[0]![1]}${shown}`, n - 1 + step);
  };
}

/** Extends `source` to cover `target` (which must contain it and differ along
 * one axis). Returns the new workbook. */
export function fillRange(workbook: Workbook, sheetId: string, source: CellRange, target: CellRange, skip: SkippedRows = NO_ROWS): Workbook {
  const direction: FillDirection | null =
    target.r2 > source.r2 ? "down" : target.r1 < source.r1 ? "up" : target.c2 > source.c2 ? "right" : target.c1 < source.c1 ? "left" : null;
  if (!direction) return workbook;
  return updateSheet(workbook, sheetId, (sheet) => fillSheet(sheet, fillPlan(source, target, direction, skip)));
}

/** What a fill reads and writes, as row or column numbers in fill order. */
type FillPlan = {
  /** The fill runs along columns (down, up) rather than rows (right, left). */
  vertical: boolean;
  /** The columns (or rows) filled one by one. */
  lines: number[];
  from: number[];
  to: number[];
};

function fillPlan(source: CellRange, target: CellRange, direction: FillDirection, skip: SkippedRows): FillPlan {
  const rows = (r1: number, r2: number) => visibleRows({ r1, r2 }, skip);
  const cols = (from: number, to: number) => visibleRows({ r1: from, r2: to }, NO_ROWS);
  switch (direction) {
    case "down":
      return { vertical: true, lines: cols(source.c1, source.c2), from: rows(source.r1, source.r2), to: rows(source.r2 + 1, target.r2) };
    case "up":
      return { vertical: true, lines: cols(source.c1, source.c2), from: rows(source.r1, source.r2).reverse(), to: rows(target.r1, source.r1 - 1).reverse() };
    case "right":
      return { vertical: false, lines: rows(source.r1, source.r2), from: cols(source.c1, source.c2), to: cols(source.c2 + 1, target.c2) };
    case "left":
      return { vertical: false, lines: rows(source.r1, source.r2), from: cols(source.c1, source.c2).reverse(), to: cols(target.c1, source.c1 - 1).reverse() };
  }
}

function fillSheet(sheet: Sheet, plan: FillPlan): Sheet {
  if (!plan.from.length) return sheet;
  const updates: { row: number; col: number; cell: SheetCell | null }[] = [];
  const point = (line: number, at: number) => (plan.vertical ? { row: at, col: line } : { row: line, col: at });
  const shift: Shift = (cell, index, at) => {
    const distance = at - plan.from[index];
    return plan.vertical ? shiftedCopy(cell, distance, 0) : shiftedCopy(cell, 0, distance);
  };
  for (const line of plan.lines) {
    const generate = seriesFor(plan.from.map((at) => { const { row, col } = point(line, at); return getCell(sheet, row, col); }), shift);
    plan.to.forEach((at, index) => {
      const cell = generate(index + 1, at);
      updates.push({ ...point(line, at), cell: Object.keys(cell).length ? cell : null });
    });
  }
  return writeCells(sheet, updates);
}

/** Ctrl+D / Ctrl+R: copy the first row (or column) of a range into the rest. */
export function fillFromEdge(workbook: Workbook, sheetId: string, range: CellRange, axis: "down" | "right", skip: SkippedRows = NO_ROWS): Workbook {
  return updateSheet(workbook, sheetId, (sheet) => {
    const updates: { row: number; col: number; cell: SheetCell | null }[] = [];
    const rows = visibleRows(range, skip);
    for (const row of rows) {
      for (let col = range.c1; col <= range.c2; col += 1) {
        const fromRow = axis === "down" ? rows[0] : row;
        const fromCol = axis === "right" ? range.c1 : col;
        if (row === fromRow && col === fromCol) continue;
        const cell = sheet.cells[cellKey(fromRow, fromCol)];
        updates.push({ row, col, cell: cell ? shiftedCopy(cell, row - fromRow, col - fromCol) : null });
      }
    }
    return writeCells(sheet, updates);
  });
}
