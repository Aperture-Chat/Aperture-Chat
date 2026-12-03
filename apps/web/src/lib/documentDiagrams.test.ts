import { beforeEach, expect, test, vi } from "vitest";
import { sanitizeDocumentHtml } from "./draftRedline";
import { markdownToDocumentHtml } from "./markdown";
import {
  diagramsAsFencedText,
  diagramsLeftOutWarning,
  drawDiagramsForFile,
  hasUnrenderedDocumentDiagram,
  withoutUndrawnDiagrams,
  hydrateDocumentDiagramFigures,
  isDiagramFigure,
  isDrawnDiagram,
  forgetDiagramPictures,
  pngDimensions,
  withKnownDiagramPictures,
} from "./documentDiagrams";
import { renderMermaidPngDataUrl } from "./mermaidRender";
import { renderStewardDiagramPngDataUrl } from "./stewardDiagram";

// Real PNG headers: a drawn diagram holds a real picture (see diagramPicture).
const { DRAWN_A, DRAWN_B } = vi.hoisted(() => ({
  DRAWN_A: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAYAAAB/qH1jAAAAEUlEQVR42mP8z8DwnwEJMAIAKAYB/2bsWJMAAAAASUVORK5CYII=",
  DRAWN_B: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAYAAAAECAIAAAAiZtkUAAAAD0lEQVR4nGP4jwEYyBUCAKYyR7lGc+55AAAAAElFTkSuQmCC",
}));

vi.mock("./mermaidRender", () => ({
  diagramTypeLabel: () => "timeline",
  renderMermaidPngDataUrl: vi.fn().mockResolvedValue(DRAWN_A),
}));

vi.mock("./stewardDiagram", () => ({
  renderStewardDiagramPngDataUrl: vi.fn().mockResolvedValue(DRAWN_B),
}));

beforeEach(() => forgetDiagramPictures());

test("pending-diagram detection is independent of attribute order", () => {
  expect(hasUnrenderedDocumentDiagram('<figure data-diagram-source="x"></figure>')).toBe(true);
  expect(
    hasUnrenderedDocumentDiagram(
      `<figure data-diagram-rendered="true" data-diagram-source="x"><img src="${DRAWN_A}"></figure>`,
    ),
  ).toBe(false);
  expect(
    hasUnrenderedDocumentDiagram(
      '<figure data-diagram-source="x" data-diagram-rendered="failed"></figure>',
    ),
  ).toBe(false);
});

test("hydrateDocumentDiagramFigures replaces mermaid source with a rendered image", async () => {
  const html = markdownToDocumentHtml(
    "# Report\n\n```mermaid\ntimeline\n    title Milestones\n    1989 : Cold fusion announced\n```\n\nCaption prose.",
  );
  expect(hasUnrenderedDocumentDiagram(html)).toBe(true);
  expect(html).toContain("document-diagram-pending");
  expect(html).not.toContain("1989 : Cold fusion announced");

  const hydration = await hydrateDocumentDiagramFigures(html);
  expect(hydration?.rendered).toBe(1);
  expect(hydration?.html).toContain('class="document-diagram-image"');
  expect(hydration?.html).toContain(DRAWN_A);
  expect(hydration?.html).toContain('data-diagram-rendered="true"');
  expect(hydration?.html).not.toContain("document-diagram-pending");
  expect(hydration?.html).not.toContain("1989 : Cold fusion announced");
  expect(hasUnrenderedDocumentDiagram(hydration?.html ?? "")).toBe(false);
});

test("hydrates every Mermaid, JSON, and YAML diagram in one transferred document", async () => {
  const json = JSON.stringify({
    title: "JSON Structure",
    rows: [[{ id: "json", title: "JSON card" }]],
  });
  const yaml = `title: YAML Structure
rows:
  - cards:
      - id: yaml
        title: YAML card`;
  const html = markdownToDocumentHtml(
    [
      "# Mixed diagrams",
      "",
      "```mermaid",
      "flowchart LR",
      "  A --> B",
      "```",
      "",
      "```json",
      json,
      "```",
      "",
      "```yaml",
      yaml,
      "```",
    ].join("\n"),
  );

  expect(html.match(/document-diagram-pending/g)).toHaveLength(3);
  expect(html).not.toContain("document-code-block");
  const hydration = await hydrateDocumentDiagramFigures(html);

  expect(hydration?.rendered).toBe(3);
  expect(hydration?.html.match(/class="document-diagram-image"/g)).toHaveLength(3);
  expect(hydration?.html).not.toContain("document-diagram-pending");
  expect(vi.mocked(renderStewardDiagramPngDataUrl)).toHaveBeenCalledWith(json);
  expect(vi.mocked(renderStewardDiagramPngDataUrl)).toHaveBeenCalledWith(yaml);
});

test("one broken diagram does not prevent later diagrams from rendering", async () => {
  const renderer = vi.mocked(renderStewardDiagramPngDataUrl);
  renderer.mockReset();
  renderer
    .mockRejectedValueOnce(new Error("Rasterization failed"))
    .mockResolvedValueOnce(DRAWN_B);
  try {
    const first = JSON.stringify({ rows: [[{ id: "first", title: "First" }]] });
    const second = JSON.stringify({ rows: [[{ id: "second", title: "Second" }]] });
    const html = markdownToDocumentHtml(
      `\`\`\`json\n${first}\n\`\`\`\n\n\`\`\`json\n${second}\n\`\`\``,
    );

    const hydration = await hydrateDocumentDiagramFigures(html);
    expect(hydration?.rendered).toBe(1);
    expect(hydration?.html).toContain('data-diagram-rendered="failed"');
    expect(hydration?.html).toContain("This diagram could not be rendered.");
    expect(hydration?.html).toContain('class="document-diagram-image"');
    expect(renderer).toHaveBeenCalledTimes(2);
  } finally {
    renderer.mockReset().mockResolvedValue(DRAWN_B);
  }
});

// 4×2 PNG header (IHDR) — enough for pngDimensions.
const PNG_4X2 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAYAAAB/qH1jAAAAEUlEQVR42mP8z8DwnwEJMAIAKAYB/2bsWJMAAAAASUVORK5CYII=";

test("pngDimensions reads the raster size from the PNG header", () => {
  expect(pngDimensions(PNG_4X2)).toEqual({ width: 4, height: 2 });
  expect(pngDimensions("data:image/jpeg;base64,AAAA")).toBeNull();
});

test("server-written figures resolve like chat: drawings render, code goes back to code", async () => {
  const mermaidRenderer = vi.mocked(renderMermaidPngDataUrl);
  mermaidRenderer.mockResolvedValueOnce(PNG_4X2);
  const drawing = encodeURIComponent("Core → Vessel → Pump\n\nHeat moves by convection.");
  const notDiagram = encodeURIComponent("just some notes");
  const html =
    `<figure class="document-media-block document-diagram-figure" data-diagram-language="text" data-diagram-source="${drawing}"><div class="document-diagram-pending">Diagram will render on this page.</div></figure>` +
    `<figure class="document-media-block document-diagram-figure" data-diagram-language="text" data-diagram-source="${notDiagram}"><div class="document-diagram-pending">Diagram will render on this page.</div></figure>`;

  const hydration = await hydrateDocumentDiagramFigures(html);
  expect(hydration?.rendered).toBe(1);
  const call = mermaidRenderer.mock.calls.at(-1)?.[0] ?? "";
  expect(call).toContain("flowchart LR");
  expect(call).toContain('"Vessel"');
  // Rasters are shown at their design size (half the 2× pixel size).
  expect(hydration?.html).toContain('width="2"');
  expect(hydration?.html).toContain('height="1"');
  expect(hydration?.html).toContain("<figcaption>Heat moves by convection.</figcaption>");
  expect(hydration?.html).not.toContain("data-diagram-language");
  expect(hydration?.html).toContain('<pre class="document-code-block"><code>just some notes</code></pre>');
});

test("a server-written drawing still draws once the page has opened the saved draft", async () => {
  // Opening a saved draft runs it through the page's sanitizer first (the
  // workspace's history restore); the fence's language must survive it, or a
  // Graphviz or text drawing is handed to Mermaid as if it were Mermaid.
  const mermaidRenderer = vi.mocked(renderMermaidPngDataUrl);
  mermaidRenderer.mockClear();
  const drawing = encodeURIComponent("Core → Vessel → Pump");
  const graph = encodeURIComponent("digraph G { Intake -> Review }");
  const saved =
    `<figure class="document-media-block document-diagram-figure" data-diagram-language="text" data-diagram-source="${drawing}"><div class="document-diagram-pending">Diagram will render on this page.</div></figure>` +
    `<figure class="document-media-block document-diagram-figure" data-diagram-language="dot" data-diagram-source="${graph}"><div class="document-diagram-pending">Diagram will render on this page.</div></figure>`;

  const hydration = await hydrateDocumentDiagramFigures(sanitizeDocumentHtml(saved));

  expect(hydration?.rendered).toBe(2);
  const [first, second] = mermaidRenderer.mock.calls.map((call) => call[0]);
  expect(first).toContain("flowchart LR");
  expect(second).not.toContain("digraph");
  expect(second).toMatch(/Intake/);
});

// A file is built from the page as it is. A diagram the page has not drawn
// yet is drawn for the file, so the person gets it; one that cannot be drawn
// is named in the file's warning.
const MEMO_WITH_DIAGRAM = markdownToDocumentHtml(
  "# Report\n\n```mermaid\nflowchart LR\n  A[Dock] --> B[Survey]\n```\n\nAfter the diagram.",
);

test("a file made before a diagram is drawn carries the drawn diagram", async () => {
  const renderer = vi.mocked(renderMermaidPngDataUrl);
  renderer.mockClear();

  const file = await drawDiagramsForFile(MEMO_WITH_DIAGRAM);

  expect(file.html).toContain('class="document-diagram-image"');
  expect(file.html).toContain(DRAWN_A);
  expect(file.html).not.toContain("will render on this page");
  expect(file.leftOut).toBe(0);
  expect(renderer).toHaveBeenCalledTimes(1);
});

test("a page whose diagrams are drawn goes into the file as it is, with nothing drawn again", async () => {
  const drawn = (await hydrateDocumentDiagramFigures(MEMO_WITH_DIAGRAM))!.html;
  const renderer = vi.mocked(renderMermaidPngDataUrl);
  renderer.mockClear();

  expect(await drawDiagramsForFile(drawn)).toEqual({ html: drawn, leftOut: 0 });
  expect(await drawDiagramsForFile("<p>No diagrams.</p>")).toEqual({ html: "<p>No diagrams.</p>", leftOut: 0 });
  expect(renderer).not.toHaveBeenCalled();
});

test("a diagram that cannot be drawn is counted as left out, now or earlier", async () => {
  const renderer = vi.mocked(renderMermaidPngDataUrl);
  renderer.mockReset().mockResolvedValueOnce(null);
  try {
    const file = await drawDiagramsForFile(MEMO_WITH_DIAGRAM);
    expect(file.leftOut).toBe(1);
    expect(file.html).toContain("This diagram could not be rendered.");
    // Drawn before and failed: still left out of the file, and not tried
    // again; a new diagram beside it is drawn.
    renderer.mockClear().mockResolvedValue(DRAWN_A);
    expect((await drawDiagramsForFile(`${file.html}${MEMO_WITH_DIAGRAM}`)).leftOut).toBe(1);
    expect(renderer).toHaveBeenCalledTimes(1);
  } finally {
    renderer.mockReset().mockResolvedValue(DRAWN_A);
  }
});

test("drawing that breaks outright leaves the page as it was and counts every undrawn diagram", async () => {
  const renderer = vi.mocked(renderMermaidPngDataUrl);
  const createElement = vi.spyOn(document, "createElement").mockImplementationOnce(() => {
    throw new Error("No document to draw in");
  });
  try {
    const file = await drawDiagramsForFile(`${MEMO_WITH_DIAGRAM}${MEMO_WITH_DIAGRAM}`);
    expect(file).toEqual({ html: `${MEMO_WITH_DIAGRAM}${MEMO_WITH_DIAGRAM}`, leftOut: 2 });
  } finally {
    createElement.mockRestore();
    renderer.mockReset().mockResolvedValue(DRAWN_A);
  }
});

test("the warning about diagrams left out of a file is plain, and silent when none were", () => {
  expect(diagramsLeftOutWarning(0, "Word file")).toEqual([]);
  expect(diagramsLeftOutWarning(1, "Word file")).toEqual(["1 diagram could not be drawn, so it was left out of the Word file."]);
  expect(diagramsLeftOutWarning(3, "PDF")).toEqual(["3 diagrams could not be drawn, so they were left out of the PDF."]);
});

// The page shows a diagram it could not draw as a short notice (or, before
// drawing, a placeholder). Those are the editor's words, not the document's:
// a Word file, PDF, or printout leaves the diagram out and says so instead.
test("a file leaves out a diagram that is not drawn, and keeps every drawn one and all the words", async () => {
  const renderer = vi.mocked(renderMermaidPngDataUrl);
  renderer.mockReset().mockResolvedValueOnce(null).mockResolvedValue(DRAWN_A);
  try {
    const failedThenDrawn = (await drawDiagramsForFile(`${MEMO_WITH_DIAGRAM}${MEMO_WITH_DIAGRAM}`)).html;
    const file = withoutUndrawnDiagrams(`${failedThenDrawn}${MEMO_WITH_DIAGRAM}`);

    expect(file).not.toContain("could not be rendered");
    expect(file).not.toContain("will render on this page");
    expect(file.match(/<figure\b/g)).toHaveLength(1);
    expect(file).toContain('class="document-diagram-image"');
    expect(file.match(/After the diagram\./g)).toHaveLength(3);
    expect(withoutUndrawnDiagrams("<p>No diagrams.</p>")).toBe("<p>No diagrams.</p>");
  } finally {
    renderer.mockReset().mockResolvedValue(DRAWN_A);
  }
});

// A diagram figure that has neither its source nor its picture (an account
// copy that dropped a large source before this was fixed) can never be
// drawn. It must not wait on the page as "will render" for good, and no file
// may carry its placeholder words as if they were the document's.
const SOURCELESS_DIAGRAM =
  '<figure class="document-media-block document-diagram-figure" contenteditable="false">' +
  '<div class="document-diagram-pending">Diagram will render on this page.</div></figure><p>After the lost diagram.</p>';

test("a diagram with no source and no picture is shown as one that could not be drawn", async () => {
  const renderer = vi.mocked(renderMermaidPngDataUrl);
  renderer.mockClear();

  expect(hasUnrenderedDocumentDiagram(SOURCELESS_DIAGRAM)).toBe(true);
  const page = await hydrateDocumentDiagramFigures(SOURCELESS_DIAGRAM);

  expect(page?.rendered).toBe(0);
  expect(page?.html).toContain("This diagram could not be rendered.");
  expect(page?.html).toContain('data-diagram-rendered="failed"');
  expect(page?.html).not.toContain("will render on this page");
  expect(hasUnrenderedDocumentDiagram(page?.html ?? "")).toBe(false);
  expect(renderer).not.toHaveBeenCalled();
});

test("every file leaves out and counts a diagram with no picture, whatever it carries", async () => {
  const pictureGone =
    '<figure class="document-media-block document-diagram-figure" data-diagram-rendered="true"><figcaption>Harbor flow</figcaption></figure>';
  const file = await drawDiagramsForFile(`${SOURCELESS_DIAGRAM}${pictureGone}${MEMO_WITH_DIAGRAM}`);

  expect(file.leftOut).toBe(2);
  const kept = withoutUndrawnDiagrams(file.html);
  expect(kept).not.toContain("will render on this page");
  expect(kept).not.toContain("could not be rendered");
  expect(kept).not.toContain("Harbor flow");
  expect(kept.match(/<figure\b/g)).toHaveLength(1);
  expect(kept).toContain('class="document-diagram-image"');
  expect(kept).toContain("After the lost diagram.");
  // The placeholder words alone, never drawn, never sent for drawing.
  expect(withoutUndrawnDiagrams(SOURCELESS_DIAGRAM)).toBe("<p>After the lost diagram.</p>");
});

// A figure that already holds its drawn picture is never redrawn, replaced,
// or reported as left out, whatever marks it carries: older builds stored
// drawn diagrams with no data-diagram-* marks at all, and others kept the
// source without the "rendered" mark.
const OLDER_DRAWN_FIGURES = [
  ["no marks (builds up to v0.4.5)", `<figure class="document-media-block document-diagram-figure"><img class="document-diagram-image" src="${DRAWN_B}" alt="Flowchart"></figure>`],
  ["source, no rendered mark", `<figure class="document-diagram-figure" data-diagram-source="flowchart%20LR%0AA--%3EB"><img class="document-diagram-image" src="${DRAWN_B}" alt="Flow"></figure>`],
  ["single-quoted marks", `<figure class='document-diagram-figure' data-diagram-source='flowchart%20LR'><img src='${DRAWN_B}'></figure>`],
  ["a JPEG picture", `<figure class="document-diagram-figure"><img src="data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2Q=="></figure>`],
] as const;

test.each(OLDER_DRAWN_FIGURES)("a drawn diagram stored with %s is kept as it is", async (_form, html) => {
  const renderer = vi.mocked(renderMermaidPngDataUrl);
  renderer.mockClear();
  const page = `<p>Before.</p>${html}<p>After.</p>`;

  expect(hasUnrenderedDocumentDiagram(page)).toBe(false);
  expect(await hydrateDocumentDiagramFigures(page)).toBeNull();
  const file = await drawDiagramsForFile(page);
  expect(file.leftOut).toBe(0);
  expect(file.html).toBe(page);
  expect(withoutUndrawnDiagrams(page)).toBe(page);
  expect(renderer).not.toHaveBeenCalled();
});

// A picture that is not one (a browser past its canvas limit answers
// "data:,"; a cut or empty address shows nothing) is not a drawn diagram.
test.each([
  ["the canvas-limit answer", "data:,"],
  ["an empty PNG", "data:image/png;base64,"],
  ["bytes that are not a PNG", "data:image/png;base64,QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFB"],
  ["a picture on another site", "https://example.test/diagram.png"],
])("a figure showing %s is not drawn", (_kind, src) => {
  const template = document.createElement("template");
  template.innerHTML = `<figure class="document-diagram-figure" data-diagram-rendered="true"><img class="document-diagram-image" src="${src}"></figure>`;
  const figure = template.content.querySelector("figure")!;
  expect(isDiagramFigure(figure)).toBe(true);
  expect(isDrawnDiagram(figure)).toBe(false);
});

test("a figure marked drawn that lost its picture is drawn again from its source", async () => {
  const renderer = vi.mocked(renderMermaidPngDataUrl);
  renderer.mockClear();
  const lost =
    '<figure class="document-diagram-figure" data-diagram-rendered="true" data-diagram-source="flowchart%20LR%0AA--%3EB"><img class="document-diagram-image" src="data:,"></figure>';

  expect(hasUnrenderedDocumentDiagram(lost)).toBe(true);
  const page = await hydrateDocumentDiagramFigures(lost);
  expect(page?.rendered).toBe(1);
  expect(page?.html).toContain(DRAWN_A);
  expect(page?.html).not.toContain('src="data:,"');
  expect(renderer).toHaveBeenCalledWith("flowchart LR\nA-->B");
  expect(hasUnrenderedDocumentDiagram(page?.html ?? "")).toBe(false);
});

test("a figure written with single quotes still waits to be drawn", () => {
  expect(
    hasUnrenderedDocumentDiagram(
      "<figure class='document-diagram-figure'><div class='document-diagram-pending'>Diagram will render on this page.</div></figure>",
    ),
  ).toBe(true);
});

test("a failed diagram stays failed and is not tried again", async () => {
  const renderer = vi.mocked(renderMermaidPngDataUrl);
  renderer.mockClear();
  const failed =
    '<figure class="document-diagram-figure" data-diagram-rendered="failed" data-diagram-source="flowchart%20LR"><p class="document-diagram-error">This diagram could not be rendered.</p></figure>';
  expect(hasUnrenderedDocumentDiagram(failed)).toBe(false);
  expect(await hydrateDocumentDiagramFigures(failed)).toBeNull();
  expect((await drawDiagramsForFile(failed)).leftOut).toBe(1);
  expect(renderer).not.toHaveBeenCalled();
});

// A fence past its drawing bound (DIAGRAM_LIMITS) keeps every character of
// its source and its language, shows the plain notice, and is named in the
// file's warning. One such figure never stops the others being drawn.
test("a diagram too large to draw keeps its source and says it could not be rendered", async () => {
  const renderer = vi.mocked(renderMermaidPngDataUrl);
  renderer.mockClear();
  const edges = Array.from({ length: 30_000 }, (_, index) => `n${index} -> n${index + 1};`).join("\n");
  const dot = `digraph G {\n${edges}\n}`;
  const huge = `<figure class="document-diagram-figure" data-diagram-language="dot" data-diagram-source="${encodeURIComponent(dot)}"></figure>`;
  const page = await hydrateDocumentDiagramFigures(`${huge}${MEMO_WITH_DIAGRAM}`);

  expect(page?.rendered).toBe(1);
  const template = document.createElement("template");
  template.innerHTML = page?.html ?? "";
  const [tooLarge, drawn] = Array.from(template.content.querySelectorAll("figure"));
  expect(decodeURIComponent(tooLarge.getAttribute("data-diagram-source") ?? "")).toBe(dot);
  expect(tooLarge.getAttribute("data-diagram-language")).toBe("dot");
  expect(tooLarge.getAttribute("data-diagram-rendered")).toBe("failed");
  expect(tooLarge.textContent).toBe("This diagram could not be rendered.");
  expect(drawn.querySelector("img")?.getAttribute("src")).toBe(DRAWN_A);
  expect((await drawDiagramsForFile(page?.html ?? "")).leftOut).toBe(1);
});

// The account copy keeps diagrams as their source, so the page draws them on
// every open. A diagram drawn once in this window is not drawn again: its
// picture is kept in memory by its kind and source.
test("a diagram drawn once is shown again from memory, without drawing", async () => {
  const renderer = vi.mocked(renderMermaidPngDataUrl);
  const source = "flowchart LR\n  Remembered --> Shown";
  const waiting = `<figure class="document-diagram-figure" data-diagram-source="${encodeURIComponent(source)}"><div class="document-diagram-pending">Diagram will render on this page.</div></figure>`;
  renderer.mockClear();
  expect(withKnownDiagramPictures(waiting)).toBe(waiting);

  const first = await hydrateDocumentDiagramFigures(waiting);
  const again = await hydrateDocumentDiagramFigures(waiting);
  expect(renderer).toHaveBeenCalledTimes(1);
  expect(again?.html).toBe(first?.html);
  expect(withKnownDiagramPictures(waiting)).toBe(first?.html);
});

test("a structure chart and a Mermaid diagram with the same words are drawn apart", async () => {
  const steward = vi.mocked(renderStewardDiagramPngDataUrl);
  const mermaid = vi.mocked(renderMermaidPngDataUrl);
  steward.mockClear();
  mermaid.mockClear();
  const source = encodeURIComponent("title: Same words");
  await hydrateDocumentDiagramFigures(`<figure class="document-diagram-figure" data-diagram-source="${source}"></figure>`);
  await hydrateDocumentDiagramFigures(`<figure class="document-diagram-figure" data-diagram-kind="structure" data-diagram-source="${source}"></figure>`);
  expect(mermaid).toHaveBeenCalledTimes(1);
  expect(steward).toHaveBeenCalledTimes(1);
});

// Text files (Markdown, plain text) carry a diagram as its source in a
// fenced block, drawn or not, so a Markdown file opens as the same diagram;
// a fence that is not a diagram is a plain code block. Nothing is dropped.
test("a text file carries each diagram as its fenced source and code as code", () => {
  const html =
    "<p>Intro.</p>" +
    `<figure class="document-diagram-figure" data-diagram-rendered="true" data-diagram-source="${encodeURIComponent("flowchart LR\n  A --> B")}"><img src="${DRAWN_A}"></figure>` +
    `<figure class="document-diagram-figure" data-diagram-kind="structure" data-diagram-source="${encodeURIComponent('{"title":"Org"}')}"><div class="document-diagram-pending">Structure diagram will render on this page.</div></figure>` +
    `<figure class="document-diagram-figure" data-diagram-language="text" data-diagram-source="${encodeURIComponent("just some plain text notes")}"><div class="document-diagram-pending">Diagram will render on this page.</div></figure>` +
    `<figure class="document-diagram-figure" data-diagram-rendered="failed" data-diagram-source="${encodeURIComponent("flowchart LR\n  <b>x</b> --> y")}"><p class="document-diagram-error">This diagram could not be rendered.</p></figure>` +
    `<figure class="document-diagram-figure"><img src="${DRAWN_B}"></figure>` +
    "<p>Outro.</p>";
  const template = document.createElement("template");
  template.innerHTML = diagramsAsFencedText(html);
  const blocks = Array.from(template.content.children).map((element) => element.textContent);
  expect(blocks).toEqual([
    "Intro.",
    "```mermaid\nflowchart LR\n  A --> B\n```",
    '```aperture-diagram\n{"title":"Org"}\n```',
    "```text\njust some plain text notes\n```",
    "```mermaid\nflowchart LR\n  <b>x</b> --> y\n```",
    "Outro.",
  ]);
  expect(template.content.querySelector("b")).toBeNull();
});

test("a diagram source holding backticks gets a longer fence", () => {
  const source = "flowchart LR\n  A[```] --> B";
  const template = document.createElement("template");
  template.innerHTML = diagramsAsFencedText(
    `<figure class="document-diagram-figure" data-diagram-source="${encodeURIComponent(source)}"></figure>`,
  );
  expect(template.content.textContent).toBe(`\`\`\`\`mermaid\n${source}\n\`\`\`\``);
});
