/** Diagrams that arrive in some other notation, converted to Mermaid so they
 * render as real figures in Aperture's palette instead of code panels.
 *
 * - Graphviz DOT (```dot / ```graphviz, or an untagged `digraph {…}`)
 * - PlantUML sequence and simple activity diagrams (```plantuml, @startuml)
 * - Text diagrams models draw inside ```text or untagged fences: arrow chains
 *   ("Core → Vessel → Heat exchanger"), numbered step / layer lists
 *   ("Layer 5: Containment"), and box-drawing art (┌──┐ / +--+ boxes joined
 *   by arrows).
 *
 * Every converter is conservative: it returns null unless the text is
 * clearly a diagram, so ordinary code and prose keep their code panels.
 */

import { DIAGRAM_LIMITS, DiagramTooLarge } from "./diagramLimits";
import { withoutTrailing } from "./textRuns";

export type ConvertedDiagram = {
  source: string;
  /** Prose lines that accompanied the drawing; shown under the figure so no
   * information is lost in the conversion. */
  notes?: string[];
};

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

/** A line break that `.` does not read. */
const LINE_BREAK = /[\n\r\u2028\u2029]/;

/** What `\s*(.+)$` reads from `after`: the text past its leading spaces (or
 * the last space when there is nothing else), or null when it would hold a
 * line break. */
function lineRest(after: string): string | null {
  const text = after.trimStart() || after.slice(-1);
  return text && !LINE_BREAK.test(text) ? text : null;
}

/** Where the next line break at or after `from` is, or the text's end. */
function lineBreakAt(text: string, from: number): number {
  let at = from;
  while (at < text.length && !LINE_BREAK.test(text[at]!)) at += 1;
  return at;
}

const INLINE_SPACE = /[^\S\n]/;

function mermaidLabel(text: string): string {
  return `"${text.replace(/"/g, "'").replace(/\s+/g, " ").trim()}"`;
}

class NodeIds {
  private ids = new Map<string, string>();
  get(key: string): string {
    const existing = this.ids.get(key);
    if (existing) return existing;
    const id = `n${this.ids.size + 1}`;
    this.ids.set(key, id);
    return id;
  }
  has(key: string) {
    return this.ids.has(key);
  }
}

/* ------------------------------------------------------------------ */
/* Graphviz DOT                                                        */
/* ------------------------------------------------------------------ */

const DOT_HEADER = /^\s*(?:strict\s+)?(di)?graph\b\s*(?:("[^"]*"|[\w.-]+)\s*)?\{/i;

export function looksLikeDot(text: string): boolean {
  if (text.length > DIAGRAM_LIMITS.convertedSourceChars) return false;
  return DOT_HEADER.test(stripDotComments(text)) && /}\s*$/.test(text.trim());
}

/** `/* … *\/` comments removed in one pass (an unclosed one runs to the end
 * and is kept, as before). */
function withoutBlockComments(text: string): string {
  let out = "";
  let from = 0;
  for (let open = text.indexOf("/*"); open >= 0; open = text.indexOf("/*", from)) {
    const close = text.indexOf("*/", open + 2);
    if (close < 0) break;
    out += text.slice(from, open);
    from = close + 2;
  }
  return out + text.slice(from);
}

/** Lines that are only a `//` or `#` comment, emptied. A line starts after
 * any line break; the spaces before the comment may run over `\r`. */
function withoutCommentLines(text: string): string {
  let out = "";
  let copied = 0;
  let start = 0;
  while (start <= text.length) {
    const at = runEnd(text, start, INLINE_SPACE);
    const comment = text.startsWith("//", at) || text[at] === "#";
    const end = lineBreakAt(text, at);
    if (comment) {
      out += text.slice(copied, start);
      copied = end;
    }
    start = end + 1;
  }
  return out + text.slice(copied);
}

function stripDotComments(text: string) {
  return withoutCommentLines(withoutBlockComments(text)).replace(/([^:"])\/\/.*$/gm, "$1");
}

/** Where a quoted value opened at `open` closes (the index after its
 * closing quote), or -1: `\` escapes any character but a line break. */
function quotedEnd(raw: string, open: number): number {
  for (let index = open + 1; index < raw.length; index += 1) {
    const char = raw[index];
    if (char === '"') return index + 1;
    if (char === "\\") {
      if (index + 1 >= raw.length || raw[index + 1] === "\n") return -1;
      index += 1;
    }
  }
  return -1;
}

const DOT_WORD = /[\w-]/;
const DOT_BARE_VALUE = /[^,;\]\s]/;

function runEnd(raw: string, from: number, allowed: RegExp): number {
  let index = from;
  while (index < raw.length && allowed.test(raw[index]!)) index += 1;
  return index;
}

function skipSpace(raw: string, from: number): number {
  return runEnd(raw, from, /\s/);
}

/** Where an HTML-like `<…>` value opened at `open` closes (the index after
 * its last `>`, counting the tags nested inside it), or -1. */
function angleEnd(raw: string, open: number): number {
  let depth = 0;
  for (let index = open; index < raw.length; index += 1) {
    if (raw[index] === "<") depth += 1;
    else if (raw[index] === ">" && --depth === 0) return index + 1;
  }
  return -1;
}

/** The value starting at `from`: quoted, `<…>`, or a bare run. Once a quote
 * or `<` fails to close, no later one in the text can (`failed` remembers). */
function dotValueEnd(raw: string, from: number, failed: { quote: boolean; angle: boolean }): number {
  if (raw[from] === '"' && !failed.quote) {
    const end = quotedEnd(raw, from);
    if (end > 0) return end;
    failed.quote = true;
  }
  if (raw[from] === "<" && !failed.angle) {
    const end = angleEnd(raw, from);
    if (end > 0) return end;
    failed.angle = true;
  }
  return runEnd(raw, from, DOT_BARE_VALUE);
}

function dotValue(value: string): string {
  let plain = value;
  if (plain.startsWith('"')) plain = plain.slice(1, -1).replace(/\\"/g, '"');
  if (plain.startsWith("<")) plain = plain.slice(1, -1).replace(/<[^<>]*>/g, " ");
  return plain.replace(/\\n|\\l|\\r/g, " ").replace(/\s+/g, " ").trim();
}

/** `key=value` pairs read in one pass over the text. Keys are matched in any
 * letter case; the object has no prototype, so a key never reaches one. */
function parseDotAttributes(raw: string | undefined): Record<string, string> {
  const attributes: Record<string, string> = Object.create(null);
  if (!raw) return attributes;
  const failed = { quote: false, angle: false };
  let index = 0;
  while (index < raw.length) {
    const keyEnd = runEnd(raw, index, DOT_WORD);
    if (keyEnd === index) {
      index += 1;
      continue;
    }
    const equals = skipSpace(raw, keyEnd);
    if (raw[equals] !== "=") {
      index = keyEnd;
      continue;
    }
    const start = skipSpace(raw, equals + 1);
    const end = dotValueEnd(raw, start, failed);
    if (end > start) attributes[raw.slice(index, keyEnd).toLowerCase()] = dotValue(raw.slice(start, end));
    index = Math.max(end, keyEnd + 1);
  }
  return attributes;
}

/** Where a `{ a b }` node group opened at `open` ends (the index after its
 * `}`) when an arrow stands right before or after it, else -1. A group holds
 * no `;`, line break, or other brace, so the look ahead is short. */
function groupEnd(body: string, open: number, before: string): number {
  let close = open + 1;
  while (close < body.length && !"{};\n".includes(body[close]!)) close += 1;
  if (body[close] !== "}") return -1;
  const after = body.slice(close + 1, close + 4).trimStart();
  return /(?:->|--)$/.test(before.trimEnd()) || /^(?:->|--)/.test(after) ? close + 1 : -1;
}

/** The statement being read is `body.slice(start, index)`: it is never
 * built up a character at a time (reading such a string back, as a check of
 * its last character did at every quote, copied all of it each time). */
type DotSplitter = { statements: string[]; start: number; quoted: boolean; bracket: number };

function flushDotStatement(split: DotSplitter, body: string, end: number) {
  const statement = body.slice(split.start, end).trim();
  if (statement) split.statements.push(statement);
  split.start = end + 1;
}

/** Ends a statement at `;`, a line break, or a block brace outside `[ … ]`. */
function endsDotStatement(split: DotSplitter, body: string, index: number) {
  const char = body[index]!;
  if (char === "[") split.bracket += 1;
  if (char === "]") split.bracket = Math.max(0, split.bracket - 1);
  if (split.bracket !== 0 || !";\n{}".includes(char)) return;
  flushDotStatement(split, body, index);
  if (char === "{" || char === "}") split.statements.push(char);
}

function opensDotGroup(split: DotSplitter, char: string): boolean {
  return char === "{" && !split.quoted && split.bracket === 0;
}

/** Splits DOT body text into statements, respecting quotes, brackets, and
 * node groups on either side of an arrow. */
function dotStatements(body: string): string[] {
  const split: DotSplitter = { statements: [], start: 0, quoted: false, bracket: 0 };
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index]!;
    if (char === '"' && !(index > split.start && body[index - 1] === "\\")) split.quoted = !split.quoted;
    const group = opensDotGroup(split, char) ? groupEnd(body, index, body.slice(split.start, index)) : -1;
    if (group > 0) index = group - 1;
    else if (!split.quoted) endsDotStatement(split, body, index);
  }
  flushDotStatement(split, body, body.length);
  return split.statements;
}

const DOT_SHAPES: Record<string, [string, string]> = {
  diamond: ["{", "}"],
  ellipse: ["([", "])"],
  oval: ["([", "])"],
  circle: ["((", "))"],
  doublecircle: ["(((", ")))"],
  cylinder: ["[(", ")]"],
  hexagon: ["{{", "}}"],
  parallelogram: ["[/", "/]"],
};

/** What a Graphviz drawing has been read into so far. */
type DotState = {
  directed: boolean;
  ids: NodeIds;
  labels: Map<string, string>;
  shapes: Map<string, [string, string]>;
  fills: Map<string, string>;
  order: string[];
  lines: string[];
  direction: string;
  title: string;
  /** One entry per open block: a subgraph's id, or "" for a plain `{`. */
  blocks: string[];
  pendingSubgraph: string | null;
  subgraphCount: number;
  subgraphLines: Map<string, number>;
  edgeCount: number;
};

function newDotState(directed: boolean): DotState {
  return {
    directed,
    ids: new NodeIds(),
    labels: new Map(),
    shapes: new Map(),
    fills: new Map(),
    order: [],
    lines: [],
    direction: "TD",
    title: "",
    blocks: [],
    pendingSubgraph: null,
    subgraphCount: 0,
    subgraphLines: new Map(),
    edgeCount: 0,
  };
}

function dotNodeName(raw: string): string {
  return raw.trim().replace(/^"|"$/g, "").replace(/:\w+$/, "");
}

function touchDotNode(state: DotState, name: string): string {
  if (!state.ids.has(name)) state.order.push(name);
  return state.ids.get(name);
}

function openDotBlock(state: DotState) {
  if (state.pendingSubgraph === null) {
    state.blocks.push("");
    return;
  }
  state.subgraphCount += 1;
  const id = `sg${state.subgraphCount}`;
  state.subgraphLines.set(id, state.lines.length);
  state.lines.push(`  subgraph ${id}[${mermaidLabel(state.pendingSubgraph || " ")}]`);
  state.blocks.push(id);
  state.pendingSubgraph = null;
}

function closeDotBlock(state: DotState) {
  if (state.blocks.pop()) state.lines.push("  end");
}

function inSubgraph(state: DotState): boolean {
  return state.blocks.some(Boolean);
}

/** A graph's `label`: the open subgraph's name, or the drawing's title. */
function setDotLabel(state: DotState, value: string) {
  const current = state.blocks[state.blocks.length - 1];
  const index = current ? state.subgraphLines.get(current) : undefined;
  if (current && index !== undefined) state.lines[index] = `  subgraph ${current}[${mermaidLabel(value)}]`;
  else if (!inSubgraph(state)) state.title = value;
}

function setDotGraphSetting(state: DotState, key: string, value: string) {
  if (key === "rankdir") state.direction = /^(LR|RL)$/i.test(value) ? "LR" : "TD";
  if (key === "label") setDotLabel(state, value);
}

/** The first `[` outside quotes when the statement ends in `]`: its
 * attribute list and what stands before it. */
function splitDotAttributes(statement: string): { core: string; attributes: Record<string, string> } {
  let quoted = false;
  if (statement.endsWith("]")) {
    for (let index = 0; index < statement.length; index += 1) {
      const char = statement[index];
      if (char === '"' && statement[index - 1] !== "\\") quoted = !quoted;
      if (char === "[" && !quoted) {
        return { core: statement.slice(0, index).trim(), attributes: parseDotAttributes(statement.slice(index + 1, -1)) };
      }
    }
  }
  return { core: statement, attributes: parseDotAttributes(undefined) };
}

function readDotSubgraph(state: DotState, statement: string): boolean {
  const subgraph = /^subgraph\s*(?:("[^"]*"|[\w.-]+)\s*)?$/i.exec(statement);
  if (!subgraph) return false;
  state.pendingSubgraph = (subgraph[1] ?? "").replace(/^"|"$/g, "").replace(/^cluster_?/i, "").replace(/_/g, " ");
  return true;
}

/** `graph [ … ]`, `node [ … ]`, `edge [ … ]`: only the graph's own settings
 * (direction and label) change the drawing. */
function readDotDefaults(state: DotState, statement: string): boolean {
  const defaults = /^(graph|node|edge)?\s*\[/i.exec(statement);
  if (!defaults || /->|--/.test(statement)) return false;
  if (defaults[1] && defaults[1].toLowerCase() !== "graph") return true;
  const { attributes } = splitDotAttributes(statement.slice(defaults[0].length - 1));
  for (const key of ["rankdir", "label"]) if (attributes[key]) setDotGraphSetting(state, key, attributes[key]!);
  return true;
}

/** A bare `key = value` statement: a setting of the graph it stands in. */
function readDotBareSetting(state: DotState, statement: string): boolean {
  const bare = /^([\w-]+)\s*=/.exec(statement);
  const value = bare && lineRest(statement.slice(bare[0].length));
  if (!bare || value === null || /->|--/.test(statement)) return false;
  setDotGraphSetting(state, bare[1]!.toLowerCase(), value.trim().replace(/^"|"$/g, "").trim());
  return true;
}

/** `subgraph name`, `key=value`, and `graph/node/edge [ … ]` statements. */
function readDotSetting(state: DotState, statement: string): boolean {
  return readDotSubgraph(state, statement) || readDotDefaults(state, statement) || readDotBareSetting(state, statement);
}

function dotArrow(state: DotState, attributes: Record<string, string>): string {
  if (!state.directed || attributes.dir === "none") return "---";
  if (/dash|dot/.test(attributes.style ?? "")) return "-.->";
  return /bold/.test(attributes.style ?? "") || Number(attributes.penwidth ?? 0) >= 2 ? "==>" : "-->";
}

/** The names on one side of an arrow: one name, or a `{ a "b c" }` group. A
 * quoted name is one name, spaces and all. */
function dotNodeGroup(part: string): string[] {
  const inner = part.trim().replace(/^\{|\}$/g, "");
  return (inner.match(/"[^"]*"|[^\s,"]+/g) ?? []).map(dotNodeName).filter(Boolean);
}

/** `a -> b -> c [attrs]`, where either side may be a `{ x y }` group: every
 * pair, counted before any is written. */
function readDotEdges(state: DotState, core: string, attributes: Record<string, string>): boolean {
  const parts = core.split(/(->|--)/);
  if (parts.length < 3) return false;
  const arrow = dotArrow(state, attributes);
  const label = attributes.label ? `|${mermaidLabel(attributes.label)}|` : "";
  for (let index = 0; index + 2 < parts.length; index += 2) {
    const fromNames = dotNodeGroup(parts[index]!);
    const toNames = dotNodeGroup(parts[index + 2]!);
    state.edgeCount += fromNames.length * toNames.length;
    if (state.edgeCount > DIAGRAM_LIMITS.convertedEdges) throw new DiagramTooLarge(`${state.edgeCount} arrows`);
    for (const from of fromNames) {
      for (const to of toNames) state.lines.push(`  ${touchDotNode(state, from)} ${arrow}${label} ${touchDotNode(state, to)}`);
    }
  }
  return true;
}

function dotFill(attributes: Record<string, string>): string | undefined {
  const fill = attributes.fillcolor ?? (attributes.style?.includes("filled") ? attributes.color : undefined);
  if (!fill || !/^#?[0-9a-f]{3,6}$|^[a-z]+$/i.test(fill)) return undefined;
  return fill.startsWith("#") || /^[a-z]+$/i.test(fill) ? fill : `#${fill}`;
}

function readDotNode(state: DotState, core: string, attributes: Record<string, string>) {
  const name = dotNodeName(core);
  if (!name || /\s/.test(core.replace(/"[^"]*"/g, "x"))) return;
  touchDotNode(state, name);
  if (attributes.label) state.labels.set(name, attributes.label);
  const shape = (attributes.shape ?? "").toLowerCase();
  if (Object.hasOwn(DOT_SHAPES, shape)) state.shapes.set(name, DOT_SHAPES[shape]!);
  const fill = dotFill(attributes);
  if (fill) state.fills.set(name, fill);
  if (inSubgraph(state)) state.lines.push(`  ${state.ids.get(name)}`);
}

function readDotStatement(state: DotState, statement: string) {
  if (statement === "{") return openDotBlock(state);
  if (statement === "}") return closeDotBlock(state);
  if (readDotSetting(state, statement)) return;
  const { core, attributes } = splitDotAttributes(statement);
  if (!readDotEdges(state, core, attributes)) readDotNode(state, core, attributes);
}

function dotMermaid(state: DotState): string {
  const declarations = state.order.map((name) => {
    const [open, close] = state.shapes.get(name) ?? ["[", "]"];
    return `  ${state.ids.get(name)}${open}${mermaidLabel(state.labels.get(name) ?? name)}${close}`;
  });
  const styles = [...state.fills.entries()].map(([name, fill]) => `  style ${state.ids.get(name)} fill:${fill}`);
  const header = state.title ? `---\ntitle: ${state.title.replace(/\n/g, " ")}\n---\n` : "";
  return `${header}flowchart ${state.direction}\n${[...declarations, ...state.lines, ...styles].join("\n")}`;
}

export function convertDotToMermaid(text: string): ConvertedDiagram | null {
  if (text.length > DIAGRAM_LIMITS.convertedSourceChars) throw new DiagramTooLarge(`${text.length} characters`);
  const cleaned = stripDotComments(text);
  const header = DOT_HEADER.exec(cleaned);
  if (!header) return null;
  const state = newDotState(Boolean(header[1]));
  const body = cleaned.slice(header.index + header[0].length).replace(/}\s*$/, "");
  for (const statement of dotStatements(body)) readDotStatement(state, statement);
  if (!state.order.length) return null;
  return withinConvertedLimit({ source: dotMermaid(state) });
}

/** A conversion's Mermaid within DIAGRAM_LIMITS.convertedChars (a
 * conversion past it throws DiagramTooLarge: it is not drawn). */
function withinConvertedLimit(converted: ConvertedDiagram): ConvertedDiagram {
  if (converted.source.length > DIAGRAM_LIMITS.convertedChars) throw new DiagramTooLarge(`${converted.source.length} characters`);
  return converted;
}

/* ------------------------------------------------------------------ */
/* PlantUML                                                            */
/* ------------------------------------------------------------------ */

export function looksLikePlantUml(text: string): boolean {
  return /^\s*@start(?:uml|activity|sequence)\b/i.test(text);
}


const PUML_NAME_CHAR = /[\w .]/;
const DASH = /-/;
const DOT = /\./;

type PumlArrow = { from: string; arrow: string; to: string; label: string | undefined };

/** Where a `"?[\w .]+"?` name read from `from` ends (greedy), or -1. */
function pumlNameEnd(line: string, from: number): number {
  const start = from + (line[from] === '"' ? 1 : 0);
  const body = runEnd(line, start, PUML_NAME_CHAR);
  if (body === start) return -1;
  return body + (line[body] === '"' ? 1 : 0);
}

/** Where an arrow (`->`, `->>`, `-->`, `-\`, `-\\`, `<-`, `..>`) read from `at`
 * ends, or -1. */
function pumlArrowEnd(line: string, at: number): number {
  if (line[at] === "<") {
    const end = runEnd(line, at + 1, DASH);
    return end > at + 1 ? end : -1;
  }
  if (line[at] === ".") {
    const end = runEnd(line, at, DOT);
    return line[end] === ">" ? end + 1 : -1;
  }
  if (line[at] !== "-") return -1;
  const end = runEnd(line, at, DASH);
  if (line[end] === ">") return end + (line[end + 1] === ">" ? 2 : 1);
  if (line[end] !== "\\") return -1;
  return end + (line[end + 1] === "\\" ? 2 : 1);
}

/** The name and the arrow after it. A name that runs straight into `.>`
 * gives its last dot to the arrow (`a..>b` is `a.` then `.>`). */
function pumlHead(line: string): { from: string; arrowAt: number; arrowEnd: number } | null {
  const start = line[0] === '"' ? 1 : 0;
  const body = runEnd(line, start, PUML_NAME_CHAR);
  if (body === start) return null;
  if (line[body] === ">" && line[body - 1] === ".") {
    return body - 1 > start ? { from: line.slice(0, body - 1), arrowAt: body - 1, arrowEnd: body + 1 } : null;
  }
  const nameEnd = body + (line[body] === '"' ? 1 : 0);
  const arrowAt = skipSpace(line, nameEnd);
  const arrowEnd = pumlArrowEnd(line, arrowAt);
  return arrowEnd < 0 ? null : { from: line.slice(0, nameEnd), arrowAt, arrowEnd };
}

/** What follows the second name: nothing, or `: label` with no line break. */
function pumlLabel(line: string, from: number): string | undefined | null {
  const at = skipSpace(line, from);
  if (at === line.length) return undefined;
  if (line[at] !== ":") return null;
  const label = line.slice(at + 1).trimStart();
  return LINE_BREAK.test(label) ? null : label;
}

/** `Alice -> Bob : hello`, read in one pass (it was a pattern of five
 * overlapping parts, whose cost grew with the fifth power of a line). */
/** The second name: from the first character after the gap, or, when
 * none starts there, the last plain space in the gap (a space is a name
 * character). */
function pumlTarget(line: string, from: number): { at: number; end: number } | null {
  const at = skipSpace(line, from);
  const end = pumlNameEnd(line, at);
  if (end >= 0) return { at, end };
  const space = line.lastIndexOf(" ", at - 1);
  if (space < from) return null;
  return { at: space, end: space + 1 < at ? space + 1 : at + (line[at] === '"' ? 1 : 0) };
}

function pumlArrow(line: string): PumlArrow | null {
  const head = pumlHead(line);
  const to = head && pumlTarget(line, head.arrowEnd);
  const label = to && pumlLabel(line, to.end);
  if (!head || !to || label === null) return null;
  return { from: head.from, arrow: line.slice(head.arrowAt, head.arrowEnd), to: line.slice(to.at, to.end), label };
}

type PumlSequence = { head: string[]; body: string[]; alias: Map<string, string>; arrows: number };

/** A participant's id; a name that is not one gets an alias line. */
function pumlName(state: PumlSequence, raw: string): string {
  const clean = raw.trim().replace(/^"|"$/g, "");
  const known = state.alias.get(clean);
  if (known) return known;
  const id = clean.replace(/[^\w]+/g, "_") || "P";
  if (id !== clean) {
    state.alias.set(clean, id);
    state.head.push(`  participant ${id} as ${clean}`);
  }
  return id;
}

function readPumlTitle(state: PumlSequence, line: string): boolean {
  const title = /^title(?=(\s+))\1(.+)$/i.exec(line);
  if (title) state.head.push(`  title ${title[2]}`);
  return Boolean(title);
}

const PUML_KIND = /^(participant|actor|boundary|control|entity|database|collections|queue)(?=(\s+))\2/i;

const WORD_CHAR = /\w/;

/** Where the trailing run of word characters starts. */
function trailingWordStart(text: string): number {
  let start = text.length;
  while (start > 0 && WORD_CHAR.test(text[start - 1]!)) start -= 1;
  return start;
}

/** Where the spaces before `end` start, and whether there are two or more
 * (so the label may take one of them). */
function gapBefore(text: string, end: number): { at: number; spare: boolean } {
  const at = text.slice(0, end).trimEnd().length;
  return { at, spare: end - at > 1 };
}

/** Where a trailing ` #word` (a colour) starts, or null. */
function colourStart(rest: string): { at: number; spare: boolean } | null {
  const word = trailingWordStart(rest);
  if (word === rest.length || rest[word - 1] !== "#" || !/\s/.test(rest[word - 2] ?? "")) return null;
  return gapBefore(rest, word - 1);
}

/** Where a trailing ` as id` starts, and the id, or null. */
function aliasSuffix(rest: string): { at: number; spare: boolean; id: string } | null {
  const match = /(?<!\S)as(?=(\s+))\1(\w+)$/.exec(rest);
  if (!match || !/\s/.test(rest[match.index - 1] ?? "")) return null;
  return { ...gapBefore(rest, match.index), id: match[2]! };
}

type PumlLabelOption = { label: string; id?: string };

/** The labels a cut allows: up to the gap, or with one space of it. */
function gapLabels(text: string, gap: { at: number; spare: boolean }, id?: string): PumlLabelOption[] {
  const labels = [{ label: text.slice(0, gap.at), id }];
  if (gap.spare) labels.push({ label: text.slice(0, gap.at + 1), id });
  return labels;
}

/** `"?[^"]+?"?`: a label with at most a quote at each end. */
function validPumlLabel(label: string): boolean {
  const inner = label.replace(/^"/, "").replace(/"$/, "");
  return inner.length > 0 && !inner.includes('"');
}

/** The shortest label that leaves an ` as id` and ` #colour` (each optional)
 * at the end, as the lazy pattern chose. */
function pumlParticipantLabel(rest: string): PumlLabelOption | null {
  const colour = colourStart(rest);
  const options: PumlLabelOption[] = colour ? gapLabels(rest, colour) : [];
  for (const cut of colour ? [rest.slice(0, colour.at), rest] : [rest]) {
    const alias = aliasSuffix(cut);
    if (alias) options.push(...gapLabels(cut, alias, alias.id));
    options.push({ label: cut });
  }
  const valid = options.filter((option) => validPumlLabel(option.label));
  return valid.sort((left, right) => left.label.length - right.label.length)[0] ?? null;
}

/** The kind and label of a participant line. When no label fits after all
 * the spaces, the pattern gave the label the last one of them. */
function pumlParticipant(line: string): { kind: string; label: string; id?: string } | null {
  const kind = PUML_KIND.exec(line);
  if (!kind) return null;
  const after = kind[0].length;
  const parsed = pumlParticipantLabel(line.slice(after)) ?? (kind[2]!.length > 1 ? pumlParticipantLabel(line.slice(after - 1)) : null);
  return parsed && { kind: kind[1]!, ...parsed };
}

function readPumlParticipant(state: PumlSequence, line: string): boolean {
  const parsed = pumlParticipant(line);
  if (!parsed) return false;
  const label = parsed.label.replace(/^"|"$/g, "");
  const id = parsed.id ?? label.replace(/[^\w]+/g, "_");
  state.alias.set(label, id);
  state.alias.set(id, id);
  state.body.push(`  ${parsed.kind.toLowerCase() === "actor" ? "actor" : "participant"} ${id}${id !== label ? ` as ${label}` : ""}`);
  return true;
}

/** A run of spaces read as a name: the pattern gives its first space to
 * the gap before and one later space to the name. */
function spaceName(gap: string): string | null {
  return gap.slice(1).includes(" ") ? " " : null;
}

/** Who a note is about, from what stands between its side and its colon,
 * as `\s+(?:of\s+)?([\w, ]+?)\s*` reads it; null when that does not fit. */
function noteNames(between: string): string | null {
  const rest = between.trim();
  if (!/^\s/.test(between)) return null;
  if (!rest) return spaceName(between);
  const trailing = between.slice(between.trimEnd().length);
  if (/^of$/i.test(rest) && spaceName(trailing)) return " ";
  const of = /^of(?=(\s+))\1/i.exec(rest);
  const names = of && /^[\w, ]+$/.test(rest.slice(of[0].length)) ? rest.slice(of[0].length) : rest;
  return /^[\w, ]+$/.test(names) ? names : null;
}

/** `note left of A, B : text`: the side, who, and the text. */
function pumlNote(line: string): { side: string; who: string; text: string } | null {
  const head = /^note(?=(\s+))\1(left|right|over)/i.exec(line);
  const colon = line.indexOf(":");
  if (!head || colon < head[0].length) return null;
  const text = lineRest(line.slice(colon + 1));
  const who = noteNames(line.slice(head[0].length, colon));
  if (text === null || who === null) return null;
  return { side: head[2]!.toLowerCase(), who, text };
}

function readPumlNote(state: PumlSequence, line: string): boolean {
  const note = pumlNote(line);
  if (!note) return false;
  const who = note.who.split(",").map((part) => pumlName(state, part)).join(",");
  state.body.push(`  Note ${note.side === "over" ? "over" : `${note.side} of`} ${who}: ${note.text}`);
  return true;
}

function readPumlBlock(state: PumlSequence, line: string): boolean {
  const block = /^(alt|else|opt|loop|par|critical|break)\b(?=(\s*))\2(.*)$/i.exec(line);
  if (block) state.body.push(`  ${block[1]!.toLowerCase()} ${block[3] ?? ""}`.trimEnd());
  else if (/^end$/i.test(line)) state.body.push("  end");
  return Boolean(block) || /^end$/i.test(line);
}

function readPumlActivation(state: PumlSequence, line: string): boolean {
  if (!/^(?:activate|deactivate)\s/i.test(line)) return false;
  const [keyword, who] = line.split(/\s+/);
  state.body.push(`  ${keyword!.toLowerCase()} ${pumlName(state, who ?? "")}`);
  return true;
}

function readPumlArrowLine(state: PumlSequence, line: string): boolean {
  const arrow = pumlArrow(line);
  if (!arrow) return false;
  state.arrows += 1;
  if (state.arrows > DIAGRAM_LIMITS.convertedEdges) throw new DiagramTooLarge(`${state.arrows} arrows`);
  const reversed = arrow.arrow.startsWith("<");
  const bare = withoutTrailing(arrow.arrow.replace(/^</, ""), ">");
  const dashed = /^-{2,}|\.+/.test(bare) && arrow.arrow.replace(/[<>]/g, "").length >= 2;
  const from = pumlName(state, reversed ? arrow.to : arrow.from);
  const to = pumlName(state, reversed ? arrow.from : arrow.to);
  state.body.push(`  ${from}${dashed ? "-->>" : "->>"}${to}: ${arrow.label?.trim() || " "}`);
  return true;
}

const PUML_SEQUENCE_READERS = [readPumlTitle, readPumlParticipant, readPumlNote, readPumlBlock, readPumlActivation, readPumlArrowLine];

function pumlLines(text: string): string[] {
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !/^@(?:start|end)\w*/i.test(line) && !line.startsWith("'") && !/^skinparam\b/i.test(line) && !/^!/.test(line));
}

export function convertPlantUmlToMermaid(text: string): ConvertedDiagram | null {
  if (text.length > DIAGRAM_LIMITS.convertedSourceChars) throw new DiagramTooLarge(`${text.length} characters`);
  const lines = pumlLines(text);
  if (!lines.length) return null;
  if (lines.some((line) => /^(?:start|stop|end)$/i.test(line) || /^:.*;$/.test(line))) return convertPlantUmlActivity(lines);
  if (!lines.some((line) => pumlArrow(line))) return null;
  const state: PumlSequence = { head: [], body: [], alias: new Map(), arrows: 0 };
  for (const line of lines) PUML_SEQUENCE_READERS.some((read) => read(state, line));
  // Title and alias lines go first, the latest first (as they were once
  // spliced in at the top one by one).
  const out = ["sequenceDiagram", ...state.head.reverse(), ...state.body];
  return out.length > 1 ? withinConvertedLimit({ source: out.join("\n") }) : null;
}

type PumlActivity = {
  out: string[];
  counter: number;
  previous: string[];
  stack: { decision: string; branchEnds: string[]; label: string }[];
  pendingLabel: string;
  arrows: number;
};

function linkActivity(state: PumlActivity, node: string) {
  state.arrows += state.previous.length;
  if (state.arrows > DIAGRAM_LIMITS.convertedEdges) throw new DiagramTooLarge(`${state.arrows} arrows`);
  const label = state.pendingLabel ? `|${mermaidLabel(state.pendingLabel)}|` : "";
  for (const from of state.previous) state.out.push(`  ${from} -->${label} ${node}`);
  state.pendingLabel = "";
}

function readActivityEnds(state: PumlActivity, line: string): boolean {
  if (/^start$/i.test(line)) {
    state.out.push(`  start(["Start"])`);
    state.previous = ["start"];
    return true;
  }
  if (!/^(?:stop|end)$/i.test(line)) return false;
  state.out.push(`  stop(["End"])`);
  linkActivity(state, "stop");
  state.previous = [];
  return true;
}

function readActivityAction(state: PumlActivity, line: string): boolean {
  const action = /^:(.*);$/.exec(line);
  if (!action) return false;
  const id = `a${++state.counter}`;
  state.out.push(`  ${id}[${mermaidLabel(action[1]!)}]`);
  linkActivity(state, id);
  state.previous = [id];
  return true;
}

/** After `if (…)`: `then` and an optional `(label)`, with nothing else and
 * no line break in the label. O(1) past the spaces. */
function thenLabel(tail: string, lastBreak: number, offset: number): string | undefined | null {
  const then = /^\s*then/i.exec(tail);
  if (!then) return null;
  const rest = tail.slice(then[0].length).trimStart();
  if (!rest) return undefined;
  const at = offset + tail.length - rest.length;
  return rest.startsWith("(") && rest.endsWith(")") && rest.length >= 2 && lastBreak < at ? rest.slice(1, -1) : null;
}

/** `if (condition) then (label)`: the condition runs to the last `)` that
 * `then` follows (as the greedy pattern chose), holding no line break. */
function pumlIf(line: string): { condition: string; label: string | undefined } | null {
  const head = /^if\s*\(/i.exec(line);
  if (!head) return null;
  const firstBreak = line.slice(head[0].length).search(LINE_BREAK);
  let lastBreak = line.length - 1;
  while (lastBreak >= 0 && !LINE_BREAK.test(line[lastBreak]!)) lastBreak -= 1;
  for (let close = line.lastIndexOf(")"); close >= head[0].length; close = line.lastIndexOf(")", close - 1)) {
    if (firstBreak >= 0 && head[0].length + firstBreak < close) continue;
    const label = thenLabel(line.slice(close + 1), lastBreak, close + 1);
    if (label !== null) return { condition: line.slice(head[0].length, close), label };
  }
  return null;
}

function readActivityIf(state: PumlActivity, line: string): boolean {
  const ifMatch = pumlIf(line);
  if (!ifMatch) return false;
  const id = `d${++state.counter}`;
  state.out.push(`  ${id}{${mermaidLabel(ifMatch.condition)}}`);
  linkActivity(state, id);
  state.stack.push({ decision: id, branchEnds: [], label: ifMatch.label ?? "" });
  state.previous = [id];
  state.pendingLabel = ifMatch.label ?? "";
  return true;
}

function readActivityBranch(state: PumlActivity, line: string): boolean {
  const elseMatch = /^else\s*(?:\((.*)\))?$/i.exec(line);
  const frame = state.stack[state.stack.length - 1];
  if (elseMatch && frame) {
    frame.branchEnds.push(...state.previous);
    state.previous = [frame.decision];
    state.pendingLabel = elseMatch[1] ?? "";
    return true;
  }
  if (!/^endif$/i.test(line) || !frame) return false;
  state.stack.pop();
  state.previous = [...frame.branchEnds, ...state.previous];
  return true;
}

const PUML_ACTIVITY_READERS = [readActivityEnds, readActivityAction, readActivityIf, readActivityBranch];

function convertPlantUmlActivity(lines: string[]): ConvertedDiagram | null {
  const state: PumlActivity = { out: ["flowchart TD"], counter: 0, previous: [], stack: [], pendingLabel: "", arrows: 0 };
  for (const line of lines) PUML_ACTIVITY_READERS.some((read) => read(state, line));
  return state.counter > 0 ? withinConvertedLimit({ source: state.out.join("\n") }) : null;
}

/* ------------------------------------------------------------------ */
/* Text diagrams: arrow chains, numbered lists, box art                */
/* ------------------------------------------------------------------ */

const ARROW_SPLIT = /(?:(?<!\s)\s*|(?<=\s))(?:→|⟶|➔|➜|➝|➞|⇒|⟹|-{1,2}>|=>)\s*/;
const UNICODE_ARROW = /→|⟶|➔|➜|➝|➞|⇒|⟹/;
const DOWN_ARROW_LINE = /^(?:↓|⬇|⇓|v|V|\||│|▼)(?:\s+(.{1,40}))?$/;
const CODE_SIGNS =
  /[{}]\s*$|;\s*$|^\s*(?:const|let|var|def|function|return|import|class|public|private|SELECT|INSERT|if|for|while|echo)\b|^\s*(?:\/\/|#!)|\$\w|==|!=|&&|\|\|/;
const CALL_OPEN = /\w\(/g;
const CALL_END = /\s*(?:;|\{|$)/y;

/** `name(…)` closing a statement (`\w\([^)]*\)\s*(?:;|\{|$)`): the first
 * `)` after an opening is checked once, however many openings share it. */
function hasCallStatement(line: string): boolean {
  let checked = -1;
  CALL_OPEN.lastIndex = 0;
  for (let open = CALL_OPEN.exec(line); open; open = CALL_OPEN.exec(line)) {
    // An opening before the `)` already checked shares it.
    if (open.index + 2 <= checked) continue;
    const close = line.indexOf(")", open.index + 2);
    if (close < 0) return false;
    checked = close;
    CALL_END.lastIndex = close + 1;
    if (CALL_END.test(line)) return true;
    CALL_OPEN.lastIndex = open.index + 1;
  }
  return false;
}

/** Strong signals that a line is source code, not a drawing or prose. */
function codeLike(line: string): boolean {
  return CODE_SIGNS.test(line) || hasCallStatement(line);
}

/** A step name, not a log field or a path: starts with a letter (or a
 * bracket/quote), no URL paths, clock times, or key=value pairs. */
function labelLike(segment: string) {
  return /^[\p{L}[("'“]/u.test(segment) && !/(?:^|\s)\/[\w/]|\b\d{1,2}:\d{2}\b|\w=\S/.test(segment);
}

function chainSegments(line: string): string[] | null {
  const trimmed = line.trim();
  if (!ARROW_SPLIT.test(trimmed)) return null;
  const unicode = UNICODE_ARROW.test(trimmed);
  // ASCII arrows must be spaced (` -> `) so code like `obj->value` never matches.
  if (!unicode && !/\s(?:-{1,2}>|=>)\s/.test(trimmed)) return null;
  if (codeLike(trimmed)) return null;
  const segments = trimmed.split(ARROW_SPLIT).map((segment) => segment.trim());
  if (segments.length < 2 || segments.some((segment) => !segment || segment.length > 80)) return null;
  // ASCII arrows also appear in logs and shell output; every step must read
  // like a name. Unicode arrows are a drawing choice and are trusted more.
  if (!unicode && !segments.every(labelLike)) return null;
  return segments;
}

function isHeadingLine(line: string) {
  const trimmed = line.trim();
  return /:$/.test(trimmed) && trimmed.length <= 70 && !ARROW_SPLIT.test(trimmed);
}

function stripNodeDecor(text: string) {
  return text.replace(/^\[|\]$/g, "").replace(/^\*\*|\*\*$/g, "").trim();
}

/** Arrow-chain notes: "A → B → C" lines (with optional "Heading:" lines that
 * group the chains) become a flowchart; identical step names are the same
 * node, so a loop drawn as text closes into a real cycle. */
function convertArrowChains(text: string): ConvertedDiagram | null {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  type Section = { title: string; chains: string[][]; prose: string[] };
  const sections: Section[] = [{ title: "", chains: [], prose: [] }];
  const notes: string[] = [];
  let chainCount = 0;
  let segmentCount = 0;
  let vertical: string[] = [];
  let sawDownArrow = false;

  const flushVertical = () => {
    if (vertical.length >= 2 && sawDownArrow) {
      sections[sections.length - 1]!.chains.push(vertical);
      chainCount += 1;
      segmentCount += vertical.length;
    } else if (vertical.length) {
      sections[sections.length - 1]!.prose.push(...vertical);
    }
    vertical = [];
    sawDownArrow = false;
  };

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      continue;
    }
    if (codeLike(trimmed) && !UNICODE_ARROW.test(trimmed)) return null;
    const down = DOWN_ARROW_LINE.exec(trimmed);
    if (down && vertical.length) {
      sawDownArrow = true;
      continue;
    }
    const segments = chainSegments(trimmed);
    if (segments) {
      flushVertical();
      sections[sections.length - 1]!.chains.push(segments);
      chainCount += 1;
      segmentCount += segments.length;
      continue;
    }
    if (isHeadingLine(trimmed)) {
      flushVertical();
      sections.push({ title: trimmed.replace(/:$/, ""), chains: [], prose: [] });
      continue;
    }
    if (trimmed.length <= 60 && !/[.!?]$/.test(trimmed)) {
      // Possible node of a vertical (↓) chain.
      if (vertical.length && !sawDownArrow) {
        sections[sections.length - 1]!.prose.push(...vertical);
        vertical = [];
      }
      vertical.push(trimmed);
      continue;
    }
    flushVertical();
    sections[sections.length - 1]!.prose.push(trimmed);
  }
  flushVertical();

  if (chainCount === 0 || segmentCount < 3) return null;
  let used = sections.filter((section) => section.chains.length || section.prose.length || section.title);
  // A heading with nothing under it, ahead of the drawing, is its title.
  let title = "";
  while (used.length > 1 && used[0]!.title && !used[0]!.chains.length && !used[0]!.prose.length) {
    title = title || used[0]!.title;
    used = used.slice(1);
  }
  const ids = new NodeIds();
  const out: string[] = [];
  const grouped = used.filter((section) => section.title).length >= 2;
  const longest = Math.max(...used.flatMap((section) => section.chains.map((chain) => chain.length)));
  const anyVertical = text.split("\n").some((line) => DOWN_ARROW_LINE.test(line.trim()));
  const direction = grouped || anyVertical || longest > 5 ? "TD" : "LR";
  out.push(`flowchart ${direction}`);
  used.forEach((section, index) => {
    const inGroup = grouped && Boolean(section.title);
    if (!inGroup && section.title && !title) title = section.title;
    if (inGroup) {
      out.push(`  subgraph s${index + 1}[${mermaidLabel(section.title)}]`);
      out.push("    direction LR");
    }
    const indent = inGroup ? "    " : "  ";
    const scope = inGroup ? `${index}:` : "";
    for (const chain of section.chains) {
      const labels = chain.map(stripNodeDecor);
      // Across chains the same name is the same node (chains join up); within
      // one chain a repeat is a new node unless it closes the loop back to
      // the chain's first step ("Vessel → Pipe → Pump → Vessel").
      const seen = new Map<string, number>();
      const keys = labels.map((label, position) => {
        const base = `${scope}${label.toLowerCase()}`;
        if (position > 0 && label.toLowerCase() === labels[0]!.toLowerCase()) return base;
        const count = seen.get(base) ?? 0;
        seen.set(base, count + 1);
        return count === 0 ? base : `${base}#${count}`;
      });
      for (let step = 0; step + 1 < labels.length; step += 1) {
        const from = ids.get(keys[step]!);
        const to = ids.get(keys[step + 1]!);
        out.push(`${indent}${from}[${mermaidLabel(labels[step]!)}] --> ${to}[${mermaidLabel(labels[step + 1]!)}]`);
      }
    }
    if (inGroup && !section.chains.length && section.prose.length) {
      const id = ids.get(`${scope}prose`);
      out.push(`${indent}${id}[${mermaidLabel(section.prose.map(stripNodeDecor).join(" "))}]`);
    } else {
      notes.push(...section.prose);
    }
    if (inGroup) out.push("  end");
  });
  // Stack the groups top to bottom in the order written (Mermaid would
  // otherwise set unconnected groups side by side and shrink them).
  const groupIds = used.map((section, index) => (grouped && section.title ? `s${index + 1}` : null)).filter(Boolean);
  for (let index = 0; index + 1 < groupIds.length; index += 1) out.push(`  ${groupIds[index]} ~~~ ${groupIds[index + 1]}`);
  const source = (title ? `---\ntitle: ${title}\n---\n` : "") + out.join("\n");
  return withinConvertedLimit({ source, notes: notes.length ? notes : undefined });
}

const NUMBERED_HEAD = /^(?:[-*]\s+)?(Layer|Level|Tier|Barrier|Ring|Shell|Step|Stage|Phase)\s+(\d+|[IVX]+)\s*[:.)—–-]/i;

/** `Layer 5: text` (`NUMBERED_HEAD` then `\s*(.+)$`): kind, number, and
 * text, or null. */
function numberedLine(line: string): { kind: string; number: string; text: string } | null {
  const head = NUMBERED_HEAD.exec(line);
  const text = head && lineRest(line.slice(head[0].length));
  return head && text !== null ? { kind: head[1]!, number: head[2]!, text: text.trim() } : null;
}

/** "Step 1: …" lists become a flow; "Layer 5: …" lists become a stacked
 * block diagram in list order (outermost first, as written). */
function convertNumberedList(text: string): ConvertedDiagram | null {
  const lines = text.replace(/\r\n/g, "\n").split("\n").map((line) => line.trim()).filter(Boolean);
  const items: { kind: string; number: string; text: string }[] = [];
  let title = "";
  for (const [index, line] of lines.entries()) {
    const item = numberedLine(line);
    if (item) {
      items.push(item);
      continue;
    }
    if (index === 0 && isHeadingLine(line)) {
      title = line.replace(/:$/, "");
      continue;
    }
    return null;
  }
  if (items.length < 3) return null;
  const kind = items[0]!.kind.toLowerCase();
  if (!items.every((item) => item.kind.toLowerCase() === kind)) return null;
  const front = title ? `---\ntitle: ${title}\n---\n` : "";
  if (["step", "stage", "phase"].includes(kind)) {
    const horizontal = items.length <= 4 && items.every((item) => item.text.length <= 36);
    const out = [`flowchart ${horizontal ? "LR" : "TD"}`];
    items.forEach((item, index) => {
      out.push(`  s${index + 1}["\`**${item.kind} ${item.number}**\n${item.text.replace(/["`]/g, "'")}\`"]`);
      if (index > 0) out.push(`  s${index} --> s${index + 1}`);
    });
    return withinConvertedLimit({ source: front + out.join("\n") });
  }
  const out = ["block-beta", "  columns 1"];
  items.forEach((item, index) => {
    out.push(`  l${index + 1}["${item.kind} ${item.number} — ${item.text.replace(/["`]/g, "'")}"]`);
  });
  // Alternate soft bands from the outside in; the innermost layer is the
  // deep core in brand ink. (Hexes snap to palette roles at render time.)
  items.forEach((_, index) => {
    const tone = index === items.length - 1 ? "#12384a" : index % 2 === 0 ? "#e4f3f5" : "#f4f8f9";
    out.push(`  style l${index + 1} fill:${tone}`);
  });
  return withinConvertedLimit({ source: front + out.join("\n") });
}

const BOX_CORNERS_TL = new Set(["┌", "╭", "╔", "+"]);
const BOX_CORNERS_TR = new Set(["┐", "╮", "╗", "+"]);
const BOX_CORNERS_BL = new Set(["└", "╰", "╚", "+"]);
const BOX_CORNERS_BR = new Set(["┘", "╯", "╝", "+"]);
const BOX_H = new Set(["─", "━", "═", "-", "=", "┬", "┴", "╤", "╧", "+", "┼"]);
const BOX_V = new Set(["│", "┃", "║", "|", "├", "┤", "╟", "╢", "+", "┼"]);
const H_CONNECT = /^[\s─━═\-=~.·>▶►→<◀←]*$/;
const V_CONNECT = new Set(["│", "┃", "|", "v", "V", "▼", "↓", "^", "▲", "↑", ":", "┊", " "]);

type Box = { top: number; left: number; bottom: number; right: number; label: string };

export function looksLikeBoxArt(text: string): boolean {
  return (text.match(/[┌┐└┘╭╮╰╯╔╗╚╝]/g)?.length ?? 0) >= 4 || /\+-{2,}\+/.test(text);
}

type Grid = string[][];

function cellAt(grid: Grid, row: number, col: number): string {
  return grid[row]?.[col] ?? " ";
}

/** The column of the top-right corner for a box whose top-left is at
 * (top, left), or -1. A "+" box's run of "-" ends at the closing "+". */
function boxRight(grid: Grid, top: number, left: number): number {
  let right = left + 1;
  while (BOX_H.has(cellAt(grid, top, right)) && !BOX_CORNERS_TR.has(cellAt(grid, top, right))) right += 1;
  return right - left >= 3 && BOX_CORNERS_TR.has(cellAt(grid, top, right)) ? right : -1;
}

/** The row of the bottom-left corner below (top, left), or -1. */
function boxBottom(grid: Grid, top: number, left: number): number {
  let bottom = top + 1;
  while (bottom < grid.length && BOX_V.has(cellAt(grid, bottom, left)) && !BOX_CORNERS_BL.has(cellAt(grid, bottom, left))) bottom += 1;
  return BOX_CORNERS_BL.has(cellAt(grid, bottom, left)) && bottom - top >= 2 ? bottom : -1;
}

function hasRightSide(grid: Grid, top: number, bottom: number, right: number): boolean {
  if (!BOX_CORNERS_BR.has(cellAt(grid, bottom, right))) return false;
  for (let row = top + 1; row < bottom; row += 1) if (!BOX_V.has(cellAt(grid, row, right))) return false;
  return true;
}

/** The box whose top-left corner is at (top, left), or null. */
function boxAt(grid: Grid, top: number, left: number): Box | null {
  if (!BOX_CORNERS_TL.has(cellAt(grid, top, left))) return null;
  const right = boxRight(grid, top, left);
  const bottom = right < 0 ? -1 : boxBottom(grid, top, left);
  if (bottom < 0 || !hasRightSide(grid, top, bottom, right)) return null;
  const label = Array.from({ length: bottom - top - 1 }, (_, offset) => (grid[top + 1 + offset] ?? []).slice(left + 1, right).join("").trim())
    .filter(Boolean)
    .join("\n");
  return { top, left, bottom, right, label };
}

/** Every box drawn in the grid, leaves only (containers that wrap other
 * boxes are dropped). Past the fallback's bound on boxes the drawing is
 * too large (DiagramTooLarge), found out as the count passes it: the
 * comparisons of every box with every other then stay within the bound. */
function findBoxes(grid: Grid): Box[] {
  const boxes: Box[] = [];
  for (let top = 0; top < grid.length; top += 1) {
    for (let left = 0; left < (grid[top]?.length ?? 0); left += 1) {
      const box = boxAt(grid, top, left);
      if (box) boxes.push(box);
      if (boxes.length > DIAGRAM_LIMITS.fallbackNodes) throw new DiagramTooLarge(`more than ${DIAGRAM_LIMITS.fallbackNodes} boxes`);
    }
  }
  const wraps = (box: Box, other: Box) => other !== box && other.top > box.top && other.bottom < box.bottom && other.left > box.left && other.right < box.right;
  return boxes.filter((box) => !boxes.some((other) => wraps(box, other)));
}

type BoxEdge = { from: number; to: number; label: string; both: boolean; undirected: boolean };

/** Words on a line between two boxes: the first run is the arrow's label. */
const BOX_LINE_LABEL = /[A-Za-z0-9][\w\s'/&-]*[A-Za-z0-9]|[A-Za-z0-9]/;
/** A character that is neither part of a line (H_CONNECT) nor of its label:
 * a box side or corner is one. Two boxes with one between them on a row are
 * never joined on that row. */
const H_BLOCKER = /[^\s─━═\-=~.·>▶►→<◀←\w'/&]/;
const NO_BLOCKER = 0x7fffffff;

/** The drawing read once for the arrow search: for each row, where the next
 * blocker stands from each column; for each column, the rows (in order)
 * where something other than a space is drawn. Each check between two
 * boxes then reads only what lies between them, not every cell again. */
type BoxLines = { grid: Grid; blockers: Int32Array[]; columns: number[][] };

function nextBlockers(row: string[]): Int32Array {
  const next = new Int32Array(row.length + 1);
  next[row.length] = NO_BLOCKER;
  for (let col = row.length - 1; col >= 0; col -= 1) next[col] = H_BLOCKER.test(row[col]!) ? col : next[col + 1]!;
  return next;
}

function boxLines(grid: Grid): BoxLines {
  const columns: number[][] = [];
  grid.forEach((row, rowIndex) =>
    row.forEach((cell, col) => {
      if (cell !== " ") (columns[col] ??= []).push(rowIndex);
    }),
  );
  return { grid, blockers: grid.map(nextBlockers), columns };
}

/** The arrow a run of text between two boxes on one row draws, or null. */
function rowEdge(between: string, ai: number, bi: number): BoxEdge | null {
  if (!between.trim()) return null;
  if (!H_CONNECT.test(between.replace(BOX_LINE_LABEL, "")) || !/[─━═\-=~>▶►→<◀←]/.test(between)) return null;
  const right = /[>▶►→]\s*$/.test(between.trimEnd()) || /[>▶►→]/.test(between.slice(-3));
  const left = /^\s*[<◀←]/.test(between);
  const label = (BOX_LINE_LABEL.exec(between)?.[0] ?? "").trim();
  if (left && !right) return { from: bi, to: ai, label, both: false, undirected: false };
  return { from: ai, to: bi, label, both: left && right, undirected: !left && !right };
}

/** An arrow from box a, on its left, to box b on a row they share. */
function horizontalEdge(lines: BoxLines, a: Box, b: Box, ai: number, bi: number): BoxEdge | null {
  if (a.right >= b.left) return null;
  const from = a.right + 1;
  for (let row = Math.max(a.top, b.top); row <= Math.min(a.bottom, b.bottom); row += 1) {
    const next = lines.blockers[row]!;
    if ((from < next.length ? next[from]! : NO_BLOCKER) < b.left) continue;
    const edge = rowEdge((lines.grid[row] ?? []).slice(from, b.left).join(""), ai, bi);
    if (edge) return edge;
  }
  return null;
}

/** The first index in the ascending `rows` at or after `row`. */
function firstRowFrom(rows: readonly number[], row: number): number {
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (rows[middle]! < row) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** What is drawn in one column between rows `from` and `to` (not counting
 * `to`): null when nothing is, or when something there is not a line. */
function columnMarks(lines: BoxLines, col: number, from: number, to: number): { down: boolean; up: boolean } | null {
  const rows = lines.columns[col] ?? [];
  const first = firstRowFrom(rows, from);
  const marks = { down: false, up: false };
  let index = first;
  for (; index < rows.length && rows[index]! < to; index += 1) {
    const cell = lines.grid[rows[index]!]![col]!;
    if (!V_CONNECT.has(cell)) return null;
    marks.down ||= /[vV▼↓]/.test(cell);
    marks.up ||= /[\^▲↑]/.test(cell);
  }
  return index > first ? marks : null;
}

/** An arrow from box a, above, to box b in a column they share. */
function verticalEdge(lines: BoxLines, a: Box, b: Box, ai: number, bi: number): BoxEdge | null {
  if (a.bottom >= b.top) return null;
  for (let col = Math.max(a.left + 1, b.left + 1); col < Math.min(a.right, b.right); col += 1) {
    const marks = columnMarks(lines, col, a.bottom + 1, b.top);
    if (!marks) continue;
    if (marks.up && !marks.down) return { from: bi, to: ai, label: "", both: false, undirected: false };
    return { from: ai, to: bi, label: "", both: marks.up && marks.down, undirected: !marks.up && !marks.down };
  }
  return null;
}

/** Every arrow between the boxes (a row first, then a column, for each
 * pair), and whether rows or columns carry more of them. */
function boxEdges(grid: Grid, boxes: Box[]): { edges: BoxEdge[]; across: boolean } {
  const lines = boxLines(grid);
  const edges: BoxEdge[] = [];
  let across = 0;
  boxes.forEach((a, ai) => {
    boxes.forEach((b, bi) => {
      if (ai === bi) return;
      const sideways = horizontalEdge(lines, a, b, ai, bi);
      const edge = sideways ?? verticalEdge(lines, a, b, ai, bi);
      if (edge) edges.push(edge);
      if (edge) across += sideways ? 1 : -1;
    });
  });
  return { edges, across: across >= 0 };
}

/** Lines of words outside every box, kept as the diagram's notes. */
function boxArtNotes(rows: string[], boxes: Box[]): string[] {
  const opened = new Int32Array(rows.length + 1);
  for (const box of boxes) {
    opened[box.top] += 1;
    opened[box.bottom + 1] -= 1;
  }
  const notes: string[] = [];
  let inside = 0;
  rows.forEach((row, index) => {
    inside += opened[index]!;
    const words = row.trim();
    if (inside === 0 && words && /[A-Za-z]{3}/.test(words) && !/[┌┐└┘│─]/.test(words)) notes.push(words);
  });
  return notes;
}

function convertBoxArt(text: string): ConvertedDiagram | null {
  if (!looksLikeBoxArt(text)) return null;
  const rows = text.replace(/\r\n/g, "\n").split("\n");
  const grid = rows.map((row) => Array.from(row));
  const boxes = findBoxes(grid).filter((box) => box.label);
  if (boxes.length < 2) return null;
  const { edges, across } = boxEdges(grid, boxes);
  const outside = boxArtNotes(rows, boxes);
  const out = [`flowchart ${across ? "LR" : "TD"}`];
  boxes.forEach((box, index) => {
    const lines = box.label.split("\n").map((line) => line.replace(/["`]/g, "'"));
    const label = lines.length > 1 ? `"\`**${lines[0]}**\n${lines.slice(1).join("\n")}\`"` : mermaidLabel(lines[0] ?? "");
    out.push(`  b${index + 1}[${label}]`);
  });
  for (const edge of edges) {
    const arrow = edge.undirected ? "---" : edge.both ? "<-->" : "-->";
    out.push(`  b${edge.from + 1} ${arrow}${edge.label ? `|${mermaidLabel(edge.label)}|` : ""} b${edge.to + 1}`);
  }
  return withinConvertedLimit({ source: out.join("\n"), notes: outside.length ? outside : undefined });
}

/** Converts a text-fence drawing into Mermaid, or null when the text is not
 * clearly a diagram. Order matters: box art first (it also contains arrows),
 * then numbered lists, then arrow chains. */
export function convertTextDiagram(text: string): ConvertedDiagram | null {
  if (!text.trim()) return null;
  return convertBoxArt(text) ?? convertNumberedList(text) ?? convertArrowChains(text);
}
