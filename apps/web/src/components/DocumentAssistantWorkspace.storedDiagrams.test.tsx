import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import { forgetDiagramPictures } from "../lib/documentDiagrams";
import { draftHtmlForAccount } from "../lib/draftPageLayout";
import { scopedDraftCacheKey } from "../lib/draftServerSync";
import { renderMermaidPngDataUrl } from "../lib/mermaidRender";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";

// Every form a diagram figure has been stored in (git log -p of matters.py,
// documentDiagrams.ts, markdown.ts) opens, goes into every file, becomes a
// slide, and is saved again without being redrawn, replaced, or lost:
//  b1b3d2c1  the account kept no diagram marks: a drawn diagram is its class
//            and its picture; one not yet drawn lost its source.
//  ac71d060  source, "rendered" (true or failed), structure kind.
//  1ad66b3f  server-written raw fences (language), notes; sources over
//            60,000 characters and notes over 8,000 were dropped.
// Under Vitest the page never draws on its own, so each file draws what it
// needs (the renderer below), as a file made before the page draws does.

const DIAGRAM_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAYAAAB/qH1jAAAAEUlEQVR42mP8z8DwnwEJMAIAKAYB/2bsWJMAAAAASUVORK5CYII=";
const STORED_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAYAAAAECAIAAAAiZtkUAAAAD0lEQVR4nGP4jwEYyBUCAKYyR7lGc+55AAAAAElFTkSuQmCC";

vi.mock("../lib/mermaidRender", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/mermaidRender")>()),
  renderMermaidPngDataUrl: vi.fn(),
}));

const FLOW = encodeURIComponent("flowchart LR\n  Dock --> Survey");
const PENDING = '<div class="document-diagram-pending">Diagram will render on this page.</div>';

type StoredForm = {
  name: string;
  figure: string;
  /** In a Word file and on a slide: the stored picture, a picture drawn for the file, or none. */
  picture: "stored" | "drawn" | null;
  /** The words a Markdown file carries for it. */
  markdown: string | null;
};

const FORMS: StoredForm[] = [
  {
    name: "a drawn diagram with no marks (b1b3d2c1)",
    figure: `<figure class="document-media-block document-diagram-figure"><img class="document-diagram-image" src="${STORED_PNG}" alt="Flowchart"></figure>`,
    picture: "stored",
    markdown: null,
  },
  {
    name: "a diagram waiting with its source",
    figure: `<figure class="document-media-block document-diagram-figure" contenteditable="false" data-diagram-source="${FLOW}">${PENDING}</figure>`,
    picture: "drawn",
    markdown: "```mermaid\nflowchart LR\n  Dock --> Survey\n```",
  },
  {
    name: "a drawn diagram with its source",
    figure: `<figure class="document-media-block document-diagram-figure" contenteditable="false" data-diagram-rendered="true" data-diagram-source="${FLOW}"><img class="document-diagram-image" src="${STORED_PNG}" alt="Flowchart"></figure>`,
    picture: "stored",
    markdown: "```mermaid\nflowchart LR\n  Dock --> Survey\n```",
  },
  {
    name: "a failed diagram",
    figure: `<figure class="document-media-block document-diagram-figure" contenteditable="false" data-diagram-rendered="failed" data-diagram-source="${FLOW}"><p class="document-diagram-error">This diagram could not be rendered.</p></figure>`,
    picture: null,
    markdown: "```mermaid\nflowchart LR\n  Dock --> Survey\n```",
  },
  {
    name: "a drawn structure chart",
    figure: `<figure class="document-media-block document-diagram-figure" contenteditable="false" data-diagram-kind="structure" data-diagram-rendered="true" data-diagram-source="${encodeURIComponent('{"title":"Org"}')}"><img class="document-diagram-image" src="${STORED_PNG}" alt="Structure diagram: Org"></figure>`,
    picture: "stored",
    markdown: '```aperture-diagram\n{"title":"Org"}\n```',
  },
  {
    name: "a drawn diagram with notes",
    figure: `<figure class="document-media-block document-diagram-figure" contenteditable="false" data-diagram-notes="${encodeURIComponent("Tide notes.")}" data-diagram-rendered="true" data-diagram-source="${FLOW}"><img class="document-diagram-image" src="${STORED_PNG}" alt="Flowchart"><figcaption>Tide notes.</figcaption></figure>`,
    picture: "stored",
    markdown: "```mermaid\nflowchart LR\n  Dock --> Survey\n```",
  },
  {
    name: "a raw fence the server wrote (1ad66b3f)",
    figure: `<figure class="document-media-block document-diagram-figure" contenteditable="false" data-diagram-language="dot" data-diagram-source="${encodeURIComponent("digraph G {\n  Dock -> Survey;\n}")}">${PENDING}</figure>`,
    picture: "drawn",
    // Drawn for the Word file first, the page holds it as the Mermaid it was
    // converted to (as chat draws it); the Markdown file carries that.
    markdown: "```mermaid\nflowchart TD\n",
  },
  {
    name: "a diagram whose source the account dropped",
    figure: `<figure class="document-media-block document-diagram-figure" contenteditable="false">${PENDING}</figure>`,
    picture: null,
    markdown: null,
  },
];

const CACHE_KEY = scopedDraftCacheKey({ tenantId: sampleData.currentTenant.id, userId: sampleData.me.id });
let downloads: Blob[] = [];

beforeEach(() => {
  forgetDiagramPictures();
  window.localStorage.clear();
  downloads = [];
  vi.mocked(renderMermaidPngDataUrl).mockResolvedValue(DIAGRAM_PNG);
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: (blob: Blob) => {
      downloads.push(blob);
      return `blob:stored-diagram-${downloads.length}`;
    },
  });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: () => undefined });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function readText(blob: Blob) {
  return new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsText(blob);
  });
}

async function exportFile(button: RegExp) {
  const count = downloads.length;
  if (!screen.queryByRole("button", { name: button })) fireEvent.click(screen.getByRole("button", { name: "Export" }));
  fireEvent.click(screen.getByRole("button", { name: button }));
  await waitFor(() => expect(downloads).toHaveLength(count + 1));
  return readText(downloads[count]);
}

async function openStored(form: StoredForm) {
  window.localStorage.setItem(
    CACHE_KEY,
    JSON.stringify([
      {
        id: "stored-diagram",
        title: "Harbor record",
        summary: "Saved earlier",
        sourceLabel: "Account draft",
        content: `<p>Before the diagram.</p>${form.figure}<p>After the diagram.</p>`,
        updatedAt: "2026-12-03T10:00:00.000Z",
        status: "complete",
        events: [],
      },
    ]),
  );
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Harbor record/ }));
  const body = screen.getByRole("textbox", { name: "Document body" });
  await waitFor(() => expect(body.textContent).toContain("After the diagram."));
  return body;
}

test.each(FORMS)("$name opens, goes into every file and a deck, and saves again", async (form) => {
  const body = await openStored(form);
  const shown = () => body.querySelector("figure img")?.getAttribute("src") ?? null;
  // Open: a stored picture is shown as it is, never redrawn or replaced.
  if (form.picture === "stored") expect(shown()).toBe(STORED_PNG);
  expect(vi.mocked(renderMermaidPngDataUrl)).not.toHaveBeenCalled();

  // Word (PDF and Print make their page by the same step, prepareDocumentForFile).
  const word = await exportFile(/Word document/);
  expect(word.includes("word/media/")).toBe(form.picture !== null);
  expect(word).not.toContain("will render on this page");
  expect(word).not.toContain("could not be rendered");
  if (form.picture === null) expect((await screen.findAllByText(/1 diagram could not be drawn/)).length).toBeGreaterThan(0);
  else expect(screen.queryByText(/diagram could not be drawn/)).toBeNull();
  if (form.picture === "stored") expect(shown()).toBe(STORED_PNG);

  // Markdown: the diagram's source as a fenced block; nothing else of it.
  const markdown = await exportFile(/^Markdown/);
  expect(markdown).toContain("Before the diagram.");
  expect(markdown).toContain("After the diagram.");
  if (form.markdown) expect(markdown).toContain(form.markdown);
  expect(markdown).not.toContain("will render on this page");
  expect(markdown).not.toContain("could not be rendered");

  // Saved again: the account keeps the source (the page draws it on open)
  // or, with no source, the picture; a failed one goes back to waiting, so
  // the next open tries it again.
  const account = draftHtmlForAccount(body.innerHTML);
  expect(account.includes(STORED_PNG)).toBe(form.picture === "stored" && form.markdown === null);
  expect(account).not.toContain(DIAGRAM_PNG);
  if (form.markdown) expect(account).toContain("data-diagram-source=");
  if (form.name === "a failed diagram") {
    expect(account).not.toContain("data-diagram-rendered");
    expect(account).toContain("document-diagram-pending");
  }

  // Slides: the picture the page shows, or the one drawn for the deck.
  fireEvent.click(screen.getByRole("button", { name: "Deck" }));
  fireEvent.click(screen.getByRole("button", { name: "Convert into slides" }));
  await waitFor(() => expect(screen.getAllByRole("button", { name: /^Slide \d+:/ }).length).toBeGreaterThan(0));
  const slidePictures = Array.from(document.querySelectorAll<HTMLImageElement>(".deck-slide-thumb .deck-media-image")).map(
    (image) => image.getAttribute("src"),
  );
  const expected = form.picture === "stored" ? [STORED_PNG] : form.picture === "drawn" ? [DIAGRAM_PNG] : [];
  expect(slidePictures).toEqual(expected);
});
