/** Markdown pictures (`![alt](address "title")`) and links
 * (`[words](address "title")`) found in one pass.
 *
 * They were found with patterns that read again from every `[`: a line with
 * many brackets, or many addresses run together, cost time in proportion to
 * the square of its length (96 KB took over half a second; a megabyte, about
 * a minute). This reader finds exactly the same matches, but remembers each
 * `]` and each address it has read, so every part of the text is read once.
 *
 * The forms it reads, as the patterns had them (letter case is ignored in
 * the address's start):
 *   picture  !\[([^\]]*)\]\(ADDRESS TITLE?\)
 *   link     \[([^\]]+)\]\(ADDRESS TITLE?\)
 *   ADDRESS  https?:\/\/[^)\s]+ | \/api\/[^)\s]+
 *   TITLE    \s+ then "…", '…', or (…); in escaped text &quot;…&quot; on one
 *            line, '…', or (…)
 */

export type MarkdownTargetKind = "picture" | "link";

/** The text's title form: as written, or after its `"` became `&quot;`. */
export type MarkdownTitleForm = "plain" | "escaped";

/** Where a search for one string or one kind of character last landed, so
 * that searches from rising positions read each part of the text once. */
class NextFinder {
  private from = -1;
  private found = -1;

  constructor(
    private readonly text: string,
    private readonly find: (text: string, from: number) => number,
  ) {}

  next(from: number): number {
    const reusable = this.from >= 0 && from >= this.from && (this.found < 0 || this.found >= from);
    if (!reusable) {
      this.from = from;
      this.found = this.find(this.text, from);
    }
    return this.found;
  }
}

function stringFinder(text: string, needle: string): NextFinder {
  return new NextFinder(text, (source, from) => source.indexOf(needle, from));
}

function patternFinder(text: string, pattern: RegExp): NextFinder {
  const global = new RegExp(pattern.source, `${pattern.flags.replace("g", "")}g`);
  return new NextFinder(text, (source, from) => {
    global.lastIndex = from;
    return global.exec(source)?.index ?? -1;
  });
}

const ADDRESS_START = /https?:\/\/|\/api\//iy;

type Finders = {
  close: NextFinder;
  addressEnd: NextFinder;
  nonSpace: NextFinder;
  quote: NextFinder;
  apostrophe: NextFinder;
  parenthesis: NextFinder;
  escapedQuote: NextFinder;
  lineBreak: NextFinder;
};

function finders(text: string): Finders {
  return {
    close: stringFinder(text, "]"),
    addressEnd: patternFinder(text, /[)\s]/),
    nonSpace: patternFinder(text, /\S/),
    quote: stringFinder(text, '"'),
    apostrophe: stringFinder(text, "'"),
    parenthesis: stringFinder(text, ")"),
    escapedQuote: stringFinder(text, "&quot;"),
    lineBreak: patternFinder(text, /[\n\r\u2028\u2029]/),
  };
}

/** Where a title that opens at `at` ends (the index after it), or -1. */
function titleEnd(text: string, at: number, form: MarkdownTitleForm, find: Finders): number {
  if (form === "escaped" && text.startsWith("&quot;", at)) {
    const close = find.escapedQuote.next(at + 6);
    const lineBreak = find.lineBreak.next(at + 6);
    return close >= 0 && (lineBreak < 0 || lineBreak > close) ? close + 6 : -1;
  }
  const closer = text[at] === "'" ? find.apostrophe : text[at] === "(" ? find.parenthesis : form === "plain" && text[at] === '"' ? find.quote : null;
  const close = closer ? closer.next(at + 1) : -1;
  return close >= 0 ? close + 1 : -1;
}

/** After an address that ends at `end`: the index after the closing `)`
 * (with an optional title between), or -1. */
function targetEnd(text: string, end: number, form: MarkdownTitleForm, find: Finders): number {
  if (text[end] === ")") return end + 1;
  if (end >= text.length) return -1;
  // The address stopped at a space: a title must follow the spaces.
  const opens = find.nonSpace.next(end);
  const title = opens < 0 ? -1 : titleEnd(text, opens, form, find);
  return title >= 0 && text[title] === ")" ? title + 1 : -1;
}

type Target = { end: number; url: string };

/** What follows a `]` at `close`: `(address title?)`, or null. */
function readTarget(text: string, close: number, form: MarkdownTitleForm, find: Finders): Target | null {
  if (text[close + 1] !== "(") return null;
  const start = close + 2;
  ADDRESS_START.lastIndex = start;
  if (!ADDRESS_START.test(text)) return null;
  const stop = find.addressEnd.next(ADDRESS_START.lastIndex);
  const end = stop < 0 ? text.length : stop;
  if (end === ADDRESS_START.lastIndex) return null;
  const after = targetEnd(text, end, form, find);
  return after < 0 ? null : { end: after, url: text.slice(start, end) };
}

/** Every picture or link in `text` replaced by what `render` gives for its
 * words (or alternative text) and address, leftmost first, as
 * `String.prototype.replace` with a global pattern replaces. */
export function replaceMarkdownTargets(
  text: string,
  kind: MarkdownTargetKind,
  form: MarkdownTitleForm,
  render: (label: string, url: string) => string,
): string {
  const opener = kind === "picture" ? "![" : "[";
  const openers = stringFinder(text, opener);
  const find = finders(text);
  const read = new Map<number, Target | null>();
  let out = "";
  let copied = 0;
  for (let at = openers.next(0); at >= 0; at = openers.next(at + 1)) {
    if (at < copied) continue;
    const labelStart = at + opener.length;
    const close = find.close.next(labelStart);
    if (close < 0) break;
    if (kind === "link" && close === labelStart) continue;
    if (!read.has(close)) read.set(close, readTarget(text, close, form, find));
    const target = read.get(close);
    if (!target) continue;
    out += text.slice(copied, at) + render(text.slice(labelStart, close), target.url);
    copied = target.end;
  }
  return out + text.slice(copied);
}
