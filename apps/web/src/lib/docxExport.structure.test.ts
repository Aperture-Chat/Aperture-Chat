import { describe, expect, test } from "vitest";
import { readDocx } from "./__fixtures__/docxParagraphs";
import { buildDocxExportDocument } from "./docxExport";
import { importDocxDocument } from "./docxImport";
import { chatTranscriptMarkdown } from "./chatTranscript";
import { markdownToDocumentHtml } from "./markdown";
import type { ChatThread } from "./types";

const exported = async (html: string) => {
  const { bytes } = await buildDocxExportDocument("Fee agreement", `<h1>Fee agreement</h1>${html}`);
  return { bytes, ...(await readDocx(bytes)) };
};
const outline = (doc: Awaited<ReturnType<typeof exported>>) =>
  doc.paragraphs.filter((item) => item.list).map((item) => [item.list!.level, item.list!.format, item.text]);

describe("lists", () => {
  const inside =
    "<ol><li>Scope<ul><li>Lease review</li><li>Title review</li></ul></li><li>Fees<ol><li>Partner $500</li><li>Associate $300</li></ol></li><li>Term</li></ol>";
  const beside =
    "<ol><li>Scope</li><ul><li>Lease review</li><li>Title review</li></ul><li>Fees</li><ol><li>Partner $500</li><li>Associate $300</li></ol><li>Term</li></ol>";

  test.each([["inside their item", inside], ["beside their item", beside]])("sub-items %s are Word lists of their own level", async (_where, html) => {
    const doc = await exported(html);
    expect(outline(doc)).toEqual([
      [0, "decimal", "Scope"],
      [1, "bullet", "Lease review"],
      [1, "bullet", "Title review"],
      [0, "decimal", "Fees"],
      [1, "decimal", "Partner $500"],
      [1, "decimal", "Associate $300"],
      [0, "decimal", "Term"],
    ]);
    const outer = doc.paragraphs.filter((item) => item.list?.level === 0).map((item) => item.list!.id);
    expect(new Set(outer).size).toBe(1);
  });

  test("a list that carries on after a paragraph keeps its number, and a new list starts at 1", async () => {
    const doc = await exported('<ol><li>One</li></ol><p>Between</p><ol start="4"><li>Notice</li></ol><p>x</p><ol><li>Again</li></ol>');
    const lists = doc.paragraphs.flatMap((item) => (item.list ? [item.list] : []));
    expect(lists.map((list) => list.start)).toEqual([1, 4, 1]);
    expect(new Set(lists.map((list) => list.id)).size).toBe(3);
  });

  test("a number the writer set by hand is the number in Word", async () => {
    const doc = await exported('<ol><li>One</li><li value="7">Seven</li><li>Eight</li></ol>');
    const lists = doc.paragraphs.flatMap((item) => (item.list ? [item.list] : []));
    expect(lists.map((list) => list.start)).toEqual([1, 7, 7]);
  });

  test("the third numbered level and a list's own marker match the page", async () => {
    const doc = await exported(
      '<ol><li>a<ol><li>b<ol><li>c</li></ol></li></ol></li></ol><ol style="list-style-type: upper-roman"><li>d</li></ol>',
    );
    expect(outline(doc)).toEqual([[0, "decimal", "a"], [1, "decimal", "b"], [2, "lowerLetter", "c"], [0, "upperRoman", "d"]]);
  });

  test("a second paragraph in an item, and words after its sub-list, stay under it without a number", async () => {
    const doc = await exported("<ol><li><p>First.</p><p>Second.</p><ul><li>Sub</li></ul>After</li><li>Next</li></ol>");
    const rows = doc.paragraphs.slice(1).map((item) => [item.text, item.list?.level ?? null, item.indent > 0 || Boolean(item.list)]);
    expect(rows).toEqual([["First.", 0, true], ["Second.", null, true], ["Sub", 1, true], ["After", null, true], ["Next", 0, true]]);
  });

  test("an empty numbered item keeps its number so the ones below are right", async () => {
    const doc = await exported("<ol><li>One</li><li><br></li><li>Three</li></ol>");
    expect(outline(doc).map((row) => row[2].trim())).toEqual(["One", "", "Three"]);
  });

  test.each([
    ["two spaces", "1. The end date\n  - lease one\n  - lease two\n2. The rent"],
    ["three spaces", "1. The end date\n   - lease one\n   - lease two\n2. The rent"],
    ["a tab", "1. The end date\n\t- lease one\n\t- lease two\n2. The rent"],
    ["blank lines between", "1. The end date\n\n   - lease one\n   - lease two\n\n2. The rent"],
    ["every item written 1.", "1. The end date\n   - lease one\n   - lease two\n1. The rent"],
  ])("a chat reply saved as Word keeps bullets under their numbered item (%s)", async (_how, content) => {
    const thread = {
      title: "Lease",
      messages: [
        { id: "1", role: "user", content: "What matters?", createdAt: "1:00", createdAtIso: "2026-01-05T10:00:00Z", status: "complete" },
        { id: "2", role: "assistant", content, createdAt: "1:01", createdAtIso: "2026-01-05T10:01:00Z", status: "complete" },
      ],
    } as unknown as ChatThread;
    const doc = await exported(markdownToDocumentHtml(chatTranscriptMarkdown(thread, { person: "Jane", assistant: "Aperture" })));
    const items = doc.paragraphs.filter((item) => item.list);
    expect(outline(doc)).toEqual([
      [0, "decimal", "The end date"],
      [1, "bullet", "lease one"],
      [1, "bullet", "lease two"],
      [0, "decimal", "The rent"],
    ]);
    // Word counts "The rent" as 2 because it is the same list as "The end date".
    expect(items[3]!.list!.id).toBe(items[0]!.list!.id);
  });

  test("bullets a model leaves against the margin do not restart the numbers after them", async () => {
    const doc = await exported(markdownToDocumentHtml("1. The end date\n- lease one\n- lease two\n\n2. The rent"));
    expect(outline(doc).map((row) => row[2])).toEqual(["The end date", "lease one", "lease two", "The rent"]);
    expect(doc.paragraphs.filter((item) => item.list?.format === "decimal").map((item) => item.list!.start)).toEqual([1, 2]);
  });

  test("the exported file opens in the editor again with every item and number", async () => {
    const { bytes } = await exported(`${beside}<p>Between</p><ol start="4"><li>Notice</li></ol>`);
    const { html } = await importDocxDocument(bytes);
    const holder = document.createElement("div");
    holder.innerHTML = html;
    const lines = Array.from(holder.querySelectorAll("p")).map((p) => p.textContent!.replace(/\s+/g, " ").trim()).filter(Boolean);
    expect(lines).toEqual([
      "1. Scope", "◦ Lease review", "◦ Title review", "2. Fees", "1. Partner $500", "2. Associate $300", "3. Term", "Between", "4. Notice",
    ]);
  });
});

describe("headings", () => {
  test("every heading level uses Word's own heading style", async () => {
    const doc = await exported("<h2>Two</h2><h3>Three</h3><h4>Four</h4><h5>Five</h5><h6>Six</h6><p>Body</p>");
    expect(doc.paragraphs.map((item) => [item.text, item.style])).toEqual([
      ["Fee agreement", "Heading1"], ["Two", "Heading2"], ["Three", "Heading3"], ["Four", "Heading4"], ["Five", "Heading5"], ["Six", "Heading6"], ["Body", null],
    ]);
    const defined = doc.all(doc.styles, "style").filter((style) => /^Heading\d$/.test(doc.val(style, "styleId") ?? ""));
    expect(defined.map((style) => [doc.val(doc.all(style, "name")[0]), doc.val(doc.all(style, "outlineLvl")[0])])).toEqual(
      [1, 2, 3, 4, 5, 6].map((level) => [`heading ${level}`, String(level - 1)]),
    );
  });

  test("a title is larger than a heading, and a heading than a subheading, as on the page", async () => {
    const doc = await exported("");
    const size = (level: number) =>
      Number(doc.val(doc.all(doc.all(doc.styles, "style").find((style) => doc.val(style, "styleId") === `Heading${level}`)!, "sz")[0]));
    expect(size(1)).toBeGreaterThan(size(2));
    expect(size(2)).toBeGreaterThan(size(3));
  });

  test("a heading's size comes from its style, so changing the style in Word changes it", async () => {
    const doc = await exported('<h2>Plain <span style="font-size: 30px">big</span></h2>');
    const runs = doc.all(doc.paragraphs[1].element, "r").map((run) => [doc.text(run), doc.all(run, "sz").length]);
    expect(runs).toEqual([["Plain ", 0], ["big", 1]]);
  });
});

describe("tables", () => {
  const grid = (doc: Awaited<ReturnType<typeof exported>>) =>
    doc.all(doc.body, "tr").map((row) =>
      doc.all(row, "tc").map((cell) => {
        const merge = doc.all(cell, "vMerge")[0];
        return [doc.text(cell), Number(doc.val(doc.all(cell, "gridSpan")[0]) ?? 1), merge ? (doc.val(merge) ?? "continue") : null];
      }),
    );

  test("merged cells stay merged", async () => {
    const doc = await exported(
      '<table><tbody><tr><th colspan="2">Fees</th><th>Note</th></tr><tr><td rowspan="2">Partner</td><td>$500</td><td>a</td></tr><tr><td>$550</td><td>b</td></tr></tbody></table>',
    );
    expect(grid(doc)).toEqual([
      [["Fees", 2, null], ["Note", 1, null]],
      [["Partner", 1, "restart"], ["$500", 1, null], ["a", 1, null]],
      [["", 1, "continue"], ["$550", 1, null], ["b", 1, null]],
    ]);
  });

  test("lines, paragraphs, and lists in a cell do not run together", async () => {
    const doc = await exported("<table><tbody><tr><td><p>One</p><p>Two</p><ol><li>Three</li><ul><li>Four</li></ul></ol></td><td>Five<div>Six</div></td></tr></tbody></table>");
    expect(grid(doc)[0].map((cell) => String(cell[0]).split("\n").map((line) => line.trim()))).toEqual([["One", "Two", "1. Three", "• Four"], ["Five", "Six"]]);
  });
});

test("paragraphs inside a quote do not run together", async () => {
  const doc = await exported("<blockquote><p>First line.</p><p>Second line.</p></blockquote>");
  expect(doc.paragraphs[1].text).toBe("First line.\nSecond line.");
});
