import { expect, test, vi } from "vitest";
import { deckFromDocumentHtml, deckFromDocumentWithDiagrams, openDeckFromDocument } from "./deckFromDocument";
import { deckRunsText, deckThemeDesign, parseSlideDeck, serializeSlideDeck } from "./deckModel";
import { resolvedMediaBox } from "./deckGeometry";
import { deckPictureFit } from "./deckPictureFit";
import { sampleChartHtml } from "../documentChart";
import { buildPptxExportDocument } from "../pptxExport";
import { readZip } from "../ooxmlZipRead";
import { chartBars, decodePng } from "../__fixtures__/pngPixels";
import { browserPictures, leaveBrowser } from "../__fixtures__/browserPictures";

test("converts headings, lists, and quotes into structured slides", () => {
  const { deck, warnings } = deckFromDocumentHtml(
    "Expansion Brief",
    "<h1>Expansion Brief</h1>" +
      "<h2>Goals</h2><p>Grow the northeast region.</p><ul><li>Hire two AEs<ul><li>Boston first</li></ul></li><li>Open a Boston office</li></ul>" +
      "<blockquote>We win on service, not price.</blockquote>" +
      "<h2>Risks</h2><p>Hiring timeline is tight.</p>",
  );

  expect(deck.slides[0].layout).toBe("title");
  expect(deckRunsText((deck.slides[0] as { title: never[] }).title)).toBe("Expansion Brief");
  const goals = deck.slides[1];
  expect(goals.layout).toBe("title-bullets");
  if (goals.layout === "title-bullets") expect(deckRunsText(goals.title)).toBe("Goals");
  if (goals.layout === "title-bullets") {
    expect(goals.bullets.map((bullet) => bullet.runs[0].text)).toEqual([
      "Grow the northeast region.",
      "Hire two AEs",
      "Boston first",
      "Open a Boston office",
    ]);
    expect(goals.bullets[2].level).toBe(1);
  }
  const quote = deck.slides[2];
  expect(quote.layout).toBe("quote");
  if (quote.layout === "quote") expect(deckRunsText(quote.quote)).toBe("We win on service, not price.");
  const risks = deck.slides[3];
  expect(risks.layout).toBe("title-bullets");
  if (risks.layout === "title-bullets") expect(deckRunsText(risks.title)).toBe("Risks");
  expect(warnings).toEqual([]);
  // Everything the converter emits must pass the single validation gate.
  expect(parseSlideDeck(serializeSlideDeck(deck)).ok).toBe(true);
});

test("splits long sections into continuation slides at the bullet cap", () => {
  const items = Array.from({ length: 11 }, (_, index) => `<li>Item ${index + 1}</li>`).join("");
  const { deck } = deckFromDocumentHtml("List Doc", `<h2>Backlog</h2><ul>${items}</ul>`);
  const bulletSlides = deck.slides.filter((slide) => slide.layout === "title-bullets");
  expect(bulletSlides).toHaveLength(2);
  expect(deckRunsText((bulletSlides[1] as { title: never[] }).title)).toBe("Backlog (cont.)");
  if (bulletSlides[0].layout === "title-bullets" && bulletSlides[1].layout === "title-bullets") {
    expect(bulletSlides[0].bullets).toHaveLength(8);
    expect(bulletSlides[1].bullets).toHaveLength(3);
  }
});

test("carries images onto image slides, reports diagrams and flattened tables", () => {
  const { deck, warnings } = deckFromDocumentHtml(
    "Media Doc",
    "<h2>Overview</h2><p>Intro text.</p>" +
      '<figure class="document-image-figure"><img src="https://example.com/a.png" alt="A"><figcaption>Office view</figcaption></figure>' +
      '<figure class="document-diagram-figure" data-diagram-source="flowchart"><div class="document-diagram-pending">Diagram will render on this page.</div></figure>' +
      "<table><tr><th>Region</th><th>ARR</th></tr><tr><td>East</td><td>$2M</td></tr></table>",
  );
  const imageSlide = deck.slides.find((slide) => slide.layout === "image-caption");
  expect(imageSlide).toBeDefined();
  if (imageSlide && imageSlide.layout === "image-caption") {
    expect(imageSlide.image.src).toBe("https://example.com/a.png");
    expect(deckRunsText(imageSlide.caption)).toBe("Office view");
  }
  expect(warnings.some((warning) => warning.includes("diagram"))).toBe(true);
  expect(warnings.some((warning) => warning.includes("table"))).toBe(true);
  const overview = deck.slides.find((slide) => slide.layout === "title-bullets");
  expect(overview).toBeDefined();
  if (overview && overview.layout === "title-bullets") {
    expect(overview.bullets.map((bullet) => bullet.runs[0].text)).toContain("Intro text.");
  }
  const tableSlide = deck.slides.filter((slide) => slide.layout === "title-bullets").pop();
  if (tableSlide && tableSlide.layout === "title-bullets") {
    expect(tableSlide.bullets.map((bullet) => bullet.runs[0].text)).toContain("East | $2M");
  }
});

test("empty documents become an honest blank deck with a warning", () => {
  const { deck, warnings } = deckFromDocumentHtml("Empty Draft", "  ");
  expect(deck.slides).toHaveLength(1);
  expect(deck.slides[0].layout).toBe("title");
  expect(warnings.join(" ")).toContain("no convertible text");
});

test("a chart becomes a picture slide of its bars, and the .pptx carries it", async () => {
  const { deck, warnings } = deckFromDocumentHtml(
    "Quarterly",
    `<h1>Quarterly</h1><h2>Revenue</h2>${sampleChartHtml()}<p>After the chart.</p>`,
  );

  expect(warnings).toEqual([]);
  const slide = deck.slides.find((candidate) => candidate.layout === "image-caption");
  expect(slide).toBeDefined();
  if (slide?.layout !== "image-caption") return;
  expect(deckRunsText(slide.caption)).toBe("Inserted chart");
  expect(slide.image.src).toMatch(/^data:image\/png;base64,/);
  const picture = decodePng(Uint8Array.from(atob(slide.image.src.split(",")[1]), (char) => char.charCodeAt(0)));
  expect(chartBars(picture)).toHaveLength(5);
  // The chart is drawn in a new deck's picture-box shape (the editor's grid
  // narrows with its column), and no bar touches its edge.
  const box = resolvedMediaBox(slide, deckThemeDesign(deck.theme))!;
  expect(picture.width / picture.height).toBeCloseTo(box.w / box.h, 1);
  expect(chartBars(picture)[0].left).toBeGreaterThan(0);
  expect(chartBars(picture)[4].right).toBeLessThan(picture.width - 1);
  expect(deckPictureFit(slide.image.src)).toBe("whole");

  // The .pptx carries the chart's own PNG, whole, in every design: in the
  // split and editorial designs it sits at its own shape inside a squarer or
  // wider box instead of losing its outer bars.
  const browser = browserPictures({ width: 1452, height: 460 }, () => "data:image/jpeg;base64,/9j/2Q==");
  try {
    for (const design of ["rule", "split", "editorial"] as const) {
      const designed = { ...deck, theme: { ...deck.theme, ...(design === "rule" ? {} : { design }) } };
      const pptx = await buildPptxExportDocument(designed);
      expect(pptx.warnings).toEqual([]);
      const zip = await readZip(pptx.bytes);
      const media = Array.from(zip.keys()).filter((name) => name.startsWith("ppt/media/"));
      expect(media).toEqual([expect.stringMatching(/\.png$/)]);
      const kept = decodePng(zip.get(media[0])!);
      expect(chartBars(kept)).toHaveLength(5);
      const slideXml = new TextDecoder().decode(zip.get(`ppt/slides/slide${deck.slides.indexOf(slide) + 1}.xml`)!);
      const [, cx, cy] = /<p:pic>.*?<a:ext cx="(\d+)" cy="(\d+)"\/>/.exec(slideXml)!;
      expect(Number(cx) / Number(cy), design).toBeCloseTo(kept.width / kept.height, 2);
    }
    // Nothing was redrawn on a canvas on the way.
    expect(browser.canvases).toEqual([]);
  } finally {
    leaveBrowser();
  }
});

test("a rendered diagram becomes a picture slide the deck shows whole", () => {
  const { deck } = deckFromDocumentHtml(
    "Process",
    '<h2>Intake</h2><figure class="document-diagram-figure" data-diagram-source="flowchart">' +
      '<img class="document-diagram-image" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAYAAAB/qH1jAAAAEUlEQVR42mP8z8DwnwEJMAIAKAYB/2bsWJMAAAAASUVORK5CYII=" alt="Intake flow"></figure>',
  );
  const slide = deck.slides.find((candidate) => candidate.layout === "image-caption");
  expect(slide?.layout === "image-caption" && deckPictureFit(slide.image.src)).toBe("whole");
});

test("a chart or picture inside a list, a table, or a quote gets a slide of its own", () => {
  const photo = "https://pictures.example.test/harbor.jpg";
  const { deck } = deckFromDocumentHtml(
    "Quarterly",
    `<h2>Overview</h2><ul><li>Overview item${sampleChartHtml()}</li></ul>` +
      `<table><tr><td>Harbor</td><td><img src="${photo}" alt="Harbor"></td></tr></table>` +
      `<blockquote>Seen from the pier.<figure><img src="${photo}" alt="Pier"><figcaption>Pier</figcaption></figure></blockquote>`,
  );

  const pictures = deck.slides.flatMap((slide) =>
    slide.layout === "image-caption" ? [{ src: slide.image.src.slice(0, 22), caption: deckRunsText(slide.caption) }] : [],
  );
  expect(pictures).toEqual([
    { src: "data:image/png;base64,", caption: "Inserted chart" },
    { src: photo.slice(0, 22), caption: "" },
    { src: photo.slice(0, 22), caption: "Pier" },
  ]);
  const overview = deck.slides.find((slide) => slide.layout === "title-bullets");
  if (overview?.layout === "title-bullets") expect(deckRunsText(overview.bullets[0].runs)).toBe("Overview item");
});

/** What each slide says, in order: enough to see where every picture went. */
function slideSummary(deck: ReturnType<typeof deckFromDocumentHtml>["deck"]) {
  return deck.slides.map((slide) => {
    if (slide.layout === "image-caption") {
      return { picture: slide.image.src.slice(0, 80), title: deckRunsText(slide.title), caption: deckRunsText(slide.caption) };
    }
    if (slide.layout === "quote") return { quote: deckRunsText(slide.quote) };
    if (slide.layout === "title-bullets") {
      return { title: deckRunsText(slide.title), bullets: slide.bullets.map((bullet) => bullet.runs.map((run) => run.text).join("")) };
    }
    return { [slide.layout]: "title" in slide ? deckRunsText(slide.title) : "" };
  });
}

const HARBOR = "https://pictures.example.test/harbor.jpg";
const LIGHTHOUSE = "https://pictures.example.test/lighthouse.jpg";

test("a picture inside a sentence, a link, or a heading gets a slide of its own under its section", () => {
  const { deck, warnings } = deckFromDocumentHtml(
    "Inline",
    `<h1>Inline</h1><h2>Site visit</h2><p>See photo: <img src="${HARBOR}" alt="Harbor"></p>` +
      `<p><a href="https://example.test"><img src="${LIGHTHOUSE}" alt="Lighthouse"></a></p>` +
      `<h3>Close up <img src="${HARBOR}" alt="Pier"></h3>`,
  );
  expect(warnings).toEqual([]);
  expect(slideSummary(deck)).toEqual([
    { title: "Inline" },
    { title: "Site visit", bullets: ["See photo:"] },
    { picture: HARBOR, title: "Site visit", caption: "" },
    { picture: LIGHTHOUSE, title: "Site visit", caption: "" },
    { title: "Site visit", bullets: ["Close up"] },
    { picture: HARBOR, title: "Site visit", caption: "" },
  ]);
});

test("a caption stays with its picture, and every picture slide keeps its section's title", () => {
  const chart = (caption: string) => sampleChartHtml().replace("Inserted chart", caption);
  const { deck, warnings } = deckFromDocumentHtml(
    "Containers",
    `<h1>Containers</h1><h2>List section</h2><ul><li>First ${chart("List chart 1")}</li><li>Second ${chart("List chart 2")}</li></ul>` +
      `<h2>Quote section</h2><blockquote>Important quote. ${chart("Quote chart")}</blockquote>` +
      `<h2>Table section</h2><table><tr><th>Metric</th><th>Visual</th></tr><tr><td>Q1</td><td>${chart("Table chart")}</td></tr></table>`,
  );
  const shown = slideSummary(deck).map((slide) => ("picture" in slide ? { ...slide, picture: "chart" } : slide));
  expect(shown).toEqual([
    { title: "Containers" },
    { title: "List section", bullets: ["First", "Second"] },
    { picture: "chart", title: "List section", caption: "List chart 1" },
    { picture: "chart", title: "List section", caption: "List chart 2" },
    { section: "Quote section" },
    { quote: "Important quote." },
    { picture: "chart", title: "Quote section", caption: "Quote chart" },
    { title: "Table section", bullets: ["Metric | Visual", "Q1"] },
    { picture: "chart", title: "Table section", caption: "Table chart" },
  ]);
  expect(warnings).toEqual(["1 table flattened to text rows — native slide tables are not supported yet."]);
});

test("every picture of a figure with several gets a slide, each with the figure's caption", () => {
  const { deck, warnings } = deckFromDocumentHtml(
    "Gallery",
    `<h1>Gallery</h1><h2>Views</h2><figure class="document-image-figure"><img src="${HARBOR}" alt="First">` +
      `<img src="${LIGHTHOUSE}" alt="Second"><figcaption>Two views</figcaption></figure>`,
  );
  expect(warnings).toEqual([]);
  expect(slideSummary(deck).slice(1)).toEqual([
    { picture: HARBOR, title: "Views", caption: "Two views" },
    { picture: LIGHTHOUSE, title: "Views", caption: "Two views" },
  ]);
});

test("a figure whose picture is gone keeps its caption as words, and a picture with no safe address is named", () => {
  const { deck, warnings } = deckFromDocumentHtml(
    "Exhibits",
    `<h1>Exhibits</h1><h2>Survey</h2><figure class="document-image-figure"><img alt="Exhibit A"><figcaption>Exhibit A: Site survey</figcaption></figure>` +
      `<p>Plan: <img src="javascript:alert(1)" alt="Plan"></p>`,
  );
  expect(slideSummary(deck).slice(1)).toEqual([{ title: "Survey", bullets: ["Exhibit A: Site survey", "Plan:"] }]);
  expect(warnings).toEqual(["2 images had no safe image address and were left out."]);
});

test("a diagram that could not be drawn is named in words the person can act on", () => {
  const { deck, warnings } = deckFromDocumentHtml(
    "Flow",
    '<h1>Flow</h1><h2>Intake</h2><figure class="document-media-block document-diagram-figure" data-diagram-source="flowchart%20LR" data-diagram-rendered="failed">' +
      '<p class="document-diagram-error">This diagram could not be rendered.</p></figure><p>After.</p>',
  );
  expect(slideSummary(deck).slice(1)).toEqual([{ title: "Intake", bullets: ["After."] }]);
  expect(warnings).toEqual([
    "1 diagram could not be drawn, so it was left out of the deck. To show it, add a picture of it to a slide.",
  ]);
});

// A heading whose first content is a picture titles that picture's slide;
// it needs no section slide of its own saying the same title.
test("a heading followed directly by a picture gives one slide, titled by the heading", () => {
  const { deck, warnings } = deckFromDocumentHtml(
    "Survey",
    `<h1>Survey</h1><h2>Intake</h2><figure class="document-image-figure"><img src="${HARBOR}" alt="Harbor"><figcaption>The dock</figcaption></figure>` +
      `<h2>Findings</h2><figure class="document-image-figure"><img src="${LIGHTHOUSE}" alt="Light"></figure><p>The light works.</p>` +
      `<h2>Plan <img src="${HARBOR}" alt="Pier"></h2><h2>Next steps</h2><h2>Close</h2><p>Done.</p>`,
  );
  expect(warnings).toEqual([]);
  expect(slideSummary(deck)).toEqual([
    { title: "Survey" },
    { picture: HARBOR, title: "Intake", caption: "The dock" },
    { picture: LIGHTHOUSE, title: "Findings", caption: "" },
    { title: "Findings", bullets: ["The light works."] },
    { picture: HARBOR, title: "Plan", caption: "" },
    { section: "Next steps" },
    { title: "Close", bullets: ["Done."] },
  ]);
});

// Drawing a chart takes the page about 70 ms; a document with many charts
// must not hold the page still while it becomes slides.
test("converting a page with several charts pauses for the page between charts", async () => {
  const charts = Array.from({ length: 4 }, (_, index) => sampleChartHtml().replace("Inserted chart", `Chart ${index + 1}`)).join("");
  const html = `<h1>Quarterly</h1><h2>Results</h2>${charts}`;
  const order: string[] = [];
  const pause = async () => {
    order.push("pause");
  };

  const { deck, warnings } = await deckFromDocumentWithDiagrams("Quarterly", html, pause);

  expect(warnings).toEqual([]);
  const pictures = slideSummary(deck).filter((slide) => "picture" in slide);
  expect(pictures.map((slide) => ("caption" in slide ? slide.caption : ""))).toEqual(["Chart 1", "Chart 2", "Chart 3", "Chart 4"]);
  expect(order).toEqual(["pause", "pause", "pause"]);
  // The same slides the page would get all at once.
  expect(slideSummary(deck)).toEqual(slideSummary(deckFromDocumentHtml("Quarterly", html).deck));
});

test("a page with charts opens as a deck once its charts are drawn, and only if still wanted", async () => {
  const html = `<h1>Quarterly</h1>${sampleChartHtml()}${sampleChartHtml()}`;
  const opened: number[] = [];
  const movedOn = vi.fn(() => false);
  expect(openDeckFromDocument("Quarterly", html, (result) => opened.push(result.deck.slides.length), () => true)).toBe(false);
  expect(openDeckFromDocument("Quarterly", html, () => opened.push(-1), movedOn)).toBe(false);
  expect(opened).toEqual([]);
  await vi.waitFor(() => expect(movedOn).toHaveBeenCalled(), 10_000);
  await vi.waitFor(() => expect(opened).toEqual([3]), 10_000);
  // Words only: at once.
  expect(openDeckFromDocument("Memo", "<h1>Memo</h1><p>Words.</p>", (result) => opened.push(result.deck.slides.length), () => true)).toBe(true);
  expect(opened).toEqual([3, 2]);
});

test("a diagram with no picture is left out and named, whatever it lost", () => {
  const { deck, warnings } = deckFromDocumentHtml(
    "Flow",
    '<h1>Flow</h1><h2>Intake</h2><figure class="document-media-block document-diagram-figure"><div class="document-diagram-pending">Diagram will render on this page.</div></figure>' +
      '<figure data-diagram-source="flowchart%20LR"><div class="document-diagram-pending">Diagram will render on this page.</div></figure><p>After.</p>',
  );
  expect(slideSummary(deck).slice(1)).toEqual([{ title: "Intake", bullets: ["After."] }]);
  expect(warnings).toEqual([
    "2 diagrams could not be drawn, so they were left out of the deck. To show them, add a picture of them to a slide.",
  ]);
});

// A slide picture is held to the account's limit for one picture (900,000
// characters, the server's MAX_SLIDE_BACKGROUND_CHARS): a larger one is made
// smaller by the rules the document's pictures follow (draftPictureKeep), or,
// when it cannot be, left out and named. A deck the account would refuse is
// never opened.
const BIG_PNG = `data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAYAAAB/qH1j${"A".repeat(950_000)}`;
const SMALLER_JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==";

test("a slide picture past the account's limit is made smaller before the deck opens", async () => {
  const encode = vi.fn(async () => SMALLER_JPEG);
  const opened: string[] = [];
  const html = `<h1>Harbor</h1><figure><img src="${BIG_PNG}" alt="Harbor"></figure>`;
  expect(
    openDeckFromDocument("Harbor", html, ({ deck }) => opened.push(serializeSlideDeck(deck)), () => true, { encode }),
  ).toBe(false);
  await vi.waitFor(() => expect(opened).toHaveLength(1));
  expect(encode).toHaveBeenCalledWith(BIG_PNG, 1400);
  expect(opened[0]).toContain(SMALLER_JPEG);
  expect(opened[0]).not.toContain(BIG_PNG.slice(0, 80) + "AAAA");
  expect(parseSlideDeck(opened[0]).ok).toBe(true);
});

// A chart, diagram, or screenshot stays a PNG when it is made smaller: a slide
// shows a PNG whole and crops a JPEG to fill its box, which would cut off
// boxes and labels.
test("a diagram past the account's limit is made smaller as a PNG, so its slide still shows it whole", async () => {
  const SMALLER_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAYAAAB/qH1jAAAAEUlEQVR42mP8z8DwnwEJMAIAKAYB/2bsWJMAAAAASUVORK5CYII=";
  const encode = vi.fn(async () => SMALLER_JPEG);
  const redraw = vi.fn(async (_src: string, maxEdge: number) => (maxEdge <= 1280 ? SMALLER_PNG : BIG_PNG));
  const opened: string[] = [];
  const html = `<h1>Harbor</h1><figure><img src="${BIG_PNG}" alt="Harbor"></figure>`;
  openDeckFromDocument("Harbor", html, ({ deck }) => opened.push(serializeSlideDeck(deck)), () => true, { encode, redraw });
  await vi.waitFor(() => expect(opened).toHaveLength(1));
  expect(redraw.mock.calls.map(([, edge, type]) => [edge, type])).toEqual([[1600, "image/png"], [1280, "image/png"]]);
  expect(opened[0]).toContain(SMALLER_PNG);
  expect(encode).not.toHaveBeenCalled();
});

test("a photo past the account's limit is still made smaller as a JPEG", async () => {
  const BIG_JPEG = `data:image/jpeg;base64,/9j/4AAQ${"A".repeat(950_000)}`;
  const encode = vi.fn(async () => SMALLER_JPEG);
  const redraw = vi.fn(async () => null);
  const opened: string[] = [];
  const html = `<h1>Harbor</h1><figure><img src="${BIG_JPEG}" alt="Harbor"></figure>`;
  openDeckFromDocument("Harbor", html, ({ deck }) => opened.push(serializeSlideDeck(deck)), () => true, { encode, redraw });
  await vi.waitFor(() => expect(opened).toHaveLength(1));
  expect(redraw).not.toHaveBeenCalled();
  expect(opened[0]).toContain(SMALLER_JPEG);
});

test("a slide picture that cannot be made small enough is left out and named", async () => {
  const results: Array<{ deck: string; warnings: string[] }> = [];
  const html = `<h1>Harbor</h1><figure><img src="${BIG_PNG}" alt="Harbor"></figure>`;
  openDeckFromDocument("Harbor", html, ({ deck, warnings }) => results.push({ deck: serializeSlideDeck(deck), warnings }), () => true, {
    encode: async () => null,
  });
  await vi.waitFor(() => expect(results).toHaveLength(1));
  expect(results[0].deck).not.toContain(BIG_PNG.slice(0, 80));
  expect(results[0].warnings).toEqual(["1 picture was too large for a slide, so it was left out."]);
  expect(parseSlideDeck(results[0].deck).ok).toBe(true);
});

test("the page refuses a deck holding a picture past the account's limit, as the account does", () => {
  const { deck } = deckFromDocumentHtml("Harbor", `<h1>Harbor</h1><figure><img src="${BIG_PNG}" alt="Harbor"></figure>`);
  const parsed = parseSlideDeck(serializeSlideDeck(deck));
  expect(parsed.ok).toBe(false);
});

test("a conversion that fails says so, and one no longer wanted says nothing", async () => {
  const failed = vi.fn();
  const opened = vi.fn();
  const html = `<h1>Harbor</h1><figure><img src="${BIG_PNG}" alt="Harbor"></figure>`;
  const encode = async () => {
    throw new Error("No canvas");
  };
  openDeckFromDocument("Harbor", html, () => {
    throw new Error("Could not open");
  }, () => true, { encode, failed });
  await vi.waitFor(() => expect(failed).toHaveBeenCalledTimes(1));

  const quiet = vi.fn();
  openDeckFromDocument("Harbor", html, opened, () => false, { encode, failed: quiet });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(opened).not.toHaveBeenCalled();
  expect(quiet).not.toHaveBeenCalled();
});
