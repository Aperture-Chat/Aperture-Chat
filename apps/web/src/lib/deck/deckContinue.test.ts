import { describe, expect, test } from "vitest";
import { continueOnNewSlide, slideTooFull } from "./deckContinue";
import { deckRunsText, defaultDeckTheme, type DeckBullet, type DeckSlide } from "./deckModel";
import { approximateDeckMeasure as measure } from "./deckTextFit";

const theme = defaultDeckTheme();
const names = (count: number) => Array.from({ length: count }, (_, index) => `Point ${index + 1}`);
const bullets = (texts: string[]): DeckBullet[] => texts.map((text) => ({ runs: [{ text }], level: 0 }));
const words = (list: DeckBullet[]) => list.map((bullet) => deckRunsText(bullet.runs));
const listSlide = (count: number, more: object = {}) =>
  ({ id: "s1", notes: "Mine", layout: "title-bullets", title: [{ text: "Fees" }], bullets: bullets(names(count)), ...more }) as DeckSlide;
const go = (slide: DeckSlide) => continueOnNewSlide(slide, theme, "s2", measure);
const paragraph = "The tenant shall keep the premises in good order and repair at its own cost. ";

describe("a slide that holds more than fits", () => {
  test("a full slide is fine, a slide that runs over is not", () => {
    expect(slideTooFull(listSlide(8), theme, measure)).toBeNull();
    expect(slideTooFull(listSlide(30), theme, measure)).toMatchObject({ region: "bullets" });
  });

  test("the rest moves to a new slide after it, every point once and in order", () => {
    const { slide, next } = go(listSlide(40))!;
    if (slide.layout !== "title-bullets" || next.layout !== "title-bullets") throw new Error("layout");
    expect([...words(slide.bullets), ...words(next.bullets)]).toEqual(names(40));
    expect(slideTooFull(slide, theme, measure)).toBeNull();
    expect(slide).toMatchObject({ id: "s1", notes: "Mine", title: [{ text: "Fees" }] });
    expect(next).toMatchObject({ id: "s2", notes: "", title: [{ text: "Fees" }, { text: " (cont.)" }] });
  });

  test("the new slide keeps the look, and is not named twice", () => {
    const { next } = go(listSlide(30, { backgroundId: "bg1", textColor: "#ffffff", title: [{ text: "Fees (cont.)" }] }))!;
    expect(next).toMatchObject({ backgroundId: "bg1", textColor: "#ffffff", title: [{ text: "Fees (cont.)" }] });
    expect(go(listSlide(30, { title: [] }))!.next).toMatchObject({ title: [] });
  });

  test("both columns go on together", () => {
    const columns = { id: "s1", notes: "", layout: "two-column", title: [], left: bullets(names(25)), right: bullets(names(30)) } as DeckSlide;
    const { slide, next } = go(columns)!;
    if (slide.layout !== "two-column" || next.layout !== "two-column") throw new Error("layout");
    expect([...words(slide.left), ...words(next.left)]).toEqual(names(25));
    expect([...words(slide.right), ...words(next.right)]).toEqual(names(30));
    const oneFull = go({ ...columns, right: bullets(["Only"]) } as DeckSlide)!;
    expect(oneFull.next.layout).toBe("title-bullets");
    expect(oneFull.slide).toMatchObject({ right: bullets(["Only"]) });
  });

  test("long text is divided at a line when it can be, and never inside a word", () => {
    const lines = Array.from({ length: 12 }, (_, index) => `${index + 1}. ${paragraph.repeat(2).trim()}`);
    const closing = { id: "s1", notes: "", layout: "closing", title: [], body: [{ text: lines.join("\n"), italic: true }] } as DeckSlide;
    const { slide, next } = go(closing)!;
    if (slide.layout !== "closing" || next.layout !== "closing") throw new Error("layout");
    expect(`${deckRunsText(slide.body)}\n${deckRunsText(next.body)}`).toBe(lines.join("\n"));
    expect(next.body.every((run) => run.italic)).toBe(true);

    const one = { ...closing, body: [{ text: paragraph.repeat(30).trim() }] } as DeckSlide;
    const split = go(one)!;
    if (split.slide.layout !== "closing" || split.next.layout !== "closing") throw new Error("layout");
    expect(`${deckRunsText(split.slide.body)} ${deckRunsText(split.next.body)}`).toBe(paragraph.repeat(30).trim());
  });

  test("one bullet that fills the slide by itself is divided between words", () => {
    const { slide, next } = go(listSlide(0, { bullets: bullets([paragraph.repeat(90).trim(), "Last"]) }))!;
    if (slide.layout !== "title-bullets" || next.layout !== "title-bullets") throw new Error("layout");
    expect(`${words(slide.bullets).join(" ")} ${words(next.bullets).join(" ")}`).toBe(`${paragraph.repeat(90).trim()} Last`);
  });

  test("a list or a text the author added goes on too, and stays where it was put", () => {
    const box = { x: 40, y: 300, w: 300, h: 90 };
    const base = { id: "s1", notes: "", layout: "section", title: [{ text: "Fees" }], subtitle: [] };
    const listed = go({ ...base, added: [{ id: "list-1", box, bullets: bullets(names(9)) }] } as DeckSlide)!;
    const kept = listed.slide.added![0] as { bullets: DeckBullet[] };
    expect([...words(kept.bullets), ...words((listed.next as { bullets: DeckBullet[] }).bullets)]).toEqual(names(9));
    const text = go({ ...base, added: [{ id: "text-1", box, text: [{ text: paragraph.repeat(9).trim() }] }] } as DeckSlide)!;
    expect(text.next.layout).toBe("statement");
    expect(text.slide.added![0]).toMatchObject({ id: "text-1", box });
  });

  test("a title cannot go on, and a slide with room has nothing to move", () => {
    const titled = listSlide(3, { title: [{ text: paragraph.repeat(6) }] });
    expect(slideTooFull(titled, theme, measure)).toMatchObject({ region: "title" });
    expect(go(titled)).toBeNull();
    expect(go(listSlide(3))).toBeNull();
  });
});
