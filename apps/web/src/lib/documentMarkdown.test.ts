import { describe, expect, test } from "vitest";
import { documentMarkdown } from "./documentMarkdown";
import { markdownToDocumentHtml } from "./markdown";

const markdown = (html: string, title = "") => documentMarkdown(title, html).markdown;

describe("a document as Markdown", () => {
  test("headings, emphasis, links, and breaks", () => {
    expect(
      markdown('<h1>Memo</h1><h2>Terms</h2><p>Plain <b>bold </b><i>italic</i> <s>gone</s> H<sub>2</sub>O <a href="https://example.test/a?b=1">link</a><br>Next line</p><h3>Detail</h3>'),
    ).toBe("# Memo\n\n## Terms\n\nPlain **bold** _italic_ ~~gone~~ H<sub>2</sub>O [link](https://example.test/a?b=1)  \nNext line\n\n### Detail\n");
  });

  test("nested and numbered lists keep their levels and numbers, wherever the sub-list sits", () => {
    expect(
      markdown("<h1>T</h1><ol><li>Scope</li><ul><li>lease review</li></ul><li>Fees<ol><li>Partner</li><li>Associate</li></ol></li></ol><p>Between</p><ol start=\"3\"><li>Term</li></ol>"),
    ).toBe("# T\n\n1. Scope\n   - lease review\n2. Fees\n   1. Partner\n   2. Associate\n\nBetween\n\n3. Term\n");
  });

  test("tables keep cells apart, alignment, breaks, and a place for merged cells", () => {
    expect(
      markdown('<h1>T</h1><table><tbody><tr><th>Item</th><th style="text-align:right">Fee</th></tr><tr><td>Lease | review</td><td style="text-align:right">$1,200<br>flat</td></tr><tr><td colspan="2">Total</td></tr></tbody></table>'),
    ).toBe("# T\n\n| Item | Fee |\n| --- | ---: |\n| Lease \\| review | $1,200<br>flat |\n| Total |  |\n");
  });

  test("a table with no heading row is not given one of its rows as a heading", () => {
    expect(markdown("<h1>T</h1><table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>")).toBe("# T\n\n|  |  |\n| --- | --- |\n| a | b |\n");
  });

  test("quotes and code", () => {
    expect(markdown("<h1>T</h1><blockquote>One<br>Two</blockquote><pre>x = 1\n\n  y</pre><p>Run <code>a_b</code>.</p>")).toBe(
      "# T\n\n> One  \n> Two\n\n```\nx = 1\n\n  y\n```\n\nRun `a_b`.\n",
    );
  });

  test("words that look like Markdown stay words", () => {
    expect(markdown("<h1>T</h1><p>1. not a list</p><p># not a heading</p><p>- not a bullet</p><p>*stars* and a_b_c and _x_ and &lt;Client Name&gt;</p>")).toBe(
      "# T\n\n1\\. not a list\n\n\\# not a heading\n\n\\- not a bullet\n\n\\*stars\\* and a_b_c and \\_x\\_ and \\<Client Name>\n",
    );
  });

  test("the title leads the file unless the document already opens with it", () => {
    expect(markdown("<p>Fees are due.</p>", "Fee")).toBe("# Fee\n\nFees are due.\n");
    expect(markdown("<h1>Fee</h1><p>x</p>", "Fee")).toBe("# Fee\n\nx\n");
    expect(markdown("<p>Fee</p><p>x</p>", "Fee")).toBe("Fee\n\nx\n");
  });

  test("a page break the writer put in is kept; the edge of a sheet is not a break", () => {
    expect(
      markdown('<section class="document-page"><h1>T</h1><p>a</p></section><section class="document-page"><p>b</p><hr class="document-page-break"><p>c</p></section>'),
    ).toBe("# T\n\na\n\nb\n\n---\n\nc\n");
  });

  test("a picture on the web is linked, and one held in the draft is named and counted", () => {
    const { markdown: text, warnings } = documentMarkdown(
      "",
      '<h1>T</h1><figure><img src="https://example.test/p.png" alt="Harbor"><figcaption>The harbor</figcaption></figure><p>See <img src="data:image/png;base64,AAAA" alt="Site plan"></p>',
    );
    expect(text).toBe("# T\n\n![Harbor](https://example.test/p.png)\n\nThe harbor\n\nSee [Picture: Site plan]\n");
    expect(warnings).toEqual(["Markdown holds words only, so 1 picture was left out. Export to Word or PDF to keep it."]);
  });

  test("a diagram is written as its source", () => {
    expect(markdown(`<h1>T</h1><figure class="document-diagram-figure" data-diagram-source="${encodeURIComponent("flowchart TD\n  A --> B")}"></figure>`)).toBe(
      "# T\n\n```mermaid\nflowchart TD\n  A --> B\n```\n",
    );
  });
});

test("two numbered lists in a row, and a number set by hand, are read back with their own numbers", () => {
  const html = '<h1>T</h1><ol><li>a</li></ol><ol><li>b</li></ol><p>x</p><ol><li>c</li></ol><ol start="7"><li>d</li></ol>';
  expect(markdownToDocumentHtml(markdown(html))).toBe(html);
  expect(markdownToDocumentHtml(markdown('<h1>T</h1><ol><li>a</li><li value="7">b</li></ol>'))).toBe('<h1>T</h1><ol><li>a</li></ol><ol start="7"><li>b</li></ol>');
});

test("a document opened again from its Markdown has the same structure", () => {
  const html =
    "<h1>Agreement</h1><h2>Services</h2><p>Plain <strong>bold</strong> and <em>italic</em> and <strong>both <em>marks</em></strong>, x<sup>2</sup>.<br>Next line</p>" +
    "<ol><li>Scope<ul><li>lease review</li><li>title <strong>review</strong></li></ul></li><li>Fees<ol><li>Partner $500</li><li>Associate $300<br>an hour</li></ol></li><li>Term</li></ol>" +
    '<p>1. Not a list, exhibit_a_final, *stars*, &lt;Client&gt; &amp; Co.</p><ol start="4"><li>Notice</li></ol>' +
    '<table class="document-data-table"><thead><tr><th>Item</th><th style="text-align: right">Fee</th></tr></thead><tbody><tr><td>Lease | review</td><td style="text-align: right">$1<br>flat</td></tr></tbody></table>' +
    '<blockquote>One<br>Two</blockquote><pre class="document-code-block"><code>x = 1\n  y</code></pre><h3>Detail</h3><p>Name: ________</p>';
  expect(markdownToDocumentHtml(markdown(html))).toBe(html);
});
