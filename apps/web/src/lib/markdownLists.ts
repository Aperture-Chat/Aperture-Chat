/**
 * Markdown lists: which item sits inside which, read from how far each line
 * is indented, and what number each item carries.
 *
 * A list block holds its items in reading order. `depths` says how many lists
 * each item is inside of, and is left out when every item is at the top. A
 * numbered block always holds one unbroken count, so `start` plus the item's
 * place is its number.
 */
export type MarkdownList =
  | { kind: "list"; ordered: false; items: string[]; depths?: number[] }
  | { kind: "list"; ordered: true; start: number; items: string[]; depths?: number[] };

export type ListItemLine = { indent: number; text: string; ordered: false } | { indent: number; text: string; ordered: true; start: number };

const TAB_WIDTH = 4;
/** People and models indent a sub-item by two, three, or four spaces, or a
 * tab. One space is an item a little out of line. */
const SUB_ITEM_INDENT = 2;

/** How far a line is indented, in columns. */
export function indentWidth(line: string): number {
  let width = 0;
  for (const char of line) {
    if (char === "\t") width += TAB_WIDTH - (width % TAB_WIDTH);
    else if (char === " ") width += 1;
    else break;
  }
  return width;
}

/** A list still open at some indent: its kind and the number it would give
 * its next item. */
type OpenList = { indent: number; ordered: boolean; next: number };

const openedBy = (item: ListItemLine): OpenList => ({ indent: item.indent, ordered: item.ordered, next: item.ordered ? item.start : 0 });

/** Finds the list an item belongs to among the open ones, closing deeper
 * lists and opening a new one where its indent or its kind asks for it. */
function placeItem(open: OpenList[], item: ListItemLine): { depth: number; number: number } {
  while (open.length && open.at(-1)!.indent > item.indent + SUB_ITEM_INDENT - 1) open.pop();
  const level = open.at(-1);
  if (!level || item.indent >= level.indent + SUB_ITEM_INDENT) open.push(openedBy(item));
  else if (level.ordered !== item.ordered) open[open.length - 1] = openedBy(item);
  return { depth: open.length - 1, number: open.at(-1)!.next++ };
}

/** Adds list items to `blocks` as they are read. Items join the list block
 * at the end of `blocks` when they carry on its count. */
export function markdownListReader(blocks: { kind: string }[]) {
  let open: OpenList[] = [];
  let last: MarkdownList | null = null;

  return (item: ListItemLine) => {
    // Anything but a list since the last item closes every open list.
    if (blocks.at(-1) !== last) {
      open = [];
      last = null;
    }
    const { depth, number } = placeItem(open, item);
    if (!last || !carriesOn(last, item.ordered, depth, number)) {
      last = item.ordered ? { kind: "list", ordered: true, start: number, items: [] } : { kind: "list", ordered: false, items: [] };
      blocks.push(last);
    }
    last.items.push(item.text);
    if (depth || last.depths) {
      last.depths ??= last.items.slice(1).map(() => 0);
      last.depths.push(depth);
    }
  };
}

const depthAt = (list: MarkdownList, index: number) => list.depths?.[index] ?? 0;

function carriesOn(list: MarkdownList, ordered: boolean, depth: number, number: number) {
  if (!list.ordered || !ordered) return list.ordered === ordered;
  return depthAt(list, list.items.length - 1) === depth && list.start + list.items.length === number;
}

type PlacedItem = { ordered: boolean; number: number; depth: number; text: string };

const placedItems = (list: MarkdownList): PlacedItem[] =>
  list.items.map((text, index) => ({
    ordered: list.ordered,
    number: list.ordered ? list.start + index : 0,
    depth: depthAt(list, index),
    text,
  }));

/** The list blocks that follow each other from `from` on. */
export function listRun(blocks: readonly { kind: string }[], from: number): MarkdownList[] {
  const end = blocks.findIndex((block, index) => index >= from && block.kind !== "list");
  return blocks.slice(from, end < 0 ? undefined : end) as MarkdownList[];
}

/** List blocks that follow each other, as nested HTML lists. */
export function markdownListsHtml(lists: MarkdownList[], inline: (text: string) => string): string {
  const items = lists.flatMap(placedItems);
  let index = 0;

  const listsAt = (depth: number): string => {
    let html = "";
    while (index < items.length && items[index].depth >= depth) html += oneList(items[index].depth);
    return html;
  };
  /** One list, up to an item that belongs outside it or starts another. */
  const oneList = (depth: number): string => {
    const { ordered, number } = items[index];
    const tag = ordered ? "ol" : "ul";
    let rows = "";
    for (let count = 0; belongs(items[index], depth, ordered, number + count); count += 1) {
      const text = inline(items[index].text);
      index += 1;
      rows += `<li>${text}${listsAt(depth + 1)}</li>`;
    }
    return `<${tag}${ordered && number !== 1 ? ` start="${number}"` : ""}>${rows}</${tag}>`;
  };
  return listsAt(0);
}

function belongs(item: PlacedItem | undefined, depth: number, ordered: boolean, number: number) {
  return Boolean(item && item.depth === depth && item.ordered === ordered && (!ordered || item.number === number));
}
