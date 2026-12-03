import { expect, test, vi } from "vitest";
import { LETTER_PAGE_SETUP, pageSetupMarkerHtml } from "./documentPageSetup";
import { buildSourceLayoutDocx } from "./docxSourceExport";
import { readZip } from "./ooxmlZipRead";
import { sampleChartHtml } from "./documentChart";
import { chartBars, decodePng } from "./__fixtures__/pngPixels";

const PNG_1X1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const MARKER = pageSetupMarkerHtml({
  ...LETTER_PAGE_SETUP,
  widthPt: 612,
  heightPt: 1008,
  marginLeftPt: 90,
  marginRightPt: 90,
  headerHtml: "<p>Agreement</p>",
  footerHtml:
    '<p style="text-align: center">Page <span class="document-field-page">2</span> of <span class="document-field-pages">5</span></p>',
  firstHeaderHtml: `<p style="text-align: center"><img src="${PNG_1X1}" alt="Logo" style="width: 200px; height: 50px"></p>`,
  firstFooterHtml: "",
});

const BODY = [
  '<section class="document-page" data-page-number="1">',
  '<h1 style="margin-top: 0px; margin-bottom: 17.69px; text-align: center; font-size: 23.58px; font-weight: normal; color: #1F3864"><strong>MASTER AGREEMENT</strong></h1>',
  '<p style="margin-top: 0px; margin-bottom: 4.42px">Definitions<span class="document-tab document-tab-right document-tab-at-9350" style="display: inline-block; width: 580px; border-bottom: 1.5px dotted currentcolor">\t</span>1</p>',
  '<p style="margin-top: 0px; margin-bottom: 0px; margin-left: 106.13px; text-indent: -53.06px; line-height: 1.241"><span class="document-list-marker">1.1</span><span class="document-tab document-tab-left document-tab-at-1440" style="display: inline-block; width: 26.53px">\t</span>Services means the <span style="font-variant: small-caps; background-color: #ffff00">legal services</span>.</p>',
  "</section>",
  '<section class="document-page" data-page-number="2">',
  '<table style="width: 515.89px; border-collapse: collapse; table-layout: fixed"><colgroup><col style="width: 294.8px"><col style="width: 221.09px"></colgroup><tbody>',
  '<tr><td style="border-top: 0.75px solid #000000; background-color: #1F3864; padding: 0px 7.96px 0px 7.96px"><p style="margin-top: 0px; margin-bottom: 0px; color: #FFFFFF">Matter</p></td><td rowspan="2" style="vertical-align: middle"><p>Merged</p></td></tr>',
  '<tr><td><p>Corporate</p></td></tr>',
  '<tr><td colspan="2"><p>Total</p></td></tr>',
  "</tbody></table>",
  "</section>",
  '<section class="document-page" data-page-number="3" data-page-break-before="manual">',
  '<p style="margin-top: 0px; margin-bottom: 35.38px; text-align: center"><strong><u>SIGNATURE PAGE</u></strong></p>',
  "</section>",
].join("");

async function exported() {
  const { bytes, warnings } = await buildSourceLayoutDocx(`${MARKER}${BODY}`);
  const parts = await readZip(bytes);
  const text = (name: string) => new TextDecoder().decode(parts.get(name) ?? new Uint8Array());
  return { parts, text, warnings };
}

test("the Word file gets the source page, margins, headers, and live page fields", async () => {
  const { parts, text } = await exported();
  const document = text("word/document.xml");

  expect(document).toContain('<w:pgSz w:w="12240" w:h="20160"/>');
  expect(document).toContain('w:left="1800"');
  expect(document).toContain('<w:headerReference w:type="default"');
  expect(document).toContain('<w:headerReference w:type="first"');
  expect(document).toContain('<w:footerReference w:type="first"');
  expect(document).toContain("<w:titlePg/>");
  const footerName = Array.from(parts.keys()).find((name) => /word\/footer\d\.xml/.test(name) && text(name).includes("Page"));
  expect(footerName).toBeTruthy();
  const footer = text(footerName as string);
  expect(footer).toContain("<w:instrText xml:space=\"preserve\"> PAGE </w:instrText>");
  expect(footer).toContain("<w:instrText xml:space=\"preserve\"> NUMPAGES </w:instrText>");
  // The letterhead picture travels inside the first-page header part.
  expect(Array.from(parts.keys()).some((name) => /^word\/media\/source-image\d+\.png$/.test(name))).toBe(true);
  expect(text("[Content_Types].xml")).toContain('Extension="png"');
});

test("paragraphs keep spacing, indents, tab stops, and run formatting", async () => {
  const { text } = await exported();
  const document = text("word/document.xml");

  // No title heading is invented for an imported document.
  expect(document.match(/MASTER AGREEMENT/g)).toHaveLength(1);
  expect(document).toContain('<w:pStyle w:val="Heading1"/>');
  expect(document).toContain('<w:tab w:val="right" w:leader="dot" w:pos="9350"/>');
  expect(document).toContain('<w:tab w:val="left" w:pos="1440"/>');
  expect(document).toContain('<w:ind w:left="1440" w:hanging="720"/>');
  expect(document).toMatch(/<w:spacing w:before="0" w:after="480" w:line="\d+" w:lineRule="auto"\/>/);
  expect(document).toContain("<w:smallCaps/>");
  expect(document).toContain('<w:shd w:val="clear" w:color="auto" w:fill="FFFF00"/>');
  expect(document).toContain('<w:color w:val="1F3864"/>');
});

test("tables keep the grid, merges, shading, and only authored page breaks", async () => {
  const { text } = await exported();
  const document = text("word/document.xml");

  expect(document).toContain('<w:gridCol w:w="4000"/>');
  expect(document).toContain('<w:gridCol w:w="3000"/>');
  expect(document).toContain('<w:vMerge w:val="restart"/>');
  expect(document).toContain("<w:vMerge/>");
  expect(document).toContain('<w:gridSpan w:val="2"/>');
  expect(document).toContain('<w:shd w:val="clear" w:color="auto" w:fill="1F3864"/>');
  expect(document).toContain('<w:vAlign w:val="center"/>');
  // Sheet 2 began by automatic layout (no break); sheet 3 by the author.
  expect(document.match(/<w:pageBreakBefore\/>/g)).toHaveLength(1);
  expect(document.indexOf("<w:pageBreakBefore/>")).toBeGreaterThan(document.indexOf("Total"));
});

test("characters XML forbids never reach the Word file", async () => {
  const { bytes } = await buildSourceLayoutDocx(`${MARKER}<p>Clause\u0003 text\u001f here</p>`);
  const parts = await readZip(bytes);
  const document = new TextDecoder().decode(parts.get("word/document.xml"));
  expect(document).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);
  expect(document).toContain("Clause text here");
});

test("signature lines, kept-together blocks, and Word compatibility settings", async () => {
  const body = [
    '<p class="document-keep-next">IN WITNESS WHEREOF, the Parties agree.</p>',
    '<table class="document-signature-table" style="width: 100%"><colgroup><col style="width: 50%"><col style="width: 50%"></colgroup><tbody><tr>',
    '<td style="padding: 0px"><p>By:&nbsp;<span class="document-tab document-tab-right document-tab-at-4500 document-signature-rule" style="display: inline-block; width: 300px; border-bottom: 0.75px solid currentcolor">\t</span></p></td>',
    "<td></td></tr></tbody></table>",
  ].join("");
  const letter = '<p>Very truly yours,</p><p>Name: <span class="document-signature-line">\u00a0\u00a0\u00a0\u00a0</span></p>';
  const { bytes } = await buildSourceLayoutDocx(`${MARKER}${letter}${body}`);
  const parts = await readZip(bytes);
  const text = (name: string) => new TextDecoder().decode(parts.get(name));
  const document = text("word/document.xml");

  expect(document).toMatch(/<w:keepNext\/>.*IN WITNESS WHEREOF/);
  expect(document).toContain("<w:cantSplit/>");
  expect(document).toContain('<w:tab w:val="right" w:leader="underscore" w:pos="4500"/>');
  // A fill-in rule is an underlined tab, one unbroken line in Word.
  expect(document).toMatch(/<w:u w:val="single"\/>[^]*?<w:tab\/>/);
  // A closing table is followed by a one-point paragraph, never a blank page.
  expect(document).toMatch(/<\/w:tbl><w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"\/>/);
  expect(text("word/settings.xml")).toContain("<w:doNotExpandShiftReturn/><w:doNotUseHTMLParagraphAutoSpacing/>");
});

test("an imported document's pictures from this site are held inside the Word file", async () => {
  const generated = "/api/chat/generated-images/0123456789abcdef0123456789abcdef.png?token=v1.signed";
  const { bytes, warnings } = await buildSourceLayoutDocx(
    `${MARKER}<section class="document-page"><p>Signed <img src="${generated}" alt="Seal" style="width: 40px; height: 40px"></p></section>`,
    async (src) => (src === generated ? PNG_1X1 : null),
  );
  const parts = await readZip(bytes);
  const rels = new TextDecoder().decode(parts.get("word/_rels/document.xml.rels"));

  expect(warnings).toEqual([]);
  const imageRel = /Type="[^"]+\/image" Target="([^"]+)"(?! TargetMode)/.exec(rels);
  expect(imageRel).not.toBeNull();
  expect(parts.has(`word/${imageRel![1]}`)).toBe(true);
});

test("an imported document's unreadable pictures are counted, never linked to the web", async () => {
  const { bytes, warnings } = await buildSourceLayoutDocx(
    `${MARKER}<section class="document-page"><p><img src="https://images.example.test/a.png" alt="A"></p><p><img src="/api/chat/generated-images/b.png?token=v1.old" alt="B"></p></section>`,
    async () => null,
  );
  const parts = await readZip(bytes);
  const rels = new TextDecoder().decode(parts.get("word/_rels/document.xml.rels"));

  expect(rels).not.toContain("images.example.test");
  expect(warnings).toEqual(["2 pictures could not be read, so they were left out of the Word file."]);
});

/** A PNG header of the given pixel size: enough for the export to size it. */
function pngOfSize(width: number, height: number) {
  const be = (value: number) => [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
  const header = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...be(width), ...be(height), 8, 2, 0, 0, 0];
  return `data:image/png;base64,${btoa(String.fromCharCode(...header))}`;
}

/** Each picture's written size in EMU, in document order. */
async function extents(body: string) {
  const { bytes, warnings } = await buildSourceLayoutDocx(`${MARKER}<section class="document-page">${body}</section>`);
  const parts = await readZip(bytes);
  const document = new TextDecoder().decode(parts.get("word/document.xml"));
  const sizes = Array.from(document.matchAll(/<wp:extent cx="(-?\d+)" cy="(-?\d+)"\/>/g), (match) => ({
    cx: Number(match[1]),
    cy: Number(match[2]),
  }));
  const media = Array.from(parts.keys()).filter((name) => name.startsWith("word/media/"));
  return { sizes, media, document, warnings, parts };
}

// MARKER's page: 612 pt wide with 90 pt margins leaves a 432 pt column; 1008 pt tall.
const COLUMN_EMU = 432 * 12700;

test("a large picture with no size of its own fits the column, keeping its shape", async () => {
  const { sizes } = await extents(`<p><img src="${pngOfSize(2400, 1800)}" alt="Site plan"></p>`);
  expect(sizes).toHaveLength(1);
  expect(sizes[0].cx).toBeLessThanOrEqual(COLUMN_EMU);
  expect(sizes[0].cx).toBeGreaterThan(COLUMN_EMU * 0.99);
  expect(sizes[0].cy / sizes[0].cx).toBeCloseTo(0.75, 3);
});

test("a picture given only its width keeps its shape", async () => {
  const { sizes } = await extents(`<p><img src="${pngOfSize(2000, 1000)}" alt="Wide" style="width: 200px"></p>`);
  expect(sizes[0].cy / sizes[0].cx).toBeCloseTo(0.5, 3);
});

test("a size of zero or less is ignored, never written", async () => {
  const { sizes } = await extents(
    `<p><img src="${pngOfSize(400, 200)}" alt="Bad width" style="width: -50px; height: 40px"></p>` +
      `<p><img src="${pngOfSize(400, 200)}" alt="Zero" width="0" height="0"></p>`,
  );
  expect(sizes).toHaveLength(2);
  sizes.forEach((size) => expect(size.cx > 0 && size.cy > 0).toBe(true));
  expect(sizes[0].cx / sizes[0].cy).toBeCloseTo(2, 3);
  expect(sizes[1].cx / sizes[1].cy).toBeCloseTo(2, 3);
});

test("a tall picture is never taller than the page", async () => {
  const { sizes } = await extents(`<p><img src="${pngOfSize(300, 9000)}" alt="Tall"></p>`);
  const pageEmu = (1008 - 72 - 72) * 12700;
  expect(sizes[0].cy).toBeLessThanOrEqual(pageEmu);
  expect(sizes[0].cx / sizes[0].cy).toBeCloseTo(300 / 9000, 3);
});

test("a picture in a table cell fits its cell", async () => {
  const { sizes } = await extents(
    `<table style="width: 576px"><colgroup><col style="width: 288px"><col style="width: 288px"></colgroup><tbody><tr><td>Name</td><td><img src="${pngOfSize(1600, 800)}" alt="Cell"></td></tr></tbody></table>`,
  );
  // 288 px column less the cell's default padding, in points, in EMU.
  expect(sizes[0].cx).toBeLessThanOrEqual(Math.round(((288 - 2 * 7.96) / (728 / 493.9)) * 12700));
});

test("a figure keeps every picture, and a figure in a list item is written with its caption", async () => {
  const { media, document, warnings } = await extents(
    `<figure><img src="${PNG_1X1}" alt="First"><img src="${pngOfSize(20, 10)}" alt="Second"><figcaption>Both</figcaption></figure>` +
      `<ul><li>Item <figure><img src="${PNG_1X1}" alt="InList"><figcaption>Listed</figcaption></figure></li></ul>`,
  );
  expect(warnings).toEqual([]);
  expect(document).toContain('descr="First"');
  expect(document).toContain('descr="Second"');
  expect(document).toContain('descr="InList"');
  expect(document).toContain("Listed");
  expect(document.match(/<wp:inline /g)).toHaveLength(3);
  expect(media.length).toBeGreaterThanOrEqual(2);
});

test("a chart inserted in the editor reaches the Word file as a picture of the same bars", async () => {
  const { sizes, media, document, warnings, parts } = await extents(`<p>Before.</p>${sampleChartHtml()}<p>After.</p>`);

  expect(warnings).toEqual([]);
  // The page's header carries a 1x1 logo; the chart is the body's one picture.
  const pictures = media.map((name) => decodePng(parts.get(name)!)).filter((picture) => picture.width > 1);
  expect(pictures).toHaveLength(1);
  // As in the editor, the caption stands above the bars.
  expect(document.indexOf("Inserted chart")).toBeGreaterThan(document.indexOf("Before."));
  expect(document.indexOf("Inserted chart")).toBeLessThan(document.indexOf("<w:drawing>"));
  const bars = chartBars(pictures[0]);
  expect(bars).toHaveLength(5);
  const tallest = Math.max(...bars.map((bar) => bar.height));
  bars.map((bar) => bar.height / tallest).forEach((ratio, index) => {
    expect(Math.abs(ratio - [42, 70, 54, 86, 62][index] / 86)).toBeLessThan(0.02);
  });
  // The editor's chart is 230 px tall across the text column; here it fits the column.
  expect(sizes).toHaveLength(1);
  expect(sizes[0].cx).toBeLessThanOrEqual(COLUMN_EMU);
  expect(sizes[0].cx / sizes[0].cy).toBeCloseTo(726 / 230, 1);
});

test("a chart reaches the Word file in a browser with no compression support", async () => {
  vi.stubGlobal("CompressionStream", undefined);
  try {
    const { media, warnings, parts } = await extents(`<p>Before.</p>${sampleChartHtml()}`);

    expect(warnings).toEqual([]);
    expect(media.map((name) => decodePng(parts.get(name)!)).filter((picture) => picture.width > 1)).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("a chart that could not be drawn is named in the Word file's warning", async () => {
  const btoa = vi.spyOn(globalThis, "btoa").mockImplementation(() => {
    throw new RangeError("out of memory");
  });
  try {
    const { warnings } = await extents(`<p>Before.</p>${sampleChartHtml()}`);

    expect(warnings).toContain("1 chart could not be drawn, so it was left out of the Word file.");
  } finally {
    btoa.mockRestore();
  }
});

test("a page break at the end of the header does not carry into the footer", async () => {
  const marker = pageSetupMarkerHtml({
    ...LETTER_PAGE_SETUP,
    headerHtml: '<p>Header text</p><hr class="document-page-break">',
    footerHtml: "<p>Footer text</p>",
    firstHeaderHtml: null,
    firstFooterHtml: null,
  });

  const { bytes } = await buildSourceLayoutDocx(`${marker}<p>Body</p>`);

  const parts = await readZip(bytes);
  const footer = Array.from(parts.keys()).find((name) => /^word\/footer\d+\.xml$/.test(name))!;
  expect(new TextDecoder().decode(parts.get(footer))).toContain("Footer text");
  expect(new TextDecoder().decode(parts.get(footer))).not.toContain("pageBreakBefore");
});

test("a chart's caption looks as in the editor: grey, small, and on the left", async () => {
  const { document } = await extents(`<p>Before.</p>${sampleChartHtml()}`);

  const caption = /<w:p>(?:(?!<w:p>)[\s\S])*?Inserted chart[\s\S]*?<\/w:p>/.exec(document)![0];
  expect(caption).toContain('<w:color w:val="52677A"/>');
  const size = (paragraph: string) => Number(/<w:sz w:val="(\d+)"\/>/.exec(paragraph)?.[1] ?? 0);
  const before = /<w:p>(?:(?!<w:p>)[\s\S])*?Before\.[\s\S]*?<\/w:p>/.exec(document)![0];
  expect(size(caption)).toBeGreaterThan(0);
  expect(size(caption)).toBeLessThan(size(before));
  expect(caption).not.toContain('<w:jc w:val="center"/>');
});

test("a chart in a header or footer reaches the Word file as a picture too", async () => {
  const marker = pageSetupMarkerHtml({
    ...LETTER_PAGE_SETUP,
    headerHtml: sampleChartHtml(),
    footerHtml: "<p>Footer text</p>",
    firstHeaderHtml: null,
    firstFooterHtml: null,
  });

  const { bytes, warnings } = await buildSourceLayoutDocx(`${marker}<p>Body</p>`);

  expect(warnings).toEqual([]);
  const parts = await readZip(bytes);
  const header = Array.from(parts.keys()).find((name) => /^word\/header\d+\.xml$/.test(name))!;
  const xml = new TextDecoder().decode(parts.get(header));
  expect(xml).toContain("<w:drawing>");
  expect(xml).toContain("Inserted chart");
  const media = Array.from(parts.keys()).filter((name) => name.startsWith("word/media/"));
  expect(media.map((name) => chartBars(decodePng(parts.get(name)!)).length)).toEqual([5]);
});
