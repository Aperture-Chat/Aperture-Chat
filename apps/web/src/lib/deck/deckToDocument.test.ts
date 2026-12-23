import { describe, expect, test } from "vitest";
import { blankSlideDeck, deckRichText, type DeckSlide } from "./deckModel";
import { markdownOutlineFromDeck } from "./deckToDocument";

function outline(slide: object) {
  const deck = { ...blankSlideDeck(""), title: "", slides: [{ id: "a", notes: "", ...slide } as DeckSlide] };
  return markdownOutlineFromDeck(deck);
}
const point = (text: string, level = 0) => ({ runs: [{ text }], level });

describe("a deck as Markdown keeps what its author wrote", () => {
  test("the lines of a title, a text, a bullet and a quote", () => {
    expect(outline({ layout: "closing", title: deckRichText("Hartwell\nClosing list"), body: deckRichText("Call the bank\nSign the deed") })).toBe(
      "## Hartwell<br>Closing list\n\nCall the bank  \nSign the deed",
    );
    expect(outline({ layout: "title-bullets", title: deckRichText("Fees"), bullets: [point("Partner\n$500 an hour"), point("Associate\n$300", 1)] })).toBe(
      "## Fees\n\n- Partner  \n  $500 an hour\n  - Associate  \n    $300",
    );
    expect(outline({ layout: "quote", quote: deckRichText("Measure twice\nCut once"), attribution: deckRichText("A carpenter") })).toBe(
      "## Slide 1\n\n> Measure twice  \n> Cut once\n\n> — A carpenter",
    );
  });

  test("the blocks the author added to the slide, and the notes line by line", () => {
    const box = { x: 0, y: 0, w: 200, h: 100 };
    const slide = {
      layout: "statement",
      title: deckRichText("Ship weekly"),
      body: [],
      notes: "Thank the board\nThen pause",
      added: [
        { id: "text-1", box, text: deckRichText("Draft of May 3") },
        { id: "list-1", box, bullets: [point("One"), point("Two")] },
        { id: "picture-1", box, image: { src: "https://example.test/dock.jpg", alt: "Dock" } },
      ],
    };
    expect(outline(slide)).toBe(
      "## Ship weekly\n\nDraft of May 3\n\n- One\n- Two\n\n![Dock](https://example.test/dock.jpg)\n\n> Notes: Thank the board  \n> Then pause",
    );
  });

  test("words kept off the slide are not in the file", () => {
    const text = outline({ layout: "statement", title: deckRichText("Now"), body: [], setAside: { layout: "two-column", left: [point("Kept aside")] } });
    expect(text).toBe("## Now");
  });
});
