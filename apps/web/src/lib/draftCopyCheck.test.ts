import { expect, test } from "vitest";
import { sameLocalWork } from "./draftCopyCheck";
import { blankSlideDeck, serializeSlideDeck } from "./deck/deckModel";
import { blankWorkbook, serializeWorkbook } from "./sheet/sheetModel";

// Two copies this page holds (two tabs, a copy and the editor) are compared
// in the page's own stored form. Whether a copy is the account's work is
// never decided here: the account answers that.

const memo = (content: string, title = "Client brief") => ({ title, content });
const paged = (body: string) =>
  `<section class="document-page" data-page-number="1"><span class="document-page-label">Page 1</span>${body}</section>`;

test("two copies of a document that differ only in the editor's pages and marks are the same work", () => {
  // Seen in a real browser: one tab's copy kept contenteditable="false" on a
  // diagram figure, the same draft laid out in another tab did not.
  const figure = (marks: string) =>
    `<figure class="document-media-block document-diagram-figure"${marks} data-diagram-source="flowchart%20LR"><div class="document-diagram-pending">Diagram will render on this page.</div></figure>`;
  const before = `<h1>Mike survey</h1>${figure(' contenteditable="false"')}<p>Tab A draft terms.</p>`;
  const after = paged(`<h1>Mike survey</h1>${figure("")}<p>Tab A draft terms.</p>`);

  expect(sameLocalWork(memo(before, "Mike survey"), memo(after, "Mike  survey"))).toBe(true);
  expect(sameLocalWork(memo(before, "Mike survey"), memo(after.replace("Tab A", "Tab B"), "Mike survey"))).toBe(false);
  expect(sameLocalWork(memo(before, "Mike survey"), memo(after, "Other survey"))).toBe(false);
});

test.each<[string, string, string, boolean]>([
  ["the same text", "<p>Clause 1.</p>", "<p>Clause 1.</p>", true],
  ["the same text, laid out in pages", paged("<p>Clause 1.</p>"), "<p>Clause 1.</p>", true],
  ["a word more", "<p>Clause 1 amended.</p>", "<p>Clause 1.</p>", false],
  ["bold", "<p><strong>Clause 1.</strong></p>", "<p>Clause 1.</p>", false],
  ["a picture as data, and none", '<p><img src="data:image/png;base64,iVBORw0KGgo=" alt="Chart"></p>', '<p><img alt="Chart"></p>', false],
  ["a picture by address, and as data", '<p><img src="/api/chat/generated-images/a.jpg?token=v1.x" alt="Chart"></p>', '<p><img src="data:image/png;base64,iVBORw0KGgo=" alt="Chart"></p>', false],
  ["a trailing space", "<p>Clause 1. </p>", "<p>Clause 1.</p>", false],
])("two document copies with %s: same work is %s", (_label, a, b, same) => {
  expect(sameLocalWork(memo(a), memo(b))).toBe(same);
  expect(sameLocalWork(memo(b), memo(a))).toBe(same);
});

test("a diagram drawn in one copy and waiting to be drawn in the other is the same work", () => {
  const source = "flowchart%20LR%0A%20%20A%20--%3E%20B";
  const drawn = `<figure class="document-media-block document-diagram-figure" data-diagram-source="${source}" data-diagram-rendered="true"><img src="data:image/png;base64,${"iVBORw0KGgo".repeat(20)}" alt="Flow"></figure>`;
  const pending = `<figure class="document-media-block document-diagram-figure" data-diagram-source="${source}"><div class="document-diagram-pending">Diagram will render on this page.</div></figure>`;

  expect(sameLocalWork(memo(`<p>Notes.</p>${drawn}`), memo(`<p>Notes.</p>${pending}`))).toBe(true);
  expect(sameLocalWork(memo(`<p>Notes.</p>${drawn}`), memo(`<p>Notes, edited.</p>${pending}`))).toBe(false);
});

test("decks and workbooks are compared as their readers write them back, and kinds never match", () => {
  const deck = serializeSlideDeck(blankSlideDeck());
  const reordered = JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(deck) as Record<string, unknown>).reverse()));
  const workbook = serializeWorkbook(blankWorkbook());

  expect(sameLocalWork({ ...memo(deck, "Deck"), kind: "deck" }, { ...memo(reordered, "Deck"), kind: "deck" })).toBe(true);
  expect(sameLocalWork({ ...memo(workbook, "Book"), kind: "spreadsheet" }, { ...memo(workbook, "Book"), kind: "spreadsheet" })).toBe(true);
  expect(sameLocalWork({ ...memo(deck, "Deck"), kind: "deck" }, { ...memo(deck, "Deck"), kind: "document" })).toBe(false);
  expect(sameLocalWork({ ...memo("not a deck", "Deck"), kind: "deck" }, { ...memo("not  a deck", "Deck"), kind: "deck" })).toBe(false);
  // A copy its reader cannot read in full is the same only as itself.
  expect(sameLocalWork({ ...memo("not a deck", "Deck"), kind: "deck" }, { ...memo("not a deck", "Deck"), kind: "deck" })).toBe(true);
});
