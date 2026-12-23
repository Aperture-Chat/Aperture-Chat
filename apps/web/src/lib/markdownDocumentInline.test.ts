import { describe, expect, test } from "vitest";
import { markdownToDocumentHtml } from "./markdown";

const paragraph = (source: string) => markdownToDocumentHtml(`Intro\n\n${source}`).replace(/^<p>Intro<\/p>/, "");

describe("a line of Markdown in a document", () => {
  test.each([
    ["1\\. Not a list", "<p>1. Not a list</p>"],
    ["\\# Not a heading \\*or bold\\*", "<p># Not a heading *or bold*</p>"],
    ["\\<Client Name\\> and \\&amp;", "<p>&lt;Client Name&gt; and &amp;amp;</p>"],
    ["Cost ~~$500~~ $450", "<p>Cost <s>$500</s> $450</p>"],
    ["x<sup>2</sup> and H<sub>2</sub>O", "<p>x<sup>2</sup> and H<sub>2</sub>O</p>"],
    ["exhibit_a_final and _really_ and **a _b_ c**", "<p>exhibit_a_final and <em>really</em> and <strong>a <em>b</em> c</strong></p>"],
    ["Name: ________ Date: ________", "<p>Name: ________ Date: ________</p>"],
    ["\\(a_1 + b_1\\) and $$x*y*z$$", "<p>\\(a_1 + b_1\\) and $$x*y*z$$</p>"],
    ["`a\\*b_c_d <br>`", "<p><code>a\\*b_c_d &lt;br&gt;</code></p>"],
    ["See https://example.test/a_b_c", "<p>See https://example.test/a_b_c</p>"],
  ])("%s", (source, html) => {
    expect(paragraph(source)).toBe(html);
  });

  test("a line break inside a cell or an item is a line break, not the characters <br>", () => {
    expect(markdownToDocumentHtml("| A | B |\n| --- | --- |\n| one<br>two | c |")).toContain("<td>one<br>two</td>");
    expect(markdownToDocumentHtml("- one<br/>two")).toBe("<ul><li>one<br>two</li></ul>");
  });

  test("only those plain tags are read: any other markup stays words", () => {
    const html = paragraph('<sup onclick="x()">2</sup> <script>alert(1)</script> <u><img src=x onerror=1></u>');
    expect(html).not.toMatch(/<(sup|script|img|u)\b/);
  });

  test("a link's address keeps its underscores", () => {
    expect(paragraph("[Plan](https://example.test/a_b_c)")).toContain('href="https://example.test/a_b_c"');
  });
});
