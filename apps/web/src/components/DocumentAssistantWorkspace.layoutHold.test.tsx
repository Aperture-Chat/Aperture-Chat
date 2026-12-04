import { gunzipSync } from "node:zlib";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import { scopedDraftCacheKey } from "../lib/draftServerSync";
import { renderMermaidPngDataUrl } from "../lib/mermaidRender";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";
import { forgetDiagramPictures } from "../lib/documentDiagrams";

const DIAGRAM_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAYAAAB/qH1jAAAAEUlEQVR42mP8z8DwnwEJMAIAKAYB/2bsWJMAAAAASUVORK5CYII=";

vi.mock("../lib/mermaidRender", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/mermaidRender")>()),
  renderMermaidPngDataUrl: vi.fn(),
}));

const MEMO_WITH_DIAGRAM = `# Harbor flow

Harbor tides rise at dawn.

\`\`\`mermaid
flowchart LR
  A[Dock] --> B[Survey]
\`\`\`

After the diagram.`;

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}

function pdfJobResponse(overrides: Record<string, unknown> = {}) {
  return json({
    id: "pdf-job-1",
    status: "queued",
    queue_position: 0,
    page_count: null,
    size_bytes: null,
    bookmark_count: null,
    conformance: null,
    error: null,
    ...overrides,
  });
}

async function readPdfExportSource(blob: Blob): Promise<{ title: string; body_html: string; css: string }> {
  const bytes = await new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
  const text =
    bytes[0] === 0x1f && bytes[1] === 0x8b
      ? gunzipSync(bytes).toString("utf8")
      : new TextDecoder().decode(bytes);
  return JSON.parse(text);
}

/** The names and text in a .docx (a zip), enough to see whether it holds a picture. */
async function readZipText(blob: Blob): Promise<string> {
  const bytes = await new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
  return new TextDecoder("latin1").decode(bytes);
}

function selectTextIn(container: HTMLElement, phrase: string) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let node: Text | null;
  while ((node = walker.nextNode() as Text | null)) {
    const start = (node.textContent ?? "").indexOf(phrase);
    if (start >= 0) {
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + phrase.length);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      return range;
    }
  }
  throw new Error(`Text not found: ${phrase}`);
}

/** Lets the open-time work settle (the page takes focus a moment after a
 * draft opens), so what a test does next is what the person does next. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 20));
  });
}

let downloads: Blob[] = [];
const fetchMock = () =>
  globalThis.fetch as unknown as {
    mockImplementation: (implementation: typeof fetch) => void;
    getMockImplementation: () => typeof fetch;
  };
let originalFetchImpl: typeof fetch;

beforeEach(() => {
  forgetDiagramPictures();
  window.localStorage.clear();
  downloads = [];
  originalFetchImpl = fetchMock().getMockImplementation();
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: (blob: Blob) => {
      downloads.push(blob);
      return `blob:neon-review-${downloads.length}`;
    },
  });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: () => undefined });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  vi.mocked(renderMermaidPngDataUrl).mockResolvedValue(DIAGRAM_PNG);
});

afterEach(() => {
  fetchMock().mockImplementation(originalFetchImpl);
  vi.restoreAllMocks();
});

// Page layout changes (a diagram drawn, pages rebalanced) are never the
// person's edits. They wait while something that needs the page as it was is
// running, and only then; they never move the person's selection; and a file
// never carries a diagram's on-page placeholder or notice.
// (Started from neon-review-layout's proofs; see tmp/export-fixes/notes.)

// Restoring a saved draft from History while the request is being read
// abandons the reading. Nothing is running any more, so the assistant can take
// a new request and the page's layout changes go through.
test("restoring a draft from History while a request is being read ends the reading, and layout changes apply again", async () => {
  // Keep askWhenUnclear ON (the default).
  const seededHistoryKey = scopedDraftCacheKey({
    tenantId: sampleData.currentTenant.id,
    userId: sampleData.me.id,
  });
  window.localStorage.setItem(
    seededHistoryKey,
    JSON.stringify([
      {
        id: "hist-saved-diagram",
        title: "Saved diagram draft",
        summary: "Saved version",
        sourceLabel: "Manual edit",
        content:
          '<section class="document-page"><p>Saved body</p><figure class="document-media-block document-diagram-figure" data-diagram-source="flowchart%20LR%0A%20%20A--%3EB"><div class="document-diagram-pending">Diagram will render on this page.</div></figure></section>',
        updatedAt: "2026-12-03T10:00:00.000Z",
        createdAt: "2026-12-03T10:00:00.000Z",
        status: "complete",
        events: [],
      },
    ]),
  );

  let streamAborted = false;
  fetchMock().mockImplementation((input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/api/chat/complete")) {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => {
          streamAborted = true;
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    }
    return Promise.resolve(json({ error: "offline" }, 503));
  });

  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "open-1",
        title: "Open memo",
        sourceLabel: "Chat response",
        createdAt: "9:00 AM",
        content: "# Open memo\n\nInitial paragraph.",
      }}
    />,
  );

  // Start a request so beginDraftIntake sets draftTrace (complete: false).
  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: { value: "Tighten the memo." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  // Confirm assistantWorking is true while intake is reading.
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Apply instruction" })).toBeDisabled(),
  );

  // Open History and restore the saved draft while intake is still in flight.
  fireEvent.click(screen.getByRole("button", { name: /History/i }));
  fireEvent.click(screen.getByRole("button", { name: /Restore Saved diagram draft from document history/i }));

  await waitFor(() => expect(streamAborted).toBe(true));
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "Document body" })).toHaveTextContent("Saved body"),
  );

  // The reading was abandoned: a new request can be sent (Send is off only
  // while the assistant works, or while the box is empty).
  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: { value: "Shorten the saved body." },
  });
  const applyDisabled = screen.getByRole("button", { name: "Apply instruction" }).hasAttribute("disabled");

  fireEvent.click(screen.getByRole("button", { name: "Export" }));
  fireEvent.click(screen.getByRole("button", { name: /Word document/ }));
  await waitFor(() => expect(downloads).toHaveLength(1));

  const pendingFiguresAfterExport = screen
    .getByRole("textbox", { name: "Document body" })
    .querySelectorAll("figure[data-diagram-source]:not([data-diagram-rendered])").length;

  expect({ applyDisabled, pendingFiguresAfterExport }).toEqual({
    applyDisabled: false,
    pendingFiguresAfterExport: 0,
  });
});

// An open inline AI edit holds a place in the text. An export meanwhile makes
// a correct file without touching the page, so the edit still applies.
test("exporting while an inline AI edit is open leaves the page alone, and the edit still applies", async () => {
  window.localStorage.setItem("aperture-ask-when-unclear-user-admin", "off");
  fetchMock().mockImplementation(async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/api/chat/complete")) {
      const body =
        'data: {"delta":"Harbor tides swell at dawn."}\n\n' +
        'data: {"done":true,"citations":[],"usage":null}\n\n' +
        "data: [DONE]\n\n";
      return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }
    return json({ error: "offline" }, 503);
  });

  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "docai-diagram",
        title: "Harbor flow",
        sourceLabel: "Chat response",
        createdAt: "9:17 AM",
        content: MEMO_WITH_DIAGRAM,
      }}
    />,
  );

  const body = screen.getByRole("textbox", { name: "Document body" });
  selectTextIn(body, "Harbor tides rise at dawn.");
  fireEvent.click(screen.getByRole("button", { name: "Inline AI edit" }));
  expect(screen.getByRole("dialog", { name: "Edit with AI" })).toBeInTheDocument();
  expect(screen.getByRole("dialog", { name: "Edit with AI" })).toHaveTextContent("Harbor tides rise at dawn.");

  fireEvent.click(screen.getByRole("button", { name: "Export" }));
  fireEvent.click(screen.getByRole("button", { name: /Word document/ }));
  await waitFor(() => expect(downloads).toHaveLength(1));
  // The file has the drawn diagram; the page waits until the edit closes.
  expect(await readZipText(downloads[0])).toContain("word/media/");
  expect(
    screen.getByRole("textbox", { name: "Document body" }).querySelectorAll("figure:not([data-diagram-rendered])"),
  ).toHaveLength(1);

  // Ask inline AI to improve the highlighted sentence, then accept the suggestion.
  fireEvent.click(screen.getByRole("option", { name: "Improve writing" }));
  const acceptButton = await screen.findByRole("button", { name: "Accept AI suggestion" });
  fireEvent.click(acceptButton);

  // Expected: accepting the suggestion applies the rewrite rather than failing
  // with "The text changed before the suggestion could be applied."
  expect(screen.queryAllByText(/The text changed before the suggestion could be applied/)).toHaveLength(0);
  expect(screen.getByRole("textbox", { name: "Document body" })).toHaveTextContent("Harbor tides swell at dawn.");
});

// The app keeps several workspaces mounted. One showing a revision another is
// running takes the finished revision when it is written.
test("a second workspace showing a running revision shows it finished", async () => {
  window.localStorage.setItem("aperture-ask-when-unclear-user-admin", "off");
  let finishRevision!: () => void;
  const gate = new Promise<void>((resolve) => {
    finishRevision = resolve;
  });
  let completeCalls = 0;

  fetchMock().mockImplementation(async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith("/api/chat/complete")) {
      completeCalls += 1;
      await gate;
      return json({
        choices: [{ message: { role: "assistant", content: "# Harbor memo\n\nRevised harbor note after review." } }],
        citations: [],
      });
    }
    return json({ error: "offline" }, 503);
  });

  render(
    <div>
      <div data-testid="slot-a">
        <DocumentAssistantWorkspace
          data={sampleData}
          brandName="Aperture Chat"
          initialDraft={{
            id: "rev-source-1",
            title: "Harbor memo",
            sourceLabel: "Chat response",
            createdAt: "9:00 AM",
            content: "# Harbor memo\n\nOriginal harbor note.",
          }}
        />
      </div>
      <div data-testid="slot-b">
        <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />
      </div>
    </div>,
  );

  const slotA = within(screen.getByTestId("slot-a"));
  const slotB = within(screen.getByTestId("slot-b"));

  // Start a revision in Workspace A.
  fireEvent.change(slotA.getByLabelText("Ask the document assistant"), {
    target: { value: "Tighten the wording." },
  });
  fireEvent.click(slotA.getByRole("button", { name: "Apply instruction" }));
  await waitFor(() => expect(completeCalls).toBe(1));

  // Workspace B opens the running revision entry from History.
  fireEvent.click(slotB.getByRole("button", { name: /History/i }));
  fireEvent.click(
    slotB.getByRole("button", { name: /Restore Harbor memo from document history \(Drafting\)/i }),
  );
  await waitFor(() =>
    expect(slotB.getByRole("textbox", { name: "Document body" })).toHaveTextContent("Original harbor note."),
  );

  // Complete the revision in Workspace A.
  await act(async () => {
    finishRevision();
  });

  await waitFor(() =>
    expect(slotA.getByRole("textbox", { name: "Document body" })).toHaveTextContent(
      "Revised harbor note after review.",
    ),
  );

  // Expected: Workspace B receives the finished revision instead of staying stale.
  expect(slotB.getByRole("textbox", { name: "Document body" })).toHaveTextContent(
    "Revised harbor note after review.",
  );
});

// A diagram that cannot be drawn is left out of the PDF, as the warning says,
// never printed as the editor's notice.
test("a diagram that cannot be drawn is left out of the PDF, not printed as the editor's notice", async () => {
  vi.mocked(renderMermaidPngDataUrl).mockResolvedValue(null);
  let uploadedBlob: Blob | null = null;
  fetchMock().mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/api/drafts/pdf-exports")) {
      const method = init?.method ?? "GET";
      if (method === "POST") {
        uploadedBlob = (init?.body as FormData).get("source") as Blob;
        return pdfJobResponse({ status: "rendering" });
      }
      if (method === "DELETE") return new Response(null, { status: 204 });
      if (url.endsWith("/file")) {
        return new Response("%PDF-1.7 synthetic", {
          status: 200,
          headers: { "Content-Type": "application/pdf", "Content-Length": "18" },
        });
      }
      return pdfJobResponse({
        status: "ready",
        page_count: 1,
        size_bytes: 18,
        bookmark_count: 0,
        conformance: "PDF/A-2b",
      });
    }
    return json({ error: "offline" }, 503);
  });

  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "pdf-failed-diagram",
        title: "Harbor flow",
        sourceLabel: "Chat response",
        createdAt: "9:17 AM",
        content: MEMO_WITH_DIAGRAM,
      }}
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Export" }));
  fireEvent.click(screen.getByRole("button", { name: /PDF document/ }));
  await waitFor(() => expect(downloads).toHaveLength(1));

  // Warning claims the diagram was left out of the PDF:
  expect(
    (await screen.findAllByText(/1 diagram could not be drawn, so it was left out of the PDF\./)).length,
  ).toBeGreaterThan(0);

  expect(uploadedBlob).not.toBeNull();
  const source = await readPdfExportSource(uploadedBlob!);
  // Expected: error text should not be printed into the PDF body.
  expect(source.body_html).not.toContain("This diagram could not be rendered.");
});

// The same for Print, which also says so.
test("Print leaves out a diagram that cannot be drawn, and says so", async () => {
  vi.mocked(renderMermaidPngDataUrl).mockResolvedValue(null);
  let printed = "";
  vi.stubGlobal("print", () => {
    printed = document.getElementById("aperture-draft-print-root")?.innerHTML ?? "";
  });
  try {
    render(
      <DocumentAssistantWorkspace
        data={sampleData}
        brandName="Aperture Chat"
        initialDraft={{
          id: "print-failed-diagram",
          title: "Harbor flow",
          sourceLabel: "Chat response",
          createdAt: "9:17 AM",
          content: MEMO_WITH_DIAGRAM,
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(screen.getByRole("button", { name: /^Print/ }));
    await waitFor(() => expect(printed).not.toBe(""));

    expect(printed).not.toContain("This diagram could not be rendered.");
    expect(printed).toContain("After the diagram.");
    await waitFor(() =>
      expect(document.querySelector(".document-export-print-notice")).toHaveTextContent(
        "Print dialog opened with the saved version. 1 diagram could not be drawn, so it was left out of the printout.",
      ),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

// Two runs at once: the page stays held until both have ended, so the second
// is not refused because the first one's end let a layout change through.
test("a new draft started while a revision runs is still held when the revision ends first", async () => {
  window.localStorage.setItem("aperture-ask-when-unclear-user-admin", "off");
  const resolvers: Array<(res: Response) => void> = [];
  fetchMock().mockImplementation((input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith("/api/chat/complete")) {
      return new Promise<Response>((resolve) => {
        resolvers.push(resolve);
      });
    }
    return Promise.resolve(json({ error: "offline" }, 503));
  });

  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "overlap-1",
        title: "Harbor flow",
        sourceLabel: "Chat response",
        createdAt: "9:17 AM",
        content: MEMO_WITH_DIAGRAM,
      }}
    />,
  );

  // Run 1: start a revision.
  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: { value: "Tighten the wording." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));
  await waitFor(() => expect(resolvers).toHaveLength(1));

  // While Run 1 is in flight, open Templates and click Create ... draft (Run 2).
  fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
  fireEvent.click(screen.getByRole("button", { name: /Create .* draft/ }));
  await waitFor(() => expect(resolvers).toHaveLength(2));

  // Run 1 fails (500), clearing draftTrace and revisionInFlightRef while Run 2 is still in flight.
  await act(async () => {
    resolvers[0](json({ error: "Temporary error" }, 500));
  });

  // Trigger a layout update via Export while Run 2 is still in flight.
  fireEvent.click(screen.getByRole("button", { name: "Export" }));
  fireEvent.click(screen.getByRole("button", { name: /Word document/ }));
  await waitFor(() => expect(downloads).toHaveLength(1));

  // Now Run 2 returns a new draft.
  await act(async () => {
    resolvers[1](
      json({
        choices: [{ message: { role: "assistant", content: "# Fresh Client Update\n\nSecond run succeeded." } }],
        citations: [],
      }),
    );
  });

  // Expected: Run 2 was either prevented from overlapping or protected by
  // layoutHold so it does NOT fail with DraftSourceChangedError.
  await waitFor(() => {
    expect(screen.queryAllByText(/so the new draft was not substituted/)).toHaveLength(0);
    expect(screen.getByRole("textbox", { name: "Document body" })).toHaveTextContent("Second run succeeded.");
  });
});

// Drawing a diagram for an export changes the page, not the words: what the
// person selected meanwhile stays selected.
test("exporting a document with an undrawn diagram keeps the person's selection", async () => {
  let resolveDiagram!: (value: string) => void;
  vi.mocked(renderMermaidPngDataUrl).mockImplementation(
    () =>
      new Promise<string>((resolve) => {
        resolveDiagram = resolve;
      }),
  );

  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "caret-diagram",
        title: "Harbor flow",
        sourceLabel: "Chat response",
        createdAt: "9:17 AM",
        content: MEMO_WITH_DIAGRAM,
      }}
    />,
  );

  await settle();
  // Start Export -> Word while diagram is pending.
  fireEvent.click(screen.getByRole("button", { name: "Export" }));
  fireEvent.click(screen.getByRole("button", { name: /Word document/ }));

  // While Export is drawing the diagram, user puts caret/selection in editor.
  const body = screen.getByRole("textbox", { name: "Document body" });
  const range = selectTextIn(body, "After the diagram.");
  expect(body.contains(range.startContainer)).toBe(true);

  await act(async () => {
    resolveDiagram(DIAGRAM_PNG);
  });
  await waitFor(() => expect(downloads).toHaveLength(1));

  // The page took the drawn diagram, and the selection is where it was.
  expect(body.querySelectorAll('figure[data-diagram-rendered="true"]')).toHaveLength(1);
  const currentSel = window.getSelection();
  expect(currentSel?.toString()).toBe("After the diagram.");
  expect(body.contains(currentSel?.anchorNode ?? null)).toBe(true);
});

// A PDF export can be canceled from the start, while a diagram is still being
// drawn for it, and then nothing is sent to be made.
test("a PDF export can be canceled while its diagrams are still being drawn", async () => {
  let resolveDiagram!: (value: string) => void;
  vi.mocked(renderMermaidPngDataUrl).mockImplementation(
    () =>
      new Promise<string>((resolve) => {
        resolveDiagram = resolve;
      }),
  );
  let pdfRequests = 0;
  fetchMock().mockImplementation(async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/api/drafts/pdf-exports")) pdfRequests += 1;
    return json({ error: "offline" }, 503);
  });
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{ id: "cancel-pdf", title: "Harbor flow", sourceLabel: "Chat response", createdAt: "9:17 AM", content: MEMO_WITH_DIAGRAM }}
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Export" }));
  fireEvent.click(screen.getByRole("button", { name: /PDF document/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Cancel PDF export" }));
  await act(async () => {
    resolveDiagram(DIAGRAM_PNG);
  });

  expect((await screen.findAllByText("PDF export canceled.")).length).toBeGreaterThan(0);
  expect(pdfRequests).toBe(0);
  expect(downloads).toHaveLength(0);
});
