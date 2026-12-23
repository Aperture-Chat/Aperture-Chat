/** The sheet-level filter as an `<autoFilter>`. Excel does not re-run a
 * filter when it opens a file; it trusts the hidden flags on the rows, so the
 * rows the filter hides on screen (../filter.ts) are hidden in sheetData. A
 * filter on a table belongs inside the table's own part. */

import { columnIndex, parseRangeRef, type CellRange } from "../address";
import { BLANKS, conditionTest, filterValueLabel, listTest, operandNumber, shownText } from "../filter";
import { tableRanges } from "../recalc";
import type { CellOperator, SheetFilter, SheetFilterCriteria, TextOperator } from "../sheetModel";
import { overlapsAny, rangeText, type ExportContext, type SheetPlan } from "./context";
import { attrs } from "./xml";

export type FilterPlan = {
  range: CellRange;
  /** What goes inside the <autoFilter>. */
  body: string;
  hiddenRows: ReadonlySet<number>;
  /** The name of the table the filter belongs to, if any. */
  table: string | null;
};

type Condition = { op: CellOperator | TextOperator; value: string; value2?: string };

/** Excel writes between as two inclusive bounds that must both hold, and
 * notBetween as two exclusive ones either of which may. */
const OPERATORS: Partial<Record<CellOperator, string[]>> = {
  gt: ["greaterThan"],
  gte: ["greaterThanOrEqual"],
  lt: ["lessThan"],
  lte: ["lessThanOrEqual"],
  eq: ["equal"],
  neq: ["notEqual"],
  between: ["greaterThanOrEqual", "lessThanOrEqual"],
  notBetween: ["lessThan", "greaterThan"],
};

const WILDCARDS: Record<TextOperator, { operator: string; pattern: (text: string) => string }> = {
  contains: { operator: "equal", pattern: (text) => `*${text}*` },
  notContains: { operator: "notEqual", pattern: (text) => `*${text}*` },
  begins: { operator: "equal", pattern: (text) => `${text}*` },
  ends: { operator: "equal", pattern: (text) => `*${text}` },
};

const escapeWildcards = (text: string) => text.replace(/[*?~]/g, "~$&");

function customFiltersXml(filters: { operator: string; val: string }[], and = false): string {
  return `<customFilters${attrs({ and })}>${filters.map((filter) => `<customFilter${attrs(filter)}/>`).join("")}</customFilters>`;
}

function conditionXml(condition: Condition): string | null {
  if (!conditionTest(condition)) return null;
  const text = WILDCARDS[condition.op as TextOperator];
  if (text) return customFiltersXml([{ operator: text.operator, val: text.pattern(escapeWildcards(condition.value)) }]);
  const operands = [condition.value, condition.value2 ?? ""];
  const operators = OPERATORS[condition.op as CellOperator] ?? [];
  return customFiltersXml(operators.map((operator, index) => ({ operator, val: operandText(operands[index]) })), condition.op === "between");
}

/** "$1,200" is compared as 1200, which is how the file has to spell it. */
function operandText(operand: string): string {
  return String(operandNumber(operand) ?? operand);
}

const isBlank = (value: string) => value === "" || value === BLANKS;

/** A list of values, spelled the way the column's cells show them: Excel
 * matches a listed value against the shown text. A value no cell holds stays
 * in the list as it is. */
function valuesXml(ctx: ExportContext, plan: SheetPlan, range: CellRange, col: number, values: string[]): string {
  const passes = listTest(values);
  const texts = new Set<string>();
  const held = new Set<string>();
  const lastRow = Math.min(range.r2, ctx.engine.usedRange(plan.sheet.id)?.r2 ?? range.r1);
  for (let row = range.r1 + 1; row <= lastRow; row += 1) {
    const value = ctx.engine.value(plan.sheet.id, row, col);
    const shown = shownText(plan.sheet, row, col, value);
    if (!passes(value, shown)) continue;
    texts.add(shown);
    held.add(shown.toLowerCase()).add(filterValueLabel(value).toLowerCase());
  }
  for (const value of values) if (!held.has(value.toLowerCase())) texts.add(value);
  const blank = values.some(isBlank) ? ` blank="1"` : "";
  return `<filters${blank}>${Array.from(texts).filter((text) => !isBlank(text)).map((val) => `<filter${attrs({ val })}/>`).join("")}</filters>`;
}

/** One filterColumn holds one filter: a value list wins over a condition. */
function criteriaXml(ctx: ExportContext, plan: SheetPlan, range: CellRange, col: number, criteria: SheetFilterCriteria): string | null {
  if (criteria.values) return valuesXml(ctx, plan, range, col, criteria.values);
  return criteria.condition ? conditionXml(criteria.condition) : null;
}

function columnsXml(ctx: ExportContext, plan: SheetPlan, filter: SheetFilter, range: CellRange): string {
  const columns: { col: number; xml: string }[] = [];
  for (const [letter, criteria] of Object.entries(filter.criteria)) {
    const col = columnIndex(letter);
    if (col < range.c1 || col > range.c2) continue;
    const body = criteriaXml(ctx, plan, range, col, criteria);
    if (body) columns.push({ col, xml: `<filterColumn colId="${col - range.c1}">${body}</filterColumn>` });
    else ctx.log.add(`The filter on column ${letter} of ${plan.sheet.name} could not be exported.`);
  }
  return columns.sort((a, b) => a.col - b.col).map((column) => column.xml).join("");
}

function sortStateXml(filter: SheetFilter, range: CellRange): string {
  const { sort } = filter;
  if (!sort) return "";
  const col = columnIndex(sort.col);
  if (col < range.c1 || col > range.c2 || range.r2 <= range.r1) return "";
  const data = { ...range, r1: range.r1 + 1 };
  return `<sortState ref="${rangeText(data)}"><sortCondition${attrs({ descending: sort.desc, ref: rangeText({ ...data, c1: col, c2: col }) })}/></sortState>`;
}

/** The table a filter was set on (the one with the same header cells), and its rows without the totals. */
function filteredTable(range: CellRange, plan: SheetPlan): { name: string; range: CellRange } | null {
  const found = plan.tables.find(({ range: table }) => table.r1 === range.r1 && table.c1 === range.c1 && table.c2 === range.c2);
  const spec = found && plan.sheet.tables?.find((table) => table.name === found.name);
  const ranges = spec && tableRanges(spec);
  return ranges ? { name: spec.name, range: { ...ranges.all, r2: ranges.data.r2 } } : null;
}

export function planFilter(ctx: ExportContext, plan: SheetPlan): FilterPlan | null {
  const { filter } = plan.sheet;
  if (!filter) return null;
  const ref = parseRangeRef(filter.ref);
  if (!ref) return null;
  const table = filteredTable(ref, plan);
  const range = table?.range ?? ref;
  if (!table && overlapsAny(range, plan.tables)) {
    ctx.log.add(`The filter on ${plan.sheet.name} overlaps a table, which has its own filter, so it was left out.`);
    return null;
  }
  return {
    range,
    body: columnsXml(ctx, plan, filter, range) + sortStateXml(filter, range),
    hiddenRows: ctx.engine.filteredRows(plan.sheet.id),
    table: table?.name ?? null,
  };
}

export function autoFilterXml(range: CellRange, body: string): string {
  const ref = attrs({ ref: rangeText(range) });
  return body ? `<autoFilter${ref}>${body}</autoFilter>` : `<autoFilter${ref}/>`;
}
