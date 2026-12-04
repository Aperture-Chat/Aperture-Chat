import { afterEach, expect, test } from "vitest";
import { rememberPageSelection, restorePageSelection } from "./pageSelection";

// A layout change (a diagram drawn, pages rebalanced) replaces the page's
// HTML. It is not an edit, so whatever the person had selected, or where they
// were typing, stays on the same words.

const PENDING =
  '<figure class="document-diagram-figure" data-diagram-source="a"><div class="document-diagram-pending">Diagram will render on this page.</div></figure>';
const DRAWN =
  '<figure class="document-diagram-figure" data-diagram-source="a" data-diagram-rendered="true"><img src="data:image/png;base64,AA" alt="Diagram"><figcaption>Flow notes</figcaption></figure>';

function page(html: string) {
  const root = document.createElement("div");
  root.innerHTML = html;
  document.body.append(root);
  return root;
}

function select(root: HTMLElement, phrase: string, collapse = false) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const start = (node.textContent ?? "").indexOf(phrase);
    if (start < 0) continue;
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + phrase.length);
    if (collapse) range.collapse(true);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    return;
  }
  throw new Error(`not found: ${phrase}`);
}

function swap(root: HTMLElement, html: string) {
  const saved = rememberPageSelection(root);
  root.innerHTML = html;
  restorePageSelection(root, saved);
}

afterEach(() => {
  document.body.replaceChildren();
  window.getSelection()?.removeAllRanges();
});

test("a selection after a diagram stays on the same words when the diagram is drawn", () => {
  const root = page(`<p>Before.</p>${PENDING}<p>After the diagram.</p>`);
  select(root, "the diagram");

  swap(root, `<p>Before.</p>${DRAWN}<p>After the diagram.</p>`);

  expect(window.getSelection()?.toString()).toBe("the diagram");
  expect(root.contains(window.getSelection()?.anchorNode ?? null)).toBe(true);
});

test("a caret between two diagrams stays put when both are drawn", () => {
  const root = page(`<p>One.</p>${PENDING}<p>Middle words here.</p>${PENDING}<p>End.</p>`);
  select(root, "words", true);

  swap(root, `<p>One.</p>${DRAWN}<p>Middle words here.</p>${DRAWN}<p>End.</p>`);

  const selection = window.getSelection();
  expect(selection?.isCollapsed).toBe(true);
  expect(selection?.anchorNode?.textContent).toBe("Middle words here.");
  expect(selection?.anchorOffset).toBe("Middle ".length);
});

test("a selection moved onto the next page by a rebalance stays on the same words", () => {
  const root = page('<section class="document-page"><p>First.</p><p>Second line.</p></section>');
  select(root, "Second");

  swap(
    root,
    '<section class="document-page"><p>First.</p></section><section class="document-page"><p>Second line.</p></section>',
  );

  expect(window.getSelection()?.toString()).toBe("Second");
});

test("a selection outside the page is left alone", () => {
  const root = page("<p>Page words.</p>");
  const other = page("<p>Composer words.</p>");
  select(other, "Composer");

  expect(rememberPageSelection(root)).toBeNull();
  swap(root, "<p>Page words again.</p>");

  expect(window.getSelection()?.toString()).toBe("Composer");
});
