/** The last check before a source is handed to Mermaid.
 *
 * Mermaid draws a source inside the live page to measure it, so anything in
 * the source that loads from elsewhere loads before any later cleaning can
 * see the drawing. The cleaning in mermaidRepair.ts rebuilds what a source
 * may carry; this check is written apart from it, on purpose, and decides
 * alone whether the text may reach Mermaid at all. It refuses the whole
 * source when it still holds anything on a short list of things that must
 * never reach Mermaid. A refused source is drawn by Aperture's own drawing
 * (which escapes everything) or shows the "could not be rendered" notice.
 *
 * Every test is case-insensitive and runs on the text as written and on the
 * text with HTML and Mermaid character codes spelled out.
 */

/** Keys a node's `@{ … }` data may hold. Picture, icon, and form keys are not
 * on it. */
const SHAPE_DATA_KEYS = new Set(["shape", "label", "labeltype", "w", "h", "pos", "animate", "animation", "curve", "ticket", "assigned", "priority"]);

/** What may never reach Mermaid, wherever it stands in the text. */
const NEVER = [
  /%\s*%\s*\{/i, // a configuration directive
  /url\s*\(/i, // an address in a style
  /(?:image|image-set|cross-fade|element|paint|src)\s*\(/i, // other picture functions
  /@\s*(?:import|font-face|namespace)/i, // style sheet rules that load
  /(?:java|vb)script\s*:/i, // script addresses
] as const;

/** The only front matter a source may carry: the title our cleaning writes. */
const OWN_TITLE = /^---\ntitle: "[^"\\\n]*"\n---\n/;

const NAMED_CODES: Record<string, string> = {
  lt: "<", gt: ">", amp: "&", quot: '"', apos: "'", lpar: "(", rpar: ")", colon: ":", sol: "/", bsol: "\\",
  num: "#", commat: "@", lbrace: "{", rbrace: "}", lcub: "{", rcub: "}", percnt: "%", nbsp: " ", semi: ";", period: ".",
};

function codePoint(value: number): string {
  return Number.isInteger(value) && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : " ";
}

/** HTML's character codes spelled out: `&#40;`, `&#x28;`, `&lpar;`. */
function htmlCodesSpelled(text: string): string {
  return text
    .replace(/&#x([0-9a-f]{1,6});?/gi, (_m, hex: string) => codePoint(parseInt(hex, 16)))
    .replace(/&#(\d{1,7});?/g, (_m, digits: string) => codePoint(Number(digits)))
    .replace(/&([a-z]{2,8});/gi, (match, name: string) => (Object.hasOwn(NAMED_CODES, name.toLowerCase()) ? NAMED_CODES[name.toLowerCase()]! : match));
}

/** Mermaid's own character codes spelled out: `#40;`, `#lpar;`. */
function mermaidCodesSpelled(text: string): string {
  return text
    .replace(/#(\d{1,7});/g, (_m, digits: string) => codePoint(Number(digits)))
    .replace(/#([a-z]{2,8});/gi, (match, name: string) => (Object.hasOwn(NAMED_CODES, name.toLowerCase()) ? NAMED_CODES[name.toLowerCase()]! : match));
}

/** The text and what it reads as once its codes are spelled out by HTML,
 * by Mermaid, or by both in either order, up to three times. */
function readings(text: string): string[] {
  const forms = new Set([text]);
  let frontier = [text];
  for (let pass = 0; pass < 3 && frontier.length; pass += 1) {
    frontier = frontier.flatMap((form) => [htmlCodesSpelled(form), mermaidCodesSpelled(form)]).filter((form) => !forms.has(form));
    frontier.forEach((form) => forms.add(form));
  }
  return [...forms];
}

/** A front-matter fence anywhere but our own title block. */
function hasFrontMatter(text: string): boolean {
  const rest = OWN_TITLE.test(text) ? text.replace(OWN_TITLE, "") : text;
  return rest.split("\n").some((line) => /^[^\S\n]*-{3,}[^\S\n]*$/.test(line));
}

/** Any markup tag but a line break (`<br>`) or a class annotation
 * (`<<interface>>`). */
function hasTag(text: string): boolean {
  const plain = text.replace(/<<[\w \t-]*>>/g, " ").replace(/<br\s*\/?>/gi, " ");
  return /<\/?[a-z!?]/i.test(plain);
}

const STYLING_WORD = /\b(?:style|classdef|linkstyle|cssclass|update\w*style|update\w*config|add\w*tag)\b|:::/i;
const STYLING_STATEMENT = /^\s*(?:style|classdef|linkstyle|cssclass)[^\S\n]+(\S*)/i;
/** What a style statement may name: node ids, class names, link numbers. */
const STYLED_NAMES = /^["']?[\p{L}\p{N}_,.-]*["']?$/u;
/** Properties that would place a drawing's parts outside its own box. */
const REACHES_OUT = /(?:^|[\s,;:])(?:position|z-index|inset|top|left|right|bottom|transform|translate|scale|rotate|zoom|overflow|content|behavior|-moz-binding)\s*:/i;

/** The rest of the line from its first style statement, or null. */
function styleTail(line: string): string | null {
  let offset = 0;
  for (const statement of line.split(";")) {
    const match = STYLING_STATEMENT.exec(statement);
    if (match) return STYLED_NAMES.test(match[1]!) ? line.slice(offset) : "{";
    offset += statement.length + 1;
  }
  return null;
}

/** A backslash on any line that styles; in a style statement (to the end of
 * its line), a brace, a name that is not a plain name, or a property that
 * reaches outside the drawing. Any of these could carry a style out of its
 * place. */
function hasUnsafeStyling(text: string): boolean {
  for (const line of text.split("\n")) {
    if (STYLING_WORD.test(line) && line.includes("\\")) return true;
    const tail = styleTail(line);
    if (tail !== null && (/[{}]/.test(tail) || REACHES_OUT.test(tail))) return true;
  }
  return false;
}

/** Splits `key: value, key: value` into its keys, reading quoted words as
 * one token (so a colon inside a quoted label is not taken for a key). */
function shapeDataKeys(body: string): string[] {
  const keys: string[] = [];
  const token = /\s*("[^"]*"|'[^']*'|[^\s,:"']+|[,:])/gy;
  let previous = "";
  for (let match = token.exec(body); match; match = token.exec(body)) {
    const part = match[1]!;
    if (part === ":" && previous) keys.push(previous.replace(/^["']|["']$/g, "").toLowerCase());
    previous = part === ":" || part === "," ? "" : part;
  }
  return keys;
}

/** Where an `@{` block opened at `from` ends: the first `}` outside single or
 * double quotes (the longest reading any parser could take), or -1. */
function blockEnd(text: string, from: number): number {
  let quote = "";
  for (let index = from; index < text.length; index += 1) {
    const char = text[index]!;
    if (quote) quote = char === quote ? "" : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (char === "}") return index;
  }
  return -1;
}

/** Node data that is not plain `key: value` pairs of listed keys. */
function unsafeShapeBody(body: string): boolean {
  if (body.includes("\\")) return true;
  const keys = shapeDataKeys(body);
  if (!keys.length || keys.some((key) => !SHAPE_DATA_KEYS.has(key))) return true;
  // (?=(\s*))\N takes a run of spaces whole (one pass over a long run).
  return /\bshape(?=(\s*))\1:(?=(\s*))\2["']?(?=(\s*))\3(?:icon|image|img)/i.test(body);
}

/** The next `{` or `}` at or after `from` (the text's length when none). */
function nextBrace(text: string, from: number): number {
  let index = from;
  while (index < text.length && text[index] !== "{" && text[index] !== "}") index += 1;
  return index;
}

function skipJoiners(text: string, from: number): number {
  let index = from;
  while (index < text.length && (text[index] === "@" || /\s/.test(text[index]!))) index += 1;
  return index;
}

/** Blocks that follow an `@` with only other `@`s, spaces, and blocks
 * between (`A@@{x}{y}{…}`): removing any of them would join the rest to the
 * `@`, so each is read as node data. One pass over the text. */
function hasUnsafeJoinedBlock(text: string): boolean {
  for (let at = text.indexOf("@"); at >= 0; at = text.indexOf("@", at + 1)) {
    let index = skipJoiners(text, at);
    while (text[index] === "{") {
      const close = nextBrace(text, index + 1);
      if (text[close] !== "}") break;
      if (unsafeShapeBody(text.slice(index + 1, close))) return true;
      index = skipJoiners(text, close + 1);
    }
    at = Math.max(at, index - 1);
  }
  return false;
}

/** A node's `@{ … }` data with a key off the list, a picture or icon shape,
 * or a block that never closes. */
function hasUnsafeShapeData(text: string): boolean {
  const opener = /@\s*\{/g;
  for (let match = opener.exec(text); match; match = opener.exec(text)) {
    const close = blockEnd(text, match.index + match[0].length);
    if (close < 0 || unsafeShapeBody(text.slice(match.index + match[0].length, close))) return true;
    opener.lastIndex = close + 1;
  }
  return hasUnsafeJoinedBlock(text);
}

function refusedReading(text: string): boolean {
  return (
    NEVER.some((pattern) => pattern.test(text)) ||
    hasFrontMatter(text) ||
    hasTag(text) ||
    hasUnsafeStyling(text) ||
    hasUnsafeShapeData(text)
  );
}

/** True when the source may be handed to Mermaid. */
export function mermaidSourceAllowed(source: string): boolean {
  if (!source.trim()) return false;
  return !readings(source.replace(/\r\n?/g, "\n")).some(refusedReading);
}
