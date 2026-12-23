import { describe, expect, test } from "vitest";
import { cleanPastedHtml } from "./pasteCleanup";
import { lostPictures, withWordLists } from "./wordPaste";

// Clipboard HTML as Word writes it: a list item is a paragraph that names its
// list and level, with the marker typed inside it.
const item = (marker: string, text: string, { level = 1, list = 0, tag = "p" } = {}) =>
  `<${tag} class=MsoListParagraphCxSpMiddle style='margin-left:${level * 0.5}in;text-indent:-.25in;mso-list:l${list} level${level} lfo${list + 1}'>` +
  `<![if !supportLists]><span style='font-family:Symbol;mso-bidi-font-family:Symbol'><span style='mso-list:Ignore'>${marker}` +
  `<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>${text}<o:p></o:p></${tag}>\n`;
const plain = (text: string) => `<p class=MsoNormal>${text}<o:p></o:p></p>\n`;
const word = (body: string, css = "") =>
  `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style><!--${css}--></style></head><body lang=EN-US><!--StartFragment-->${body}<!--EndFragment--></body></html>`;
const paste = (body: string, css = "") => cleanPastedHtml(withWordLists(word(body, css))).replace(/>\s+</g, "><");

describe("lists copied from Word", () => {
  test("bullets and sub-bullets become a real list", () => {
    const list = item("·", "Lease") + item("o", "Term", { level: 2 }) + item("o", "Rent", { level: 2 }) + item("·", "Deposit");
    expect(paste(plain("Before") + list + plain("After"))).toBe(
      "<p>Before</p><ul><li>Lease<ul><li>Term</li><li>Rent</li></ul></li><li>Deposit</li></ul><p>After</p>",
    );
  });

  test("a numbered list keeps each number, around a paragraph and after a restart", () => {
    const body = item("1.", "Scope") + item("a.", "Lease", { level: 2 }) + item("b.", "Title", { level: 2 }) + item("2.", "Fees") + plain("A paragraph.") + item("3.", "Term") + item("7.", "Notice");
    expect(paste(body)).toBe(
      '<ol><li>Scope<ol type="a"><li>Lease</li><li>Title</li></ol></li><li>Fees</li></ol><p>A paragraph.</p><ol start="3"><li>Term</li><li value="7">Notice</li></ol>',
    );
  });

  test("letters and Roman numerals are told apart, by Word's own list where it says", () => {
    expect(paste(item("(i)", "One") + item("(ii)", "Two"))).toBe('<ol type="i"><li>One</li><li>Two</li></ol>');
    expect(paste(item("h)", "Eight") + item("i)", "Nine"))).toBe('<ol type="a" start="8"><li>Eight</li><li>Nine</li></ol>');
    expect(paste(item("I.", "First") + item("IV.", "Fourth"))).toBe('<ol type="I"><li>First</li><li value="4">Fourth</li></ol>');
    const letters = "@list l0:level1 {mso-level-number-format:alpha-lower;}";
    expect(paste(item("i.", "Ninth"), letters)).toBe('<ol type="a" start="9"><li>Ninth</li></ol>');
    const roman = "@list l0:level1 {mso-level-number-format:roman-lower;}";
    expect(paste(item("v.", "Fifth"), roman)).toBe('<ol type="i" start="5"><li>Fifth</li></ol>');
  });

  test("a number a list cannot show stays as words, so a cross-reference still finds it", () => {
    const body = item("1.", "Rent") + item("1.1", "Base rent", { level: 2 }) + item("2.", "Term");
    expect(paste(body)).toBe('<ol><li>Rent</li></ol><p>1.1 Base rent</p><ol start="2"><li>Term</li></ol>');
    expect(paste(item("Article I.", "Definitions", { tag: "h1" }))).toBe("<h1>Article I. Definitions</h1>");
  });

  test("formatting inside an item stays, and one list next to another stays its own", () => {
    const body = item("·", "<b>Lease</b> of <i>May 3</i>") + item("1.", "Call", { list: 1 });
    expect(paste(body)).toBe("<ul><li><b>Lease</b> of <i>May 3</i></li></ul><ol><li>Call</li></ol>");
    expect(paste(item("1.", "A") + item("1.", "B", { list: 1 }))).toBe("<ol><li>A</li></ol><ol><li>B</li></ol>");
  });

  test("a paste that is not from Word is left as it is", () => {
    const html = "<ul><li>One</li></ul><p>Two</p>";
    expect(withWordLists(html)).toBe(html);
  });
});

describe("pictures a paste could not bring", () => {
  const lost = (html: string) => lostPictures(html, cleanPastedHtml(html));

  test("a picture Word names by a file on the computer is counted", () => {
    expect(lost(word('<p><![if !vml]><img width=300 height=200 src="file:///C:/Temp/clip_image001.png"><![endif]>Plan</p>'))).toBe(1);
    expect(lost('<p>Plan</p><img src="cid:one"><img src="file:///two.png">')).toBe(2);
  });

  test("a picture that came along, and a page's invisible counter, are not", () => {
    expect(lost('<img src="https://example.test/a.png" alt="Dock">')).toBe(0);
    expect(lost('<p>Hi</p><img src="file:///t.gif" width="1" height="1">')).toBe(0);
    expect(lost("<p>Hi</p>")).toBe(0);
  });
});
