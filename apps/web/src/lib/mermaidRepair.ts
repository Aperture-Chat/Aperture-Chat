/** Source-level fixes that keep model-written Mermaid on screen as a real
 * diagram, in Aperture's palette.
 *
 * Two layers:
 * - normalizeMermaidSource runs on every render. It removes theme overrides
 *   (`%%{init}%%`, front-matter config) and snaps classDef/style colors to the
 *   shared diagram palette so every figure looks like one designed set.
 * - repairMermaidSyntax runs only after Mermaid rejects a source. It fixes
 *   the slips models make most (unquoted labels with parentheses, `->` or `→`
 *   arrows, ids with spaces, `end` as a node, `//` comments) so the reader
 *   gets the real diagram instead of a simplified fallback drawing.
 *
 * Stored message text is never rewritten; only the rendered copy is.
 */

import { diagramPalette, diagramToneForColor, type DiagramPalette } from "./diagramTheme";
import { withoutSourceConfiguration } from "./mermaidSourceClean";
import { withoutRuns, withoutTrailing } from "./textRuns";

const FLOW_HEADER = /^(?:graph|flowchart)\b(?:\s+(?:TB|TD|BT|RL|LR))?/i;
const ANY_HEADER =
  /^(?:graph|flowchart|sequenceDiagram|classDiagram(?:-v2)?|stateDiagram(?:-v2)?|erDiagram|journey|gantt|pie|quadrantChart|requirementDiagram|gitGraph|mindmap|timeline|zenuml|sankey(?:-beta)?|xychart(?:-beta)?|block(?:-beta)?|packet(?:-beta)?|kanban|architecture(?:-beta)?|radar(?:-beta)?|C4Context|C4Container|C4Component|C4Dynamic|C4Deployment|treemap(?:-beta)?)\b/;

/** First line that carries grammar (skips blanks and comments). */
export function mermaidHeaderLine(source: string): string {
  for (const line of source.split("\n")) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith("%%")) return trimmed;
  }
  return "";
}

function isFlowchart(source: string) {
  return FLOW_HEADER.test(mermaidHeaderLine(source));
}

/* ------------------------------------------------------------------ */
/* Always-on normalization                                             */
/* ------------------------------------------------------------------ */

/** Removes invisible characters that break Mermaid's lexer (non-breaking
 * spaces, zero-width joiners, BOMs) — models and copy/paste add them. */
function normalizeWhitespace(source: string) {
  return source
    .replace(/\r\n?/g, "\n")
    .replace(/[   ]/g, " ")
    .replace(/[​-‍⁠﻿]/g, "")
    .replace(/\t/g, "    ");
}

/** What a source may carry into Mermaid lives in mermaidSourceClean.ts. */
export { withoutSourceConfiguration };

const COLOR_PROPS = new Set(["fill", "stroke", "color"]);

/** `;;  ` at the end of a style list. (?<!;) starts only at the head of a run. */
const TRAILING_SEMICOLONS = /(?<!;);+\s*$/;

/** Rewrites one `prop:value,prop:value` style list so its colors come from
 * the palette role the model was reaching for. Non-color properties (dash
 * patterns, widths, font weight) survive. */
function snapStyleList(list: string, palette: DiagramPalette, link = false): string {
  const declarations = list
    .replace(TRAILING_SEMICOLONS, "")
    .split(/[,;]/)
    .map((part) => part.trim())
    .filter(Boolean);
  const props = new Map<string, string>();
  const rest: string[] = [];
  for (const declaration of declarations) {
    const colon = declaration.indexOf(":");
    if (colon < 0) continue;
    const key = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim();
    if (COLOR_PROPS.has(key)) props.set(key, value);
    else rest.push(`${key}:${value}`);
  }
  if (!props.size) return list;
  const out: string[] = [];
  if (link) {
    const tone = props.has("stroke") ? diagramToneForColor(props.get("stroke") ?? "") : null;
    const stroke = tone === "ink" || tone === null || tone === "neutral" ? palette.edgeStrong : palette.tones[tone].line;
    out.push(`stroke:${stroke}`);
    if (props.has("color")) out.push(`color:${palette.text}`);
    return [...out, ...rest].join(",");
  }
  const basis = props.get("fill") ?? props.get("stroke") ?? "";
  const tone = diagramToneForColor(basis);
  if (tone === "ink") {
    out.push(`fill:${palette.ink}`, `stroke:${palette.inkBorder}`, `color:${palette.inkText}`);
  } else if (tone) {
    const colors = palette.tones[tone];
    if (props.has("fill")) out.push(`fill:${colors.fill}`);
    out.push(`stroke:${colors.border}`, `color:${colors.text}`);
  } else {
    return list;
  }
  return [...out, ...rest].join(",");
}

function snapPaletteColors(source: string, palette: DiagramPalette) {
  return source
    .split("\n")
    .map((line) => {
      // (?=(\s+))\2 takes the spaces whole: one pass over a long run.
      const classDef = /^(\s*classDef\s+[\w,-]+(?=(\s+))\2)(.+)$/.exec(line);
      if (classDef) return `${classDef[1]}${snapStyleList(classDef[3], palette)}`;
      const style = /^(\s*style\s+[\w-]+(?=(\s+))\2)(.+)$/.exec(line);
      if (style) return `${style[1]}${snapStyleList(style[3], palette)}`;
      const linkStyle = /^(\s*linkStyle[^\S\n]+(?:default|[\d,]+)(?:[^\S\n]+interpolate[^\S\n]+\w+)?[^\S\n]+)((?:stroke|color|fill)\s*:.+)$/i.exec(line);
      if (linkStyle) return `${linkStyle[1]}${snapStyleList(linkStyle[2], palette, true)}`;
      return line;
    })
    .join("\n");
}

/** Safe, render-every-time normalization. Valid Mermaid stays valid. */
export function normalizeMermaidSource(source: string, dark = false): string {
  const cleaned = withoutSourceConfiguration(normalizeWhitespace(source));
  return snapPaletteColors(cleaned, diagramPalette(dark));
}

/* ------------------------------------------------------------------ */
/* Repairs (only after Mermaid rejected the source)                    */
/* ------------------------------------------------------------------ */

type ShapeDelimiters = { open: string; close: string };

// Longest openers first so `((` wins over `(` and `[[` over `[`.
const SHAPES: ShapeDelimiters[] = [
  { open: "(((", close: ")))" },
  { open: "([", close: "])" },
  { open: "[[", close: "]]" },
  { open: "[(", close: ")]" },
  { open: "((", close: "))" },
  { open: "{{", close: "}}" },
  { open: "[/", close: "/]" },
  { open: "[\\", close: "\\]" },
  { open: "[", close: "]" },
  { open: "(", close: ")" },
  { open: "{", close: "}" },
  { open: ">", close: "]" },
];

const RESERVED_IDS = new Set(["end", "graph", "subgraph", "style", "class", "classdef", "click", "linkstyle", "default"]);

// Text-on-link forms first so `-- of -->` is never read as a `--o` edge.
// `(?<!\s)\s*|(?<=\s)` starts only at the head of a run of spaces (or right
// after one an earlier link took), and `--\s[^-|>]+?\s-->` reads the same
// text as `--\s+[^-|>]+?\s+-->` without trying each split of the spaces.
const LINK_PATTERN =
  /(?:(?<!\s)\s*|(?<=\s))(?:--\s[^-|>]+?\s-->|==\s[^=|>]+?\s==>|-\.\s[^.|>]+?\s\.->|<-->|<==>|<-\.->|-->|---|==>|===|-\.->|-\.-|~~~|--[ox](?=\s))(?:\|[^|]*\|)?\s*/g;

/** Hides label text (quoted strings and bracketed shape contents) behind
 * same-length filler so link detection only sees real statement syntax. */
function maskLabels(line: string): string {
  let out = "";
  let depth = 0;
  let quoted = false;
  // UTF-16 units, not code points: the mask must stay index-aligned with the
  // original line (emoji labels are surrogate pairs).
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index] ?? "";
    if (quoted) {
      out += char === '"' ? char : "\u0001";
      if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') {
      quoted = true;
      out += char;
    } else if (char === "[" || char === "(" || char === "{") {
      depth += 1;
      out += char;
    } else if ((char === "]" || char === ")" || char === "}") && depth > 0) {
      depth -= 1;
      out += char;
    } else {
      out += depth > 0 ? "\u0001" : char;
    }
  }
  return out;
}

/** Applies `rewrite` to the statement syntax of a line, leaving quoted and
 * bracketed label text untouched. */
const LINE_COMMENT = /(?<!\s)\s+\/\/\s/g;
const LINE_BREAK = /[\n\r\u2028\u2029]/;

/** `syntax` without a trailing ` // comment` (`(?<!\s)\s+\/\/\s.*$`): the
 * first ` // ` whose rest holds no line break. */
function withoutLineComment(syntax: string): string {
  let lastBreak = syntax.length - 1;
  while (lastBreak >= 0 && !LINE_BREAK.test(syntax[lastBreak]!)) lastBreak -= 1;
  LINE_COMMENT.lastIndex = 0;
  for (let found = LINE_COMMENT.exec(syntax); found; found = LINE_COMMENT.exec(syntax)) {
    if (LINE_COMMENT.lastIndex > lastBreak) return syntax.slice(0, found.index);
    LINE_COMMENT.lastIndex = found.index + 1;
  }
  return syntax;
}

function outsideLabels(line: string, rewrite: (syntax: string) => string): string {
  const masked = maskLabels(line);
  let out = "";
  let syntax = "";
  for (let index = 0; index < line.length; index += 1) {
    const isLabel = masked[index] === "\u0001" || (masked[index] === '"' && line[index] === '"');
    if (isLabel) {
      out += rewrite(syntax) + line[index];
      syntax = "";
    } else {
      syntax += line[index];
    }
  }
  return out + rewrite(syntax);
}

function quoteLabel(raw: string): string {
  const text = raw.trim();
  if (/^".*"$/s.test(text) && !/^"`/.test(text)) {
    // Already quoted; interior quotes still end the string early.
    const inner = text.slice(1, -1);
    return `"${curlQuotes(inner)}"`;
  }
  if (/^"`[\s\S]*`"$/.test(text)) return text;
  return `"${curlQuotes(text)}"`;
}

function curlQuotes(text: string) {
  let open = true;
  return text.replace(/"/g, () => {
    const mark = open ? "“" : "”";
    open = !open;
    return mark;
  });
}

/** The ids already handed out for one diagram, kept beside its map (it was
 * rebuilt from the map for every new node: a pass over every id per node). */
const TAKEN_IDS = new WeakMap<Map<string, string>, Set<string>>();

function takenIds(used: Map<string, string>): Set<string> {
  let taken = TAKEN_IDS.get(used);
  if (!taken) {
    taken = new Set(used.values());
    TAKEN_IDS.set(used, taken);
  }
  return taken;
}

function slugId(text: string, used: Map<string, string>): string {
  const existing = used.get(text);
  if (existing) return existing;
  let base = withoutRuns(text.normalize("NFKD").replace(/[^\w]+/g, "_"), "_")
    .slice(0, 28);
  if (!base || /^\d/.test(base)) base = `n_${base}`;
  if (RESERVED_IDS.has(base.toLowerCase())) base = `${base}_node`;
  let id = base;
  let counter = 2;
  const taken = takenIds(used);
  while (taken.has(id)) id = `${base}_${counter++}`;
  used.set(text, id);
  taken.add(id);
  return id;
}

/** Rewrites one node reference (`A`, `A[label]`, `User Login`, `end`) into a
 * form Mermaid accepts: quoted labels, safe ids, `:::class` kept. */
function repairNodeToken(token: string, used: Map<string, string>): string {
  const trimmed = withoutTrailing(token.trim(), ";");
  if (!trimmed) return token;
  const classSuffix = /(:::[\w-]+)$/.exec(trimmed)?.[1] ?? "";
  const body = classSuffix ? trimmed.slice(0, -classSuffix.length) : trimmed;
  const idMatch = /^([A-Za-z_][\w.-]*)/.exec(body);
  if (idMatch) {
    let id = idMatch[1];
    const after = body.slice(id.length);
    if (RESERVED_IDS.has(id.toLowerCase())) id = `${id}_node`;
    if (!after) return `${id}${classSuffix}`;
    const shape = SHAPES.find((candidate) => after.startsWith(candidate.open) && after.endsWith(candidate.close));
    if (shape) {
      const inner = after.slice(shape.open.length, after.length - shape.close.length);
      return `${id}${shape.open}${quoteLabel(inner)}${shape.close}${classSuffix}`;
    }
    // Words after an id with no shape: the "id" is really a spaced label.
    if (/^\s+[^\s]/.test(after) && !/[[\](){}<>]/.test(after)) {
      return `${slugId(body, used)}[${quoteLabel(body)}]${classSuffix}`;
    }
    return `${id}${after}${classSuffix}`;
  }
  // No usable id at all (starts with a digit, quote, or symbol).
  if (!/[[\](){}]/.test(body)) return `${slugId(body, used)}[${quoteLabel(body)}]${classSuffix}`;
  return token;
}

function repairEdgeLabel(link: string): string {
  return link.replace(/\|([^|"]*)\|/, (_match, label: string) =>
    /[()[\]{}<>#;:]/.test(label) ? `|${quoteLabel(label)}|` : `|${label}|`,
  );
}

function repairFlowLine(line: string, used: Map<string, string>): string {
  const indent = /^\s*/.exec(line)?.[0] ?? "";
  let trimmed = line.trim();
  if (!trimmed) return line;
  if (trimmed.startsWith("//")) return `${indent}%% ${trimmed.slice(2).trim()}`;
  if (trimmed.startsWith("%%")) return line;
  if (FLOW_HEADER.test(trimmed)) return `${indent}${trimmed.replace(/;\s*$/, "")}`;
  if (/^(?:classDef|class|style|linkStyle|click|direction)\b/.test(trimmed)) return line;
  if (/^end\s*;?$/.test(trimmed)) return `${indent}end`;
  const subgraph = /^subgraph\s(.+)$/.exec(trimmed);
  if (subgraph) {
    const rest = subgraph[1].trim();
    if (/^[\w-]+\s*\[.*\]$/.test(rest) || /^[\w-]+$/.test(rest)) return line;
    return `${indent}subgraph ${slugId(rest, used)}[${quoteLabel(rest.replace(/^"|"$/g, ""))}]`;
  }
  // Trailing `// comment` and arrow spellings Mermaid flowcharts do not
  // accept — fixed only in statement syntax, never inside a label.
  trimmed = outsideLabels(trimmed, (syntax) =>
    withoutLineComment(syntax)
      .replace(/(?:(?<!\s)\s*|(?<=\s))(?:→|⟶|➔|➜|➝|⇒|⟹|➞)\s*/g, " --> ")
      .replace(/(^|[^-=.<>])->(?!>)/g, "$1 --> ")
      .replace(/<->/g, " <--> ")
      .replace(/(^|[^=<])=>(?!>)/g, "$1 ==> "),
  );
  const parts: string[] = [];
  const masked = maskLabels(trimmed);
  let cursor = 0;
  for (const match of masked.matchAll(LINK_PATTERN)) {
    const start = match.index ?? 0;
    parts.push(trimmed.slice(cursor, start));
    parts.push(repairEdgeLabel(trimmed.slice(start, start + match[0].length).trim()));
    cursor = start + match[0].length;
  }
  parts.push(trimmed.slice(cursor));
  if (parts.length === 1) return `${indent}${repairNodeToken(parts[0], used)}`;
  const rebuilt = parts.map((part, index) =>
    index % 2 === 1
      ? part
      : part
          .split(/(?<!\s)\s+&\s+/)
          .map((node) => repairNodeToken(node, used))
          .join(" & "),
  );
  return `${indent}${rebuilt.join(" ")}`;
}

function balanceSubgraphs(lines: string[]): string[] {
  let open = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^subgraph\b/.test(trimmed)) open += 1;
    else if (/^end\s*;?$/.test(trimmed)) open = Math.max(0, open - 1);
  }
  return open > 0 ? [...lines, ...Array.from({ length: open }, () => "end")] : lines;
}

function repairFlowchart(source: string): string {
  const used = new Map<string, string>();
  const lines = source.split("\n").map((line) => repairFlowLine(line, used));
  return balanceSubgraphs(lines).join("\n");
}

type PieLine = { indent: string; label: string; value: string };

/** `"Label": 40` or `Label : 1,200`: what stands before the first colon (a
 * plain label, or one in quotes with only spaces after it) and after it. */
function pieLine(line: string): PieLine | null {
  const colon = line.indexOf(":");
  const value = line.slice(colon + 1);
  if (colon < 0 || !value) return null;
  const head = line.slice(0, colon);
  const body = head.trimStart();
  const indent = head.slice(0, head.length - body.length);
  return body.startsWith('"') ? quotedPieLabel(indent, body, value) : plainPieLabel(indent, body, value);
}

function quotedPieLabel(indent: string, body: string, value: string): PieLine | null {
  const close = body.indexOf('"', 1);
  if (close < 2 || body.slice(close + 1).trim()) return null;
  return { indent, label: body.slice(1, close), value };
}

/** A plain label holds no quote; with none at all, the last space of the
 * indent is the label (it is read as one, then trimmed away). */
function plainPieLabel(indent: string, body: string, value: string): PieLine | null {
  if (body.includes('"')) return null;
  if (body) return { indent, label: body, value };
  return indent ? { indent: indent.slice(0, -1), label: indent.slice(-1), value } : null;
}

function repairPie(source: string): string {
  return source
    .split("\n")
    .map((line) => {
      const slice = pieLine(line);
      if (!slice || /^\s*(?:pie|title)\b/i.test(line)) return line;
      const value = Number(slice.value.replace(/[,$%\s]/g, "").replace(/[^\d.-]/g, ""));
      if (!Number.isFinite(value) || value < 0) return line;
      return `${slice.indent}"${slice.label.trim().replace(/"/g, "'")}" : ${value}`;
    })
    .join("\n");
}

/** The first line that opens an `xychart` without `-beta`. */
function firstXyHeader(lines: string[]): number {
  return lines.findIndex((line) => /^\s*xychart\b(?!-beta)/.test(line));
}

function repairXyChart(source: string): string {
  const lines = source.split("\n");
  const header = firstXyHeader(lines);
  if (header >= 0) lines[header] = lines[header]!.replace(/^(\s*)xychart\b(?!-beta)/, "$1xychart-beta");
  return lines
    .map((line) => {
      const axis = /^(\s*x-axis\s*(?:"[^"]*"\s*)?)\[(.*)\]\s*$/.exec(line);
      if (axis) {
        const items = axis[2]
          .split(",")
          .map((item) => item.trim().replace(/^"|"$/g, ""))
          .filter(Boolean)
          .map((item) => `"${item.replace(/"/g, "'")}"`);
        return `${axis[1]}[${items.join(", ")}]`;
      }
      const series = /^(\s*(?:bar|line)\s*(?:"[^"]*"\s*)?)\[(.*)\]\s*$/.exec(line);
      if (series) {
        const values = series[2].split(",").map((value) => value.replace(/[,$%\s]/g, "").replace(/[^\d.eE+-]/g, ""));
        return `${series[1]}[${values.join(", ")}]`;
      }
      return line;
    })
    .join("\n");
}

/** Best-effort syntax repair for a source Mermaid rejected. Returns the input
 * unchanged when no repair applies. */
export function repairMermaidSyntax(source: string): string {
  let next = source;
  const header = mermaidHeaderLine(next);
  // Edges with no header at all: models sometimes drop the first line.
  if (!ANY_HEADER.test(header) && /(?:-->|---|==>|→)/.test(next)) next = `flowchart TD\n${next}`;
  if (isFlowchart(next)) return repairFlowchart(next);
  if (/^pie\b/i.test(mermaidHeaderLine(next))) return repairPie(next);
  if (/^xychart\b/i.test(mermaidHeaderLine(next))) return repairXyChart(next);
  return next
    .split("\n")
    .map((line) => (line.trim().startsWith("//") ? line.replace("//", "%%") : line))
    .join("\n");
}
