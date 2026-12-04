import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import { scopedDraftCacheKey } from "../lib/draftServerSync";
import { renderMermaidPngDataUrl } from "../lib/mermaidRender";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";
import { forgetDiagramPictures } from "../lib/documentDiagrams";

// Every picture the person sees in the editor is in the file they download.
// A diagram is drawn onto the page a moment after content arrives; a Word or
// PDF file made before that (under Vitest the page never draws it, which is
// that moment held still) draws it first. One that cannot be drawn is named
// in the export's warning.

// A 4x2 PNG: what the diagram renderer hands back.
const DIAGRAM_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAYAAAB/qH1jAAAAEUlEQVR42mP8z8DwnwEJMAIAKAYB/2bsWJMAAAAASUVORK5CYII=";

vi.mock("../lib/mermaidRender", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/mermaidRender")>()),
  renderMermaidPngDataUrl: vi.fn(),
}));

const MEMO = `# Harbor flow

Synthetic survey notes with a diagram.

\`\`\`mermaid
flowchart LR
  A[Dock] --> B[Survey]
\`\`\`

After the diagram.`;

let downloads: Blob[] = [];

beforeEach(() => {
  forgetDiagramPictures();
  window.localStorage.clear();
  downloads = [];
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: (blob: Blob) => {
      downloads.push(blob);
      return `blob:diagram-export-${downloads.length}`;
    },
  });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: () => undefined });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function openMemo() {
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{ id: "reply-diagram", title: "Harbor flow", sourceLabel: "Chat response", createdAt: "9:17 AM", content: MEMO }}
    />,
  );
}

function exportWord() {
  fireEvent.click(screen.getByRole("button", { name: "Export" }));
  fireEvent.click(screen.getByRole("button", { name: /Word document/ }));
}

/** The Word file's stored parts, readable as text (the package is not compressed). */
async function wordFile() {
  await waitFor(() => expect(downloads).toHaveLength(1));
  return new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsText(downloads[0]);
  });
}

const pendingFigures = () =>
  screen.getByRole("textbox", { name: "Document body" }).querySelectorAll("figure[data-diagram-source]:not([data-diagram-rendered])");

test("a Word file made before the diagram is drawn carries the diagram, and the page shows it too", async () => {
  vi.mocked(renderMermaidPngDataUrl).mockResolvedValue(DIAGRAM_PNG);
  openMemo();
  expect(pendingFigures()).toHaveLength(1);

  exportWord();
  const file = await wordFile();

  expect(file).toContain("word/media/");
  expect(file).not.toContain("will render on this page");
  expect(file).toContain("After the diagram.");
  expect(screen.queryByText(/could not be drawn/)).toBeNull();
  // The page is the file: the drawn diagram is on screen now as well.
  await waitFor(() => expect(pendingFigures()).toHaveLength(0));
  expect(screen.getByRole("textbox", { name: "Document body" }).querySelector("img.document-diagram-image")).not.toBeNull();
});

test("a diagram that cannot be drawn is named in the export warning, in plain words", async () => {
  vi.mocked(renderMermaidPngDataUrl).mockResolvedValue(null);
  openMemo();

  exportWord();
  const file = await wordFile();

  expect(file).not.toContain("word/media/");
  expect(file).not.toContain("will render on this page");
  expect(
    (await screen.findAllByText(/1 diagram could not be drawn, so it was left out of the Word file\./)).length,
  ).toBeGreaterThan(0);
});

test("Print draws a diagram the page has not drawn yet", { timeout: 10_000 }, async () => {
  vi.mocked(renderMermaidPngDataUrl).mockResolvedValue(DIAGRAM_PNG);
  let printed = "";
  vi.stubGlobal("print", () => {
    printed = document.getElementById("aperture-draft-print-root")?.innerHTML ?? "";
  });
  try {
    openMemo();
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(screen.getByRole("button", { name: /^Print/ }));

    // Print waits up to 4 s for pictures to load; jsdom never loads them.
    await waitFor(() => expect(printed).not.toBe(""), { timeout: 6000 });
    expect(printed).toContain(DIAGRAM_PNG);
    expect(printed).not.toContain("will render on this page");
  } finally {
    vi.unstubAllGlobals();
  }
});

// A saved draft whose diagram lost its source (the account copy once dropped
// a large one) can never be drawn: the Word file leaves it out and says so,
// instead of carrying the placeholder's words as if they were the document's.
test("a saved diagram with no source and no picture is named in the export warning, not written as words", async () => {
  vi.mocked(renderMermaidPngDataUrl).mockResolvedValue(DIAGRAM_PNG);
  window.localStorage.setItem(
    scopedDraftCacheKey({ tenantId: sampleData.currentTenant.id, userId: sampleData.me.id }),
    JSON.stringify([
      {
        id: "hist-lost-diagram",
        title: "Lost diagram memo",
        summary: "Saved earlier",
        sourceLabel: "Account draft",
        content:
          '<p>Before the diagram.</p><figure class="document-media-block document-diagram-figure"><div class="document-diagram-pending">Diagram will render on this page.</div></figure><p>After the diagram.</p>',
        updatedAt: "2026-12-03T10:00:00.000Z",
        status: "complete",
        events: [],
      },
    ]),
  );
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Lost diagram memo/ }));
  const body = screen.getByRole("textbox", { name: "Document body" });
  await waitFor(() => expect(body.textContent).toContain("Before the diagram."));

  exportWord();
  const file = await wordFile();

  expect(file).toContain("After the diagram.");
  expect(file).not.toContain("will render on this page");
  expect(file).not.toContain("could not be rendered");
  expect(
    (await screen.findAllByText(/1 diagram could not be drawn, so it was left out of the Word file\./)).length,
  ).toBeGreaterThan(0);
  // The page no longer promises to draw it.
  await waitFor(() => expect(body.textContent).toContain("This diagram could not be rendered."));
  expect(body.textContent).not.toContain("will render on this page");
});

// Markdown carries words only. The page's placeholder or notice for a diagram
// is not the document's words, so it stays out of the file.
test("a Markdown file never carries a diagram's placeholder words", async () => {
  vi.mocked(renderMermaidPngDataUrl).mockResolvedValue(null);
  openMemo();

  fireEvent.click(screen.getByRole("button", { name: "Export" }));
  fireEvent.click(screen.getByRole("button", { name: /^Markdown/ }));
  const file = await wordFile();

  expect(file).toContain("After the diagram.");
  expect(file).not.toContain("will render on this page");
  expect(file).not.toContain("could not be rendered");
});
