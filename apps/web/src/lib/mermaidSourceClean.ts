/** What a diagram source may carry into Mermaid.
 *
 * A source comes from a model, a pasted document, or a stored draft, so it
 * may carry no configuration of its own (Mermaid would let it load pictures,
 * style sheets, or HTML), no picture or icon shapes, and no style that loads
 * anything or reaches outside the drawing. Styling and node data are not
 * filtered for what is bad: they are rebuilt from what is known to be good,
 * and everything else is dropped.
 *
 * Whatever is taken out becomes a space, so the text on either side never
 * joins into something new, and the cleaning repeats until the text stops
 * changing. mermaidGate.ts then decides, on its own, whether the result may
 * reach Mermaid at all.
 */

/* ------------------------------------------------------------------ */
/* Directives and front matter                                         */
/* ------------------------------------------------------------------ */

/** Mermaid reads a directive (`%%{init: …}%%`, `wrap`, …) anywhere, closed or
 * not. Each becomes a space, and any `%%{` left is broken apart. */
function withoutDirectives(source: string): string {
  return source.replace(/%%\{[\s\S]*?(?:\}%%|$)/g, " ").replace(/%(\s*)%(\s*)\{/g, "%% ");
}

const FENCE_LINE = /^\s*-{3}/;

/** The diagram's title from a front-matter block, as plain words. */
function frontMatterTitle(lines: string[]): string | undefined {
  for (const line of lines) {
    const title = /^\s*title\s*:(.+)$/.exec(line)?.[1]?.trimStart();
    if (title !== undefined) return title.replace(/^["']|["']$/g, "").replace(/["\\\p{Cc}]/gu, "").trim().slice(0, 200) || undefined;
  }
  return undefined;
}

/** The first line at or after `from` that is not blank. */
function firstFilledLine(lines: string[], from: number): number {
  let index = from;
  while (index < lines.length && !lines[index]!.trim()) index += 1;
  return index;
}

/** The fence line that closes a block opened at `open`, or -1. */
function closingFence(lines: string[], open: number): number {
  for (let index = open + 1; index < lines.length; index += 1) {
    if (FENCE_LINE.test(lines[index]!)) return index;
  }
  return -1;
}

/** Front matter at the start (any spacing, several blocks, closed or not)
 * goes; only the first block's title stays, written by us, in quotes. */
function withoutFrontMatter(source: string): string {
  const lines = source.split("\n");
  let start = firstFilledLine(lines, 0);
  let title: string | undefined;
  while (start < lines.length && FENCE_LINE.test(lines[start]!)) {
    const close = closingFence(lines, start);
    if (close >= 0) title ??= frontMatterTitle(lines.slice(start + 1, close));
    start = firstFilledLine(lines, close >= 0 ? close + 1 : start + 1);
  }
  const body = lines.slice(start).join("\n");
  return title ? `---\ntitle: "${title}"\n---\n${body}` : body;
}

/* ------------------------------------------------------------------ */
/* Values                                                              */
/* ------------------------------------------------------------------ */

/** One token of a style value: a colour, a number or length, a plain
 * keyword, or a colour function with numbers only. */
const VALUE_TOKEN = /(?=(\s*))\1(?:#[0-9a-f]{3,8}|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[a-z]{1,4}|%)?|[a-z][a-z-]{0,39}|(?:rgba?|hsla?)\((?=(\s*))\2[\d.%\s,/+-]{0,80}\))(?=\s|$)/iy;

/** True when the whole value is made of VALUE_TOKENs. */
function isPlainValue(value: string): boolean {
  const text = value.trim();
  if (!text || text.length > 200) return false;
  VALUE_TOKEN.lastIndex = 0;
  while (VALUE_TOKEN.lastIndex < text.length) {
    const start = VALUE_TOKEN.lastIndex;
    if (!VALUE_TOKEN.exec(text) || VALUE_TOKEN.lastIndex === start) return false;
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* Node data (`A@{ … }`)                                               */
/* ------------------------------------------------------------------ */

const SHAPE_DATA_KEYS = new Set(["shape", "label", "labelType", "w", "h", "pos", "animate", "animation", "curve", "ticket", "assigned", "priority"]);
const PLAIN_TEXT_VALUE = /^(?:"[^"\\\n]*"|'[^'\\\n]*'|[\p{L}\p{N}_][\p{L}\p{N}_ .%+-]*)$/u;

function safeShapeEntry(entry: string): string | null {
  const colon = entry.indexOf(":");
  if (colon < 0) return null;
  const key = entry.slice(0, colon).trim();
  const value = entry.slice(colon + 1).trim();
  if (!SHAPE_DATA_KEYS.has(key) || !PLAIN_TEXT_VALUE.test(value)) return null;
  if (key === "shape" && !/^[a-z][\w-]*$/i.test(value)) return null;
  if (key === "shape" && /^(?:icon|image|img)/i.test(value)) return null;
  return `${key}: ${value}`;
}

/** The block's entries rebuilt in our own spelling, or "" when any entry is
 * not one this rule keeps. */
function safeShapeData(body: string): string {
  const entries = (body.match(/(?:"[^"]*"|'[^']*'|[^,\n"'])+/g) ?? []).filter((entry) => entry.trim());
  const kept = entries.map(safeShapeEntry);
  if (!kept.length || kept.some((entry) => entry === null)) return " ";
  return `@{ ${kept.join(", ")} }`;
}

/** End of an `@{` block: the first `}` outside single or double quotes, or
 * -1. */
function shapeDataEnd(source: string, from: number): number {
  let quote = "";
  for (let index = from; index < source.length; index += 1) {
    const char = source[index]!;
    if (quote) quote = char === quote ? "" : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (char === "}") return index;
  }
  return -1;
}

function withSafeShapeData(source: string): string {
  let out = "";
  let cursor = 0;
  for (let open = source.indexOf("@{"); open >= 0; open = source.indexOf("@{", cursor)) {
    const close = shapeDataEnd(source, open + 2);
    out += `${source.slice(cursor, open)}`;
    if (close < 0) return `${out} `;
    out += safeShapeData(source.slice(open + 2, close));
    cursor = close + 1;
  }
  return out + source.slice(cursor);
}

/* ------------------------------------------------------------------ */
/* Styling                                                             */
/* ------------------------------------------------------------------ */

/** Style properties a source may set: paint and text only. */
const STYLE_PROPERTIES = new Set([
  "fill", "fill-opacity", "stroke", "stroke-width", "stroke-dasharray", "stroke-dashoffset", "stroke-linecap",
  "stroke-linejoin", "stroke-opacity", "opacity", "color", "font-size", "font-weight", "font-style", "font-family",
  "text-decoration", "rx", "ry", "animation", "background-color",
]);

/** Splits on commas and semicolons outside parentheses. */
function declarations(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of list) {
    if ((char === "," || char === ";") && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    if (char === "(") depth += 1;
    if (char === ")") depth = Math.max(0, depth - 1);
    current += char;
  }
  return [...parts, current];
}

function safeDeclaration(declaration: string): string | null {
  const colon = declaration.indexOf(":");
  if (colon < 0) return null;
  const property = declaration.slice(0, colon).trim().toLowerCase();
  const value = declaration.slice(colon + 1).trim();
  return STYLE_PROPERTIES.has(property) && isPlainValue(value) ? `${property}:${value}` : null;
}

/** A declaration list rebuilt from known properties with plain values. */
export function safeStyleList(list: string): string {
  return declarations(list)
    .map(safeDeclaration)
    .filter((declaration): declaration is string => declaration !== null)
    .join(",");
}

const STYLE_TARGETS: Record<string, RegExp> = {
  style: /^[\p{L}\p{N}_.-]+(?:,[\p{L}\p{N}_.-]+)*$/u,
  classdef: /^[\p{L}\p{N}_-]+(?:,[\p{L}\p{N}_-]+)*$/u,
  linkstyle: /^(?:default|\d+(?:,\d+)*)$/i,
};

/** A style statement (`style`, `classDef`, `linkStyle`, any letter case),
 * from its keyword to the end of its line, rebuilt; null when the line holds
 * none. Mermaid reads some of them to the end of the line, so nothing after
 * one is passed on except declarations this rule keeps. */
function rebuiltStyleStatement(statement: string): string | null {
  const match = /^(\s*)(style|classDef|linkStyle)[^\S\n]+(\S+)[^\S\n]*(?:(interpolate)[^\S\n]+([a-z]+)[^\S\n]*)?([\s\S]*)$/i.exec(statement);
  if (!match) return null;
  const [, indent, keyword, target, interpolate, curve, list] = match as unknown as string[];
  if (!STYLE_TARGETS[keyword!.toLowerCase()]!.test(target!)) return " ";
  const kept = safeStyleList(list ?? "");
  const curveText = interpolate ? ` ${interpolate} ${curve}` : "";
  return kept || curveText ? `${indent}${keyword} ${target}${curveText}${kept ? ` ${kept}` : ""}` : " ";
}

/** `cssClass "ids" name` keeps plain ids and a plain class name. */
function rebuiltCssClass(statement: string): string | null {
  const match = /^(\s*)(cssClass)\b([\s\S]*)$/i.exec(statement);
  if (!match) return null;
  const parts = /^\s+"([\p{L}\p{N}_, .-]*)"\s+([\p{L}\p{N}_-]+)\s*$/u.exec(match[3]!);
  return parts ? `${match[1]}${match[2]} "${parts[1]}" ${parts[2]}` : " ";
}

/** One line with its style statements rebuilt. A statement after `;` is
 * found too; from the first style statement on, the rest of the line is
 * that statement. */
function withSafeStyleLine(line: string): string {
  let offset = 0;
  for (const statement of line.split(";")) {
    if (STYLE_KEYWORD.test(statement)) {
      const rest = line.slice(offset);
      const rebuilt = rebuiltStyleStatement(rest) ?? rebuiltCssClass(rest) ?? " ";
      return line.slice(0, offset) + rebuilt;
    }
    offset += statement.length + 1;
  }
  return line;
}

const STYLE_KEYWORD = /^\s*(?:style|classDef|linkStyle|cssClass)\b/i;

/** `:::name` keeps a plain class name; anything joined to it that could
 * carry style (braces, quotes, escapes, `@`) goes. */
function withSafeClassMarks(source: string): string {
  return source.replace(/:::(\S*)/g, (_mark, run: string) => {
    const name = /^[\p{L}\p{N}_-]*/u.exec(run)![0];
    const rest = run.slice(name.length);
    return /[{}\\@"'<*/]/.test(rest) ? `:::${name} ` : `:::${name}${rest}`;
  });
}

/** C4's `Update…Style`, `Update…Config`, and `Add…Tag` calls (over several
 * lines too) keep their names and plain values only. */
function withSafeC4Calls(source: string): string {
  const call = /\b(?:Update\w*Style|Update\w*Config|Add\w*Tag)\s*\(/gi;
  let out = "";
  let cursor = 0;
  for (let match = call.exec(source); match; match = call.exec(source)) {
    const close = callEnd(source, match.index + match[0].length);
    out += source.slice(cursor, match.index);
    if (close < 0) return `${out} `;
    out += `${match[0]}${safeCallArguments(source.slice(match.index + match[0].length, close))})`;
    cursor = close + 1;
    call.lastIndex = cursor;
  }
  return out + source.slice(cursor);
}

/** The `)` that closes a call whose arguments start at `from` (outside
 * quotes), or -1. */
function callEnd(source: string, from: number): number {
  let quote = "";
  for (let index = from; index < source.length; index += 1) {
    const char = source[index]!;
    if (quote) quote = char === quote ? "" : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (char === ")") return index;
  }
  return -1;
}

/** Each argument kept when it is a plain name, a plain quoted value, or
 * `$name="plain value"`. */
function safeCallArguments(list: string): string {
  return declarations(list)
    .map((argument) => argument.trim())
    .filter((argument) => {
      const named = /^\$\w+\s*=\s*"([^"]*)"$/.exec(argument);
      if (named) return isPlainValue(named[1]!);
      const quoted = /^"([^"]*)"$/.exec(argument);
      if (quoted) return isPlainValue(quoted[1]!);
      return /^[\p{L}\p{N}_.-]+$/u.test(argument);
    })
    .join(", ");
}

/** Quadrant chart points (`Point A: [x, y] radius: 10, color: #f00`) keep
 * their point style only as plain values of known keys. */
function withSafePointStyles(source: string): string {
  const lines = source.split("\n");
  if (!lines.some((line) => /^\s*quadrantChart\b/i.test(line))) return source;
  // One line at a time: an anchored pattern per line reads each line once.
  return lines.map((line) => line.replace(/^([^:]+:[^\S\n]*\[[^\]]*\])(.+)$/, (_line, point: string, styles: string) => safePointStyle(point, styles))).join("\n");
}

function safePointStyle(point: string, styles: string): string {
  const kept = declarations(styles).filter((pair) => {
    const match = /^\s*(radius|color|stroke-color|stroke-width)\s*:(.+)$/i.exec(pair);
    return match !== null && isPlainValue(match[2]!);
  });
  return kept.length ? `${point} ${kept.map((pair) => pair.trim()).join(", ")}` : point;
}

function withSafeStyles(source: string): string {
  const lines = source.split("\n").map(withSafeStyleLine).join("\n");
  return withSafePointStyles(withSafeC4Calls(withSafeClassMarks(lines)));
}

/* ------------------------------------------------------------------ */
/* The whole rule                                                      */
/* ------------------------------------------------------------------ */

function cleanedOnce(source: string): string {
  return withoutDirectives(withSafeStyles(withSafeShapeData(withoutFrontMatter(withoutDirectives(source)))));
}

const MOST_PASSES = 8;

/** The source with nothing of its own choosing beyond the diagram itself,
 * cleaned again until it stops changing. A source that keeps changing is
 * not drawn (empty). */
export function withoutSourceConfiguration(source: string): string {
  let current = source;
  for (let pass = 0; pass < MOST_PASSES; pass += 1) {
    const next = cleanedOnce(current);
    if (next === current) return next;
    current = next;
  }
  return "";
}
