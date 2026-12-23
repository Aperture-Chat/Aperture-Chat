/**
 * Range utilities shared by the Drafts document editor: painting ranges with
 * the CSS Custom Highlight API (AI edit target, find matches), and saving the
 * caret as a text offset so undo/redo can put it back after the editor HTML
 * is replaced wholesale.
 */

type HighlightCtor = new (...ranges: Range[]) => Highlight;

function highlightRegistry(): HighlightRegistry | null {
  if (typeof CSS === "undefined" || !("highlights" in CSS)) return null;
  const Ctor = (globalThis as { Highlight?: HighlightCtor }).Highlight;
  return Ctor ? CSS.highlights : null;
}

/** Paints `ranges` under `name` (styled with `::highlight(name)`), or clears
 * the name when there is nothing to paint. Silently does nothing in browsers
 * without the API: the painting is a visual aid, never the source of truth. */
export function paintRanges(name: string, ranges: Range[]) {
  const registry = highlightRegistry();
  if (!registry) return;
  const live = ranges.filter((range) => !range.collapsed);
  if (!live.length) {
    registry.delete(name);
    return;
  }
  const Ctor = (globalThis as unknown as { Highlight: HighlightCtor }).Highlight;
  registry.set(name, new Ctor(...live));
}

export function clearPaint(name: string) {
  highlightRegistry()?.delete(name);
}

/** Characters of text between the start of `root` and the caret (the start of
 * the current selection), or null when the selection is outside `root`. */
export function caretTextOffset(root: HTMLElement): number | null {
  const selection = window.getSelection?.();
  if (!selection || selection.rangeCount === 0) return null;
  return rangeTextOffset(root, selection.getRangeAt(0));
}

/** How many characters of `root`'s text come before where `range` starts. */
function rangeTextOffset(root: HTMLElement, range: Range): number | null {
  if (!root.contains(range.startContainer)) return null;
  try {
    const probe = document.createRange();
    probe.selectNodeContents(root);
    probe.setEnd(range.startContainer, range.startOffset);
    return probe.toString().length;
  } catch {
    return null;
  }
}

/** A place in the editor that outlives its nodes. When the page draws again
 * the editor's nodes are replaced. A live range does not survive that: the
 * browser moves its ends up to the editor itself, which reads as the top of
 * the page. So the place is kept as the node and offset it was taken at, and
 * as a count of characters into the words it was taken from. */
export type EditorPlace = { node: Node; offset: number; textOffset: number; text: string };

export function rememberEditorPlace(root: HTMLElement, range: Range): EditorPlace | null {
  const textOffset = rangeTextOffset(root, range);
  if (textOffset === null) return null;
  return { node: range.startContainer, offset: range.startOffset, textOffset, text: root.textContent ?? "" };
}

/** Puts the caret back at a remembered place: in its own node while that node
 * is still in the editor, failing that at the same character of the same
 * words. When the words have changed the place is not guessed at, and the
 * caller's own position stands. Returns whether the caret was placed. */
export function restoreEditorPlace(root: HTMLElement, place: EditorPlace | null): boolean {
  const selection = window.getSelection?.();
  if (!place || !selection) return false;
  if (place.node.isConnected && root.contains(place.node)) {
    // A new range starts and ends at the same point once its start is set.
    const range = document.createRange();
    range.setStart(place.node, Math.min(place.offset, deepestOffset(place.node)));
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
  }
  if ((root.textContent ?? "") !== place.text) return false;
  placeCaretAtTextOffset(root, place.textOffset);
  return true;
}

const WORD_BLOCKS = "p, h1, h2, h3, h4, h5, h6, li, blockquote, td, th";

/** Where a picture goes for a caret at `caret`: after the paragraph, list item
 * or cell it is in, so no word is cut in two. A caret before the first word
 * stays there, and the picture comes first. */
export function placeForPicture(root: HTMLElement, caret: Range): Range {
  const place = caret.cloneRange();
  const at = caret.startContainer;
  const block = (at instanceof Element ? at : at.parentElement)?.closest(WORD_BLOCKS);
  if (!block || !root.contains(block)) return place;
  place.setStart(block, 0);
  const startsBlock = !place.toString().trim();
  place.selectNodeContents(block);
  place.collapse(startsBlock);
  return place;
}

/** The last offset a range may have in `node`: characters in text, children otherwise. */
function deepestOffset(node: Node): number {
  return node instanceof CharacterData ? node.length : node.childNodes.length;
}

/** Puts a collapsed caret `offset` characters into `root`'s text. */
export function placeCaretAtTextOffset(root: HTMLElement, offset: number) {
  const selection = window.getSelection?.();
  if (!selection) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let remaining = Math.max(0, offset);
  let node = walker.nextNode();
  let last: Node | null = null;
  while (node) {
    const length = node.textContent?.length ?? 0;
    if (remaining <= length) {
      const range = document.createRange();
      range.setStart(node, remaining);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
      return;
    }
    remaining -= length;
    last = node;
    node = walker.nextNode();
  }
  const range = document.createRange();
  if (last) range.setStart(last, last.textContent?.length ?? 0);
  else range.selectNodeContents(root);
  range.collapse(!last);
  selection.removeAllRanges();
  selection.addRange(range);
}

/** A viewport rectangle for a range. A collapsed caret in an empty block has
 * no client rect of its own, so its block stands in for it. */
export function rangeViewportRect(range: Range | null) {
  if (!range || typeof range.getBoundingClientRect !== "function") return null;
  // A triple-click selection ends at offset 0 of the next block, which adds
  // an empty rect on the following line; only rects with width count.
  const rects = typeof range.getClientRects === "function" ? Array.from(range.getClientRects()) : [];
  const inked = rects.filter((item) => item.width > 1);
  if (inked.length) {
    return {
      top: Math.min(...inked.map((item) => item.top)),
      bottom: Math.max(...inked.map((item) => item.bottom)),
      left: Math.min(...inked.map((item) => item.left)),
      right: Math.max(...inked.map((item) => item.right)),
    };
  }
  let rect = range.getBoundingClientRect();
  if (!rect.width && !rect.height && rects.length) rect = rects[rects.length - 1];
  if (!rect.width && !rect.height) {
    const node = range.startContainer;
    const element = node instanceof Element ? node : node.parentElement;
    const child = element?.childNodes[range.startOffset];
    const target = child instanceof Element ? child : element;
    if (target) rect = target.getBoundingClientRect();
  }
  return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
}

/** The top-level block (a direct child of the editor or of one of its page
 * sections) that holds `node`. */
export function topLevelEditorBlock(node: Node, editor: HTMLElement): HTMLElement | null {
  let element: HTMLElement | null = node instanceof HTMLElement ? node : node.parentElement;
  while (element && element !== editor) {
    const parent: HTMLElement | null = element.parentElement;
    if (parent === editor || (parent?.matches("section.document-page") && parent.parentElement === editor)) {
      return element;
    }
    element = parent;
  }
  return null;
}

/** A collapsed range at the very end of the editor's last block. */
export function endOfEditorRange(editor: HTMLElement) {
  const pages = editor.querySelectorAll<HTMLElement>(":scope > section.document-page");
  const container = pages.length ? pages[pages.length - 1] : editor;
  const last = container.lastElementChild ?? container;
  const range = document.createRange();
  range.selectNodeContents(last);
  range.collapse(false);
  return range;
}

/** The character right before a collapsed range inside its block, or "". */
export function characterBeforeRange(range: Range, block: HTMLElement | null) {
  if (!block) return "";
  try {
    const probe = document.createRange();
    probe.selectNodeContents(block);
    probe.setEnd(range.startContainer, range.startOffset);
    return probe.toString().slice(-1);
  } catch {
    return "";
  }
}
