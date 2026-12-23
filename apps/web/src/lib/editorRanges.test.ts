import { expect, test } from "vitest";
import { placeForPicture } from "./editorRanges";

/** Where a picture goes when the caret is at `|` in this page: at `^`. */
function placed(html: string): string {
  const page = document.createElement("div");
  page.innerHTML = html;
  const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  let text = walker.nextNode() as Text;
  while (!text.data.includes("|")) text = walker.nextNode() as Text;
  const offset = text.data.indexOf("|");
  text.data = text.data.replace("|", "");
  const caret = document.createRange();
  caret.setStart(text, offset);
  caret.collapse(true);
  const place = placeForPicture(page, caret);
  expect(place.collapsed).toBe(true);
  place.insertNode(document.createTextNode("^"));
  return page.innerHTML;
}

test.each([
  ["in the middle of a word, after the paragraph's words", "<p>Before the pictur|e.</p><p>Next.</p>", "<p>Before the picture.^</p><p>Next.</p>"],
  ["inside bold words, after the whole paragraph", "<p>The <strong>har|bor</strong> light.</p>", "<p>The <strong>harbor</strong> light.^</p>"],
  ["at the start of a paragraph, before its words", "<p>One.</p><p>|Two.</p>", "<p>One.</p><p>^Two.</p>"],
  ["at the end of a paragraph, where it is", "<p>One.|</p><p>Two.</p>", "<p>One.^</p><p>Two.</p>"],
  ["in a list item, after that item's words", "<ul><li>Fir|st</li><li>Second</li></ul>", "<ul><li>First^</li><li>Second</li></ul>"],
  ["in a table cell, after that cell's words", "<table><tbody><tr><td>Re|nt</td><td>$1</td></tr></tbody></table>", "<table><tbody><tr><td>Rent^</td><td>$1</td></tr></tbody></table>"],
  ["in words with no paragraph, where it is", "Loose wo|rds", "Loose wo^rds"],
])("%s", (_where, before, after) => {
  expect(placed(before)).toBe(after);
});

test("spaces before the caret do not count as words", () => {
  expect(placed("<p>One.</p><p>  |Two.</p>")).toBe("<p>One.</p><p>^  Two.</p>");
});

test("a caret beside an element, not in words, goes after its own paragraph", () => {
  const page = document.createElement("div");
  page.innerHTML = "<p>One<br>two</p><p>Next.</p>";
  const caret = document.createRange();
  caret.setStart(page.querySelector("p")!, 2);
  const place = placeForPicture(page, caret);
  expect([place.startContainer, place.startOffset]).toEqual([page.querySelector("p"), 3]);
});

test("a paragraph the whole page sits in is not the page's own", () => {
  const outer = document.createElement("blockquote");
  outer.innerHTML = "<div>Loose words</div>";
  const words = outer.querySelector("div")!.firstChild!;
  const caret = document.createRange();
  caret.setStart(words, 5);
  const place = placeForPicture(outer.querySelector("div")!, caret);
  expect([place.startContainer, place.startOffset]).toEqual([words, 5]);
});
