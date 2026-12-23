/** What Word puts on the clipboard that a browser does not understand: a list
 * is paragraphs that only name their list ("mso-list:l0 level2 lfo1"), with
 * the marker typed inside each, and a picture is the address of a file on the
 * computer it was copied on. */

type ListType = "a" | "A" | "i" | "I" | "1";
type Marker = { ordered: false } | { ordered: true; type: ListType; number: number };
type OpenList = { element: HTMLElement; level: number; list: string; type: ListType | null; next: number };

const WORD_ITEM = /mso-list:\s*(l\d+)\s+level(\d+)/i;
const WORD_FORMATS: Record<string, ListType> = { "alpha-lower": "a", "alpha-upper": "A", "roman-lower": "i", "roman-upper": "I" };

/** The way each level of each list counts, from Word's own list styles. */
function wordNumbering(html: string): Map<string, ListType> {
  const types = new Map<string, ListType>();
  for (const [, list, level, rules] of html.matchAll(/@list\s+(l\d+):level(\d+)\b[^{]*\{([^}]*)\}/gi)) {
    const format = /mso-level-number-format:\s*([\w-]+)/i.exec(rules)?.[1].toLowerCase() ?? "";
    types.set(`${list.toLowerCase()}:${level}`, WORD_FORMATS[format] ?? "1");
  }
  return types;
}

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };

function romanNumber(text: string): number {
  const values = [...text.toLowerCase()].map((letter) => ROMAN[letter]);
  return values.reduce((sum, value, index) => sum + (value < (values[index + 1] ?? 0) ? -value : value), 0);
}

/** a, b … z, then aa, bb … as Word counts. */
const letterNumber = (text: string) => (text.length - 1) * 26 + text.toLowerCase().charCodeAt(0) - 96;

const inCase = (type: "a" | "i", text: string) => (text === text.toUpperCase() ? (type.toUpperCase() as "A" | "I") : type);

/** Letters or Roman numerals, when Word did not say: more than one letter, or
 * a list that opens at "i", counts in Roman numerals. */
function guessedType(text: string, first: boolean): ListType {
  if (/^\d+$/.test(text)) return "1";
  const roman = /^[ivxlcdm]+$/i.test(text) && (text.length > 1 || (first && /^i$/i.test(text)));
  return inCase(roman ? "i" : "a", text);
}

/** What a typed marker says, or null when no list could show it ("1.1"). */
function readMarker(typed: string, told: ListType | undefined, current: ListType | null): Marker | null {
  if (!/[a-z0-9]/i.test(typed) || typed === "o") return { ordered: false };
  const text = /^\(?(\d{1,4}|[a-z]{1,6})[.)]?\)?$/i.exec(typed)?.[1];
  if (!text) return null;
  const type = told ?? current ?? guessedType(text, true);
  const number = numberIn(type, text);
  return number === null ? null : { ordered: true, type, number };
}

/** The number a marker stands for in its way of counting; null when it is not
 * one of them. */
function numberIn(type: ListType, text: string): number | null {
  if (type === "1") return /^\d+$/.test(text) ? Number(text) : null;
  if (type === "i" || type === "I") return /^[ivxlcdm]+$/i.test(text) ? romanNumber(text) : null;
  return /^([a-z])\1*$/i.test(text) ? letterNumber(text) : null;
}

const isBlank = (node: Node) => node.nodeType === Node.COMMENT_NODE || (node.nodeType === Node.TEXT_NODE && !node.textContent?.trim());

function elementBefore(node: Node): Node | null {
  let before = node.previousSibling;
  while (before && isBlank(before)) before = before.previousSibling;
  return before;
}

/** An empty list that counts from the marker's number in its way. */
function listFrom(marker: Marker): HTMLElement {
  const element = document.createElement(marker.ordered ? "ol" : "ul");
  if (marker.ordered && marker.type !== "1") element.setAttribute("type", marker.type);
  if (marker.ordered && marker.number !== 1) element.setAttribute("start", String(marker.number));
  return element;
}

class WordLists {
  private open: OpenList[] = [];

  constructor(private readonly types: Map<string, ListType>) {}

  /** Turns one of Word's list paragraphs into an item of a real list. */
  take(paragraph: HTMLElement) {
    const [, list, levelText] = WORD_ITEM.exec(paragraph.getAttribute("style") ?? "")!;
    const typed = paragraph.querySelector<HTMLElement>('[style*="mso-list:Ignore" i], [style*="mso-list: Ignore" i]');
    if (!typed) return;
    const level = Number(levelText);
    const text = (typed.textContent ?? "").replace(/\s+/g, " ").trim();
    this.closeTo(paragraph, level, list);
    const top = this.open.at(-1);
    const marker = readMarker(text, this.types.get(`${list.toLowerCase()}:${level}`), top?.level === level ? top.type : null);
    if (!marker || paragraph.tagName !== "P") {
      typed.replaceWith(`${text} `);
      this.open = [];
      return;
    }
    typed.remove();
    this.add(paragraph, marker, level, list);
  }

  /** Closes the lists this paragraph is not in. */
  private closeTo(paragraph: HTMLElement, level: number, list: string) {
    if (this.open.length && elementBefore(paragraph) !== this.open[0].element) this.open = [];
    while (this.open.length && this.open.at(-1)!.level > level) this.open.pop();
    // Another list at the same level starts one of its own.
    if (this.open.at(-1)?.level === level && this.open.at(-1)!.list !== list) this.open.pop();
  }

  private add(paragraph: HTMLElement, marker: Marker, level: number, list: string) {
    const type = marker.ordered ? marker.type : null;
    if (this.open.at(-1)?.level === level && this.open.at(-1)!.type !== type) this.open.pop();
    if (this.open.at(-1)?.level !== level) this.start(paragraph, marker, level, list);
    const top = this.open.at(-1)!;
    const item = document.createElement("li");
    item.append(...Array.from(paragraph.childNodes));
    if (marker.ordered) {
      if (marker.number !== top.next) item.setAttribute("value", String(marker.number));
      top.next = marker.number + 1;
    }
    top.element.append(item);
    paragraph.remove();
  }

  private start(paragraph: HTMLElement, marker: Marker, level: number, list: string) {
    const element = listFrom(marker);
    const parent = this.open.at(-1)?.element.lastElementChild;
    if (parent) parent.append(element);
    else paragraph.before(element);
    this.open.push({ element, level, list, type: marker.ordered ? marker.type : null, next: marker.ordered ? marker.number : 0 });
  }
}

/** The clipboard's HTML with Word's list paragraphs as real lists, each item
 * with the number Word showed. Anything else is left as it is. */
export function withWordLists(html: string): string {
  if (!WORD_ITEM.test(html)) return html;
  const page = new DOMParser().parseFromString(html, "text/html");
  const lists = new WordLists(wordNumbering(html));
  page.body.querySelectorAll<HTMLElement>('p[style*="mso-list"], h1[style*="mso-list"], h2[style*="mso-list"], h3[style*="mso-list"], h4[style*="mso-list"], h5[style*="mso-list"], h6[style*="mso-list"]').forEach((paragraph) => {
    if (WORD_ITEM.test(paragraph.getAttribute("style") ?? "")) lists.take(paragraph);
  });
  return page.body.innerHTML;
}

/** Pictures a person would see, not a web page's invisible counter. */
function visiblePictures(html: string): number {
  const page = new DOMParser().parseFromString(html, "text/html");
  const tiny = (image: Element, side: string) => Number(image.getAttribute(side) ?? 99) <= 2;
  return Array.from(page.querySelectorAll("img")).filter((image) => !tiny(image, "width") && !tiny(image, "height")).length;
}

/** How many of the copied pictures did not come along. */
export function lostPictures(copied: string, pasted: string): number {
  if (!/<img\b/i.test(copied)) return 0;
  return Math.max(0, visiblePictures(copied) - visiblePictures(pasted));
}

/** Said when pictures did not come along, with what to do instead. */
export function lostPicturesText(count: number, words: boolean): string {
  const pictures = count === 1 ? "1 picture" : `${count} pictures`;
  const lead = words ? `The words are pasted, but ${pictures} did not come with them.` : `${pictures} could not be pasted.`;
  return `${lead} Copy ${count === 1 ? "the picture" : "each picture"} by itself, then paste it where it belongs.`;
}
