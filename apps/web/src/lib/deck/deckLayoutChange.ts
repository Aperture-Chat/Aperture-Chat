/** Changing a slide's layout without losing anything on it.
 *
 * Words and pictures move to the new layout's own boxes by role. What the new
 * layout has no box for is set aside on the slide itself (`setAside`): saved
 * with the deck, neither drawn nor exported, and put back as soon as a layout
 * has room for it again. */

import {
  createDeckSlide,
  deckRunsText,
  deckSlidePicture,
  withDeckBlocksRestored,
  withDeckSlidePicture,
  type DeckBullet,
  type DeckRichText,
  type DeckSetAside,
  type DeckSlide,
  type DeckSlideLayout,
} from "./deckModel";

type Columns = { left: DeckBullet[]; right: DeckBullet[] };
type Placed = { fields: Record<string, unknown>; over: Columns };

const NOTHING: Columns = { left: [], right: [] };
const hasWords = (runs: DeckRichText) => deckRunsText(runs).trim().length > 0;

/** Layouts with one line of words under the heading, and its field. */
const LINE_FIELD: Partial<Record<DeckSlideLayout, string>> = {
  title: "subtitle",
  section: "subtitle",
  "big-number": "subtitle",
  closing: "body",
  statement: "body",
  "image-caption": "caption",
  quote: "attribution",
};

/** The slide's words below its heading, column by column. */
function slideColumns(slide: DeckSlide): Columns {
  const written = (list: DeckBullet[]) => list.filter((bullet) => hasWords(bullet.runs));
  if (slide.layout === "two-column") return { left: written(slide.left), right: written(slide.right) };
  if ("bullets" in slide) return { left: written(slide.bullets), right: [] };
  const line = (slide as unknown as Record<string, DeckRichText | undefined>)[LINE_FIELD[slide.layout] ?? ""] ?? [];
  return { left: hasWords(line) ? [{ runs: line, level: 0 }] : [], right: [] };
}

/** Two columns as they were, or one list shared out evenly. */
function inTwoColumns({ left, right }: Columns): Columns {
  if (right.length) return { left, right };
  const middle = Math.ceil(left.length / 2);
  return { left: left.slice(0, middle), right: left.slice(middle) };
}

/** Puts the first line in each field in turn; the rest is over. */
function placedLines(fields: string[], columns: Columns): Placed {
  const lines = [...columns.left, ...columns.right];
  const used = Math.min(fields.length, lines.length);
  return {
    fields: Object.fromEntries(fields.map((field, index) => [field, lines[index]?.runs ?? []])),
    over: { left: columns.left.slice(used), right: columns.right.slice(Math.max(0, used - columns.left.length)) },
  };
}

/** The new layout's own fields, and the words it has no box for. */
function placed(layout: DeckSlideLayout, title: DeckRichText, columns: Columns): Placed {
  const listed = (list: DeckBullet[]) => (list.length ? list : [{ runs: [{ text: "" }], level: 0 as const }]);
  if (layout === "two-column") {
    const { left, right } = inTwoColumns(columns);
    return { fields: { title, left: listed(left), right: listed(right) }, over: NOTHING };
  }
  if (layout === "title-bullets" || layout === "image-bullets") {
    return { fields: { title, bullets: listed([...columns.left, ...columns.right]) }, over: NOTHING };
  }
  // A quote with no words of its own takes the first line.
  if (layout === "quote" && !hasWords(title)) return placedLines(["quote", "attribution"], columns);
  const field = LINE_FIELD[layout];
  const line = placedLines(field ? [field] : [], columns);
  return { fields: { ...line.fields, [layout === "quote" ? "quote" : "title"]: title }, over: line.over };
}

/** What to set aside, named for the layout it came from; nothing when every
 * word and the picture found a place. */
function setAside(slide: DeckSlide, over: Columns, image: DeckSetAside["image"]): { setAside?: DeckSetAside } {
  if (!over.left.length && !over.right.length && !image) return {};
  return {
    setAside: {
      layout: slide.setAside?.layout ?? slide.layout,
      ...(over.left.length ? { left: over.left } : {}),
      ...(over.right.length ? { right: over.right } : {}),
      ...(image ? { image } : {}),
    },
  };
}

/** The background, the text color, and the boxes the author added belong to
 * the slide, not to its layout. */
function ownLook({ notes, added, backgroundId, background, textColor }: DeckSlide): Partial<DeckSlide> {
  const own = { notes, added, backgroundId, background, textColor };
  return Object.fromEntries(Object.entries(own).filter(([, value]) => value !== undefined));
}

/** Every word below the slide's heading, shown and set aside. */
function everyWord(slide: DeckSlide): Columns {
  const { left, right } = slideColumns(slide);
  return { left: [...left, ...(slide.setAside?.left ?? [])], right: [...right, ...(slide.setAside?.right ?? [])] };
}

/** The slide's picture, shown or set aside. */
function anyPicture(slide: DeckSlide): DeckSetAside["image"] {
  const own = deckSlidePicture(slide);
  return own?.src ? own : slide.setAside?.image;
}

/** The slide in another layout. A layout always arrives whole: applying one,
 * even the slide's own, puts back any block the author had deleted. */
export function withDeckSlideLayout(slide: DeckSlide, layout: DeckSlideLayout): DeckSlide {
  if (slide.layout === layout) return withDeckBlocksRestored(slide);
  const { fields, over } = placed(layout, slide.layout === "quote" ? slide.quote : slide.title, everyWord(slide));
  const next = { ...createDeckSlide(layout, slide.id), ...ownLook(slide), ...fields } as DeckSlide;
  const image = anyPicture(slide);
  if (image && deckSlidePicture(next)) return { ...withDeckSlidePicture(next, image), ...setAside(slide, over, undefined) };
  return { ...next, ...setAside(slide, over, image) };
}

/** The slide without the words and picture its layout has no room for. */
export function withoutSetAside(slide: DeckSlide): DeckSlide {
  const { setAside: _setAside, ...rest } = slide;
  return rest as DeckSlide;
}

/** What a slide holds that its layout does not show ("4 items"), whether that
 * is more than one thing, and the layout it came from; null when the slide
 * shows everything. */
export function setAsideSummary(slide: DeckSlide): { held: string; many: boolean; layout: DeckSlideLayout } | null {
  const aside = slide.setAside;
  if (!aside) return null;
  const count = (aside.left?.length ?? 0) + (aside.right?.length ?? 0);
  const items = `${count} item${count === 1 ? "" : "s"}`;
  if (!aside.image) return { held: items, many: count > 1, layout: aside.layout };
  return { held: count ? `${items} and the picture` : "The picture", many: count > 0, layout: aside.layout };
}
