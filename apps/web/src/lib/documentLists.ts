/**
 * A document's lists as a reader sees them.
 *
 * The editor keeps a sub-list inside its item (`<li>a<ul>…</ul></li>`) or, after
 * Tab, beside it (`<ul><li>a</li><ul>…</ul></ul>`), and both look the same on
 * the page. Everything that reads a document's lists (Word, Markdown) goes
 * through here, so a sub-list is never missed because of where it sits.
 */

const SUB_LIST_INDENT = "2.5em";

export type ListElement = HTMLUListElement | HTMLOListElement;

export function isListElement(node: Node | null | undefined): node is ListElement {
  return node instanceof HTMLElement && (node.tagName === "UL" || node.tagName === "OL");
}

const isListItem = (node: Node | null | undefined): node is HTMLLIElement =>
  node instanceof HTMLElement && node.tagName === "LI";

/** Moves whatever sits beside a list's items into the item above it. With no
 * item above, it goes in front of the list (a sub-list keeps its indent). */
export function tidyLists(root: ParentNode) {
  root.querySelectorAll<HTMLElement>("ul, ol").forEach((list) => {
    let item: HTMLLIElement | null = null;
    for (const child of Array.from(list.childNodes)) {
      if (isListItem(child)) {
        item = child;
      } else if (!(child instanceof HTMLElement) && !child.textContent?.trim()) {
        child.remove();
      } else if (item) {
        item.append(child);
      } else {
        if (isListElement(child)) child.style.marginLeft ||= SUB_LIST_INDENT;
        list.before(child);
      }
    }
  });
}

/** The same for a document held as HTML. */
export function withTidyLists(html: string): string {
  if (!/<[uo]l\b/i.test(html)) return html;
  const template = document.createElement("template");
  template.innerHTML = html;
  tidyLists(template.content);
  return template.innerHTML;
}

/** The number a numbered list opens with. */
export function listStart(list: HTMLElement): number {
  const start = Number.parseInt(list.getAttribute("start") ?? "", 10);
  return Number.isFinite(start) ? start : 1;
}

export type NumberedItem = {
  item: HTMLLIElement;
  number: number;
  /** The writer set this number by hand, out of the list's own count. */
  renumbered: boolean;
};

/** Each item of a list with the number the page shows beside it. */
export function numberedItems(list: HTMLElement): NumberedItem[] {
  let next = listStart(list);
  return Array.from(list.children)
    .filter(isListItem)
    .map((item) => {
      const value = Number.parseInt(item.getAttribute("value") ?? "", 10);
      const number = Number.isFinite(value) ? value : next;
      const renumbered = number !== next;
      next = number + 1;
      return { item, number, renumbered };
    });
}

/** The document with each numbered item marked with the number the page
 * shows, for a reader that sees tags and not lists. */
export function withItemNumbers(html: string): string {
  if (!/<ol\b/i.test(html)) return html;
  const template = document.createElement("template");
  template.innerHTML = html;
  template.content.querySelectorAll("ol").forEach((list) =>
    numberedItems(list).forEach(({ item, number }) => item.setAttribute("data-number", String(number))),
  );
  return template.innerHTML;
}
