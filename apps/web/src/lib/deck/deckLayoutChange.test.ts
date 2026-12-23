import { describe, expect, test } from "vitest";
import { setAsideSummary, withDeckSlideLayout, withoutSetAside } from "./deckLayoutChange";
import { DECK_SCHEMA_VERSION, deckRunsText, defaultDeckTheme, parseSlideDeck, serializeSlideDeck, type DeckBullet, type DeckSlide } from "./deckModel";
import { withoutStalePictureCredits } from "./deckPictureCredits";

const bullets = (...texts: string[]): DeckBullet[] => texts.map((text) => ({ runs: [{ text }], level: 0 }));
const words = (list: DeckBullet[]) => list.map((bullet) => deckRunsText(bullet.runs));
const PNG = "data:image/png;base64,AAAA";

const columns = {
  id: "s1", notes: "Say hello", layout: "two-column", title: [{ text: "Fees" }],
  left: bullets("Flat fee", "Costs"), right: bullets("Due monthly", "Late charge", "Refunds"),
} as DeckSlide;
const inColumns = [["Flat fee", "Costs"], ["Due monthly", "Late charge", "Refunds"]];

function lists(slide: DeckSlide) {
  if (slide.layout === "two-column") return [words(slide.left), words(slide.right)];
  return "bullets" in slide ? [words(slide.bullets)] : [];
}

describe("changing a slide's layout loses nothing", () => {
  test("two columns to Statement and back puts every item back in its column", () => {
    const statement = withDeckSlideLayout(columns, "statement");
    expect(statement).toMatchObject({ layout: "statement", title: [{ text: "Fees" }], body: [{ text: "Flat fee" }] });
    const back = withDeckSlideLayout(statement, "two-column");
    expect(lists(back)).toEqual(inColumns);
    expect("setAside" in back).toBe(false);
  });

  test("what was typed on the way is kept too", () => {
    const statement = { ...withDeckSlideLayout(columns, "statement"), body: [{ text: "One flat fee" }] } as DeckSlide;
    expect(lists(withDeckSlideLayout(statement, "two-column"))[0]).toEqual(["One flat fee", "Costs"]);
  });

  test("the way back may lead through other layouts", () => {
    let slide = columns;
    for (const layout of ["statement", "quote", "section", "big-number", "closing"] as const) slide = withDeckSlideLayout(slide, layout);
    expect(lists(withDeckSlideLayout(slide, "two-column"))).toEqual(inColumns);
  });

  test("a layout with a list takes every item, and holds none back", () => {
    const listed = withDeckSlideLayout(withDeckSlideLayout(columns, "statement"), "title-bullets");
    expect(lists(listed)).toEqual([inColumns.flat()]);
    expect("setAside" in listed).toBe(false);
  });

  test("a list longer than eight goes to two columns and back whole", () => {
    const names = Array.from({ length: 21 }, (_, index) => `Point ${index + 1}`);
    const long = { id: "s", notes: "", layout: "title-bullets", title: [], bullets: bullets(...names) } as DeckSlide;
    const two = withDeckSlideLayout(long, "two-column");
    expect(lists(two).map((column) => column.length)).toEqual([11, 10]);
    expect(lists(two).flat()).toEqual(names);
    expect(lists(withDeckSlideLayout(two, "title-bullets"))).toEqual([names]);
  });

  test("a quote without words of its own takes the first line, and its source the second", () => {
    const untitled = { ...columns, title: [] } as DeckSlide;
    const quote = withDeckSlideLayout(untitled, "quote");
    expect(quote).toMatchObject({ quote: [{ text: "Flat fee" }], attribution: [{ text: "Costs" }] });
    expect(setAsideSummary(quote)!.held).toBe("3 items");
  });

  test("a picture comes back with its credit", () => {
    const credit = "Photo credit (Slide picture): Ann, CC BY · https://commons.wikimedia.org/x";
    const photo = { id: "s", notes: `Mine\n\n${credit}`, layout: "image-caption", title: [], image: { src: PNG, alt: "Harbor" }, caption: [{ text: "The harbor" }] } as DeckSlide;
    const plain = withoutStalePictureCredits(withDeckSlideLayout(photo, "title-bullets"));
    expect(lists(plain)).toEqual([["The harbor"]]);
    const again = withDeckSlideLayout(plain, "image-caption");
    expect(again).toEqual(photo);
    expect(withoutStalePictureCredits(withoutSetAside(plain)).notes).toBe("Mine");
  });

  test("a new picture is not replaced by the one set aside", () => {
    const photo = { id: "s", notes: "", layout: "image-caption", title: [], image: { src: PNG, alt: "Old" }, caption: [] } as DeckSlide;
    const renewed = { ...withDeckSlideLayout(photo, "image-bullets"), image: { src: "data:image/png;base64,BBBB", alt: "New" } } as DeckSlide;
    expect(withDeckSlideLayout(renewed, "image-caption")).toMatchObject({ image: { alt: "New" } });
  });

  test("the slide's own look stays: background, text color, added boxes, notes", () => {
    const added = [{ id: "text-1", box: { x: 1, y: 2, w: 90, h: 40 }, text: [{ text: "Aside" }] }];
    const dressed = { ...columns, backgroundId: "bg1", textColor: "#ffffff", added } as DeckSlide;
    expect(withDeckSlideLayout(dressed, "statement")).toMatchObject({ backgroundId: "bg1", textColor: "#ffffff", added, notes: "Say hello" });
  });

  test("words set aside are saved with the deck and opened again", () => {
    const photo = { id: "s2", notes: "", layout: "image-bullets", title: [], image: { src: PNG, alt: "" }, bullets: bullets("a", "b") } as DeckSlide;
    const slides = [withDeckSlideLayout(columns, "statement"), withDeckSlideLayout(photo, "statement")];
    const opened = parseSlideDeck(serializeSlideDeck({ schema: DECK_SCHEMA_VERSION, title: "T", theme: defaultDeckTheme(), slides }));
    expect(opened.ok && opened.deck.slides).toEqual(slides);
    expect(opened.ok && opened.warnings).toEqual([]);
  });

  test("a damaged or empty set-aside is dropped, the slide is not", () => {
    const slide = { id: "s", notes: "", layout: "section", title: [], subtitle: [] };
    const setAsides = ["x", { layout: "hero", left: bullets("a") }, { layout: "quote" }, { layout: "quote", left: [], image: { src: "", alt: "" } }];
    for (const setAside of setAsides) {
      const opened = parseSlideDeck({ schema: DECK_SCHEMA_VERSION, title: "T", theme: {}, slides: [{ ...slide, setAside }] });
      expect(opened.ok && opened.deck.slides).toEqual([slide]);
    }
  });
});

describe("what the slide says about words it set aside", () => {
  test("counts items and names the layout they came from", () => {
    expect(setAsideSummary(withDeckSlideLayout(columns, "statement"))).toEqual({ held: "4 items", many: true, layout: "two-column" });
    const photo = { id: "s", notes: "", layout: "image-bullets", title: [], image: { src: PNG, alt: "" }, bullets: bullets("a", "b") } as DeckSlide;
    expect(setAsideSummary(withDeckSlideLayout(photo, "statement"))).toMatchObject({ held: "1 item and the picture", many: true });
    expect(setAsideSummary(withDeckSlideLayout({ ...photo, bullets: bullets("a") } as DeckSlide, "statement"))).toMatchObject({ held: "The picture", many: false });
    expect(setAsideSummary(withDeckSlideLayout({ ...columns, right: [] } as unknown as DeckSlide, "statement"))).toMatchObject({ held: "1 item", many: false });
    expect(setAsideSummary(columns)).toBeNull();
  });

  test("they can be deleted for good", () => {
    const cleared = withoutSetAside(withDeckSlideLayout(columns, "statement"));
    expect("setAside" in cleared).toBe(false);
    expect(withDeckSlideLayout(cleared, "two-column")).toMatchObject({ left: bullets("Flat fee") });
  });
});
