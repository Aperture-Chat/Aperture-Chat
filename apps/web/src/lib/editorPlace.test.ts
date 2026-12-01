import { beforeEach, expect, test } from "vitest";
import { rememberEditorPlace, restoreEditorPlace } from "./editorRanges";

const PAGE = "<p>First line of the page.</p><p>Second line here.</p><p>Third line.</p>";
let editor: HTMLElement;

beforeEach(() => {
  document.body.innerHTML = "";
  editor = document.createElement("div");
  editor.innerHTML = PAGE;
  document.body.append(editor);
  window.getSelection()?.removeAllRanges();
});

/** A caret after `text`, in whichever text node holds it. */
function caretAfter(text: string): Range {
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode() as Text | null;
  while (node && !node.data.includes(text)) node = walker.nextNode() as Text | null;
  if (!node) throw new Error(`No text "${text}"`);
  const range = document.createRange();
  range.setStart(node, node.data.indexOf(text) + text.length);
  range.collapse(true);
  return range;
}

function caretNow() {
  const range = window.getSelection()!.getRangeAt(0);
  return { paragraph: range.startContainer.parentElement?.textContent, offset: range.startOffset };
}

test("a place whose nodes are still in the page is restored as it was", () => {
  const place = rememberEditorPlace(editor, caretAfter("Second line"));

  expect(restoreEditorPlace(editor, place)).toBe(true);
  expect(caretNow()).toEqual({ paragraph: "Second line here.", offset: "Second line".length });
});

test("a place survives the page drawing the same words again in new nodes", () => {
  const place = rememberEditorPlace(editor, caretAfter("Second line"));
  // What a re-render does: the same text, in nodes that did not exist before.
  editor.innerHTML = PAGE;

  expect(place?.node.isConnected).toBe(false);
  expect(restoreEditorPlace(editor, place)).toBe(true);
  expect(caretNow()).toEqual({ paragraph: "Second line here.", offset: "Second line".length });
});

test("a place in words that were rewritten is not guessed at", () => {
  const place = rememberEditorPlace(editor, caretAfter("Second line"));
  editor.innerHTML = "<p>Entirely new text that is longer than the place was deep.</p>";

  expect(restoreEditorPlace(editor, place)).toBe(false);
  expect(window.getSelection()?.rangeCount).toBe(0);
});

test("a place outside the editor is not remembered, and nothing restores to nothing", () => {
  const outside = document.createElement("p");
  outside.textContent = "Not part of the page.";
  document.body.append(outside);
  const range = document.createRange();
  range.setStart(outside.firstChild!, 3);

  expect(rememberEditorPlace(editor, range)).toBeNull();
  expect(restoreEditorPlace(editor, null)).toBe(false);
});

test("a place whose node was moved out of the editor is not used", () => {
  const place = rememberEditorPlace(editor, caretAfter("Second line"));
  // Still in the document, no longer in the page being edited.
  const elsewhere = document.createElement("div");
  document.body.append(elsewhere);
  elsewhere.append(editor.querySelectorAll("p")[1]);

  expect(place?.node.isConnected).toBe(true);
  expect(restoreEditorPlace(editor, place)).toBe(false);
  expect(window.getSelection()?.rangeCount).toBe(0);
});

test("a place deeper than its node now reaches lands at the node's end", () => {
  const range = caretAfter("Second line here");
  const place = rememberEditorPlace(editor, range);
  (range.startContainer as Text).data = "Second";

  expect(restoreEditorPlace(editor, place)).toBe(true);
  expect(caretNow()).toEqual({ paragraph: "Second", offset: "Second".length });
});

test("a caret in an empty line is a place between its children, and is restored there", () => {
  editor.innerHTML = "<p>First line.</p><p><br></p><p>Third line.</p>";
  const emptyLine = editor.querySelectorAll("p")[1];
  const range = document.createRange();
  range.setStart(emptyLine, 1);
  const place = rememberEditorPlace(editor, range);

  expect(restoreEditorPlace(editor, place)).toBe(true);
  const caret = window.getSelection()!.getRangeAt(0);
  expect(caret.startContainer).toBe(emptyLine);
  expect(caret.startOffset).toBe(1);
  expect(caret.collapsed).toBe(true);
});
