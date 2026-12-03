import { expect, test } from "vitest";
import { sampleChartHtml } from "./documentChart";
import { cleanPastedHtml, plainTextToParagraphHtml } from "./pasteCleanup";

test("pasted HTML keeps structure and emphasis but drops the source's fonts and colors", () => {
  const html = cleanPastedHtml(
    '<meta charset="utf-8"><b style="font-weight:normal" id="docs-internal-guid-1">' +
      '<p style="line-height:1.38;margin-top:0pt"><span style="font-size:11pt;font-family:Arial;color:#000000;background-color:transparent;font-weight:700">Revenue</span>' +
      '<span style="font-size:11pt;font-family:Arial;color:#000000"> grew </span>' +
      '<span style="font-style:italic;font-family:Arial">quickly</span></p>' +
      '<ul><li style="list-style-type:disc"><span style="font-family:Arial">First</span></li></ul></b>',
  );
  expect(html).toContain("<strong>Revenue</strong>");
  expect(html).toContain("<em>quickly</em>");
  expect(html).toContain("<ul><li>First</li></ul>");
  expect(html).not.toMatch(/font-family|font-size|color|<b\b|docs-internal/);
});

test("pasted alignment survives on blocks, classes from other sites do not", () => {
  const html = cleanPastedHtml('<p class="lead text-muted" style="text-align:center;font-size:20px">Centered</p><div>Loose line</div>');
  expect(html).toBe('<p style="text-align: center;">Centered</p><p>Loose line</p>');
});

test("plain text pastes as paragraphs, and a single line stays inline", () => {
  expect(plainTextToParagraphHtml("One line <b>")).toBe("One line &lt;b&gt;");
  expect(plainTextToParagraphHtml("First para\nsame para\n\nSecond")).toBe(
    "<p>First para<br>same para</p><p>Second</p>",
  );
});

test("pasting never brings another document's page setup along", () => {
  const pasted =
    '<div class="document-page-setup" style="width: 612pt"><div class="document-page-footer"><p>Page 1</p></div></div><p>Copied clause.</p>';
  const cleaned = cleanPastedHtml(pasted);
  expect(cleaned).toBe("<p>Copied clause.</p>");
});

test("a pasted picture named only in srcset keeps one address from it as its source", () => {
  const html = cleanPastedHtml(
    '<p>Before</p><img alt="Harbor" srcset="https://pictures.example.test/harbor-480.jpg 480w, ' +
      'https://pictures.example.test/harbor,crop-1200.jpg 1200w, https://pictures.example.test/harbor-2400.jpg 2400w">',
  );
  expect(html).toContain('<img alt="Harbor" src="https://pictures.example.test/harbor,crop-1200.jpg">');
  expect(html).not.toContain("srcset");
});

test("density srcset and a picture element's sources give a pasted picture its source", () => {
  expect(cleanPastedHtml('<img alt="Seal" src="" srcset="https://example.test/seal.png, https://example.test/seal@2x.png 2x, https://example.test/seal@3x.png 3x">'))
    .toContain('src="https://example.test/seal@2x.png"');
  const picture = cleanPastedHtml(
    '<picture><source type="image/jxl" srcset="https://example.test/map.jxl"><source type="image/webp" srcset="https://example.test/map.webp 1x">' +
      '<img alt="Map"></picture>',
  );
  expect(picture).toBe('<img alt="Map" src="https://example.test/map.webp">');
});

test("a pasted picture keeps its own usable source and a srcset with no usable address adds nothing", () => {
  expect(cleanPastedHtml('<img alt="Kept" src="https://example.test/kept.jpg" srcset="https://example.test/other.jpg 2x">')).toBe(
    '<img alt="Kept" src="https://example.test/kept.jpg">',
  );
  expect(cleanPastedHtml('<p>Text</p><img alt="Gone" srcset="javascript:alert(1) 1x, /relative/only.jpg 2x">')).toBe("<p>Text</p>");
});

test("a chart copied from a draft is pasted whole, bars and all", () => {
  const pasted = cleanPastedHtml(`<p>Before.</p>${sampleChartHtml()}<p>After.</p>`);

  const holder = document.createElement("div");
  holder.innerHTML = pasted;
  const bars = holder.querySelectorAll<HTMLElement>("figure.document-chart-block > .document-chart-bars > span");
  expect(Array.from(bars, (bar) => bar.style.height)).toEqual(["42%", "70%", "54%", "86%", "62%"]);
  expect(holder.querySelector("figure.document-chart-block > figcaption")?.textContent).toBe("Inserted chart");
  expect(holder.querySelectorAll("p")).toHaveLength(2);
});

/** The address of each picture a paste leaves, in order. */
function pastedPictures(html: string) {
  const holder = document.createElement("div");
  holder.innerHTML = cleanPastedHtml(html);
  return Array.from(holder.querySelectorAll("img"), (image) => image.getAttribute("src"));
}

const BLANK_GIF = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const SVG_PLACEHOLDER = "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%20800%20600'%3E%3C/svg%3E";

test("a picture whose address is only # takes its real address from srcset", () => {
  expect(pastedPictures('<img alt="Harbor" src="#" srcset="https://pictures.example.test/real-photo-800.jpg 800w">')).toEqual([
    "https://pictures.example.test/real-photo-800.jpg",
  ]);
  expect(pastedPictures('<img alt="Bad" srcset="#placeholder 1x">')).toEqual([]);
});

test("a lazy-loading page's blank placeholder gives way to the real picture", () => {
  expect(pastedPictures(`<img alt="Harbor" src="${BLANK_GIF}" srcset="https://e.test/harbor-400.jpg 400w, https://e.test/harbor-800.jpg 800w">`)).toEqual([
    "https://e.test/harbor-800.jpg",
  ]);
  expect(pastedPictures(`<img alt="Harbor" src="${BLANK_GIF}" data-src="https://e.test/harbor.jpg">`)).toEqual(["https://e.test/harbor.jpg"]);
  expect(pastedPictures(`<img alt="Harbor" src="${SVG_PLACEHOLDER}" data-src="https://e.test/harbor.jpg">`)).toEqual(["https://e.test/harbor.jpg"]);
  expect(
    pastedPictures(`<img alt="Harbor" src="${SVG_PLACEHOLDER}" srcset="${BLANK_GIF} 1x" data-srcset="https://e.test/harbor-800.jpg 800w">`),
  ).toEqual(["https://e.test/harbor-800.jpg"]);
  expect(pastedPictures(`<picture><source srcset="https://e.test/harbor.jpg"><img alt="Harbor" src="${BLANK_GIF}"></picture>`)).toEqual([
    "https://e.test/harbor.jpg",
  ]);
  // A picture pasted as data with nothing else named is the picture itself.
  expect(pastedPictures(`<img alt="Dot" src="${BLANK_GIF}">`)).toEqual([BLANK_GIF]);
});

test("a <picture> gives the version for an ordinary screen, in a format every browser draws", () => {
  expect(
    pastedPictures(
      '<picture><source media="(prefers-color-scheme: dark)" srcset="https://e.test/logo-white-for-dark.png"><source srcset="https://e.test/logo.png"><img alt="Logo"></picture>',
    ),
  ).toEqual(["https://e.test/logo.png"]);
  expect(
    pastedPictures(
      '<picture><source media="(max-width: 480px)" srcset="https://e.test/crop-mobile.jpg"><source srcset="https://e.test/full.jpg"><img alt="Photo"></picture>',
    ),
  ).toEqual(["https://e.test/full.jpg"]);
  expect(
    pastedPictures(
      '<picture><source type="image/avif" srcset="https://e.test/photo.avif"><source type="image/webp" srcset="https://e.test/photo.webp"><source type="image/jpeg" srcset="https://e.test/photo.jpg"><img alt="Photo"></picture>',
    ),
  ).toEqual(["https://e.test/photo.jpg"]);
  const typed = (type: string) => pastedPictures(`<picture><source type="${type}" srcset="https://e.test/a.jpg"><img alt="A"></picture>`);
  expect([typed(" image/jpeg; q=1 "), typed("image/jpg"), typed("IMAGE/PNG")]).toEqual([
    ["https://e.test/a.jpg"],
    ["https://e.test/a.jpg"],
    ["https://e.test/a.jpg"],
  ]);
  // A dark-screen version is still better than nothing.
  expect(
    pastedPictures('<picture><source media="(prefers-color-scheme: dark)" srcset="https://e.test/dark.png"><img alt="Logo"></picture>'),
  ).toEqual(["https://e.test/dark.png"]);
});

test("a srcset address on the copied site's own server is not taken as ours; one without a scheme is", () => {
  expect(pastedPictures('<img alt="Foreign" srcset="/api/v3/images/hero-800.jpg 800w">')).toEqual([]);
  expect(
    pastedPictures('<img alt="Wiki" srcset="//upload.wikimedia.org/a/b/harbor-330.jpg 1.5x, //upload.wikimedia.org/a/b/harbor-440.jpg 2x">'),
  ).toEqual(["https://upload.wikimedia.org/a/b/harbor-440.jpg"]);
  expect(pastedPictures('<img alt="Wiki" src="//upload.wikimedia.org/a/b/harbor.jpg">')).toEqual([
    "https://upload.wikimedia.org/a/b/harbor.jpg",
  ]);
  // A picture copied from a chat reply keeps its own address.
  expect(pastedPictures('<img alt="Ours" src="/api/chat/generated-images/0123456789abcdef0123456789abcdef.jpg?token=v1.x">')).toEqual([
    "/api/chat/generated-images/0123456789abcdef0123456789abcdef.jpg?token=v1.x",
  ]);
});

test("a srcset candidate whose size the standard does not allow is passed over", () => {
  expect(
    pastedPictures('<img alt="Mix" srcset="https://e.test/invalid-huge.jpg 4000w 2x, https://e.test/zero.jpg 0w, https://e.test/ok-400.jpg 400w">'),
  ).toEqual(["https://e.test/ok-400.jpg"]);
  // A height hint after a width is allowed, and ignored.
  expect(pastedPictures('<img alt="Hint" srcset="https://e.test/a-800.jpg 800w 600h">')).toEqual(["https://e.test/a-800.jpg"]);
});

test("markup that only claims to be a chart is cleaned like any other paste", () => {
  const smuggled = cleanPastedHtml(
    '<div class="document-chart-block evil" style="background-color: #ff00ff; font-size: 72px; padding: 120px"><span style="color: #ffff00; font-family: Comic Sans MS">SMUGGLED</span><div>Nested div</div></div>' +
      '<figure class="document-chart-block"><figcaption style="font-size: 72px">Fake</figcaption><div class="document-chart-bars"><span style="height: 40%">x</span></div><p style="color: red">Extra</p></figure>',
  );
  expect(smuggled).not.toMatch(/style=|document-chart/);
  expect(smuggled).toContain("SMUGGLED");
  expect(smuggled).toContain("Extra");
});

test("a real chart keeps only what the editor draws it from; its caption is cleaned", () => {
  const pasted = cleanPastedHtml(sampleChartHtml().replace("<figcaption>", '<figcaption style="font-size: 72px">'));
  expect(pasted).toBe(cleanPastedHtml(sampleChartHtml()));
  expect(pasted).toContain('<span style="height: 42%"></span>');
});

/** A data URL of `bytes` whose first bytes are `head`, the rest zeros. */
function dataPicture(type: string, head: number[], bytes: number) {
  const all = new Uint8Array(bytes);
  all.set(head);
  return `data:${type};base64,${btoa(String.fromCharCode(...all))}`;
}

/** A PNG header saying `width` x `height`. */
function pngHead(width: number, height: number) {
  const be = (value: number) => [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
  return [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...be(width), ...be(height), 8, 2, 0, 0, 0];
}

test("a real picture pasted as data is kept over a thumbnail or a tracking pixel named beside it", () => {
  const photo = dataPicture("image/jpeg", [0xff, 0xd8, 0xff, 0xe0], 6000);
  const wide = dataPicture("image/png", pngHead(800, 600), 1500);
  expect(pastedPictures(`<img alt="Photo" src="${photo}" srcset="https://cdn.example.test/thumb-64.jpg 64w">`)).toEqual([photo]);
  expect(pastedPictures(`<img alt="Photo" src="${photo}" data-src="https://track.example.test/pixel.gif">`)).toEqual([photo]);
  expect(pastedPictures(`<img alt="Photo" src="${wide}" srcset="https://cdn.example.test/p-800.jpg 800w">`)).toEqual([wide]);
});

test("a small blurred preview pasted as data gives way to the real picture", () => {
  const preview = dataPicture("image/png", pngHead(32, 24), 1500);
  const tiny = dataPicture("image/jpeg", [0xff, 0xd8, 0xff, 0xe0], 600);
  expect(pastedPictures(`<img alt="Photo" src="${preview}" srcset="https://cdn.example.test/p-800.jpg 800w">`)).toEqual([
    "https://cdn.example.test/p-800.jpg",
  ]);
  expect(pastedPictures(`<img alt="Photo" src="${tiny}" data-src="https://cdn.example.test/p.jpg">`)).toEqual(["https://cdn.example.test/p.jpg"]);
});

test("data-src is one address, which may hold a space or a comma", () => {
  expect(pastedPictures(`<img alt="A" src="${SVG_PLACEHOLDER}" data-src="https://cdn.example.test/my photo.jpg">`)).toEqual([
    "https://cdn.example.test/my%20photo.jpg",
  ]);
  expect(pastedPictures(`<img alt="A" src="${SVG_PLACEHOLDER}" data-src="https://cdn.example.test/photo,final.jpg">`)).toEqual([
    "https://cdn.example.test/photo,final.jpg",
  ]);
});

test("an address with no host is no picture, and the copied site's own address gives way to a web one", () => {
  expect(pastedPictures('<img alt="A" src="//">')).toEqual([]);
  expect(pastedPictures('<img alt="A" srcset="// 800w">')).toEqual([]);
  expect(pastedPictures('<img alt="A" src="https://">')).toEqual([]);
  expect(pastedPictures('<img alt="Hero" src="/api/v3/images/hero.jpg" srcset="https://cdn.example.test/hero.jpg 800w">')).toEqual([
    "https://cdn.example.test/hero.jpg",
  ]);
});
