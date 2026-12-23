/** Real .docx (OOXML) export for document drafts.
 *
 * The previous Word export was HTML/MHTML behind a .doc extension; Word for
 * Windows tolerates that, but Word for macOS opens MHTML as an empty
 * document. This module writes a genuine OOXML package — ZIP + document.xml +
 * embedded media — so the file opens natively in Word (Mac and Windows),
 * Pages, and Google Docs.
 *
 * Geometry mirrors the draft preview exactly: the 728px preview content
 * column maps onto a 6.86in printed column (US Letter, 0.75in/0.82in
 * margins), and images preserve the preview's uncropped aspect ratios.
 */

import { buildZip, type ZipEntry } from "./ooxmlZip";
import { withChartPictures } from "./documentChart";
import { mediaAlign, mediaSizeRatio, type MediaAlign } from "./documentMedia";
import { isListElement, numberedItems, tidyLists } from "./documentLists";
import { DOCX_LIST_STYLE, docxNumbering, listLevel, listMarker, listTextIndentTwips, type DocxList } from "./docxNumbering";
import { pictureDimensions, pictureFormat } from "./pictureBytes";
import { tableGrid } from "./tableGrid";

/** Preview canvas geometry the exports mirror (styles.css .document-canvas):
 * 860px page, ~66px side padding, so 728px of content. Media-block images
 * fit inside the full content width and 420px height; .document-image-figure
 * images fit inside 82% width and 360px height. Both preserve aspect ratio. */
export const PREVIEW_CONTENT_WIDTH_PX = 728;
const PREVIEW_MEDIA_IMAGE_MAX_HEIGHT_PX = 420;
const PREVIEW_IMAGE_FIGURE_WIDTH_RATIO = 0.82;
const PREVIEW_FIGURE_IMAGE_MAX_HEIGHT_PX = 360;
const PREVIEW_DIAGRAM_IMAGE_MAX_HEIGHT_PX = 600;
/** Mirrors documentDiagrams' raster scale (kept local: docxExport stays free
 * of the diagram rendering chunk). */
const DIAGRAM_RASTER_SCALE = 2;
const EXPORT_IMAGE_LOAD_TIMEOUT_MS = 6000;
/** Longest edge a picture is redrawn at. Browsers refuse a canvas past
 * their size limit (Chromium answers `data:,`), so both edges are capped. */
const EXPORT_IMAGE_RASTER_MAX_EDGE_PX = 1400;

/** Word page metrics: 8.5in wide with 0.82in side margins leaves 6.86in
 * (493.9pt) of printed content, mirroring the 728px preview column. */
const WORD_CONTENT_WIDTH_PT = 493.9;
const WORD_PT_PER_PREVIEW_PX = WORD_CONTENT_WIDTH_PT / PREVIEW_CONTENT_WIDTH_PX;
const CONTENT_WIDTH_TWIPS = 9878; // 6.86in * 1440
/** Text height of the tighter page this export writes (MLA: 11in less two
 * 1in margins); a picture never stands taller than this. */
const WORD_CONTENT_HEIGHT_PT = 648;
const EMU_PER_PT = 12700;

/** Resolves a remote image to a canvas-safe data URL (the API image proxy). */
export type ExportImageProxy = (src: string) => Promise<string | null>;

export function isAutomatedTestMode() {
  const maybeProcess = (
    globalThis as typeof globalThis & {
      process?: { env?: { NODE_ENV?: string; VITEST?: string } };
    }
  ).process;
  return (
    import.meta.env.MODE === "test" ||
    import.meta.env.VITEST === "true" ||
    maybeProcess?.env?.NODE_ENV === "test" ||
    maybeProcess?.env?.VITEST === "true"
  );
}

type ExportImageLayout = "media" | "figure" | "inline" | "diagram";

export type LoadedExportImage = {
  element: HTMLImageElement;
  width: number;
  height: number;
  canvasSafe: boolean;
};

function exportImageLayout(image: HTMLElement): ExportImageLayout {
  const figure = image.closest("figure");
  if (!figure) return "inline";
  if (figure.classList.contains("document-diagram-figure")) return "diagram";
  return figure.classList.contains("document-image-figure") ? "figure" : "media";
}

/** Display geometry in preview pixels, matching the editor CSS: media and
 * figure images contain-fit inside their width and height limits without
 * cropping; inline images render at natural size up to the content width. */
function exportImageDisplaySize(
  layout: ExportImageLayout,
  width: number,
  height: number,
  sizeRatio: number | null = null,
  fitRatio = 1,
) {
  const naturalWidth = width || PREVIEW_CONTENT_WIDTH_PX;
  const naturalHeight = height || Math.round(PREVIEW_CONTENT_WIDTH_PX * 0.6);
  if (sizeRatio && layout !== "diagram") {
    // A picture the writer sized (Small / Half / Large) spans that share of
    // the text column at its own aspect ratio, exactly as on screen.
    const sized = Math.max(1, Math.round(PREVIEW_CONTENT_WIDTH_PX * sizeRatio));
    return {
      width: sized,
      height: Math.max(1, Math.round((sized * naturalHeight) / naturalWidth)),
      crop: null,
    };
  }
  if (layout === "diagram") {
    // Diagram rasters are drawn at 2× for print sharpness; their design size
    // is half the pixel size, which is also how the editor shows them. They
    // scale down to fit (preview object-fit: contain) — never cover-cropped.
    const designWidth = naturalWidth / DIAGRAM_RASTER_SCALE;
    const designHeight = naturalHeight / DIAGRAM_RASTER_SCALE;
    const fitScale = Math.min(
      1,
      PREVIEW_CONTENT_WIDTH_PX / designWidth,
      PREVIEW_DIAGRAM_IMAGE_MAX_HEIGHT_PX / designHeight,
    );
    return {
      width: Math.max(1, Math.round(designWidth * fitScale)),
      height: Math.max(1, Math.round(designHeight * fitScale)),
      crop: null,
    };
  }
  if (layout === "media" || layout === "figure") {
    const maxWidth = Math.round(
      layout === "figure"
        ? PREVIEW_CONTENT_WIDTH_PX * PREVIEW_IMAGE_FIGURE_WIDTH_RATIO
        : PREVIEW_CONTENT_WIDTH_PX,
    );
    const maxHeight =
      layout === "figure" ? PREVIEW_FIGURE_IMAGE_MAX_HEIGHT_PX : PREVIEW_MEDIA_IMAGE_MAX_HEIGHT_PX;
    const fitScale = Math.min(1, maxWidth / naturalWidth, maxHeight / naturalHeight);
    return {
      width: Math.max(1, Math.round(naturalWidth * fitScale)),
      height: Math.max(1, Math.round(naturalHeight * fitScale)),
      crop: null,
    };
  }
  const fitScale = Math.min(1, (PREVIEW_CONTENT_WIDTH_PX * fitRatio) / naturalWidth);
  return {
    width: Math.max(1, Math.round(naturalWidth * fitScale)),
    height: Math.max(1, Math.round(naturalHeight * fitScale)),
    crop: null,
  };
}

function loadImageElement(src: string, useCors: boolean): Promise<LoadedExportImage | null> {
  return new Promise<LoadedExportImage | null>((resolve) => {
    const element = new Image();
    const timer = window.setTimeout(() => resolve(null), EXPORT_IMAGE_LOAD_TIMEOUT_MS);
    element.onload = () => {
      window.clearTimeout(timer);
      // A picture of no size has nothing to draw: unreadable, not a blank box.
      const { naturalWidth: width, naturalHeight: height } = element;
      resolve(width > 0 && height > 0 ? { element, width, height, canvasSafe: useCors || src.startsWith("data:") } : null);
    };
    element.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    if (useCors && !src.startsWith("data:")) element.crossOrigin = "anonymous";
    element.src = src;
  });
}

/** A picture loaded for drawing (PowerPoint redraws every picture as JPEG).
 * A picture held as data loads as it is; any other is read through
 * `readPicture`, which decides where a picture may be read from, and a
 * refusal there is final. Only with no reader does the browser load the
 * address itself, where the site allows it. */
export async function loadExportImage(
  src: string,
  readPicture?: ExportImageProxy,
): Promise<LoadedExportImage | null> {
  if (typeof Image === "undefined" || isAutomatedTestMode()) return null;
  if (isDataPicture(src)) return loadImageElement(src, true);
  if (!readPicture) return loadImageElement(src, true);
  const read = await readPicture(src).catch(() => null);
  return read ? loadImageElement(read, true) : null;
}

export function rasterizeExportImage(
  loaded: LoadedExportImage,
  crop: { sx: number; sy: number; sw: number; sh: number } | null = null,
): Uint8Array | null {
  const canvas = drawExportImage(loaded, crop, true);
  if (!canvas) return null;
  try {
    const dataUrl = canvas.toDataURL("image/jpeg", 0.88);
    if (!dataUrl.startsWith("data:image/jpeg")) return null;
    return base64Bytes(dataUrl.slice(dataUrl.indexOf(",") + 1));
  } catch {
    // Tainted canvas or an unsupported source; the caller reports it.
    return null;
  }
}

/** Draws the picture no larger than the raster limit on either edge. A JPEG
 * has no transparency, so it gets a white page under it; a PNG keeps its
 * transparent parts. */
function drawExportImage(
  loaded: LoadedExportImage,
  crop: { sx: number; sy: number; sw: number; sh: number } | null,
  whiteBackground: boolean,
): HTMLCanvasElement | null {
  if (!loaded.canvasSafe) return null;
  try {
    const sourceWidth = crop ? crop.sw : loaded.width;
    const sourceHeight = crop ? crop.sh : loaded.height;
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, EXPORT_IMAGE_RASTER_MAX_EDGE_PX / sourceWidth, EXPORT_IMAGE_RASTER_MAX_EDGE_PX / sourceHeight);
    canvas.width = Math.max(1, Math.round(sourceWidth * scale));
    canvas.height = Math.max(1, Math.round(sourceHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) return null;
    if (whiteBackground) {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    if (crop) {
      context.drawImage(
        loaded.element,
        crop.sx,
        crop.sy,
        crop.sw,
        crop.sh,
        0,
        0,
        canvas.width,
        canvas.height,
      );
    } else {
      context.drawImage(loaded.element, 0, 0, canvas.width, canvas.height);
    }
    return canvas;
  } catch {
    return null;
  }
}

function base64Bytes(base64: string): Uint8Array | null {
  try {
    const binary = atob(base64.replace(/\s+/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

/** A picture's bytes in a format both Word and PDF hold, with its pixel size. */
export type PortablePicture = { bytes: Uint8Array; extension: "jpeg" | "png"; width: number; height: number };

const PORTABLE_DATA_IMAGE = /^data:image\/(png|jpe?g);base64,([a-z0-9+/=\s]+)$/i;

/** True for a picture held in the draft as data (any letter case). */
function isDataPicture(src: string) {
  return /^data:image\//i.test(src);
}

/** Decodes PNG or JPEG data, judged by its bytes (a real PNG header with a
 * size, or a JPEG start marker), not by its label; null for anything else,
 * including text or markup labelled as a picture. Word and PDF both use it. */
export function portablePictureFromDataUrl(src: string): PortablePicture | null {
  const match = PORTABLE_DATA_IMAGE.exec(src);
  const bytes = match ? base64Bytes(match[2]) : null;
  const format = bytes ? pictureFormat(bytes) : null;
  if (!bytes || (format !== "png" && format !== "jpeg")) return null;
  return { bytes, extension: format, ...pictureSize(bytes, format) };
}

/** Pixel size from the picture's header, or the preview's default box. */
function pictureSize(bytes: Uint8Array, extension: PortablePicture["extension"]) {
  const size = pictureDimensions(bytes, extension);
  return size ?? { width: PREVIEW_CONTENT_WIDTH_PX, height: Math.round(PREVIEW_CONTENT_WIDTH_PX * 0.6) };
}

/** Redraws a picture the browser can show (webp, gif, svg, avif, or data
 * whose label is wrong) as PNG; null when it cannot be drawn or the canvas
 * cannot be read back. */
async function redrawAsPng(dataUrl: string): Promise<string | null> {
  if (typeof Image === "undefined" || isAutomatedTestMode()) return null;
  const loaded = await loadImageElement(dataUrl, true);
  const canvas = loaded ? drawExportImage(loaded, null, false) : null;
  try {
    const png = canvas?.toDataURL("image/png") ?? null;
    return png && portablePictureFromDataUrl(png) ? png : null;
  } catch {
    return null;
  }
}

/** A picture as a PNG or JPEG data URL labelled with what its bytes are.
 * Formats Word cannot show are redrawn as PNG; null when it cannot be. */
export async function portablePictureDataUrl(dataUrl: string): Promise<string | null> {
  const portable = portablePictureFromDataUrl(dataUrl);
  if (portable) return dataUrl.replace(/^data:image\/[^;,]+/i, `data:image/${portable.extension}`);
  return isDataPicture(dataUrl) ? redrawAsPng(dataUrl) : null;
}

/** One picture as a PNG or JPEG data URL for Word or PDF. A picture held in
 * the draft is used as it is; any other is read through `readPicture`, which
 * alone decides where a picture may be read from (this site directly with
 * the person's session, other sites through the image proxy): a refusal
 * there is final. Null when it cannot be read or drawn. */
export async function exportPictureDataUrl(src: string, readPicture?: ExportImageProxy): Promise<string | null> {
  const held = isDataPicture(src) ? src : ((src && (await readPicture?.(src).catch(() => null))) || null);
  return held ? portablePictureDataUrl(held) : null;
}

/** One picture's bytes for a Word file, or null when it cannot be read. */
export async function readExportPicture(
  src: string,
  readPicture?: ExportImageProxy,
): Promise<PortablePicture | null> {
  const portable = await exportPictureDataUrl(src, readPicture);
  return portable ? portablePictureFromDataUrl(portable) : null;
}

/** "1 picture could not be read, so it was left out of the Word file." */
function leftOutWarning(count: number, file: string, thing: string, why: string): string[] {
  if (count <= 0) return [];
  return [
    count === 1
      ? `1 ${thing} ${why}, so it was left out of the ${file}.`
      : `${count} ${thing}s ${why}, so they were left out of the ${file}.`,
  ];
}

/** What the person is told when pictures could not be put in a file. */
export function picturesLeftOutWarning(count: number, file: string): string[] {
  return leftOutWarning(count, file, "picture", "could not be read");
}

/** What the person is told when charts could not be drawn for a file. */
export function chartsLeftOutWarning(count: number, file: string): string[] {
  return leftOutWarning(count, file, "chart", "could not be drawn");
}

/* ------------------------------ block model ------------------------------ */

/** A fill-in rule exported as an underlined run of non-breaking spaces, the
 * way Word itself draws a signature line. `rule` keeps it from being dropped
 * as whitespace by the empty-paragraph check. */
export const DOCX_SIGNATURE_LINE_CLASS = "document-signature-line";
const DOCX_SIGNATURE_LINE_FILL = "\u00a0".repeat(24);

export type DocRun = {
  text: string;
  rule?: boolean;
  bold: boolean;
  italic: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  font?: string;
  shadingFill?: string;
  sizeHalfPt?: number;
  superscript?: boolean;
  subscript?: boolean;
  href?: string;
  anchor?: string;
  /** A picture drawn in the line of text (inside a paragraph, list item,
   * heading, quote, or table cell). */
  picture?: DocPicture;
};
/** One picture in the draft. `index` numbers pictures in document order. */
export type DocPicture = {
  index: number;
  src: string;
  alt: string;
  layout: ExportImageLayout;
  /** Share of the text column the writer sized the picture to. */
  sizeRatio?: number | null;
  /** Share of the text column the picture may fill at most (a table cell). */
  fitRatio?: number;
};
type DocBlockAlignment = "center" | "right" | "justify";
type DocHeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;
/** One cell of a table row, as wide and as deep as the page shows it. */
export type DocCell = {
  runs: DocRun[];
  header: boolean;
  align?: DocBlockAlignment;
  colSpan: number;
  /** Merged down: where the merge starts, or carries on from the row above. */
  merge?: "restart" | "continue";
};
export type DocBlock =
  | { kind: "heading"; level: DocHeadingLevel; runs: DocRun[]; align?: DocBlockAlignment }
  | { kind: "paragraph"; runs: DocRun[]; align?: DocBlockAlignment; mla?: "heading" | "body" | "reference" }
  /** `list` is null for a further paragraph of an item: indented, no marker. */
  | { kind: "list-item"; list: DocxList | null; level: number; runs: DocRun[]; align?: DocBlockAlignment }
  | { kind: "quote"; runs: DocRun[]; align?: DocBlockAlignment }
  | { kind: "code"; text: string; language?: string }
  | { kind: "caption"; runs: DocRun[] }
  | ({ kind: "image"; caption: string; align?: MediaAlign } & DocPicture)
  | { kind: "table"; columns: number; rows: DocCell[][] }
  | { kind: "divider" }
  /** `authored` marks a break the writer put in, not the edge of a sheet. */
  | { kind: "page-break"; authored?: boolean };

const BLOCK_CONTAINER_SELECTOR = "p,h1,h2,h3,h4,h5,h6,ul,ol,table,figure,blockquote,pre,div,section,hr,img";

/** Re-joins text blocks the preview paginator split across sheet boundaries
 * (marked data-split-continuation) so exports and model snapshots carry the
 * original flowing paragraph instead of a paragraph break mid-sentence. Word
 * then paginates the joined paragraph naturally at its own page edge. */
/** Inline wrappers a range split leaves behind with nothing in them (an
 * empty <span style>, <strong>, <a>…). Left alone they pile up each time a
 * paragraph is split across sheets and re-joined, so the page layout never
 * settles. Tab spacers, fields, and line breaks always have content. */
export function removeEmptyInlineWrappers(root: ParentNode) {
  const wrappers = Array.from(
    root.querySelectorAll<HTMLElement>("span, strong, em, b, i, u, s, strike, sup, sub, a, mark, small, code"),
  );
  for (let index = wrappers.length - 1; index >= 0; index -= 1) {
    const element = wrappers[index];
    if (element.textContent === "" && !element.querySelector("img, br, svg, figure, table")) element.remove();
  }
}

export function mergeSplitContinuationBlocks(root: ParentNode) {
  root.querySelectorAll<HTMLElement>("[data-split-continuation]").forEach((element) => {
    element.removeAttribute("data-split-continuation");
    let previous: Element | null = element.previousElementSibling;
    while (previous && previous.classList.contains("document-page-label")) {
      previous = previous.previousElementSibling;
    }
    if (!previous && element.parentElement?.matches("section.document-page")) {
      let previousSheet = element.parentElement.previousElementSibling;
      while (previousSheet && !previous) {
        if (previousSheet.matches("section.document-page")) {
          const children = Array.from(previousSheet.children).filter(
            (child) => !child.classList.contains("document-page-label"),
          );
          previous = children[children.length - 1] ?? null;
        }
        previousSheet = previousSheet.previousElementSibling;
      }
    }
    if (!(previous instanceof HTMLElement) || previous.tagName !== element.tagName) return;
    previous.append(...Array.from(element.childNodes));
    element.remove();
    removeEmptyInlineWrappers(previous);
  });
}

/** The document as the blocks a file is written from (Word, Markdown). */
export function parseDocBlocks(contentHtml: string, documentTitle: string): DocBlock[] {
  const template = document.createElement("template");
  template.innerHTML = contentHtml;
  template.content.querySelectorAll(".document-page-label").forEach((node) => node.remove());
  mergeSplitContinuationBlocks(template.content);
  tidyLists(template.content);
  const blocks: DocBlock[] = [];
  const hasPages = Boolean(template.content.querySelector("section.document-page"));
  if (hasPages) {
    // Walk top level in document order: sheet boundaries become page breaks,
    // and stray nodes between sheets (loose manual edits) are kept, not
    // silently dropped.
    let pageIndex = 0;
    template.content.childNodes.forEach((node) => {
      if (node instanceof HTMLElement && node.matches("section.document-page")) {
        if (pageIndex > 0) blocks.push({ kind: "page-break" });
        pageIndex += 1;
        node.childNodes.forEach((child) => collectDocBlocks(child, blocks));
        return;
      }
      collectDocBlocks(node, blocks);
    });
  } else {
    template.content.childNodes.forEach((node) => collectDocBlocks(node, blocks));
  }
  // A boundary can be marked twice in legacy drafts (section edge plus an
  // explicit break marker); duplicate breaks would render as blank pages.
  const collapsed: DocBlock[] = [];
  blocks.forEach((block) => {
    const last = collapsed.at(-1);
    if (block.kind === "page-break" && (!last || last.kind === "page-break")) {
      if (last && block.authored) last.authored = true;
      return;
    }
    collapsed.push(block);
  });
  while (collapsed.length && collapsed[collapsed.length - 1].kind === "page-break") collapsed.pop();
  if (!template.content.querySelector(".document-mla-text") && !collapsed.some((block) => block.kind === "heading" && block.level === 1) && documentTitle) {
    collapsed.unshift({
      kind: "heading",
      level: 1,
      runs: [{ text: documentTitle, bold: false, italic: false }],
    });
  }
  docPictures(collapsed).forEach((picture, position) => {
    picture.index = position + 1;
  });
  return collapsed;
}

function collectDocBlocks(node: Node, blocks: DocBlock[]) {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text) blocks.push({ kind: "paragraph", runs: [{ text, bold: false, italic: false }] });
    return;
  }
  if (!(node instanceof HTMLElement)) return;
  if (node.matches(".document-page-label")) return;
  const tag = node.tagName.toLowerCase();

  if (tag === "hr") {
    // A marker named document-page-break is an authored hard break even when
    // it reaches the exporter outside a paginated section. Treating it as a
    // decorative rule made the preview and Word disagree for manual breaks.
    blocks.push(node.classList.contains("document-page-break") ? { kind: "page-break", authored: true } : { kind: "divider" });
    return;
  }
  if (node.classList.contains("document-mla-text") && /^(p|h[1-3]|li|blockquote)$/.test(tag)) {
    blocks.push({ kind: "paragraph", runs: collectDocRuns(node), align: blockAlignment(node),
      mla: node.classList.contains("document-mla-reference") ? "reference" : node.classList.contains("document-mla-body") ? "body" : "heading" });
    return;
  }
  if (/^h[1-6]$/.test(tag)) {
    const runs = collectDocRuns(node);
    if (docRunsHaveText(runs)) {
      blocks.push({
        kind: "heading",
        level: Number(tag[1]) as DocHeadingLevel,
        runs,
        align: blockAlignment(node),
      });
    }
    return;
  }
  if (tag === "img") {
    blocks.push({ kind: "image", ...docPicture(node, "inline"), caption: "" });
    return;
  }
  if (tag === "figure") {
    const images = Array.from(node.querySelectorAll("img"));
    const caption = figureCaption(node);
    images.forEach((image, position) => {
      blocks.push({
        kind: "image",
        ...docPicture(image, exportImageLayout(image)),
        // One caption, under the figure's last picture.
        caption: position === images.length - 1 ? caption : "",
        sizeRatio: mediaSizeRatio(node),
        align: mediaAlign(node),
      });
    });
    if (!images.length && caption) {
      blocks.push({ kind: "caption", runs: [{ text: caption, bold: false, italic: false }] });
    }
    return;
  }
  if (isListElement(node)) {
    collectListBlocks(node, blocks, 0, 0);
    return;
  }
  if (tag === "blockquote") {
    const runs = collectDocRuns(node);
    if (docRunsHaveText(runs)) blocks.push({ kind: "quote", runs, align: blockAlignment(node) });
    return;
  }
  if (tag === "pre") {
    const text = (node.textContent ?? "").replace(/\s+$/, "");
    if (text.trim()) blocks.push({ kind: "code", text, language: node.dataset.language });
    return;
  }
  if (tag === "table") {
    const block = tableBlock(node as HTMLTableElement);
    if (block.rows.length) blocks.push(block);
    return;
  }
  if (tag === "p" || !node.querySelector(BLOCK_CONTAINER_SELECTOR)) {
    const runs = collectDocRuns(node);
    if (docRunsHaveText(runs)) {
      blocks.push({ kind: "paragraph", runs, align: blockAlignment(node) });
    }
    return;
  }
  node.childNodes.forEach((child) => collectDocBlocks(child, blocks));
}

type DocRunFormat = Omit<DocRun, "text">;
const PLAIN_FORMAT: DocRunFormat = { bold: false, italic: false };

/** A list as Word list paragraphs. `level` is how deep the list sits, and
 * `numbered` how many numbered lists it sits inside. */
function collectListBlocks(list: HTMLElement, blocks: DocBlock[], level: number, numbered: number) {
  const marker = listMarker(list, numbered);
  const inner = numbered + (list.tagName === "OL" ? 1 : 0);
  let counting: DocxList | null = null;
  numberedItems(list).forEach(({ item, number, renumbered }) => {
    // A number set by hand starts a count of its own, as on the page.
    if (!counting || (renumbered && marker !== "bullet")) counting = { marker, start: number };
    collectItemBlocks(item, blocks, { list: counting, level, numbered: inner });
  });
}

type ListPosition = { list: DocxList; level: number; numbered: number };

/** One item: its first line carries the marker (even an empty one, so the
 * items below keep their numbers); its other paragraphs sit under it. */
function collectItemBlocks(item: HTMLElement, blocks: DocBlock[], { list, level, numbered }: ListPosition) {
  let marked = false;
  const add = (nodes: Node[], format = runFormatForElement(item, PLAIN_FORMAT), align = blockAlignment(item)) => {
    const runs = collectNodeRuns(nodes, format, []);
    if (marked && !docRunsHaveText(runs)) return;
    blocks.push({ kind: "list-item", list: marked ? null : list, level: listLevel(level), runs, align });
    marked = true;
  };
  itemParts(item).forEach((part) => {
    if (part.kind === "inline") {
      add(part.nodes);
    } else if (part.kind === "paragraph") {
      const inherited = runFormatForElement(item, PLAIN_FORMAT);
      add(Array.from(part.element.childNodes), runFormatForElement(part.element, inherited), blockAlignment(part.element) ?? blockAlignment(item));
    } else {
      if (!marked) add([]);
      collectListBlocks(part.element, blocks, level + 1, numbered);
    }
  });
  if (!marked) add([]);
}

type ItemPart =
  | { kind: "inline"; nodes: Node[] }
  | { kind: "paragraph"; element: HTMLElement }
  | { kind: "list"; element: HTMLElement };

/** What a block inside an item adds of its own; null for part of a line. */
function blockParts(node: Node): ItemPart[] | null {
  if (isListElement(node)) return [{ kind: "list", element: node }];
  if (!(node instanceof HTMLElement)) return null;
  if (node.tagName === "DIV" && node.querySelector("ul, ol")) return itemParts(node);
  return /^(P|DIV|H[1-6])$/.test(node.tagName) ? [{ kind: "paragraph", element: node }] : null;
}

/** An item's content in reading order: lines of text, whole paragraphs, and
 * the lists inside it. */
function itemParts(item: HTMLElement): ItemPart[] {
  const parts: ItemPart[] = [];
  item.childNodes.forEach((node) => {
    const own = blockParts(node);
    const last = parts.at(-1);
    if (own) parts.push(...own);
    else if (last?.kind === "inline") last.nodes.push(node);
    else if (node.nodeType !== Node.TEXT_NODE || node.textContent?.trim()) parts.push({ kind: "inline", nodes: [node] });
  });
  return parts;
}

/** This table's own rows and cells only: a table inside a cell belongs to
 * that cell (see nestedTableRuns), never to this table a second time. */
function tableBlock(table: HTMLTableElement): Extract<DocBlock, { kind: "table" }> {
  const { columns, rows } = tableGrid(table);
  return {
    kind: "table",
    columns,
    rows: rows.map((row) =>
      row.map(({ cell, colSpan, rowSpan, continued }) => ({
        runs: cell && !continued ? fitPictures(collectDocRuns(cell), colSpan / columns) : [],
        header: Boolean(cell && (cell.tagName === "TH" || cell.closest("thead"))),
        // Numeric columns carry their alignment from the markdown separator
        // row through to Word, where a right-aligned total still reads as one.
        align: cell ? blockAlignment(cell) : undefined,
        colSpan,
        merge: continued ? "continue" : rowSpan > 1 ? "restart" : undefined,
      })),
    ),
  };
}

const LINE_BLOCK_TAGS = /^(P|DIV|UL|OL|LI|H[1-6]|BLOCKQUOTE|PRE|SECTION|ARTICLE|FIGURE|TABLE)$/;

function collectDocRuns(
  root: Node,
  inherited: DocRunFormat = PLAIN_FORMAT,
  runs: DocRun[] = [],
): DocRun[] {
  const format = root instanceof HTMLElement ? runFormatForElement(root, inherited) : inherited;
  return collectNodeRuns(Array.from(root.childNodes), format, runs);
}

/** A text node's words as the page draws them; null for anything else. Space
 * between blocks, or before a line's first word, is not drawn. */
function drawnText(node: Node, startsLine: boolean): string | null {
  if (node.nodeType !== Node.TEXT_NODE) return null;
  const text = (node.textContent ?? "").replace(/\s+/g, " ");
  return startsLine ? text.trimStart() : text;
}

function collectElementRuns(child: Node, format: DocRunFormat, runs: DocRun[]) {
  if (!(child instanceof HTMLElement) || child.matches(".document-page-label")) return;
  if (!collectSpecialRuns(child, format, runs)) collectDocRuns(child, format, runs);
}

/** The runs of a line of text. A block among them (a paragraph in a table
 * cell, say) starts a new line, and so do the words after it. */
function collectNodeRuns(nodes: Node[], format: DocRunFormat, runs: DocRun[]): DocRun[] {
  let afterBlock = false;
  nodes.forEach((child) => {
    const block = child instanceof HTMLElement && LINE_BLOCK_TAGS.test(child.tagName);
    const text = drawnText(child, afterBlock || !lineHasContent(runs));
    if (text === "") return;
    if ((block || afterBlock) && lineHasContent(runs)) runs.push({ text: "\n", ...format });
    afterBlock = block;
    if (text === null) collectElementRuns(child, format, runs);
    else runs.push({ text, ...format });
  });
  return runs;
}

/** Runs for an element that is not plain formatted text (a signature line,
 * a line break, a table, a picture); false for any other element. */
function collectSpecialRuns(child: HTMLElement, format: DocRunFormat, runs: DocRun[]): boolean {
  const tag = child.tagName;
  if (child.classList.contains(DOCX_SIGNATURE_LINE_CLASS)) {
    // Emitted whole so the rule keeps its length: the text-node path
    // collapses runs of whitespace, and non-breaking spaces are whitespace.
    runs.push({ text: DOCX_SIGNATURE_LINE_FILL, rule: true, ...runFormatForElement(child, format) });
  } else if (tag === "BR") {
    runs.push({ text: "\n", ...format });
  } else if (tag === "TABLE") {
    nestedTableRuns(child as HTMLTableElement, format, runs);
  } else if (tag === "IMG" || tag === "FIGURE") {
    runs.push(...pictureRuns(child, format));
  } else if (isListElement(child)) {
    listLineRuns(child, format, runs, 0);
  } else if (tag === "PRE") {
    runs.push({ text: (child.textContent ?? "").replace(/\s+$/, ""), ...format, font: "Consolas" });
  } else {
    return false;
  }
  return true;
}

function runFormatForElement(element: HTMLElement, inherited: DocRunFormat): DocRunFormat {
  const tag = element.tagName;
  const style = element.getAttribute("style") ?? "";
  const inlineColor = element.getAttribute("color") ?? cssDeclaration(style, "color");
  const rawHref = tag === "A" ? element.getAttribute("href") : null;
  const href =
    tag === "A"
      ? safeExternalRelationshipTarget(rawHref, true)
      : inherited.href;
  const anchor = tag === "A" ? safeDocumentAnchor(rawHref) : inherited.anchor;
  const inlineCode = tag === "CODE";
  // Toolbar highlights arrive as background-color spans (and pasted
  // content may use <mark>); both become run shading like Word's highlighter.
  const highlightFill =
    normalizeWordColor(cssDeclaration(style, "background-color")) ??
    (tag === "MARK" ? "FDE68A" : undefined);
  return {
    bold:
      inherited.bold ||
      tag === "B" ||
      tag === "STRONG" ||
      /(^|;)\s*font-weight\s*:\s*(bold|[6-9]00)\b/i.test(style),
    italic:
      inherited.italic ||
      tag === "I" ||
      tag === "EM" ||
      /(^|;)\s*font-style\s*:\s*italic\b/i.test(style),
    underline:
      inherited.underline ||
      tag === "U" ||
      // A fill-in rule is drawn with a CSS border on screen; Word draws the
      // same rule as an underlined run of the spaces the element carries.
      element.classList.contains(DOCX_SIGNATURE_LINE_CLASS) ||
      /(^|;)\s*text-decoration(?:-line)?\s*:[^;]*\bunderline\b/i.test(style),
    strike:
      inherited.strike ||
      tag === "S" ||
      tag === "STRIKE" ||
      tag === "DEL" ||
      /(^|;)\s*text-decoration(?:-line)?\s*:[^;]*\bline-through\b/i.test(style),
    color: normalizeWordColor(inlineColor) ?? inherited.color,
    font: inlineCode ? "Consolas" : runFontFamily(style) ?? inherited.font,
    shadingFill: inlineCode ? "EEF2F5" : highlightFill ?? inherited.shadingFill,
    sizeHalfPt: runSizeHalfPoints(style) ?? inherited.sizeHalfPt,
    superscript:
      inherited.superscript ||
      tag === "SUP" ||
      element.classList.contains("document-citation") ||
      /(^|;)\s*vertical-align\s*:\s*super\b/i.test(style),
    subscript:
      inherited.subscript ||
      tag === "SUB" ||
      /(^|;)\s*vertical-align\s*:\s*sub\b/i.test(style),
    href: href ?? undefined,
    anchor: anchor ?? undefined,
  };
}

/** First font-family name from a run's inline style, unquoted, for the
 * per-run <w:rFonts>. Anything that does not look like a plain family name
 * is ignored rather than guessed at. */
function runFontFamily(style: string): string | undefined {
  const declared = cssDeclaration(style, "font-family");
  if (!declared) return undefined;
  const family = (declared.split(",")[0] ?? "").replace(/["']/g, "").replace(/\s+/g, " ").trim();
  return family && /^[a-z0-9][a-z0-9 \-]{0,58}$/i.test(family) ? family : undefined;
}

/** Explicit toolbar font sizes (px, or pt from pasted content) to Word
 * half-points through the shared preview px→pt mapping. */
function runSizeHalfPoints(style: string): number | undefined {
  const declared = cssDeclaration(style, "font-size");
  if (!declared) return undefined;
  const match = /^(\d+(?:\.\d+)?)(px|pt)$/i.exec(declared);
  if (!match) return undefined;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  return match[2].toLowerCase() === "pt" ? Math.round(value * 2) : halfPoints(value);
}

/** Paragraph-level alignment from the block's inline style. Left alignment is
 * the document default and stays implicit. */
function blockAlignment(element: HTMLElement): DocBlockAlignment | undefined {
  const declared = cssDeclaration(element.getAttribute("style") ?? "", "text-align");
  if (declared === "center" || declared === "right" || declared === "justify") return declared;
  return undefined;
}

export function cssDeclaration(style: string, property: string) {
  const match = style.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, "i"));
  return match?.[1]?.trim() ?? null;
}

export function normalizeWordColor(value: string | null) {
  if (!value) return undefined;
  const trimmed = value.trim();
  const shortHex = /^#([0-9a-f]{3})$/i.exec(trimmed);
  if (shortHex) {
    return shortHex[1]
      .split("")
      .map((digit) => `${digit}${digit}`)
      .join("")
      .toUpperCase();
  }
  const hex = /^#([0-9a-f]{6})$/i.exec(trimmed);
  if (hex) return hex[1].toUpperCase();
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,[^)]*)?\)$/i.exec(
    trimmed,
  );
  if (!rgb) return undefined;
  return rgb
    .slice(1, 4)
    .map((part) => Math.min(255, Number(part)).toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

export function safeExternalRelationshipTarget(value: string | null, allowMailto = false) {
  const trimmed = value?.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    const allowed =
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      (allowMailto && parsed.protocol === "mailto:");
    if (parsed.username || parsed.password) return null;
    return allowed ? parsed.href : null;
  } catch {
    return null;
  }
}

export function safeDocumentAnchor(value: string | null) {
  const match = /^#([A-Za-z_][A-Za-z0-9_.-]{0,79})$/.exec(value?.trim() ?? "");
  return match?.[1] ?? null;
}

function docRunsHaveText(runs: DocRun[]) {
  return runs.some((run) => run.rule || run.picture || run.text.trim().length > 0);
}

/** A picture in a cell fits the share of the table the cell spans, less the
 * cell's padding. */
function fitPictures(runs: DocRun[], share: number): DocRun[] {
  runs.forEach((run) => {
    if (run.picture) run.picture.fitRatio = 0.95 * share;
  });
  return runs;
}

/** A list inside a table cell or a quote, one line an item with its marker
 * written out: Word numbering belongs to paragraphs, and these are lines. */
function listLineRuns(list: HTMLElement, format: DocRunFormat, runs: DocRun[], depth: number) {
  const inherited = runFormatForElement(list, format);
  numberedItems(list).forEach(({ item, number }) => {
    if (lineHasContent(runs)) runs.push({ text: "\n", ...format });
    runs.push({ text: `${"\u2003".repeat(depth)}${list.tagName === "OL" ? `${number}.` : "\u2022"} `, ...format });
    const itemFormat = runFormatForElement(item, inherited);
    itemParts(item).forEach((part) => {
      if (part.kind === "list") listLineRuns(part.element, itemFormat, runs, depth + 1);
      else collectNodeRuns(part.kind === "inline" ? part.nodes : [part.element], itemFormat, runs);
    });
  });
}

/** Pictures inside a line of text: an image, or every image of a figure
 * followed by the figure's caption on its own line. */
function pictureRuns(element: HTMLElement, format: DocRunFormat): DocRun[] {
  const images = element.tagName === "IMG" ? [element] : Array.from(element.querySelectorAll("img"));
  const runs: DocRun[] = images.map((image) => ({ text: "", bold: false, italic: false, picture: docPicture(image, "inline") }));
  if (element.tagName !== "FIGURE") return runs;
  const caption = figureCaption(element);
  const lines = [runs, caption ? [{ text: caption, ...format }] : []].filter((line) => line.length);
  return lines.flatMap((line, index) => (index ? [{ text: "\n", ...format }, ...line] : line));
}

function lineHasContent(runs: readonly DocRun[]) {
  const last = runs.at(-1);
  return Boolean(last && last.text !== "\n");
}

function figureCaption(figure: Element) {
  return (figure.querySelector("figcaption")?.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** A table inside a table cell or a list item, written into that line of
 * text row by row: Word tables here are one level deep, and the inner
 * table's words and pictures must reach the file once. */
function nestedTableRuns(table: HTMLTableElement, format: DocRunFormat, runs: DocRun[]) {
  Array.from(table.rows).forEach((row) => {
    if (lineHasContent(runs)) runs.push({ text: "\n", ...format });
    Array.from(row.cells).forEach((cell, index) => {
      if (index) runs.push({ text: " ", ...format });
      collectDocRuns(cell, format, runs);
    });
  });
}

/** A picture as the parser found it; numbered once parsing is done. */
function docPicture(image: Element, layout: ExportImageLayout): DocPicture {
  return { index: 0, src: image.getAttribute("src")?.trim() ?? "", alt: image.getAttribute("alt") ?? "", layout };
}

/** Every run of text the document draws, in document order. */
function docRunsOf(blocks: DocBlock[]): DocRun[] {
  return blocks.flatMap((block) => {
    if (block.kind === "table") return block.rows.flatMap((row) => row.flatMap((cell) => cell.runs));
    return "runs" in block ? block.runs : [];
  });
}

/** Every picture in the document: picture blocks and pictures in lines of
 * text. Ordered by block, which is document order within each block. */
function docPictures(blocks: DocBlock[]): DocPicture[] {
  return blocks.flatMap((block) => {
    if (block.kind === "image") return [block];
    return docRunsOf([block]).flatMap((run) => (run.picture ? [run.picture] : []));
  });
}

/* ------------------------------ images ------------------------------ */

type DocxImageResource = {
  relId: string;
  target: string;
  bytes: Uint8Array;
  widthEmu: number;
  heightEmu: number;
};

/** Reads every picture once per address, all at the same time, so a long
 * report takes about as long as its slowest picture. A picture that cannot
 * be read is counted, never linked: a linked picture needs a connection to
 * the site to open. */
async function loadDocxImageResources(pictures: DocPicture[], readPicture?: ExportImageProxy) {
  const reads = new Map<string, Promise<PortablePicture | null>>();
  const read = (src: string) => {
    if (!reads.has(src)) reads.set(src, readExportPicture(src, readPicture));
    return reads.get(src)!;
  };
  const loaded = await Promise.all(pictures.map(async (picture) => ({ picture, data: await read(picture.src) })));
  const resources = new Map<number, DocxImageResource>();
  let unreadable = 0;
  for (const { picture, data } of loaded) {
    if (!data) {
      unreadable += 1;
      continue;
    }
    const display = withinPageHeight(
      exportImageDisplaySize(picture.layout, data.width, data.height, picture.sizeRatio ?? null, picture.fitRatio),
    );
    resources.set(picture.index, {
      relId: `rIdImg${picture.index}`,
      target: `media/image${picture.index}.${data.extension}`,
      bytes: data.bytes,
      widthEmu: Math.round(display.width * WORD_PT_PER_PREVIEW_PX * EMU_PER_PT),
      heightEmu: Math.round(display.height * WORD_PT_PER_PREVIEW_PX * EMU_PER_PT),
    });
  }
  return { resources, unreadable };
}

/** A picture no taller than the page's text, keeping its shape: a taller
 * one would run off the page in Word. */
function withinPageHeight(size: { width: number; height: number }) {
  const scale = Math.min(1, WORD_CONTENT_HEIGHT_PT / WORD_PT_PER_PREVIEW_PX / size.height);
  return { width: Math.max(1, size.width * scale), height: Math.max(1, size.height * scale) };
}

/* ------------------------------ XML helpers ------------------------------ */

export function escapeXml(value: string) {
  // Control characters are not allowed in XML 1.0 at all (not even as
  // references); Word refuses a file that contains one.
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Half-points from preview px through the shared px→pt mapping. */
function halfPoints(previewPx: number) {
  return Math.max(2, Math.round(previewPx * WORD_PT_PER_PREVIEW_PX * 2));
}

/** Twips (1/20pt) from preview px. */
function twips(previewPx: number) {
  return Math.max(0, Math.round(previewPx * WORD_PT_PER_PREVIEW_PX * 20));
}

const BODY_SIZE_HALF_PT = halfPoints(17);
const BODY_LINE_TWIPS = Math.round(240 * 1.62);

type RunStyle = {
  sizeHalfPt?: number;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  font?: string;
  /** The paragraph's Word style sets size, weight, and color: a run states
   * only what the writer changed, so restyling in Word reaches it. */
  fromStyle?: boolean;
};

function runsXml(
  runs: DocRun[],
  style: RunStyle = {},
  hyperlinks: Map<string, string> = new Map(),
  images: Map<number, DocxImageResource> = new Map(),
) {
  return runs
    .map((run) => {
      if (run.picture) return pictureRunXml(run.picture, images);
      const props: string[] = [];
      const hyperlinkId = run.href ? hyperlinks.get(run.href) : undefined;
      const hyperlinkAnchor = run.anchor;
      const isHyperlink = Boolean(hyperlinkId || hyperlinkAnchor);
      // Set a portable sans-serif on every run. Some Word/Quick Look readers
      // ignore docDefaults for hand-built packages and otherwise fall back to
      // Times, which makes the export visibly diverge from the preview.
      const font = run.font ?? style.font ?? "Arial";
      const safeFont = escapeXml(font);
      props.push(
        `<w:rFonts w:ascii="${safeFont}" w:hAnsi="${safeFont}" w:eastAsia="${safeFont}" w:cs="${safeFont}"/>`,
      );
      if (run.bold || style.bold) props.push("<w:b/>");
      if (run.italic || style.italic) props.push("<w:i/>");
      if (run.strike) props.push("<w:strike/>");
      const color = run.color ?? (isHyperlink ? "0563C1" : style.color);
      if (color) props.push(`<w:color w:val="${escapeXml(color)}"/>`);
      const size = run.sizeHalfPt ?? style.sizeHalfPt ?? (style.fromStyle ? undefined : BODY_SIZE_HALF_PT);
      if (size) props.push(`<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`);
      // Keep run properties in the schema order Word emits: color and size
      // precede underline, shading, and vertical alignment.
      if (run.underline || isHyperlink) props.push('<w:u w:val="single"/>');
      if (run.shadingFill) {
        props.push(
          `<w:shd w:val="clear" w:color="auto" w:fill="${escapeXml(run.shadingFill)}"/>`,
        );
      }
      if (run.superscript) props.push('<w:vertAlign w:val="superscript"/>');
      else if (run.subscript) props.push('<w:vertAlign w:val="subscript"/>');
      const rPr = `<w:rPr>${props.join("")}</w:rPr>`;
      // Preserve explicit newlines from <br> as real line breaks.
      const pieces = run.text.split("\n");
      const body = pieces
        .map((piece, index) => {
          const text = `<w:t xml:space="preserve">${escapeXml(piece)}</w:t>`;
          return index === 0 ? text : `<w:br/>${text}`;
        })
        .join("");
      const runXml = `<w:r>${rPr}${body}</w:r>`;
      if (hyperlinkId) {
        return `<w:hyperlink r:id="${escapeXml(hyperlinkId)}" w:history="1">${runXml}</w:hyperlink>`;
      }
      return hyperlinkAnchor
        ? `<w:hyperlink w:anchor="${escapeXml(hyperlinkAnchor)}" w:history="1">${runXml}</w:hyperlink>`
        : runXml;
    })
    .join("");
}

type ParagraphOptions = {
  /** A named Word style, which also sets the paragraph's spacing. */
  styleId?: string;
  numbering?: { id: number; level: number };
  spacingAfterTwips?: number;
  spacingBeforeTwips?: number;
  lineTwips?: number;
  indentLeftTwips?: number;
  hangingTwips?: number;
  firstLineTwips?: number;
  centered?: boolean;
  align?: DocBlockAlignment;
  keepNext?: boolean;
  borders?: string;
  shadingFill?: string;
  pageBreakBefore?: boolean;
};

function spacingXml(options: Pick<ParagraphOptions, "spacingAfterTwips" | "spacingBeforeTwips" | "lineTwips">) {
  const before = options.spacingBeforeTwips ? ` w:before="${options.spacingBeforeTwips}"` : "";
  return `<w:spacing w:after="${options.spacingAfterTwips ?? 0}"${before} w:line="${options.lineTwips ?? BODY_LINE_TWIPS}" w:lineRule="auto"/>`;
}

function paragraphXml(content: string, options: ParagraphOptions = {}) {
  const props: string[] = [];
  if (options.styleId) props.push(`<w:pStyle w:val="${options.styleId}"/>`);
  if (options.keepNext) props.push("<w:keepNext/>");
  if (options.pageBreakBefore) props.push("<w:pageBreakBefore/>");
  if (options.numbering) {
    props.push(`<w:numPr><w:ilvl w:val="${options.numbering.level}"/><w:numId w:val="${options.numbering.id}"/></w:numPr>`);
  }
  if (options.borders) props.push(`<w:pBdr>${options.borders}</w:pBdr>`);
  if (options.shadingFill) {
    props.push(`<w:shd w:val="clear" w:color="auto" w:fill="${options.shadingFill}"/>`);
  }
  if (!options.styleId) props.push(spacingXml(options));
  if (options.indentLeftTwips) {
    const hanging = options.hangingTwips ? ` w:hanging="${options.hangingTwips}"` : "";
    props.push(`<w:ind w:left="${options.indentLeftTwips}"${hanging}/>`);
  }
  if (options.firstLineTwips) props.push(`<w:ind w:firstLine="${options.firstLineTwips}"/>`);
  const justification = options.align ?? (options.centered ? "center" : undefined);
  if (justification) {
    props.push(`<w:jc w:val="${justification === "justify" ? "both" : justification}"/>`);
  }
  return `<w:p><w:pPr>${props.join("")}</w:pPr>${content}</w:p>`;
}

/** A picture in a line of text, or the words saying it is missing. */
function pictureRunXml(picture: DocPicture, images: Map<number, DocxImageResource>): string {
  const resource = images.get(picture.index);
  if (!resource) return runsXml([unavailablePictureRun(picture.alt)]);
  return `<w:r>${imageDrawingXml(resource, picture.index, picture.alt)}</w:r>`;
}

function unavailablePictureRun(alt: string): DocRun {
  return { text: `[Image unavailable: ${alt || "figure"}]`, bold: false, italic: true };
}

function imageDrawingXml(resource: DocxImageResource, index: number, alt: string) {
  const blip = `<a:blip r:embed="${resource.relId}"/>`;
  return (
    `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${resource.widthEmu}" cy="${resource.heightEmu}"/>` +
    `<wp:docPr id="${1000 + index}" name="Picture ${index}" descr="${escapeXml(alt)}"/>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:nvPicPr><pic:cNvPr id="${1000 + index}" name="Picture ${index}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill>${blip}<a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${resource.widthEmu}" cy="${resource.heightEmu}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`
  );
}

function tableXml(
  { rows, columns }: Extract<DocBlock, { kind: "table" }>,
  hyperlinks: Map<string, string>,
  images: Map<number, DocxImageResource>,
) {
  const columnWidth = Math.floor(CONTENT_WIDTH_TWIPS / Math.max(1, columns));
  const border = `<w:top w:val="single" w:sz="4" w:color="D9E3EA"/><w:left w:val="single" w:sz="4" w:color="D9E3EA"/><w:bottom w:val="single" w:sz="4" w:color="D9E3EA"/><w:right w:val="single" w:sz="4" w:color="D9E3EA"/><w:insideH w:val="single" w:sz="4" w:color="D9E3EA"/><w:insideV w:val="single" w:sz="4" w:color="D9E3EA"/>`;
  const grid = Array.from({ length: columns }, () => `<w:gridCol w:w="${columnWidth}"/>`).join("");
  const body = rows
    .map((row) => `<w:tr>${row.map((cell) => tableCellXml(cell, columnWidth, hyperlinks, images)).join("")}</w:tr>`)
    .join("");
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${CONTENT_WIDTH_TWIPS}" w:type="dxa"/>` +
    `<w:tblBorders>${border}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr>` +
    `<w:tblGrid>${grid}</w:tblGrid>${body}</w:tbl>` +
    `<w:p><w:pPr><w:spacing w:after="120"/></w:pPr></w:p>`
  );
}

function tableCellXml(
  cell: DocCell,
  columnWidth: number,
  hyperlinks: Map<string, string>,
  images: Map<number, DocxImageResource>,
) {
  const props = [
    `<w:tcW w:w="${columnWidth * cell.colSpan}" w:type="dxa"/>`,
    cell.colSpan > 1 ? `<w:gridSpan w:val="${cell.colSpan}"/>` : "",
    cell.merge ? `<w:vMerge w:val="${cell.merge}"/>` : "",
    cell.header ? `<w:shd w:val="clear" w:color="auto" w:fill="EEF6F7"/>` : "",
  ].join("");
  const style = { sizeHalfPt: halfPoints(14), bold: cell.header, color: cell.header ? "173247" : "242424" };
  const jc = cell.align ? `<w:jc w:val="${cell.align === "justify" ? "both" : cell.align}"/>` : "";
  return (
    `<w:tc><w:tcPr>${props}</w:tcPr>` +
    `<w:p><w:pPr><w:spacing w:after="60" w:line="276" w:lineRule="auto"/>${jc}</w:pPr>${runsXml(cell.runs, style, hyperlinks, images)}</w:p></w:tc>`
  );
}

function renderDocBlocks(
  blocks: DocBlock[],
  images: Map<number, DocxImageResource>,
  hyperlinks: Map<string, string>,
  listIds: Map<DocxList, number>,
) {
  const parts: string[] = [];
  let pageBreakPending = false;
  const paragraph = (content: string, options: ParagraphOptions = {}) => {
    parts.push(paragraphXml(content, { ...options, pageBreakBefore: pageBreakPending }));
    pageBreakPending = false;
  };

  for (const block of blocks) {
    switch (block.kind) {
      case "page-break": {
        pageBreakPending = true;
        break;
      }
      case "heading": {
        paragraph(runsXml(block.runs, { bold: true, fromStyle: true }, hyperlinks, images), {
          styleId: `Heading${block.level}`,
          align: block.align,
        });
        break;
      }
      case "paragraph": {
        paragraph(runsXml(block.runs, {}, hyperlinks, images), {
          spacingAfterTwips: block.mla ? 0 : twips(20),
          lineTwips: block.mla ? 480 : undefined,
          firstLineTwips: block.mla === "body" ? 720 : undefined,
          indentLeftTwips: block.mla === "reference" ? 720 : undefined,
          hangingTwips: block.mla === "reference" ? 720 : undefined,
          align: block.align,
        });
        break;
      }
      case "list-item": {
        paragraph(runsXml(block.runs, {}, hyperlinks, images), {
          styleId: DOCX_LIST_STYLE,
          ...(block.list
            ? { numbering: { id: listIds.get(block.list)!, level: block.level } }
            : { indentLeftTwips: listTextIndentTwips(block.level) }),
          align: block.align,
        });
        break;
      }
      case "quote": {
        paragraph(runsXml(block.runs, { color: "38464F" }, hyperlinks, images), {
          spacingAfterTwips: twips(22),
          indentLeftTwips: twips(18),
          borders: `<w:left w:val="single" w:sz="18" w:space="8" w:color="0AA4B5"/>`,
          align: block.align,
        });
        break;
      }
      case "code": {
        const lines = block.text.replace(/\t/g, "  ").split("\n");
        const runs = lines.map((line, index) => ({
          text: index === 0 ? line : `\n${line}`,
          bold: false,
          italic: false,
        }));
        paragraph(
          runsXml(
            runs,
            { font: "Consolas", sizeHalfPt: halfPoints(13.5), color: "E5EDF7" },
            hyperlinks,
          ),
          {
            spacingAfterTwips: twips(14),
            shadingFill: "0F172A",
            lineTwips: Math.round(240 * 1.55),
          },
        );
        break;
      }
      case "caption": {
        paragraph(
          runsXml(
            block.runs,
            { sizeHalfPt: halfPoints(12.5), color: "52677A" },
            hyperlinks,
            images,
          ),
          { spacingAfterTwips: twips(10) },
        );
        break;
      }
      case "divider": {
        // Preview thematic divider: dashed line with generous margins.
        paragraph("", {
          spacingBeforeTwips: twips(18),
          spacingAfterTwips: twips(30),
          borders: `<w:bottom w:val="dashed" w:sz="8" w:space="1" w:color="CBD7DF"/>`,
        });
        break;
      }
      case "image": {
        const resource = images.get(block.index);
        if (!resource) {
          paragraph(
            runsXml(
              [unavailablePictureRun(block.alt)],
              { sizeHalfPt: halfPoints(12.5), color: "52677A" },
              hyperlinks,
            ),
            { spacingAfterTwips: twips(20), centered: true },
          );
          break;
        }
        const aligned = block.sizeRatio ? (block.align ?? "center") : null;
        const centered = aligned
          ? aligned === "center"
          : block.layout === "figure" || block.layout === "diagram";
        // OOXML requires drawings inside a run; a bare w:drawing under w:p is
        // invalid and Word drops (or rejects) the picture.
        paragraph(`<w:r>${imageDrawingXml(resource, block.index, block.alt)}</w:r>`, {
          spacingBeforeTwips: block.layout === "figure" ? twips(16) : twips(28),
          spacingAfterTwips: block.caption ? twips(6) : twips(18),
          centered,
          align: aligned === "right" ? "right" : undefined,
          keepNext: Boolean(block.caption),
        });
        if (block.caption) {
          paragraph(
            runsXml(
              [{ text: block.caption, bold: false, italic: false }],
              { sizeHalfPt: halfPoints(12.5), color: "52677A" },
              hyperlinks,
            ),
            { spacingAfterTwips: twips(18), centered },
          );
        }
        break;
      }
      case "table": {
        if (pageBreakPending) {
          paragraph("", { spacingAfterTwips: 0 });
        }
        parts.push(tableXml(block, hyperlinks, images));
        break;
      }
    }
  }
  if (pageBreakPending) parts.push(paragraphXml("", { pageBreakBefore: true }));
  return parts.join("");
}

/* ------------------------------ OOXML package ------------------------------ */

const contentTypesXml = (numbered: boolean) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>${numbered ? '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' : ""}</Types>`;

const ROOT_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;

/** How the page draws each heading level (draft-editor.css .document-canvas
 * h1 to h3; the browser's own scale below that), in preview pixels. */
const HEADING_LOOKS = [
  { size: 34, before: 0, after: 22, color: "151F28" },
  { size: 25, before: 30, after: 12, color: "222222" },
  { size: 20, before: 24, after: 10, color: "242424" },
  { size: 17, before: 18, after: 8, color: "242424" },
  { size: 15, before: 16, after: 6, color: "242424" },
  { size: 14, before: 14, after: 6, color: "242424" },
];

/** Word's own Heading 1 to 6, so its table of contents, navigation pane, and
 * Styles gallery all know the draft's headings. */
const headingStylesXml = () =>
  HEADING_LOOKS.map(({ size, before, after, color }, index) => {
    const level = index + 1;
    const spacing = spacingXml({ spacingBeforeTwips: twips(before), spacingAfterTwips: twips(after), lineTwips: 276 });
    return (
      `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/>` +
      `<w:pPr><w:keepNext/><w:keepLines/>${spacing}<w:outlineLvl w:val="${index}"/></w:pPr>` +
      `<w:rPr><w:b/><w:color w:val="${color}"/><w:sz w:val="${halfPoints(size)}"/><w:szCs w:val="${halfPoints(size)}"/></w:rPr></w:style>`
    );
  }).join("");

const stylesXml = () => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/><w:color w:val="242424"/><w:sz w:val="${BODY_SIZE_HALF_PT}"/><w:szCs w:val="${BODY_SIZE_HALF_PT}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="${BODY_LINE_TWIPS}" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${headingStylesXml()}<w:style w:type="paragraph" w:styleId="${DOCX_LIST_STYLE}"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="34"/><w:qFormat/><w:pPr>${spacingXml({ spacingAfterTwips: twips(5) })}</w:pPr></w:style></w:styles>`;

function documentXml(bodyXml: string, mla = false) {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
    `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">` +
    `<w:body>${bodyXml}` +
    `<w:sectPr><w:pgSz w:w="12240" w:h="15840"/>` +
    `<w:pgMar w:top="${mla ? 1440 : 1080}" w:right="${mla ? 1440 : 1181}" w:bottom="${mla ? 1440 : 1080}" w:left="${mla ? 1440 : 1181}" w:header="720" w:footer="720" w:gutter="0"/>` +
    `</w:sectPr></w:body></w:document>`
  );
}

function collectHyperlinkRelationships(blocks: DocBlock[]) {
  const relationships = new Map<string, string>();
  docRunsOf(blocks).forEach((run) => {
    if (run.href && !relationships.has(run.href)) {
      relationships.set(run.href, `rIdLink${relationships.size + 1}`);
    }
  });
  return relationships;
}

function documentRelsXml(
  images: Map<number, DocxImageResource>,
  hyperlinks: Map<string, string>,
  numbered: boolean,
) {
  const imageRels = Array.from(images.values())
    .map(
      (resource) =>
        `<Relationship Id="${resource.relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${escapeXml(resource.target)}"/>`,
    )
    .join("");
  const hyperlinkRels = Array.from(hyperlinks.entries())
    .map(
      ([target, relId]) =>
        `<Relationship Id="${escapeXml(relId)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(target)}" TargetMode="External"/>`,
    )
    .join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    (numbered
      ? `<Relationship Id="rIdNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>`
      : "") +
    `${imageRels}${hyperlinkRels}</Relationships>`
  );
}

/* ZIP writer lives in ooxmlZip.ts, shared with the PPTX exporter. */

/* ------------------------------ entry point ------------------------------ */

export const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Builds a genuine .docx for the draft: real OOXML, pictures held inside the
 * file as media parts with their full aspect ratio, and page breaks at
 * preview sheet boundaries or explicit document-page-break markers. The
 * warnings say how many pictures could not be read and were left out. */
export async function buildDocxExportDocument(
  documentTitle: string,
  contentHtml: string,
  readPicture?: ExportImageProxy,
): Promise<{ bytes: Uint8Array; warnings: string[] }> {
  if (typeof document === "undefined") {
    const text = contentHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const blocks: DocBlock[] = [
      { kind: "heading", level: 1, runs: [{ text: documentTitle, bold: true, italic: false }] },
      { kind: "paragraph", runs: [{ text, bold: false, italic: false }] },
    ];
    return { bytes: assembleDocx(blocks, new Map()), warnings: [] };
  }
  // A chart is CSS in the editor; Word gets a picture of the same bars.
  const { html, chartsLeftOut } = await withChartPictures(contentHtml);
  const blocks = parseDocBlocks(html, documentTitle);
  const { resources, unreadable } = await loadDocxImageResources(docPictures(blocks), readPicture);
  return {
    bytes: assembleDocx(blocks, resources),
    warnings: [...picturesLeftOutWarning(unreadable, "Word file"), ...chartsLeftOutWarning(chartsLeftOut, "Word file")],
  };
}

function assembleDocx(blocks: DocBlock[], images: Map<number, DocxImageResource>) {
  const encoder = new TextEncoder();
  const hyperlinks = collectHyperlinkRelationships(blocks);
  const numbering = docxNumbering(blocks.flatMap((block) => (block.kind === "list-item" && block.list ? [block.list] : [])));
  const numbered = numbering.xml !== null;
  const bodyXml = renderDocBlocks(blocks, images, hyperlinks, numbering.ids);
  const entries: ZipEntry[] = [
    { name: "[Content_Types].xml", bytes: encoder.encode(contentTypesXml(numbered)) },
    { name: "_rels/.rels", bytes: encoder.encode(ROOT_RELS_XML) },
    { name: "word/document.xml", bytes: encoder.encode(documentXml(bodyXml, blocks.some(b => b.kind === "paragraph" && b.mla !== undefined))) },
    {
      name: "word/_rels/document.xml.rels",
      bytes: encoder.encode(documentRelsXml(images, hyperlinks, numbered)),
    },
    { name: "word/styles.xml", bytes: encoder.encode(stylesXml()) },
  ];
  if (numbering.xml) entries.push({ name: "word/numbering.xml", bytes: encoder.encode(numbering.xml) });
  for (const resource of images.values()) {
    entries.push({ name: `word/${resource.target}`, bytes: resource.bytes });
  }
  return buildZip(entries);
}
