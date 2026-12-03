import { afterEach, expect, test } from "vitest";
import { chartPictureDataUrl, drawChartsAsPictures, sampleChartHtml, withChartPictures } from "./documentChart";
import { decodePng, isBarColour } from "./__fixtures__/pngPixels";

const realCompressionStream = globalThis.CompressionStream;

afterEach(() => {
  globalThis.CompressionStream = realCompressionStream;
});

function chartWith(heights: string[]) {
  const holder = document.createElement("div");
  holder.innerHTML = `<figure class="document-chart-block"><figcaption>Chart</figcaption><div class="document-chart-bars">${heights
    .map((height) => `<span style="height: ${height}"></span>`)
    .join("")}</div></figure>`;
  return holder.querySelector(".document-chart-bars")!;
}

async function pictureOf(heights: string[]) {
  const url = await chartPictureDataUrl(chartWith(heights));
  return decodePng(Uint8Array.from(atob(url!.split(",")[1]), (char) => char.charCodeAt(0)));
}

type Picture = Awaited<ReturnType<typeof pictureOf>>;

/** The bars a picture shows along one line across it: where each starts and ends. */
function barsAcross(picture: Picture, y: number) {
  const runs: Array<{ left: number; right: number }> = [];
  for (let x = 0; x < picture.width; x += 1) {
    if (!isBarColour(picture.pixel(x, y))) continue;
    const last = runs.at(-1);
    if (last && last.right === x - 1) last.right = x;
    else runs.push({ left: x, right: x });
  }
  return runs;
}

/** How far a bar standing at `x` reaches up from `floor`, in the picture's pixels. */
function barHeight(picture: Picture, x: number, floor: number) {
  let top = floor;
  while (top > 0 && isBarColour(picture.pixel(x, top - 1))) top -= 1;
  return floor - top + 1;
}

test("a chart is drawn in a browser with no compression support at all", async () => {
  // Safari before 16.4 and Firefox before 113 have no CompressionStream.
  // @ts-expect-error the browser does not have it
  globalThis.CompressionStream = undefined;

  const picture = await pictureOf(["42%", "70%", "54%", "86%", "62%"]);

  expect(barsAcross(picture, picture.height - 50)).toHaveLength(5);
});

test("a chart is drawn where the browser refuses to compress", async () => {
  // @ts-expect-error a browser whose CompressionStream does not know "deflate"
  globalThis.CompressionStream = class {
    constructor(format: string) {
      throw new TypeError(`Unsupported compression format: ${format}`);
    }
  };

  const picture = await pictureOf(["42%", "70%", "54%", "86%", "62%"]);

  expect(barsAcross(picture, picture.height - 50)).toHaveLength(5);
});

test("the chart picture stays small, as a compressed picture", async () => {
  const url = await chartPictureDataUrl(chartWith(["42%", "70%", "54%", "86%", "62%"]));

  // Its pixels are 2 MB; a Word file or a slide should not carry that.
  expect(url!.length).toBeLessThan(80_000);
});

// Measured from the editor's own styles in Chromium (tmp/export-fixes/opus-wordfix/measure_bars.py):
// 7 bars make two rows of 84 px, the first row's floor 108 px down, the second's 206 px.
test("more than five bars wrap to a second row, as the editor shows them", async () => {
  const picture = await pictureOf(["42%", "70%", "54%", "86%", "62%", "100%", "10%"]);

  const firstFloor = 108 * 2 - 2;
  const secondFloor = 206 * 2 - 2;
  expect(barsAcross(picture, firstFloor)).toHaveLength(5);
  const second = barsAcross(picture, secondFloor);
  expect(second).toHaveLength(2);
  // Each bar is as wide as one of five columns, and as tall as on screen.
  expect(second[0].right - second[0].left + 1).toBeGreaterThanOrEqual(124.39 * 2 - 2);
  expect(Math.abs(barHeight(picture, second[0].left + 40, secondFloor) - 84 * 2)).toBeLessThanOrEqual(3);
  expect(Math.abs(barHeight(picture, second[1].left + 40, secondFloor) - 22 * 2)).toBeLessThanOrEqual(3);
  expect(Math.abs(barHeight(picture, barsAcross(picture, firstFloor)[0].left + 40, firstFloor) - 35.27 * 2)).toBeLessThanOrEqual(3);
});

test("a chart with many bars still shows its bars, row after row, as on screen", async () => {
  const picture = await pictureOf(Array.from({ length: 50 }, () => "80%"));

  // Rows of 22 px every 36 px from the top padding; the sixth row is the last the chart's frame shows.
  [0, 1, 2, 3, 4, 5].forEach((row) => {
    expect(barsAcross(picture, (24 + row * 36 + 11) * 2)).toHaveLength(5);
  });
});

test("a chart whose bars sit in a wrapper is still drawn", async () => {
  const html = sampleChartHtml().replace(
    /(<div class="document-chart-bars">[\s\S]*?<\/div>)/,
    "<div>$1</div>",
  );

  const drawn = (await withChartPictures(html)).html;

  expect(drawn).toMatch(/<img [^>]*src="data:image\/png;base64,/);
  expect(drawn).not.toContain("document-chart-bars");
});

test("a chart too narrow to hold its bars is refused, never drawn as a broken picture", () => {
  const bars = chartWith(["42%", "70%"]);
  for (const width of [0, -5, Number.NaN, 100, 108]) expect(chartPictureDataUrl(bars, width)).toBeNull();
  const narrowest = chartPictureDataUrl(bars, 109)!;
  const picture = decodePng(Uint8Array.from(atob(narrowest.split(",")[1]), (char) => char.charCodeAt(0)));
  expect(picture.width).toBe(218);
});

test("ten charts are drawn one at a time, with a pause for the page between them", async () => {
  const holder = document.createElement("div");
  holder.innerHTML = Array.from({ length: 10 }, () => sampleChartHtml()).join("");
  const drawnAtEachPause: number[] = [];

  const leftOut = await drawChartsAsPictures(holder, async () => {
    drawnAtEachPause.push(holder.querySelectorAll("img").length);
  });

  expect(leftOut).toBe(0);
  expect(drawnAtEachPause).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  expect(holder.querySelectorAll("img")).toHaveLength(10);
});
