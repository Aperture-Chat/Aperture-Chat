import type { SelectionRect } from "./selectionToolbarPlacement";

/** The passage of a reply that is selected on screen, if there is one. */
export type ReplyPassage = { text: string; rect: SelectionRect };

const REPLY = ".message-rendered-response";
/** On the page beside the reply's words, but not part of them. */
export const NOT_WORDS = "button, .md-cite-marker, [aria-hidden='true'], style, script";
const EDITING = "[contenteditable='true'], textarea, input";
const LINE = "p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, tr, dt, dd, figcaption, div";

function elementOf(node: Node): Element | null {
  return node instanceof Element ? node : node.parentElement;
}

/** The words in a range, one line per paragraph, list item, or table row. */
export function wordsIn(range: Range, skip = NOT_WORDS): string {
  const root = elementOf(range.commonAncestorContainer)!;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let text = "";
  let last: Element | null = null;
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const parent = node.parentElement!;
    if (!range.intersectsNode(node) || parent.closest(skip)) continue;
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : node.length;
    const words = node.data.slice(start, end);
    if (!words) continue;
    if (last) text += between(last, parent);
    text += words;
    last = parent;
  }
  return text.trim();
}

function between(last: Element, next: Element): string {
  if (last.closest(LINE) !== next.closest(LINE)) return "\n";
  return last.closest("td, th") === next.closest("td, th") ? "" : "\t";
}

/** The part of a selection inside the reply it starts in, or null when it
 * takes in words beyond that reply. A triple click ends at the start of the
 * next message without taking any of its words, and still counts. */
function withinOneReply(range: Range): Range | null {
  const reply = elementOf(range.startContainer)?.closest(REPLY);
  if (!reply) return null;
  if (reply.contains(range.endContainer)) return range;
  const inside = range.cloneRange();
  inside.setEnd(reply, reply.childNodes.length);
  const beyond = range.cloneRange();
  beyond.setStart(reply, reply.childNodes.length);
  return wordsIn(beyond) ? null : inside;
}

/** What is selected for reading under `root`, not for editing. */
function readingRange(root: HTMLElement, selection: Selection | null): Range | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  const isEditing = Boolean(elementOf(range.startContainer)?.closest(EDITING));
  return root.contains(range.startContainer) && !isEditing ? range : null;
}

export function selectedPassage(root: HTMLElement, selection: Selection | null): ReplyPassage | null {
  const selected = readingRange(root, selection);
  const range = selected && withinOneReply(selected);
  const text = range ? wordsIn(range) : "";
  if (!range || !text) return null;
  // Not every place this runs can measure text; the button then sits at the top.
  const rect = range.getBoundingClientRect?.() ?? { top: 0, bottom: 0, left: 0, right: 0 };
  return { text, rect: { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right } };
}
