/**
 * Keeps the person's selection (or caret) on the same words while the page's
 * HTML is replaced by a layout change: a diagram drawn, pages rebalanced.
 * Those change no words, only what surrounds them, so the place is counted in
 * the page's own words. A diagram figure's placeholder or caption and a
 * generated page label are not the person's words: drawing a diagram changes
 * them, so they are not counted.
 */

const NOT_PAGE_WORDS = "figure[data-diagram-source], .document-page-label";

export type PageSelection = { start: number; end: number };

function pageWords(root: HTMLElement): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement?.closest(NOT_PAGE_WORDS) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  const words: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) words.push(node as Text);
  return words;
}

/** Characters of the page's words before a boundary point. */
function wordsBefore(words: Text[], container: Node, offset: number): number {
  const point = document.createRange();
  point.setStart(container, offset);
  let count = 0;
  for (const text of words) {
    if (text === container) return count + offset;
    if (point.comparePoint(text, 0) >= 0) return count;
    count += text.length;
  }
  return count;
}

/** Where the selection is, in the page's words; null when it is not on the page. */
export function rememberPageSelection(root: HTMLElement): PageSelection | null {
  const selection = window.getSelection?.();
  if (!selection || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  const words = pageWords(root);
  return {
    start: wordsBefore(words, range.startContainer, range.startOffset),
    end: wordsBefore(words, range.endContainer, range.endOffset),
  };
}

/** The text node and offset `count` characters into the page's words. A start
 * at the end of one text belongs at the start of the next, an end does not. */
function pointAt(words: Text[], count: number, isStart: boolean): [Text, number] | null {
  let remaining = count;
  for (const text of words) {
    const inside = isStart ? remaining < text.length : remaining <= text.length;
    if (inside) return [text, remaining];
    remaining -= text.length;
  }
  const last = words[words.length - 1];
  return last ? [last, last.length] : null;
}

/** Puts a remembered selection back on the same words of the new page. */
export function restorePageSelection(root: HTMLElement, saved: PageSelection | null) {
  const selection = window.getSelection?.();
  if (!saved || !selection) return;
  const words = pageWords(root);
  const start = pointAt(words, saved.start, saved.start < saved.end);
  const end = pointAt(words, saved.end, false);
  if (!start || !end) return;
  const range = document.createRange();
  range.setStart(...start);
  range.setEnd(...end);
  selection.removeAllRanges();
  selection.addRange(range);
}
