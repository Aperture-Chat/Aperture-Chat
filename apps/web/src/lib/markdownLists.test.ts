import { describe, expect, test } from "vitest";
import { markdownToDocumentHtml, parseMarkdownBlocks } from "./markdown";

const contract = (indent: string) =>
  ["1. Scope", `${indent}- lease review`, `${indent}- title review`, "2. Fees", `${indent}1. Partner $500`, `${indent}2. Associate $300`, "3. Term", "", "A paragraph between.", "", "4. Notice"].join("\n");

const CONTRACT_HTML =
  "<ol><li>Scope<ul><li>lease review</li><li>title review</li></ul></li><li>Fees<ol><li>Partner $500</li><li>Associate $300</li></ol></li><li>Term</li></ol>" +
  '<p>A paragraph between.</p><ol start="4"><li>Notice</li></ol>';

describe("a document's lists", () => {
  test.each([["two spaces", "  "], ["three spaces", "   "], ["four spaces", "    "], ["a tab", "\t"]])("sub-items indented by %s stay under their item with the right numbers", (_name, indent) => {
    expect(markdownToDocumentHtml(contract(indent))).toBe(CONTRACT_HTML);
  });

  test("three levels nest, and the outer count goes on after them", () => {
    expect(markdownToDocumentHtml("1. a\n   - b\n     - c\n   - d\n2. e")).toBe(
      "<ol><li>a<ul><li>b<ul><li>c</li></ul></li><li>d</li></ul></li><li>e</li></ol>",
    );
  });

  test("a list whose items are all written 1. still counts up around its sub-items", () => {
    expect(markdownToDocumentHtml("1. a\n   - x\n1. b\n   - y\n1. c")).toBe(
      "<ol><li>a<ul><li>x</li></ul></li><li>b<ul><li>y</li></ul></li><li>c</li></ol>",
    );
  });

  test("blank lines between items do not break the list", () => {
    expect(markdownToDocumentHtml("1. a\n\n   - x\n\n2. b")).toBe("<ol><li>a<ul><li>x</li></ul></li><li>b</li></ol>");
  });

  test("bullets that are not indented sit between numbers that carry on", () => {
    expect(markdownToDocumentHtml("1. a\n- x\n2. b")).toBe('<ol><li>a</li></ol><ul><li>x</li></ul><ol start="2"><li>b</li></ol>');
  });

  test("an item a little out of line is still a neighbour, not a sub-item", () => {
    expect(markdownToDocumentHtml("- a\n - b\n- c")).toBe("<ul><li>a</li><li>b</li><li>c</li></ul>");
  });

  test("words in a sub-item are escaped", () => {
    expect(markdownToDocumentHtml("- a\n  - <img src=x onerror=alert(1)>")).not.toContain("<img");
  });
});

describe("a reply's lists in chat", () => {
  test("a numbered sub-list counts on its own and the outer numbers stay as written", () => {
    expect(parseMarkdownBlocks(contract("   ")).flatMap((block) => (block.kind === "list" && block.ordered ? [[block.start, block.items]] : []))).toEqual([
      [1, ["Scope"]], [2, ["Fees"]], [1, ["Partner $500", "Associate $300"]], [3, ["Term"]], [4, ["Notice"]],
    ]);
  });

  test("bullets inside bullets are still one list holding every item", () => {
    expect(parseMarkdownBlocks("- a\n  - b\n- c")).toEqual([{ kind: "list", ordered: false, items: ["a", "b", "c"], depths: [0, 1, 0] }]);
  });
});
