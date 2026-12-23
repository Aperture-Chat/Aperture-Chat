/** Deterministic document → deck conversion.
 *
 * Walks the sanitized document HTML (same parsing idiom as the DOCX
 * exporter's parseDocBlocks) and produces a structured deck: headings start
 * slides, paragraphs and lists become bullets, blockquotes become quote
 * slides, images and rendered diagrams become image slides. Content the deck
 * format cannot carry (unrendered diagrams, tables' structure) is reported in
 * `warnings` — never silently dropped.
 */

import {
  DECK_SCHEMA_VERSION,
  DECK_BULLETS_PER_SLIDE,
  MAX_SLIDE_BACKGROUND_CHARS,
  MAX_DECK_SLIDES,
  blankSlideDeck,
  createDeckSlide,
  deckRichText,
  deckThemeDesign,
  defaultDeckTheme,
  type DeckBullet,
  type DeckSlide,
  type DeckTextRun,
  type SlideDeck,
} from "./deckModel";
import { CHART_HEIGHT_PX, chartPicture, nextTask } from "../documentChart";
import { resolvedMediaBox } from "./deckGeometry";
import { keepPicture, type PictureEncoder } from "../draftPictureKeep";
import { losslessPictureWithin, type PictureRedraw } from "./deckPictureFit";
import {
  diagramsLeftOutWarning,
  drawDiagramsForFile,
  hasUnrenderedDocumentDiagram,
  isDiagramFigure,
  isDrawnDiagram,
} from "../documentDiagrams";

export type DeckFromDocumentResult = { deck: SlideDeck; warnings: string[] };

export type OpenDeckOptions = {
  /** Redraws a picture as a JPEG no larger than an edge (the document's
   * picture encoder); without one, a picture past the limit is left out. */
  encode?: PictureEncoder;
  /** Redraws a picture as a PNG no larger than an edge. With one, a chart,
   * diagram, or screenshot past the limit stays a PNG, so its slide still
   * shows it whole. */
  redraw?: PictureRedraw;
  /** Told when the conversion fails while it is still wanted. */
  failed?: (error: unknown) => void;
};

let conversionSlideCounter = 0;
function conversionSlideId() {
  conversionSlideCounter += 1;
  return `slide-c${conversionSlideCounter}`;
}

/** Normalizes the colour spellings browsers produce (#rgb, #rrggbb, rgb(...))
 * into the deck model's single #rrggbb form. */
export function normalizeRunColor(value: string | null | undefined): string | null {
  if (!value) return null;
  const text = value.trim().toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  if (/^#[0-9a-f]{6}$/.test(text)) return text;
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(text);
  if (rgb) {
    const channel = (raw: string) => {
      const number = Math.max(0, Math.min(255, Math.round(Number(raw))));
      return Number.isFinite(number) ? number.toString(16).padStart(2, "0") : null;
    };
    const parts = [channel(rgb[1]), channel(rgb[2]), channel(rgb[3])];
    if (parts.every((part): part is string => part !== null)) return `#${parts.join("")}`;
  }
  return null;
}

/** Shared DOM→runs parser: also used by the deck editor to read formatted
 * text back out of contentEditable slide blocks. */
const DECORATION_NAME = /\s*text-decoration/iy;

/** Where the declaration after the one at `start` begins, or -1. */
function nextDeclaration(style: string, start: number): number {
  const semicolon = style.indexOf(";", start);
  return semicolon < 0 ? -1 : semicolon + 1;
}

/** Whether a `text-decoration…:` declaration's value holds `word`, read as
 * `(?:^|;)\s*text-decoration[^:]*:\s*[^;]*word` did. Each value is looked at
 * once, however many declarations lead to it. */
function decorationHas(style: string, word: RegExp): boolean {
  let seen = -1;
  let colon = -2;
  for (let start = 0; start >= 0; start = nextDeclaration(style, start)) {
    DECORATION_NAME.lastIndex = start;
    if (!DECORATION_NAME.test(style)) continue;
    if (colon !== -1 && colon < DECORATION_NAME.lastIndex) colon = style.indexOf(":", DECORATION_NAME.lastIndex);
    if (colon < 0) return false;
    if (colon === seen) continue;
    seen = colon;
    const end = style.indexOf(";", colon);
    if (word.test(style.slice(colon + 1, end < 0 ? undefined : end))) return true;
  }
  return false;
}

const INLINE_SPACE = /[^\S\n]/;

/** `text` without trailing spaces other than line breaks. */
function withoutTrailingSpace(text: string): string {
  let end = text.length;
  while (end > 0 && INLINE_SPACE.test(text[end - 1]!)) end -= 1;
  return text.slice(0, end);
}

/** Tags that start a line of their own. */
const LINE_BLOCK = /^(?:DIV|P|LI|UL|OL|DL|DT|DD|H[1-6]|BLOCKQUOTE|PRE|SECTION|ARTICLE|HEADER|FOOTER|ASIDE|MAIN|NAV|TABLE|TBODY|THEAD|TFOOT|TR|FIGURE|FIGCAPTION|ADDRESS|HR)$/;

/** Whether a <br> only holds its block open (`<div>First<br></div>`, or the
 * empty `<div><br></div>` Enter makes) and so starts no line of its own. */
function isFillerBreak(br: Element, root: Element): boolean {
  let node: Node = br;
  for (;;) {
    if (somethingFollows(node)) return false;
    const parent = node.parentElement;
    if (!parent || parent === root) return false;
    if (LINE_BLOCK.test(parent.tagName)) return true;
    node = parent;
  }
}

/** Whether words or another line break come after a node, beside it. */
function somethingFollows(node: Node): boolean {
  for (let next = node.nextSibling; next; next = next.nextSibling) {
    if (next.textContent?.trim() || (next instanceof Element && (next.tagName === "BR" || next.querySelector("br")))) return true;
  }
  return false;
}

/** Collects runs line by line. A line break is a run of its own without
 * formatting, however the page made it (Enter's block, a pasted paragraph, a
 * <br>), so a text box drawn from the runs reads back as the same runs. */
class RunLines {
  readonly runs: DeckTextRun[] = [];
  /** The current line holds something, so a block after it starts a new one. */
  private open = false;
  private breakDue = false;

  add(run: DeckTextRun) {
    // Space between blocks is how the page is written, not a word.
    if (!run.text.trim() && (this.breakDue || !this.open)) return;
    this.startLine();
    this.runs.push(run);
  }

  lineBreak() {
    this.startLine();
    this.runs.push({ text: "\n" });
    this.open = false;
  }

  /** Reads a block's content, on lines of its own. */
  block(read: () => void) {
    this.blockEdge();
    read();
    this.blockEdge();
  }

  private blockEdge() {
    if (this.open) this.breakDue = true;
  }

  /** Puts what comes next on a line that is open. */
  startLine() {
    if (this.breakDue) this.runs.push({ text: "\n" });
    this.breakDue = false;
    this.open = true;
  }
}

export function textRunsFromElement(element: Element): DeckTextRun[] {
  const lines = new RunLines();
  const { runs } = lines;
  const walk = (node: Node, format: Omit<DeckTextRun, "text">) => {
    if (node.nodeType === Node.TEXT_NODE) {
      lines.add({ ...format, text: (node.textContent ?? "").replace(/\s+/g, " ") });
      return;
    }
    if (!(node instanceof Element)) return;
    const tag = node.tagName;
    if (tag === "BR") {
      if (isFillerBreak(node, element)) lines.startLine();
      else lines.lineBreak();
      return;
    }
    const next = { ...format };
    if (tag === "B" || tag === "STRONG") next.bold = true;
    if (tag === "I" || tag === "EM") next.italic = true;
    if (tag === "U") next.underline = true;
    if (tag === "S" || tag === "STRIKE" || tag === "DEL") next.strike = true;
    // execCommand("foreColor") emits <font color> without styleWithCSS and
    // <span style="color: rgb(...)"> with it; both have to read back or the
    // colour silently disappears on the next model sync.
    if (tag === "FONT") {
      const attribute = normalizeRunColor(node.getAttribute("color"));
      if (attribute) next.color = attribute;
    }
    const style = node.getAttribute("style") ?? "";
    const colorMatch = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(style);
    const styleColor = colorMatch ? normalizeRunColor(colorMatch[1]) : null;
    if (styleColor) next.color = styleColor;
    if (/(?:^|;)\s*font-weight\s*:\s*(bold|[6-9]00)\b/i.test(style)) next.bold = true;
    // "normal" is a real instruction on regions the layout renders bold.
    if (/(?:^|;)\s*font-weight\s*:\s*(normal|[1-5]00)\b/i.test(style)) next.bold = false;
    if (/(?:^|;)\s*font-style\s*:\s*italic\b/i.test(style)) next.italic = true;
    if (/(?:^|;)\s*font-style\s*:\s*normal\b/i.test(style)) next.italic = false;
    if (decorationHas(style, /underline/i)) next.underline = true;
    if (decorationHas(style, /line-through/i)) next.strike = true;
    const sizeMatch = /(?:^|;)\s*font-size\s*:\s*([\d.]+)px/i.exec(style);
    if (sizeMatch) {
      const px = Number(sizeMatch[1]);
      // The stage renders 1pt as 1px, so a px size maps straight to points.
      if (Number.isFinite(px) && px >= 8 && px <= 96) next.sizePt = Math.round(px);
    }
    const familyMatch = /(?:^|;)\s*font-family\s*:\s*([^;]+)/i.exec(style);
    if (familyMatch) {
      // First family only, unquoted — the run model stores one plain name.
      const family = (familyMatch[1].split(",")[0] ?? "")
        .replace(/["']/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (family && /^[a-z0-9][a-z0-9 \-]{0,58}$/i.test(family)) next.font = family;
    }
    const read = () => node.childNodes.forEach((child) => walk(child, next));
    if (node !== element && LINE_BLOCK.test(tag)) lines.block(read);
    else read();
  };
  walk(element, {});
  // A box emptied by hand keeps a <br> and holds nothing.
  if (!runs.some((run) => run.text.trim())) return [];
  // Merge identical-format neighbors so the deck stays compact.
  const merged: DeckTextRun[] = [];
  for (const run of runs) {
    const previous = merged[merged.length - 1];
    if (
      previous &&
      previous.bold === run.bold &&
      previous.italic === run.italic &&
      previous.underline === run.underline &&
      previous.strike === run.strike &&
      previous.color === run.color &&
      previous.sizePt === run.sizePt &&
      previous.font === run.font
    ) {
      previous.text += run.text;
    } else {
      merged.push({ ...run });
    }
  }
  if (merged.length) {
    merged[0].text = merged[0].text.replace(/^[^\S\n]+/, "");
    merged[merged.length - 1].text = withoutTrailingSpace(merged[merged.length - 1].text);
  }
  return merged.filter((run) => run.text.length > 0);
}

function listBullets(list: Element, level: 0 | 1 | 2, bullets: DeckBullet[]) {
  Array.from(list.children).forEach((child) => {
    if (child.tagName !== "LI") return;
    const nested = child.querySelector(":scope > ul, :scope > ol");
    const itemClone = child.cloneNode(true) as Element;
    // A picture or chart in the item gets a slide of its own, caption and all.
    itemClone.querySelectorAll("ul, ol, figure").forEach((inner) => inner.remove());
    const runs = textRunsFromElement(itemClone);
    if (runs.length) bullets.push({ runs, level });
    if (nested) listBullets(nested, Math.min(2, level + 1) as 0 | 1 | 2, bullets);
  });
}

type PendingSlide = { title: string; bullets: DeckBullet[] };

type SlidePicture =
  | { image: { src: string; alt: string }; caption: string }
  | "unrendered-diagram"
  | "unsafe-image"
  | "undrawn-chart";

const SAFE_SLIDE_PICTURE = /^(https:\/\/|data:image\/(png|jpe?g|gif|webp);)/i;

/** Each chart's slide picture, drawn ahead of the conversion (see
 * drawSlideCharts); a chart not in it is drawn when it is met. */
type ChartPictures = ReadonlyMap<Element, SlidePicture>;

/** The slides a figure or an image puts in the deck, one per picture, or why
 * a picture cannot go. A chart is CSS in the editor, so the slide gets a
 * picture of its bars. A drawn diagram is a picture like any other; one that
 * is not drawn has nothing to carry (the same rule as every file:
 * isDrawnDiagram). A figure with several pictures gives each its own slide,
 * each under the figure's caption. */
function slidePictures(node: Element, charts: ChartPictures): SlidePicture[] {
  if (node.classList.contains("document-chart-block")) return [charts.get(node) ?? slideChartPicture(node)];
  const diagram = isDiagramFigure(node);
  if (diagram && !isDrawnDiagram(node)) return ["unrendered-diagram"];
  if (node.tagName === "IMG") return [picturedSlide(node, null, false)];
  return Array.from(node.querySelectorAll("img")).map((image) => picturedSlide(image, node, diagram));
}

function slideChartPicture(chart: Element): SlidePicture {
  return chartPicture(chart, slideChartWidthPx()) ?? "undrawn-chart";
}

/** Draws every chart's slide picture in turn, pausing for the page between
 * charts (drawing one takes the page about 70 ms). */
async function drawSlideCharts(root: ParentNode, pause: () => Promise<void>): Promise<ChartPictures> {
  const charts = new Map<Element, SlidePicture>();
  for (const [index, chart] of Array.from(root.querySelectorAll("figure.document-chart-block")).entries()) {
    if (index > 0) await pause();
    charts.set(chart, slideChartPicture(chart));
  }
  return charts;
}

/** A picture with a safe address, under its figure's caption (a diagram's
 * words when it has none). */
function picturedSlide(image: Element, figure: Element | null, diagram: boolean): SlidePicture {
  const src = (image.getAttribute("src") ?? "").trim();
  if (!SAFE_SLIDE_PICTURE.test(src)) return "unsafe-image";
  const alt = (image.getAttribute("alt") ?? "").trim();
  return { image: { src, alt }, caption: figure ? slideCaption(figure, diagram ? alt : "") : "" };
}

/** A chart is a PNG, so every slide design shows it whole (deckPictureFit).
 * It is drawn in the shape of a new deck's picture box, as wide, for the
 * editor's chart height, as that box, so in that design it also fills it. */
function slideChartWidthPx(): number {
  const box = resolvedMediaBox(createDeckSlide("image-caption", "chart"), deckThemeDesign(defaultDeckTheme()));
  return box ? (CHART_HEIGHT_PX * box.w) / box.h : CHART_HEIGHT_PX * 2;
}

function slideCaption(figure: Element, fallback: string): string {
  return plainText(figure.querySelector("figcaption")) || fallback;
}

function plainText(node: Node | null): string {
  return (node?.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** A block's own words: the captions of the figures inside it belong to
 * their pictures, which get slides of their own. */
function withoutFigures(node: Element): Element {
  const copy = node.cloneNode(true) as Element;
  copy.querySelectorAll("figure").forEach((figure) => figure.remove());
  return copy;
}

/** The figures and loose images inside a block, in reading order, each once. */
function picturesInside(container: Element): Element[] {
  return Array.from(container.querySelectorAll("figure, img")).filter((element) => {
    const outer = element.parentElement?.closest("figure");
    return !outer || !container.contains(outer);
  });
}

/** Builds the slides in document order. Every picture under a heading gets
 * that heading as its slide title, wherever it sat (a sentence, a list, a
 * quote, a table), and anything left out is counted for the warnings. */
class DeckSlides {
  readonly slides: DeckSlide[] = [];
  titleSlideDone = false;
  private pending: PendingSlide | null = null;
  private section = "";
  private readonly leftOut = { unsafeImages: 0, undrawnDiagrams: 0, undrawnCharts: 0, flattenedTables: 0 };

  constructor(readonly charts: ChartPictures = new Map()) {}

  addTitleSlide(runs: DeckTextRun[], documentTitle: string) {
    this.titleSlideDone = true;
    this.slides.push({
      id: conversionSlideId(),
      notes: "",
      layout: "title",
      // Heading formatting carries into the title now that it is rich text.
      title: runs.length ? runs : deckRichText(documentTitle),
      subtitle: [],
    });
  }

  beginSection(title: string) {
    this.flush();
    this.section = title;
    this.pending = { title, bullets: [] };
  }

  addBullet(bullet: DeckBullet) {
    this.pending ??= { title: this.section, bullets: [] };
    this.pending.bullets.push(bullet);
  }

  addQuote(text: string) {
    this.flush();
    if (text) this.slides.push({ id: conversionSlideId(), notes: "", layout: "quote", quote: deckRichText(text), attribution: [] });
  }

  noteFlattenedTable() {
    this.leftOut.flattenedTables += 1;
  }

  addPicture(picture: SlidePicture) {
    if (picture === "unrendered-diagram") this.leftOut.undrawnDiagrams += 1;
    else if (picture === "unsafe-image") this.leftOut.unsafeImages += 1;
    else if (picture === "undrawn-chart") this.leftOut.undrawnCharts += 1;
    else this.pushPictureSlide(picture.image, picture.caption);
  }

  private pushPictureSlide(image: { src: string; alt: string }, caption: string) {
    // A heading whose first content is this picture titles its slide; it
    // needs no section slide of its own.
    if (this.pending && !this.pending.bullets.length) this.pending = null;
    this.flush();
    this.slides.push({
      id: conversionSlideId(),
      notes: "",
      layout: "image-caption",
      title: deckRichText(this.section),
      image,
      caption: deckRichText(caption),
    });
  }

  flush() {
    const pending = this.pending;
    this.pending = null;
    if (!pending) return;
    if (!pending.bullets.length) {
      if (pending.title.trim()) this.slides.push({ ...createDeckSlide("section", conversionSlideId()), title: deckRichText(pending.title) } as DeckSlide);
      return;
    }
    for (let start = 0; start < pending.bullets.length; start += DECK_BULLETS_PER_SLIDE) {
      this.slides.push({
        id: conversionSlideId(),
        notes: "",
        layout: "title-bullets",
        title: deckRichText(start === 0 ? pending.title : `${pending.title} (cont.)`),
        bullets: pending.bullets.slice(start, start + DECK_BULLETS_PER_SLIDE),
      });
    }
  }

  warnings(): string[] {
    const { unsafeImages, undrawnCharts, undrawnDiagrams, flattenedTables } = this.leftOut;
    const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);
    return [
      unsafeImages &&
        `${unsafeImages} image${plural(unsafeImages, "", "s")} had no safe image address and ${plural(unsafeImages, "was", "were")} left out.`,
      undrawnCharts &&
        plural(undrawnCharts, "1 chart could not be drawn and was left out.", `${undrawnCharts} charts could not be drawn and were left out.`),
      undrawnDiagrams &&
        `${diagramsLeftOutWarning(undrawnDiagrams, "deck")[0]} To show ${plural(undrawnDiagrams, "it", "them")}, add a picture of ${plural(undrawnDiagrams, "it", "them")} to a slide.`,
      flattenedTables &&
        `${flattenedTables} table${plural(flattenedTables, "", "s")} flattened to text rows — native slide tables are not supported yet.`,
    ].filter((warning): warning is string => Boolean(warning));
  }
}

type BlockHandler = (node: Element, deck: DeckSlides, documentTitle: string) => void;

/** After a block's words, each picture inside it gets a slide of its own. */
function picturesAfter(node: Element, deck: DeckSlides) {
  picturesInside(node).forEach((element) => figureBlock(element, deck));
}

function headingBlock(node: Element, deck: DeckSlides, documentTitle: string) {
  const runs = textRunsFromElement(node);
  if (node.tagName === "H1" && !deck.titleSlideDone) deck.addTitleSlide(runs, documentTitle);
  else deck.beginSection(runs.map((run) => run.text).join(""));
  picturesAfter(node, deck);
}

function boldLineBlock(node: Element, deck: DeckSlides) {
  const runs = textRunsFromElement(withoutFigures(node));
  if (runs.length) deck.addBullet({ runs: runs.map((run) => ({ ...run, bold: true as const })), level: 0 });
  picturesAfter(node, deck);
}

function paragraphBlock(node: Element, deck: DeckSlides) {
  const runs = textRunsFromElement(withoutFigures(node));
  if (runs.length) deck.addBullet({ runs, level: 0 });
  picturesAfter(node, deck);
}

function listBlock(node: Element, deck: DeckSlides) {
  const bullets: DeckBullet[] = [];
  listBullets(node, 0, bullets);
  bullets.forEach((bullet) => deck.addBullet(bullet));
  picturesAfter(node, deck);
}

function quoteBlock(node: Element, deck: DeckSlides) {
  deck.addQuote(plainText(withoutFigures(node)));
  picturesAfter(node, deck);
}

function tableBlock(node: Element, deck: DeckSlides) {
  deck.noteFlattenedTable();
  withoutFigures(node)
    .querySelectorAll("tr")
    .forEach((row) => {
      const cells = Array.from(row.querySelectorAll("th,td")).map(plainText).filter(Boolean);
      if (cells.length) deck.addBullet({ runs: [{ text: cells.join(" | ") }], level: 0 });
    });
  picturesAfter(node, deck);
}

/** A figure's pictures; when none of them can go on a slide (gone, or no
 * safe address), its caption stays as words, since the page shows it. */
function figureBlock(node: Element, deck: DeckSlides) {
  const pictures = slidePictures(node, deck.charts);
  pictures.forEach((picture) => deck.addPicture(picture));
  const placed = pictures.some((picture) => typeof picture !== "string");
  const caption = placed ? "" : plainText(node.querySelector("figcaption"));
  if (caption) deck.addBullet({ runs: [{ text: caption }], level: 0 });
}

function preBlock(node: Element, deck: DeckSlides) {
  const text = (node.textContent ?? "").trim();
  if (text) deck.addBullet({ runs: [{ text: text.slice(0, 300) }], level: 0 });
}

const BLOCK_HANDLERS: Record<string, BlockHandler> = {
  h1: headingBlock,
  h2: headingBlock,
  h3: boldLineBlock,
  p: paragraphBlock,
  ul: listBlock,
  ol: listBlock,
  blockquote: quoteBlock,
  table: tableBlock,
  figure: figureBlock,
  img: figureBlock,
  pre: preBlock,
  hr: () => undefined,
};

function visitNode(node: Node, deck: DeckSlides, documentTitle: string) {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = plainText(node);
    if (text) deck.addBullet({ runs: [{ text }], level: 0 });
    return;
  }
  if (!(node instanceof Element)) return;
  const tag = node.tagName.toLowerCase();
  const handler = Object.hasOwn(BLOCK_HANDLERS, tag) ? BLOCK_HANDLERS[tag] : undefined;
  if (handler) handler(node, deck, documentTitle);
  else node.childNodes.forEach((child) => visitNode(child, deck, documentTitle));
}

/** Converts a page whose diagrams are drawn (see deckFromDocumentWithDiagrams):
 * a diagram still undrawn here could not be drawn, and the warnings say so. */
export function deckFromDocumentHtml(documentTitle: string, contentHtml: string): DeckFromDocumentResult {
  if (typeof document === "undefined") {
    return { deck: blankSlideDeck(documentTitle), warnings: ["No DOM available; created a blank deck."] };
  }
  return deckFromPage(documentTitle, pageContent(contentHtml), new Map());
}

/** The page's content without its page labels. */
function pageContent(contentHtml: string): DocumentFragment {
  const template = document.createElement("template");
  template.innerHTML = contentHtml;
  template.content.querySelectorAll(".document-page-label").forEach((node) => node.remove());
  return template.content;
}

function deckFromPage(documentTitle: string, page: DocumentFragment, charts: ChartPictures): DeckFromDocumentResult {
  const deck = new DeckSlides(charts);
  page.childNodes.forEach((node) => visitNode(node, deck, documentTitle));
  deck.flush();
  return finishedDeck(documentTitle, deck);
}

function finishedDeck(documentTitle: string, deck: DeckSlides): DeckFromDocumentResult {
  const slides = deck.slides;
  const warnings = deck.warnings();
  const sawBodyContent = slides.length > 0 || deck.titleSlideDone;
  if (!deck.titleSlideDone && documentTitle.trim()) {
    slides.unshift({ id: conversionSlideId(), notes: "", layout: "title", title: deckRichText(documentTitle), subtitle: [] });
  }
  if (!sawBodyContent) warnings.unshift("The document had no convertible text; created a blank title slide.");
  if (slides.length > MAX_DECK_SLIDES) {
    warnings.push(`Deck truncated to ${MAX_DECK_SLIDES} slides.`);
    slides.length = MAX_DECK_SLIDES;
  }
  if (!slides.length) {
    return {
      deck: blankSlideDeck(documentTitle),
      warnings: [...warnings, "The document had no convertible text; created a blank title slide."],
    };
  }
  return { deck: { schema: DECK_SCHEMA_VERSION, title: documentTitle, theme: defaultDeckTheme(), slides }, warnings };
}

/** Document → deck as the person sees the page, without holding the page
 * still: a diagram the page has not drawn yet (a chat reply's, or one still
 * drawing) is drawn first, so it reaches its slide instead of being left
 * out, and the charts are drawn one at a time with a pause between them. */
export async function deckFromDocumentWithDiagrams(
  documentTitle: string,
  contentHtml: string,
  pause: () => Promise<void> = nextTask,
): Promise<DeckFromDocumentResult> {
  const { html } = await drawDiagramsForFile(contentHtml);
  if (typeof document === "undefined") return deckFromDocumentHtml(documentTitle, html);
  const page = pageContent(html);
  return deckFromPage(documentTitle, page, await drawSlideCharts(page, pause));
}

/** True when the page has pictures still to draw before it can be slides. */
function needsDrawing(contentHtml: string): boolean {
  return hasUnrenderedDocumentDiagram(contentHtml) || contentHtml.includes("document-chart-block");
}

/** A slide picture past the account's limit for one picture. */
function isOversizePicture(src: string): boolean {
  return /^data:/i.test(src) && src.length > MAX_SLIDE_BACKGROUND_CHARS;
}

function slidesWithPictures(deck: SlideDeck) {
  return deck.slides.filter(
    (slide): slide is Extract<DeckSlide, { image: { src: string; alt: string } }> => "image" in slide && Boolean(slide.image),
  );
}

function hasOversizePicture(deck: SlideDeck): boolean {
  return slidesWithPictures(deck).some((slide) => isOversizePicture(slide.image.src));
}

type PictureShrinkers = { encode: PictureEncoder; redraw?: PictureRedraw };

/** Long sides tried, largest first, to keep a lossless picture a PNG. */
const LOSSLESS_SLIDE_EDGES = [1600, 1280, 1024, 800, 640];

/** A slide picture made small enough for the account, or null when it
 * cannot be. A chart, diagram, or screenshot stays a PNG where one fits (a
 * slide shows a PNG whole and crops a JPEG to fill its box); anything else
 * follows the rules a document's pictures follow (keepPicture). */
async function smallerSlidePicture(src: string, { encode, redraw }: PictureShrinkers): Promise<string | null> {
  const lossless = redraw
    ? await losslessPictureWithin(src, LOSSLESS_SLIDE_EDGES, redraw, MAX_SLIDE_BACKGROUND_CHARS)
    : null;
  if (lossless) return lossless;
  const kept = await keepPicture(src, MAX_SLIDE_BACKGROUND_CHARS, { read: async (address) => address, encode });
  return kept.kind === "kept" ? kept.dataUrl : null;
}

/** Every slide picture within the account's limit: a larger one is made
 * smaller by the rules a document's pictures follow (keepPicture), or left
 * out and named in the warnings. */
async function withinPictureLimit(
  { deck, warnings }: DeckFromDocumentResult,
  { encode, redraw }: PictureShrinkers,
): Promise<DeckFromDocumentResult> {
  let leftOut = 0;
  for (const slide of slidesWithPictures(deck)) {
    if (!isOversizePicture(slide.image.src)) continue;
    const smaller = await smallerSlidePicture(slide.image.src, { encode, redraw });
    slide.image = { ...slide.image, src: smaller ?? "" };
    if (smaller === null) leftOut += 1;
  }
  if (!leftOut) return { deck, warnings };
  const told =
    leftOut === 1
      ? "1 picture was too large for a slide, so it was left out."
      : `${leftOut} pictures were too large for a slide, so they were left out.`;
  return { deck, warnings: [...warnings, told] };
}

const NO_ENCODER: PictureEncoder = async () => null;

/** Opens the deck made from a page: at once when there is nothing to draw
 * or make smaller, otherwise once its diagrams and charts are drawn and its
 * pictures fit, and then only if `stillWanted()` (the person may have moved
 * on). A failure is reported through `failed` while still wanted, never
 * swallowed. True when it opened at once, false while it is working. */
export function openDeckFromDocument(
  documentTitle: string,
  contentHtml: string,
  open: (result: DeckFromDocumentResult) => void,
  stillWanted: () => boolean,
  { encode = NO_ENCODER, redraw, failed }: OpenDeckOptions = {},
): boolean {
  let pending: Promise<DeckFromDocumentResult>;
  if (needsDrawing(contentHtml)) {
    pending = deckFromDocumentWithDiagrams(documentTitle, contentHtml);
  } else {
    const result = deckFromDocumentHtml(documentTitle, contentHtml);
    if (!hasOversizePicture(result.deck)) {
      open(result);
      return true;
    }
    pending = Promise.resolve(result);
  }
  void pending
    .then((result) => (stillWanted() ? withinPictureLimit(result, { encode, redraw }) : null))
    .then((result) => {
      if (result && stillWanted()) open(result);
    })
    .catch((error: unknown) => {
      if (stillWanted()) failed?.(error);
    });
  return false;
}
