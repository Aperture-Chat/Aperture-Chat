import { describe, expect, test } from "vitest";
import { textRunsFromElement } from "./deckFromDocument";
import { blankSlideDeck, deckRichText, deckRichTextParagraphs, deckRunsText, parseSlideDeck, serializeSlideDeck } from "./deckModel";

const read = (html: string) => {
  const box = document.createElement("div");
  box.innerHTML = html;
  return textRunsFromElement(box);
};
const words = (html: string) => deckRunsText(read(html));

describe("the lines someone types in a slide's text box", () => {
  test.each([
    ["Enter, as Chrome writes it", "First line<div>Second line</div>", "First line\nSecond line"],
    ["Enter in a box that already has blocks", "<div>First line</div><div>Second line</div>", "First line\nSecond line"],
    ["pasted paragraphs", "<p>First line</p>\n  <p>Second line</p>", "First line\nSecond line"],
    ["an empty line between", "<div>First</div><div><br></div><div>Third</div>", "First\n\nThird"],
    ["an empty line at the top", "<div><br></div><div>Second</div>", "\nSecond"],
    ["Enter at the end, nothing typed yet", "First<div><br></div>", "First\n"],
    ["a line break", "First<br>Second", "First\nSecond"],
    ["the filler break Chrome leaves in a line", "<div>First<br></div><div>Second</div>", "First\nSecond"],
    ["a line break before a block", "First<br><div>Second</div>", "First\nSecond"],
    ["words after a block", "<div>First</div>Second", "First\nSecond"],
    ["a break after a block", "<div>First</div><br>Third", "First\n\nThird"],
    ["blocks inside blocks", "<div><div>First</div></div><section><div>Second</div></section>", "First\nSecond"],
    ["a list", "Points<ul><li>One</li><li>Two</li></ul>after", "Points\nOne\nTwo\nafter"],
    ["one line", "<div>Only</div>", "Only"],
    ["nothing", "<div></div>", ""],
  ])("%s", (_how, html, expected) => {
    expect(words(html)).toBe(expected);
  });

  test("a space between two formatted words is kept, and space between blocks is not a word", () => {
    expect(read("<b>Net</b> <i>income</i>")).toEqual([{ text: "Net", bold: true }, { text: " " }, { text: "income", italic: true }]);
    expect(words("<div>One</div>\n   <div>Two</div>\n")).toBe("One\nTwo");
  });

  test("a line break carries no formatting, so the box drawn from it reads back the same", () => {
    const typed = read("Plain<div><b>Bold</b></div><div><b>Bold too<br>and more</b></div>");
    expect(typed).toEqual([
      { text: "Plain\n" }, { text: "Bold", bold: true }, { text: "\n" }, { text: "Bold too", bold: true }, { text: "\n" }, { text: "and more", bold: true },
    ]);
    const drawn = "Plain<br><b>Bold</b><br><b>Bold too</b><br><b>and more</b>";
    expect(read(drawn)).toEqual(typed);
  });
});

test("an empty line in a text box is a line on the slide too", () => {
  expect(deckRichTextParagraphs([{ text: "One\n\nThree" }]).map(deckRunsText)).toEqual(["One", "", "Three"]);
  expect(deckRichTextParagraphs([])).toEqual([]);
  expect(deckRichTextParagraphs([{ text: "One\n" }]).map(deckRunsText)).toEqual(["One", ""]);
});

test("text saved with its lines in one run reads back from the slide unchanged", () => {
  const deck = blankSlideDeck("Lines");
  deck.slides = [{ id: "s1", layout: "closing", notes: "", title: deckRichText("One\nTwo"), body: [{ text: "Call\n\nSign", bold: true }] }];
  const parsed = parseSlideDeck(serializeSlideDeck(deck));
  if (!parsed.ok || parsed.deck.slides[0].layout !== "closing") throw new Error("deck");
  const [slide] = parsed.deck.slides;
  expect(read("One<br>Two")).toEqual(slide.title);
  expect(read("<b>Call</b><br><br><b>Sign</b>")).toEqual(slide.body);
  expect(deckRunsText(slide.body)).toBe("Call\n\nSign");
});
