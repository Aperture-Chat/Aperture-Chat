/** Visual fallbacks for Mermaid (and similar) fences when mermaid.js cannot
 * draw. Chat must never sit on a code panel: these SVG-text diagrams keep the
 * data on screen in the shared diagram palette, then mermaid.js replaces
 * them when it succeeds. */

import { DIAGRAM_FONT_FAMILY, diagramPalette, type DiagramPalette } from "./diagramTheme";
import { diagramSvg, escapeXml, measureDiagramText, svgText, wrapDiagramText } from "./diagramText";
import { isMindmapSource, renderMindmapSvg } from "./diagramMindmap";
import { isMermaidTimelineSource, renderTimelineFallbackSvg } from "./mermaidTimeline";
import { DIAGRAM_LIMITS, DiagramTooLarge } from "./diagramLimits";
import { cleanDiagramSvg } from "./diagramSvgClean";
import { valueAt, withoutRuns } from "./textRuns";

export const FALLBACK_FONT_FAMILY = DIAGRAM_FONT_FAMILY;

const FLOW_HEADER = /^(?:graph|flowchart)\b(?:\s+(TB|TD|BT|RL|LR))?/i;
const SEQUENCE_HEADER = /^sequenceDiagram\b/i;
const PIE_HEADER = /^pie\b/i;
/** An arrow with its spaces and label. `(?<!\s)\s*|(?<=\s)` starts only at
 * the head of a run of spaces (or right after one an arrow before it took),
 * so a long run is not tried again at each of its spaces. */
const EDGE_SPLIT = /((?:(?<!\s)\s*|(?<=\s))(?:<-->|-->|---|-\.->|-\.-|==>|===|→|->)\s*(?:\|[^|]*\|\s*)?)/;

/** An SVG for any non-empty diagram source within DIAGRAM_LIMITS (null past
 * them: such a diagram is not drawn at all, never drawn in part). Timeline,
 * flowchart, sequence, and pie get structured drawings; everything else
 * becomes labeled cards. Never a `<pre>` listing. */
export function renderMermaidFallbackSvg(
  source: string,
  dark: boolean,
  fontFamily: string = FALLBACK_FONT_FAMILY,
): string | null {
  if (source.length > DIAGRAM_LIMITS.fallbackSourceChars) return null;
  try {
    // Chat puts this drawing on the page at once: it goes through the same
    // rebuilding as Mermaid's (diagramSvgClean.ts).
    const drawn = drawFallback(source, dark, fontFamily);
    return drawn ? cleanDiagramSvg(drawn) : null;
  } catch (error) {
    if (error instanceof DiagramTooLarge) return null;
    throw error;
  }
}

type FallbackDrawing = (source: string, dark: boolean, fontFamily: string) => string | null;

/** The drawing for each kind Aperture draws itself, by its source and its
 * first keyword line; anything else is drawn as cards. */
const KIND_DRAWINGS: ReadonlyArray<[(source: string, header: string) => boolean, FallbackDrawing]> = [
  [(source) => isMermaidTimelineSource(source), renderTimelineFallbackSvg],
  [(source) => isMindmapSource(source), renderMindmapSvg],
  [(_source, header) => FLOW_HEADER.test(header), renderFlowchartFallbackSvg],
  [(_source, header) => SEQUENCE_HEADER.test(header), renderSequenceFallbackSvg],
  [(_source, header) => PIE_HEADER.test(header), renderPieFallbackSvg],
];

function drawFallback(source: string, dark: boolean, fontFamily: string): string | null {
  const trimmed = source.replace(/\r\n/g, "\n").trim();
  if (!trimmed) return null;
  const header = firstKeywordLine(trimmed);
  const drawing = KIND_DRAWINGS.find(([matches]) => matches(trimmed, header))?.[1];
  return drawing?.(trimmed, dark, fontFamily) ?? renderCardFallbackSvg(trimmed, dark, fontFamily);
}

function firstKeywordLine(source: string): string {
  for (const line of source.split("\n")) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith("%%") && !trimmed.startsWith("#") && trimmed !== "---") return trimmed;
  }
  return "";
}

function arrowMarker(id: string, color: string) {
  return `<marker id="${id}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 1 1.2 L 9 5 L 1 8.8 z" fill="${color}" stroke="${color}" stroke-linejoin="round" /></marker>`;
}

function titleBlock(title: string, width: number, pad: number, palette: DiagramPalette) {
  if (!title) return { markup: "", height: 0 };
  const lines = wrapDiagramText(title, width - pad * 2, 17, 700);
  return {
    markup: svgText(lines, { x: width / 2, y: pad + 15, size: 17, lineHeight: 23, weight: 700, fill: palette.text, anchor: "middle" }),
    height: lines.length * 23 + 16,
  };
}

type FlowNode = { id: string; label: string; ink: boolean };

/** Past the fallback's bound the diagram is not drawn (DiagramTooLarge). */
function withinFallbackLimits(nodes: number, edges: number) {
  if (nodes > DIAGRAM_LIMITS.fallbackNodes) throw new DiagramTooLarge(`${nodes} boxes`);
  if (edges > DIAGRAM_LIMITS.fallbackEdges) throw new DiagramTooLarge(`${edges} arrows`);
}

/** The nodes in an order where every arrow that does not close a cycle points
 * forward: one depth-first walk from each node in reading order. */
function forwardOrder(order: string[], next: Map<string, string[]>): string[] {
  const seen = new Set<string>();
  const finished: string[] = [];
  for (const root of order) {
    if (seen.has(root)) continue;
    seen.add(root);
    const stack: Array<{ id: string; at: number }> = [{ id: root, at: 0 }];
    while (stack.length) {
      const top = stack[stack.length - 1]!;
      const child = next.get(top.id)?.[top.at++];
      if (child === undefined) {
        finished.push(stack.pop()!.id);
      } else if (!seen.has(child)) {
        seen.add(child);
        stack.push({ id: child, at: 0 });
      }
    }
  }
  return finished.reverse();
}

/** Rank = longest path from a root, so chains read in order. An arrow that
 * closes a cycle does not push its target down; the work is linear in boxes
 * and arrows (it was once a pass over every arrow per box). */
function successors(edges: { from: string; to: string }[]): Map<string, string[]> {
  const next = new Map<string, string[]>();
  for (const edge of edges) {
    const list = next.get(edge.from);
    if (list) list.push(edge.to);
    else next.set(edge.from, [edge.to]);
  }
  return next;
}

function flowRanks(order: string[], edges: { from: string; to: string }[]): Map<string, number> {
  const next = successors(edges);
  const sorted = forwardOrder(order, next);
  const position = new Map(sorted.map((id, index) => [id, index]));
  const rank = new Map(order.map((id) => [id, 0]));
  // Longest path over forward arrows only: one pass in order, linear.
  for (const id of sorted) {
    const below = (rank.get(id) ?? 0) + 1;
    const at = position.get(id) ?? 0;
    for (const to of next.get(id) ?? []) {
      if ((position.get(to) ?? 0) > at) rank.set(to, Math.max(rank.get(to) ?? 0, below));
    }
  }
  return rank;
}

type FlowEdge = { from: string; to: string; label: string };
type FlowGraph = { nodes: Map<string, FlowNode>; edges: FlowEdge[]; order: string[]; inkClasses: Set<string> };
type Point = { x: number; y: number };

/** Class names whose `classDef` fill is dark: their boxes are drawn in ink. */
function darkClasses(source: string): Set<string> {
  const ink = new Set<string>();
  for (const raw of source.split("\n")) {
    const classDef = /^\s*classDef\s+([\w-]+)\s/i.exec(raw);
    const fill = classDef ? lastFill(raw.slice(classDef[0].length)) : undefined;
    if (classDef && fill && isDarkHex(fill)) ink.add(classDef[1] ?? "");
  }
  return ink;
}

/** The last `fill: #hex` in a style list (the one that wins). */
function lastFill(styles: string): string | undefined {
  let fill: string | undefined;
  for (const match of styles.matchAll(/fill\s*:\s*(#[0-9a-f]{3,6})/gi)) fill = match[1];
  return fill;
}

const SKIPPED_FLOW_LINE = /^(subgraph|end|style|classDef|click|linkStyle|direction)\b/i;

function isSkippedFlowLine(trimmed: string): boolean {
  return !trimmed || trimmed.startsWith("%%") || trimmed.startsWith("#") || FLOW_HEADER.test(trimmed) || SKIPPED_FLOW_LINE.test(trimmed);
}

/** `class a,b name;` read in one pass: the ids and the class name, or null
 * when the line is not such a statement. */
export function flowClassLine(trimmed: string): { ids: string[]; className: string } | null {
  if (!/^class\s/.test(trimmed)) return null;
  const body = trimmed.slice(5).replace(/;$/, "").trimEnd();
  if (/[^\w,\s-]/.test(body)) return null;
  const className = /(?<![\w-])[\w-]+$/.exec(body)?.[0] ?? "";
  const before = body.slice(0, body.length - className.length);
  if (!className || before.length < 3 || !/\s$/.test(before)) return null;
  return { ids: before.split(",").map((part) => part.trim()), className };
}

function rememberNode(graph: FlowGraph, token: { id: string; label: string; className?: string }) {
  const { id, className } = token;
  const label = token.label.trim();
  let node = graph.nodes.get(id);
  if (!node) {
    graph.order.push(id);
    node = { id, label: label || id, ink: false };
    graph.nodes.set(id, node);
  }
  if (label && label !== id && (node.label === id || !node.label)) node.label = label;
  if (className && graph.inkClasses.has(className)) node.ink = true;
}

function markClassLine(graph: FlowGraph, line: { ids: string[]; className: string }) {
  if (!graph.inkClasses.has(line.className)) return;
  for (const id of line.ids) {
    const node = graph.nodes.get(id);
    if (node) node.ink = true;
  }
}

function addArrow(graph: FlowGraph, fromText: string, arrowText: string, toText: string) {
  const from = parseNodeToken(fromText);
  const to = parseNodeToken(toText);
  if (!from || !to) return;
  rememberNode(graph, from);
  rememberNode(graph, to);
  const label = cleanLabel(/\|([^|]*)\|/.exec(arrowText)?.[1]?.trim() ?? "");
  graph.edges.push({ from: from.id, to: to.id, label });
}

/** A line of arrows: each `from → to` pair becomes an arrow. */
function addArrowLine(graph: FlowGraph, parts: string[]) {
  for (let index = 0; index + 2 < parts.length; index += 2) addArrow(graph, parts[index]!, parts[index + 1]!, parts[index + 2]!);
}

function readFlowLine(graph: FlowGraph, raw: string) {
  const trimmed = raw.trim();
  if (isSkippedFlowLine(trimmed)) return;
  const classLine = flowClassLine(trimmed);
  if (classLine) return markClassLine(graph, classLine);
  const parts = trimmed.split(EDGE_SPLIT).filter((part) => part.length > 0);
  if (parts.length >= 3) return addArrowLine(graph, parts);
  const node = parseNodeToken(trimmed);
  if (node) rememberNode(graph, node);
}

function parseFlowchart(source: string): FlowGraph {
  const graph: FlowGraph = { nodes: new Map(), edges: [], order: [], inkClasses: darkClasses(source) };
  for (const raw of source.split("\n")) readFlowLine(graph, raw);
  return graph;
}

function largest(values: Iterable<number>, floor: number): number {
  let most = floor;
  for (const value of values) most = Math.max(most, value);
  return most;
}

function flowLevels(order: string[], rank: Map<string, number>): Map<number, string[]> {
  const levels = new Map<number, string[]>();
  for (const id of order) {
    const level = rank.get(id) ?? 0;
    const list = levels.get(level);
    if (list) list.push(id);
    else levels.set(level, [id]);
  }
  return levels;
}

const FLOW_BOX_WIDTH = 180;
const FLOW_GAP_MAIN = 64;
const FLOW_GAP_CROSS = 24;
const FLOW_PAD = 28;

type FlowLayout = {
  horizontal: boolean;
  boxHeight: number;
  width: number;
  height: number;
  title: { markup: string; height: number };
  wrapped: Map<string, string[]>;
  positions: Map<string, Point>;
};

/** Where each level's boxes sit, centred across the drawing. */
function flowPositions(levels: Map<number, string[]>, layout: Omit<FlowLayout, "positions">, content: { width: number; height: number }) {
  const positions = new Map<string, Point>();
  const top = FLOW_PAD + layout.title.height;
  const { boxHeight } = layout;
  for (const [level, ids] of levels) {
    const breadth = ids.length;
    ids.forEach((id, index) => {
      if (layout.horizontal) {
        const span = breadth * boxHeight + (breadth - 1) * FLOW_GAP_CROSS;
        positions.set(id, {
          x: (layout.width - content.width) / 2 + level * (FLOW_BOX_WIDTH + FLOW_GAP_MAIN),
          y: top + (content.height - span) / 2 + index * (boxHeight + FLOW_GAP_CROSS),
        });
      } else {
        const span = breadth * FLOW_BOX_WIDTH + (breadth - 1) * FLOW_GAP_CROSS;
        positions.set(id, { x: (layout.width - span) / 2 + index * (FLOW_BOX_WIDTH + FLOW_GAP_CROSS), y: top + level * (boxHeight + FLOW_GAP_MAIN) });
      }
    });
  }
  return positions;
}

function flowLayout(graph: FlowGraph, source: string, horizontal: boolean, palette: DiagramPalette): FlowLayout {
  const levels = flowLevels(graph.order, flowRanks(graph.order, graph.edges));
  const levelCount = largest(levels.keys(), 0) + 1;
  const maxBreadth = largest([...levels.values()].map((list) => list.length), 1);
  const wrapped = new Map(graph.order.map((id) => [id, wrapDiagramText(graph.nodes.get(id)?.label ?? id, FLOW_BOX_WIDTH - 24, 13.5, 500).slice(0, 4)]));
  const boxHeight = largest([...wrapped.values()].map((lines) => 22 + lines.length * 18), 48);
  const along = (count: number, size: number) => count * size + (count - 1) * FLOW_GAP_MAIN;
  const across = (count: number, size: number) => count * size + (count - 1) * FLOW_GAP_CROSS;
  const content = horizontal
    ? { width: along(levelCount, FLOW_BOX_WIDTH), height: across(maxBreadth, boxHeight) }
    : { width: across(maxBreadth, FLOW_BOX_WIDTH), height: along(levelCount, boxHeight) };
  const width = Math.max(content.width + FLOW_PAD * 2, 320);
  const title = titleBlock(diagramTitle(source), width, FLOW_PAD, palette);
  const height = FLOW_PAD + title.height + content.height + FLOW_PAD;
  const partial = { horizontal, boxHeight, width, height, title, wrapped };
  return { ...partial, positions: flowPositions(levels, partial, content) };
}

/** The curve between two boxes and where its label sits. */
function flowEdgeCurve(from: Point, to: Point, layout: FlowLayout) {
  const { boxHeight } = layout;
  if (layout.horizontal) {
    const [x1, y1, x2, y2] = [from.x + FLOW_BOX_WIDTH, from.y + boxHeight / 2, to.x - 2, to.y + boxHeight / 2];
    const mid = (x1 + x2) / 2;
    return { d: `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`, labelX: mid, labelY: (y1 + y2) / 2 - 7 };
  }
  const [x1, y1, x2, y2] = [from.x + FLOW_BOX_WIDTH / 2, from.y + boxHeight, to.x + FLOW_BOX_WIDTH / 2, to.y - 2];
  const mid = (y1 + y2) / 2;
  return { d: `M${x1},${y1} C${x1},${mid} ${x2},${mid} ${x2},${y2}`, labelX: (x1 + x2) / 2, labelY: mid + 4 };
}

function flowEdgeMarkup(edge: FlowEdge, layout: FlowLayout, palette: DiagramPalette): string {
  const from = layout.positions.get(edge.from);
  const to = layout.positions.get(edge.to);
  if (!from || !to) return "";
  const { d, labelX, labelY } = flowEdgeCurve(from, to, layout);
  const path = `<path d="${d}" fill="none" stroke="${palette.edge}" stroke-width="1.7" stroke-linecap="round" marker-end="url(#aperture-fallback-arrow)" />`;
  if (!edge.label) return path;
  const labelWidth = measureDiagramText(edge.label, 12, 500) + 12;
  return (
    path +
    `<rect x="${labelX - labelWidth / 2}" y="${labelY - 13}" width="${labelWidth}" height="19" rx="5" fill="${palette.canvas}" />` +
    svgText([edge.label], { x: labelX, y: labelY, size: 12, weight: 500, fill: palette.muted, anchor: "middle" })
  );
}

function flowNodeMarkup(node: FlowNode, layout: FlowLayout, palette: DiagramPalette): string {
  const pos = layout.positions.get(node.id);
  if (!pos) return "";
  const lines = layout.wrapped.get(node.id) ?? [node.id];
  const look = node.ink
    ? { fill: palette.ink, stroke: palette.inkBorder, text: palette.inkText }
    : { fill: palette.node.fill, stroke: palette.node.border, text: palette.node.text };
  const textTop = pos.y + (layout.boxHeight - lines.length * 18) / 2 + 13;
  return (
    `<rect x="${pos.x}" y="${pos.y}" width="${FLOW_BOX_WIDTH}" height="${layout.boxHeight}" rx="10" fill="${look.fill}" stroke="${look.stroke}" stroke-width="1.3" />` +
    svgText(lines, { x: pos.x + FLOW_BOX_WIDTH / 2, y: textTop, size: 13.5, lineHeight: 18, weight: 500, fill: look.text, anchor: "middle" })
  );
}

function renderFlowchartFallbackSvg(source: string, dark: boolean, fontFamily: string): string | null {
  const palette = diagramPalette(dark);
  const graph = parseFlowchart(source);
  if (!graph.nodes.size) return null;
  withinFallbackLimits(graph.order.length, graph.edges.length);
  const direction = (FLOW_HEADER.exec(firstKeywordLine(source))?.[1] ?? "TD").toUpperCase();
  const layout = flowLayout(graph, source, direction === "LR" || direction === "RL", palette);
  const parts = [layout.title.markup, ...graph.edges.map((edge) => flowEdgeMarkup(edge, layout, palette))];
  for (const id of graph.order) parts.push(flowNodeMarkup(graph.nodes.get(id)!, layout, palette));
  return diagramSvg(
    layout.width,
    layout.height,
    palette.canvas,
    fontFamily,
    diagramTitle(source) || "Flowchart diagram",
    `<defs>${arrowMarker("aperture-fallback-arrow", palette.edge)}</defs>${parts.join("")}`,
  );
}

function isDarkHex(hex: string) {
  const value = hex.replace("#", "");
  const full = value.length === 3 ? value.replace(/./g, (char) => char + char) : value;
  const [r, g, b] = [0, 2, 4].map((offset) => parseInt(full.slice(offset, offset + 2), 16));
  return (0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0)) / 255 < 0.42;
}

function parseNodeToken(token: string): { id: string; label: string; className?: string } | null {
  let trimmed = token.trim().replace(/;$/, "");
  const classSuffix = /:::([\w-]+)$/.exec(trimmed);
  if (classSuffix) trimmed = trimmed.slice(0, -classSuffix[0].length);
  if (!trimmed) return null;
  const shaped =
    /^([A-Za-z_][\w-]*)\s*(?:\[\[([\s\S]*)\]\]|\(\(([\s\S]*)\)\)|\[\(([\s\S]*)\)\]|\(\[([\s\S]*)\]\)|\{\{([\s\S]*)\}\}|\[([\s\S]*)\]|\(([\s\S]*)\)|\{([\s\S]*)\}|>([\s\S]*)\])?$/.exec(
      trimmed,
    );
  if (shaped) {
    const id = shaped[1]!;
    const raw = shaped.slice(2).find((value) => value !== undefined) ?? id;
    return { id, label: cleanLabel(raw) || id, className: classSuffix?.[1] };
  }
  const loose = /^([A-Za-z_][\w-]*)/.exec(trimmed);
  if (loose && /^[\w\s'.,&-]+$/.test(trimmed)) {
    // A spaced name with no shape ("User Login") is one node, labeled as written.
    return { id: trimmed.replace(/\s+/g, "_"), label: trimmed, className: classSuffix?.[1] };
  }
  return loose ? { id: loose[1]!, label: loose[1]!, className: classSuffix?.[1] } : null;
}

type SequenceMessage = { from: string; to: string; label: string; dashed: boolean };
type SequenceModel = { participants: { id: string; label: string }[]; index: Map<string, number>; messages: SequenceMessage[] };

// (?=(\s+))\N takes a run of spaces whole, so a line that does not fit is not
// tried again at each of its spaces.
const PARTICIPANT_LINE = /^(?:participant|actor)(?=(\s+))\1(\w+)(?:(?=(\s+))\3as(?=(\s+))\4(.+))?$/i;
const MESSAGE_LINE = /^(\w+)\s*(-{1,2}>{1,2}|-->>|->>|--x|-x|-\))\s*[+-]?(\w+)\s*:(.*)$/;

function rememberParticipant(model: SequenceModel, id: string, label?: string) {
  const named = label?.trim();
  const at = model.index.get(id);
  if (at === undefined) {
    model.index.set(id, model.participants.length);
    model.participants.push({ id, label: named || id });
  } else if (named) {
    model.participants[at]!.label = named;
  }
}

function readSequenceLine(model: SequenceModel, raw: string) {
  const trimmed = raw.trim();
  if (!trimmed || SEQUENCE_HEADER.test(trimmed) || trimmed.startsWith("%%")) return;
  const participant = PARTICIPANT_LINE.exec(trimmed);
  if (participant) return rememberParticipant(model, participant[2]!, participant[5]?.replace(/^"|"$/g, ""));
  const message = MESSAGE_LINE.exec(trimmed);
  if (!message) return;
  rememberParticipant(model, message[1]!);
  rememberParticipant(model, message[3]!);
  model.messages.push({ from: message[1]!, to: message[3]!, label: message[4]!.trim(), dashed: message[2]!.startsWith("--") });
}

/** The participants and messages, counted against the fallback's bound as
 * they are read. */
function parseSequence(source: string): SequenceModel {
  const model: SequenceModel = { participants: [], index: new Map(), messages: [] };
  for (const raw of source.split("\n")) {
    readSequenceLine(model, raw);
    withinFallbackLimits(model.participants.length, model.messages.length);
  }
  return model;
}

const SEQUENCE_COLUMN = 170;

type SequenceLayout = { pad: number; startY: number; height: number; palette: DiagramPalette; xFor: (id: string) => number };

function sequenceParticipantMarkup(participant: { id: string; label: string }, layout: SequenceLayout): string {
  const { palette, startY } = layout;
  const x = layout.xFor(participant.id);
  const label = wrapDiagramText(participant.label, SEQUENCE_COLUMN - 34, 13, 600).slice(0, 2);
  const boxH = 16 + label.length * 17;
  return (
    `<line x1="${x}" y1="${startY + 10}" x2="${x}" y2="${layout.height - 18}" stroke="${palette.axis}" stroke-width="1.5" stroke-dasharray="4 4" />` +
    `<rect x="${x - (SEQUENCE_COLUMN - 24) / 2}" y="${startY - boxH + 6}" width="${SEQUENCE_COLUMN - 24}" height="${boxH}" rx="9" fill="${palette.ink}" stroke="${palette.inkBorder}" />` +
    svgText(label, { x, y: startY - boxH + 6 + 21, size: 13, lineHeight: 17, weight: 600, fill: palette.inkText, anchor: "middle" })
  );
}

function sequenceMessageMarkup(message: SequenceMessage, index: number, layout: SequenceLayout): string {
  const y = layout.startY + 44 + index * 46;
  const x1 = layout.xFor(message.from);
  const x2 = layout.xFor(message.to);
  const self = x1 === x2;
  const d = self ? `M${x1},${y - 8} C${x1 + 50},${y - 8} ${x1 + 50},${y + 10} ${x1 + 4},${y + 10}` : `M${x1},${y} L${x2 + (x2 > x1 ? -3 : 3)},${y}`;
  return (
    `<path d="${d}" fill="none" stroke="${layout.palette.edgeStrong}" stroke-width="1.6"${message.dashed ? ' stroke-dasharray="5 4"' : ""} marker-end="url(#aperture-fallback-arrow)" />` +
    svgText([message.label], { x: self ? x1 + 58 : (x1 + x2) / 2, y: y - 9, size: 13, fill: layout.palette.text, anchor: self ? "start" : "middle" })
  );
}

function renderSequenceFallbackSvg(source: string, dark: boolean, fontFamily: string): string | null {
  const palette = diagramPalette(dark);
  const model = parseSequence(source);
  if (!model.participants.length) return null;
  const pad = 28;
  const width = Math.max(pad * 2 + model.participants.length * SEQUENCE_COLUMN, 360);
  const titleMarkup = titleBlock(diagramTitle(source), width, pad, palette);
  const startY = pad + titleMarkup.height + 30;
  const height = startY + 30 + Math.max(model.messages.length, 1) * 46;
  const xFor = (id: string) => pad + SEQUENCE_COLUMN / 2 + (model.index.get(id) ?? 0) * SEQUENCE_COLUMN;
  const layout: SequenceLayout = { pad, startY, height, palette, xFor };
  const parts = [
    titleMarkup.markup,
    ...model.participants.map((participant) => sequenceParticipantMarkup(participant, layout)),
    ...model.messages.map((message, index) => sequenceMessageMarkup(message, index, layout)),
  ];
  return diagramSvg(
    width,
    height,
    palette.canvas,
    fontFamily,
    diagramTitle(source) || "Sequence diagram",
    `<defs>${arrowMarker("aperture-fallback-arrow", palette.edgeStrong)}</defs>${parts.join("")}`,
  );
}

/** A pie line `"Label" : 40` (or `Label: 1,200 %`): its label and value. The
 * label stops at the first colon (it can hold none); one pass each side. */
function pieSlice(line: string): { label: string; value: number } | null {
  const colon = line.indexOf(":");
  if (colon < 0) return null;
  const value = /^\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(?:%\s*)?$/.exec(line.slice(colon + 1));
  const label = pieLabel(line.slice(0, colon));
  return value && label ? { label: label.trim(), value: Number(value[1]!.replace(/,/g, "")) } : null;
}

/** `"Label"` or `Label`, with only spaces after a closing quote. */
function pieLabel(head: string): string | null {
  const open = head.startsWith('"') ? 1 : 0;
  const quote = head.indexOf('"', open);
  if (quote >= 0 && head.slice(quote + 1).trim()) return null;
  const label = head.slice(open, quote >= 0 ? quote : head.length);
  return label || null;
}

function pieSlices(source: string): { label: string; value: number }[] {
  const slices: { label: string; value: number }[] = [];
  for (const raw of source.split("\n")) {
    const trimmed = raw.trim();
    if (!trimmed || PIE_HEADER.test(trimmed) || /^title\s/i.test(trimmed) || trimmed.startsWith("%%")) continue;
    const slice = pieSlice(trimmed);
    if (slice) slices.push(slice);
    withinFallbackLimits(slices.length, 0);
  }
  return slices;
}

function renderPieFallbackSvg(source: string, dark: boolean, fontFamily: string): string | null {
  const palette = diagramPalette(dark);
  const slices = pieSlices(source);
  if (!slices.length) return null;

  const total = slices.reduce((sum, slice) => sum + slice.value, 0) || 1;
  const width = 720;
  const pad = 28;
  const titleMarkup = titleBlock(diagramTitle(source), width, pad, palette);
  const rowHeight = 38;
  const top = pad + titleMarkup.height;
  const height = top + slices.length * rowHeight + pad - 8;
  const labelWidth = Math.min(260, largest(slices.map((slice) => measureDiagramText(slice.label, 13.5, 500)), Number.NEGATIVE_INFINITY) + 12);
  const barX = pad + labelWidth;
  const barWidth = width - barX - pad - 70;
  const parts: string[] = [titleMarkup.markup];
  slices.forEach((slice, index) => {
    const y = top + index * rowHeight;
    const color = palette.series[index % palette.series.length]!;
    const share = slice.value / total;
    parts.push(
      svgText([slice.label], { x: pad, y: y + 18, size: 13.5, weight: 500, fill: palette.text }) +
        `<rect x="${barX}" y="${y + 6}" width="${barWidth}" height="16" rx="8" fill="${palette.node.fill}" />` +
        `<rect x="${barX}" y="${y + 6}" width="${Math.max(8, share * barWidth)}" height="16" rx="8" fill="${color}" />` +
        svgText([`${Math.round(share * 1000) / 10}%`], { x: width - pad, y: y + 18, size: 13, weight: 600, fill: palette.text, anchor: "end" }),
    );
  });
  return diagramSvg(width, height, palette.canvas, fontFamily, diagramTitle(source) || "Pie diagram", parts.join(""));
}

function renderCardFallbackSvg(source: string, dark: boolean, fontFamily: string): string {
  const palette = diagramPalette(dark);
  const type = diagramTypeFromSource(source);
  const title = diagramTitle(source);
  const rows = fallbackRows(source);
  const width = 720;
  const pad = 28;
  const parts: string[] = [];
  let y = pad;
  parts.push(
    svgText([`${type} diagram`.toUpperCase()], { x: pad, y: y + 10, size: 11.5, weight: 700, fill: palette.tones.accent.line, extra: 'letter-spacing="0.06em"' }),
  );
  y += 24;
  if (title) {
    const lines = wrapDiagramText(title, width - pad * 2, 17, 700);
    parts.push(svgText(lines, { x: pad, y: y + 14, size: 17, lineHeight: 23, weight: 700, fill: palette.text }));
    y += lines.length * 23 + 12;
  }
  for (const row of rows) {
    const lines = wrapDiagramText(row, width - pad * 2 - 28, 13.5);
    const boxHeight = 18 + lines.length * 19;
    parts.push(
      `<rect x="${pad}" y="${y}" width="${width - pad * 2}" height="${boxHeight}" rx="9" fill="${palette.node.fill}" stroke="${palette.node.border}" />` +
        svgText(lines, { x: pad + 14, y: y + 23, size: 13.5, lineHeight: 19, fill: palette.node.text }),
    );
    y += boxHeight + 8;
  }
  if (!rows.length) {
    parts.push(
      svgText([`This ${type} diagram has no readable statements yet.`], { x: pad, y: y + 14, size: 13, fill: palette.muted }),
    );
    y += 28;
  }
  return diagramSvg(width, Math.max(y + pad - 8, 80), palette.canvas, fontFamily, title || `${type} diagram`, parts.join(""));
}

function fallbackRows(source: string): string[] {
  const rows: string[] = [];
  for (const raw of source.split("\n")) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("%%") || trimmed.startsWith("#") || trimmed.startsWith("//")) continue;
    if (/^(title|accTitle|accDescr)\b/i.test(trimmed)) continue;
    if (/^(?:@enduml|end|}\s*;?|{)$/i.test(trimmed)) continue;
    if (isDiagramHeaderLine(trimmed)) continue;
    const cleaned = trimmed
      .replace(/^(participant|actor|section)\s+/i, "")
      .replace(/(?:(?<!\s)\s*|(?<=\s))(?:-->|->|→)\s*/g, " → ")
      .replace(/\[(?:label(?=(\s*))\1=(?=(\s*))\2)?"?([^[\]"]*)"?\]/g, " ($3)")
      .replace(/;$/, "");
    if (cleaned) rows.push(cleaned);
  }
  return rows.slice(0, 40);
}

function isDiagramHeaderLine(line: string): boolean {
  return /^(graph\s+(?:TB|TD|BT|RL|LR)|flowchart\s+(?:TB|TD|BT|RL|LR)|sequenceDiagram|classDiagram(?:-v2)?|stateDiagram(?:-v2)?|erDiagram|journey|gantt|pie|quadrantChart|requirementDiagram|gitGraph|mindmap|timeline|zenuml|sankey(?:-beta)?|xychart(?:-beta)?|block-beta|packet-beta|kanban|architecture-beta|radar(?:-beta)?|C4Context|C4Container|C4Component|C4Dynamic|@startuml|digraph|graph|strict)\b/i.test(
    line,
  );
}

function diagramTitle(source: string): string {
  const title = frontMatterTitle(source) ?? lineTitle(source);
  return title === undefined ? "" : title.trim().replace(/^["']|["']$/g, "");
}

/** A `title:` line inside a front-matter block: after a `---` line, with a
 * later line that starts with `---` to close it. One pass: when the first
 * block finds no title, no later one can. */
function frontMatterTitle(source: string): string | undefined {
  const lines = source.split("\n");
  const open = lines.findIndex((line, index) => index < lines.length - 1 && /^\s*---$/.test(line));
  if (open < 0) return undefined;
  let closer = -1;
  lines.forEach((line, index) => {
    if (line.startsWith("---")) closer = index;
  });
  for (let index = open + 1; index < closer; index += 1) {
    const found = valueAt(lines, index, /^title\s*:/);
    if (found && found.line < closer) return found.value;
  }
  return undefined;
}

/** `pie showData title …`, `pie title …`, or `title …` on a line of its own. */
function lineTitle(source: string): string | undefined {
  for (const raw of source.split("\n")) {
    const trimmed = raw.trim();
    const titled =
      /^pie\s+showData\s+title\s(.+)$/i.exec(trimmed) ??
      /^pie\s+title\s(.+)$/i.exec(trimmed) ??
      /^title(?=(\s+))\1(?:title(?=(\s+))\2)?(.+)$/i.exec(trimmed);
    if (titled) return titled[titled.length - 1]!;
  }
  return undefined;
}

export function diagramTypeFromSource(source: string): string {
  const first = firstKeywordLine(source).split(/\s+/)[0] ?? "";
  if (!first) return "diagram";
  return first
    .replace(/Diagram(-v\d+)?$/i, "")
    .replace(/-(beta|v\d+)$/i, "")
    .replace(/^@/, "")
    .toLowerCase();
}

function cleanLabel(value: string): string {
  return withoutRuns(value, "\"'`")
    .replace(/`/g, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/\\n/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export { escapeXml };
