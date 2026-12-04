/** Structured editing for Mermaid flowchart sources.
 *
 * The diagram editor lets non-technical readers retitle, reword, delete, and
 * add boxes without touching Mermaid syntax. Edits are surgical text splices
 * against the original source so everything the parser does not model —
 * classDefs, styles, comments, subgraphs, init directives — survives verbatim.
 */

import { leadingSpace, statementsStart } from "./diagramOutlineTypes";

export type DiagramStatement = {
  start: number;
  end: number;
  text: string;
};

export type EditableDiagramNode = {
  id: string;
  /** First label line with markdown bold markers stripped. */
  title: string;
  /** Remaining label lines joined with newlines. */
  detail: string;
  statementIndex: number;
};

export type DiagramEditModel = {
  /** True when the source is a flowchart/graph and box-level editing applies. */
  editable: boolean;
  nodes: EditableDiagramNode[];
};

/** Bracket pairs for flowchart node shapes, longest openers first so `[[` is
 * never misread as `[`. */
const NODE_SHAPES: Array<[string, string]> = [
  ["([", "])"],
  ["[[", "]]"],
  ["[(", ")]"],
  ["((", "))"],
  ["{{", "}}"],
  ["[/", "/]"],
  ["[\\", "\\]"],
  ["[", "]"],
  ["(", ")"],
  ["{", "}"],
  [">", "]"],
];

const STATEMENT_KEYWORDS = new Set([
  "flowchart",
  "graph",
  "subgraph",
  "end",
  "classdef",
  "class",
  "style",
  "linkstyle",
  "click",
  "direction",
  "acctitle",
  "accdescr",
]);

/** Splits a Mermaid source into statements: one per newline, except newlines
 * inside markdown-string labels ("`…`"), which belong to their statement. */
export function splitDiagramStatements(source: string): DiagramStatement[] {
  const statements: DiagramStatement[] = [];
  let start = 0;
  let inQuote = false;
  let quoteIsMarkdown = false;
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (inQuote) {
      if (char === '"' && (!quoteIsMarkdown || source[index - 1] === "`")) inQuote = false;
      continue;
    }
    if (char === '"') {
      inQuote = true;
      quoteIsMarkdown = source[index + 1] === "`";
      continue;
    }
    if (char === "\n") {
      statements.push({ start, end: index, text: source.slice(start, index) });
      start = index + 1;
    }
  }
  statements.push({ start, end: source.length, text: source.slice(start) });
  return statements;
}

/** The source's statements with front matter (`---` … `---` above the
 * header) emptied: it is kept as written, never read as boxes. */
function diagramStatements(source: string): DiagramStatement[] {
  const statements = splitDiagramStatements(source);
  const start = statementsStart(statements.map((statement) => statement.text));
  return statements.map((statement, index) => (index < start ? { ...statement, text: "" } : statement));
}

function statementKeyword(text: string): string {
  return (/^\s*([A-Za-z]+)/.exec(text)?.[1] ?? "").toLowerCase();
}

/** Text with quoted spans blanked out (same length), so operator and token
 * scans never match inside label text. */
function maskQuotedSpans(text: string): string {
  let masked = "";
  let inQuote = false;
  let quoteIsMarkdown = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (inQuote) {
      if (char === '"' && (!quoteIsMarkdown || text[index - 1] === "`")) {
        inQuote = false;
        masked += '"';
      } else {
        masked += " ";
      }
      continue;
    }
    if (char === '"') {
      inQuote = true;
      quoteIsMarkdown = text[index + 1] === "`";
    }
    masked += char;
  }
  return masked;
}

/** A box mentioned in a statement: `id`, `id[label]`, `id((label)):::class`.
 * Offsets are within the statement text. */
type NodeRef = {
  id: string;
  start: number;
  end: number;
  /** The label between the shape brackets, when this mention names the box. */
  label?: { start: number; end: number };
};

const NODE_ID = /[A-Za-z][A-Za-z0-9_]*(?:-[A-Za-z0-9_]+)*/y;
/** Mermaid's links, plus the `->`, `=>`, and arrow characters models write,
 * which the drawing repairs into links before it draws. */
const ARROW = /<?(?:-{2,}[>xo]?|={2,}[>xo]?|-\.+-?[>xo]?|~{3,}|->|=>|[→⟶⇒])/y;
const CLASS_SUFFIX = /:::[A-Za-z0-9_,-]+/y;

function blankOut(text: string, pattern: RegExp, keep: (match: RegExpExecArray) => [number, number]): string {
  let result = text;
  for (const match of text.matchAll(new RegExp(pattern.source, "g"))) {
    const [from, to] = keep(match as RegExpExecArray);
    const at = (match.index ?? 0) + from;
    result = result.slice(0, at) + " ".repeat(to - from) + result.slice(at + (to - from));
  }
  return result;
}

/** Statement text with label text blanked (same length): quoted strings,
 * `|edge labels|`, and `-- words -->` edge labels, so a scan only meets ids,
 * shape brackets, and arrows. */
function maskStatement(text: string): string {
  // A `// comment` a model adds is dropped by the drawing's repair.
  const quoted = maskQuotedSpans(text).replace(/(^|\s)\/\/.*$/, (match) => " ".repeat(match.length));
  const piped = blankOut(quoted, /\|[^|\n]*\|/, (match) => [1, match[0].length - 1]);
  return blankOut(piped, /(?:--|==|-\.)\s+([^-=.>|\s][^>|]*?)\s+(?=-->|==>|\.->|---|--x|--o)/, (match) => {
    const from = match[0].indexOf(match[1]);
    return [from, from + match[1].length];
  });
}

function sticky(pattern: RegExp, text: string, at: number): string | null {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0] ?? null;
}

/** The label brackets after an id at `at`, or null. */
function shapeAt(masked: string, at: number): { labelStart: number; labelEnd: number; end: number } | null {
  const shape = NODE_SHAPES.find(([opener]) => opener !== ">" && masked.startsWith(opener, at));
  if (!shape) return null;
  const [opener, closer] = shape;
  const labelStart = at + opener.length;
  const labelEnd = masked.indexOf(closer, labelStart);
  return labelEnd < 0 ? null : { labelStart, labelEnd, end: labelEnd + closer.length };
}

/** Every box mentioned in one statement, in order. Header, subgraph, style,
 * and other keyword statements mention none. */
/** The id that starts at `at`, or null (mid-word, or a keyword such as `end`). */
function idAt(masked: string, at: number): string | null {
  if (/[A-Za-z0-9_]/.test(masked[at - 1] ?? "")) return null;
  const id = sticky(NODE_ID, masked, at);
  return id && !STATEMENT_KEYWORDS.has(id) ? id : null;
}

/** Length of the link (`-->`, `&`, …) that starts at `at`, or 0. */
function joinAt(masked: string, at: number): number {
  return sticky(ARROW, masked, at)?.length ?? (masked[at] === "&" ? 1 : 0);
}

/** One mention: the id, then its label brackets and `:::class` when present. */
function readRef(masked: string, at: number, id: string): NodeRef {
  const ref: NodeRef = { id, start: at, end: at + id.length };
  const shape = shapeAt(masked, ref.end);
  if (shape) {
    ref.label = { start: shape.labelStart, end: shape.labelEnd };
    ref.end = shape.end;
  }
  ref.end += sticky(CLASS_SUFFIX, masked, ref.end)?.length ?? 0;
  return ref;
}

function readsBoxes(text: string): boolean {
  return !STATEMENT_KEYWORDS.has(statementKeyword(text)) && !text.trim().startsWith("%%");
}

function scanStatement(text: string): { refs: NodeRef[]; spaced: boolean } {
  const refs: NodeRef[] = [];
  if (!readsBoxes(text)) return { refs, spaced: false };
  const masked = maskStatement(text);
  // Two mentions with nothing joining them (`User Login --> …`) are an id
  // written with spaces, which no reading of the source can trust.
  let spaced = false;
  let joined = true;
  let at = 0;
  while (at < masked.length) {
    const join = joinAt(masked, at);
    const id = join ? null : idAt(masked, at);
    if (join) joined = true;
    if (!id) {
      at += join || 1;
      continue;
    }
    spaced ||= !joined;
    joined = false;
    const ref = readRef(masked, at, id);
    refs.push(ref);
    at = ref.end;
  }
  return { refs, spaced };
}

function nodeRefs(text: string): NodeRef[] {
  return scanStatement(text).refs;
}

/** Ids given to subgraphs: they group boxes but are not boxes themselves. */
function subgraphIds(statements: DiagramStatement[]): Set<string> {
  const ids = new Set<string>();
  for (const statement of statements) {
    const match = /^\s*subgraph\s+([A-Za-z][A-Za-z0-9_-]*)/i.exec(statement.text);
    if (match) ids.add(match[1]);
  }
  return ids;
}

type FlowchartBox = {
  id: string;
  /** Statement of the box's first mention, which fixes its place in the layout. */
  firstStatement: number;
  /** The subgraph statement the box first appears inside, or -1. */
  scope: number;
  /** The first mention that names the box. */
  named?: { statement: number; ref: NodeRef };
};

function isFlowchart(statements: DiagramStatement[]): boolean {
  const kind = statements.map((statement) => statementKeyword(statement.text)).find((word) => word !== "");
  return kind === "flowchart" || kind === "graph";
}

/** A flowchart whose every statement reads cleanly as boxes and arrows. */
function isReadableFlowchart(statements: DiagramStatement[]): boolean {
  return isFlowchart(statements) && !statements.some((statement) => scanStatement(statement.text).spaced);
}

/** Every box in first-mention order (the order Mermaid lays them out in). */
/** For each statement, the subgraph statement it sits inside, or -1. */
function statementScopes(statements: DiagramStatement[]): number[] {
  const open: number[] = [];
  return statements.map((statement, index) => {
    const keyword = statementKeyword(statement.text);
    if (keyword === "end") open.pop();
    const scope = open[open.length - 1] ?? -1;
    if (keyword === "subgraph") open.push(index);
    return scope;
  });
}

function flowchartBoxes(statements: DiagramStatement[]): FlowchartBox[] {
  const groups = subgraphIds(statements);
  const boxes = new Map<string, FlowchartBox>();
  const scopes = statementScopes(statements);
  statements.forEach((statement, index) => {
    for (const ref of nodeRefs(statement.text)) {
      if (groups.has(ref.id)) continue;
      const box = boxes.get(ref.id) ?? { id: ref.id, firstStatement: index, scope: scopes[index] };
      if (!box.named && ref.label) box.named = { statement: index, ref };
      boxes.set(ref.id, box);
    }
  });
  return [...boxes.values()];
}

/** Text without one pair of `mark` around it, when it has both. */
function unwrap(text: string, mark: string): string {
  return text.length >= 2 && text.startsWith(mark) && text.endsWith(mark) ? text.slice(1, -1) : text;
}

/** A label's lines, without blank lines at either end. */
function labelLines(text: string): string[] {
  const lines = text
    .replace(/<br\s*\/?>/gi, "\n")
    .split("\n")
    .map((line) => line.trim());
  const first = lines.findIndex((line) => line !== "");
  const end = lines.length - [...lines].reverse().findIndex((line) => line !== "");
  return first < 0 ? [] : lines.slice(first, end);
}

function decodeLabel(raw: string): { title: string; detail: string } {
  const [title = "", ...detail] = labelLines(unwrap(unwrap(raw.trim(), '"'), "`"));
  return { title: title.replace(/^\*\*(.*)\*\*$/, "$1"), detail: detail.join("\n") };
}

/** Label text that cannot terminate the quoted/markdown string early. */
function sanitizeLabelLine(line: string): string {
  return line.replace(/`/g, "'").replace(/"/g, "'").trim();
}

function encodeLabel(title: string, detail: string): string {
  const titleLine = sanitizeLabelLine(title) || "Untitled";
  const detailLines = detail
    .split("\n")
    .map(sanitizeLabelLine)
    .filter((line) => line !== "");
  if (detailLines.length === 0) return `"${titleLine}"`;
  return `"\`**${titleLine}**\n${detailLines.join("\n")}\`"`;
}

export function parseDiagramModel(source: string): DiagramEditModel {
  const statements = diagramStatements(source);
  if (!isReadableFlowchart(statements)) return { editable: false, nodes: [] };
  const nodes = flowchartBoxes(statements).map((box): EditableDiagramNode => {
    if (!box.named) return { id: box.id, title: box.id, detail: "", statementIndex: box.firstStatement };
    const { statement, ref } = box.named;
    const label = ref.label!;
    const { title, detail } = decodeLabel(statements[statement].text.slice(label.start, label.end));
    return { id: box.id, title, detail, statementIndex: statement };
  });
  return { editable: true, nodes };
}

type Splice = { start: number; end: number; text: string };

/** Applies splices (absolute offsets, non-overlapping) from the end backwards. */
function applySplices(source: string, splices: Splice[]): string {
  return [...splices]
    .sort((a, b) => b.start - a.start)
    .reduce((result, splice) => result.slice(0, splice.start) + splice.text + result.slice(splice.end), source);
}

function spliceStatement(source: string, statement: DiagramStatement, replacement: string | null): string {
  if (replacement !== null) {
    return source.slice(0, statement.start) + replacement + source.slice(statement.end);
  }
  // Removing a statement swallows its trailing newline so no blank line stays.
  const end = source[statement.end] === "\n" ? statement.end + 1 : statement.end;
  return source.slice(0, statement.start) + source.slice(end);
}

/** Rewrites one box's label everywhere it is named (a box never named gets
 * its label where it is first mentioned); returns null when there is no
 * such box. */
export function updateDiagramNodeText(source: string, nodeId: string, title: string, detail: string): string | null {
  const statements = diagramStatements(source);
  if (!isReadableFlowchart(statements)) return null;
  const label = encodeLabel(title, detail);
  const mentions = statements.flatMap((statement) =>
    nodeRefs(statement.text)
      .filter((ref) => ref.id === nodeId)
      .map((ref) => ({ at: statement.start, ref })),
  );
  if (!mentions.length) return null;
  const named = mentions.filter(({ ref }) => ref.label);
  if (!named.length) {
    const idEnd = mentions[0].at + mentions[0].ref.start + nodeId.length;
    return applySplices(source, [{ start: idEnd, end: idEnd, text: `[${label}]` }]);
  }
  return applySplices(
    source,
    named.map(({ at, ref }) => ({ start: at + ref.label!.start, end: at + ref.label!.end, text: label })),
  );
}

function referencesNode(maskedText: string, nodeId: string): boolean {
  return new RegExp(`(^|[^A-Za-z0-9_-])${nodeId}([^A-Za-z0-9_-]|$)`).test(maskedText);
}

/** A kept box of a statement, with the link text that joins it to the kept
 * box before it, or null when it starts a new chain. */
type ChainLink = { ref: NodeRef; join: string | null };

/** The statement's boxes without one of them. A box joined with `&` leaves
 * its partners' links in place (`A & B --> C` without B is `A --> C`);
 * anywhere else the chain breaks where the box was. */
function chainWithout(text: string, refs: NodeRef[], nodeId: string): ChainLink[] {
  const joins = refs.slice(1).map((ref, index) => text.slice(refs[index].end, ref.start));
  const kept: ChainLink[] = [];
  // The join the next kept box takes instead of its own; null breaks the chain.
  let bridge: string | null | undefined = null;
  refs.forEach((ref, index) => {
    const before: string | undefined = joins[index - 1];
    if (ref.id !== nodeId) {
      kept.push({ ref, join: bridge === undefined ? before : bridge });
      bridge = undefined;
    } else if (before?.trim() === "&") {
      bridge = undefined;
    } else {
      bridge = joins[index]?.trim() === "&" ? (before ?? null) : null;
    }
  });
  return kept;
}

/** What stays of an edge statement when one of its boxes is deleted: the
 * links between the other boxes, and each other box no remaining statement
 * mentions, so deleting one box never renames or drops another. */
function survivorsOf(statement: DiagramStatement, nodeId: string, mentionedElsewhere: Set<string>): string | null {
  const { text } = statement;
  const chains: ChainLink[][] = [];
  for (const link of chainWithout(text, nodeRefs(text), nodeId)) {
    if (link.join === null) chains.push([link]);
    else chains[chains.length - 1].push(link);
  }
  const named = new Set<string>();
  const lines = chains.flatMap((chain) => {
    const [{ ref }] = chain;
    const alone = chain.length === 1;
    if (alone && (named.has(ref.id) || (mentionedElsewhere.has(ref.id) && !ref.label))) return [];
    chain.forEach((link) => named.add(link.ref.id));
    return [chain.map((link) => `${link.join ?? ""}${text.slice(link.ref.start, link.ref.end)}`).join("")];
  });
  return lines.length ? lines.map((line) => leadingSpace(text) + line).join("\n") : null;
}

/** A `class` statement without the box: kept as is (undefined), rewritten
 * without it, or removed (null) when the box was its only member. */
function classListWithout(text: string, nodeId: string): string | null | undefined {
  const match = /^(\s*class\s+)([A-Za-z0-9_,\s-]+?)(\s+[A-Za-z0-9_-]+\s*)$/.exec(text);
  const ids = match ? match[2].split(",").map((token) => token.trim()).filter((token) => token !== "") : [];
  if (!match || !ids.includes(nodeId)) return undefined;
  const remaining = ids.filter((token) => token !== nodeId);
  return remaining.length > 0 ? `${match[1]}${remaining.join(",")}${match[3].replace(/\s*$/, "")}` : null;
}

/** What happens to one statement when a box is deleted: kept as is (undefined),
 * rewritten (a string), or removed (null). */
function statementWithoutNode(
  statement: DiagramStatement,
  nodeId: string,
  mentionedElsewhere: Set<string>,
): string | null | undefined {
  const keyword = statementKeyword(statement.text);
  if (keyword === "style" || keyword === "click") {
    return referencesNode(maskQuotedSpans(statement.text), nodeId) ? null : undefined;
  }
  if (keyword === "class") return classListWithout(statement.text, nodeId);
  const refs = nodeRefs(statement.text);
  if (!refs.some((ref) => ref.id === nodeId)) return undefined;
  return survivorsOf(statement, nodeId, mentionedElsewhere);
}

/** Deletes a box: where it is named, every arrow touching it, its
 * `style`/`click` lines, and its entry in `class` lists. Boxes it was joined
 * to keep their names. */
export function removeDiagramNode(source: string, nodeId: string): string {
  const statements = diagramStatements(source);
  const untouched = statements.filter((statement) => !nodeRefs(statement.text).some((ref) => ref.id === nodeId));
  const mentionedElsewhere = new Set(untouched.flatMap((statement) => nodeRefs(statement.text).map((ref) => ref.id)));
  let result = source;
  for (let index = statements.length - 1; index >= 0; index--) {
    const next = statementWithoutNode(statements[index], nodeId, mentionedElsewhere);
    if (next !== undefined) result = spliceStatement(result, statements[index], next);
  }
  return result;
}

/** The boxes that share a box's group, in layout order, and where it sits. */
function moveContext(statements: DiagramStatement[], nodeId: string) {
  const boxes = flowchartBoxes(statements);
  const box = boxes.find((candidate) => candidate.id === nodeId);
  if (!box) return null;
  const group = boxes.filter((candidate) => candidate.scope === box.scope);
  return { group, index: group.indexOf(box) };
}

/** Whether a box can move one place earlier (-1) or later (1) among the boxes
 * of its own group. */
export function canMoveDiagramNode(source: string, nodeId: string, direction: -1 | 1): boolean {
  const statements = diagramStatements(source);
  if (!isReadableFlowchart(statements)) return false;
  const context = moveContext(statements, nodeId);
  if (!context) return false;
  const target = context.index + direction;
  return target >= 0 && target < context.group.length;
}

function isBareMention(text: string): string | null {
  const refs = nodeRefs(text);
  return refs.length === 1 && text.trim() === refs[0].id ? refs[0].id : null;
}

/** Moves a box one place earlier or later among the boxes of its group.
 * Mermaid places boxes in the order they are first mentioned, so the move
 * writes that order out as bare mentions at the top of the group, replacing
 * any order written by an earlier move. Labels and arrows are untouched. */
export function moveDiagramNode(source: string, nodeId: string, direction: -1 | 1): string {
  if (!canMoveDiagramNode(source, nodeId, direction)) return source;
  const statements = diagramStatements(source);
  const { group, index } = moveContext(statements, nodeId)!;
  const order = group.map((box) => box.id);
  [order[index], order[index + direction]] = [order[index + direction], order[index]];
  const firstAt = Math.min(...group.map((box) => box.firstStatement));
  const anchor = statements[firstAt];
  const indent = leadingSpace(anchor.text);
  const block = order.map((id) => `${indent}${id}`).join("\n");
  const ordering = orderingStatements(statements, new Set(order), firstAt);
  let result = source;
  for (let at = statements.length - 1; at > firstAt; at--) {
    if (ordering.has(at)) result = spliceStatement(result, statements[at], null);
  }
  return spliceStatement(result, anchor, ordering.has(firstAt) ? block : `${block}\n${anchor.text}`);
}

/** Statements that only mention one of these boxes, in the group's own scope:
 * the order written by an earlier move, which this move replaces. */
function orderingStatements(statements: DiagramStatement[], members: Set<string>, firstAt: number): Set<number> {
  const scopes = statementScopes(statements);
  const found = new Set<number>();
  statements.forEach((statement, at) => {
    const bare = isBareMention(statement.text);
    if (at >= firstAt && bare !== null && members.has(bare) && scopes[at] === scopes[firstAt]) found.add(at);
  });
  return found;
}

function existingTokens(source: string): Set<string> {
  const tokens = new Set<string>();
  for (const match of maskQuotedSpans(source).matchAll(/[A-Za-z][A-Za-z0-9_-]*/g)) tokens.add(match[0]);
  return tokens;
}

/** Appends a new box (optionally linked from an existing one) and returns the
 * updated source plus the generated node id. */
export function addDiagramNode(
  source: string,
  title: string,
  detail: string,
  connectFromId?: string,
): { source: string; id: string } {
  const tokens = existingTokens(source);
  let counter = 1;
  let id = `BOX${counter}`;
  while (tokens.has(id)) {
    counter += 1;
    id = `BOX${counter}`;
  }
  const lines = [`  ${id}[${encodeLabel(title, detail)}]`];
  if (connectFromId) lines.push(`  ${connectFromId} --> ${id}`);
  const base = source.replace(/\s*$/, "");
  return { source: `${base}\n${lines.join("\n")}\n`, id };
}
