/** Bar and line chart editing: each column (an x-axis category) is a row
 * carrying its value in every series, so moving or removing a column keeps
 * its bars and points with it. */

import {
  headerIndex,
  numberText,
  oneLine,
  sourceLines,
  swap,
  type DiagramOutline,
  type OutlineEdit,
  type OutlineFamily,
  type OutlineRow,
} from "./diagramOutlineTypes";

const HEADER = /^\s*xychart(?:-beta)?\b/i;
const TITLE = /^(\s*title\s+)(.*?)\s*$/i;
const X_AXIS = /^(\s*x-axis\b[^[]*\[)(.*)(\]\s*)$/i;
const SERIES = /^(\s*(bar|line)\b[^[]*\[)(.*)(\]\s*)$/i;

type Chart = {
  lines: string[];
  title: { index: number; text: string } | null;
  axis: { index: number; names: string[] } | null;
  series: Array<{ index: number; kind: string; values: string[] }>;
};

/** Comma-separated list entries, commas inside quotes kept. */
function listItems(text: string): string[] {
  const items = text.match(/"[^"]*"|[^,]+/g) ?? [];
  return items.map((item) => item.trim().replace(/^"(.*)"$/, "$1")).filter((item) => item !== "");
}

function parse(source: string): Chart | null {
  const lines = sourceLines(source);
  const header = headerIndex(lines);
  if (header < 0 || !HEADER.test(lines[header])) return null;
  const chart: Chart = { lines, title: null, axis: null, series: [] };
  lines.forEach((line, index) => {
    if (index <= header) return;
    const title = TITLE.exec(line);
    if (title) chart.title = { index, text: title[2].replace(/^"(.*)"$/, "$1") };
    const axis = X_AXIS.exec(line);
    if (axis) chart.axis = { index, names: listItems(axis[2]) };
    const series = SERIES.exec(line);
    if (series) chart.series.push({ index, kind: series[2].toLowerCase(), values: listItems(series[3]) });
  });
  return chart;
}

function seriesLabel(chart: Chart, at: number): string {
  const { kind } = chart.series[at];
  const name = kind === "bar" ? "Bar" : "Line";
  const same = chart.series.filter((series) => series.kind === kind);
  return same.length > 1 ? `${name} ${same.indexOf(chart.series[at]) + 1}` : name;
}

function rowsFor(chart: Chart): OutlineRow[] {
  const rows: OutlineRow[] = [];
  if (chart.title) {
    rows.push({
      key: "title",
      kind: "Title",
      depth: 0,
      fields: [{ name: "text", label: "Title", value: chart.title.text }],
      canMoveUp: false,
      canMoveDown: false,
      canRemove: false,
    });
  }
  const names = chart.axis?.names ?? [];
  names.forEach((name, column) => {
    rows.push({
      key: `c${column}`,
      kind: "Column",
      depth: 0,
      fields: [
        { name: "name", label: "Column", value: name },
        ...chart.series.map((series, at) => ({
          name: `series-${at}`,
          label: seriesLabel(chart, at),
          value: series.values[column] ?? "",
          numeric: true,
        })),
      ],
      canMoveUp: column > 0,
      canMoveDown: column < names.length - 1,
      canRemove: names.length > 1,
      add: { kind: "column", label: "Add a column after this one" },
    });
  });
  return rows;
}

function serialize(chart: Chart): string {
  const lines = [...chart.lines];
  if (chart.title) lines[chart.title.index] = lines[chart.title.index].replace(TITLE, (_, head) => `${head}"${chart.title!.text}"`);
  if (chart.axis) {
    const names = chart.axis.names.map((name) => `"${name}"`).join(", ");
    lines[chart.axis.index] = lines[chart.axis.index].replace(X_AXIS, (_, head, __, tail) => `${head}${names}${tail}`);
  }
  for (const series of chart.series) {
    lines[series.index] = lines[series.index].replace(SERIES, (_, head, __, ___, tail) => `${head}${series.values.join(", ")}${tail}`);
  }
  return lines.join("\n");
}

function columnOf(key: string): number | null {
  const match = /^c(\d+)$/.exec(key);
  return match ? Number(match[1]) : null;
}

/** The same list change, made to the column names and every series. */
function eachList(chart: Chart, change: (list: string[], filler: string) => void): void {
  if (chart.axis) change(chart.axis.names, "New");
  for (const series of chart.series) change(series.values, "0");
}

function set(chart: Chart, key: string, field: string, value: string): boolean {
  if (key === "title" && chart.title) {
    chart.title.text = oneLine(value).replace(/"/g, "'").trim();
    return true;
  }
  const column = columnOf(key);
  if (column === null || !chart.axis || column >= chart.axis.names.length) return false;
  if (field === "name") {
    chart.axis.names[column] = oneLine(value).replace(/"/g, "'").trim() || "…";
    return true;
  }
  const series = chart.series[Number(field.replace("series-", ""))];
  if (!series) return false;
  series.values[column] = numberText(value);
  return true;
}

/** The column an edit acts on, when the chart has it; an add with no row
 * goes after the last. */
function editColumn(names: string[], edit: Exclude<OutlineEdit, { type: "set" }>): number | null {
  if (edit.type === "add" && edit.key === undefined) return names.length - 1;
  const column = columnOf(edit.key ?? "");
  return column !== null && column < names.length ? column : null;
}

function reshape(chart: Chart & { axis: NonNullable<Chart["axis"]> }, edit: Exclude<OutlineEdit, { type: "set" }>, column: number): boolean {
  if (edit.type === "move") {
    if (chart.axis.names[column + edit.direction] === undefined) return false;
    eachList(chart, (list) => swap(list, column, column + edit.direction));
  } else if (edit.type === "remove") {
    if (chart.axis.names.length < 2) return false;
    eachList(chart, (list) => list.splice(column, 1));
  } else {
    eachList(chart, (list, filler) => list.splice(column + 1, 0, filler));
  }
  return true;
}

function change(chart: Chart, edit: OutlineEdit): boolean {
  if (edit.type === "set") return set(chart, edit.key, edit.field, edit.value);
  const axis = chart.axis;
  const column = axis ? editColumn(axis.names, edit) : null;
  if (!axis || column === null) return false;
  return reshape({ ...chart, axis }, edit, column);
}

export const xyOutline: OutlineFamily = {
  header: HEADER,
  outline(source: string): DiagramOutline | null {
    const chart = parse(source);
    if (!chart || (!chart.title && !chart.axis)) return null;
    return {
      noun: "Columns",
      hint: "Rename the title and columns, change values, move columns left or right, add new ones, or remove them.",
      rows: rowsFor(chart),
      adds: chart.axis ? [{ kind: "column", label: "Add column" }] : [],
    };
  },
  apply(source: string, edit: OutlineEdit): string {
    const chart = parse(source);
    if (!chart || !change(chart, edit)) return source;
    return serialize(chart);
  },
};
