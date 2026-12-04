import { describe, expect, test } from "vitest";
import { deckFromDocumentHtml } from "./deck/deckFromDocument";
import { deckRegionLabel } from "./deck/deckGeometry";
import { sanitizeDocumentHtml, sanitizeStyleAttribute } from "./draftRedline";
import { markdownToPreviewText } from "./markdown";

// Tables looked up by words from a document answer only for their own
// entries: "constructor" or "__proto__" in a document is a word, never a
// way into Object.prototype.
const INHERITED = ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"];

describe("words a document can hold never reach the object's prototype", () => {
  test.each(INHERITED)("a style property named %s is dropped, and the rest is kept", (name) => {
    expect(() => sanitizeStyleAttribute(`${name}: x; color: red`)).not.toThrow();
    expect(sanitizeStyleAttribute(`${name}: x; color: red`)).toBe("color: red");
    expect(sanitizeDocumentHtml(`<p style="${name}: x">Text</p>`)).toBe("<p>Text</p>");
  });

  test.each(INHERITED.filter((name) => /^[a-z]+$/i.test(name)))("math naming \\%s reads as the word", (name) => {
    const text = markdownToPreviewText(`$$\\${name}$$`);
    expect(text).not.toMatch(/function|native code|\[object/);
    expect(text).toContain(name);
  });

  test.each(INHERITED)("a slide region named %s is called by its name", (name) => {
    expect(deckRegionLabel(name)).toBe(name);
  });

  test.each(INHERITED.filter((name) => /^[a-z]+$/i.test(name)))("an element named <%s> keeps its words on the slides", (name) => {
    expect(JSON.stringify(deckFromDocumentHtml("Title", `<h2>Slide</h2><${name}>Kept words</${name}>`))).toContain("Kept words");
  });
});
