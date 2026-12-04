/** Rasterize document diagram figures (Mermaid and structure charts) to PNG.
 *
 * Transferred chat replies land as diagram fences (Mermaid, structure JSON,
 * or drawings Aperture converted from Graphviz, PlantUML, or text);
 * markdownToDocumentHtml turns those into figures with a visual placeholder.
 * This pass draws the real diagram so Drafts, DOCX export, and AI revisions
 * carry an image rather than diagram source text.
 */

import { isMindmapSource, parseMindmap } from "./diagramMindmap";
import { resolveDiagramFence } from "./markdown";
import { DIAGRAM_FIGURES } from "./diagramFigureForm";
import { isPictureData, pngDimensions } from "./diagramPicture";
import { diagramTypeLabel, renderMermaidPngDataUrl } from "./mermaidRender";
import { renderStewardDiagramPngDataUrl } from "./stewardDiagram";
import { longestRun, valueAfterHead, withoutTrailing } from "./textRuns";

export const DIAGRAM_RASTER_SCALE = 2;

export { pngDimensions };

function decodeNotes(value: string | null): string {
  if (!value) return "";
  try {
    return decodeURIComponent(value).replace(/\s+/g, " ").trim();
  } catch {
    return "";
  }
}

/** Alt text names what the figure shows: its own title when it has one. */
function diagramAltText(source: string, isStructure: boolean): string {
  if (isStructure) {
    const title = /"title"\s*:\s*"([^"]+)"/.exec(source)?.[1] ?? /^title:\s*(.+)$/m.exec(source)?.[1];
    return title ? `Structure diagram: ${title.trim()}` : "Structure diagram";
  }
  const title =
    (isMindmapSource(source) ? parseMindmap(source)?.text : undefined) ??
    valueAfterHead(source, /^\s*title\s*:/) ??
    valueAfterHead(source, /^\s*(?:pie\s+(?:showData\s+)?)?title(?=\s|$)/);
  const label = diagramTypeLabel(source.replace(/^\s*---[\s\S]*?---\s*/, ""));
  const kind = label === "diagram" ? "Diagram" : `${label.charAt(0).toUpperCase()}${label.slice(1)} diagram`;
  return title ? `${kind}: ${title.trim().replace(/^["']|["']$/g, "")}` : kind;
}

const MAY_HOLD_DIAGRAM = /data-diagram-|document-diagram-figure/i;

/** True for a diagram figure (see DIAGRAM_FIGURES). */
export function isDiagramFigure(element: Element): boolean {
  return element.matches(DIAGRAM_FIGURES);
}

/** A diagram is drawn when it shows its picture: a real PNG or JPEG (see
 * isPictureData). Anything else (waiting, failed, a browser's empty canvas
 * answer, or nothing to draw from) is not part of a file. */
export function isDrawnDiagram(figure: Element): boolean {
  return Array.from(figure.querySelectorAll("img")).some((image) => isPictureData(image.getAttribute("src")));
}

function undrawnDiagramFigures(root: ParentNode): Element[] {
  return Array.from(root.querySelectorAll(DIAGRAM_FIGURES)).filter((figure) => !isDrawnDiagram(figure));
}

/** True when drawing should run on this figure. A figure that shows its
 * picture is never drawn again, however old its marks are; a failed one is
 * not tried again. One that has not been through drawing is drawn, and so is
 * one marked drawn that lost its picture but kept its source. */
function needsDrawing(figure: Element): boolean {
  if (isDrawnDiagram(figure)) return false;
  const rendered = figure.getAttribute("data-diagram-rendered");
  if (rendered === null) return true;
  return rendered !== "failed" && Boolean(figure.getAttribute("data-diagram-source")?.trim());
}

function figuresToDraw(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(DIAGRAM_FIGURES)).filter(needsDrawing);
}

let lastChecked: { html: string; pending: boolean } | null = null;

/** True when a diagram figure on the page needs drawing (see needsDrawing).
 * The page is read as the browser reads it, so the marks' order and quotes
 * do not matter. The last answer is kept: the page asks again for the same
 * HTML as it settles. */
export function hasUnrenderedDocumentDiagram(html: string) {
  if (!MAY_HOLD_DIAGRAM.test(html)) return false;
  if (lastChecked?.html === html) return lastChecked.pending;
  const template = document.createElement("template");
  template.innerHTML = html;
  const pending = figuresToDraw(template.content).length > 0;
  lastChecked = { html, pending };
  return pending;
}

type FigureDiagram = { source: string; isStructure: boolean };

function figureSource(figure: Element): string {
  try {
    return decodeURIComponent(figure.getAttribute("data-diagram-source") ?? "");
  } catch {
    return "";
  }
}

function asCodeBlock(figure: HTMLElement, source: string) {
  const pre = document.createElement("pre");
  pre.className = "document-code-block";
  const code = document.createElement("code");
  code.textContent = source;
  pre.append(code);
  figure.replaceWith(pre);
}

/** The diagram a figure holds. Figures written by the server (automation
 * drafts) carry the raw fence and its language; the browser makes the same
 * call chat makes. A fence that is not a diagram after all goes back to being
 * a code block (null). One past its drawing bound keeps its raw fence as it
 * is ("too-large"). */
function figureDiagram(figure: HTMLElement): FigureDiagram | null | "too-large" {
  const source = figureSource(figure);
  const language = figure.getAttribute("data-diagram-language");
  if (language === null) return { source, isStructure: figure.getAttribute("data-diagram-kind") === "structure" };
  const resolved = resolveDiagramFence(language, source);
  if (resolved === "too-large") return resolved;
  if (!resolved) {
    asCodeBlock(figure, source);
    return null;
  }
  const isStructure = resolved.kind === "structure";
  figure.removeAttribute("data-diagram-language");
  figure.setAttribute("data-diagram-source", encodeURIComponent(resolved.source));
  if (isStructure) figure.setAttribute("data-diagram-kind", "structure");
  if (resolved.notes?.length) figure.setAttribute("data-diagram-notes", encodeURIComponent(resolved.notes.join("\n")));
  return { source: resolved.source, isStructure };
}

/** Pictures drawn in this window, by kind and source (a raw fence is
 * resolved first, so its language is part of the source). The account copy
 * keeps diagrams as their source and the page draws them on every open; a
 * diagram drawn once is shown again from here. Oldest go first past either
 * bound. */
const REMEMBERED_PICTURES = { entries: 64, chars: 32_000_000 };
const rememberedPictures = new Map<string, string>();
let rememberedChars = 0;

function pictureKey({ source, isStructure }: FigureDiagram): string {
  return `${isStructure ? "structure" : "mermaid"}\n${source}`;
}

function rememberPicture(key: string, dataUrl: string) {
  if (dataUrl.length > REMEMBERED_PICTURES.chars) return;
  rememberedChars -= rememberedPictures.get(key)?.length ?? 0;
  rememberedPictures.delete(key);
  rememberedPictures.set(key, dataUrl);
  rememberedChars += dataUrl.length;
  for (const [oldest, picture] of rememberedPictures) {
    if (rememberedPictures.size <= REMEMBERED_PICTURES.entries && rememberedChars <= REMEMBERED_PICTURES.chars) break;
    rememberedPictures.delete(oldest);
    rememberedChars -= picture.length;
  }
}

/** Forgets every remembered picture (tests start from nothing). */
export function forgetDiagramPictures() {
  rememberedPictures.clear();
  rememberedChars = 0;
}

/** The diagram as a PNG data URL, or null when there is nothing to draw from
 * or it cannot be drawn. One malformed or unrasterizable figure must not
 * strand every later diagram in the document. */
async function drawnPicture(diagram: FigureDiagram): Promise<string | null> {
  if (!diagram.source.trim()) return null;
  const key = pictureKey(diagram);
  const remembered = rememberedPictures.get(key);
  if (remembered) return remembered;
  try {
    const dataUrl = diagram.isStructure
      ? await renderStewardDiagramPngDataUrl(diagram.source)
      : await renderMermaidPngDataUrl(diagram.source);
    if (!dataUrl || !isPictureData(dataUrl)) return null;
    rememberPicture(key, dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
}

/** The page with every waiting diagram this window has drawn before shown
 * drawn at once, from memory. A change that arrives from the account (a
 * colleague's edit) keeps its diagrams as their source; this puts the
 * pictures back without the placeholder showing. Diagrams not in memory wait
 * for hydrateDocumentDiagramFigures. */
export function withKnownDiagramPictures(html: string): string {
  if (!MAY_HOLD_DIAGRAM.test(html) || !rememberedPictures.size) return html;
  const template = document.createElement("template");
  template.innerHTML = html;
  let shown = 0;
  for (const figure of figuresToDraw(template.content)) {
    if (figure.hasAttribute("data-diagram-language")) continue;
    const diagram = { source: figureSource(figure), isStructure: figure.getAttribute("data-diagram-kind") === "structure" };
    const picture = rememberedPictures.get(pictureKey(diagram));
    if (!picture) continue;
    showDrawnDiagram(figure, picture, diagram);
    shown += 1;
  }
  return shown ? template.innerHTML : html;
}

function showFailedDiagram(figure: HTMLElement) {
  const notice = document.createElement("p");
  notice.className = "document-diagram-error";
  notice.textContent = "This diagram could not be rendered.";
  figure.replaceChildren(notice);
  figure.setAttribute("data-diagram-rendered", "failed");
}

function showDrawnDiagram(figure: HTMLElement, dataUrl: string, diagram: FigureDiagram) {
  const image = document.createElement("img");
  image.className = "document-diagram-image";
  image.src = dataUrl;
  image.alt = diagramAltText(diagram.source, diagram.isStructure);
  // Rasters are drawn at 2× for crisp print; the page shows them at their
  // design size so a small flowchart is not blown up to fill the column.
  const size = pngDimensions(dataUrl);
  if (size) {
    image.setAttribute("width", String(Math.round(size.width / DIAGRAM_RASTER_SCALE)));
    image.setAttribute("height", String(Math.round(size.height / DIAGRAM_RASTER_SCALE)));
  }
  const children: HTMLElement[] = [image];
  // Prose that accompanied a text drawing travels with the figure as its
  // caption, so converting the drawing never drops information.
  const notes = decodeNotes(figure.getAttribute("data-diagram-notes"));
  if (notes) {
    const caption = document.createElement("figcaption");
    caption.textContent = notes;
    children.push(caption);
  }
  figure.replaceChildren(...children);
  figure.setAttribute("data-diagram-rendered", "true");
}

/** Off-DOM transform: renders every pending diagram figure to a light-theme
 * PNG data URL. Data-URL <img> is the one vector-safe form that survives the
 * DOCX walker and the AI-revision asset protection; inline <svg> does not. A
 * figure that cannot be drawn (no source left, or a source that fails) shows
 * a short notice instead of waiting for good. */
export async function hydrateDocumentDiagramFigures(
  sourceHtml: string,
): Promise<{ html: string; rendered: number } | null> {
  const template = document.createElement("template");
  template.innerHTML = sourceHtml;
  const figures = figuresToDraw(template.content);
  if (!figures.length) return null;
  let rendered = 0;
  for (const figure of figures) {
    if (await drawFigure(figure)) rendered += 1;
  }
  return { html: template.innerHTML, rendered };
}

/** Draws one figure in place: its picture, the failed notice, or (a fence
 * that is not a diagram) a code block. True when a picture was drawn. One
 * figure that throws never strands the others. */
async function drawFigure(figure: HTMLElement): Promise<boolean> {
  let diagram: FigureDiagram | null | "too-large";
  try {
    diagram = figureDiagram(figure);
  } catch {
    diagram = "too-large";
  }
  if (diagram === null) return false;
  const dataUrl = diagram === "too-large" ? null : await drawnPicture(diagram);
  if (dataUrl && diagram !== "too-large") {
    showDrawnDiagram(figure, dataUrl, diagram);
    return true;
  }
  showFailedDiagram(figure);
  return false;
}

/** The page's diagram figures that show no picture (see isDrawnDiagram). */
function countUndrawnDiagrams(html: string): number {
  if (!MAY_HOLD_DIAGRAM.test(html)) return 0;
  const template = document.createElement("template");
  template.innerHTML = html;
  return undrawnDiagramFigures(template.content).length;
}

/** A Word or PDF file carries every diagram the page shows. A file made
 * before the page has drawn a diagram (it draws them a moment after content
 * arrives) draws it here first. `leftOut` counts the diagrams that could not
 * be drawn, so the file's warning can say so. */
export async function drawDiagramsForFile(html: string): Promise<{ html: string; leftOut: number }> {
  let drawn = html;
  try {
    if (hasUnrenderedDocumentDiagram(html)) drawn = (await hydrateDocumentDiagramFigures(html))?.html ?? html;
  } catch {
    drawn = html;
  }
  return { html: drawn, leftOut: countUndrawnDiagrams(drawn) };
}

/** What the person is told when diagrams could not be put in a file. */
export function diagramsLeftOutWarning(count: number, file: string): string[] {
  if (count <= 0) return [];
  return [
    count === 1
      ? `1 diagram could not be drawn, so it was left out of the ${file}.`
      : `${count} diagrams could not be drawn, so they were left out of the ${file}.`,
  ];
}

/** The page as a file carries it: a diagram that is not drawn (waiting, or
 * failed) shows the editor's placeholder or notice on the page, and that is
 * not part of the document, so the figure is left out. The file's warning
 * (diagramsLeftOutWarning) tells the person. */
export function withoutUndrawnDiagrams(html: string): string {
  if (!MAY_HOLD_DIAGRAM.test(html)) return html;
  const template = document.createElement("template");
  template.innerHTML = html;
  const undrawn = undrawnDiagramFigures(template.content);
  if (!undrawn.length) return html;
  undrawn.forEach((figure) => figure.remove());
  return template.innerHTML;
}

/** The fence a text file gives a diagram figure's source: the language it
 * came with, or what its kind reads as in chat. */
function fenceLanguage(figure: Element): string {
  const language = figure.getAttribute("data-diagram-language");
  if (language !== null) return language;
  return figure.getAttribute("data-diagram-kind") === "structure" ? "aperture-diagram" : "mermaid";
}

/** The page for a text file (Markdown, plain text): every diagram figure
 * with a source, drawn or not, becomes its source in a fenced block, so the
 * file opens as the same diagram and a fence that was never a diagram stays
 * code. A figure with only a picture (older drafts) has no words to carry and
 * is left out, as every picture is from a text file. */
export function diagramsAsFencedText(html: string): string {
  if (!MAY_HOLD_DIAGRAM.test(html)) return html;
  const template = document.createElement("template");
  template.innerHTML = html;
  template.content.querySelectorAll(DIAGRAM_FIGURES).forEach((figure) => {
    const source = figureSource(figure as HTMLElement);
    if (!source.trim()) {
      figure.remove();
      return;
    }
    // A fence longer than any run of backticks in the source, so the source
    // can never close it early.
    const longest = Math.max(2, longestRun(source, "`"));
    const fence = "`".repeat(longest + 1);
    const block = document.createElement("p");
    block.textContent = `${fence}${fenceLanguage(figure)}\n${withoutTrailing(source, "\n")}\n${fence}`;
    figure.replaceWith(block);
  });
  return template.innerHTML;
}
