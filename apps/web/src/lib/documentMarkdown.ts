/** A document draft as a Markdown file: the same blocks the Word export is
 * written from, in Markdown's own notation. */
import { diagramsAsFencedText } from "./documentDiagrams";
import { parseDocBlocks, type DocBlock, type DocCell, type DocPicture, type DocRun } from "./docxExport";
import type { DocxList } from "./docxNumbering";
import { isListElement, numberedItems } from "./documentLists";
import { splitPageSetup } from "./documentPageSetup";
import { longestRun, withoutTrailing } from "./textRuns";

/* ------------------------------ words ------------------------------ */

/** Marks that would be read as formatting. An underscore inside a word and a
 * line of underscores to fill in are already plain text in Markdown. */
const TEXT_MARKS = /[*`]|~(?=~)|(?<![\p{L}\p{N}_])_{1,2}(?=[^\s_])|(?<=[^\s_])_{1,2}(?![\p{L}\p{N}_])|<(?=[a-z/!?])|&(?=#?\w+;)/giu;
const escapeText = (text: string) => text.replace(TEXT_MARKS, (mark) => mark.replace(/./g, "\\$&"));

/** The start of a line that would be read as a heading, a list, a quote, a
 * code fence, or a rule. */
function escapeLineStart(line: string) {
  return line
    .replace(/^(\s*)(#{1,6}\s|[-+](?:\s|$)|>|~{3}|-{3,}\s*$|={3,}\s*$)/, "$1\\$2")
    .replace(/^(\s*\d{1,9})([.)])(?=\s|$)/, "$1\\$2");
}

type Mark = "href" | "bold" | "strike" | "italic" | "script" | "code";
const MARKS: Mark[] = ["href", "bold", "strike", "italic", "script", "code"];

function markOf(run: DocRun, mark: Mark): string | undefined {
  if (mark === "href") return run.href;
  if (mark === "code") return run.font === "Consolas" ? "code" : undefined;
  if (mark === "script") return run.superscript ? "sup" : run.subscript ? "sub" : undefined;
  return run[mark] ? mark : undefined;
}

/** Emphasis goes around words: its outer spaces stay outside, and each line
 * is marked on its own. */
function around(text: string, open: string, close = open) {
  return text
    .split("\n")
    .map((line) => line.replace(/^(\s*)([\s\S]*?)(\s*)$/, (_line, before: string, words: string, after: string) => (words ? `${before}${open}${words}${close}${after}` : line)))
    .join("\n");
}

function marked(mark: Mark, value: string, inner: string, besideWord: boolean): string {
  if (mark === "href") return `[${inner.replace(/\n/g, " ")}](${value})`;
  if (mark === "bold") return around(inner, "**");
  if (mark === "strike") return around(inner, "~~");
  // An underscore touching a letter is a character, so a star does it there.
  if (mark === "italic") return around(inner, besideWord ? "*" : "_");
  if (mark === "script") return around(inner, `<${value}>`, `</${value}>`);
  const fence = "`".repeat(longestRun(inner, "`") + 1);
  return around(inner, fence);
}

type Pictures = { leftOut: number };

function runText(run: DocRun, pictures: Pictures): string {
  if (run.picture) return pictureMarkdown(run.picture, pictures);
  if (run.rule) return "________________";
  return run.font === "Consolas" ? run.text : escapeText(run.text);
}

function isWordAt(text: string | undefined, end: "first" | "last") {
  return end === "first" ? /^[\p{L}\p{N}]/u.test(text ?? "") : /[\p{L}\p{N}]$/u.test(text ?? "");
}

function inlineMarkdown(runs: DocRun[], pictures: Pictures, marks: Mark[] = MARKS): string {
  const [mark, ...rest] = marks;
  if (!mark) return runs.map((run) => runText(run, pictures)).join("");
  let out = "";
  for (let from = 0; from < runs.length; ) {
    const value = markOf(runs[from], mark);
    let to = from + 1;
    while (to < runs.length && markOf(runs[to], mark) === value) to += 1;
    const inner = inlineMarkdown(runs.slice(from, to), pictures, rest);
    const besideWord = isWordAt(runs[from - 1]?.text, "last") || isWordAt(runs[to]?.text, "first");
    out += value ? marked(mark, value, inner, besideWord) : inner;
    from = to;
  }
  return out;
}

/** The runs as one line, for the places Markdown gives only one. */
const oneLine = (runs: DocRun[], pictures: Pictures) => inlineMarkdown(runs, pictures).trim().replace(/ *\n */g, "<br>");

const lines = (runs: DocRun[], pictures: Pictures) =>
  inlineMarkdown(runs, pictures).trim().split("\n").map((line) => escapeLineStart(line.trim()));

/* ------------------------------ for a model ------------------------------ */

/** Text already in Markdown, on the one line an item or a cell has. */
export const asOneLine = (text: string) => text.trim().replace(/\s*\n\s*/g, "<br>");

/** A list on the page as Markdown, its items' words written by `words`. Its
 * sub-lists are read from inside their items (see tidyLists). */
export function listMarkdown(list: HTMLElement, words: (item: Element) => string, indent = ""): string {
  return numberedItems(list)
    .flatMap(({ item, number }) => {
      const marker = list.tagName === "OL" ? `${number}.` : "-";
      const own = item.cloneNode(true) as HTMLElement;
      Array.from(own.children).filter(isListElement).forEach((child) => child.remove());
      const inside = `${indent}${" ".repeat(marker.length + 1)}`;
      return [
        `${indent}${marker} ${asOneLine(words(own))}`,
        ...Array.from(item.children).filter(isListElement).map((child) => listMarkdown(child, words, inside)),
      ];
    })
    .join("\n");
}

/* ------------------------------ pictures ------------------------------ */

const plainAlt = (alt: string) => alt.replace(/[[\]\s]+/g, " ").trim();

/** A picture on the web is linked. One the draft holds has no address a
 * reader of the file could open, so its place is named. */
function pictureMarkdown(picture: DocPicture, pictures: Pictures): string {
  if (/^https?:\/\//i.test(picture.src)) return `![${plainAlt(picture.alt)}](${picture.src.replace(/[()\s]/g, encodeURIComponent)})`;
  pictures.leftOut += 1;
  return `[Picture: ${plainAlt(picture.alt) || "no description"}]`;
}

/* ------------------------------ blocks ------------------------------ */

const TABLE_RULES: Record<string, string> = { left: "---", center: ":---:", right: "---:", justify: "---" };

function tableMarkdown({ rows, columns }: Extract<DocBlock, { kind: "table" }>, pictures: Pictures): string {
  const text = (cell: DocCell) => oneLine(cell.runs, pictures).replace(/\|/g, "\\|");
  // Markdown cannot merge cells: the words go in the first, the rest are empty.
  const cells = (row: DocCell[]) => row.flatMap((cell) => [text(cell), ...Array.from({ length: cell.colSpan - 1 }, () => "")]);
  const line = (values: string[]) => `| ${values.join(" | ")} |`;
  const aligns = (rows.find((row) => row.length === columns) ?? []).map((cell) => TABLE_RULES[cell.align ?? "left"]);
  const [first, ...body] = rows;
  const headed = first.some((cell) => cell.header);
  return [
    headed ? line(cells(first)) : line(Array.from({ length: columns }, () => "")),
    line(Array.from({ length: columns }, (_, index) => aligns[index] ?? "---")),
    ...(headed ? body : rows).map((row) => line(cells(row))),
  ].join("\n");
}

function codeMarkdown(text: string, language = "") {
  const fence = "`".repeat(Math.max(3, longestRun(text, "`") + 1));
  return `${fence}${language}\n${text}\n${fence}`;
}

/** Numbers list items as the page does: a list counts on after its sub-lists. */
function listLines() {
  const next = new Map<DocxList, number>();
  /** Where each open level's text starts, so what is inside it lines up. */
  let textAt: number[] = [];
  return (block: Extract<DocBlock, { kind: "list-item" }>, pictures: Pictures): string => {
    const text = oneLine(block.runs, pictures);
    textAt = textAt.slice(0, block.list ? block.level : block.level + 1);
    const indent = " ".repeat(textAt.at(-1) ?? 0);
    if (!block.list) return `\n${indent}${escapeLineStart(text)}`;
    const number = next.get(block.list) ?? block.list.start;
    next.set(block.list, number + 1);
    const marker = block.list.marker === "bullet" ? "-" : `${number}.`;
    textAt.push(indent.length + marker.length + 1);
    return `${indent}${marker} ${text}`.trimEnd();
  };
}

function blockMarkdown(block: Exclude<DocBlock, { kind: "list-item" }>, pictures: Pictures): string {
  switch (block.kind) {
    case "heading":
      return `${"#".repeat(block.level)} ${oneLine(block.runs, pictures)}`;
    case "quote":
      return quoteMarkdown(lines(block.runs, pictures));
    case "code":
      return codeMarkdown(block.text, block.language);
    case "table":
      return tableMarkdown(block, pictures);
    case "image":
      return [pictureMarkdown(block, pictures), escapeText(block.caption)].filter(Boolean).join("\n\n");
    case "page-break":
    case "divider":
      return ruleMarkdown(block);
    default:
      return lines(block.runs, pictures).join("  \n");
  }
}

const quoteMarkdown = (quoted: string[]) => quoted.map((line) => `> ${line}`).join("  \n");

/** A line across the page; a page break the editor made itself is not one. */
const ruleMarkdown = (block: DocBlock) => (block.kind === "page-break" && !block.authored ? "" : "---");

/** The list a top-level item belongs to. */
const topListOf = (block: DocBlock): DocxList | null => (block.kind === "list-item" && block.level === 0 ? block.list : null);

/** Whether a numbered list would be read as the one above it counting on. */
const wouldJoin = (list: DocxList | null, above: DocxList | null) =>
  Boolean(list && above && list !== above && list.marker !== "bullet" && above.marker !== "bullet");

/** What goes between two blocks. Two numbered lists in a row, or a number set
 * by hand, would be read as one list counting on: an empty comment between
 * them keeps them apart. */
function blockGaps() {
  let after: DocBlock["kind"] | null = null;
  let topList: DocxList | null = null;
  return (block: DocBlock): string => {
    const listGoesOn = after === "list-item" && block.kind === "list-item";
    const list = topListOf(block);
    const gap = !after ? "" : listGoesOn && wouldJoin(list, topList) ? "\n\n<!-- -->\n\n" : listGoesOn ? "\n" : "\n\n";
    after = block.kind;
    if (list || block.kind !== "list-item") topList = list;
    return gap;
  };
}

/** Diagrams as code blocks of their own language, which every Markdown
 * reader (this one included) draws or shows as written. */
function withDiagramSources(html: string): string {
  const fenced = diagramsAsFencedText(html);
  if (fenced === html) return html;
  const template = document.createElement("template");
  template.innerHTML = fenced;
  template.content.querySelectorAll("p").forEach((paragraph) => {
    const fence = /^(`{3,})(\S*)\n([\s\S]*)\n\1$/.exec(paragraph.textContent ?? "");
    if (!fence) return;
    const code = document.createElement("pre");
    code.dataset.language = fence[2];
    code.textContent = fence[3];
    paragraph.replaceWith(code);
  });
  return template.innerHTML;
}

const plainWords = (block: DocBlock | undefined) =>
  block && "runs" in block ? block.runs.map((run) => run.text).join("").replace(/\s+/g, " ").trim().toLowerCase() : "";

/** The title leads the file, unless the document already opens with it. */
function withoutRepeatedTitle(blocks: DocBlock[], title: string): DocBlock[] {
  const [first, second] = blocks;
  const added = first?.kind === "heading" && plainWords(first) === title.trim().toLowerCase() && plainWords(second) === plainWords(first);
  return added ? blocks.slice(1) : blocks;
}

/** The document as Markdown, and what the person must be told is not in it. */
export function documentMarkdown(title: string, html: string): { markdown: string; warnings: string[] } {
  const blocks = withoutRepeatedTitle(parseDocBlocks(withDiagramSources(splitPageSetup(html).bodyHtml), title.trim()), title);
  const pictures: Pictures = { leftOut: 0 };
  const listLine = listLines();
  const gapBefore = blockGaps();
  let markdown = "";
  for (const block of blocks) {
    const text = block.kind === "list-item" ? listLine(block, pictures) : blockMarkdown(block, pictures);
    if (text) markdown += gapBefore(block) + text;
  }
  const { leftOut } = pictures;
  return {
    markdown: `${withoutTrailing(markdown, "\n")}\n`,
    warnings: leftOut
      ? [`Markdown holds words only, so ${leftOut === 1 ? "1 picture was" : `${leftOut} pictures were`} left out. Export to Word or PDF to keep ${leftOut === 1 ? "it" : "them"}.`]
      : [],
  };
}
