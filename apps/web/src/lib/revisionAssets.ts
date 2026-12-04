/**
 * Pictures and links during a whole-document AI revision.
 *
 * The model never sees a picture's data or a link's address: each goes to it
 * as a stand-in address under `/api/drafts/preserved-assets/` and is put back
 * when the answer comes in. No server route answers a stand-in, so one that is
 * left in the document is a broken picture (or a dead link) that neither the
 * Word nor the PDF export can carry. Putting them back is therefore one
 * decision: a stand-in that names a protected picture becomes that picture
 * wherever it appears, one that names a protected link becomes that link, and
 * any other stand-in leaves the document (a picture is removed, a link keeps
 * its words).
 */

export const REVISION_ASSET_PREFIX = "/api/drafts/preserved-assets/";

export type RevisionAsset = {
  /** A picture's address, a link's address, or a whole block the editor
   * draws itself (a chart), which goes to the model as a picture. */
  kind: "image" | "link" | "block";
  token: string;
  value: string;
};

/** Records `value` and returns the stand-in the model sees instead. */
export function protectRevisionAsset(kind: RevisionAsset["kind"], value: string, assets: RevisionAsset[]): string {
  const token = `${REVISION_ASSET_PREFIX}${kind}-${assets.length + 1}`;
  assets.push({ kind, token, value });
  return token;
}

/** A block (a chart, a figure of several pictures) as the model sees it: a
 * picture with its caption, whose stand-in brings the whole block back. */
export function protectedBlockMarkdown(block: Element, assets: RevisionAsset[]): string {
  const words = block.querySelector("figcaption")?.textContent || block.querySelector("img")?.getAttribute("alt") || "";
  const caption = words.replace(/[\s"[\]]+/g, " ").trim() || (block.querySelector("img") ? "Pictures" : "Chart");
  return `![${caption}](${protectRevisionAsset("block", block.outerHTML, assets)} "${caption}")`;
}

/** True for any address in the stand-in space, known or not. */
export function isRevisionStandIn(address: string): boolean {
  return address.trim().toLowerCase().startsWith(REVISION_ASSET_PREFIX);
}

const REMOVABLE: Record<RevisionAsset["kind"], string> = {
  image: "(?:images?|pictures?|photos?|graphics?)",
  block: "(?:images?|pictures?|photos?|graphics?|charts?)",
  link: "(?:links?|hyperlinks?|urls?)",
};

/** Whether the person asked for pictures (or charts, or links) to be taken out. */
export function revisionRequestAllowsAssetRemoval(request: string, kind: RevisionAsset["kind"]): boolean {
  const normalized = request.toLowerCase().replace(/\s+/g, " ");
  const target = REMOVABLE[kind];
  const action = "(?:remove|delete|strip|drop|omit|unlink)";
  return new RegExp(`\\b${action}\\b.{0,60}\\b${target}\\b|\\b${target}\\b.{0,60}\\b${action}\\b`).test(normalized);
}

export type RestoredRevision = {
  html: string;
  /** Protected items that did not come back and the request did not ask to
   * remove. */
  missing: RevisionAsset[];
};

type Lookup = {
  byToken: Map<string, RevisionAsset>;
  back: Set<RevisionAsset>;
  /** The last block put back after each line, so the next goes after it. */
  after: Map<Element, ChildNode>;
};

/** The protected item a stand-in address names, or null when it names none. */
function standInAsset(address: string, lookup: Lookup): RevisionAsset | null {
  return lookup.byToken.get(address.trim()) ?? null;
}

/** A picture that leaves the document takes with it what only held it: a
 * link (and any wrapper) around nothing else, and a picture frame left with
 * only its caption (a diagram's frame stays: it is drawn again from its
 * source). The draft sanitizer removes an unsafe picture the same way. */
export function removePicture(image: Element) {
  const frame = image.closest("figure");
  removeWithEmptyHolders(image);
  if (frame && isEmptyPictureFrame(frame)) frame.remove();
}

/** Inline wrappers a picture can sit in (a link, a span, emphasis). */
const PICTURE_HOLDERS = new Set(["A", "SPAN", "STRONG", "EM", "B", "I", "U", "S", "MARK", "SMALL", "SUB", "SUP", "CODE"]);

/** True when nothing is left in the element but blank space: no words and
 * no element (a fill-in line is an empty span, and it stays). */
function holdsNothing(element: Element): boolean {
  return Array.from(element.childNodes).every((node) => node.nodeType === Node.TEXT_NODE && !node.textContent?.trim());
}

/** Removes `node` and each wrapper around it that is left holding nothing. */
export function removeWithEmptyHolders(node: Element) {
  let holder: Element | null = node.parentElement;
  node.remove();
  while (holder && PICTURE_HOLDERS.has(holder.tagName) && holdsNothing(holder)) {
    const outer: Element | null = holder.parentElement;
    holder.remove();
    holder = outer;
  }
}

/** A frame with no picture left, only (at most) its caption; a diagram's
 * frame is never empty. */
export function isEmptyPictureFrame(frame: Element): boolean {
  if (frame.querySelector("img") || frame.hasAttribute("data-diagram-source")) return false;
  return Array.from(frame.children).every((child) => child.tagName === "FIGCAPTION");
}

/** Elements that hold only a line of text; a block cannot stand in one. */
const LINE_OF_TEXT = new Set(["P", "A", "SPAN", "STRONG", "EM", "B", "I", "U", "S", "CODE", "MARK", "SMALL", "SUB", "SUP", "H1", "H2", "H3", "H4", "H5", "H6"]);

/** The outermost line of text around `node` (a paragraph, a link in it), or
 * null when `node` stands where a block may (in a list item, a table cell). */
function outermostLine(node: Element): Element | null {
  let outer: Element | null = null;
  for (let parent = node.parentElement; parent && LINE_OF_TEXT.has(parent.tagName); parent = parent.parentElement) outer = parent;
  return outer;
}

/** A block comes back whole where a block can stand: in place of the picture
 * frame that stood in for it, or, when the model put its stand-in inside a
 * sentence or a link, after that paragraph (after the blocks already put
 * there, so they keep their order), which keeps its words. Returns that
 * paragraph, or null. */
function restoreBlock(image: Element, html: string, lookup: Lookup): Element | null {
  const holder = image.ownerDocument.createElement("template");
  holder.innerHTML = html;
  const frame = image.closest("figure");
  const line = frame ? null : outermostLine(image);
  if (!line) {
    (frame ?? image).replaceWith(holder.content);
    return null;
  }
  const last = holder.content.lastChild;
  (lookup.after.get(line) ?? line).after(holder.content);
  if (last) lookup.after.set(line, last);
  removeWithEmptyHolders(image);
  return line;
}

/** Puts one stand-in picture back (or takes it out); returns the paragraph a
 * block left, if any. */
function restorePicture(image: Element, lookup: Lookup): Element | null {
  const address = image.getAttribute("src") ?? "";
  if (!isRevisionStandIn(address)) return null;
  const asset = standInAsset(address, lookup);
  if (!asset || asset.kind === "link") {
    removePicture(image);
    return null;
  }
  lookup.back.add(asset);
  if (asset.kind === "block") return restoreBlock(image, asset.value, lookup);
  image.setAttribute("src", asset.value);
  return null;
}

/** Every stand-in picture put back; a paragraph a block left empty goes. */
function restorePictures(root: DocumentFragment, lookup: Lookup) {
  const lines = new Set<Element>();
  root.querySelectorAll("img[src]").forEach((image) => {
    const line = restorePicture(image, lookup);
    if (line) lines.add(line);
  });
  lines.forEach((line) => {
    if (holdsNothing(line)) line.remove();
  });
}

function restoreLinks(root: DocumentFragment, lookup: Lookup) {
  root.querySelectorAll("a[href]").forEach((link) => {
    const address = link.getAttribute("href") ?? "";
    if (!isRevisionStandIn(address)) return;
    const asset = standInAsset(address, lookup);
    if (asset?.kind !== "link") {
      link.replaceWith(...Array.from(link.childNodes));
      return;
    }
    lookup.back.add(asset);
    link.setAttribute("href", asset.value);
  });
}

const STAND_IN = REVISION_ASSET_PREFIX.replace(/[/-]/g, "\\$&");
/** A stand-in the model wrote as text: markdown the page did not read as a
 * picture or a link (`![alt](stand-in ...)`, `[words](stand-in ...)`, with
 * any title), the tag that holds it in raw HTML (which the page shows as
 * words), or the bare address with whatever query or fragment follows it. */
const STAND_IN_TEXT = new RegExp(
  [
    `(!?)\\[([^\\]\\n]*)\\]\\(\\s*${STAND_IN}[^()\\n]*(?:\\([^()\\n]*\\)[^()\\n]*)?\\)`,
    `<[^<>]*${STAND_IN}[^<>]*>`,
    `${STAND_IN}[^\\s<>"'()[\\]]*`,
  ].join("|"),
  "gi",
);

/** What is left of a stand-in written as text: a link's words, else nothing. */
function standInTextLeft(_match: string, picture?: string, words?: string): string {
  return words !== undefined && !picture ? words : "";
}

/** Takes every stand-in written as words out of the text. */
function removeStandInText(root: DocumentFragment) {
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? "";
    const cleaned = text.replace(STAND_IN_TEXT, standInTextLeft);
    if (cleaned !== text) node.textContent = cleaned;
  }
}

/** The revised HTML with every stand-in put back or taken out, and which
 * protected items the model lost. */
export function restoreRevisionAssets(html: string, assets: readonly RevisionAsset[], request: string): RestoredRevision {
  if (typeof document === "undefined") return { html, missing: [] };
  const template = document.createElement("template");
  template.innerHTML = html;
  const lookup: Lookup = { byToken: new Map(assets.map((asset) => [asset.token, asset])), back: new Set(), after: new Map() };
  // Links first: a link the model put around a chart is back before the
  // chart leaves the line (and the link, which then holds nothing).
  restoreLinks(template.content, lookup);
  restorePictures(template.content, lookup);
  removeStandInText(template.content);
  const missing = assets.filter((asset) => !lookup.back.has(asset) && !revisionRequestAllowsAssetRemoval(request, asset.kind));
  return { html: template.innerHTML, missing };
}
