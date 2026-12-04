import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import { renderMermaidPngDataUrl } from "../lib/mermaidRender";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";
import { forgetDiagramPictures } from "../lib/documentDiagrams";

// Converting a page into slides carries every diagram the page shows. Under
// Vitest the page never draws its diagrams (the moment before it does, held
// still), so Convert into slides has to draw them itself.

const DIAGRAM_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAYAAAB/qH1jAAAAEUlEQVR42mP8z8DwnwEJMAIAKAYB/2bsWJMAAAAASUVORK5CYII=";

vi.mock("../lib/mermaidRender", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/mermaidRender")>()),
  renderMermaidPngDataUrl: vi.fn(),
}));

const MEMO = `# Harbor flow

## Intake

\`\`\`mermaid
flowchart LR
  A[Dock] --> B[Survey]
\`\`\`

After the diagram.`;

beforeEach(() => {
  forgetDiagramPictures();
  window.localStorage.clear();
});
afterEach(() => vi.restoreAllMocks());

function convertMemo() {
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{ id: "reply-flow", title: "Harbor flow", sourceLabel: "Chat response", createdAt: "9:17 AM", content: MEMO }}
    />,
  );
  expect(screen.getByRole("textbox", { name: "Document body" }).querySelectorAll("figure[data-diagram-source]:not([data-diagram-rendered])")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Deck" }));
  fireEvent.click(screen.getByRole("button", { name: "Convert into slides" }));
}

test("a diagram the page has not drawn yet is drawn and gets its own slide", async () => {
  vi.mocked(renderMermaidPngDataUrl).mockResolvedValue(DIAGRAM_PNG);
  convertMemo();

  await waitFor(() => expect(screen.getByRole("button", { name: /^Slide \d+: Image \+ caption$/ })).toBeInTheDocument());
  const pictures = Array.from(document.querySelectorAll<HTMLImageElement>(".deck-slide-thumb .deck-media-image"));
  expect(pictures.map((image) => image.getAttribute("src"))).toEqual([DIAGRAM_PNG]);
  expect(screen.queryByText(/could not be drawn|open the draft until diagrams appear/)).toBeNull();
});

test("a diagram that cannot be drawn is named, with what to do about it", async () => {
  vi.mocked(renderMermaidPngDataUrl).mockResolvedValue(null);
  convertMemo();

  expect(
    await screen.findByText(
      /1 diagram could not be drawn, so it was left out of the deck\. To show it, add a picture of it to a slide\./,
    ),
  ).toBeInTheDocument();
  expect(document.querySelectorAll(".deck-slide-thumb .deck-media-image")).toHaveLength(0);
});

// Converting waits while diagrams and charts are drawn. A version the person
// saves meanwhile keeps its place in the history, and the deck arrives as the
// version after it, never under the same number.
test("a version saved while the slides are being drawn is kept, and the deck comes after it", async () => {
  let finishDrawing: (png: string | null) => void = () => undefined;
  vi.mocked(renderMermaidPngDataUrl).mockImplementation(
    () => new Promise<string | null>((resolve) => { finishDrawing = resolve; }),
  );
  convertMemo();
  await screen.findByText(/Drawing the .* for the slides/);

  const body = screen.getByRole("textbox", { name: "Document body" });
  body.innerHTML = "<h1>Harbor flow</h1><p>Edited while the slides were drawn.</p>";
  fireEvent.input(body);
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  expect(screen.getByText(/Version 2 saved from manual edits/)).toBeInTheDocument();

  finishDrawing(DIAGRAM_PNG);
  // The slides show the page as it is when they open: the edited page,
  // named by the version saved from it.
  await screen.findByText(/slides? created from Version 2/);
  expect(document.querySelector(".deck-slide-thumb .deck-media-image")).toBeNull();
  expect(document.body.textContent).toContain("Edited while the slides were drawn.");

  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  const versions = Array.from(document.querySelectorAll(".draft-version-card strong")).map((label) => label.textContent);
  expect(versions).toEqual(["Version 1", "Version 2", "Version 3"]);
  expect(screen.getByRole("button", { name: /Version 2\s*Manual edit snapshot/ })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Version 3\s*Converted from Document · Version 2/ })).toHaveAttribute("aria-pressed", "true");
});

function storedDeckTitles(): string[] {
  const titles: string[] = [];
  const walk = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") {
      const entry = value as Record<string, unknown>;
      if (entry.kind === "deck" && typeof entry.title === "string") titles.push(entry.title);
      Object.values(entry).forEach(walk);
    }
  };
  for (let index = 0; index < window.localStorage.length; index += 1) {
    try {
      walk(JSON.parse(window.localStorage.getItem(window.localStorage.key(index) ?? "") ?? "null"));
    } catch {
      // Not JSON: not a draft history.
    }
  }
  return titles;
}

// The deck is saved under the title the draft has when the slides open, not
// the one it had when Convert was pressed.
test("slides made while the title was changed are saved under the new title", async () => {
  let finishDrawing: (png: string | null) => void = () => undefined;
  vi.mocked(renderMermaidPngDataUrl).mockImplementation(
    () => new Promise<string | null>((resolve) => { finishDrawing = resolve; }),
  );
  convertMemo();
  await screen.findByText(/Drawing the .* for the slides/);
  fireEvent.change(screen.getByRole("textbox", { name: "Document title" }), { target: { value: "Renamed flow" } });

  finishDrawing(DIAGRAM_PNG);
  await waitFor(() => expect(screen.getByRole("button", { name: /^Slide \d+: Image \+ caption$/ })).toBeInTheDocument());
  expect(storedDeckTitles()).toEqual(["Renamed flow"]);
});
