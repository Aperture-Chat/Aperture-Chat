/** Which rows a sheet's filter hides, by Excel's matching rules. The grid,
 * SUBTOTAL and AGGREGATE, and the .xlsx export all ask here, so they agree on
 * what is on screen. */

import { type CellRange, columnIndex, columnLabel, parseRangeRef } from "./address";
import { type Scalar, compareScalars, isError, parseDateText, parseNumericText } from "./formula/values";
import { formatCellValue } from "./numberFormat";
import type { CellOperator, Sheet, SheetFilter, SheetFilterCriteria, TextOperator } from "./sheetModel";
import { effectiveStyle } from "./sheetOps";

/** How empty cells are listed in the filter menu. */
export const BLANKS = "(Blanks)";

export function filterValueLabel(value: Scalar): string {
  if (value === null || value === "") return BLANKS;
  if (isError(value)) return value.code;
  return String(value);
}

/** The filter's own columns that carry a condition or a list of values. */
export function filteredColumns(filter: SheetFilter, range: CellRange): number[] {
  return Object.keys(filter.criteria).map(columnIndex).filter((col) => col >= range.c1 && col <= range.c2);
}

/** The rows (0-based) the sheet's filter hides, looking no further down than `lastRow`. */
export function rowsHiddenByFilter(sheet: Sheet, lastRow: number, valueAt: (row: number, col: number) => Scalar): Set<number> {
  const hidden = new Set<number>();
  const range = sheet.filter && parseRangeRef(sheet.filter.ref);
  if (!sheet.filter || !range) return hidden;
  const { criteria } = sheet.filter;
  const checks = filteredColumns(sheet.filter, range).map((col) => ({ col, passes: criteriaTest(criteria[columnLabel(col)]) }));
  for (let row = range.r1 + 1; row <= Math.min(range.r2, lastRow); row += 1) {
    if (!checks.every(({ col, passes }) => passes(valueAt(row, col), shownText(sheet, row, col, valueAt(row, col))))) hidden.add(row);
  }
  return hidden;
}

export function shownText(sheet: Sheet, row: number, col: number, value: Scalar): string {
  return value === null ? "" : formatCellValue(value, effectiveStyle(sheet, row, col)?.format).text;
}

/** Whether a cell, by its value and the text it shows, passes a column's filter. */
export type FilterTest = (value: Scalar, shown: string) => boolean;

function criteriaTest(criteria: SheetFilterCriteria): FilterTest {
  const listed = criteria.values ? listTest(criteria.values) : null;
  const condition = criteria.condition ? conditionTest(criteria.condition) : null;
  return (value, shown) => (listed?.(value, shown) ?? true) && (condition?.(value, shown) ?? true);
}

/** The list may name a cell by its plain value, as the filter menu does, or by the text it shows, as Excel's files do. */
export function listTest(values: string[]): FilterTest {
  const allowed = new Set(values.map((item) => (item.trim() || BLANKS).toLowerCase()));
  return (value, shown) => allowed.has(filterValueLabel(value).trim().toLowerCase()) || allowed.has((shown.trim() || BLANKS).toLowerCase());
}

/** Whether the order of a value against the operand meets each comparison. */
const COMPARISONS = new Map<CellOperator, (order: number) => boolean>([
  ["gt", (order) => order > 0],
  ["gte", (order) => order >= 0],
  ["lt", (order) => order < 0],
  ["lte", (order) => order <= 0],
  ["eq", (order) => order === 0],
  ["neq", (order) => order !== 0],
]);

const TEXT_TESTS = new Map<string, (shown: string, needle: string) => boolean>([
  ["contains", (shown, needle) => shown.includes(needle)],
  ["notContains", (shown, needle) => !shown.includes(needle)],
  ["begins", (shown, needle) => shown.startsWith(needle)],
  ["ends", (shown, needle) => shown.endsWith(needle)],
]);

type Condition = { op: CellOperator | TextOperator; value: string; value2?: string };

/** The test for a condition; null for a between that has no upper bound yet. */
export function conditionTest({ op, value: operand, value2 }: Condition): FilterTest | null {
  const text = TEXT_TESTS.get(op);
  if (text) return (_, shown) => text(shown.toLowerCase(), operand.toLowerCase());
  if (op !== "between" && op !== "notBetween") return comparisonTest(op as CellOperator, operand);
  if (value2 === undefined) return null;
  const inside = [comparisonTest("gte", operand), comparisonTest("lte", value2)];
  const outside = [comparisonTest("lt", operand), comparisonTest("gt", value2)];
  return op === "between" ? (value, shown) => inside.every((test) => test(value, shown)) : (value, shown) => outside.some((test) => test(value, shown));
}

/** The number a condition is typed as ("$1,200", "15%", a date), or null for text. */
export function operandNumber(operand: string): number | null {
  return parseNumericText(operand) ?? parseDateText(operand);
}

/** Excel compares a numeric operand with numbers only (text passes only "not
 * equal"); a text operand compares with the shown text, ignoring case. */
function comparisonTest(op: CellOperator, operand: string): FilterTest {
  const holds = COMPARISONS.get(op)!;
  const number = operandNumber(operand);
  if (number === null) return (_, shown) => holds(shown.toLowerCase().localeCompare(operand.toLowerCase()));
  return (value) => (typeof value === "number" ? holds(compareScalars(value, number)) : op === "neq");
}
