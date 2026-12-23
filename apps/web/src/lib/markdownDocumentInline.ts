/**
 * What a line of Markdown means in a document, beyond what chat reads:
 * a backslash before a mark keeps it as text, `<br>`, `<sup>`, `<sub>` and
 * `<u>` are the breaks and marks they name, `~~x~~` is struck out, and an
 * underscore inside a word or a formula is a character.
 *
 * Marks that are text are swapped for private-use characters while the line
 * is read, and put back after.
 */
import { replaceSpans, type SpanKind } from "./textRuns";

const TEXT_BASE = 0xe200;
const ESCAPED_BASE = 0xe280;
const HIDDEN = /[\ue200-\ue2ff]/g;

const hide = (mark: string, base: number) => String.fromCharCode(base + mark.charCodeAt(0));
const hideMarks = (text: string) => text.replace(/[*_~`]/g, (mark) => hide(mark, TEXT_BASE));

const FORMULAS: SpanKind[] = [
  { open: "$$", close: "$$", least: 1 },
  { open: "\\[", close: "\\]", least: 1 },
  { open: "\\(", close: "\\)", least: 1 },
];

/** A link's address (left alone), an escaped mark, a line to fill in, or
 * underscores in a word. */
const TEXT_MARKS = /\]\([^)\s]+|\\([\\`*_#~+\-.!>|<&])|_{3,}|(?<=[\p{L}\p{N}])_+(?=[\p{L}\p{N}])/gu;

function hideText(line: string): string {
  const formulas = replaceSpans(line, FORMULAS, (kind, inner) => `${FORMULAS[kind].open}${hideMarks(inner)}${FORMULAS[kind].close}`);
  return formulas.replace(TEXT_MARKS, (found, escaped?: string) => {
    if (escaped) return escaped === "\\" ? found : hide(escaped, ESCAPED_BASE);
    return found.startsWith("](") ? found : hideMarks(found);
  });
}

const HTML_CHARS: Record<string, string> = { "<": "&lt;", ">": "&gt;", "&": "&amp;" };

function shown(hidden: string, insideCode: boolean): string {
  const code = hidden.charCodeAt(0);
  const escaped = code >= ESCAPED_BASE;
  const mark = String.fromCharCode(code - (escaped ? ESCAPED_BASE : TEXT_BASE));
  // Between backticks a backslash is a character like any other.
  return `${escaped && insideCode ? "\\" : ""}${HTML_CHARS[mark] ?? mark}`;
}

/** Code first, so nothing inside it is read as a tag. */
const DOCUMENT_TAGS = /<code>([\s\S]*?)<\/code>|&lt;br ?\/?&gt;|&lt;(sup|sub|u)&gt;((?:(?!&lt;).)*)&lt;\/\2&gt;|~~((?:(?!~~).)+)~~/g;

/** The line as document HTML, read by `render` (which escapes it). */
export function documentInlineHtml(line: string, render: (line: string) => string): string {
  return render(hideText(line))
    .replace(DOCUMENT_TAGS, (_found, code?: string, tag?: string, words?: string, struck?: string) => {
      if (code !== undefined) return `<code>${code.replace(HIDDEN, (mark) => shown(mark, true))}</code>`;
      if (tag) return `<${tag}>${words}</${tag}>`;
      return struck ? `<s>${struck}</s>` : "<br>";
    })
    .replace(HIDDEN, (mark) => shown(mark, false));
}
