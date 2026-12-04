/** Text trimming and line reading in one pass.
 *
 * Patterns like `/\s+$/` or `/^\s*title\s*:(.+)$/m` restart their scan at
 * every position of a long run (a line of spaces, a page of blank lines), so
 * their cost grows with the square of the run. These helpers do the same
 * jobs walking the text once.
 */

/** The text without a trailing run of the given characters. */
export function withoutTrailing(text: string, chars: string): string {
  let end = text.length;
  while (end > 0 && chars.includes(text[end - 1]!)) end -= 1;
  return text.slice(0, end);
}

/** The text without a leading run of the given characters. */
export function withoutLeading(text: string, chars: string): string {
  let start = 0;
  while (start < text.length && chars.includes(text[start]!)) start += 1;
  return text.slice(start);
}

/** The text without a leading or trailing run of the given characters. */
export function withoutRuns(text: string, chars: string): string {
  return withoutTrailing(withoutLeading(text, chars), chars);
}

/** What follows the first line whose start matches `head` (a pattern
 * anchored at `^`, with no `m` flag): the rest of that line with its leading
 * spaces gone, or, when nothing is left of it, the next line that holds
 * anything. The pattern is tried on one line at a time. */
export function valueAfterHead(source: string, head: RegExp): string | undefined {
  const lines = source.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const found = valueAt(lines, index, head);
    if (found) return found.value;
  }
  return undefined;
}

/** valueAfterHead for one line: the value and the line it was read from, or
 * undefined when the line does not start with `head` or nothing follows. A
 * head followed by nothing looks ahead once: if no later line holds
 * anything, no later head can find a value either. */
export function valueAt(lines: string[], index: number, head: RegExp): { value: string; line: number } | undefined {
  const match = head.exec(lines[index]!);
  if (!match) return undefined;
  const rest = lines[index]!.slice(match[0].length).trimStart();
  if (rest) return { value: rest, line: index };
  for (let next = index + 1; next < lines.length; next += 1) {
    if (lines[next]!.trim()) return { value: lines[next]!.trimStart(), line: next };
  }
  return undefined;
}

/** The length of the longest run of `char` in the text. */
export function longestRun(text: string, char: string): number {
  let longest = 0;
  let run = 0;
  for (const each of text) {
    run = each === char ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return longest;
}

/** A kind of span: what opens it, what closes it, and how much it must hold
 * between them (`[\s\S]+?` holds one character or more, `*?` none). */
export type SpanKind = { open: string; close: string; least: number };

/** Each span (the leftmost first, earlier kinds first where two open at the
 * same place, each closing at its nearest closer) replaced by what
 * `replace` returns for its kind and inner text. The same matches as a
 * regular expression of lazy alternatives, in one pass: once a kind's
 * opener finds no closer, no later opener of that kind can. */
export function replaceSpans(text: string, kinds: SpanKind[], replace: (kind: number, inner: string) => string): string {
  const next = kinds.map(() => -1);
  let out = "";
  let from = 0;
  for (let at = 0; at < text.length; ) {
    const found = nearestOpener(text, kinds, next, at);
    if (!found) break;
    const kind = kinds[found.kind]!;
    const close = text.indexOf(kind.close, found.at + kind.open.length + kind.least);
    if (close < 0) {
      next[found.kind] = Number.POSITIVE_INFINITY;
      continue;
    }
    out += text.slice(from, found.at) + replace(found.kind, text.slice(found.at + kind.open.length, close));
    from = close + kind.close.length;
    at = from;
  }
  return out + text.slice(from);
}

/** The nearest opener at or after `at` among the kinds still open (`next`
 * keeps each kind's last found place, so no stretch is searched twice). */
function nearestOpener(text: string, kinds: SpanKind[], next: number[], at: number): { at: number; kind: number } | null {
  let best: { at: number; kind: number } | null = null;
  kinds.forEach((kind, index) => {
    if (next[index]! < at) next[index] = text.indexOf(kind.open, at);
    if (next[index]! < 0) next[index] = Number.POSITIVE_INFINITY;
    if (next[index]! !== Number.POSITIVE_INFINITY && (!best || next[index]! < best.at)) best = { at: next[index]!, kind: index };
  });
  return best;
}
