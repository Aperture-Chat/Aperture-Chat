/** Copy, cut, and paste for the spreadsheet editor.
 *
 * Copies carry two forms: the workbook's own cells (formulas, styles, notes)
 * for pasting inside Aperture, and plain TSV + an HTML table for pasting into
 * Excel, Google Sheets, Word, or email. Pastes from outside read the HTML
 * table Excel and Sheets put on the clipboard, falling back to TSV text.
 */

import { type CellPoint, type CellRange, cellKey, rangeContains } from "./address";
import type { WorkbookFollower } from "./followWorkbook";
import { type BlockMove, adjustFormulaForBlockMove, shiftFormula } from "./formula/references";
import { escapeHtml } from "./html";
import { followCutCells } from "./moveObjects";
import { type Scalar, isError } from "./formula/values";
import { formatCellValue } from "./numberFormat";
import { cellFromInput, effectiveStyle, getCell, updateSheet, writeCells } from "./sheetOps";
import { type CellStyle, type Sheet, type SheetCell, type Workbook, isHexColor } from "./sheetModel";
import { NO_ROWS, type SkippedRows, rowsFrom, visibleRows } from "./visibleRows";

export type ClipBlock = {
  rows: number;
  cols: number;
  cells: (SheetCell | null)[][];
  /** Computed values at copy time, for "paste values" of formula cells. */
  values?: Scalar[][];
  /** Where the block was copied from, so formulas shift relative to it. */
  origin: { sheetId: string; range: CellRange } | null;
  /** The sheet row each block row came from, when hidden rows were left out. */
  originRows?: number[];
  /** The text put on the system clipboard with this copy: pasting that text is pasting this block. */
  text?: string;
  cut: boolean;
};

export type PasteMode = "all" | "values" | "formats" | "formulas" | "transpose";

export function copyBlock(sheet: Sheet, range: CellRange, cut = false, valueOf?: (row: number, col: number) => Scalar, skip: SkippedRows = NO_ROWS): ClipBlock {
  const cells: (SheetCell | null)[][] = [];
  const values: Scalar[][] = [];
  const originRows = visibleRows(range, skip);
  for (const row of originRows) {
    const line: (SheetCell | null)[] = [];
    const valueLine: Scalar[] = [];
    for (let col = range.c1; col <= range.c2; col += 1) {
      const cell = getCell(sheet, row, col);
      line.push(cell ? structuredClone(cell) : null);
      valueLine.push(valueOf ? valueOf(row, col) : (cell?.v ?? null));
    }
    cells.push(line);
    values.push(valueLine);
  }
  return { rows: originRows.length, cols: range.c2 - range.c1 + 1, cells, values, origin: { sheetId: sheet.id, range }, originRows, cut };
}

/** The block after a colleague changed the workbook: it still pastes what was
 * copied, with formulas in step with the rows and columns they moved. Null
 * when they put a column into the copied cells, which then no longer line up. */
export function followedBlock(block: ClipBlock, follow: WorkbookFollower): ClipBlock | null {
  if (!block.origin) return block;
  const { sheetId, range: old } = block.origin;
  const range = follow.range(sheetId, old);
  if (!block.cut && range.c2 - range.c1 !== old.c2 - old.c1) return null;
  return {
    ...block,
    origin: { sheetId, range },
    originRows: block.originRows?.map((row) => follow.cell(sheetId, { row, col: old.c1 }).row),
    cells: block.cells.map((line) => line.map((cell) => (cell?.f ? { ...cell, f: follow.formula(sheetId, cell.f) } : cell))),
  };
}

/** The text and HTML of a copied block as its cells show, for the system clipboard. */
export function clipContents(sheet: Sheet, block: ClipBlock): { text: string; html: string } {
  const at = (r: number, c: number) => originPoint(block, r, c)!;
  const styles = block.cells.map((line, r) => line.map((_, c) => effectiveStyle(sheet, at(r, c).row, at(r, c).col)));
  const texts = block.cells.map((line, r) => line.map((_, c) => formatCellValue(block.values?.[r]?.[c] ?? null, styles[r][c]?.format).text));
  return { text: blockToTsv(texts), html: blockToHtml(texts, styles) };
}

/** Whether clipboard text is what this block's copy put there, allowing for the line endings a browser or system may change. */
export function isTextOf(block: ClipBlock, text: string): boolean {
  const plain = (value: string) => value.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  return block.text !== undefined && plain(block.text) === plain(text);
}

/** TSV of the displayed text, the format every spreadsheet app pastes. */
export function blockToTsv(texts: string[][]): string {
  return texts
    .map((line) => line.map((text) => (/[\t\n\r"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text)).join("\t"))
    .join("\r\n");
}

function styleCss(style: CellStyle | undefined): string {
  if (!style) return "";
  return [...emphasisCss(style), ...colorAndLayoutCss(style)].join(";");
}

function emphasisCss(style: CellStyle): string[] {
  const parts: string[] = [];
  if (style.bold) parts.push("font-weight:700");
  if (style.italic) parts.push("font-style:italic");
  const decorations = [style.underline && "underline", style.strike && "line-through"].filter(Boolean);
  if (decorations.length) parts.push(`text-decoration:${decorations.join(" ")}`);
  return parts;
}

function colorAndLayoutCss(style: CellStyle): string[] {
  const parts: string[] = [];
  if (style.color) parts.push(`color:${style.color}`);
  if (style.fill) parts.push(`background:${style.fill}`);
  if (style.align) parts.push(`text-align:${style.align}`);
  if (style.size) parts.push(`font-size:${style.size}pt`);
  return parts;
}

/** An HTML table with the visible formatting, for rich pastes elsewhere. */
export function blockToHtml(texts: string[][], styles: (CellStyle | undefined)[][]): string {
  const rows = texts.map((line, r) => `<tr>${line.map((text, c) => {
    const css = styleCss(styles[r]?.[c]);
    return `<td${css ? ` style="${css}"` : ""}>${escapeHtml(text)}</td>`;
  }).join("")}</tr>`);
  return `<table><tbody>${rows.join("")}</tbody></table>`;
}

type TsvState = { rows: string[][]; row: string[]; field: string; quoted: boolean };

/** Parses TSV text (quoted fields may hold tabs and newlines). */
export function parseTsv(text: string): string[][] {
  const state: TsvState = { rows: [], row: [], field: "", quoted: false };
  const body = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  for (let index = 0; index < body.length; index += 1) {
    if (state.quoted) index = readQuotedChar(state, body, index);
    else readPlainChar(state, body[index]);
  }
  endTsvRow(state);
  return state.rows;
}

/** Inside quotes, "" is one quote and a lone " closes the field; returns the last index read. */
function readQuotedChar(state: TsvState, body: string, index: number): number {
  const ch = body[index];
  if (ch !== '"') state.field += ch;
  else if (body[index + 1] === '"') {
    state.field += '"';
    return index + 1;
  } else state.quoted = false;
  return index;
}

function readPlainChar(state: TsvState, ch: string): void {
  if (ch === '"' && state.field === "") state.quoted = true;
  else if (ch === "\t") endTsvField(state);
  else if (ch === "\n") endTsvRow(state);
  else state.field += ch;
}

function endTsvField(state: TsvState): void {
  state.row.push(state.field);
  state.field = "";
}

function endTsvRow(state: TsvState): void {
  endTsvField(state);
  state.rows.push(state.row);
  state.row = [];
}

function cssColor(value: string | null): string | undefined {
  if (!value) return undefined;
  const hex = value.trim().toLowerCase();
  if (isHexColor(hex)) return hex;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(hex);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
  const rgb = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/i.exec(hex);
  if (!rgb) return undefined;
  return `#${[rgb[1], rgb[2], rgb[3]].map((part) => Number(part).toString(16).padStart(2, "0")).join("")}`;
}

/** Reads the first HTML table on the clipboard (Excel, Sheets, Word, web). */
export function parseHtmlTable(html: string): { texts: string[][]; styles: (CellStyle | undefined)[][] } | null {
  if (typeof DOMParser === "undefined" || !/<table/i.test(html)) return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const table = doc.querySelector("table");
  if (!table) return null;
  const texts: string[][] = [];
  const styles: (CellStyle | undefined)[][] = [];
  for (const tr of Array.from(table.querySelectorAll("tr"))) {
    const line = htmlRow(tr);
    texts.push(line.texts);
    styles.push(line.styles);
  }
  return texts.length ? { texts, styles } : null;
}

/** One table row; a cell spanning columns is followed by blanks for the columns it covers. */
function htmlRow(tr: Element): { texts: string[]; styles: (CellStyle | undefined)[] } {
  const texts: string[] = [];
  const styles: (CellStyle | undefined)[] = [];
  for (const td of Array.from(tr.querySelectorAll("td,th"))) {
    const element = td as HTMLElement;
    texts.push(htmlCellText(element));
    styles.push(htmlCellStyle(element));
    const span = Math.max(1, Number(td.getAttribute("colspan") ?? 1));
    for (let extra = 1; extra < span && extra < 50; extra += 1) {
      texts.push("");
      styles.push(undefined);
    }
  }
  return { texts, styles };
}

function htmlCellText(element: HTMLElement): string {
  return (element.innerText ?? element.textContent ?? "").replace(/ /g, " ").trim();
}

function htmlCellStyle(element: HTMLElement): CellStyle | undefined {
  const css = element.style;
  const style: CellStyle = {
    ...(htmlCellBold(element) ? { bold: true } : {}),
    ...(css.fontStyle === "italic" || element.querySelector("i,em") ? { italic: true } : {}),
    ...htmlCellColors(css),
  };
  return Object.keys(style).length ? style : undefined;
}

function htmlCellBold(element: HTMLElement): boolean {
  const weight = element.style.fontWeight;
  return weight === "bold" || Number(weight) >= 600 || element.tagName === "TH" || Boolean(element.querySelector("b,strong"));
}

/** Text and fill colors, leaving out the black text and white fill every cell has by default. */
function htmlCellColors(css: CSSStyleDeclaration): CellStyle {
  const color = cssColor(css.color);
  const fill = cssColor(css.backgroundColor || css.background);
  return { ...(color && color !== "#000000" ? { color } : {}), ...(fill && fill !== "#ffffff" ? { fill } : {}) };
}

/** A clip block from text that came from outside the workbook. */
export function externalBlock(texts: string[][], styles?: (CellStyle | undefined)[][]): ClipBlock {
  const cols = Math.max(1, ...texts.map((line) => line.length));
  const cells = texts.map((line, r) => Array.from({ length: cols }, (_, c) => {
    const cell = cellFromInput(styles?.[r]?.[c] ? { s: styles[r][c] } : undefined, line[c] ?? "");
    return cell;
  }));
  return { rows: texts.length, cols, cells, origin: null, cut: false };
}

function transposeBlock(block: ClipBlock): ClipBlock {
  const cells = Array.from({ length: block.cols }, (_, c) => Array.from({ length: block.rows }, (_, r) => block.cells[r][c]));
  const values = block.values && Array.from({ length: block.cols }, (_, c) => Array.from({ length: block.rows }, (_, r) => block.values![r][c]));
  return { ...block, rows: block.cols, cols: block.rows, cells, values, origin: null };
}

type CellUpdate = { row: number; col: number; cell: SheetCell | null };
/** Where one block cell lands, and its value at copy time. */
type Landing = { row: number; col: number; computed: Scalar };

/** A selection that is a whole multiple of the block repeats it; anything else pastes it once. */
function tileCount(selected: number, size: number): number {
  return selected % size === 0 ? selected / size : 1;
}

/** Pastes a block with its top-left at (row, col). A selection that is an
 * exact multiple of the block tiles it, as Excel does. Rows hidden by a filter
 * are stepped over, so nothing out of sight is overwritten. Returns the range
 * that was written. */
export function pasteBlock(
  workbook: Workbook,
  sheetId: string,
  at: CellRange,
  block: ClipBlock,
  mode: PasteMode = "all",
  skip: SkippedRows = NO_ROWS,
): { workbook: Workbook; range: CellRange } {
  const move = blockMove(workbook, sheetId, at, block, mode);
  const source = move ? movedCells(workbook, block.origin!, move) : mode === "transpose" ? transposeBlock(block) : block;
  // A move lands once, at the top-left of the selection; a copy tiles to fill it.
  const tileRows = move ? 1 : tileCount(visibleRows(at, skip).length, source.rows);
  const tileCols = move ? 1 : tileCount(at.c2 - at.c1 + 1, source.cols);
  const rows = rowsFrom(at.r1, source.rows * tileRows, move ? NO_ROWS : skip);
  const range = { r1: rows[0], c1: at.c1, r2: rows[rows.length - 1], c2: at.c1 + source.cols * tileCols - 1 };
  const moved = move ? moveOutOfOrigin(workbook, block.origin!, move) : workbook;
  const next = updateSheet(moved, sheetId, (sheet) => {
    const updates: CellUpdate[] = [];
    for (let tr = 0; tr < tileRows; tr += 1) {
      for (let tc = 0; tc < tileCols; tc += 1) {
        tileUpdates(updates, sheet, source, { rows: rows.slice(tr * source.rows, (tr + 1) * source.rows), col: range.c1 + tc * source.cols }, mode, block.cut);
      }
    }
    return writeCells(sheet, updates);
  });
  return { workbook: next, range };
}

/** Cut + paste of everything is a move (Excel's); pasting a cut block as
 * values, formats, or transposed copies it instead. */
function blockMove(workbook: Workbook, sheetId: string, at: CellRange, block: ClipBlock, mode: PasteMode): BlockMove | null {
  const origin = block.origin;
  if (!block.cut || !origin || mode !== "all") return null;
  const from = workbook.sheets.find((sheet) => sheet.id === origin.sheetId);
  const to = workbook.sheets.find((sheet) => sheet.id === sheetId);
  if (!from || !to) return null;
  return { fromSheet: from.name, toSheet: to.name, source: origin.range, dRow: at.r1 - origin.range.r1, dCol: at.c1 - origin.range.c1 };
}

/** The cells to move, as they are now rather than when they were cut, so an
 * edit made in between moves with them. References in their formulas into the
 * block follow it, and references to other cells keep pointing where they did. */
function movedCells(workbook: Workbook, origin: NonNullable<ClipBlock["origin"]>, move: BlockMove): ClipBlock {
  const block = copyBlock(workbook.sheets.find((sheet) => sheet.id === origin.sheetId)!, origin.range, true);
  const cells = block.cells.map((row) => row.map((cell) => (cell?.f ? { ...cell, f: adjustFormulaForBlockMove(cell.f, move.fromSheet, move, move.toSheet) } : cell)));
  return { ...block, cells };
}

/** Clears the source, then re-points everything in the workbook that
 * referred to the moved block. */
function moveOutOfOrigin(workbook: Workbook, origin: NonNullable<ClipBlock["origin"]>, move: BlockMove): Workbook {
  return followCutCells(updateSheet(workbook, origin.sheetId, (sheet) => clearCells(sheet, origin.range)), move);
}

function clearCells(sheet: Sheet, range: CellRange): Sheet {
  const updates: CellUpdate[] = [];
  for (let row = range.r1; row <= range.r2; row += 1) {
    for (let col = range.c1; col <= range.c2; col += 1) updates.push({ row, col, cell: null });
  }
  return writeCells(sheet, updates);
}

/** Updates for one copy of the block, on the given rows from column `top.col`. */
function tileUpdates(updates: CellUpdate[], sheet: Sheet, source: ClipBlock, top: { rows: number[]; col: number }, mode: PasteMode, cut: boolean): void {
  for (let r = 0; r < source.rows; r += 1) {
    for (let c = 0; c < source.cols; c += 1) {
      const row = top.rows[r];
      const col = top.col + c;
      const computed = source.values?.[r]?.[c] ?? null;
      updates.push({ row, col, cell: pastedCell(source.cells[r][c], sheet.cells[cellKey(row, col)], mode, cut, originPoint(source, r, c), { row, col, computed }) });
    }
  }
}

function pastedCell(incoming: SheetCell | null, existing: SheetCell | undefined, mode: PasteMode, cut: boolean, from: CellPoint | null, at: Landing): SheetCell | null {
  if (mode === "formats") return withFormatOf(incoming, existing);
  const keepsTargetFormat = mode === "values" || mode === "formulas";
  if (!incoming) return keepsTargetFormat ? targetFormat(existing) : null;
  return shiftedIntoPlace(pastedContent(incoming, existing, mode, at.computed), from, cut, at);
}

/** "Paste formats": the target keeps its contents and takes the copied style (or none). */
function withFormatOf(incoming: SheetCell | null, existing: SheetCell | undefined): SheetCell {
  const next = { ...(existing ?? {}) };
  if (incoming?.s) next.s = incoming.s;
  else delete next.s;
  return next;
}

function targetFormat(existing: SheetCell | undefined): SheetCell | null {
  return existing?.s ? { s: existing.s } : null;
}

function pastedContent(incoming: SheetCell, existing: SheetCell | undefined, mode: PasteMode, computed: Scalar): SheetCell {
  if (mode === "values") return withLiteral(targetFormat(existing) ?? {}, incoming.f !== undefined ? computed : incoming.v);
  if (mode === "formulas") return { ...(targetFormat(existing) ?? {}), ...formulaOrLiteral(incoming) };
  return { ...incoming };
}

/** Formula cells paste their computed value; blanks and errors paste nothing. */
function withLiteral(next: SheetCell, value: Scalar | undefined): SheetCell {
  return value !== null && value !== undefined && !isError(value) ? { ...next, v: value } : next;
}

function formulaOrLiteral(incoming: SheetCell): SheetCell {
  if (incoming.f !== undefined) return { f: incoming.f };
  return incoming.v !== undefined ? { v: incoming.v } : {};
}

/** A copied (not cut) formula shifts by how far it moved from where it was copied. */
function shiftedIntoPlace(next: SheetCell, from: CellPoint | null, cut: boolean, at: Landing): SheetCell {
  if (!next.f || !from || cut) return next;
  return { ...next, f: shiftFormula(next.f, at.row - from.row, at.col - from.col) };
}

/** The sheet cell a block cell was copied from, or null for a block from outside. */
function originPoint(source: ClipBlock, r: number, c: number): CellPoint | null {
  const range = source.origin?.range;
  return range ? { row: source.originRows?.[r] ?? range.r1 + r, col: range.c1 + c } : null;
}

/** True when (row, col) sits inside the block that was cut (for marching ants). */
export function inCutArea(block: ClipBlock | null, sheetId: string, row: number, col: number): boolean {
  return Boolean(block?.cut && block.origin?.sheetId === sheetId && rangeContains(block.origin.range, row, col));
}
