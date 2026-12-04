/**
 * The chart a person inserts in a document (Insert > Chart).
 *
 * The editor draws it with CSS: a caption and a row of bars whose heights are
 * percentages (styles.css `.document-chart-block`, `.document-chart-bars`).
 * Word has no CSS, so for a Word file the bars are drawn here, pixel by pixel
 * from the same measurements, as a PNG picture that takes their place: the
 * same bars at the same heights, colours, and grid as on screen. Nothing here
 * needs a canvas or the browser's compression, so the picture is the same in
 * every browser.
 */

import { crc32 } from "./ooxmlZip";

const BAR_HEIGHT = /^height:\s*\d+(?:\.\d+)?(?:%|px);?$/i;
const isBlank = (node: ChildNode) => node.nodeType === Node.TEXT_NODE && !node.textContent?.trim();

/** A bar: an empty span whose only attribute is its height. */
function isChartBar(node: ChildNode): boolean {
  if (!(node instanceof Element) || node.tagName !== "SPAN" || node.childNodes.length) return false;
  return node.attributes.length === 1 && BAR_HEIGHT.test(node.getAttribute("style")?.trim() ?? "");
}

/** The row of bars: a div that holds bars and nothing else. */
function isChartBars(node: ChildNode): boolean {
  if (!(node instanceof Element) || node.tagName !== "DIV" || node.className !== "document-chart-bars") return false;
  const parts = Array.from(node.childNodes).filter((child) => !isBlank(child));
  return node.attributes.length === 1 && parts.length > 0 && parts.every(isChartBar);
}

/** True when the element is exactly the chart Insert > Chart makes: a
 * figure holding its caption and one row of bars, nothing else. Markup that
 * only carries the class names is not a chart. */
export function isDocumentChart(element: Element): boolean {
  if (element.tagName !== "FIGURE" || !element.classList.contains("document-chart-block")) return false;
  const parts = Array.from(element.childNodes).filter((child) => !isBlank(child));
  const isCaption = (part: ChildNode) => part instanceof Element && part.tagName === "FIGCAPTION";
  return parts.filter(isChartBars).length === 1 && parts.every((part) => isCaption(part) || isChartBars(part));
}

/** The chart Insert > Chart puts in the document. */
export function sampleChartHtml() {
  return `<figure class="document-chart-block" contenteditable="false"><figcaption>Inserted chart</figcaption><div class="document-chart-bars"><span style="height: 42%"></span><span style="height: 70%"></span><span style="height: 54%"></span><span style="height: 86%"></span><span style="height: 62%"></span></div></figure>`;
}

type Rgb = readonly [number, number, number];

// The editor's measurements (styles.css), in CSS pixels. The bars area spans
// the 728 px text column less its frame's 1 px border on each side.
export const CHART_WIDTH_PX = 726;
export const CHART_HEIGHT_PX = 230;
const PADDING_PX = 24;
const GAP_PX = 14;
const COLUMNS = 5;
const MIN_BAR_PX = 22;
const BAR_RADIUS_PX = 7;
const GRID_STEP_PX = 46;
/** Drawn at twice the size, as diagrams are, so print stays sharp. */
const SCALE = 2;
const BACKGROUND: Rgb = [0xf8, 0xfb, 0xfc];
const BAR_TOP: Rgb = [0x0b, 0x95, 0xa0];
const BAR_BOTTOM: Rgb = [0x0d, 0x64, 0x71];

function mix(from: Rgb, to: Rgb, share: number): Rgb {
  return [0, 1, 2].map((channel) => Math.round(from[channel] + (to[channel] - from[channel]) * share)) as unknown as Rgb;
}

/** rgba(82, 103, 122, 0.12) over the chart's background. */
const GRID_LINE: Rgb = mix(BACKGROUND, [82, 103, 122], 0.12);
const CONTENT_HEIGHT_PX = CHART_HEIGHT_PX - 2 * PADDING_PX;
/** The narrowest chart whose five columns are each at least a pixel wide. */
const MIN_CHART_WIDTH_PX = 2 * PADDING_PX + (COLUMNS - 1) * GAP_PX + COLUMNS;

/** A bar's height in CSS pixels, from its inline `height` (a percentage of
 * its row, or pixels), never below the editor's minimum. A bar taller than
 * its row reaches up past it, as on screen. */
function barHeightPx(bar: Element, rowPx: number): number {
  const height = (bar as HTMLElement).style?.height?.trim() ?? "";
  const share = /^(\d+(?:\.\d+)?)%$/.exec(height);
  const pixels = /^(\d+(?:\.\d+)?)px$/.exec(height);
  const asked = share ? (Number(share[1]) / 100) * rowPx : pixels ? Number(pixels[1]) : 0;
  return Math.max(MIN_BAR_PX, asked);
}

type BarBox = { left: number; right: number; top: number; bottom: number };

/** The height of each row of bars. The editor's grid has five columns and
 * as many rows as the bars need; the rows share the chart's height, and none
 * is shorter than a bar's minimum (the rows then run past the chart's frame,
 * which hides them). */
function rowHeightPx(rows: number): number {
  return Math.max(MIN_BAR_PX, (CONTENT_HEIGHT_PX - (rows - 1) * GAP_PX) / rows);
}

/** Each bar's box in the picture's pixels, in the editor's grid for a chart
 * `widthPx` wide, standing on its row's floor. Its top may lie above the
 * picture, which then cuts it. */
function barBoxes(bars: Element[], widthPx: number): BarBox[] {
  const rowPx = rowHeightPx(Math.max(1, Math.ceil(bars.length / COLUMNS)));
  const columnPx = (widthPx - 2 * PADDING_PX - (COLUMNS - 1) * GAP_PX) / COLUMNS;
  return bars.map((bar, index) => {
    const left = PADDING_PX + (index % COLUMNS) * (columnPx + GAP_PX);
    const floor = PADDING_PX + Math.floor(index / COLUMNS) * (rowPx + GAP_PX) + rowPx;
    return {
      left: Math.round(left * SCALE),
      right: Math.round((left + columnPx) * SCALE),
      top: Math.round((floor - barHeightPx(bar, rowPx)) * SCALE),
      bottom: Math.round(floor * SCALE),
    };
  });
}

/** How much of a pixel a bar covers: all of it, except outside the rounded
 * top corners, where the edge is softened over one pixel. */
function barCoverage(box: BarBox, x: number, y: number): number {
  const radius = BAR_RADIUS_PX * SCALE;
  if (y >= box.top + radius) return 1;
  const centreX = x < box.left + radius ? box.left + radius : x >= box.right - radius ? box.right - radius : null;
  if (centreX === null) return 1;
  const distance = Math.hypot(x + 0.5 - centreX, y + 0.5 - (box.top + radius));
  return Math.max(0, Math.min(1, radius - distance + 0.5));
}

/** One row of the chart's background: plain, or a grid line every 46 CSS
 * pixels counted up from the bottom edge. */
function backgroundFor(y: number): Rgb {
  const fromBottom = Math.floor((CHART_HEIGHT_PX * SCALE - 1 - y) / SCALE);
  return fromBottom % GRID_STEP_PX === 0 ? GRID_LINE : BACKGROUND;
}

function paintRow(row: Uint8Array, y: number, boxes: BarBox[]) {
  const background = backgroundFor(y);
  for (let x = 0; x < row.length / 3; x += 1) row.set(background, x * 3);
  boxes.forEach((box) => {
    if (y < box.top || y >= box.bottom) return;
    const colour = mix(BAR_TOP, BAR_BOTTOM, (y + 0.5 - box.top) / (box.bottom - box.top));
    for (let x = box.left; x < box.right; x += 1) {
      row.set(mix(background, colour, barCoverage(box, x, y)), x * 3);
    }
  });
}

/** The chart's pixels as PNG scanlines: a filter byte (none), then RGB. */
function chartScanlines(boxes: BarBox[], widthPx: number): Uint8Array {
  const width = widthPx * SCALE;
  const height = CHART_HEIGHT_PX * SCALE;
  const stride = width * 3 + 1;
  const lines = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) paintRow(lines.subarray(y * stride + 1, (y + 1) * stride), y, boxes);
  return lines;
}

/** Bits written least significant first, as DEFLATE packs them. */
class BitWriter {
  private readonly bytes: number[] = [];
  private current = 0;
  private filled = 0;

  bits(value: number, count: number) {
    for (let bit = 0; bit < count; bit += 1) {
      this.current |= ((value >>> bit) & 1) << this.filled;
      this.filled += 1;
      if (this.filled === 8) this.flush();
    }
  }

  /** A Huffman code goes most significant bit first. */
  code(value: number, length: number) {
    for (let bit = length - 1; bit >= 0; bit -= 1) this.bits((value >>> bit) & 1, 1);
  }

  flush() {
    if (this.filled) this.bytes.push(this.current);
    this.current = 0;
    this.filled = 0;
  }

  done(): number[] {
    this.flush();
    return this.bytes;
  }
}

/** A literal byte, a length, or the end of the block, in DEFLATE's fixed codes. */
function writeSymbol(out: BitWriter, symbol: number) {
  if (symbol < 144) out.code(0x30 + symbol, 8);
  else if (symbol < 256) out.code(0x190 + symbol - 144, 9);
  else if (symbol < 280) out.code(symbol - 256, 7);
  else out.code(0xc0 + symbol - 280, 8);
}

const LENGTH_BASES = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const MAX_REPEAT = 258;
/** One RGB pixel back. */
const PIXEL_BYTES = 3;

/** A repeat of the bytes one pixel back, `length` long. */
function writePixelRepeat(out: BitWriter, length: number) {
  let index = LENGTH_BASES.length - 1;
  while (LENGTH_BASES[index] > length) index -= 1;
  writeSymbol(out, 257 + index);
  out.bits(length - LENGTH_BASES[index], LENGTH_EXTRA_BITS[index]);
  out.code(PIXEL_BYTES - 1, 5); // distance 3: code 2, no extra bits
}

/** How many bytes from `at` repeat the pixel before them. */
function repeatLength(bytes: Uint8Array, at: number): number {
  if (at < PIXEL_BYTES) return 0;
  let length = 0;
  while (length < MAX_REPEAT && at + length < bytes.length && bytes[at + length] === bytes[at + length - PIXEL_BYTES]) {
    length += 1;
  }
  return length;
}

function adler32(bytes: Uint8Array): number {
  let low = 1;
  let high = 0;
  for (let at = 0; at < bytes.length; at += 1) {
    low = (low + bytes[at]) % 65521;
    high = (high + low) % 65521;
  }
  return ((high << 16) | low) >>> 0;
}

/** The bytes as a zlib stream, with nothing but plain arithmetic: one DEFLATE
 * block in the fixed codes whose only repeats are of the pixel before. The
 * chart is rows of flat colour, so that shrinks it about a hundredfold, and
 * it works in every browser (no CompressionStream needed). */
function zlibDeflate(bytes: Uint8Array): Uint8Array {
  const out = new BitWriter();
  out.bits(0x78, 8);
  out.bits(0x01, 8);
  out.bits(1, 1); // the last block
  out.bits(1, 2); // in the fixed codes
  for (let at = 0; at < bytes.length; ) {
    const length = repeatLength(bytes, at);
    if (length >= 3) writePixelRepeat(out, length);
    else writeSymbol(out, bytes[at]);
    at += length >= 3 ? length : 1;
  }
  writeSymbol(out, 256);
  const stream = out.done();
  const check = adler32(bytes);
  return Uint8Array.from([...stream, check >>> 24, (check >>> 16) & 0xff, (check >>> 8) & 0xff, check & 0xff]);
}

function pngChunk(type: string, body: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + body.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, body.length);
  chunk.set(Array.from(type, (char) => char.charCodeAt(0)), 4);
  chunk.set(body, 8);
  view.setUint32(8 + body.length, crc32(chunk.subarray(4, 8 + body.length)));
  return chunk;
}

function pngFile(width: number, height: number, compressed: Uint8Array): Uint8Array {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 2, 0, 0, 0], 8); // 8-bit RGB, no interlace
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", new Uint8Array()),
  ];
  const file = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  parts.reduce((at, part) => (file.set(part, at), at + part.length), 0);
  return file;
}

function base64(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

/** The chart's bars as a PNG data URL, or null if they could not be drawn.
 * The editor's chart fills its column, so a chart for a narrower place (a
 * slide's picture box) is drawn as the editor would draw it that wide. */
export function chartPictureDataUrl(barsElement: Element, widthPx = CHART_WIDTH_PX): string | null {
  const width = Math.round(widthPx);
  // Narrower than this, a column of bars has no width (or a negative one).
  if (!(width >= MIN_CHART_WIDTH_PX)) return null;
  try {
    const boxes = barBoxes(Array.from(barsElement.children).filter((child) => child.tagName === "SPAN"), width);
    const png = pngFile(width * SCALE, CHART_HEIGHT_PX * SCALE, zlibDeflate(chartScanlines(boxes, width)));
    return `data:image/png;base64,${base64(png)}`;
  } catch {
    return null;
  }
}

const CHART_BARS = "figure.document-chart-block .document-chart-bars";
/** The editor's caption (styles.css `.document-chart-block figcaption`),
 * written on the caption so a writer that keeps a caption's own look shows it. */
const CAPTION_STYLE = "color: #52677a; font-size: 12px";

/** Lets the page handle what is waiting (typing, painting) before the next
 * chart: drawing one takes the page about 70 ms. */
export const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Puts a picture of the chart's bars in their place; false if they could
 * not be drawn (the chart keeps only its caption). The editor shows the
 * caption above the bars, and a figure's caption is written under its
 * pictures, so the picture gets a frame of its own right after the caption's. */
function drawChartAsPicture(bars: Element): boolean {
  const src = chartPictureDataUrl(bars);
  if (!src) return false;
  const chart = bars.closest("figure.document-chart-block") as HTMLElement;
  chart.querySelector("figcaption")?.setAttribute("style", CAPTION_STYLE);
  const frame = chart.cloneNode(false) as HTMLElement;
  frame.append(chartPictureElement(chart, src));
  bars.remove();
  chart.after(frame);
  return true;
}

/** Draws each chart as a picture, for a file format without CSS, pausing
 * for the page between charts. Returns how many could not be drawn. */
export async function drawChartsAsPictures(root: ParentNode, pause: () => Promise<void> = nextTask): Promise<number> {
  let leftOut = 0;
  const all = Array.from(root.querySelectorAll(CHART_BARS));
  for (const [index, bars] of all.entries()) {
    if (index > 0) await pause();
    if (!drawChartAsPicture(bars)) leftOut += 1;
  }
  return leftOut;
}

function chartPictureElement(chart: Element, src: string): HTMLImageElement {
  const picture = chart.ownerDocument.createElement("img");
  picture.setAttribute("src", src);
  picture.setAttribute("alt", chartCaption(chart) || "Chart");
  picture.setAttribute("width", String(CHART_WIDTH_PX));
  picture.setAttribute("height", String(CHART_HEIGHT_PX));
  return picture;
}

/** The words above a chart. */
export function chartCaption(chart: Element): string {
  return (chart.querySelector("figcaption")?.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** A chart as one picture with its caption (a slide's picture), or null if
 * its bars could not be drawn. */
export function chartPicture(
  chart: Element,
  widthPx = CHART_WIDTH_PX,
): { image: { src: string; alt: string }; caption: string } | null {
  const bars = chart.querySelector(".document-chart-bars");
  const src = bars ? chartPictureDataUrl(bars, widthPx) : null;
  const caption = chartCaption(chart);
  return src ? { image: { src, alt: caption || "Chart" }, caption } : null;
}

/** The document's HTML with each chart's bars drawn as a picture, and how
 * many charts could not be drawn. */
export async function withChartPictures(html: string): Promise<{ html: string; chartsLeftOut: number }> {
  if (!html.includes("document-chart-bars") || typeof document === "undefined") return { html, chartsLeftOut: 0 };
  const template = document.createElement("template");
  template.innerHTML = html;
  const chartsLeftOut = await drawChartsAsPictures(template.content);
  return { html: template.innerHTML, chartsLeftOut };
}
