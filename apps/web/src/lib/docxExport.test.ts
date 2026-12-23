import { afterEach, expect, test, vi } from "vitest";
import { CANVAS_PNG, browserPictures, leaveBrowser } from "./__fixtures__/browserPictures";
import { buildDocxExportDocument } from "./docxExport";
import { sampleChartHtml } from "./documentChart";
import { readZip } from "./ooxmlZipRead";
import { chartBars, decodePng } from "./__fixtures__/pngPixels";

const SMALL_JPEG =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAADAAQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCvRRRX0x+Tn//Z";

function storedZipEntry(zip: Uint8Array, entryName: string) {
  const decoder = new TextDecoder();
  let offset = 0;
  while (offset + 30 <= zip.length) {
    const view = new DataView(zip.buffer, zip.byteOffset + offset);
    const signature = view.getUint32(0, true);
    if (signature !== 0x04034b50) break;
    const compression = view.getUint16(8, true);
    const size = view.getUint32(18, true);
    const nameLength = view.getUint16(26, true);
    const extraLength = view.getUint16(28, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength + extraLength;
    const name = decoder.decode(zip.slice(nameStart, nameStart + nameLength));
    if (name === entryName) {
      expect(compression).toBe(0);
      return decoder.decode(zip.slice(dataStart, dataStart + size));
    }
    offset = dataStart + size;
  }
  throw new Error(`Missing DOCX ZIP entry: ${entryName}`);
}

function expectWellFormedXml(xml: string) {
  const parsed = new DOMParser().parseFromString(xml, "application/xml");
  expect(parsed.querySelector("parsererror")).toBeNull();
}

test("builds a well-formed Word package with rich inline formatting and hard breaks", async () => {
  const { bytes } = await buildDocxExportDocument(
    "Fidelity Draft",
    `<section class="document-page" data-page-number="1">
      <h1>Fidelity Draft</h1>
      <p><strong>Bold</strong> <u>underlined</u>
        <span style="color: rgb(15, 118, 110)">teal</span>
        <code>const result = true</code>
        <sup class="document-citation">[1]</sup>
        <a href="https://example.com/research?mission=artemis&amp;year=2026">source link</a>
        <a href="javascript:alert(1)">unsafe link text</a>
      </p>
      <img src="data:image/jpeg;base64,${SMALL_JPEG}" alt="Embedded mission diagram">
      <hr class="document-page-break">
      <p>Second page text.</p>
      <table><thead><tr><th><em>Metric</em></th><th>Value</th></tr></thead>
        <tbody><tr><td>Range</td><td><strong>Far</strong></td></tr></tbody></table>
    </section>`,
  );

  expect(Array.from(bytes.slice(0, 2))).toEqual([0x50, 0x4b]);
  const documentXml = storedZipEntry(bytes, "word/document.xml");
  const relationshipsXml = storedZipEntry(bytes, "word/_rels/document.xml.rels");
  const stylesXml = storedZipEntry(bytes, "word/styles.xml");

  expectWellFormedXml(documentXml);
  expectWellFormedXml(relationshipsXml);
  expectWellFormedXml(stylesXml);
  expect(documentXml).toContain('<w:u w:val="single"/>');
  expect(documentXml).toContain('<w:color w:val="0F766E"/>');
  expect(documentXml).toContain('w:ascii="Consolas"');
  expect(documentXml).toContain('<w:vertAlign w:val="superscript"/>');
  expect(documentXml).toContain("unsafe link text");
  expect(documentXml.match(/<w:pageBreakBefore\/>/g)).toHaveLength(1);
  expect(documentXml).toContain('<w:pgSz w:w="12240" w:h="15840"/>');
  expect(relationshipsXml).toContain("relationships/hyperlink");
  expect(relationshipsXml).toContain('Target="media/image1.jpeg"');
  expect(relationshipsXml).not.toContain('Target="data:image');
  expect(relationshipsXml).toContain(
    'Target="https://example.com/research?mission=artemis&amp;year=2026"',
  );
  expect(relationshipsXml).not.toContain("javascript:");
  expect(documentXml).toContain('r:embed="rIdImg1"');
  expect(() => storedZipEntry(bytes, "word/media/image1.jpeg")).not.toThrow();
});

test("exports toolbar formatting: strike, subscript, highlight, size, and alignment", async () => {
  const { bytes } = await buildDocxExportDocument(
    "Formatting Draft",
    `<section class="document-page" data-page-number="1">
      <h1>Formatting Draft</h1>
      <p style="text-align: center">Centered summary</p>
      <p style="text-align: justify">Justified body copy for the layout.</p>
      <p><s>withdrawn</s> H<sub>2</sub>O
        <span style="background-color: #fde68a">key point</span>
        <span style="font-size: 24px">huge text</span>
        <span style="font-size: 12px">small text</span>
      </p>
      <blockquote style="text-align: right">Right-aligned quote</blockquote>
    </section>`,
  );

  const documentXml = storedZipEntry(bytes, "word/document.xml");
  expectWellFormedXml(documentXml);
  expect(documentXml).toContain("<w:strike/>");
  expect(documentXml).toContain('<w:vertAlign w:val="subscript"/>');
  expect(documentXml).toContain('<w:shd w:val="clear" w:color="auto" w:fill="FDE68A"/>');
  expect(documentXml).toContain('<w:jc w:val="center"/>');
  expect(documentXml).toContain('<w:jc w:val="both"/>');
  expect(documentXml).toContain('<w:jc w:val="right"/>');
  // 24px and 12px through the shared preview px→pt mapping (493.9pt / 728px).
  const hugeHalfPt = Math.round(24 * (493.9 / 728) * 2);
  const smallHalfPt = Math.round(12 * (493.9 / 728) * 2);
  expect(documentXml).toContain(`<w:sz w:val="${hugeHalfPt}"/>`);
  expect(documentXml).toContain(`<w:sz w:val="${smallHalfPt}"/>`);
});

test("diagram figures embed their rasterized image instead of dropping to a caption", async () => {
  const { bytes } = await buildDocxExportDocument(
    "Diagram Draft",
    `<section class="document-page" data-page-number="1">
      <h1>Diagram Draft</h1>
      <figure class="document-media-block document-diagram-figure" contenteditable="false" data-diagram-source="flowchart" data-diagram-rendered="true">
        <img class="document-diagram-image" src="data:image/jpeg;base64,${SMALL_JPEG}" alt="flowchart diagram">
        <figcaption>Flowchart diagram</figcaption>
      </figure>
    </section>`,
  );
  const documentXml = storedZipEntry(bytes, "word/document.xml");
  const relationshipsXml = storedZipEntry(bytes, "word/_rels/document.xml.rels");
  expect(relationshipsXml).toContain('Target="media/image1.jpeg"');
  expect(documentXml).toContain('r:embed="rIdImg1"');
  expect(documentXml).toContain("Flowchart diagram");
  expect(() => storedZipEntry(bytes, "word/media/image1.jpeg")).not.toThrow();
});

test("document figures preserve the complete image aspect ratio", async () => {
  const { bytes } = await buildDocxExportDocument(
    "Uncropped Figure",
    `<section class="document-page" data-page-number="1">
      <figure class="document-image-figure">
        <img src="data:image/jpeg;base64,${SMALL_JPEG}" alt="Complete image">
        <figcaption>Complete image</figcaption>
      </figure>
    </section>`,
  );

  const documentXml = storedZipEntry(bytes, "word/document.xml");
  const extent = documentXml.match(/<wp:extent cx="(\d+)" cy="(\d+)"\/>/);
  expect(extent).not.toBeNull();
  const width = Number(extent?.[1]);
  const height = Number(extent?.[2]);
  expect(width / height).toBeCloseTo(4 / 3, 2);
});

test("a picture sized and aligned in the editor keeps that size and alignment in Word", async () => {
  const { bytes } = await buildDocxExportDocument(
    "Sized Picture",
    `<section class="document-page" data-page-number="1">
      <figure class="document-media-block document-media-size-md document-media-align-right" contenteditable="false">
        <img src="data:image/jpeg;base64,${SMALL_JPEG}" alt="Half width picture">
      </figure>
    </section>`,
  );
  const documentXml = storedZipEntry(bytes, "word/document.xml");
  expectWellFormedXml(documentXml);
  const extent = documentXml.match(/<wp:extent cx="(\d+)" cy="(\d+)"\/>/);
  const width = Number(extent?.[1]);
  const height = Number(extent?.[2]);
  // Half of the 493.9pt printed column, at the picture's own 4:3 ratio.
  expect(width).toBe(Math.round(Math.round(728 * 0.5) * (493.9 / 728) * 12700));
  expect(width / height).toBeCloseTo(4 / 3, 1);
  const pictureParagraph = documentXml.slice(0, documentXml.indexOf("<wp:extent"));
  expect(pictureParagraph.slice(pictureParagraph.lastIndexOf("<w:p>"))).toContain('<w:jc w:val="right"/>');
});

test("re-joins paginator-split paragraphs so Word gets one flowing paragraph", async () => {
  const { bytes } = await buildDocxExportDocument(
    "Split Draft",
    `<section class="document-page" data-page-number="1">
      <h1>Split Draft</h1>
      <p style="text-align: justify;">The term of this Agreement shall commence on the date that</p>
    </section><section class="document-page" data-page-number="2">
      <p style="text-align: justify;" data-split-continuation="true"> the Owner executes this Agreement and shall terminate one year thereafter.</p>
      <p>Next clause.</p>
    </section>`,
  );
  const decoder = new TextDecoder();
  const documentXml = decoder.decode(bytes).match(/<w:document[\s\S]*<\/w:document>/)?.[0] ?? "";
  const seamStart = documentXml.indexOf("shall commence on the date that");
  const seamEnd = documentXml.indexOf("the Owner executes this Agreement");
  expect(seamStart).toBeGreaterThan(-1);
  expect(seamEnd).toBeGreaterThan(seamStart);
  // One paragraph across the old sheet boundary: no paragraph close between
  // the two halves, and the page break moves to the following clause.
  expect(documentXml.slice(seamStart, seamEnd)).not.toContain("</w:p>");
  expect(documentXml).not.toContain("data-split-continuation");
  expect(documentXml.match(/<w:pageBreakBefore\/>/g)).toHaveLength(1);
});

test("exports a signature rule as an underlined run Word can sign on", async () => {
  const { bytes } = await buildDocxExportDocument(
    "Engagement Letter",
    `<section class="document-page" data-page-number="1">
      <h1>Engagement Letter</h1>
      <p>Signature: <span class="document-signature-line">\u00a0\u00a0</span></p>
      <p><span class="document-signature-line">\u00a0\u00a0</span></p>
    </section>`,
  );

  const documentXml = storedZipEntry(bytes, "word/document.xml");
  expectWellFormedXml(documentXml);
  expect(documentXml).toContain('<w:u w:val="single"/>');
  // The rule keeps its width instead of collapsing to a single space, and a
  // paragraph holding nothing but a rule still survives the empty check.
  const ruleRuns = documentXml.match(/<w:t xml:space="preserve">\u00a0{20,}<\/w:t>/g) ?? [];
  expect(ruleRuns).toHaveLength(2);
});

test("a right-aligned amounts column exports right aligned to Word", async () => {
  const { bytes } = await buildDocxExportDocument(
    "March Invoice",
    `<section class="document-page" data-page-number="1">
      <h1>Invoice 1042</h1>
      <table class="document-data-table">
        <thead><tr><th>Description</th><th style="text-align: right">Amount</th></tr></thead>
        <tbody><tr><td>Advisory</td><td style="text-align: right">$4,800.00</td></tr></tbody>
      </table>
    </section>`,
  );

  const documentXml = storedZipEntry(bytes, "word/document.xml");
  expectWellFormedXml(documentXml);
  // Two right-aligned cells (header + body), and the description column is
  // left alone.
  expect(documentXml.match(/<w:jc w:val="right"\/>/g) ?? []).toHaveLength(2);
  expect(documentXml).toContain("$4,800.00");
});

test('MLA Word export starts with the student and preserves double spacing and indents', async () => {
  const { formatMlaDocument } = await import('./draftMla');
  const html = formatMlaDocument('<p>[Student Name]</p><p>Teacher</p><p>History</p><p>[Date]</p><h2>Crossing the River</h2><p>Body (Fischer 42).</p><h2>Works Cited</h2><p>Fischer. Washington’s Crossing. Oxford, 2004.</p>', 'MLA');
  const xml = storedZipEntry((await buildDocxExportDocument('Internal draft filename', html)).bytes, 'word/document.xml');
  expectWellFormedXml(xml);
  expect(xml).not.toContain('Internal draft filename');
  expect(xml).toContain('w:line="480"');
  expect(xml).toContain('w:ascii="Times New Roman"');
  expect(xml).toContain('w:sz w:val="24"');
  expect(xml).toContain('w:firstLine="720"');
  expect(xml).toContain('w:hanging="720"');
  expect(xml).toContain('w:top="1440"');
});

const SMALL_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEklEQVR4nGP4z8DAwMDAwMDAAAANAAH/Kd3wAAAAAElFTkSuQmCC";
const GENERATED = "/api/chat/generated-images/0123456789abcdef0123456789abcdef.jpg?token=v1.signed";

/** Every picture the Word body draws, with whether its bytes are in the file. */
function wordPictures(bytes: Uint8Array) {
  const documentXml = storedZipEntry(bytes, "word/document.xml");
  const relationshipsXml = storedZipEntry(bytes, "word/_rels/document.xml.rels");
  const targets = new Map(
    Array.from(relationshipsXml.matchAll(/Id="([^"]+)"[^>]*Target="([^"]+)"/g)).map((match) => [match[1], match[2]]),
  );
  const embedded = Array.from(documentXml.matchAll(/r:embed="([^"]+)"/g)).map((match) => {
    const target = targets.get(match[1]) ?? "";
    expect(() => storedZipEntry(bytes, `word/${target}`)).not.toThrow();
    return target;
  });
  return { embedded, linked: Array.from(documentXml.matchAll(/r:link="/g)).length, documentXml };
}

test("every kind of picture a draft holds is a picture part inside the Word file", async () => {
  const readPicture = vi.fn(async (src: string) =>
    src === GENERATED ? `data:image/jpeg;base64,${SMALL_JPEG}` : null,
  );
  const { bytes, warnings } = await buildDocxExportDocument(
    "Pictures",
    `<h1>Pictures</h1>
     <figure class="document-media-block document-picture"><img src="${GENERATED}" alt="AI-generated illustration"><figcaption>Generated.</figcaption></figure>
     <figure class="document-image-figure"><img src="data:image/jpeg;base64,${SMALL_JPEG}" alt="Web photo"><figcaption>Web.</figcaption></figure>
     <figure class="document-media-block document-diagram-figure"><img src="data:image/png;base64,${SMALL_PNG}" alt="Diagram"></figure>
     <p>Text before <img class="document-inline-image" src="${GENERATED}" alt="inline"> and after.</p>
     <ul><li>An item <img class="document-inline-image" src="data:image/jpeg;base64,${SMALL_JPEG}" alt="in a list"></li></ul>
     <table><tbody><tr><td>Cell</td><td><img src="data:image/png;base64,${SMALL_PNG}" alt="in a table"></td></tr></tbody></table>`,
    readPicture,
  );

  const { embedded, linked, documentXml } = wordPictures(bytes);
  expect(embedded).toHaveLength(6);
  expect(embedded.filter((target) => target.endsWith(".png"))).toHaveLength(2);
  expect(linked).toBe(0);
  expect(warnings).toEqual([]);
  expect(documentXml).toContain("Text before");
  expect(documentXml.indexOf("Text before")).toBeLessThan(documentXml.indexOf('descr="inline"'));
  expect(documentXml.indexOf('descr="inline"')).toBeLessThan(documentXml.indexOf("and after."));
  expect(storedZipEntry(bytes, "[Content_Types].xml")).toContain('Extension="png" ContentType="image/png"');
});

test("a picture that cannot be read is left out and the person is told how many", async () => {
  const { bytes, warnings } = await buildDocxExportDocument(
    "Pictures",
    `<h1>Pictures</h1>
     <figure class="document-media-block"><img src="/api/chat/generated-images/expired.jpg?token=v1.old" alt="Expired"></figure>
     <p>Inline <img src="https://images.example.test/gone.jpg" alt="Gone"></p>
     <figure class="document-image-figure"><img alt="Stripped"><figcaption>Stripped.</figcaption></figure>`,
    async () => null,
  );

  const { embedded, linked, documentXml } = wordPictures(bytes);
  expect(embedded).toHaveLength(0);
  // A linked picture needs a connection to the site to open; never use one.
  expect(linked).toBe(0);
  expect(warnings).toEqual(["3 pictures could not be read, so they were left out of the Word file."]);
  expect(documentXml).toContain("[Image unavailable: Expired]");
  expect(documentXml).toContain("[Image unavailable: Gone]");
});

test("one picture that cannot be read is reported in the singular", async () => {
  const { warnings } = await buildDocxExportDocument(
    "Pictures",
    `<figure class="document-media-block"><img src="/api/chat/generated-images/a.jpg?token=v1.old" alt="A"></figure>`,
    async () => null,
  );
  expect(warnings).toEqual(["1 picture could not be read, so it was left out of the Word file."]);
});

test("a picture in a table cell fits inside its column", async () => {
  // A 1000 x 500 PNG header is enough for the size; the bytes are carried as they are.
  const wide = `data:image/png;base64,${btoa(
    String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x03, 0xe8, 0, 0, 0x01, 0xf4, 8, 2, 0, 0, 0),
  )}`;
  const { bytes } = await buildDocxExportDocument(
    "Table",
    `<table><tbody><tr><td>Cell</td><td><img src="${wide}" alt="wide"></td></tr></tbody></table>`,
  );
  const documentXml = storedZipEntry(bytes, "word/document.xml");
  const extent = /<wp:extent cx="(\d+)"/.exec(documentXml);
  const columnEmu = (9878 / 2 / 1440) * 72 * 12700;
  expect(Number(extent?.[1])).toBeLessThanOrEqual(columnEmu);
});

test("a figure holding two pictures keeps both, captioned once", async () => {
  const { bytes } = await buildDocxExportDocument(
    "Pair",
    `<figure class="document-image-figure"><img src="data:image/jpeg;base64,${SMALL_JPEG}" alt="first"><img src="data:image/jpeg;base64,${SMALL_JPEG}" alt="second"><figcaption>Before and after.</figcaption></figure>`,
  );
  const { embedded, documentXml } = wordPictures(bytes);
  expect(embedded).toHaveLength(2);
  expect(documentXml.match(/Before and after\./g)).toHaveLength(1);
  expect(documentXml.indexOf('descr="second"')).toBeLessThan(documentXml.indexOf("Before and after."));
});

afterEach(() => leaveBrowser());

test("a picture the reader refuses stays out of the file; the browser never fetches it another way", async () => {
  const seen = browserPictures({ width: 10, height: 10 });
  const fetchSpy = vi.fn(async () => new Response(new Uint8Array([0xff, 0xd8, 0xff]), { headers: { "Content-Type": "image/jpeg" } }));
  vi.stubGlobal("fetch", fetchSpy);
  const refused = "http://127.0.0.1:9/internal-cors.png";
  const readPicture = vi.fn(async () => null);

  const { bytes, warnings } = await buildDocxExportDocument(
    "Refused",
    `<figure class="document-media-block"><img src="${refused}" alt="Internal"></figure>`,
    readPicture,
  );

  expect(wordPictures(bytes).embedded).toHaveLength(0);
  expect(warnings).toEqual(["1 picture could not be read, so it was left out of the Word file."]);
  expect(readPicture).toHaveBeenCalledTimes(1);
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(seen.loads).not.toContain(refused);
});

test("PNG or JPEG data that is not really a picture is left out and counted, never written as a broken box", async () => {
  const { bytes, warnings } = await buildDocxExportDocument(
    "Corrupt",
    `<p><img src="data:image/png;base64,${btoa("NOT_A_PNG_AT_ALL")}" alt="text"></p>
     <p><img src="data:image/jpeg;base64,${btoa("<html>Not a JPEG</html>")}" alt="markup"></p>
     <p><img src="data:image/png;base64,iVBORw0KGgo=" alt="bare signature"></p>
     <p><img src="data:image/png;base64,${SMALL_PNG}" alt="good"></p>`,
  );
  expect(wordPictures(bytes).embedded).toEqual(["media/image4.png"]);
  expect(warnings).toEqual(["3 pictures could not be read, so they were left out of the Word file."]);
});

test("a JPEG labelled as PNG is written as the JPEG it is", async () => {
  const { bytes, warnings } = await buildDocxExportDocument(
    "Mislabelled",
    `<p><img src="data:image/png;base64,${SMALL_JPEG}" alt="photo"></p>`,
  );
  expect(wordPictures(bytes).embedded).toEqual(["media/image1.jpeg"]);
  expect(warnings).toEqual([]);
});

test("an upper-case data address is still a picture held in the draft", async () => {
  const { bytes, warnings } = await buildDocxExportDocument(
    "Upper",
    `<p><img src="DATA:IMAGE/PNG;BASE64,${SMALL_PNG}" alt="shouting"></p>`,
    async () => null,
  );
  expect(wordPictures(bytes).embedded).toEqual(["media/image1.png"]);
  expect(warnings).toEqual([]);
});

test("a very tall drawing is redrawn within the size limit on both edges", async () => {
  const seen = browserPictures({ width: 1400, height: 70_000 }, ({ height }) => (height > 32_767 ? "data:," : CANVAS_PNG));
  const tall = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="70000"/>')}`;

  const { bytes, warnings } = await buildDocxExportDocument("Tall", `<p><img src="${tall}" alt="tall"></p>`);

  expect(warnings).toEqual([]);
  expect(wordPictures(bytes).embedded).toEqual(["media/image1.png"]);
  expect(seen.canvases.every((canvas) => canvas.width <= 1400 && canvas.height <= 1400)).toBe(true);
});

test("a canvas the browser cannot read back is a missing picture, reported", async () => {
  browserPictures({ width: 300, height: 200 }, () => "data:,");
  const gif = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
  const { bytes, warnings } = await buildDocxExportDocument("Unreadable", `<p><img src="${gif}" alt="gif"></p>`);
  expect(wordPictures(bytes).embedded).toHaveLength(0);
  expect(warnings).toEqual(["1 picture could not be read, so it was left out of the Word file."]);
});

test("a picture of no size is unreadable, not a blank box", async () => {
  const seen = browserPictures({ width: 0, height: 0 });
  const empty = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0"/>')}`;
  const { bytes, warnings } = await buildDocxExportDocument("Empty", `<p><img src="${empty}" alt="nothing"></p>`);
  expect(wordPictures(bytes).embedded).toHaveLength(0);
  expect(warnings).toEqual(["1 picture could not be read, so it was left out of the Word file."]);
  expect(seen.canvases).toEqual([]);
});

test("a transparent picture redrawn as PNG keeps its transparency", async () => {
  const seen = browserPictures({ width: 40, height: 40 });
  const webp = "data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==";
  await buildDocxExportDocument("Clear", `<p><img src="${webp}" alt="clear"></p>`);
  expect(seen.canvases).toEqual([{ width: 40, height: 40, type: "image/png", filled: false }]);
});

test("a figure inside a table cell or a list item keeps every picture and its caption", async () => {
  const figure = (name: string) =>
    `<figure><img src="data:image/jpeg;base64,${SMALL_JPEG}" alt="${name} a"><img src="data:image/png;base64,${SMALL_PNG}" alt="${name} b"><figcaption>${name} caption</figcaption></figure>`;
  const { bytes, warnings } = await buildDocxExportDocument(
    "Nested figures",
    `<table><tbody><tr><td>${figure("Cell")}</td></tr></tbody></table><ul><li>Item ${figure("Item")}</li></ul>`,
  );
  const { embedded, documentXml } = wordPictures(bytes);
  expect(embedded).toHaveLength(4);
  expect(warnings).toEqual([]);
  for (const name of ["Cell", "Item"]) {
    expect(documentXml).toContain(`descr="${name} b"`);
    expect(documentXml).toContain(`${name} caption`);
    expect(documentXml.indexOf(`descr="${name} b"`)).toBeLessThan(documentXml.indexOf(`${name} caption`));
  }
});

test("a picture in a table inside a table is written once", async () => {
  const unreadable = "/api/chat/generated-images/gone.jpg?token=v1.old";
  const { bytes, warnings } = await buildDocxExportDocument(
    "Nested table",
    `<table><tbody><tr><td>Outer <table><tbody><tr><td><img src="data:image/png;base64,${SMALL_PNG}" alt="inner"></td><td><img src="${unreadable}" alt="gone"></td></tr></tbody></table></td></tr></tbody></table>`,
    async () => null,
  );
  const { embedded, documentXml } = wordPictures(bytes);
  expect(embedded).toHaveLength(1);
  expect(documentXml.match(/descr="inner"/g)).toHaveLength(1);
  expect(warnings).toEqual(["1 picture could not be read, so it was left out of the Word file."]);
});

test("a picture in a quote or inside a link is in the file", async () => {
  const { bytes, warnings } = await buildDocxExportDocument(
    "Quoted",
    `<blockquote><img src="data:image/jpeg;base64,${SMALL_JPEG}" alt="quoted"></blockquote>
     <p><a href="https://example.test/report"><img src="data:image/png;base64,${SMALL_PNG}" alt="linked"></a></p>`,
  );
  const { embedded, documentXml } = wordPictures(bytes);
  expect(embedded).toHaveLength(2);
  expect(documentXml).toContain('descr="quoted"');
  expect(documentXml).toContain('descr="linked"');
  expect(warnings).toEqual([]);
});

test("a very tall picture is never taller than the page", async () => {
  // A 100 x 5000 PNG header: as tall as many pages at its natural size.
  const tall = `data:image/png;base64,${btoa(
    String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 100, 0, 0, 0x13, 0x88, 8, 2, 0, 0, 0),
  )}`;
  const { bytes } = await buildDocxExportDocument("Tall", `<p><img src="${tall}" alt="tall"></p><figure class="document-media-block document-media-size-large"><img src="${tall}" alt="sized"></figure>`);
  const documentXml = storedZipEntry(bytes, "word/document.xml");
  const extents = Array.from(documentXml.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"/g), (match) => [Number(match[1]), Number(match[2])]);
  // The tighter page (MLA, 1in margins) leaves 9in of text height.
  expect(extents).toHaveLength(2);
  extents.forEach(([cx, cy]) => {
    expect(cy).toBeLessThanOrEqual(9 * 914400);
    // Shape kept to the whole pixel the editor rounds a picture's width to.
    expect(cx / cy).toBeCloseTo(100 / 5000, 2);
  });
});

test("a chart inserted in the editor reaches the Word file as a picture of the same bars", async () => {
  const { bytes, warnings } = await buildDocxExportDocument(
    "Quarterly",
    `<section class="document-page" data-page-number="1"><h1>Quarterly</h1>${sampleChartHtml()}<p>After the chart.</p></section>`,
  );

  const { embedded, documentXml } = wordPictures(bytes);
  expect(warnings).toEqual([]);
  expect(embedded).toEqual([expect.stringMatching(/\.png$/)]);
  // As in the editor, the caption stands above the bars.
  expect(documentXml.indexOf("Inserted chart")).toBeGreaterThan(0);
  expect(documentXml.indexOf("Inserted chart")).toBeLessThan(documentXml.indexOf("<w:drawing>"));
  expect(documentXml.indexOf("<w:drawing>")).toBeLessThan(documentXml.indexOf("After the chart."));
  const parts = await readZip(bytes);
  const chart = decodePng(parts.get(`word/${embedded[0]}`)!);
  const bars = chartBars(chart);
  // The editor's five bars, in order, at 42%, 70%, 54%, 86%, and 62% of the
  // same height: each stands as tall, against the tallest, as on screen.
  expect(bars).toHaveLength(5);
  const tallest = Math.max(...bars.map((bar) => bar.height));
  bars.map((bar) => bar.height / tallest).forEach((ratio, index) => {
    expect(Math.abs(ratio - [42, 70, 54, 86, 62][index] / 86)).toBeLessThan(0.02);
  });
  // Shown at the editor's size: the column's width, 230 px tall.
  const extent = /<wp:extent cx="(\d+)" cy="(\d+)"\/>/.exec(documentXml)!;
  expect(Number(extent[1]) / Number(extent[2])).toBeCloseTo(726 / 230, 1);
});

test("a chart reaches the Word file in a browser with no compression support", async () => {
  vi.stubGlobal("CompressionStream", undefined);
  try {
    const { bytes, warnings } = await buildDocxExportDocument("Quarterly", `<h1>Quarterly</h1>${sampleChartHtml()}`);

    const { embedded } = wordPictures(bytes);
    expect(warnings).toEqual([]);
    expect(embedded).toEqual([expect.stringMatching(/\.png$/)]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("a chart that could not be drawn is named in the Word file's warning", async () => {
  // The chart's picture is made in the page; if that ever fails, the person is told.
  const btoa = vi.spyOn(globalThis, "btoa").mockImplementation(() => {
    throw new RangeError("out of memory");
  });
  try {
    const { warnings } = await buildDocxExportDocument("Quarterly", `<h1>Quarterly</h1>${sampleChartHtml()}`);

    expect(warnings).toEqual(["1 chart could not be drawn, so it was left out of the Word file."]);
  } finally {
    btoa.mockRestore();
  }
});

/** What each line of a Word paragraph shows: its words, or [picture]. */
function paragraphLines(paragraphXml: string) {
  return paragraphXml
    .replace(/<w:drawing>[\s\S]*?<\/w:drawing>/g, "[picture]")
    .split("<w:br/>")
    .map((line) => Array.from(line.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>|\[picture\]/g), (match) => match[1] ?? match[0]).join(""));
}

test("a chart in a table cell or a list item keeps its caption on its own line above the bars", async () => {
  const { bytes } = await buildDocxExportDocument(
    "Quarterly",
    `<table><tr><td>${sampleChartHtml()}</td></tr></table><ul><li>Overview item${sampleChartHtml()}</li></ul>`,
  );

  const { documentXml } = wordPictures(bytes);
  const cell = /<w:tc>[\s\S]*?<\/w:tc>/.exec(documentXml)![0];
  const item = /<w:p>(?:(?!<w:p>)[\s\S])*?Overview item[\s\S]*?<\/w:p>/.exec(documentXml)![0];
  expect(paragraphLines(cell)).toEqual(["Inserted chart", "[picture]"]);
  // The bullet is Word's own, not a character in the text.
  expect(paragraphLines(item)).toEqual(["Overview item", "Inserted chart", "[picture]"]);
});
