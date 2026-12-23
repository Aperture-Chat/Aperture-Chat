/** Word's own list numbering for the .docx export. Each numbered list has a
 * definition of its own, so it counts from its own first number and nothing
 * in another list (a sub-list, say) can move its count. Bullets share one. */

export type ListMarker = "bullet" | "decimal" | "lowerLetter" | "upperLetter" | "lowerRoman" | "upperRoman";

/** One run of numbers. Two list items share a list by sharing this object. */
export type DocxList = { marker: ListMarker; start: number };

const MAX_LEVEL = 8;
const LEVELS = Array.from({ length: MAX_LEVEL + 1 }, (_, level) => level);
const BULLETS = ["\u2022", "\u25e6", "\u25aa"];
/** 0.33in a level, the page's own indent for a list. */
const LEVEL_INDENT_TWIPS = 480;
const HANGING_TWIPS = 360;

export const DOCX_LIST_STYLE = "ListParagraph";

export const listLevel = (depth: number) => Math.min(depth, MAX_LEVEL);

const TYPE_MARKERS: Record<string, ListMarker> = {
  a: "lowerLetter",
  A: "upperLetter",
  i: "lowerRoman",
  I: "upperRoman",
  "1": "decimal",
  "lower-alpha": "lowerLetter",
  "lower-latin": "lowerLetter",
  "upper-alpha": "upperLetter",
  "upper-latin": "upperLetter",
  "lower-roman": "lowerRoman",
  "upper-roman": "upperRoman",
  decimal: "decimal",
};

/** The marker the page draws: the list's own choice, or 1. / 1. / a. by how
 * many numbered lists it sits inside (styles.css .document-canvas ol ol ol). */
export function listMarker(list: HTMLElement, numberedAncestors: number): ListMarker {
  if (list.tagName === "UL") return "bullet";
  const chosen = TYPE_MARKERS[list.style.listStyleType] ?? TYPE_MARKERS[list.getAttribute("type") ?? ""];
  return chosen ?? (numberedAncestors >= 2 ? "lowerLetter" : "decimal");
}

/** Where a list paragraph's text starts, for a line that carries no marker. */
export const listTextIndentTwips = (level: number) => LEVEL_INDENT_TWIPS * (level + 1);

function levelXml({ marker, start }: DocxList, level: number) {
  const bullet = marker === "bullet";
  const text = bullet ? BULLETS[level % BULLETS.length] : `%${level + 1}.`;
  const bold = bullet ? "" : "<w:b/>";
  return (
    `<w:lvl w:ilvl="${level}"><w:start w:val="${Math.max(0, start)}"/><w:numFmt w:val="${marker}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/>` +
    `<w:pPr><w:ind w:left="${listTextIndentTwips(level)}" w:hanging="${HANGING_TWIPS}"/></w:pPr>` +
    `<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/>${bold}</w:rPr></w:lvl>`
  );
}

/** Word joins definitions that share a `nsid`, so each gets its own. */
const definitionXml = (list: DocxList, id: number) =>
  `<w:abstractNum w:abstractNumId="${id}"><w:nsid w:val="${(0xa1000000 + id).toString(16).toUpperCase()}"/>` +
  `<w:multiLevelType w:val="hybridMultilevel"/>${LEVELS.map((level) => levelXml(list, level)).join("")}</w:abstractNum>`;

/** The numbering part for the document's lists, and each list's id in it. */
export function docxNumbering(lists: Iterable<DocxList>): { ids: Map<DocxList, number>; xml: string | null } {
  const definitions: DocxList[] = [];
  const ids = new Map<DocxList, number>();
  for (const list of lists) {
    if (ids.has(list)) continue;
    const shared = list.marker === "bullet" ? definitions.findIndex((item) => item.marker === "bullet") : -1;
    ids.set(list, shared < 0 ? definitions.push(list) : shared + 1);
  }
  if (!ids.size) return { ids, xml: null };
  const xml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    definitions.map(definitionXml).join("") +
    definitions.map((_, id) => `<w:num w:numId="${id + 1}"><w:abstractNumId w:val="${id}"/></w:num>`).join("") +
    `</w:numbering>`;
  return { ids, xml };
}
