import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";
import { sampleData } from "../data/sampleData";
import type { DraftNavigationGuard } from "../lib/draftNavigation";
import type { DraftHandoffRequest } from "../lib/draftHandoff";
import type { ReasoningLevel } from "./ReasoningSlider";
import type { ReasoningSignals } from "../lib/reasoningAuto";

// Auto reasoning's rules are tested in their own module; here the chooser is
// a stand-in so these tests pin only what Drafts asks it and what it sends.
const chooseReasoningLevel = vi.hoisted(() => vi.fn<(signals: ReasoningSignals) => ReasoningLevel>());
vi.mock("../lib/reasoningAuto", async (importActual) => {
  const actual = await importActual<typeof import("../lib/reasoningAuto")>();
  return {
    ...actual,
    chooseReasoningLevel,
    reasoningLevelForSend: (preference: { level: ReasoningLevel; auto: boolean }, signals: ReasoningSignals) =>
      preference.auto ? chooseReasoningLevel(signals) : actual.reasoningLevelForSend(preference, signals),
  };
});

const LEGACY_DOCUMENT_HISTORY_STORAGE_KEY = "aperture-document-history-v1";
// Draft history is cached per tenant AND user; sampleData signs in
// user-admin on tenant-example.
const SCOPED_DRAFT_CACHE_KEY = "aperture-drafts-cache-v2:tenant-example:user-admin";

beforeEach(() => {
  window.localStorage.clear();
  // These tests cover the writing itself, so the user here has turned off
  // "Ask me when unclear". DocumentAssistantIntake.test.tsx covers asking.
  window.localStorage.setItem("aperture-ask-when-unclear-user-admin", "off");
  chooseReasoningLevel.mockReset();
  chooseReasoningLevel.mockReturnValue("balanced");
  window.getSelection()?.removeAllRanges();
  delete (window as Partial<Window & { showSaveFilePicker: unknown }>).showSaveFilePicker;
  resetOfflineFetch();
});

function resetOfflineFetch() {
  const fetchMock = globalThis.fetch as unknown as {
    mockReset?: () => void;
    mockImplementation?: (implementation: typeof fetch) => void;
  };
  fetchMock.mockReset?.();
  fetchMock.mockImplementation?.(
    async () =>
      new Response(JSON.stringify({ error: "offline" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }),
  );
}

function openDocumentTools(label: "Text" | "Paragraph" | "More") {
  const button = screen.getByRole("button", { name: `${label} options` });
  if (button.getAttribute("aria-expanded") !== "true") fireEvent.click(button);
}

function documentBody() {
  return screen.getByRole("textbox", { name: "Document body" });
}

function documentText() {
  return documentBody().textContent ?? "";
}

/** The document's words, without the hidden page setup (running header and
 * footer text) and with layout whitespace (tab spacers) folded. */
function documentWordsWithoutPageSetup() {
  const clone = documentBody().cloneNode(true) as HTMLElement;
  clone.querySelectorAll(".document-page-setup, .document-page-label").forEach((node) => node.remove());
  return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
}

function dataWithApprovedDraftModel(modelId: string) {
  return {
    ...sampleData,
    models: sampleData.models.map((model) =>
      model.id === modelId
        ? { ...model, group_ids: ["group-litigation"], tenant_restricted: true }
        : model,
    ),
  };
}

function dataWithImageFirstDraftModels() {
  const baseModel = dataWithApprovedDraftModel("openrouter-openai-gpt-4o-mini")
    .models.find((model) => model.id === "openrouter-openai-gpt-4o-mini")!;
  return {
    ...sampleData,
    models: [
      {
        ...baseModel,
        id: "draft-image-model",
        name: "Draft image model",
        capabilities: { output_modalities: ["text", "image"] },
      },
      {
        ...baseModel,
        id: "draft-text-model",
        name: "Draft text model",
        capabilities: { output_modalities: ["text"] },
      },
    ],
  };
}

function ownerPreviewDataWithApprovedDraftModel(modelId: string) {
  const data = dataWithApprovedDraftModel(modelId);
  return {
    ...data,
    me: {
      ...data.me,
      id: "user-owner",
      role: "PLATFORM_OWNER" as const,
      display_name: "Aperture Platform Owner",
      group_ids: [],
    },
  };
}

function openExportDialog() {
  if (!screen.queryByRole("dialog", { name: "Export document" })) {
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
  }
}

function selectEditorText(text: string) {
  const editor = documentBody();
  const textNode = findTextNode(editor, text);
  if (!textNode) {
    throw new Error(`Could not find text in editor: ${text}`);
  }
  const start = textNode.data.indexOf(text);
  const range = document.createRange();
  range.setStart(textNode, start);
  range.setEnd(textNode, start + text.length);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function placeEditorCaretAtTextStart(text: string) {
  const editor = documentBody();
  const textNode = findTextNode(editor, text);
  if (!textNode) throw new Error(`Could not find text in editor: ${text}`);
  const range = document.createRange();
  range.setStart(textNode, textNode.data.indexOf(text));
  range.collapse(true);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function findTextNode(node: Node, text: string): Text | null {
  if (node.nodeType === Node.TEXT_NODE && node.textContent?.includes(text)) {
    return node as Text;
  }
  for (const child of Array.from(node.childNodes)) {
    const match = findTextNode(child, text);
    if (match) return match;
  }
  return null;
}

function installDownloadSpy() {
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  const downloads: Array<{ blob: Blob; filename?: string; href?: string }> = [];
  const createObjectURL = vi.fn((blob: Blob) => {
    downloads.push({ blob });
    return `blob:aperture-export-${downloads.length}`;
  });
  const revokeObjectURL = vi.fn();

  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: createObjectURL,
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: revokeObjectURL,
  });

  const clickSpy = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(function recordDownload(this: HTMLAnchorElement) {
      const latestDownload = downloads[downloads.length - 1];
      if (latestDownload) {
        latestDownload.filename = this.download;
        latestDownload.href = this.href;
      }
    });

  return {
    createObjectURL,
    downloads,
    restore: () => {
      clickSpy.mockRestore();
      if (originalCreateObjectURL) {
        Object.defineProperty(URL, "createObjectURL", {
          configurable: true,
          value: originalCreateObjectURL,
        });
      } else {
        delete (URL as Partial<typeof URL>).createObjectURL;
      }
      if (originalRevokeObjectURL) {
        Object.defineProperty(URL, "revokeObjectURL", {
          configurable: true,
          value: originalRevokeObjectURL,
        });
      } else {
        delete (URL as Partial<typeof URL>).revokeObjectURL;
      }
    },
    revokeObjectURL,
  };
}

function readBlobAsText(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read blob."));
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsText(blob);
  });
}

function disableWebSearch() {
  const button = screen.queryByRole("button", { name: "Disable web search" });
  if (button) {
    fireEvent.click(button);
  }
}

function installChatCompletionFetchMock(
  content: string | ((payload: Record<string, unknown>) => string),
  options: { uploadError?: string; activity?: unknown[] } = {},
) {
  const requests: unknown[] = [];
  const fetchMock = globalThis.fetch as unknown as {
    mockImplementation: (implementation: typeof fetch) => void;
  };
  fetchMock.mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith("/api/chat/attachments")) {
      if (options.uploadError) {
        return new Response(JSON.stringify({ detail: options.uploadError }), {
          status: 413,
          headers: { "Content-Type": "application/json" },
        });
      }
      const file = (init?.body as FormData).get("file") as File;
      return new Response(
        JSON.stringify({
          id: `upload-${file.name}`,
          name: file.name,
          size: `${file.size} B`,
          kind: "document",
          text_preview: file.name.endsWith(".pdf") ? null : "Synthetic extracted text.",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.endsWith("/api/chat/complete")) {
      const payload = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      requests.push(payload);
      const responseContent = typeof content === "function" ? content(payload) : content;
      return new Response(
        JSON.stringify({
          choices: [{ message: { role: "assistant", content: responseContent } }],
          citations: [
            {
              id: "cite-web-1",
              source_name: "NASA Artemis II",
              source_type: "web",
              source_uri: "https://www.nasa.gov/artemis-ii/",
              snippet: "NASA's Artemis II mission page.",
            },
          ],
          ...(options.activity ? { activity: options.activity } : {}),
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ error: "offline" }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  });
  return requests;
}

/** Types an instruction into the AI edit composer and runs it. */
function submitInlineAiInstruction(instruction: string) {
  fireEvent.change(screen.getByRole("combobox", { name: "AI instruction" }), {
    target: { value: instruction },
  });
  fireEvent.click(screen.getByRole("button", { name: "Run AI instruction" }));
}

/** Runs an instruction through the AI edit composer and accepts the reviewed
 * suggestion, the way a writer applies an inline edit. */
async function applyInlineAiInstruction(instruction: string) {
  submitInlineAiInstruction(instruction);
  fireEvent.click(await screen.findByRole("button", { name: "Accept AI suggestion" }));
}

function installDeferredChatCompletionFetchMock(content: string) {
  const requests: unknown[] = [];
  let resolveResponse: (response: Response) => void = () => {};
  const responsePromise = new Promise<Response>((resolve) => {
    resolveResponse = resolve;
  });
  const fetchMock = globalThis.fetch as unknown as {
    mockImplementation: (implementation: typeof fetch) => void;
  };
  fetchMock.mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith("/api/chat/complete")) {
      requests.push(JSON.parse(String(init?.body ?? "{}")));
      return responsePromise;
    }
    return new Response(JSON.stringify({ error: "offline" }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  });
  return {
    requests,
    resolve: () =>
      resolveResponse(
        new Response(
          JSON.stringify({
            choices: [{ message: { role: "assistant", content } }],
            citations: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
  };
}

function storedDraftHistory() {
  return JSON.parse(
    window.localStorage.getItem(SCOPED_DRAFT_CACHE_KEY) ?? "[]",
  ) as Array<{
    id?: string;
    title?: string;
    status?: string;
    summary?: string;
    content?: string;
    serverId?: string | null;
    serverRevision?: number | null;
    events?: Array<{ kind?: string; text?: string }>;
  }>;
}

/** Rail actions confirm in a visible notice and in the screen-reader status. */
function expectRailNotice(message: RegExp) {
  const notice = document.querySelector(".draft-rail-notice");
  expect(notice).not.toBeNull();
  expect(notice).toHaveTextContent(message);
  const announcements = Array.from(document.querySelectorAll('.sr-only[role="status"]'));
  expect(announcements.some((element) => message.test(element.textContent ?? ""))).toBe(true);
}

/** A failure stays on screen until it is closed, and is read out from there. */
function expectProblem(message: RegExp) {
  const said = screen.getByText(message);
  expect(said).toBeVisible();
  expect(said).toHaveAttribute("role", "alert");
}

/** The rail's context chips show each context switch's live state. */
function expectDraftContext(expected: { sources: string; web: string; templates: string }) {
  expect(screen.getByRole("button", { name: "Sources and files" })).toHaveTextContent(
    `Sources${expected.sources}`,
  );
  expect(screen.getByRole("button", { name: /web search/i })).toHaveTextContent(`Web${expected.web}`);
  expect(screen.getByRole("button", { name: "Choose template" })).toHaveTextContent(
    `Templates${expected.templates}`,
  );
}

function draftHistoryPanel() {
  const panel = screen
    .getAllByLabelText("Draft history")
    .find((element) => element.classList.contains("draft-history-panel"));
  if (!panel) throw new Error("Draft history panel was not open.");
  return panel;
}

function providerPagedDraft(title: string, pageCount: number, subject: string, includeImages = false) {
  const slug = subject.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "draft";
  const blocks = [`# ${title}`];
  for (let page = 1; page <= pageCount; page += 1) {
    blocks.push(
      `## Section ${page}: ${subject} page ${page}`,
      `${subject} page ${page} provides concrete drafting content from the selected model rather than a local template fallback. It includes enough detail for the editable document canvas and keeps unsupported claims marked for verification.`,
    );
    if (includeImages && page % Math.max(1, Math.floor(pageCount / 6)) === 0) {
      blocks.push(`![${subject} figure ${page}](https://example.com/${slug}-${page}.jpg "${subject} figure ${page}")`);
    }
  }
  return blocks.join("\n\n");
}

function clientUpdateProviderDraft() {
  return [
    "# Client Update Draft",
    "Matter: Anderson v. Northstar Logistics",
    "The discovery deadline remains July 12, 2026.",
    "Key developments: Provider-drafted client update content is ready for attorney review.",
  ].join("\n\n");
}

function investmentMemoProviderDraft() {
  return [
    "# Investment Memo Draft",
    "Investment thesis: Provider-drafted finance memo content supports the acquisition review.",
    "Financial snapshot: Revenue, margin, growth, and diligence figures require source confirmation.",
  ].join("\n\n");
}

function cloningResearchPaper() {
  return [
    '# “Cloning” Human Organs: Current Science, Clinical Reality, and Prospects',
    "Bioprinting, organoids, and xenotransplantation are related but distinct research programs. Each program addresses a different constraint in the effort to produce safe replacement organs for patients with end-stage disease.",
    "Patient-derived organoids model tissue development and disease in controlled laboratory settings. They support drug screening and mechanistic research, but they are not complete vascularized organs suitable for routine transplantation.",
    "Three-dimensional bioprinting can arrange cells and biomaterials into increasingly complex tissue structures. Reliable vascular networks, innervation, mechanical durability, and manufacturing consistency remain major translational barriers.",
    "Gene-edited pig organs have entered closely monitored clinical evaluation. These procedures test immune compatibility and physiologic performance, while long-term survival, infection risk, rehabilitation, and equitable access remain unresolved.",
    "Stem-cell differentiation protocols can generate specialized cardiac, hepatic, renal, and retinal cell types. The scientific progress is meaningful, although maturation and integration still separate experimental grafts from complete replacement organs.",
    "Registered trials and peer-reviewed case reports must be distinguished from institutional announcements. A rigorous review retains dates, patient context, adverse events, and uncertainty instead of treating every milestone as established clinical practice.",
    "The current evidence therefore supports cautious optimism rather than claims that literal human organ cloning is complete. Continued progress depends on transparent reporting, reproducible manufacturing, ethical oversight, and durable patient outcomes.",
    "## Works Consulted",
    "National Institutes of Health. Research resources on regenerative medicine and transplantation.",
  ].join("\n\n");
}

test("starts the draft chat clean until the user talks to the assistant", () => {
  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  expect(screen.getByLabelText("Document title")).toHaveValue("Untitled Draft");
  expect(documentText()).toBe("");
  expect(screen.getByText("Blank draft ready")).toBeInTheDocument();
  expectDraftContext({ sources: "Off", web: "On", templates: "Off" });
  expect(screen.getByRole("button", { name: "Disable web search" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(screen.getByLabelText("Assistant events")).toBeEmptyDOMElement();
  expect(screen.queryByText(/You imported a draft/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Tell me what needs changed/)).not.toBeInTheDocument();
});

test("keeps workspace knowledge and templates off while web search defaults on for general research drafts", async () => {
  const chatRequests = installChatCompletionFetchMock(
    providerPagedDraft("Artemis II Mission Draft", 25, "Artemis II mission", true),
  );

  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Sources and files" }));
  expect(screen.getByText(/Off by default/)).toBeInTheDocument();
  expect(screen.getByLabelText("Workspace sources for this draft")).toHaveTextContent(
    "Litigation Playbook",
  );
  expect(screen.getAllByRole("checkbox")[0]).not.toBeChecked();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value:
        "write a 25 page paper on the Artemis II mission. List all of the scientific discoveries and add images of the astronauts and mission.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(screen.getByLabelText("Document title")).toHaveValue("Artemis II Mission Draft");
    expect(documentText()).toContain("Artemis II mission page 25");
  });
  expect(chatRequests).toHaveLength(1);
  const payload = chatRequests[0] as {
    web_enabled: boolean;
    knowledge_config_ids: string[];
    messages: Array<{ content: string }>;
  };
  expect(payload.web_enabled).toBe(true);
  expect(payload.knowledge_config_ids).toEqual([]);
  expect(payload.messages[0].content).toContain("Use provider-hosted public web search");
  expect(documentText()).toContain("Sources");
  expect(documentText()).toContain("NASA Artemis II");
  expect(documentText()).not.toMatch(/\bshould\b/i);
  expect(documentText()).not.toMatch(/\bpaper can\b/i);
  expect(documentText()).not.toMatch(/because the prompt asks/i);
  const imageFigures = documentBody().querySelectorAll(".document-image-figure");
  expect(imageFigures.length).toBeGreaterThan(5);
  expect(documentBody().querySelector("img")?.getAttribute("src")).toContain("artemis-ii-mission");
  expect(documentText()).not.toContain("Star Wars");
  const assistantEvents = screen.getByLabelText("Assistant events");
  const trace = within(assistantEvents).getByRole("region", { name: "Aperture Chat activity trace" });
  // Under the request and above the reply, as in the chat.
  const request = within(assistantEvents).getAllByText(/Artemis/i)[0]!;
  expect(request.compareDocumentPosition(trace) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expectDraftContext({ sources: "Off", web: "On", templates: "Off" });
  expect(screen.getByText(/drafted with provider-hosted web search/)).toBeInTheDocument();
});

test("a draft written after its web search failed says so in the reply, the status, and the saved version", async () => {
  installChatCompletionFetchMock(providerPagedDraft("Harbor Lease Memo", 1, "Harbor lease"), {
    activity: [{ kind: "web", failed: true, engine: "duckduckgo", reason: "took too long to answer" }],
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: { value: "write a 2 page paper on the Harbor lease renewal" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => expect(screen.getByLabelText("Document title")).toHaveValue("Harbor Lease Renewal Draft"));
  expectDraftContext({ sources: "Off", web: "On", templates: "Off" });
  const rail = screen.getByLabelText("Assistant events");
  expect(
    within(rail).getByText(
      /The web search failed \(DuckDuckGo took too long to answer\), so this draft was written without web results\./,
    ),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/Harbor Lease Renewal Draft drafted without web results, because the web search failed\./),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  expect(
    screen.getByText(/Drafted without web results: the web search failed \(DuckDuckGo took too long to answer\)/),
  ).toBeInTheDocument();
  expect(screen.queryByText(/drafted with provider-hosted web search/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Drafted with provider web search/)).not.toBeInTheDocument();
  expect(within(rail).queryByText(/Provider web search completed/)).not.toBeInTheDocument();
});

test("a long request still gets a short document title", async () => {
  installChatCompletionFetchMock(providerPagedDraft("Napoleon", 1, "Napoleon"));
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value:
        "write a paper about Napoleon and make sure to include his most famous battles, a timeline of his rise to power, and his exile to Elba and Saint Helena",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));
  await waitFor(() => expect(screen.getByLabelText("Document title")).toHaveValue("Napoleon Draft"));
});

test("a request that runs on is titled from its opening words", async () => {
  installChatCompletionFetchMock(providerPagedDraft("Roman Empire", 1, "Roman Empire"));
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value:
        "write a paper about the long and winding history of the Roman Empire, the fall of Constantinople, the rise of the Ottoman state, Venetian trade networks, and the Crusades",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));
  await waitFor(() =>
    expect(screen.getByLabelText("Document title")).toHaveValue(
      "Long and Winding History of the Roman Empire, the Fall of Constantinople Draft",
    ),
  );
});

test("runs long-horizon document drafting with trace steps and image slots", async () => {
  const chatRequests = installChatCompletionFetchMock(
    providerPagedDraft("GLM Model Governance Report", 50, "GLM model governance", true),
  );

  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value:
        "Draft a 50 page report about GLM model governance and add images throughout the document.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(documentText()).toContain("GLM model governance page 50");
  });
  expect(chatRequests).toHaveLength(1);
  const payload = chatRequests[0] as {
    web_enabled: boolean;
    max_completion_tokens: number;
    messages: Array<{ content: string }>;
  };
  expect(payload.web_enabled).toBe(false);
  expect(payload.max_completion_tokens).toBe(24000);
  expect(payload.messages[0].content).toContain("Do not claim live web research");
  expect(documentBody().querySelectorAll(".document-image-figure").length).toBeGreaterThan(4);
  const trace = screen.getByRole("region", { name: "Aperture Chat activity trace" });
  expect(trace).toHaveClass("work-trace");
  // The steps play in one at a time, as they do in the chat.
  await waitFor(() => expect(within(trace).getByText("Finalizing response")).toBeInTheDocument(), { timeout: 8000 });
  expect(within(trace).getByText("Sizing long-form deliverable")).toBeInTheDocument();
  expect(within(trace).getByText("Preparing visual evidence")).toBeInTheDocument();
  expect(within(trace).getByText("Generating long-form answer")).toBeInTheDocument();
  expect(within(trace).getByText("Content validator loop")).toBeInTheDocument();
  expect(within(trace).getByText("Finalizing response")).toBeInTheDocument();
  expect(documentText()).not.toMatch(/\bshould\b/i);
  expect(documentText()).not.toMatch(/because the prompt asks/i);
  expect(screen.getByText(/Provider drafting completed through/)).toBeInTheDocument();
});

test("web search defaults on and can be toggled off for research drafts", async () => {
  const chatRequests = installChatCompletionFetchMock(
    providerPagedDraft("Artemis II Mission Draft", 25, "Artemis II mission"),
  );

  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  expect(screen.getByRole("button", { name: "Disable web search" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  fireEvent.click(screen.getByRole("button", { name: "Disable web search" }));
  expect(screen.getByRole("button", { name: "Enable web search" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  expectRailNotice(/Web search disabled for this draft/);

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value:
        "write a 25 page paper on the Artemis II mission. List all of the scientific discoveries and add images of the astronauts and mission.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  expect(screen.queryByText(/Researching public web sources for Artemis II Mission Draft/)).not.toBeInTheDocument();
  await waitFor(() => {
    expect(documentText()).toContain("Artemis II mission page 25");
  });
  expect(chatRequests).toHaveLength(1);
  const payload = chatRequests[0] as { web_enabled: boolean; messages: Array<{ content: string }> };
  expect(payload.web_enabled).toBe(false);
  expect(payload.messages[0].content).toContain("Do not claim live web research");
  expect(screen.getByLabelText("Document title")).toHaveValue("Artemis II Mission Draft");
  expect(documentText()).not.toContain("Star Wars");
  expectDraftContext({ sources: "Off", web: "Off", templates: "Off" });
});

test("keeps in-progress provider drafts in history when opening a new draft workspace", async () => {
  const deferredDraft = installDeferredChatCompletionFetchMock(
    "# Parallel Document Workflows\n\nThe completed draft proves the background run updated history.",
  );

  const firstWorkspace = render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value: "Draft a report about parallel document workflows.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(deferredDraft.requests).toHaveLength(1);
    expect(storedDraftHistory()[0]).toMatchObject({
      status: "running",
      summary: expect.stringMatching(/Drafting with/i),
    });
  });
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  expect(draftHistoryPanel()).toHaveTextContent("Drafting");

  firstWorkspace.unmount();
  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  expect(screen.getByLabelText("Document title")).toHaveValue("Untitled Draft");
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  expect(draftHistoryPanel()).toHaveTextContent("Drafting");

  deferredDraft.resolve();

  await waitFor(() => {
    expect(storedDraftHistory()[0]).toMatchObject({
      status: "complete",
      content: expect.stringContaining("background run updated history"),
    });
  });
  await waitFor(() => {
    const historyPanel = draftHistoryPanel();
    expect(historyPanel).not.toHaveTextContent("Drafting");
    // The offline fetch mock rejects the follow-up server save, so the honest
    // label is "Local only", never "Saved".
    expect(historyPanel).toHaveTextContent("Local only");
    expect(historyPanel).toHaveTextContent("Drafted with selected model");
  });
});

test("does not duplicate Draft in generic provider draft titles", async () => {
  installChatCompletionFetchMock(
    "# Research Paper Draft\n\nProvider-backed drafting completed without duplicating the title suffix.",
  );

  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value: "Draft a one paragraph status note confirming the live provider path.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(screen.getByLabelText("Document title")).toHaveValue("Research Paper Draft");
  });
  expect(documentText()).toContain("Provider-backed drafting completed");
});

test("uses the chat completion endpoint with web enabled for document assistant web drafts", async () => {
  const chatRequests = installChatCompletionFetchMock(
    "# Artemis II Timeline Update\n\nNASA's current Artemis II materials identify the mission as the next crewed Artemis flight.",
  );

  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value: "Draft a current research memo on the Artemis II launch timeline.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(chatRequests).toHaveLength(1);
  });
  const payload = chatRequests[0] as {
    model: string;
    web_enabled: boolean;
    citations_enabled: boolean;
    messages: Array<{ content: string }>;
  };
  expect(payload.model).toBe("agent-client-update");
  expect(payload.web_enabled).toBe(true);
  expect(payload.citations_enabled).toBe(true);
  expect(payload.messages[0].content).toContain("Use provider-hosted public web search");

  await waitFor(() => {
    expect(documentText()).toContain("NASA's current Artemis II materials");
  });
  expect(documentText()).toContain("Sources");
  expect(documentText()).toContain("NASA Artemis II");
  expect(screen.getByText(/drafted with provider-hosted web search/)).toBeInTheDocument();
});

const REASONING_AUTO_KEY = "aperture-reasoning-auto-user-admin";
const ANDERSON_REQUEST = "Draft a client update on the Anderson discovery deadline.";

function reasoningCapableData() {
  const models = sampleData.models.map((model) =>
    model.id === "agent-client-update"
      ? { ...model, capabilities: { ...model.capabilities, supported_parameters: ["reasoning_effort"] } }
      : model,
  );
  return { ...sampleData, models };
}

function openDraftSettings() {
  fireEvent.click(screen.getByRole("button", { name: "Assistant settings" }));
  return {
    auto: screen.getByRole("checkbox", { name: "Auto: choose the reasoning level automatically" }),
    rail: screen.getByRole("radiogroup", { name: "Model reasoning level" }),
  };
}

function askDocumentAssistant(request: string) {
  fireEvent.change(screen.getByLabelText("Ask the document assistant"), { target: { value: request } });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));
}

function railStop(rail: HTMLElement, name: string) {
  return within(rail).getByRole("radio", { name });
}

function expectRailLocked(rail: HTMLElement) {
  for (const stop of within(rail).getAllByRole("radio")) expect(stop).toBeDisabled();
}

function sentEfforts(requests: unknown[]) {
  return requests.map((request) => (request as { reasoning_effort: string | null }).reasoning_effort);
}

test("the Reasoning Auto box starts unchecked and Drafts sends the level the user set", async () => {
  const chatRequests = installChatCompletionFetchMock(clientUpdateProviderDraft());
  render(<DocumentAssistantWorkspace data={reasoningCapableData()} brandName="Aperture Chat" />);
  disableWebSearch();
  const { auto, rail } = openDraftSettings();
  expect(auto).not.toBeChecked();
  expect(auto).toBeEnabled();
  fireEvent.click(railStop(rail, "Smart"));

  askDocumentAssistant(ANDERSON_REQUEST);

  await waitFor(() => expect(chatRequests.length).toBeGreaterThan(0));
  expect(sentEfforts(chatRequests)).toEqual(chatRequests.map(() => "high"));
  expect(chooseReasoningLevel).not.toHaveBeenCalled();
});

test("checking Auto is remembered across sessions in the preference chat shares", () => {
  const { unmount } = render(<DocumentAssistantWorkspace data={reasoningCapableData()} brandName="Aperture Chat" />);
  fireEvent.click(openDraftSettings().auto);
  expect(window.localStorage.getItem(REASONING_AUTO_KEY)).toBe("on");
  unmount();

  render(<DocumentAssistantWorkspace data={reasoningCapableData()} brandName="Aperture Chat" />);
  const { auto, rail } = openDraftSettings();
  expect(auto).toBeChecked();
  // Auto chooses: the rail cannot be moved, and before any request it rests
  // on the neutral middle with a line saying what Auto does.
  expectRailLocked(rail);
  expect(railStop(rail, "Balanced")).toBeChecked();
  expect(screen.getByText("Aperture picks the level for each request.")).toBeInTheDocument();
});

test("with Auto on, Drafts sends the level picked from the user's request and shows it", async () => {
  window.localStorage.setItem("aperture-reasoning-level-user-admin", "fast");
  window.localStorage.setItem(REASONING_AUTO_KEY, "on");
  chooseReasoningLevel.mockReturnValue("smart");
  const chatRequests = installChatCompletionFetchMock(clientUpdateProviderDraft());
  render(<DocumentAssistantWorkspace data={reasoningCapableData()} brandName="Aperture Chat" />);
  disableWebSearch();

  askDocumentAssistant(ANDERSON_REQUEST);

  await waitFor(() => expect(chatRequests.length).toBeGreaterThan(0));
  expect(sentEfforts(chatRequests)).toEqual(chatRequests.map(() => "high"));
  expect(chooseReasoningLevel).toHaveBeenCalledTimes(1);
  expect(chooseReasoningLevel).toHaveBeenCalledWith({ text: ANDERSON_REQUEST, attachmentCount: 0, documentLength: 0 });
  await waitFor(() => expect(screen.getByRole("button", { name: "Apply instruction" })).toBeInTheDocument());
  expect(railStop(openDraftSettings().rail, "Smart")).toBeChecked();
});

test("with Auto on, a revision tells the chooser how long the working document is", async () => {
  window.localStorage.setItem(REASONING_AUTO_KEY, "on");
  const chatRequests = installChatCompletionFetchMock(clientUpdateProviderDraft());
  render(<DocumentAssistantWorkspace data={reasoningCapableData()} brandName="Aperture Chat" />);
  disableWebSearch();
  askDocumentAssistant(ANDERSON_REQUEST);
  await waitFor(() => expect(screen.getAllByText(/Discovery deadline remains July 12, 2026/i).length).toBeGreaterThan(0));

  chooseReasoningLevel.mockReturnValue("fast");
  askDocumentAssistant("Make the key developments paragraph more formal.");

  await waitFor(() => expect(chatRequests).toHaveLength(2));
  const revisionSignals = chooseReasoningLevel.mock.calls[1][0];
  expect(revisionSignals.text).toBe("Make the key developments paragraph more formal.");
  expect(revisionSignals.documentLength).toBeGreaterThan(40);
  expect(sentEfforts(chatRequests)[1]).toBe("minimal");
});

test("with Auto on, the chooser counts the files sent with the request", async () => {
  window.localStorage.setItem(REASONING_AUTO_KEY, "on");
  const chatRequests = installChatCompletionFetchMock("# Brief\n\nA synthetic brief.");
  render(<DocumentAssistantWorkspace data={reasoningCapableData()} brandName="Aperture Chat" />);
  disableWebSearch();
  fireEvent.change(screen.getByLabelText("Attach draft source files"), {
    target: {
      files: [
        new File(["Synthetic notes"], "notes.txt", { type: "text/plain" }),
        new File(["%PDF"], "scan.pdf", { type: "application/pdf" }),
      ],
    },
  });
  const chips = screen.getByRole("list", { name: "Attached draft sources" });
  await waitFor(() => expect(within(chips).getByText("notes.txt").closest("li")).toHaveClass("is-ready"));
  await waitFor(() => expect(within(chips).getByText("scan.pdf").closest("li")).toHaveClass("is-name-only"));

  askDocumentAssistant("Write a one-page brief from my notes.");

  await waitFor(() => expect(chatRequests).toHaveLength(1));
  expect(chooseReasoningLevel).toHaveBeenCalledWith(expect.objectContaining({ attachmentCount: 2 }));
});

test("unchecking Auto sends the user's own level again", async () => {
  window.localStorage.setItem("aperture-reasoning-level-user-admin", "fast");
  window.localStorage.setItem(REASONING_AUTO_KEY, "on");
  chooseReasoningLevel.mockReturnValue("smart");
  const chatRequests = installChatCompletionFetchMock(clientUpdateProviderDraft());
  render(<DocumentAssistantWorkspace data={reasoningCapableData()} brandName="Aperture Chat" />);
  disableWebSearch();
  const { auto, rail } = openDraftSettings();
  fireEvent.click(auto);
  expect(window.localStorage.getItem(REASONING_AUTO_KEY)).toBe("off");
  expect(railStop(rail, "Smart")).toBeEnabled();
  expect(railStop(rail, "Fast")).toBeChecked();

  askDocumentAssistant(ANDERSON_REQUEST);

  await waitFor(() => expect(chatRequests.length).toBeGreaterThan(0));
  expect(sentEfforts(chatRequests)).toEqual(chatRequests.map(() => "minimal"));
  expect(chooseReasoningLevel).not.toHaveBeenCalled();
});

test("a model without reasoning levels disables Auto and sends no reasoning effort", async () => {
  window.localStorage.setItem(REASONING_AUTO_KEY, "on");
  chooseReasoningLevel.mockReturnValue("smart");
  const chatRequests = installChatCompletionFetchMock(clientUpdateProviderDraft());
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  disableWebSearch();
  const { auto, rail } = openDraftSettings();
  expect(auto).toBeDisabled();
  expectRailLocked(rail);

  askDocumentAssistant(ANDERSON_REQUEST);

  await waitFor(() => expect(chatRequests.length).toBeGreaterThan(0));
  expect(sentEfforts(chatRequests)).toEqual(chatRequests.map(() => null));
  expect(chooseReasoningLevel).not.toHaveBeenCalled();
});

test("every model call of one Drafts action runs at the one level Auto picked for it", async () => {
  window.localStorage.setItem(REASONING_AUTO_KEY, "on");
  chooseReasoningLevel.mockReturnValueOnce("smart").mockReturnValue("fast");
  // Not deck JSON, so the deck assistant retries once: two calls, one action.
  const chatRequests = installChatCompletionFetchMock("## Boston Expansion\n\n- Talent density\n- Customer cluster");
  render(<DocumentAssistantWorkspace data={reasoningCapableData()} brandName="Aperture Chat" />);
  switchToDeckMode();
  fireEvent.change(screen.getByPlaceholderText("Ask the deck assistant what to build"), {
    target: { value: "Draft a Boston deck" },
  });
  fireEvent.submit(screen.getByRole("textbox", { name: "Ask the deck assistant" }).closest("form")!);

  await waitFor(() => expect(screen.getAllByText(/structured output failed validation/).length).toBeGreaterThan(0));
  expect(chatRequests).toHaveLength(2);
  expect(sentEfforts(chatRequests)).toEqual(["high", "high"]);
  expect(chooseReasoningLevel).toHaveBeenCalledTimes(1);
  expect(chooseReasoningLevel).toHaveBeenCalledWith(expect.objectContaining({ text: "Draft a Boston deck" }));
});


test("applies assistant instructions as a provider-backed new document version", async () => {
  const chatRequests = installChatCompletionFetchMock(
    "# Revised Draft\n\nClient-ready note: The update is ready for client review.\n\nSource control: Verify cited support before export.",
  );
  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  expect(
    screen.getByRole("heading", { name: "Document Assistant" }),
  ).toBeInTheDocument();
  expectDraftContext({ sources: "Off", web: "On", templates: "Off" });
  expect(screen.getByRole("button", { name: "Sources and files" })).toHaveAttribute(
    "data-tooltip",
    expect.stringMatching(/^3 workspace sources available/),
  );

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value: "Make this client ready and add source control.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(screen.getByText(/Version 2 applied from provider revision/)).toBeInTheDocument();
  });
  expect(chatRequests).toHaveLength(1);
  expect(
    (chatRequests[0] as { messages: Array<{ content: string }> }).messages[0].content,
  ).toContain("Do not describe what should be changed; make the changes directly.");
  expect(screen.getAllByText("Version 2").length).toBeGreaterThan(0);

  expect(documentText()).toContain("Client-ready note:");
  expect(documentText()).toContain("Source control:");
  expect(
    screen.getByText(/Provider revision completed through/),
  ).toBeInTheDocument();
});

test("a changed-my-mind pivot starts a fresh draft instead of a focused revision", async () => {
  const chatRequests = installChatCompletionFetchMock(
    "# Community Solar Microgrids Proposal\n\nA wholly new proposal drafted from scratch about community solar microgrids.",
  );
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "pivot-transfer",
        title: "Office lease memo",
        sourceLabel: "transferred chat",
        createdAt: "7:11 PM",
        content: "# Office lease memo\n\nDetailed lease analysis for the downtown office.",
      }}
    />,
  );
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value: "I changed my mind — make me a proposal about community solar microgrids instead.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(documentText()).toContain("wholly new proposal drafted from scratch");
  });
  expect(chatRequests).toHaveLength(1);
  const prompt = (chatRequests[0] as { messages: Array<{ content: string }> }).messages[0].content;
  // The pivot routes through fresh creation, not the focused revision
  // contract that preserves the old document.
  expect(prompt).not.toContain("Revision request:");
  expect(documentText()).not.toContain("lease analysis");
});

test("treats an MLA request on a populated paper as an in-place transformation", async () => {
  const sourcePaper = cloningResearchPaper();
  const deferredRevision = installDeferredChatCompletionFetchMock(
    [
      "Taylor Example",
      "Professor Rivera",
      "BIO 410",
      "29 August 2026",
      "",
      sourcePaper,
    ].join("\n\n"),
  );
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "mla-transform-transfer",
        title: "Cloning Human Organs Scientific Review",
        sourceLabel: "transferred chat",
        createdAt: "9:24 PM",
        content: sourcePaper,
      }}
    />,
  );
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value: "Write this paper in MLA format without removing any research or citations.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => expect(deferredRevision.requests).toHaveLength(1));
  // The old document stays visible while the transformation is running.
  expect(documentText()).toContain("Reliable vascular networks");
  expect(documentText()).toContain("literal human organ cloning is complete");
  expect(screen.getByLabelText("Document title")).toHaveValue(
    "Cloning Human Organs Scientific Review",
  );
  const payload = deferredRevision.requests[0] as {
    max_completion_tokens: number;
    messages: Array<{ content: string }>;
  };
  expect(payload.messages[0].content).toContain("Revision request:");
  expect(payload.messages[0].content).toContain("Current document:");
  expect(payload.messages[0].content).toContain("in-place transformation");
  expect(payload.messages[0].content).not.toContain("Draft type:");
  expect(payload.max_completion_tokens).toBe(12000);

  deferredRevision.resolve();
  await waitFor(() => {
    expect(screen.getByText(/Version 2 applied from provider revision/)).toBeInTheDocument();
  });
  expect(documentText()).toContain("Professor Rivera");
  expect(documentText()).toContain("Reliable vascular networks");
  expect(documentText()).toContain("ethical oversight");
});

test("leaves a populated paper unchanged when a whole-document transform drops its content", async () => {
  const sourcePaper = cloningResearchPaper();
  installChatCompletionFetchMock(
    "# MLA Paper\n\nTaylor Example\nProfessor Rivera\nBIO 410\n29 August 2026\n\n## Works Cited",
  );
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "unsafe-mla-transform-transfer",
        title: "Cloning Human Organs Scientific Review",
        sourceLabel: "transferred chat",
        createdAt: "9:24 PM",
        content: sourcePaper,
      }}
    />,
  );
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: { value: "Convert the entire paper to MLA format." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(screen.getAllByText(/in-place transformation must retain/i).length).toBeGreaterThan(0);
  });
  expect(documentText()).toContain("Reliable vascular networks");
  expect(documentText()).toContain("ethical oversight");
  expect(documentText()).not.toContain("Taylor Example");
  expect(screen.queryByText(/Version 2 applied from provider revision/)).not.toBeInTheDocument();
});

test("keeps the current document visible until an explicit replacement succeeds", async () => {
  const deferredDraft = installDeferredChatCompletionFetchMock(
    "# Solar Microgrid Report\n\nA new report about community solar microgrids.",
  );
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "transactional-replacement-transfer",
        title: "Office lease memo",
        sourceLabel: "transferred chat",
        createdAt: "7:11 PM",
        content: "# Office lease memo\n\nDetailed lease analysis for the downtown office.",
      }}
    />,
  );
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value: "I changed my mind — start over with a new report about community solar microgrids.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => expect(deferredDraft.requests).toHaveLength(1));
  expect(screen.getByLabelText("Document title")).toHaveValue("Office lease memo");
  expect(documentText()).toContain("Detailed lease analysis");

  deferredDraft.resolve();
  await waitFor(() => expect(documentText()).toContain("community solar microgrids"));
  expect(documentText()).not.toContain("Detailed lease analysis");
});

test("clears revision instructions immediately and keeps a durable working lifecycle", async () => {
  const deferredRevision = installDeferredChatCompletionFetchMock(
    "# Operations Brief\n\nThe existing operational summary remains intact.\n\nThe expanded analysis adds concrete owners, milestones, dependencies, and verification steps.",
  );
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "revision-lifecycle-transfer",
        title: "Operations Brief",
        sourceLabel: "transferred chat",
        createdAt: "7:10 PM",
        content:
          "# Operations Brief\n\nThe existing operational summary remains intact.",
      }}
    />,
  );
  disableWebSearch();

  const instructionBox = screen.getByLabelText("Ask the document assistant");
  const sendButton = screen.getByRole("button", { name: "Apply instruction" });
  fireEvent.change(instructionBox, {
    target: { value: "Expand the analysis with more operational detail." },
  });
  fireEvent.click(sendButton);

  expect(instructionBox).toHaveValue("");
  expect(instructionBox).toBeDisabled();
  expect(sendButton).toBeDisabled();
  expect(documentBody()).toHaveClass("is-ai-editing");
  expect(documentBody()).toHaveAttribute("aria-busy", "true");
  const workingTrace = screen.getByRole("status", { name: "Aperture Chat activity trace" });
  expect(workingTrace).toHaveClass("work-trace");
  expect(workingTrace).toHaveTextContent("Aperture Chat is working");
  await waitFor(() => expect(workingTrace).toHaveTextContent("Revising current document"));
  // What comes next is named; steps not reached yet stay out of the timeline.
  expect(workingTrace).toHaveTextContent("Preserving document structure");
  expect(within(workingTrace).queryByText("Finalizing revised version")).not.toBeInTheDocument();
  expect(screen.getByText(/Revising the current document through/)).toBeInTheDocument();
  expect(deferredRevision.requests).toHaveLength(1);
  fireEvent.click(sendButton);
  expect(deferredRevision.requests).toHaveLength(1);

  await waitFor(() => {
    expect(storedDraftHistory()[0]).toMatchObject({
      status: "running",
      summary: expect.stringMatching(/Revising with/),
    });
  });

  deferredRevision.resolve();

  await waitFor(() => {
    expect(documentText()).toContain("expanded analysis adds concrete owners");
    expect(screen.getByText(/Version 2 applied from provider revision/)).toBeInTheDocument();
  });
  expect(instructionBox).toBeEnabled();
  expect(documentBody()).not.toHaveClass("is-ai-editing");
  expect(documentBody()).toHaveAttribute("aria-busy", "false");
  const completedTrace = screen.getByRole("region", { name: "Aperture Chat activity trace" });
  expect(completedTrace).toHaveTextContent(/Worked for \d+s/);
  fireEvent.click(within(completedTrace).getByRole("button", { name: "Collapse work trace" }));
  expect(within(completedTrace).queryByText("Revising current document")).not.toBeInTheDocument();
  expect(within(completedTrace).getByText("3 steps")).toBeInTheDocument();
  expect(storedDraftHistory()[0]).toMatchObject({
    status: "complete",
    events: expect.arrayContaining([
      expect.objectContaining({
        kind: "assistant",
        text: expect.stringMatching(/Provider revision completed through/),
      }),
    ]),
  });
});

test("applies an explicit two-page expansion only when two new pages are returned", async () => {
  const chatRequests = installChatCompletionFetchMock(
    "# Expansion Brief\n\nThe original summary remains intact.\n\n---\n\n## Added Analysis One\n\nThe first added page expands the operational analysis with concrete detail.\n\n---\n\n## Added Analysis Two\n\nThe second added page extends the analysis with risks, owners, and next steps.",
  );
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "two-page-expansion-transfer",
        title: "Expansion Brief",
        sourceLabel: "transferred chat",
        createdAt: "7:11 PM",
        content: "# Expansion Brief\n\nThe original summary remains intact.",
      }}
    />,
  );
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: { value: "Make this two pages longer and expand on the content." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(screen.getByText(/Version 2 applied from provider revision/)).toBeInTheDocument();
  });
  expect(documentBody().querySelectorAll("section.document-page")).toHaveLength(3);
  expect(documentText()).toContain("Added Analysis One");
  expect(documentText()).toContain("Added Analysis Two");
  expect(chatRequests).toHaveLength(1);
  expect((chatRequests[0] as { max_completion_tokens: number }).max_completion_tokens).toBe(
    24000,
  );
});

test("preserves document tables as markdown table context during provider revisions", async () => {
  const chatRequests = installChatCompletionFetchMock(
    "# Revised Table Draft\n\n| Phase | Owner | Status |\n|---|---|---|\n| Intake | Taylor | Ready |\n| Review | Legal | Open |",
  );
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "table-transfer",
        title: "Table Draft",
        sourceLabel: "table smoke test",
        createdAt: "9:17 AM",
        content: `# Table Draft

| Phase | Owner | Status |
|---|---|---|
| Intake | Taylor | Draft |
| Review | Legal | Open |`,
      }}
    />,
  );

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value: "Update the Intake row status to Ready while keeping the table.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(screen.getByText(/Version 2 applied from provider revision/)).toBeInTheDocument();
  });
  const prompt = (chatRequests[0] as { messages: Array<{ content: string }> }).messages[0].content;
  expect(prompt).toContain("Preserve existing tables as Markdown pipe tables");
  expect(prompt).toContain("| Phase | Owner | Status |");
  expect(prompt).toContain("| --- | --- | --- |");
  expect(prompt).toContain("| Intake | Taylor | Draft |");
  expect(documentBody().querySelector(".document-data-table")).toBeInTheDocument();
  expect(documentText()).toContain("Ready");
});

test("preserves transferred images and hyperlinks through focused assistant revisions", async () => {
  const sourceUrl = "https://example.com/artemis_mission?source=draft_view";
  const imageUrl = "https://example.com/mission-team.jpg";
  const chatRequests = installChatCompletionFetchMock((payload) => {
    const prompt = ((payload.messages as Array<{ content: string }>)[0]?.content ?? "");
    const currentDocument = prompt.split("\n\nCurrent document:\n")[1] ?? "";
    return currentDocument.replace(/^## Page 1 — /m, "## ");
  });

  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "asset-preservation-transfer",
        title: "Artemis Mission Brief",
        sourceLabel: "transferred chat",
        createdAt: "9:30 PM",
        content: `# Artemis Mission Brief

[NASA mission page](${sourceUrl})

![Crew portrait](${imageUrl} "Official crew portrait")

## Page 1 — Background

The mission paragraph and its surrounding content must remain intact.`,
      }}
    />,
  );
  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: { value: "Remove the written page number from the heading only." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(screen.getByText(/Version 2 applied from provider revision/)).toBeInTheDocument();
  });
  const request = chatRequests[0] as {
    messages: Array<{ content: string }>;
    web_enabled: boolean;
  };
  const prompt = request.messages[0].content;
  expect(request.web_enabled).toBe(false);
  expect(prompt).toMatch(/\[NASA mission page\]\(\/api\/drafts\/preserved-assets\/link-\d+\)/);
  expect(prompt).toMatch(/!\[Crew portrait\]\(\/api\/drafts\/preserved-assets\/image-\d+/);
  expect(documentBody().querySelector(`a[href="${sourceUrl}"]`)).toBeInTheDocument();
  expect(documentBody().querySelector(`img[src="${imageUrl}"]`)).toBeInTheDocument();
  expect(documentText()).toContain("Background");
  expect(documentText()).not.toContain("Page 1 — Background");
  expect(documentText()).toContain(
    "The mission paragraph and its surrounding content must remain intact.",
  );
});

test("leaves the current draft unchanged when a revision drops protected assets", async () => {
  const sourceUrl = "https://example.com/protected-source";
  const imageUrl = "https://example.com/protected-image.jpg";
  installChatCompletionFetchMock("# Replacement\n\nThe provider omitted the existing document assets.");
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "unsafe-revision-transfer",
        title: "Protected Draft",
        sourceLabel: "transferred chat",
        createdAt: "9:31 PM",
        content: `# Protected Draft

[Research source](${sourceUrl})

![Evidence](${imageUrl} "Evidence image")

## Page 2 — Findings

This original finding must remain in the live editor.`,
      }}
    />,
  );
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: { value: "Remove the page number from the heading." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(screen.getAllByText(/current document was left unchanged/i).length).toBeGreaterThan(0);
  });
  expect(documentText()).toContain("Findings");
  expect(documentText()).toContain("This original finding must remain in the live editor.");
  expect(documentBody().querySelector(`a[href="${sourceUrl}"]`)).toBeInTheDocument();
  expect(documentBody().querySelector(`img[src="${imageUrl}"]`)).toBeInTheDocument();
  expect(screen.queryByText(/Version 2 applied from provider revision/)).not.toBeInTheDocument();
});

test("restores a selected prior version in the editor", async () => {
  installChatCompletionFetchMock(
    "# Revised Draft\n\nSource control: Verify cited support before export.",
  );
  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: { value: "Add source control." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(documentText()).toContain("Source control:");
  });

  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(screen.getByRole("button", { name: /Version 1/ }));
  expect(documentText()).not.toContain("Source control:");
  expect(screen.getByText(/Version 1 restored/)).toBeInTheDocument();
});

test("keeps manual document edits in a single stable editor value", () => {
  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  const editor = documentBody();
  const manualText = "Manual client note.\n\nMatter: Anderson v. Northstar Logistics";

  editor.innerHTML = "<p>Manual client note.</p><p>Matter: Anderson v. Northstar Logistics</p>";
  fireEvent.input(editor);

  expect(documentText()).toContain("Manual client note.");
  expect(documentText()).toContain("Matter: Anderson v. Northstar Logistics");
  expect(screen.getByText(/unsaved edits/)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Save version" }));

  expect(screen.getByText(/Version 2 saved from manual edits/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  expect(screen.getByRole("button", { name: /Version 2/ })).toBeInTheDocument();
  expect(documentText()).toContain("Manual client note.");
  expect(manualText).toContain("Matter: Anderson");
});

test("starts non-legal drafts from the template chooser through the provider", async () => {
  installChatCompletionFetchMock(investmentMemoProviderDraft());
  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
  fireEvent.click(screen.getByRole("button", { name: "Finance" }));
  fireEvent.click(screen.getByRole("button", { name: /Create Investment Memo draft/ }));

  await waitFor(() => {
    expect(screen.getByLabelText("Document title")).toHaveValue("Investment Memo Draft");
    expect(documentText()).toContain("Investment thesis:");
  });
  expect(documentText()).toContain("Financial snapshot:");
  expect(screen.getByText(/Investment Memo Draft drafted with provider-hosted web search/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Export" })).toBeEnabled();
});

test("applies a template card to the current draft without replacing its content", async () => {
  installChatCompletionFetchMock(clientUpdateProviderDraft());
  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
  fireEvent.click(screen.getByRole("button", { name: /Create Client Update draft/ }));
  await waitFor(() => {
    expect(documentText()).toContain("Anderson v. Northstar Logistics");
  });
  // A Client Update is a letter: Times New Roman on the firm's page.
  expect(documentBody().querySelector(".document-page-setup")?.getAttribute("style")).toContain("Times New Roman");
  const textBefore = documentWordsWithoutPageSetup();

  fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
  fireEvent.click(screen.getByRole("button", { name: "Finance" }));
  const investmentMemoCard = screen
    .getAllByRole("button", { name: /Investment Memo/ })
    .find((button) => !button.textContent?.includes("Start"));
  expect(investmentMemoCard).toBeDefined();
  fireEvent.click(investmentMemoCard as HTMLElement);

  // The template's page and type replace the letter's; not a word changes
  // and nothing is injected into the document.
  expect(screen.getByLabelText("Document title")).toHaveValue("Client Update Draft");
  expect(documentBody().querySelector(".document-page-setup")?.getAttribute("style")).toContain("Calibri");
  expect(documentWordsWithoutPageSetup()).toBe(textBefore);
  expect(documentText()).not.toContain("Source draft content");
  expect(documentText()).not.toContain("no model call was made");
  expect(screen.getByText(/Investment Memo layout applied: Calibri 11 pt/)).toBeInTheDocument();
  expect(
    screen.getByText(/Applied the Investment Memo template's page, type, and structure/),
  ).toBeInTheDocument();
  expect(screen.getAllByText("Version 2").length).toBeGreaterThan(0);
  expect(screen.getByText("Latest saved revision")).toBeInTheDocument();
  expect(screen.getByText("Investment Memo template layout applied")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Dismiss saved revision banner" }));

  expect(screen.queryByText("Latest saved revision")).not.toBeInTheDocument();
  expect(documentText()).toContain("Anderson v. Northstar Logistics");
});

test("uploads a Word-openable template into a blank canvas", async () => {
  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  fireEvent.change(screen.getByLabelText("Upload Word document template"), {
    target: {
      files: [
        new File(
          [
            "<h1>Engagement Letter Template</h1><p>{{content}}</p><h2>Signature block</h2>",
          ],
          "Engagement Letter Template.doc",
          { type: "application/msword" },
        ),
      ],
    },
  });

  await waitFor(() => {
    expect(screen.getByLabelText("Document title")).toHaveValue(
      "Engagement Letter Template",
    );
  });
  expect(documentText()).toContain("Engagement Letter Template");
  expect(documentText()).toContain("{{content}}");
  expect(documentText()).toContain("Signature block");
  expect(
    screen.getByText(/Engagement Letter Template\.doc saved to templates and added to the canvas/),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/Saved and added Engagement Letter Template\.doc as a Word template on the blank canvas/),
  ).toBeInTheDocument();
  expect(window.localStorage.getItem("aperture-document-word-templates-v1")).toContain(
    "Engagement Letter Template.doc",
  );
});

// Minimal real .docx: centered bold+underlined title, centered SECTION 1,
// justified clause with an underlined lead run, a List Paragraph styled
// paragraph, a hard Word page break, and a centered signature page.
const SAMPLE_DOCX_BASE64 =
  "UEsDBBQAAAAIAHmI+1z1bniw+gAAAC0CAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbK2Ru07DMBSGd57C8lolDgwIoTgduIzAUB7gyD5JrPomH7c0b4/TlA6owMJo/5fvl92uD86yPSYywUt+XTecoVdBGz9I/r55ru44owxegw0eJZ+Q+Lq7ajdTRGIl7EnyMed4LwSpER1QHSL6ovQhOcjlmAYRQW1hQHHTNLdCBZ/R5yrPHbxrH7GHnc3s6VCulyEJLXH2sBhnluQQozUKctHF3utvlOpEqEvy6KHRRFoVAxcXCbPyM+CUey0vk4xG9gYpv4ArLvERkhY6qJ0ryfr3mgs7Q98bhef83BZTUEhUntzZ+qw4MH711w7Kk0X6/xVL7xdeHH+7+wRQSwMEFAAAAAgAeYj7XLmBRHGwAAAAKgEAAAsAAABfcmVscy8ucmVsc43POw7CMAwG4J1TRN5pWgaEUJMuCKkrKgeIEjeNaB5KwqO3JwMDIAZG278/y233sDO5YUzGOwZNVQNBJ70yTjM4D8f1DkjKwikxe4cMFkzQ8VV7wlnkspMmExIpiEsMppzDntIkJ7QiVT6gK5PRRytyKaOmQciL0Eg3db2l8d0A/mGSXjGIvWqADEvAf2w/jkbiwcurRZd/nPhKFFlEjZnB3UdF1atdFRYob+nHi/wJUEsDBBQAAAAIAHmI+1yd87I3rgAAABsBAAAcAAAAd29yZC9fcmVscy9kb2N1bWVudC54bWwucmVsc43PuwrCQBAF0N6vWKY3m1iISDZpREgr8QOGzeSB+2JnFfP3LtgoWFhehjl3pm6f1ogHRV68U1AVJQhy2g+LmxRc+/P2AIITugGNd6RgJYa22dQXMpjyDs9LYJERxwrmlMJRStYzWeTCB3J5MvpoMeUYJxlQ33AiuSvLvYyfBjRfpugGBbEbKhD9Gugf24/jounk9d2SSz8qJKfV5PtFj3GipOCdi+yAbGr59VPzAlBLAwQUAAAACAB5iPtc1FEz36sAAAD0AAAADwAAAHdvcmQvc3R5bGVzLnhtbEWNwQ6CMBBE735Fs3cpejCGULiZmHjwoB+wgQok7bbpNiB/b4kot5m8vJmyflsjRh14cKTgkOUgNDWuHahT8Hxc9mcQHJFaNI60glkz1NWunAqOs9Eskk9cTAr6GH0hJTe9tsiZ85oSe7lgMaYaOjm50PrgGs2c5q2Rxzw/SYsDQfUbFFMRZ5+OPAbsAvoexIqurYLbwPH+J4tFaBdpRPOlYsOyKuXqbomrD1BLAwQUAAAACAB5iPtclyo3vrEBAAACBAAAEQAAAHdvcmQvZG9jdW1lbnQueG1srVNNi9swEL33Vwy6r530UIqJvZhFDYFNNsTZvcvWxFaxJSHJcf3vKzlOYSFtWLYXfTBP8+bNG60ef3UtnNFYoWRKltGCAMpKcSHrlLwefzx8J2Adk5y1SmJKRrTkMfuyGhKuqr5D6cBnkDYZUtI4p5M4tlWDHbOR0ih97KRMx5y/mjoelOHaqAqt9QRdG39dLL7FHROSZD5lqfg45dbhpvcmbD8rGJIza1NSeTY0JM5W8Z/oZbmcyzis/RUeKFqc4TPEZUW+3T9TKOjhbfNEC8jXB0q3dHcMKHfBXgg+Wck7Uvp03LzsYPkRklK55u8Ud2QuoyXQ3TpfT9qSd7zzMjmXWM0q76s2aNGckWTwMkg0fgpqVqOFLZN+N+AUaDTBTHANQgAL7yNwtJURJXIQ0keEhbw2iGEyovtqdeHGFq9SnoV1e2ZYbZi+Jd1lG8lD6zm0Hvpgp8dVy3rrcwjXqN6B7LsSjW/Kv+jndFRyUCc4CWMdaK8zutWo0vgC3ahDmzzm2ur/PyWb9S4/vh4o7L1v96svRC19K8pxckQz44Q3pMRWDTe1x/MPC4fr781+A1BLAQIUAxQAAAAIAHmI+1z1bniw+gAAAC0CAAATAAAAAAAAAAAAAACAAQAAAABbQ29udGVudF9UeXBlc10ueG1sUEsBAhQDFAAAAAgAeYj7XLmBRHGwAAAAKgEAAAsAAAAAAAAAAAAAAIABKwEAAF9yZWxzLy5yZWxzUEsBAhQDFAAAAAgAeYj7XJ3zsjeuAAAAGwEAABwAAAAAAAAAAAAAAIABBAIAAHdvcmQvX3JlbHMvZG9jdW1lbnQueG1sLnJlbHNQSwECFAMUAAAACAB5iPtc1FEz36sAAAD0AAAADwAAAAAAAAAAAAAAgAHsAgAAd29yZC9zdHlsZXMueG1sUEsBAhQDFAAAAAgAeYj7XJcqN76xAQAAAgQAABEAAAAAAAAAAAAAAIABxAMAAHdvcmQvZG9jdW1lbnQueG1sUEsFBgAAAAAFAAUAQAEAAKQFAAAAAA==";

function sampleDocxFile(name = "Sample Services Agreement.docx") {
  const bytes = Uint8Array.from(atob(SAMPLE_DOCX_BASE64), (char) => char.charCodeAt(0));
  return new File([bytes], name, {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
}

test("uploads a .docx template preserving alignment, underline, and Word page breaks", async () => {
  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  fireEvent.change(screen.getByLabelText("Upload Word document template"), {
    target: { files: [sampleDocxFile()] },
  });

  await waitFor(() => {
    expect(documentText()).toContain("SAMPLE SERVICES AGREEMENT");
  });
  const editorHtml = documentBody().innerHTML;
  // Centered title/heading paragraphs keep alignment the editor and DOCX
  // export understand.
  expect(editorHtml).toContain('text-align: center');
  expect(editorHtml).toContain('text-align: justify');
  // Underlined runs survive import.
  expect(editorHtml).toMatch(/<u>\s*SAMPLE SERVICES AGREEMENT\s*<\/u>/);
  expect(editorHtml).toMatch(/<u>\s*1\.1 ENGAGEMENT:\s*<\/u>/);
  // The Word hard page break produces real document pages: the signature
  // page starts on its own sheet.
  expect(editorHtml.match(/class="document-page"/g)?.length).toBe(2);
  expect(documentText()).toContain("SIGNATURE PAGE");
  // No mammoth intermediates leak into the document.
  expect(editorHtml).not.toContain("doc-align-");
  // The fixture's List Paragraph style is mapped, so no import warning fires.
  expect(screen.queryByText(/Template import note/)).not.toBeInTheDocument();
});

test("a template card on a blank canvas places the real template in its format", async () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);

  fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
  fireEvent.click(screen.getByRole("button", { name: "Legal" }));
  const card = screen
    .getAllByRole("button", { name: /Legal Contract/ })
    .find((button) => button.classList.contains("draft-template-card"));
  fireEvent.click(card as HTMLElement);

  expect(screen.getByLabelText("Document title")).toHaveValue("Legal Contract Draft");
  const setup = documentBody().querySelector(".document-page-setup");
  expect(setup?.getAttribute("style")).toContain("Times New Roman");
  expect(setup?.className).toContain("document-format-signatures");
  expect(documentText()).toContain("SERVICES AGREEMENT");
  expect(documentText()).toContain("IN WITNESS WHEREOF");
  // Real contract structure, not a placeholder outline.
  expect(documentBody().querySelectorAll("p.document-clause").length).toBeGreaterThan(5);
  expect(documentBody().querySelectorAll("table.document-signature-table .document-signature-rule")).toHaveLength(8);
  expect(documentBody().querySelector("h1")?.getAttribute("style")).toContain("text-align: center");
  expect(screen.getByText(/Legal Contract template added in Times New Roman 12 pt, single spacing, Letter, 1-inch margins/)).toBeInTheDocument();
});

test("a letterhead with no body text is not treated as a blank canvas", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  const editor = documentBody();
  editor.innerHTML =
    '<div class="document-page-setup" style="width: 612pt; height: 792pt"><p class="document-page-normal"><br></p><div class="document-page-header"><p>Firm Name LLP</p></div></div><p><img src="data:image/png;base64,iVBORw0KGgo=" alt="Firm logo"></p>';
  fireEvent.input(editor);

  fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
  fireEvent.click(screen.getByRole("button", { name: "Legal" }));
  const card = screen
    .getAllByRole("button", { name: /Legal Contract/ })
    .find((button) => button.classList.contains("draft-template-card"));
  fireEvent.click(card as HTMLElement);

  // The logo stays and the template's text is not poured over it.
  expect(documentBody().querySelector('img[alt="Firm logo"]')).not.toBeNull();
  expect(documentText()).not.toContain("SERVICES AGREEMENT");
  expect(screen.getByText(/Legal Contract layout applied/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Undo document edit" }));
  expect(documentBody().querySelector(".document-page-header")?.textContent).toBe("Firm Name LLP");
});

test("a contract drafted without a template is set as a contract", async () => {
  const chatRequests = installChatCompletionFetchMock(
    [
      "# MUTUAL NONDISCLOSURE AGREEMENT",
      "This Agreement is made as of [Effective Date] between Acme Corp. and Beta LLC.",
      "## ARTICLE 1. DEFINITIONS",
      "### 1.1 Exclusions",
      "Confidential Information excludes information that:\n(a) is public; or\n(b) was already known.",
      "IN WITNESS WHEREOF, the parties have executed this Agreement.",
      "**ACME CORP.**",
      "By: ______________\nName: ______________",
      "**BETA LLC**",
      "By: ______________\nName: ______________",
    ].join("\n\n"),
  );
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: { value: "Draft a mutual NDA between Acme Corp. and Beta LLC." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => expect(documentText()).toContain("MUTUAL NONDISCLOSURE AGREEMENT"));
  const prompt = (chatRequests[0] as { messages: Array<{ content: string }> }).messages[0].content;
  expect(prompt).toContain("The editor sets the page itself");
  expect(documentBody().querySelector(".document-page-setup")?.getAttribute("style")).toContain("Times New Roman");
  expect(documentBody().querySelectorAll("p.document-clause")).toHaveLength(2);
  expect(documentBody().querySelector("table.document-signature-table")?.textContent).toContain("BETA LLC");
});

test("a plain-English layout request is applied without a model call and can be undone", async () => {
  const chatRequests = installChatCompletionFetchMock("unused");
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  const editor = documentBody();
  editor.innerHTML = "<h1>Board Memo</h1><p>The committee reviewed the proposal and recommends approval of the budget.</p>";
  fireEvent.input(editor);

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: { value: "Make it Arial 11 pt, double spaced, with 1.25 inch margins and page numbers at the bottom right." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  expect(chatRequests).toHaveLength(0);
  const setup = documentBody().querySelector(".document-page-setup");
  expect(setup?.getAttribute("style")).toContain("font-family: Arial");
  expect(setup?.getAttribute("style")).toContain("padding-left: 90pt");
  expect(setup?.getAttribute("style")).toContain("line-height: 2.3");
  expect(setup?.querySelector(".document-page-footer")?.innerHTML).toContain("text-align: right");
  expect(documentText()).toContain("The committee reviewed the proposal");
  expect(
    screen.getByText(
      "Applied Arial, 11 pt, double spacing, 1.25-inch margins, page numbers bottom right. Nothing was rewritten.",
    ),
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Undo document edit" }));
  expect(documentBody().querySelector(".document-page-setup")).toBeNull();
  expect(documentText()).toContain("The committee reviewed the proposal");
});

test("a layout named in a drafting request shapes the draft and stays out of its title", async () => {
  installChatCompletionFetchMock("# MASTER SERVICES AGREEMENT\n\nThis Agreement is entered into as of [Effective Date].");
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: { value: "Draft a master services agreement with a software vendor in Garamond 12 pt on legal-size paper." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => expect(documentText()).toContain("MASTER SERVICES AGREEMENT"));
  const style = documentBody().querySelector(".document-page-setup")?.getAttribute("style") ?? "";
  expect(style).toContain("font-family: Garamond");
  expect(style).toContain("height: 1008pt");
  const title = (screen.getByLabelText("Document title") as HTMLInputElement).value;
  expect(title).not.toMatch(/garamond|legal-size|paper/i);
});

test("drafting from an uploaded Word template keeps the template's page and styles", async () => {
  installChatCompletionFetchMock(
    "# SAMPLE SERVICES AGREEMENT\n\n## 1. ENGAGEMENT\n\nThe Firm shall:\n(a) advise the Client; and\n(b) draft documents.",
  );
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.change(screen.getByLabelText("Upload Word document template"), {
    target: { files: [sampleDocxFile()] },
  });
  await waitFor(() => expect(documentText()).toContain("SIGNATURE PAGE"));
  const templateSetup = documentBody().querySelector(".document-page-setup")?.getAttribute("style");
  expect(templateSetup).toBeTruthy();

  if (!screen.queryByRole("button", { name: /^Create .* draft$/ })) {
    fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
  }
  fireEvent.click(screen.getByRole("button", { name: /^Create .* draft$/ }));

  await waitFor(() => expect(documentText()).toContain("advise the Client"));
  const draftedSetup = documentBody().querySelector(".document-page-setup")?.getAttribute("style") ?? "";
  // Same page, margins, and Normal text as the Word template.
  const pageOf = (style: string) => style.replace(/;\s*color:.*$/, "");
  expect(pageOf(draftedSetup)).toBe(pageOf(templateSetup ?? ""));
  // A contract form still gets the contract's clause layout.
  expect(documentBody().querySelectorAll("p.document-clause")).toHaveLength(2);
});

test("renders template fill-in underscores as continuous blank-line spans", async () => {
  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  fireEvent.change(screen.getByLabelText("Upload Word document template"), {
    target: {
      files: [
        new File(
          [
            "<h1>Blank Line Template</h1><p>Between ______________ Association and Manager, dated __.</p>",
          ],
          "Blank Line Template.doc",
          { type: "application/msword" },
        ),
      ],
    },
  });

  await waitFor(() => {
    expect(documentText()).toContain("Association and Manager");
  });
  const editorHtml = documentBody().innerHTML;
  expect(editorHtml).toContain('<span class="document-blank">______________</span>');
  // Runs under 3 underscores stay plain text.
  expect(editorHtml).toContain("dated __.");
  expect(editorHtml).not.toContain('<span class="document-blank">__</span>');
});

test("sends the uploaded template structure to the drafting model", async () => {
  const chatRequests = installChatCompletionFetchMock(
    "# Escrow Closing Instructions\n\nGenerated draft body.",
  );
  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  fireEvent.change(screen.getByLabelText("Upload Word document template"), {
    target: {
      files: [
        new File(
          [
            "<h1>Escrow Closing Instructions</h1><p>Wire instructions follow the escrow addendum.</p><h2>Disbursement schedule</h2>",
          ],
          "Escrow Closing Instructions.doc",
          { type: "application/msword" },
        ),
      ],
    },
  });
  await waitFor(() => {
    expect(documentText()).toContain("Wire instructions follow the escrow addendum.");
  });

  fireEvent.click(
    screen.getByRole("button", { name: /Create Escrow Closing Instructions draft/ }),
  );

  await waitFor(() => {
    expect(chatRequests).toHaveLength(1);
  });
  const prompt = (chatRequests[0] as { messages: Array<{ content: string }> }).messages[0]
    .content;
  expect(prompt).toContain('Follow the selected "Escrow Closing Instructions" template');
  expect(prompt).toContain("--- TEMPLATE START ---");
  expect(prompt).toContain("Wire instructions follow the escrow addendum.");
  expect(prompt).toContain("Disbursement schedule");
});

test("includes the selected template structure in a template-referencing revision", async () => {
  const chatRequests = installChatCompletionFetchMock(
    "# Conformed Draft\n\nThe draft now follows the uploaded template structure.",
  );
  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  fireEvent.change(screen.getByLabelText("Upload Word document template"), {
    target: {
      files: [
        new File(
          [
            "<h1>Outside Counsel Memo</h1><p>[Draft content]</p><h2>Approval workflow</h2>",
          ],
          "Outside Counsel Memo.doc",
          { type: "application/msword" },
        ),
      ],
    },
  });
  await waitFor(() => {
    expect(documentText()).toContain("Approval workflow");
  });

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: { value: "Rewrite this document to fully match the template." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(chatRequests).toHaveLength(1);
  });
  const prompt = (chatRequests[0] as { messages: Array<{ content: string }> }).messages[0]
    .content;
  expect(prompt).toContain('Follow the selected "Outside Counsel Memo" template');
  expect(prompt).toContain("--- TEMPLATE START ---");
  expect(prompt).toContain(
    "Restructure the current document to follow the template while keeping the document's substantive content.",
  );
});

test("uploads a Word template and conforms the current draft to it", async () => {
  installChatCompletionFetchMock(clientUpdateProviderDraft());
  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
  fireEvent.click(screen.getByRole("button", { name: /Create Client Update draft/ }));
  await waitFor(() => {
    expect(documentText()).toContain("Anderson v. Northstar Logistics");
  });

  fireEvent.change(screen.getByLabelText("Upload Word document template"), {
    target: {
      files: [
        new File(
          [
            "<h1>Outside Counsel Memo</h1><p>[Draft content]</p><h2>Approval workflow</h2>",
          ],
          "Outside Counsel Memo.doc",
          { type: "application/msword" },
        ),
      ],
    },
  });

  await waitFor(() => {
    expect(screen.getByLabelText("Document title")).toHaveValue(
      "Client Update Draft - Outside Counsel Memo",
    );
  });
  expect(documentText()).toContain("Outside Counsel Memo");
  expect(documentText()).toContain("Approval workflow");
  expect(documentText()).toContain("Anderson v. Northstar Logistics");
  expect(documentText()).not.toContain("[Draft content]");
  expect(
    screen.getByText(/Outside Counsel Memo\.doc saved to templates and applied to the current draft/),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/Saved and applied Outside Counsel Memo\.doc as a Word template without removing the current draft content/),
  ).toBeInTheDocument();
  expect(screen.getAllByText("Version 2").length).toBeGreaterThan(0);
});

test("persists uploaded Word templates in the drawer across reloads", async () => {
  installChatCompletionFetchMock(clientUpdateProviderDraft());
  const view = render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  fireEvent.change(screen.getByLabelText("Upload Word document template"), {
    target: {
      files: [
        new File(
          [
            "<h1>Outside Counsel Memo</h1><p>[Draft content]</p><h2>Approval workflow</h2>",
          ],
          "Outside Counsel Memo.doc",
          { type: "application/msword" },
        ),
      ],
    },
  });

  await waitFor(() => {
    expect(window.localStorage.getItem("aperture-document-word-templates-v1")).toContain(
      "Outside Counsel Memo.doc",
    );
  });

  view.unmount();
  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
  fireEvent.click(screen.getByRole("button", { name: "Legal" }));
  fireEvent.click(screen.getByRole("button", { name: /Create Client Update draft/ }));
  await waitFor(() => {
    expect(documentText()).toContain("Anderson v. Northstar Logistics");
  });

  fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
  fireEvent.click(screen.getByRole("button", { name: "Uploaded" }));
  const persistedTemplateCard = screen
    .getAllByRole("button", { name: /Outside Counsel Memo/ })
    .find((button) => !button.textContent?.includes("Start"));
  expect(persistedTemplateCard).toBeDefined();
  fireEvent.click(persistedTemplateCard as HTMLElement);

  expect(screen.getByLabelText("Document title")).toHaveValue(
    "Client Update Draft - Outside Counsel Memo",
  );
  expect(documentText()).toContain("Approval workflow");
  expect(documentText()).toContain("Anderson v. Northstar Logistics");
  expect(documentText()).not.toContain("[Draft content]");
});

test("persists document history across workspace reloads", async () => {
  installChatCompletionFetchMock(investmentMemoProviderDraft());
  const view = render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
  fireEvent.click(screen.getByRole("button", { name: "Finance" }));
  fireEvent.click(screen.getByRole("button", { name: /Create Investment Memo draft/ }));
  await waitFor(() => {
    expect(documentText()).toContain("Investment thesis:");
  });
  fireEvent.click(screen.getAllByRole("button", { name: "Document history" })[0]);

  expect(
    screen.getByRole("button", {
      name: /Restore Investment Memo Draft from document history/,
    }),
  ).toBeInTheDocument();

  view.unmount();
  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );
  fireEvent.click(screen.getAllByRole("button", { name: "Document history" })[0]);

  expect(
    screen.getByRole("button", {
      name: /Restore Investment Memo Draft from document history/,
    }),
  ).toBeInTheDocument();
});

test("without connected models Drafts preserves prompts and manual document workflows", () => {
  const chatRequests = installChatCompletionFetchMock("This must not be requested.");
  render(<DocumentAssistantWorkspace data={{ ...sampleData, models: [], providers: [] }} initialDraft={{
    id: "manual-import-no-model",
    title: "Imported manual draft",
    sourceLabel: "Imported document",
    createdAt: "9:00 AM",
    content: "# Imported manual draft\n\nOriginal imported content.",
  }} />);

  expect(screen.getByRole("button", { name: "Document drafting model" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Document drafting model" })).toHaveTextContent("No models connected");
  expect(screen.getByText("AI drafting is unavailable.").closest("p")).toHaveTextContent("Ask your administrator to connect a model and grant your group access");
  expect(screen.getByRole("button", { name: "Rename document with AI" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Inline AI edit" })).toBeDisabled();
  const prompt = screen.getByRole("textbox", { name: "Ask the document assistant" });
  fireEvent.change(prompt, { target: { value: "Draft a client update when a model is connected." } });
  expect(screen.getByRole("button", { name: "Apply instruction" })).toBeDisabled();
  fireEvent.submit(prompt.closest("form")!);
  expect(prompt).toHaveValue("Draft a client update when a model is connected.");
  expect(chatRequests).toHaveLength(0);

  fireEvent.change(screen.getByLabelText("Document title"), { target: { value: "Manually renamed document" } });
  documentBody().innerHTML = "<p>Manually edited imported content.</p>";
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  expect(documentText()).toContain("Manually edited imported content.");
  const saved = JSON.parse(window.localStorage.getItem(SCOPED_DRAFT_CACHE_KEY) ?? "[]") as Array<{ title: string; content: string }>;
  expect(saved.some((item) => item.title === "Manually renamed document" && item.content.includes("Manually edited imported content."))).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Export" }));
  expect(screen.getByRole("dialog", { name: "Export document" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  expect(screen.getByRole("button", { name: /Restore Manually renamed document from document history/ })).toBeInTheDocument();
  expect(chatRequests).toHaveLength(0);
});

test("an unavailable model keeps an open inline edit and composer prompt intact", () => {
  const chatRequests = installChatCompletionFetchMock("This must not be requested.");
  const view = render(<DocumentAssistantWorkspace data={sampleData} />);
  documentBody().innerHTML = "<p>Preserve the original selected wording.</p>";
  fireEvent.input(documentBody());
  const prompt = screen.getByRole("textbox", { name: "Ask the document assistant" });
  fireEvent.change(prompt, { target: { value: "My pending document instruction" } });
  selectEditorText("original selected wording");
  fireEvent.click(screen.getByRole("button", { name: "Inline AI edit" }));
  const dialog = screen.getByRole("dialog", { name: "Edit with AI" });
  fireEvent.change(within(dialog).getByRole("combobox", { name: "AI instruction" }), { target: { value: "My pending inline instruction" } });

  view.rerender(<DocumentAssistantWorkspace data={{ ...sampleData, providers: sampleData.providers.map((provider) => ({ ...provider, connected: false })) }} />);
  expect(within(dialog).getByRole("button", { name: "Run AI instruction" })).toBeDisabled();
  fireEvent.click(within(dialog).getByRole("button", { name: "Run AI instruction" }));
  fireEvent.submit(prompt.closest("form")!);
  expect(prompt).toHaveValue("My pending document instruction");
  expect(within(dialog).getByRole("combobox", { name: "AI instruction" })).toHaveValue("My pending inline instruction");
  expect(documentText()).toContain("Preserve the original selected wording.");
  expect(chatRequests).toHaveLength(0);

  view.rerender(<DocumentAssistantWorkspace data={sampleData} />);
  expect(screen.getByRole("button", { name: "Apply instruction" })).toBeEnabled();
  expect(within(dialog).getByRole("button", { name: "Run AI instruction" })).toBeEnabled();
  expect(prompt).toHaveValue("My pending document instruction");
});

test("without connected models deck creation remains manual and AI requests retain their prompt", () => {
  const chatRequests = installChatCompletionFetchMock("This must not be requested.");
  render(<DocumentAssistantWorkspace data={{ ...sampleData, models: [], providers: [], me: { ...sampleData.me, role: "PLATFORM_OWNER" } }} />);
  expect(screen.getByText("AI drafting is unavailable.").closest("p")).toHaveTextContent("Connect a provider and enable a model in the Platform Owner Console");
  fireEvent.click(screen.getByRole("button", { name: "Deck", exact: true }));
  expect(screen.getByText("Slide 1 of 1")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Rename deck with AI" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Edit slide with AI" })).toBeDisabled();
  const prompt = screen.getByRole("textbox", { name: "Ask the deck assistant" });
  fireEvent.change(prompt, { target: { value: "Build this deck after setup." } });
  fireEvent.submit(prompt.closest("form")!);
  expect(prompt).toHaveValue("Build this deck after setup.");
  expect(chatRequests).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Export" }));
  expect(screen.getByText("PowerPoint deck")).toBeInTheDocument();
});

test("external navigation uses a stable guard that reads current unsaved edits and unregisters", () => {
  const changed = vi.fn<(guard: DraftNavigationGuard | null) => void>();
  const view = render(<DocumentAssistantWorkspace data={sampleData} onNavigationGuardChange={changed} />);
  const guard = changed.mock.calls[0]?.[0];
  expect(guard).toBeTypeOf("function");
  const cleanProceed = vi.fn();
  act(() => guard!("open a clean page", cleanProceed));
  expect(cleanProceed).toHaveBeenCalledOnce();
  documentBody().innerHTML = "<p>Keep the edits created after guard registration.</p>";
  fireEvent.input(documentBody());
  const dirtyProceed = vi.fn();
  act(() => guard!("open another page", dirtyProceed));
  expect(dirtyProceed).not.toHaveBeenCalled();
  const dialog = screen.getByRole("dialog", { name: "Unsaved draft edits" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));
  expect(documentText()).toContain("Keep the edits created after guard registration.");
  act(() => guard!("open another page", dirtyProceed));
  fireEvent.click(screen.getByRole("button", { name: "Discard and continue" }));
  expect(dirtyProceed).toHaveBeenCalledOnce();
  expect(changed).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(changed).toHaveBeenLastCalledWith(null);
});

test("session-ended navigation does not call PUT /live on a live shared draft with unsaved edits", async () => {
  const fetchSpy = vi.mocked(globalThis.fetch);
  const putLiveCalls = () =>
    fetchSpy.mock.calls.filter(([url, init]) => String(url).includes("/live") && init?.method === "PUT");
  const changed = vi.fn<(guard: DraftNavigationGuard | null) => void>();
  const draftId = "draft-shared-1";
  fetchSpy.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes(`/api/drafts/${draftId}/sharing`)) {
      return new Response(JSON.stringify({
        draft_id: draftId,
        owner: { id: sampleData.me.id, display_name: sampleData.me.display_name, email: sampleData.me.email },
        role: "owner",
        can_manage: true,
        matter_bound: false,
        groups: [{ id: "g1", name: "Team", member_count: 2 }],
        people: [],
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.includes(`/api/drafts/${draftId}/live/events`)) {
      return new Response("", { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    if (url.includes(`/api/drafts/${draftId}/live`) && (!init?.method || init.method === "GET")) {
      return new Response(JSON.stringify({
        live: {
          draft_id: draftId,
          kind: "document",
          seq: 1,
          current_revision: 1,
          title: "Shared Memo",
          content: "<p>Server text.</p>",
          content_sha256: "a".repeat(64),
          updated_at: "2026-12-21T00:00:00Z",
          updated_by_user_id: sampleData.me.id,
          updated_by_client: null,
        },
        role: "owner",
        updated_by_name: sampleData.me.display_name,
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.includes(`/api/drafts/${draftId}/live`) && init?.method === "PUT") {
      return new Response(JSON.stringify({ detail: "Session expired." }), { status: 401, headers: { "content-type": "application/json" } });
    }
    if (url.includes(`/api/drafts/${draftId}`)) {
      return new Response(JSON.stringify({
        document: {
          id: draftId,
          tenant_id: "tenant-example",
          owner_user_id: sampleData.me.id,
          matter_id: null,
          kind: "document",
          title: "Shared Memo",
          current_revision: 1,
          created_at: "2026-12-21T00:00:00Z",
          updated_at: "2026-12-21T00:00:00Z",
          archived: false,
        },
        revision: {
          draft_id: draftId,
          tenant_id: "tenant-example",
          owner_user_id: sampleData.me.id,
          revision: 1,
          title: "Shared Memo",
          content: "<p>Server text.</p>",
          content_sha256: "a".repeat(64),
          sanitizer_version: "v1",
          created_at: "2026-12-21T00:00:00Z",
        },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
  });

  render(<DocumentAssistantWorkspace data={sampleData} initialServerDraftId={draftId} onNavigationGuardChange={changed} />);
  await waitFor(() => expect(documentText()).toContain("Server text."));
  await waitFor(() => expect(fetchSpy.mock.calls.some(([url]) => String(url).includes(`/api/drafts/${draftId}/live`))).toBe(true));

  documentBody().innerHTML = "<p>Edited while session expired.</p>";
  fireEvent.input(documentBody());
  const callsBefore = putLiveCalls().length;
  const proceed = vi.fn();
  const guard = changed.mock.calls[0]?.[0];
  act(() => guard!("sign in again", proceed, { sessionEnded: true }));

  expect(putLiveCalls()).toHaveLength(callsBefore);
  expect(proceed).not.toHaveBeenCalled();
  expect(await screen.findByRole("dialog", { name: "Unsaved draft edits" })).toBeInTheDocument();
});

test("image models stay out of the drafting model picker and settings", () => {
  render(<DocumentAssistantWorkspace data={dataWithImageFirstDraftModels()} />);

  const trigger = screen.getByRole("button", { name: "Document drafting model" });
  expect(trigger).toHaveTextContent("Draft text model");

  fireEvent.click(trigger);
  const options = within(screen.getByRole("listbox", { name: "Select drafting model" })).getAllByRole("option");
  expect(options.map((option) => option.textContent)).toEqual([expect.stringContaining("Draft text model")]);
  expect(screen.queryByRole("button", { name: "Set Draft image model as default drafting model" })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Assistant settings" }));
  const agentSelector = screen.getByLabelText("Drafting agent");
  expect(within(agentSelector).getAllByRole("option").map((option) => option.textContent)).toEqual([
    expect.stringContaining("Draft text model"),
  ]);
});

test("an Azure AI Foundry image deployment with no capability data stays out of Drafts but draws pictures", () => {
  const data = dataWithImageFirstDraftModels();
  const foundryImage = { ...data.models[0], id: "foundry-gpt-image", name: "Foundry image deployment", upstream_model_id: "gpt-image-1", capabilities: null };
  render(<DocumentAssistantWorkspace data={{ ...data, models: [foundryImage, data.models[1]] }} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Document drafting model" }));
  const options = within(screen.getByRole("listbox", { name: "Select drafting model" })).getAllByRole("option");
  expect(options.map((option) => option.textContent)).toEqual([expect.stringContaining("Draft text model")]);
  fireEvent.keyDown(screen.getByRole("listbox", { name: "Select drafting model" }), { key: "Escape" });

  switchToDeckMode();
  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Image + caption" }));
  fireEvent.click(screen.getByRole("button", { name: "Add image" }));
  const dialog = screen.getByRole("dialog", { name: "Slide picture" });
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Picture description" }), {
    target: { value: "A city skyline at dusk" },
  });
  expect(within(dialog).getByRole("button", { name: "Generate AI picture" })).toHaveAttribute(
    "data-tooltip",
    "Generate a picture with Foundry image deployment",
  );
});

test("a saved image-model drafting default falls back to a text model", () => {
  window.localStorage.setItem("aperture-document-draft-model-v1", "draft-image-model");
  render(<DocumentAssistantWorkspace data={dataWithImageFirstDraftModels()} />);
  expect(screen.getByRole("button", { name: "Document drafting model" }))
    .toHaveTextContent("Draft text model");
});

test("a workspace with only an image model has no drafting model to pick", () => {
  const data = dataWithImageFirstDraftModels();
  render(<DocumentAssistantWorkspace data={{ ...data, models: [data.models[0]] }} />);
  const trigger = screen.getByRole("button", { name: "Document drafting model" });
  expect(trigger).toBeDisabled();
  expect(trigger).toHaveTextContent("No models connected");
});

test("an image model hidden from drafting still powers deck pictures", () => {
  render(<DocumentAssistantWorkspace data={dataWithImageFirstDraftModels()} brandName="Aperture Chat" />);
  switchToDeckMode();
  expect(screen.getByRole("button", { name: "Toggle AI slide images" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Image + caption" }));
  fireEvent.click(screen.getByRole("button", { name: "Add image" }));
  const dialog = screen.getByRole("dialog", { name: "Slide picture" });
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Picture description" }), {
    target: { value: "A city skyline at dusk" },
  });
  const generate = within(dialog).getByRole("button", { name: "Generate AI picture" });
  expect(generate).toBeEnabled();
  expect(generate).toHaveAttribute("data-tooltip", "Generate a picture with Draft image model");
});

test("an unavailable drafting model falls back to text when an image model is first", () => {
  const data = dataWithImageFirstDraftModels();
  const view = render(
    <DocumentAssistantWorkspace data={{
      ...data,
      models: [{ ...data.models[1], id: "draft-temporary-model", name: "Temporary drafting model" }],
    }} />,
  );
  expect(screen.getByRole("button", { name: "Document drafting model" }))
    .toHaveTextContent("Temporary drafting model");

  view.rerender(<DocumentAssistantWorkspace data={data} />);
  expect(screen.getByRole("button", { name: "Document drafting model" }))
    .toHaveTextContent("Draft text model");
});

test("starring a drafting model in the topbar menu makes it the persistent default", () => {
  const data = dataWithApprovedDraftModel("openrouter-openai-gpt-4o-mini");
  const view = render(
    <DocumentAssistantWorkspace data={data} brandName="Aperture Chat" />,
  );

  const trigger = screen.getByRole("button", { name: "Document drafting model" });
  expect(trigger).toHaveTextContent("Client Update Agent");

  // The whole trigger opens the menu; picking a row is session-only.
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("option", { name: /OpenRouter: openai\/gpt-4o-mini/ }));
  expect(
    screen.getByText(/OpenRouter: openai\/gpt-4o-mini selected for drafting/),
  ).toBeInTheDocument();
  expect(window.localStorage.getItem("aperture-document-draft-model-v1")).toBeNull();

  // The star pins it as the default across sessions, chat-style.
  fireEvent.click(trigger);
  fireEvent.click(
    screen.getByRole("button", {
      name: "Set OpenRouter: openai/gpt-4o-mini as default drafting model",
    }),
  );
  expect(
    screen.getByText(/OpenRouter: openai\/gpt-4o-mini is now your default drafting model/),
  ).toBeInTheDocument();
  expect(window.localStorage.getItem("aperture-document-draft-model-v1")).toBe(
    "openrouter-openai-gpt-4o-mini",
  );

  fireEvent.click(screen.getByRole("button", { name: "Assistant settings" }));
  expect(screen.getByLabelText("Drafting agent")).toHaveValue(
    "openrouter-openai-gpt-4o-mini",
  );

  view.unmount();
  render(
    <DocumentAssistantWorkspace data={data} brandName="Aperture Chat" />,
  );

  expect(
    screen.getByRole("button", { name: "Document drafting model" }),
  ).toHaveTextContent("OpenRouter: openai/gpt-4o-mini");
});

test("document drafting model selector includes connected platform-owner models", () => {
  const data = ownerPreviewDataWithApprovedDraftModel("openrouter-openai-gpt-4o-mini");
  render(
    <DocumentAssistantWorkspace data={data} brandName="Aperture Chat" />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Document drafting model" }));
  const options = screen.getAllByRole("option").map((option) => option.textContent ?? "");

  expect(options.some((text) => text.includes("Client Update Agent"))).toBe(true);
  expect(options.some((text) => text.includes("OpenRouter: openai/gpt-4o-mini"))).toBe(true);
  expect(options.some((text) => text.includes("OpenAI: GPT-5.5"))).toBe(true);
});

test("infers a finance template from a draft request", async () => {
  const chatRequests = installChatCompletionFetchMock(
    "# Investment Memo Draft\n\nInvestment thesis: AI software services acquisition has provider-drafted diligence support.\n\nOpportunity: AI software services acquisition",
  );

  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value: "Draft a finance investment memo for an AI software services acquisition.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(screen.getByLabelText("Document title")).toHaveValue("Investment Memo Draft");
    expect(documentText()).toContain("Investment thesis:");
  });
  expect(chatRequests).toHaveLength(1);
  const payload = chatRequests[0] as { messages: Array<{ content: string }>; web_enabled: boolean };
  expect(payload.web_enabled).toBe(false);
  expect(payload.messages[0].content).toContain("Draft type: Investment Memo");
  expect(payload.messages[0].content).toContain("Do not claim live web research");
  expect(documentText()).toContain(
    "Opportunity: AI software services acquisition",
  );
  expect(documentText()).not.toContain("Requested focus:");
  expect(screen.getByText(/Provider drafting completed through/)).toBeInTheDocument();
});

test("fills legal draft request details instead of reusing the seeded matter", async () => {
  const chatRequests = installChatCompletionFetchMock(
    "# Client Update Draft\n\nMatter: Cobalt Logistics discovery response\n\nThe discovery response is ready for attorney review before external delivery.",
  );

  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value: "Draft a client update for Cobalt Logistics discovery response.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(screen.getByLabelText("Document title")).toHaveValue("Client Update Draft");
    expect(documentText()).toContain(
      "Matter: Cobalt Logistics discovery response",
    );
  });
  expect(chatRequests).toHaveLength(1);
  const payload = chatRequests[0] as { messages: Array<{ content: string }>; web_enabled: boolean };
  expect(payload.web_enabled).toBe(false);
  expect(payload.messages[0].content).toContain("Draft type: Client Update");
  expect(documentText()).not.toContain(
    "Matter: Anderson v. Northstar Logistics",
  );
  expect(screen.getByRole("button", { name: "Export" })).toBeEnabled();
});

test("drafts a paper from a prompt library selection without showing prompt metadata", async () => {
  const chatRequests = installChatCompletionFetchMock(
    providerPagedDraft(
      "George Lucas, Star Wars, and the Merchandising Rights Opportunity Draft",
      25,
      "George Lucas Star Wars merchandising opportunity",
    ),
  );

  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );
  disableWebSearch();

  fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
  fireEvent.click(screen.getByRole("button", { name: "Library" }));

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value:
        "I want you to draft me a twenty-five page paper on how George Lucas was able to get the rights to have merchandise for Star Wars.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(screen.getByLabelText("Document title")).toHaveValue(
      "George Lucas, Star Wars, and the Merchandising Rights Opportunity Draft",
    );
    expect(documentBody().querySelectorAll(".document-page").length).toBeGreaterThan(1);
  });
  expect(chatRequests).toHaveLength(1);
  const payload = chatRequests[0] as { messages: Array<{ content: string }>; web_enabled: boolean };
  expect(payload.web_enabled).toBe(false);
  expect(payload.messages[0].content).toContain("Draft type: Research Paper");
  expect(payload.messages[0].content).toContain("Do not claim live web research");
  expect(documentText()).toContain("George Lucas Star Wars merchandising opportunity page 25");
  expect(documentText()).not.toMatch(/\bshould\b/i);
  expect(documentText()).not.toMatch(/\bplaceholder\b/i);
  expect(documentText()).not.toContain("Purpose:");
  expect(documentText()).not.toContain("Template instruction:");
  expect(documentText()).not.toContain("[Compose the response");
});

test("a from-scratch legal instrument request carries drafting craft rules", async () => {
  const chatRequests = installChatCompletionFetchMock(
    "# MASTER SERVICES AGREEMENT\n\nEffective as of [Effective Date].",
  );
  render(<DocumentAssistantWorkspace data={sampleData} brandName="S.F. Steward" />);
  disableWebSearch();

  // No template chosen — the request alone has to produce instrument craft.
  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value: "Draft a master services agreement between an accounting firm and a software vendor.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => expect(chatRequests).toHaveLength(1));
  const prompt = String(
    (chatRequests[0] as { messages: Array<{ content?: string }> }).messages[0]?.content ?? "",
  );
  expect(prompt).toContain("This is a legal instrument");
  expect(prompt).toContain("WHEREAS");
  expect(prompt).toContain("IN WITNESS WHEREOF");
  expect(prompt).toContain("number subsections hierarchically");
  // Section titles must be real headings, and an executed instrument carries
  // no research annotations.
  expect(prompt).toContain("never a bold paragraph standing in for a heading");
  expect(prompt).toContain("never annotate clauses with [Source: ...] notes");
  // The sourcing rule matches the genre: an instrument gets placeholders, not
  // "mark it for verification" annotations.
  expect(prompt).toContain("Never add [Source: ...] notes, verification brackets");
  expect(prompt).not.toContain("mark it for verification instead of inventing a citation");
  expect(prompt).toContain("governing law and venue");
  // Placeholders over invention, and real ruled lines for anything signed.
  expect(prompt).toContain("[Party Legal Name]");
  expect(prompt).toContain("run of underscores");
  expect(prompt).not.toContain("This is a financial document");
});

test("a research paper keeps its inline sourcing rule", async () => {
  const chatRequests = installChatCompletionFetchMock("# Research Paper\n\nBody.");
  render(<DocumentAssistantWorkspace data={sampleData} brandName="S.F. Steward" />);
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: { value: "Write a research paper on merchandising economics." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => expect(chatRequests).toHaveLength(1));
  const prompt = String(
    (chatRequests[0] as { messages: Array<{ content?: string }> }).messages[0]?.content ?? "",
  );
  expect(prompt).toContain("mark it for verification instead of inventing a citation");
  expect(prompt).not.toContain("This is a legal instrument");
});

test("a history report that mentions legal words is drafted as a report, not an instrument", async () => {
  const chatRequests = installChatCompletionFetchMock("# The American Revolutionary War\n\nBody.");
  render(<DocumentAssistantWorkspace data={sampleData} brandName="S.F. Steward" />);
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value:
        "Write a ten-page research report on the American Revolutionary War (1775–1783). Deliver the full report in one draft. Cover the Declaration of Independence, the Treaty of Paris, and the settlement of the frontier. The report will distinguish primary sources from later interpretations and briefly explain where historians disagree.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => expect(chatRequests).toHaveLength(1));
  const prompt = String(
    (chatRequests[0] as { messages: Array<{ content?: string }> }).messages[0]?.content ?? "",
  );
  expect(prompt).not.toContain("This is a legal instrument");
  expect(prompt).not.toContain("WHEREAS");
  expect(prompt).toContain("mark it for verification instead of inventing a citation");
  await waitFor(() =>
    expect(screen.getByLabelText("Document title")).toHaveValue("American Revolutionary War (1775–1783) Draft"),
  );
});

test.each([
  "Draft a will for my client leaving the house to her daughter.",
  "Prepare a revocable trust for a married couple with two children.",
  "Draft a general release of claims for a former contractor.",
])("an instrument named in everyday words is still drafted as one: %s", async (request) => {
  const chatRequests = installChatCompletionFetchMock("# INSTRUMENT\n\nBody.");
  render(<DocumentAssistantWorkspace data={sampleData} brandName="S.F. Steward" />);
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), { target: { value: request } });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => expect(chatRequests).toHaveLength(1));
  const prompt = String(
    (chatRequests[0] as { messages: Array<{ content?: string }> }).messages[0]?.content ?? "",
  );
  expect(prompt).toContain("This is a legal instrument");
});

test("an unrelated starter template never sets the draft type for an instrument", async () => {
  const chatRequests = installChatCompletionFetchMock("# MASTER SERVICES AGREEMENT\n\nBody.");
  render(<DocumentAssistantWorkspace data={sampleData} brandName="S.F. Steward" />);
  disableWebSearch();

  // "implementation services" keyword-matches the engineering starter; the
  // request is still an agreement, and that is what the model must be told.
  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value:
        "Draft a master services agreement with a software vendor for implementation services and milestone payments.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => expect(chatRequests).toHaveLength(1));
  const prompt = String(
    (chatRequests[0] as { messages: Array<{ content?: string }> }).messages[0]?.content ?? "",
  );
  expect(prompt).toContain("Draft type: taken from the user request");
  expect(prompt).not.toContain("Draft type: Implementation Plan");
  expect(prompt).toContain("This is a legal instrument");
  // And a contract never carries a script.
  expect(prompt).toContain("never a script");
});

test("a financial document request carries figure and totals rules instead", async () => {
  const chatRequests = installChatCompletionFetchMock("# Invoice 1042\n\n| Item | Amount |\n| --- | ---: |");
  render(<DocumentAssistantWorkspace data={sampleData} brandName="S.F. Steward" />);
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: { value: "Create an invoice for the March engagement hours." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => expect(chatRequests).toHaveLength(1));
  const prompt = String(
    (chatRequests[0] as { messages: Array<{ content?: string }> }).messages[0]?.content ?? "",
  );
  expect(prompt).toContain("This is a financial document");
  expect(prompt).toContain("Right-align numeric columns");
  expect(prompt).toContain("every total must equal its lines");
  expect(prompt).toContain("never invent bank or tax identifiers");
  expect(prompt).not.toContain("This is a legal instrument");
});

test("a right-aligned money column stays right aligned in the document", async () => {
  installChatCompletionFetchMock(
    "# Invoice 1042\n\n| Description | Hours | Amount |\n| --- | ---: | ---: |\n| Advisory | 12 | $4,800.00 |\n| **Total** | | **$4,800.00** |",
  );
  render(<DocumentAssistantWorkspace data={sampleData} brandName="S.F. Steward" />);
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: { value: "Create an invoice for the March engagement hours." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => expect(documentText()).toContain("$4,800.00"));
  const table = documentBody().querySelector("table.document-data-table")!;
  const headers = Array.from(table.querySelectorAll("th"));
  expect(headers[0].getAttribute("style") ?? "").not.toContain("text-align: right");
  expect(headers[1].getAttribute("style")).toContain("text-align: right");
  expect(headers[2].getAttribute("style")).toContain("text-align: right");
  const firstRow = Array.from(table.querySelectorAll("tbody tr")).at(0)!;
  expect(firstRow.querySelectorAll("td")[2].getAttribute("style")).toContain("text-align: right");
});

test("honors requested MLA, screenplay, and contract formats from prompts", async () => {
  const chatRequests = installChatCompletionFetchMock((payload) => {
    const prompt = String(
      (payload.messages as Array<{ content?: string }> | undefined)?.[0]?.content ?? "",
    );
    if (/MLA format/i.test(prompt)) {
      return "# George Lucas and Star Wars Merchandising Rights\n\nTaylor Example\nInstructor\nCourse\n2 July 2026\n\nGeorge Lucas negotiated for merchandising economics that became central to the Star Wars business.\n\n## Works Cited\n\nLucasfilm archival materials.";
    }
    if (/film script mode/i.test(prompt)) {
      return "# Star Wars Merchandise Rights Scene\n\nFADE IN:\n\nINT. STUDIO OFFICE - DAY\n\nLUCAS and EXECUTIVE discuss merchandising rights.\n\nLUCAS: The characters can live beyond the release window.";
    }
    return "# Software Services Agreement Draft\n\nEffective Date: July 2, 2026\n\n## Confidentiality\n\nEach party will protect confidential information.";
  });

  let view = render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value:
        "Write me an essay in MLA format about George Lucas and Star Wars merchandising rights.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(documentText()).toContain("Works Cited");
  });
  expect(chatRequests).toHaveLength(1);
  expect((chatRequests[0] as { messages: Array<{ content: string }> }).messages[0].content).toContain(
    "MLA format",
  );
  expect(documentText()).not.toContain("Template instruction:");

  view.unmount();
  view = render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value: "Write this as a film script mode about negotiating Star Wars merchandise rights.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(documentText()).toContain("FADE IN:");
  });
  expect(chatRequests).toHaveLength(2);
  expect((chatRequests[1] as { messages: Array<{ content: string }> }).messages[0].content).toContain(
    "film script mode",
  );

  view.unmount();
  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value: "Draft a legal contract for a software services agreement.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(screen.getByLabelText("Document title")).toHaveValue(
      "Software Services Agreement Draft",
    );
    expect(documentText()).toContain("Effective Date:");
  });
  expect(chatRequests).toHaveLength(3);
  expect(documentText()).toContain("Confidentiality");
});

test("uses content-backed pagination instead of stretching a short long-form response", async () => {
  const chatRequests = installChatCompletionFetchMock(
    providerPagedDraft(
      "Licensing Leverage in Entertainment Deals",
      12,
      "Licensing leverage in entertainment deals",
    ),
  );

  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );
  disableWebSearch();

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value: "Draft a twelve page paper about licensing leverage in entertainment deals.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(documentBody().querySelectorAll(".document-page").length).toBeGreaterThan(1);
  });
  expect(chatRequests).toHaveLength(1);
  const payload = chatRequests[0] as { max_completion_tokens: number; messages: Array<{ content: string }> };
  expect(payload.max_completion_tokens).toBe(24000);
  expect(payload.messages[0].content).toContain("Draft a twelve page paper");
  expect(documentBody().querySelectorAll(".document-page").length).toBeLessThan(12);
  expect(screen.getByRole("navigation", { name: /Page navigation\. Page 1 of/ })).toBeInTheDocument();
  expect(documentText()).toContain("Licensing Leverage in Entertainment Deals");
  expect(documentText()).toContain("Licensing leverage in entertainment deals page 12");
  expect(documentText()).not.toMatch(/requested \d+-page/i);
});

test("exports the available document formats with the right fallback file type", async () => {
  const downloadSpy = installDownloadSpy();
  installChatCompletionFetchMock(clientUpdateProviderDraft());

  try {
    render(
      <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
    fireEvent.click(screen.getByRole("button", { name: /Create Client Update draft/ }));
    await waitFor(() => {
      expect(documentText()).toContain("Anderson v. Northstar Logistics");
    });
    openExportDialog();

    expect(screen.getByRole("dialog", { name: "Export document" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Word document/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Markdown/ })).toBeInTheDocument();
    expect(
      screen.getByText("Editable Word file with preview page breaks and embedded images."),
    ).toBeInTheDocument();
    expect(screen.getByText("Best for plain text or web publishing.")).toBeInTheDocument();
    // A real PDF file is its own format; Print only opens the print dialog.
    expect(screen.getByRole("button", { name: /PDF document/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Print/ })).toBeInTheDocument();
    expect(screen.getByText("Opens the browser print dialog with the saved version.")).toBeInTheDocument();
    expect(screen.queryByText(/Save as PDF/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Basic DOCX/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Choose save location/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Word document/ }));
    await waitFor(() => {
      expect(downloadSpy.downloads[0]).toMatchObject({
        filename: "client-update-draft.docx",
        href: "blob:aperture-export-1",
      });
    });
    expect(downloadSpy.downloads[0].blob.type).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    // A genuine OOXML package: ZIP magic plus the main document part, with
    // the draft text readable inside the stored entry.
    const wordBytes = await readBlobAsText(downloadSpy.downloads[0].blob);
    expect(wordBytes.startsWith("PK")).toBe(true);
    expect(wordBytes).toContain("word/document.xml");
    expect(wordBytes).toContain("Anderson v. Northstar Logistics");
    // The notice is drawn after the download is handed over, so wait for it.
    expect(
      await screen.findByText(/Downloaded client-update-draft\.docx/, undefined, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Sent to your browser downloads/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Markdown/ }));
    await waitFor(() => {
      expect(downloadSpy.downloads[1]).toMatchObject({
        filename: "client-update-draft.md",
        href: "blob:aperture-export-2",
      });
    });
    expect(downloadSpy.downloads[1].blob.type).toBe("text/markdown;charset=utf-8");
    expect(
      await screen.findByText(/Downloaded client-update-draft\.md/, undefined, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(downloadSpy.createObjectURL).toHaveBeenCalledTimes(2);
  } finally {
    downloadSpy.restore();
  }
});

async function readPdfExportSource(blob: Blob) {
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
  const bytes = new Uint8Array(buffer);
  const text =
    bytes[0] === 0x1f && bytes[1] === 0x8b
      ? await new Response(new Response(bytes).body!.pipeThrough(new DecompressionStream("gzip"))).text()
      : new TextDecoder().decode(bytes);
  return JSON.parse(text) as { title: string; lang: string; body_html: string; css: string };
}

function pdfJobResponse(overrides: Record<string, unknown>) {
  return new Response(
    JSON.stringify({
      id: "pdf-7",
      status: "rendering",
      queue_position: null,
      page_count: null,
      size_bytes: null,
      bookmark_count: null,
      conformance: null,
      error: null,
      ...overrides,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

test("builds a real PDF on the server and downloads it with its archival summary", async () => {
  const downloadSpy = installDownloadSpy();
  installChatCompletionFetchMock(clientUpdateProviderDraft());
  const fetchMock = globalThis.fetch as unknown as {
    getMockImplementation: () => typeof fetch;
    mockImplementation: (implementation: typeof fetch) => void;
  };
  const chatImplementation = fetchMock.getMockImplementation();
  const pdfRequests: Array<{ url: string; method: string; body?: unknown }> = [];
  fetchMock.mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (!url.includes("/api/drafts/pdf-exports")) return chatImplementation(input, init);
    const method = init?.method ?? "GET";
    pdfRequests.push({ url, method, body: init?.body });
    if (method === "POST") return pdfJobResponse({ status: "rendering" });
    if (method === "DELETE") return new Response(null, { status: 204 });
    if (url.endsWith("/file")) {
      return new Response("%PDF-1.7 synthetic", {
        status: 200,
        headers: { "Content-Type": "application/pdf", "Content-Length": "18" },
      });
    }
    return pdfJobResponse({
      status: "ready",
      page_count: 3,
      size_bytes: 18,
      bookmark_count: 2,
      conformance: "PDF/A-2b",
    });
  });

  try {
    render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
    fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
    fireEvent.click(screen.getByRole("button", { name: /Create Client Update draft/ }));
    await waitFor(() => {
      expect(documentText()).toContain("Anderson v. Northstar Logistics");
    });
    openExportDialog();

    fireEvent.click(screen.getByRole("button", { name: /PDF document/ }));

    await waitFor(
      () => {
        expect(downloadSpy.downloads[0]).toMatchObject({ filename: "client-update-draft.pdf" });
      },
      { timeout: 4000 },
    );
    expect(downloadSpy.downloads[0].blob.type).toBe("application/pdf");
    expect(screen.getByText("3 pages · PDF/A-2b archival · 2 bookmarks")).toBeInTheDocument();
    const upload = pdfRequests.find((request) => request.method === "POST");
    const source = await readPdfExportSource((upload?.body as FormData).get("source") as Blob);
    expect(source.title).toBe("Client Update Draft");
    expect(source.body_html).toContain("Anderson v. Northstar Logistics");
    expect(source.body_html).toContain("draft-print-root");
    // The finished file is freed on the server once it has been downloaded.
    expect(pdfRequests.some((request) => request.method === "DELETE" && request.url.endsWith("/pdf-7"))).toBe(true);
  } finally {
    downloadSpy.restore();
  }
});

test("a PDF export can be canceled while the server is laying out pages", async () => {
  installChatCompletionFetchMock(clientUpdateProviderDraft());
  const fetchMock = globalThis.fetch as unknown as {
    getMockImplementation: () => typeof fetch;
    mockImplementation: (implementation: typeof fetch) => void;
  };
  const chatImplementation = fetchMock.getMockImplementation();
  const methods: string[] = [];
  fetchMock.mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (!url.includes("/api/drafts/pdf-exports")) return chatImplementation(input, init);
    methods.push(init?.method ?? "GET");
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    return pdfJobResponse({ status: "rendering" });
  });

  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
  fireEvent.click(screen.getByRole("button", { name: /Create Client Update draft/ }));
  await waitFor(() => {
    expect(documentText()).toContain("Anderson v. Northstar Logistics");
  });
  openExportDialog();
  fireEvent.click(screen.getByRole("button", { name: /PDF document/ }));

  await waitFor(() => {
    expect(screen.getByText("Laying out pages")).toBeInTheDocument();
  });
  fireEvent.click(screen.getByRole("button", { name: "Cancel PDF export" }));

  await waitFor(() => {
    expect(screen.getByText("PDF export canceled.")).toBeInTheDocument();
  });
  expect(methods).toContain("DELETE");
  expect(screen.getByRole("button", { name: /PDF document/ })).toBeEnabled();
});

test("uses the save picker for each document export format when available", async () => {
  installChatCompletionFetchMock(clientUpdateProviderDraft());
  const write = vi.fn().mockResolvedValue(undefined);
  const close = vi.fn().mockResolvedValue(undefined);
  const createWritable = vi.fn().mockResolvedValue({ write, close });
  const showSaveFilePicker = vi.fn().mockResolvedValue({ createWritable });

  Object.defineProperty(window, "showSaveFilePicker", {
    configurable: true,
    value: showSaveFilePicker,
  });

  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
  fireEvent.click(screen.getByRole("button", { name: /Create Client Update draft/ }));
  await waitFor(() => {
    expect(documentText()).toContain("Anderson v. Northstar Logistics");
  });
  openExportDialog();

  fireEvent.click(screen.getByRole("button", { name: /Word document/ }));
  await waitFor(() => expect(showSaveFilePicker).toHaveBeenCalledTimes(1));
  expect(showSaveFilePicker.mock.calls[0][0]).toMatchObject({
    suggestedName: "client-update-draft.docx",
  });
  expect(write.mock.calls[0][0]).toBeInstanceOf(Blob);
  await waitFor(() => {
    expect(screen.getByText(/Saved client-update-draft\.docx to your selected location/)).toBeInTheDocument();
  });

  fireEvent.click(screen.getByRole("button", { name: /Markdown/ }));
  await waitFor(() => expect(showSaveFilePicker).toHaveBeenCalledTimes(2));
  expect(showSaveFilePicker.mock.calls[1][0]).toMatchObject({
    suggestedName: "client-update-draft.md",
  });
  expect(createWritable).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenCalledTimes(2);
  expect(close).toHaveBeenCalledTimes(2);
  expect(screen.getByText(/Saved to your selected location/)).toBeInTheDocument();
});

test("a save location that cannot be written loses its empty file and the export downloads instead", async () => {
  installChatCompletionFetchMock(clientUpdateProviderDraft());
  // Chrome creates the chosen file, empty, before anything is written; a name
  // at the filesystem limit then fails when the browser opens it for writing.
  const remove = vi.fn().mockResolvedValue(undefined);
  const getFile = vi.fn().mockResolvedValue(new Blob([]));
  const createWritable = vi
    .fn()
    .mockRejectedValue(new DOMException("File name too long", "InvalidStateError"));
  const showSaveFilePicker = vi.fn().mockResolvedValue({ createWritable, getFile, remove });
  Object.defineProperty(window, "showSaveFilePicker", {
    configurable: true,
    value: showSaveFilePicker,
  });
  const downloadSpy = installDownloadSpy();
  try {
    render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
    fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
    fireEvent.click(screen.getByRole("button", { name: /Create Client Update draft/ }));
    await waitFor(() => expect(documentText()).toContain("Anderson v. Northstar Logistics"));
    openExportDialog();

    fireEvent.click(screen.getByRole("button", { name: /Word document/ }));
    await waitFor(() =>
      expect(downloadSpy.downloads[0]).toMatchObject({ filename: "client-update-draft.docx" }),
    );
    expect(downloadSpy.downloads[0].blob.size).toBeGreaterThan(0);
    expect(remove).toHaveBeenCalledTimes(1);
    expectProblem(/could not be written to the chosen location, so it was sent to your browser downloads instead/);
    expect(screen.getByText(/Sent to your browser downloads/)).toBeInTheDocument();

    // A chosen file that already holds content is never removed.
    getFile.mockResolvedValueOnce(new Blob(["existing work"]));
    fireEvent.click(screen.getByRole("button", { name: /Word document/ }));
    await waitFor(() => expect(downloadSpy.downloads).toHaveLength(2));
    expect(remove).toHaveBeenCalledTimes(1);
  } finally {
    downloadSpy.restore();
  }
});

test("a browser that refuses writes to a chosen location downloads the export and stops offering locations", async () => {
  installChatCompletionFetchMock(clientUpdateProviderDraft());
  // Embedded browsers (an app's preview pane) can show the save dialog, which
  // creates the chosen file empty, then refuse every write, read, and removal.
  const refused = () => Promise.reject(new DOMException("The request is not allowed.", "NotAllowedError"));
  const createWritable = vi.fn(refused);
  const showSaveFilePicker = vi.fn().mockResolvedValue({
    createWritable,
    getFile: vi.fn(refused),
    remove: vi.fn(refused),
    queryPermission: vi.fn().mockResolvedValue("denied"),
  });
  Object.defineProperty(window, "showSaveFilePicker", {
    configurable: true,
    value: showSaveFilePicker,
  });
  const downloadSpy = installDownloadSpy();
  try {
    const { unmount } = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
    fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
    fireEvent.click(screen.getByRole("button", { name: /Create Client Update draft/ }));
    await waitFor(() => expect(documentText()).toContain("Anderson v. Northstar Logistics"));
    openExportDialog();

    fireEvent.click(screen.getByRole("button", { name: /Word document/ }));
    await waitFor(() =>
      expect(downloadSpy.downloads[0]).toMatchObject({ filename: "client-update-draft.docx" }),
    );
    expect(downloadSpy.downloads[0].blob.size).toBeGreaterThan(0);
    expect(createWritable).not.toHaveBeenCalled();
    // The receipt the person sees names the empty file left at the location,
    // on its own line under the delivery line.
    const refusedNote = screen.getByText(
      "This browser can't save to a folder you choose. The empty client-update-draft.docx it made there can be deleted.",
    );
    expect(refusedNote.tagName).toBe("SMALL");
    expect(refusedNote.closest(".document-export-receipt")).toHaveTextContent("Sent to your browser downloads.");
    expect(screen.queryByRole("combobox", { name: "Export destination" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Word document/ }));
    await waitFor(() => expect(downloadSpy.downloads).toHaveLength(2));
    expect(showSaveFilePicker).toHaveBeenCalledTimes(1);

    // The browser is remembered, so a later visit goes straight to downloads.
    unmount();
    render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
    fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
    fireEvent.click(screen.getByRole("button", { name: /Create Client Update draft/ }));
    await waitFor(() => expect(documentText()).toContain("Anderson v. Northstar Logistics"));
    openExportDialog();
    expect(screen.queryByRole("combobox", { name: "Export destination" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Word document/ }));
    await waitFor(() => expect(downloadSpy.downloads).toHaveLength(3));
    expect(showSaveFilePicker).toHaveBeenCalledTimes(1);
  } finally {
    downloadSpy.restore();
  }
});

test("a chosen location is written when the browser grants access or cannot say", async () => {
  installChatCompletionFetchMock(clientUpdateProviderDraft());
  const write = vi.fn().mockResolvedValue(undefined);
  const createWritable = vi.fn().mockResolvedValue({ write, close: vi.fn().mockResolvedValue(undefined) });
  const queryPermission = vi
    .fn()
    .mockResolvedValueOnce("granted")
    .mockRejectedValueOnce(new DOMException("Permission state unavailable", "InvalidStateError"));
  Object.defineProperty(window, "showSaveFilePicker", {
    configurable: true,
    value: vi.fn().mockResolvedValue({ createWritable, queryPermission }),
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
  fireEvent.click(screen.getByRole("button", { name: /Create Client Update draft/ }));
  await waitFor(() => expect(documentText()).toContain("Anderson v. Northstar Logistics"));
  openExportDialog();

  fireEvent.click(screen.getByRole("button", { name: /Word document/ }));
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  await screen.findByText(/Saved client-update-draft\.docx to your selected location/);
  fireEvent.click(screen.getByRole("button", { name: /Markdown/ }));
  await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
  await screen.findByText(/Saved client-update-draft\.md to your selected location/);
  expect(screen.getByRole("combobox", { name: "Export destination" })).toBeInTheDocument();
});

test("a long document title still exports under a short file name", async () => {
  installChatCompletionFetchMock(clientUpdateProviderDraft());
  const downloadSpy = installDownloadSpy();
  try {
    render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
    fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
    fireEvent.click(screen.getByRole("button", { name: /Create Client Update draft/ }));
    await waitFor(() => expect(documentText()).toContain("Anderson v. Northstar Logistics"));
    const longTitle = `Napoleon and make sure to add a timeline of his life ${"and photos of the man ".repeat(12)}`;
    fireEvent.change(screen.getByLabelText("Document title"), { target: { value: longTitle } });
    openExportDialog();

    fireEvent.click(screen.getByRole("button", { name: /Word document/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Save version and export" }));
    await waitFor(() => expect(downloadSpy.downloads[0]?.filename).toBeDefined());
    const filename = downloadSpy.downloads[0].filename ?? "";
    expect(filename).toMatch(/^napoleon-and-make-sure-to-add-a-timeline-of-his-life-and-photos[a-z-]*[a-z]\.docx$/);
    expect(filename.length).toBeLessThanOrEqual(85);
  } finally {
    downloadSpy.restore();
  }
});

test("keeps export single-flight while Word packaging is in progress", async () => {
  const write = vi.fn().mockResolvedValue(undefined);
  const close = vi.fn().mockResolvedValue(undefined);
  const createWritable = vi.fn().mockResolvedValue({ write, close });
  let resolvePicker: (handle: { createWritable: typeof createWritable }) => void = () => {};
  const pickerPromise = new Promise<{ createWritable: typeof createWritable }>((resolve) => {
    resolvePicker = resolve;
  });
  const showSaveFilePicker = vi.fn(() => pickerPromise);
  Object.defineProperty(window, "showSaveFilePicker", {
    configurable: true,
    value: showSaveFilePicker,
  });

  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "chat-transfer-export-progress",
        title: "Export Progress Draft",
        sourceLabel: "Chat response",
        createdAt: "9:17 AM",
        content: "# Export Progress Draft\n\nThe saved document is ready for packaging.",
      }}
    />,
  );

  openExportDialog();
  const wordChoice = screen.getByRole("button", { name: /Word document/ });
  fireEvent.click(wordChoice);

  expect(showSaveFilePicker).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Export in progress" })).toBeDisabled();
  expect(screen.getByText("Preparing Word document")).toBeInTheDocument();
  expect(wordChoice).toBeDisabled();
  fireEvent.click(wordChoice);
  expect(showSaveFilePicker).toHaveBeenCalledTimes(1);

  resolvePicker({ createWritable });
  await waitFor(() => {
    expect(screen.getByText(/Saved export-progress-draft\.docx/)).toBeInTheDocument();
  });
  expect(screen.getByRole("button", { name: "Export" })).toBeEnabled();
  expect(write).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
});

test("transferred mermaid fences land as diagram figures, not mermaid source text", () => {
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "chat-transfer-mermaid",
        title: "LENR milestones",
        sourceLabel: "Chat response",
        createdAt: "9:17 AM",
        content: `# LENR milestones

\`\`\`mermaid
timeline
    title Figure 6. Selected international and Chinese LENR milestones
    1989 : Fleischmann and Pons announce cold fusion
         : Worldwide replication campaign begins
\`\`\`

Author-created timeline based on the primary papers.`,
      }}
    />,
  );

  const body = documentBody();
  expect(body.querySelector(".document-diagram-figure")).toBeInTheDocument();
  expect(body.querySelector(".document-diagram-pending")).toBeInTheDocument();
  expect(body.querySelector(".document-code-block")).toBeNull();
  expect(body.querySelector(".md-code-panel")).toBeNull();
  expect(documentText()).not.toContain("Fleischmann and Pons announce cold fusion");
  expect(documentText()).not.toContain("Worldwide replication campaign begins");
  expect(documentText()).toContain("Author-created timeline based on the primary papers");
});

test("transferred image papers use content-backed Word-ready pages", async () => {
  const downloadSpy = installDownloadSpy();

  try {
    render(
      <DocumentAssistantWorkspace
        data={sampleData}
        brandName="Aperture Chat"
        initialDraft={{
          id: "chat-transfer-artemis",
          title: "write a 2 page paper on Artemis",
          sourceLabel: "write a 2 page paper on Artemis",
          createdAt: "9:17 AM",
          content: `# Artemis II: Humanity's Return to the Moon

![Artemis II crew portrait](https://commons.wikimedia.org/wiki/Special:FilePath/Artemis%202%20Crew%20Portrait.jpg "Artemis II crew portrait")

Artemis II is the first crewed mission in NASA's Artemis campaign. It is designed to test Orion, mission operations, crew systems, and deep-space navigation before a later lunar landing mission.

## Crew and Mission Role

Reid Wiseman, Victor Glover, Christina Koch, and Jeremy Hansen will fly around the Moon and return to Earth. Their work will help validate spacecraft systems, communications, life support, and crew procedures.

## Why the Mission Matters

The mission is a bridge between Apollo-era exploration and sustained lunar operations. A successful flight would give NASA and its partners evidence that Orion can support astronauts beyond low Earth orbit.`,
        }}
      />,
    );

    expect(documentBody().querySelectorAll(".document-page")).toHaveLength(1);
    expect(documentBody().querySelectorAll(".document-image-figure")).toHaveLength(1);

    openExportDialog();
    fireEvent.click(screen.getByRole("button", { name: /Word document/ }));

    await waitFor(() => {
      expect(downloadSpy.downloads[0]).toMatchObject({
        filename: "write-a-2-page-paper-on-artemis.docx",
        href: "blob:aperture-export-1",
      });
    });
    const wordXml = await readBlobAsText(downloadSpy.downloads[0].blob);
    // The photo cannot be read here (no network), so it is left out and
    // named in its place; a Word file never links a picture to the web.
    expect(wordXml).toContain("[Image unavailable: Artemis II crew portrait]");
    expect(wordXml).not.toContain('TargetMode="External"');
    expect(wordXml).not.toContain("Artemis%202%20Crew%20Portrait.jpg");
    // The short provider result is not stretched into a fake second sheet.
    expect(wordXml.match(/<w:pageBreakBefore\/>/g) ?? []).toHaveLength(0);
  } finally {
    downloadSpy.restore();
  }
});

test("export with unsaved edits explains the save requirement and saves from the notice", async () => {
  const downloadSpy = installDownloadSpy();

  try {
    render(
      <DocumentAssistantWorkspace
        data={sampleData}
        brandName="Aperture Chat"
        initialDraft={{
          id: "chat-transfer-save-gate",
          title: "Save Gate Draft",
          sourceLabel: "Save Gate Draft",
          createdAt: "9:17 AM",
          content: `# Save Gate Draft

The original body copy arrives from the transfer and is already saved as Version 1.`,
        }}
      />,
    );

    const editor = documentBody();
    editor.innerHTML += "<p>Manual addendum the user typed but has not saved.</p>";
    fireEvent.input(editor);

    openExportDialog();
    fireEvent.click(screen.getByRole("button", { name: /Word document/ }));

    // The download must not run silently against unsaved edits; the panel
    // says exactly why and offers the fix.
    expect(screen.getByRole("alert")).toHaveTextContent(/Save your edits first/);
    expect(downloadSpy.downloads).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Save version and export" }));
    await waitFor(() => {
      expect(downloadSpy.downloads[0]).toMatchObject({ filename: "save-gate-draft.docx" });
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    const wordXml = await readBlobAsText(downloadSpy.downloads[0].blob);
    expect(wordXml).toContain("Manual addendum the user typed but has not saved.");
    expect(screen.getByText(/Downloaded save-gate-draft\.docx/)).toBeInTheDocument();
  } finally {
    downloadSpy.restore();
  }
});

test("markdown page-break rules become real preview pages that exports honor once", async () => {
  const downloadSpy = installDownloadSpy();

  try {
    render(
      <DocumentAssistantWorkspace
        data={sampleData}
        brandName="Aperture Chat"
        initialDraft={{
          id: "chat-transfer-ruled",
          title: "Mission Report Draft",
          sourceLabel: "Mission Report Draft",
          createdAt: "9:17 AM",
          content: [
            "# Mission Report",
            "Prepared as a short ruled draft.",
            "---",
            "## Page 1 — Introduction",
            "The introduction body copy explains the mission context in a few clear sentences.",
            "---",
            "## Page 2 — Findings",
            "The findings body copy summarizes the most important results in a few clear sentences.",
          ].join("\n\n"),
        }}
      />,
    );

    const pages = documentBody().querySelectorAll(".document-page");
    expect(pages).toHaveLength(3);
    // Pagination consumes the explicit rules; no dashed markers remain inside
    // pages, so exports cannot double-break the same boundary.
    expect(documentBody().querySelector("hr.document-page-break")).toBeNull();
    expect(pages[1].querySelector("h2")?.textContent).toBe("Introduction");
    expect(pages[2].querySelector("h2")?.textContent).toBe("Findings");

    openExportDialog();
    fireEvent.click(screen.getByRole("button", { name: /Word document/ }));
    await waitFor(() => {
      expect(downloadSpy.downloads).toHaveLength(1);
    });
    const wordXml = await readBlobAsText(downloadSpy.downloads[0].blob);
    // Exactly one Word break per page boundary; a doubled boundary renders as
    // a blank sheet in Word.
    expect(wordXml.match(/<w:pageBreakBefore\/>/g)).toHaveLength(2);
  } finally {
    downloadSpy.restore();
  }
});

test("inserting a page break splits a paginated draft into a new numbered sheet", () => {
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "chat-transfer-break",
        title: "Short Chat Transfer",
        sourceLabel: "Chat response",
        createdAt: "9:17 AM",
        content: `# Short Chat Transfer

This response is short enough for one page, but it still needs paper boundaries.`,
      }}
    />,
  );

  expect(documentBody().querySelectorAll(".document-page")).toHaveLength(1);

  fireEvent.click(screen.getByRole("button", { name: "Insert content" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Page break" }));

  const pages = documentBody().querySelectorAll(".document-page");
  expect(pages).toHaveLength(2);
  expect(pages[0].querySelector(".document-page-label")).toBeNull();
  expect(pages[1].querySelector(".document-page-label")).toBeNull();
  expect(screen.getByRole("navigation", { name: /Page navigation.*of 2/ })).toBeInTheDocument();
  expect(pages[1]).toHaveAttribute("data-page-break-before", "manual");
  expect(documentBody().querySelector("hr.document-page-break")).toBeNull();
});

test("backspace crosses a preview page boundary like a normal Word paragraph", () => {
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "chat-transfer-boundary-edit",
        title: "Boundary Edit",
        sourceLabel: "Chat response",
        createdAt: "9:17 AM",
        content:
          "# Boundary Edit\n\nAlpha paragraph.\n\n---\n\n## Beta paragraph.\n\n---\n\n## Gamma paragraph.",
      }}
    />,
  );

  expect(documentBody().querySelectorAll(".document-page")).toHaveLength(3);
  placeEditorCaretAtTextStart("Beta paragraph.");
  fireEvent.keyDown(documentBody(), { key: "Backspace" });

  expect(documentBody().querySelectorAll(".document-page")).toHaveLength(2);
  expect(documentBody()).toHaveTextContent("Alpha paragraph.Beta paragraph.");
  expect(screen.getByText(/Page boundary removed/)).toBeInTheDocument();
});

test("wraps short transferred chat output in a real document page", () => {
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "chat-transfer-short",
        title: "Short Chat Transfer",
        sourceLabel: "Chat response",
        createdAt: "9:17 AM",
        content: `# Short Chat Transfer

This response is short enough for one page, but it still needs paper boundaries.

---

Summary: This divider should not masquerade as a document page.`,
      }}
    />,
  );

  const editor = documentBody();
  expect(editor).toHaveClass("is-paginated");
  expect(editor.querySelectorAll(".document-page")).toHaveLength(1);
  expect(editor.querySelector(".document-page-break")).toBeInTheDocument();
  expect(editor).toHaveTextContent("paper boundaries");
});

test("lets users edit the title and insert formatted document objects", async () => {
  // A picture is stored inside the document as a licensed JPEG with its
  // credit; a bare web link was dropped when the draft saved.
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        pictures: [
          {
            data_url: "data:image/jpeg;base64,U1RBUldBUlM=",
            alt: "Star Wars toys on a shelf",
            credit: "Jane Doe · CC BY-SA 4.0 · Wikimedia Commons",
            license: "CC BY-SA 4.0",
            artist: "Jane Doe",
            source_url: "https://commons.wikimedia.org/wiki/File:Star_Wars_toys.jpg",
          },
        ],
      }),
    }),
  );

  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  const title = screen.getByLabelText("Document title");
  fireEvent.change(title, { target: { value: "Custom Draft Title" } });
  expect(title).toHaveValue("Custom Draft Title");
  expect(screen.queryByRole("button", { name: "Edit document title" })).not.toBeInTheDocument();

  openDocumentTools("Text");
  fireEvent.click(screen.getByRole("button", { name: "Apply text color #0f766e" }));
  expect(screen.getByText(/Text color applied/)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Insert content" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Chart" }));
  expect(documentBody().innerHTML).toContain("document-chart-block");

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: {
      value: "Add a picture of Star Wars merchandising.",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => {
    expect(documentBody().innerHTML).toContain("document-media-block");
    expect(screen.getByText(/Found and inserted a freely licensed photo/)).toBeInTheDocument();
  });
  expect(documentBody().querySelector("figure.document-picture img")?.getAttribute("src")).toBe("data:image/jpeg;base64,U1RBUldBUlM=");
  expect(documentBody().querySelector("figure.document-picture figcaption")?.textContent).toContain(
    "Jane Doe · CC BY-SA 4.0 · Wikimedia Commons",
  );

  vi.unstubAllGlobals();
});

test("adds citations and applies inline AI edits only to highlighted text", async () => {
  // Limit the lookup to labelled buttons. Computing every control's
  // accessible name for each action makes this long interaction time out.
  function button(label: string) {
    const control = screen.getByLabelText(label, { selector: "button" });
    expect(control).toBeVisible();
    expect(control).toHaveAccessibleName(label);
    return control;
  }
  const chatRequests = installChatCompletionFetchMock((payload) => {
    const prompt = ((payload.messages as Array<{ content: string }>)[0]?.content ?? "");
    if (prompt.includes("Highlighted passage:")) {
      return "The July 12, 2026 discovery deadline remains confirmed for client review.";
    }
    return clientUpdateProviderDraft();
  });
  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  expect(button("Undo document edit")).toBeDisabled();
  expect(button("Redo document edit")).toBeDisabled();

  fireEvent.click(button("Choose template"));
  fireEvent.click(screen.getByRole("button", { name: /Create Client Update draft/ }));
  await waitFor(() => {
    expect(documentText()).toContain("The discovery deadline remains July 12, 2026.");
  });
  fireEvent.click(button("Insert content"));
  fireEvent.click(screen.getByRole("menuitem", { name: "Add citation" }));

  expect(documentBody().innerHTML).toContain("document-citation");
  expect(screen.getByText(/Citation 1 inserted/)).toBeInTheDocument();
  expect(screen.getByRole("complementary", { name: "Citation workspace" })).toBeInTheDocument();

  const inlineToolbarButton = button("Inline AI edit");
  expect(fireEvent.mouseDown(inlineToolbarButton)).toBe(false);
  fireEvent.click(inlineToolbarButton);
  // With nothing highlighted, AI writes new text at the cursor instead.
  expect(screen.getByRole("dialog", { name: "Write with AI" })).toHaveTextContent(
    "New text at the cursor",
  );
  expect(screen.getByRole("option", { name: "Continue writing" })).toBeInTheDocument();
  fireEvent.click(button("Close Write with AI"));
  expect(screen.queryByRole("dialog", { name: "Write with AI" })).not.toBeInTheDocument();

  const selectedText = "The discovery deadline remains July 12, 2026.";
  selectEditorText(selectedText);
  fireEvent.mouseUp(documentBody());
  const selection = await screen.findByRole("toolbar", { name: "Selection formatting" });
  const contextualAiButton = within(selection).getByRole("button", { name: "Ask AI to edit highlighted text" });
  fireEvent.click(contextualAiButton);
  const composer = screen.getByRole("dialog", { name: "Edit with AI" });
  expect(composer).toHaveTextContent(selectedText);
  // A preset runs immediately; the reply is reviewed before it touches the page.
  fireEvent.click(within(composer).getByRole("option", { name: "Improve writing" }));
  const accept = await within(composer).findByRole("button", { name: "Accept AI suggestion" });
  expect(documentText()).toContain(selectedText);
  expect(screen.getByLabelText("AI suggestion")).toHaveTextContent("confirmed for client review");
  fireEvent.click(accept);

  await waitFor(() => {
    expect(documentText()).toContain(
      "The July 12, 2026 discovery deadline remains confirmed for client review.",
    );
  });
  expect(chatRequests).toHaveLength(2);
  const inlinePayload = chatRequests[1] as {
    model: string;
    surface: string;
    max_completion_tokens: number;
    messages: Array<{ content: string }>;
  };
  expect(inlinePayload.model).toBe("agent-client-update");
  expect(inlinePayload.surface).toBe("draft");
  expect(inlinePayload.max_completion_tokens).toBe(2000);
  expect(inlinePayload.messages[0].content).toContain("Return only the replacement text");
  expect(inlinePayload.messages[0].content).toContain(selectedText);
  // The API reads the text between these headings as the instruction when it
  // decides whether an edit needs live web research, so the surrounding
  // document context must stay outside them.
  const instructionSection = /\nUser instruction:\s*\n([\s\S]*?)\n\s*\nHighlighted passage:\s*\n/.exec(
    inlinePayload.messages[0].content,
  );
  expect(instructionSection?.[1].trim()).toMatch(/^Improve the writing/);
  expect(instructionSection?.[1]).not.toMatch(/Text just (before|after) the highlight|Highlighted passage \(HTML\)/);
  expect(inlinePayload.messages[0].content).toMatch(/Text just (before|after) the highlight/);
  expect(documentBody().innerHTML).toContain("document-ai-suggestion");
  expect(documentText()).not.toContain(`Client-ready: ${selectedText}`);
  expect(screen.getByText(/Inline AI edit applied through/)).toBeInTheDocument();
  expect(screen.getByText(/unsaved edits/)).toBeInTheDocument();

  fireEvent.click(button("Undo document edit"));
  expect(documentText()).toContain(selectedText);
  expect(documentText()).not.toContain("discovery deadline remains confirmed");

  fireEvent.click(button("Redo document edit"));
  expect(documentText()).toContain("discovery deadline remains confirmed");
});

test("keeps provider HTML formatting in the inline replacement", async () => {
  const chatRequests = installChatCompletionFetchMock(
    "<p>Replacement: The spaceship crossed <strong>deep space</strong> on its new course.</p>",
  );
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "inline-html-transfer",
        title: "Spaceship Note",
        sourceLabel: "transferred chat",
        createdAt: "9:32 PM",
        content: "# Spaceship Note\n\nThe ship crossed the stars.\n\nKeep this second paragraph unchanged.",
      }}
    />,
  );

  const selectedText = "The ship crossed the stars.";
  selectEditorText(selectedText);
  fireEvent.click(screen.getByRole("button", { name: "Inline AI edit" }));
  await applyInlineAiInstruction("Expand on the spaceship's journey.");

  await waitFor(() => {
    expect(documentText()).toContain(
      "The spaceship crossed deep space on its new course.",
    );
  });
  expect(chatRequests).toHaveLength(1);
  expect(documentText()).not.toContain("<p>");
  expect(documentText()).not.toContain("<strong>");
  expect(documentText()).not.toContain("Replacement:");
  expect(documentText()).toContain("Keep this second paragraph unchanged.");
  // The bold run the model asked for survives as real markup, and the single
  // paragraph it wrapped the sentence in does not split the paragraph it
  // replaced.
  const suggestion = documentBody().querySelector("span.document-ai-suggestion");
  expect(suggestion?.querySelector("strong")?.textContent).toBe("deep space");
  expect(suggestion?.closest("p")).not.toBeNull();
  expect(documentBody().querySelectorAll("p.document-ai-suggestion")).toHaveLength(0);
});

test("filling blanks keeps the clause's tab stops, underline, and blanks without being told to", async () => {
  const tab = (stop: number, width: number) =>
    `<span class="document-tab document-tab-left document-tab-at-${stop}" style="display: inline-block; width: ${width}px">\t</span>`;
  window.localStorage.setItem(SCOPED_DRAFT_CACHE_KEY, JSON.stringify([{
    id: "lease-clause", title: "Ground Lease", summary: "Local changes", sourceLabel: "Local draft",
    updatedAt: new Date().toISOString(), status: "complete",
    content:
      `<p style="text-align: justify">${tab(720, 48)}4.1${tab(1440, 36)}<u>SITE DESCRIPTION:</u> &nbsp;` +
      `The site leased under this Lease is known as <span class="document-blank">______________________</span> ` +
      `and holds <span class="document-blank">_____</span> units, managed by ` +
      `<span class="document-blank">______________</span>Holdings LLC.</p><p>Closing paragraph stays.</p>`,
  }]));
  // The model answers in plain text, as it did when it reformatted the clause.
  const chatRequests = installChatCompletionFetchMock(
    "4.1 SITE DESCRIPTION: The site leased under this Lease is known as Juniper Point Commons and holds 96 units, managed by Juniper Point Holdings LLC.",
  );
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Ground Lease/ }));
  await waitFor(() => expect(documentText()).toContain("SITE DESCRIPTION:"));

  const clause = Array.from(documentBody().querySelectorAll("p")).find((paragraph) =>
    paragraph.textContent?.includes("SITE DESCRIPTION"),
  )!;
  const range = document.createRange();
  range.selectNodeContents(clause);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(range);
  fireEvent.click(screen.getByRole("button", { name: "Inline AI edit" }));
  submitInlineAiInstruction("add fake data and fill out the blank lines");

  const accept = await screen.findByRole("button", { name: "Accept AI suggestion" });
  expect(screen.getByText("Original formatting kept")).toBeInTheDocument();
  const prompt = (chatRequests[0] as { messages: Array<{ content: string }> }).messages[0].content;
  expect(prompt).toContain("formatting must come back exactly as it is");
  expect(prompt).toContain("Fill each blank or placeholder");
  const instructionSection = /\nUser instruction:\s*\n([\s\S]*?)\n\s*\nHighlighted passage:\s*\n/.exec(prompt);
  expect(instructionSection?.[1].trim()).toBe("add fake data and fill out the blank lines");
  fireEvent.click(accept);

  await waitFor(() => expect(documentText()).toContain("Juniper Point Commons"));
  const edited = Array.from(documentBody().querySelectorAll("p")).find((paragraph) =>
    paragraph.textContent?.includes("SITE DESCRIPTION"),
  )!;
  expect(edited.getAttribute("style")).toContain("text-align: justify");
  expect(edited.querySelectorAll(".document-tab")).toHaveLength(2);
  expect(edited.querySelector("u")?.textContent).toBe("SITE DESCRIPTION:");
  expect(Array.from(edited.querySelectorAll(".document-blank")).map((blank) => blank.textContent)).toEqual([
    "Juniper Point Commons",
    "96",
    "Juniper Point",
  ]);
  // Only the filled values are marked as the AI's edit.
  expect(Array.from(edited.querySelectorAll(".document-ai-suggestion")).map((mark) => mark.textContent)).toEqual([
    "Juniper Point Commons",
    "96",
    "Juniper Point",
  ]);
  expect(edited.textContent).toContain("managed by Juniper Point Holdings LLC.");
  expect(documentText()).toContain("Closing paragraph stays.");
  expect(screen.getByText(/original formatting was kept/)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Undo document edit" }));
  expect(documentText()).not.toContain("Juniper Point");
});

test("inline AI edit adds list items as real bullets instead of markdown text", async () => {
  installChatCompletionFetchMock((payload) => {
    const prompt = (payload.messages as Array<{ content: string }>)[0]?.content ?? "";
    if (prompt.includes("Highlighted passage:")) {
      return [
        "- 2017 Mirrored Revocable Trusts (Kansas law)",
        "- 2019 Pour-Over Wills naming the trusts as beneficiary",
      ].join("\n");
    }
    return "";
  });
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="S.F. Steward"
      initialDraft={{
        id: "inline-list-transfer",
        title: "Estate Plan Summary",
        sourceLabel: "transferred chat",
        createdAt: "9:45 PM",
        content: "# Estate Plan Summary\n\n- Existing durable powers of attorney\n- Existing healthcare directives\n\nKeep this closing paragraph unchanged.",
      }}
    />,
  );

  const selectedText = "Existing durable powers of attorney";
  await waitFor(() => {
    expect(documentText()).toContain(selectedText);
  });
  selectEditorText(selectedText);
  fireEvent.click(screen.getByRole("button", { name: "Inline AI edit" }));
  await applyInlineAiInstruction("Add the other estate documents as bullets.");

  await waitFor(() => {
    expect(documentText()).toContain("2017 Mirrored Revocable Trusts (Kansas law)");
  });
  const suggestedItems = Array.from(
    documentBody().querySelectorAll("li.document-ai-suggestion"),
  );
  expect(suggestedItems).toHaveLength(2);
  suggestedItems.forEach((item) => {
    expect(item.parentElement?.tagName).toBe("UL");
  });
  // The literal markdown dash must not survive anywhere in the page, and the
  // suggestion must not be a span stranded inside the list.
  expect(documentText()).not.toContain("- 2017 Mirrored Revocable Trusts");
  expect(documentBody().querySelector("ul > span")).toBeNull();
  expect(documentText()).toContain("Existing healthcare directives");
  expect(documentText()).toContain("Keep this closing paragraph unchanged.");
});

test("inline AI edit keeps plain-paragraph replies inside the list they edit", async () => {
  // What the live model actually returns when asked to extend a bullet: plain
  // lines, no <li> markup. Inside a list those are bullets, not a list break.
  installChatCompletionFetchMock((payload) => {
    const prompt = (payload.messages as Array<{ content: string }>)[0]?.content ?? "";
    if (prompt.includes("Highlighted passage:")) {
      return [
        "Existing durable powers of attorney",
        "Revocable living trust agreement and any amendments",
        "Pour-over will",
      ].join("\n\n");
    }
    return "";
  });
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="S.F. Steward"
      initialDraft={{
        id: "inline-paragraph-list-transfer",
        title: "Estate Plan Summary",
        sourceLabel: "transferred chat",
        createdAt: "9:47 PM",
        content: "# Estate Plan Summary\n\n- Existing durable powers of attorney\n- Existing healthcare directives\n",
      }}
    />,
  );

  selectEditorText("Existing durable powers of attorney");
  fireEvent.click(screen.getByRole("button", { name: "Inline AI edit" }));
  await applyInlineAiInstruction("Add the trust and pour-over will bullets.");

  await waitFor(() => {
    expect(documentText()).toContain("Pour-over will");
  });
  const lists = documentBody().querySelectorAll("ul");
  expect(lists).toHaveLength(1);
  expect(documentBody().querySelectorAll("li.document-ai-suggestion")).toHaveLength(3);
  expect(documentBody().querySelectorAll("p.document-ai-suggestion")).toHaveLength(0);
  expect(Array.from(lists[0].children).map((item) => item.textContent)).toEqual([
    "Existing durable powers of attorney",
    "Revocable living trust agreement and any amendments",
    "Pour-over will",
    "Existing healthcare directives",
  ]);
});

test("inline AI edit splits a paragraph for a structural signature block", async () => {
  installChatCompletionFetchMock((payload) => {
    const prompt = (payload.messages as Array<{ content: string }>)[0]?.content ?? "";
    if (prompt.includes("Highlighted passage:")) {
      return [
        "<p><strong>IN WITNESS WHEREOF</strong>, the parties sign below.</p>",
        "<p>Name: ______________________<br>Date: ______________________</p>",
      ].join("");
    }
    return "";
  });
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="S.F. Steward"
      initialDraft={{
        id: "inline-signature-transfer",
        title: "Engagement Letter",
        sourceLabel: "transferred chat",
        createdAt: "9:50 PM",
        content: "# Engagement Letter\n\nSigned by the client.\n\nKeep this closing paragraph unchanged.",
      }}
    />,
  );

  selectEditorText("Signed by the client.");
  fireEvent.click(screen.getByRole("button", { name: "Inline AI edit" }));
  await applyInlineAiInstruction("Make this a realistic signature block.");

  await waitFor(() => {
    expect(documentText()).toContain("IN WITNESS WHEREOF");
  });
  const suggested = Array.from(documentBody().querySelectorAll("p.document-ai-suggestion"));
  expect(suggested).toHaveLength(2);
  expect(suggested[0].querySelector("strong")?.textContent).toBe("IN WITNESS WHEREOF");
  expect(suggested[1].querySelector("br")).not.toBeNull();
  // The model's underscore runs become real ruled lines: one element per
  // blank, carrying non-breaking spaces instead of underscore characters.
  const rules = Array.from(suggested[1].querySelectorAll("span.document-signature-line"));
  expect(rules).toHaveLength(2);
  rules.forEach((rule) => {
    expect(rule.textContent).toMatch(/^\u00a0+$/);
  });
  expect(documentText()).toContain("Name:");
  expect(documentText()).toContain("Date:");
  expect(documentBody().innerHTML).not.toContain("____");
  expect(documentText()).not.toContain("Signed by the client.");
  expect(documentText()).toContain("Keep this closing paragraph unchanged.");
});

test("a generated draft's fill-in blanks arrive as ruled lines, not underscores", async () => {
  installChatCompletionFetchMock(
    [
      "# Engagement Letter",
      "Signature: ______________________",
      "Printed Name: ______________________",
      "Client reference: file_2026 stays plain text.",
    ].join("\n\n"),
  );
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="S.F. Steward"
      initialDraft={{
        id: "generated-signature-transfer",
        title: "Engagement Letter",
        sourceLabel: "transferred chat",
        createdAt: "10:02 PM",
        content: [
          "# Engagement Letter",
          "Signature: ______________________",
          "Printed Name: ______________________",
          "Client reference: file_2026 stays plain text.",
        ].join("\n\n"),
      }}
    />,
  );

  await waitFor(() => {
    expect(documentText()).toContain("Printed Name:");
  });
  expect(documentBody().querySelectorAll("span.document-signature-line")).toHaveLength(2);
  expect(documentBody().innerHTML).not.toContain("____");
  // Single underscores inside ordinary words are left alone.
  expect(documentText()).toContain("file_2026");
});

test("inline AI edit rules a signature label the model left dangling", async () => {
  // What Gemini 3.6 Flash actually returns once told not to use underscores:
  // the labels, and no blank at all.
  installChatCompletionFetchMock((payload) => {
    const prompt = (payload.messages as Array<{ content: string }>)[0]?.content ?? "";
    if (prompt.includes("Highlighted passage:")) {
      return "Signature: \n\nPrinted Name: \n\nDate:";
    }
    return "";
  });
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="S.F. Steward"
      initialDraft={{
        id: "inline-dangling-label-transfer",
        title: "Engagement Letter",
        sourceLabel: "transferred chat",
        createdAt: "10:10 PM",
        content: "# Engagement Letter\n\nSigned by the client.\n\nContact: Jane Doe",
      }}
    />,
  );

  selectEditorText("Signed by the client.");
  fireEvent.click(screen.getByRole("button", { name: "Inline AI edit" }));
  await applyInlineAiInstruction("Make this a realistic signature block.");

  await waitFor(() => {
    expect(documentText()).toContain("Printed Name:");
  });
  const rules = documentBody().querySelectorAll("span.document-signature-line");
  expect(rules).toHaveLength(3);
  rules.forEach((rule) => {
    expect(rule.previousSibling?.textContent).toMatch(/(Signature|Printed Name|Date):\s*$/);
  });
  // A field that already has a value is not a blank.
  expect(documentBody().innerHTML).toContain("Contact: Jane Doe");
  expect(documentBody().querySelector("p:last-child span.document-signature-line")).toBeNull();
});

test("a fresh AI edit glows for ten seconds, then settles into the page", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    installChatCompletionFetchMock("The revised sentence reads clearly.");
    render(
      <DocumentAssistantWorkspace
        data={sampleData}
        brandName="S.F. Steward"
        initialDraft={{
          id: "ai-glow-transfer",
          title: "Client Note",
          sourceLabel: "transferred chat",
          createdAt: "10:20 PM",
          content: "# Client Note\n\nThe original sentence is muddy.",
        }}
      />,
    );

    selectEditorText("The original sentence is muddy.");
    fireEvent.click(screen.getByRole("button", { name: "Inline AI edit" }));
    await applyInlineAiInstruction("Make it clearer.");

    await waitFor(() => {
      expect(documentText()).toContain("The revised sentence reads clearly.");
    });
    expect(documentBody()).toHaveClass("has-fresh-ai-edits");

    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(documentBody()).not.toHaveClass("has-fresh-ai-edits");
    // The edit itself is still recorded — only the glow went away.
    expect(documentBody().querySelector("[data-ai-edit-at]")).not.toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test("the AI edit trail lists recorded edits, re-lights them, and clears the marks", async () => {
  const scrollIntoView = vi.fn();
  Element.prototype.scrollIntoView = scrollIntoView;
  installChatCompletionFetchMock("The revised sentence reads clearly.");
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="S.F. Steward"
      initialDraft={{
        id: "ai-trail-transfer",
        title: "Client Note",
        sourceLabel: "transferred chat",
        createdAt: "10:25 PM",
        content: "# Client Note\n\nThe original sentence is muddy.",
      }}
    />,
  );

  // Nothing recorded yet, so the tool is honestly unavailable.
  openDocumentTools("More");
  expect(screen.getByRole("button", { name: "AI edit trail" })).toBeDisabled();

  selectEditorText("The original sentence is muddy.");
  fireEvent.click(screen.getByRole("button", { name: "Inline AI edit" }));
  await applyInlineAiInstruction("Make it clearer.");

  await waitFor(() => {
    expect(documentText()).toContain("The revised sentence reads clearly.");
  });

  openDocumentTools("More");
  const trailToggle = screen.getByRole("button", { name: "AI edit trail" });
  expect(trailToggle).toBeEnabled();
  fireEvent.click(trailToggle);

  const trail = screen.getByRole("dialog", { name: "AI edit trail" });
  expect(documentBody()).toHaveClass("show-ai-edits");
  const entries = within(trail).getAllByRole("button", { name: /revised sentence/ });
  expect(entries).toHaveLength(1);
  // The entry reports which model actually made the edit.
  expect(trail).toHaveTextContent("Client Update Agent");

  fireEvent.click(entries[0]);
  expect(scrollIntoView).toHaveBeenCalled();

  fireEvent.click(within(trail).getByRole("button", { name: "Clear marks" }));
  await waitFor(() => {
    expect(screen.getByText(/AI edit mark.* cleared/)).toBeInTheDocument();
  });
  expect(documentBody().innerHTML).not.toContain("data-ai-edit-at");
  expect(documentBody().innerHTML).not.toContain("document-ai-suggestion");
  // The edited text stays exactly as it was.
  expect(documentText()).toContain("The revised sentence reads clearly.");
  openDocumentTools("More");
  expect(screen.getByRole("button", { name: "AI edit trail" })).toBeDisabled();
});

test("inline AI edit prompt describes where the highlight sits", async () => {
  const chatRequests = installChatCompletionFetchMock("Refreshed bullet text.");
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="S.F. Steward"
      initialDraft={{
        id: "inline-context-transfer",
        title: "Estate Plan Summary",
        sourceLabel: "transferred chat",
        createdAt: "9:55 PM",
        content: "# Estate Plan Summary\n\n- Existing durable powers of attorney\n",
      }}
    />,
  );

  selectEditorText("Existing durable powers of attorney");
  fireEvent.click(screen.getByRole("button", { name: "Inline AI edit" }));
  await applyInlineAiInstruction("Tighten this bullet.");

  await waitFor(() => {
    expect(documentText()).toContain("Refreshed bullet text.");
  });
  const prompt = (
    (chatRequests[0] as { messages: Array<{ content: string }> }).messages[0]?.content ?? ""
  );
  expect(prompt).toContain("Never write markdown syntax");
  expect(prompt).toContain("bulleted list (<ul> > <li>)");
});

test("shows the document editing glow only while inline AI is working", async () => {
  const deferredInlineEdit = installDeferredChatCompletionFetchMock(
    "The spacecraft crossed deep space on a carefully plotted lunar trajectory.",
  );
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "inline-glow-transfer",
        title: "Spacecraft Note",
        sourceLabel: "transferred chat",
        createdAt: "9:40 PM",
        content: "# Spacecraft Note\n\nThe ship crossed the stars.",
      }}
    />,
  );

  selectEditorText("The ship crossed the stars.");
  fireEvent.click(screen.getByRole("button", { name: "Inline AI edit" }));
  submitInlineAiInstruction("Expand on the spacecraft's journey.");

  expect(documentBody()).toHaveClass("is-ai-editing");
  expect(documentBody()).toHaveAttribute("aria-busy", "true");
  expect(deferredInlineEdit.requests).toHaveLength(1);

  deferredInlineEdit.resolve();

  // Review is not editing: the glow stops once the reply is ready to review.
  fireEvent.click(await screen.findByRole("button", { name: "Accept AI suggestion" }));
  await waitFor(() => {
    expect(documentText()).toContain("carefully plotted lunar trajectory");
  });
  expect(documentBody()).not.toHaveClass("is-ai-editing");
  expect(documentBody()).toHaveAttribute("aria-busy", "false");
});

test("AI edit review refines a suggestion as a follow-up turn and discard keeps the text", async () => {
  const chatRequests = installChatCompletionFetchMock((payload) => {
    const messages = payload.messages as Array<{ role: string; content: string }>;
    return messages.length === 1 ? "A first, longer rewrite of the sentence." : "A tighter rewrite.";
  });
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "inline-refine-transfer",
        title: "Board Note",
        sourceLabel: "transferred chat",
        createdAt: "9:10 AM",
        content: "# Board Note\n\nThe original sentence stays unless accepted.\n\nA second paragraph gives context.",
      }}
    />,
  );

  selectEditorText("The original sentence stays unless accepted.");
  fireEvent.click(screen.getByRole("button", { name: "Inline AI edit" }));
  submitInlineAiInstruction("Rewrite this.");
  await screen.findByRole("button", { name: "Accept AI suggestion" });
  expect(screen.getByLabelText("AI suggestion")).toHaveTextContent("A first, longer rewrite");
  // The model sees the neighbouring text so the rewrite fits where it lands.
  const firstPrompt = (chatRequests[0] as { messages: Array<{ content: string }> }).messages[0].content;
  expect(firstPrompt).toContain("Text just after the highlight");
  expect(firstPrompt).toContain("A second paragraph gives context.");

  fireEvent.change(screen.getByRole("textbox", { name: "Refine the AI suggestion" }), {
    target: { value: "Make it shorter" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Refine suggestion" }));
  await waitFor(() => {
    expect(screen.getByLabelText("AI suggestion")).toHaveTextContent("A tighter rewrite.");
  });
  const refinePayload = chatRequests[1] as { messages: Array<{ role: string; content: string }> };
  expect(refinePayload.messages).toHaveLength(3);
  expect(refinePayload.messages[1]).toEqual({
    role: "assistant",
    content: "A first, longer rewrite of the sentence.",
  });
  expect(refinePayload.messages[2].content).toContain("Make it shorter");

  fireEvent.click(screen.getByRole("button", { name: "Discard AI suggestion" }));
  expect(screen.queryByRole("dialog", { name: "Edit with AI" })).not.toBeInTheDocument();
  expect(documentText()).toContain("The original sentence stays unless accepted.");
  expect(documentText()).not.toContain("tighter rewrite");
  expect(documentBody().innerHTML).not.toContain("document-ai-suggestion");
});

test("⌘J writes new text at the cursor and inserts it only after review", async () => {
  const chatRequests = installChatCompletionFetchMock("<p>Next steps follow in the appendix.</p>");
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "inline-write-transfer",
        title: "Launch Plan",
        sourceLabel: "transferred chat",
        createdAt: "9:20 AM",
        content: "# Launch Plan\n\nThe launch moves to March.",
      }}
    />,
  );

  const textNode = documentBody().querySelector("p")?.firstChild as Text;
  const caret = document.createRange();
  caret.setStart(textNode, textNode.data.length);
  caret.collapse(true);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(caret);
  fireEvent.keyDown(documentBody(), { key: "j", metaKey: true });

  const dialog = screen.getByRole("dialog", { name: "Write with AI" });
  fireEvent.click(within(dialog).getByRole("option", { name: "Continue writing" }));
  const accept = await screen.findByRole("button", { name: "Accept AI suggestion" });
  expect(documentText()).not.toContain("Next steps follow");
  const prompt = (chatRequests[0] as { messages: Array<{ content: string }> }).messages[0].content;
  expect(prompt).toContain("Write only the new content to insert at the cursor");
  expect(prompt).toContain("The launch moves to March.");

  fireEvent.click(accept);
  await waitFor(() => {
    expect(documentText()).toContain("Next steps follow in the appendix.");
  });
  expect(documentText()).toContain("The launch moves to March.");
  expect(documentBody().querySelector("[data-ai-edit-at]")).not.toBeNull();
});

test("Insert below keeps the highlight, and ⌘Z / ⌘⇧Z undo and redo the AI edit", async () => {
  installChatCompletionFetchMock("An added supporting sentence.");
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "inline-below-transfer",
        title: "Memo",
        sourceLabel: "transferred chat",
        createdAt: "9:30 AM",
        content: "# Memo\n\nKeep this original sentence.",
      }}
    />,
  );

  selectEditorText("Keep this original sentence.");
  fireEvent.click(screen.getByRole("button", { name: "Inline AI edit" }));
  submitInlineAiInstruction("Add a supporting sentence.");
  fireEvent.click(await screen.findByRole("button", { name: "Insert below" }));
  await waitFor(() => {
    expect(documentText()).toContain("An added supporting sentence.");
  });
  expect(documentText()).toContain("Keep this original sentence.");
  const paragraphs = Array.from(documentBody().querySelectorAll("p")).map((node) => node.textContent);
  expect(paragraphs.indexOf("An added supporting sentence.")).toBe(
    paragraphs.indexOf("Keep this original sentence.") + 1,
  );

  fireEvent.keyDown(documentBody(), { key: "z", metaKey: true });
  await waitFor(() => {
    expect(documentText()).not.toContain("An added supporting sentence.");
  });
  fireEvent.keyDown(documentBody(), { key: "z", metaKey: true, shiftKey: true });
  await waitFor(() => {
    expect(documentText()).toContain("An added supporting sentence.");
  });
});

test("typing / opens the block menu, filters it, and inserts a table in place of the command", () => {
  installChatCompletionFetchMock("unused");
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "slash-menu-transfer",
        title: "Ops Review",
        sourceLabel: "transferred chat",
        createdAt: "9:40 AM",
        content: "# Ops Review\n\nMetrics follow.\n\n/",
      }}
    />,
  );

  const slashNode = Array.from(documentBody().querySelectorAll("p")).find((node) => node.textContent === "/")!
    .firstChild as Text;
  const caret = document.createRange();
  caret.setStart(slashNode, 1);
  caret.collapse(true);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(caret);
  fireEvent.input(documentBody(), { inputType: "insertText", data: "/" });

  const menu = screen.getByRole("listbox", { name: "Insert block" });
  expect(within(menu).getByRole("option", { name: /Continue writing/ })).toBeInTheDocument();
  expect(within(menu).getByRole("option", { name: /Heading/ })).toBeInTheDocument();

  slashNode.data = "/tab";
  caret.setStart(slashNode, 4);
  caret.collapse(true);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(caret);
  fireEvent.input(documentBody(), { inputType: "insertText", data: "b" });
  const filtered = screen.getByRole("listbox", { name: "Insert block" });
  expect(within(filtered).getAllByRole("option").map((option) => option.textContent)).toEqual(["Table"]);

  fireEvent.keyDown(documentBody(), { key: "Enter" });
  expect(screen.queryByRole("listbox", { name: "Insert block" })).not.toBeInTheDocument();
  expect(documentBody().querySelector("table.document-data-table thead th")).not.toBeNull();
  expect(documentBody().querySelectorAll("table tr")).toHaveLength(3);
  expect(documentText()).not.toContain("/tab");
  expect(documentText()).toContain("Metrics follow.");
});

test("paste keeps structure but drops the source page's fonts and colors", () => {
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "paste-cleanup-transfer",
        title: "Notes",
        sourceLabel: "transferred chat",
        createdAt: "9:50 AM",
        content: "# Notes\n\nPaste after this.",
      }}
    />,
  );
  const textNode = documentBody().querySelector("p")!.firstChild as Text;
  const caret = document.createRange();
  caret.setStart(textNode, textNode.data.length);
  caret.collapse(true);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(caret);
  const html =
    '<span style="font-family:Comic Sans MS;font-size:30px;color:#ff0000;font-weight:700"> Pasted bold</span>';
  fireEvent.paste(documentBody(), {
    clipboardData: {
      getData: (type: string) => (type === "text/html" ? html : type === "text/plain" ? " Pasted bold" : ""),
      files: [],
    },
  });
  expect(documentBody().innerHTML).toContain("<strong> Pasted bold</strong>");
  expect(documentBody().innerHTML).not.toMatch(/Comic Sans|30px|#ff0000/);
  expect(screen.getByText("Pasted using the document's formatting.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Undo document edit" }));
  expect(documentText()).not.toContain("Pasted bold");
});

test("find highlights every match, steps through them, and replace all is one undo step", () => {
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "find-replace-transfer",
        title: "Review",
        sourceLabel: "transferred chat",
        createdAt: "10:00 AM",
        content: "# Review\n\nRevenue grew. Revenue per **customer** rose.\n\nCustomer revenue held.",
      }}
    />,
  );

  fireEvent.keyDown(documentBody(), { key: "f", metaKey: true });
  const findBox = screen.getByRole("textbox", { name: "Find in document" });
  fireEvent.change(findBox, { target: { value: "revenue" } });
  expect(screen.getByText("1 of 3")).toBeInTheDocument();
  fireEvent.keyDown(findBox, { key: "Enter" });
  expect(screen.getByText("2 of 3")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Match case" }));
  // Only the lowercase occurrence matches exactly.
  expect(screen.getByText("1 of 1")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Match case" }));

  fireEvent.click(screen.getByRole("button", { name: "Show replace" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Replace with" }), { target: { value: "sales" } });
  fireEvent.click(screen.getByRole("button", { name: "Replace all" }));
  expect(documentText()).not.toMatch(/revenue/i);
  expect(documentText()).toContain("sales per customer rose.");
  expect(documentBody().querySelector("strong")?.textContent).toBe("customer");
  expect(screen.getByText("No results")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Undo document edit" }));
  expect(documentText()).toContain("Revenue grew. Revenue per customer rose.");
});

test("Check lists what a proofreader would catch, goes to each finding, and takes turns with the outline", () => {
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "check-transfer",
        title: "Services Agreement",
        sourceLabel: "transferred chat",
        createdAt: "10:05 AM",
        content:
          "# Services Agreement\n\nAcme Inc. (the “Company”) hires [Name] (the “Consultant”).\n\nThe Company will pay on ________.",
      }}
    />,
  );
  const status = screen.getByRole("contentinfo", { name: "Document status" });
  const check = within(status).getByRole("button", { name: "Check document" });
  expect(check).toHaveAttribute("aria-pressed", "false");

  fireEvent.click(check);

  expect(check).toHaveAttribute("aria-pressed", "true");
  const panel = screen.getByRole("complementary", { name: "Document check" });
  expect(within(panel).getByRole("status")).toHaveTextContent("3 things to look at");
  expect(within(panel).getByRole("button", { name: /\[Name\]/ })).toBeInTheDocument();
  expect(within(panel).getByRole("button", { name: /will pay on ____\./ })).toHaveTextContent("1 blank to fill in");
  fireEvent.click(within(panel).getByRole("button", { name: /Consultant/ }));
  expect(window.getSelection()?.anchorNode?.textContent).toContain("Acme Inc.");

  // The outline and the check share one side of the page: opening one puts the other away.
  fireEvent.click(within(status).getByRole("button", { name: "Document outline" }));
  expect(screen.queryByRole("complementary", { name: "Document check" })).not.toBeInTheDocument();
  expect(screen.getByRole("navigation", { name: "Document outline" })).toBeInTheDocument();
  expect(check).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(check);
  expect(screen.queryByRole("navigation", { name: "Document outline" })).not.toBeInTheDocument();
  expect(within(status).getByRole("button", { name: "Document outline" })).toHaveAttribute("aria-pressed", "false");

  fireEvent.click(within(screen.getByRole("complementary", { name: "Document check" })).getByRole("button", { name: "Close check" }));
  expect(screen.queryByRole("complementary", { name: "Document check" })).not.toBeInTheDocument();
  // Closing the check brings back the outline the writer had open.
  expect(screen.getByRole("navigation", { name: "Document outline" })).toBeInTheDocument();
});

test("the status bar counts words, opens the outline, and zooms the page", () => {
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "status-outline-transfer",
        title: "Plan",
        sourceLabel: "transferred chat",
        createdAt: "10:05 AM",
        content: "# Plan\n\n## Goals\n\nShip the release.\n\n## Risks\n\nTimeline pressure.",
      }}
    />,
  );
  const status = screen.getByRole("contentinfo", { name: "Document status" });
  expect(status).toHaveTextContent("Page 1 of 1");
  expect(status).toHaveTextContent(/\d+ words/);

  fireEvent.click(within(status).getByRole("button", { name: "Document outline" }));
  const outline = screen.getByRole("navigation", { name: "Document outline" });
  expect(within(outline).getAllByRole("button").map((button) => button.textContent)).toEqual([
    "",
    "Plan",
    "Goals",
    "Risks",
  ]);
  fireEvent.click(within(outline).getByRole("button", { name: "Risks" }));
  expect(window.getSelection()?.anchorNode?.textContent).toBe("Risks");

  fireEvent.click(within(status).getByRole("button", { name: "Zoom in" }));
  expect(within(status).getByRole("button", { name: /Zoom 110 percent/ })).toBeInTheDocument();
  expect(documentBody().style.zoom).toBe("1.1");
  fireEvent.click(within(status).getByRole("button", { name: /Zoom 110 percent/ }));
  expect(documentBody().style.zoom).toBe("");
});

test("Insert → Table adds a blank table and the table tools add and remove rows and columns", async () => {
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{
        id: "table-tools-transfer",
        title: "Tracker",
        sourceLabel: "transferred chat",
        createdAt: "10:10 AM",
        content: "# Tracker\n\nTable below.",
      }}
    />,
  );
  const paragraph = documentBody().querySelector("p")!;
  const caret = document.createRange();
  caret.selectNodeContents(paragraph);
  caret.collapse(false);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(caret);
  fireEvent.click(screen.getByRole("button", { name: "Insert content" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Table/ }));
  const table = documentBody().querySelector("table")!;
  expect(table.querySelectorAll("tr")).toHaveLength(3);
  expect(table.querySelectorAll("th")).toHaveLength(3);
  expect(table.textContent).toBe("");

  document.dispatchEvent(new Event("selectionchange"));
  const tools = await screen.findByRole("toolbar", { name: "Table tools" });
  fireEvent.click(within(tools).getByRole("button", { name: "Insert row below" }));
  expect(documentBody().querySelectorAll("table tr")).toHaveLength(4);
  fireEvent.click(within(tools).getByRole("button", { name: "Insert column right" }));
  expect(documentBody().querySelector("table tr")!.children).toHaveLength(4);
  fireEvent.click(within(tools).getByRole("button", { name: "Delete column" }));
  expect(documentBody().querySelector("table tr")!.children).toHaveLength(3);
  fireEvent.click(within(tools).getByRole("button", { name: "Delete table" }));
  expect(documentBody().querySelector("table")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Undo document edit" }));
  expect(documentBody().querySelector("table")).not.toBeNull();
});

test("clicking a picture opens picture tools for size, alignment, alt text and delete", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  documentBody().innerHTML =
    '<p>Before the picture.</p><figure class="document-media-block" contenteditable="false"><img src="https://example.com/chart.png" alt="Old alt"></figure><p>After.</p>';
  fireEvent.input(documentBody());
  const image = documentBody().querySelector("img")!;
  fireEvent.mouseDown(image);
  const tools = screen.getByRole("toolbar", { name: "Picture tools" });
  expect(within(tools).getByRole("button", { name: "Full width" })).toHaveAttribute("aria-pressed", "true");

  fireEvent.click(within(tools).getByRole("button", { name: "Half" }));
  expect(documentBody().querySelector("figure")).toHaveClass("document-media-size-md");
  fireEvent.click(within(tools).getByRole("button", { name: "Align picture right" }));
  expect(documentBody().querySelector("figure")).toHaveClass("document-media-align-right");
  const alt = within(tools).getByRole("textbox", { name: "Alt text" });
  fireEvent.change(alt, { target: { value: "Quarterly revenue chart" } });
  fireEvent.keyDown(alt, { key: "Enter" });
  expect(documentBody().querySelector("img")).toHaveAttribute("alt", "Quarterly revenue chart");

  fireEvent.click(within(tools).getByRole("button", { name: "Delete picture" }));
  expect(documentBody().querySelector("figure")).toBeNull();
  expect(screen.queryByRole("toolbar", { name: "Picture tools" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Undo document edit" }));
  expect(documentBody().querySelector("figure")).toHaveClass("document-media-size-md", "document-media-align-right");
});

test("exposes chat connector sources from the draft attach menu", () => {
  render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Attach file" }));

  expect(screen.getByRole("menu", { name: "Add draft attachment" })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: /Attach to chat/ })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: /Open in editor/ })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: /Google Drive/ })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: /OneDrive/ })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: /SharePoint/ })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: /Box/ })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: /iManage/ })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("menuitem", { name: /Box/ }));

  expectRailNotice(/Box source added to this draft context/);
  expect(screen.getByLabelText("Workspace sources for this draft")).toBeInTheDocument();
  expect(screen.getByLabelText(/Box Matter Knowledge/)).toBeChecked();
});

test("sources hidden by workspace admins never appear in the draft attach menu", () => {
  const data = {
    ...sampleData,
    connectors: sampleData.connectors.map((connector) =>
      ["microsoft-graph", "google-drive"].includes(connector.id) ? { ...connector, hidden: true } : connector,
    ),
  };
  render(<DocumentAssistantWorkspace data={data} brandName="Aperture Chat" />);

  fireEvent.click(screen.getByRole("button", { name: "Attach file" }));

  expect(screen.queryByRole("menuitem", { name: /Google Drive/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("menuitem", { name: /OneDrive/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("menuitem", { name: /SharePoint/ })).not.toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: /Box/ })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: /iManage/ })).toBeInTheDocument();
});

test("a source that is switched off never appears in the draft attach menu, and one never set up stays", () => {
  const data = {
    ...sampleData,
    connectors: sampleData.connectors.map((connector) => {
      // Closed for every workspace by the platform owner.
      if (connector.id === "google-drive") return { ...connector, deployment_enabled: false };
      // Set up in this workspace, then switched off by its administrators.
      if (connector.id === "box") {
        return { ...connector, deployment_enabled: true, tenant_config_id: "cfg-box", tenant_enabled: false };
      }
      // Never set up here: choosing it explains that an administrator connects it first.
      if (connector.id === "imanage") {
        return { ...connector, deployment_enabled: true, tenant_config_id: undefined, tenant_enabled: false };
      }
      return connector;
    }),
  };
  render(<DocumentAssistantWorkspace data={data} brandName="Aperture Chat" />);

  fireEvent.click(screen.getByRole("button", { name: "Attach file" }));

  expect(screen.queryByRole("menuitem", { name: /Google Drive/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("menuitem", { name: /Box/ })).not.toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: /iManage/ })).toBeInTheDocument();
});

test("the draft attach menu drops its source heading when every source is hidden", () => {
  const data = { ...sampleData, connectors: sampleData.connectors.map((connector) => ({ ...connector, hidden: true })) };
  render(<DocumentAssistantWorkspace data={data} brandName="Aperture Chat" />);

  fireEvent.click(screen.getByRole("button", { name: "Attach file" }));

  const menu = screen.getByRole("menu", { name: "Add draft attachment" });
  expect(within(menu).getByRole("menuitem", { name: /Open in editor/ })).toBeInTheDocument();
  expect(within(menu).queryByText("Connect a source")).not.toBeInTheDocument();
});

test("opens a Word file as the draft itself instead of attaching it", async () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);

  fireEvent.click(screen.getByRole("button", { name: "Attach file" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Open in editor/ }));
  expect(screen.queryByRole("menu", { name: "Add draft attachment" })).not.toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("Open a file in the editor"), {
    target: { files: [sampleDocxFile("Services Agreement v2.docx")] },
  });

  await waitFor(() => expect(documentText()).toContain("SAMPLE SERVICES AGREEMENT"));
  expect(screen.getByLabelText("Document title")).toHaveValue("Services Agreement v2");
  expect(documentBody().innerHTML.match(/class="document-page"/g)?.length).toBe(2);
  // The file is the document, not an assistant source.
  expect(screen.queryByRole("list", { name: "Attached draft sources" })).not.toBeInTheDocument();
  expectRailNotice(/Services Agreement v2\.docx opened in the editor/);
  await waitFor(() =>
    expect(storedDraftHistory()[0]).toMatchObject({
      title: "Services Agreement v2",
      summary: "Opened from Services Agreement v2.docx",
    }),
  );
});

test("an opened Word file keeps its page setup and draws its own sheets", async () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);

  fireEvent.change(screen.getByLabelText("Open a file in the editor"), {
    target: { files: [sampleDocxFile("Services Agreement v3.docx")] },
  });

  await waitFor(() => expect(documentText()).toContain("SAMPLE SERVICES AGREEMENT"));
  const canvas = documentBody();
  expect(canvas).toHaveClass("is-source-layout");
  // Letter with Word's default margins, at the editor's preview scale.
  expect(canvas.style.getPropertyValue("--source-sheet-width")).toBe("902.08px");
  expect(canvas.style.getPropertyValue("--source-pad-left")).toBe("106.13px");
  // The page setup rides along as a hidden marker ahead of the sheets.
  expect(canvas.firstElementChild).toHaveClass("document-page-setup");
  expect(canvas.innerHTML.match(/class="document-page"/g)?.length).toBe(2);
  // This sample has no running header or footer, so the marker holds no text.
  expect(canvas.firstElementChild?.textContent?.trim()).toBe("");
  await waitFor(() =>
    expect(storedDraftHistory()[0]?.content ?? "").toContain('class="document-page-setup"'),
  );
});

function installPdfImportFetchMock(response: { status: number; body: unknown }) {
  const requests: string[] = [];
  const fetchMock = globalThis.fetch as unknown as {
    mockImplementation: (implementation: typeof fetch) => void;
  };
  fetchMock.mockImplementation(async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    requests.push(url);
    if (url.includes("/api/drafts/document-import/pdf")) {
      return new Response(JSON.stringify(response.body), {
        status: response.status,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ error: "offline" }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  });
  return requests;
}

test("a PDF opens through the converter with its formatting and import notes", async () => {
  const requests = installPdfImportFetchMock({
    status: 200,
    body: {
      filename: "Engagement Letter.pdf",
      page_count: 1,
      warnings: ["Page 2 is a scanned image; its text was recognized automatically. Check it against the original."],
      html:
        '<div class="document-page-setup" style="width: 612pt; height: 792pt; padding-top: 72pt; padding-right: 72pt; padding-bottom: 72pt; padding-left: 72pt; margin-top: 36pt; margin-bottom: 36pt; font-family: Arial, sans-serif; font-size: 16.21px; line-height: 1.15; color: #000000">' +
        '<div class="document-page-footer"><p>Page <span class="document-field-page">1</span></p></div></div>' +
        '<h1 style="margin-top: 0px; margin-bottom: 0px; text-align: center; font-size: 26.53px; font-weight: normal"><strong>Engagement Letter</strong></h1>' +
        '<p style="margin-top: 17.69px; margin-bottom: 0px; text-indent: 53.06px; line-height: 20.64px">Dear Client, thank you for choosing the firm.<script>alert(1)</script></p>',
    },
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);

  fireEvent.change(screen.getByLabelText("Open a file in the editor"), {
    target: { files: [new File(["%PDF-1.7"], "Engagement Letter.pdf", { type: "application/pdf" })] },
  });

  await waitFor(() => expect(documentText()).toContain("Dear Client, thank you for choosing the firm."));
  expect(requests.some((url) => url.includes("/api/drafts/document-import/pdf"))).toBe(true);
  const canvas = documentBody();
  expect(canvas).toHaveClass("is-source-layout");
  expect(canvas.innerHTML).toContain("text-indent: 53.06px");
  expect(canvas.innerHTML).not.toContain("<script");
  expect(screen.getByLabelText("Document title")).toHaveValue("Engagement Letter");
  expectProblem(/Engagement Letter\.pdf opened in the editor, but not exactly as it was\. Import note: Page 2 is a scanned image/);
});

test("a PDF the converter cannot read says why and leaves the draft alone", async () => {
  installPdfImportFetchMock({
    status: 422,
    body: { detail: "This PDF is password-protected. Remove the password and try again." },
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  documentBody().innerHTML = "<p>Existing notes stay put.</p>";
  fireEvent.input(documentBody());

  fireEvent.change(screen.getByLabelText("Open a file in the editor"), {
    target: { files: [new File(["%PDF-1.7"], "Locked.pdf", { type: "application/pdf" })] },
  });

  await waitFor(() => expectProblem(/Could not open Locked\.pdf\. This PDF is password-protected/));
  expect(documentText()).toContain("Existing notes stay put.");
});

test("opening a file keeps Markdown structure and guards unsaved edits", async () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  documentBody().innerHTML = "<p>Unsaved notes worth keeping.</p>";
  fireEvent.input(documentBody());

  const markdownFile = new File(
    ["# Board Memo\n\nQuarterly summary.\n\n- Revenue up\n- Costs flat"],
    "board-memo.md",
    { type: "text/markdown" },
  );
  fireEvent.change(screen.getByLabelText("Open a file in the editor"), {
    target: { files: [markdownFile] },
  });
  const dialog = await screen.findByRole("dialog", { name: "Unsaved draft edits" });
  expect(dialog).toHaveTextContent("Before you open board-memo.md");
  fireEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));
  expect(documentText()).toContain("Unsaved notes worth keeping.");

  fireEvent.change(screen.getByLabelText("Open a file in the editor"), {
    target: { files: [markdownFile] },
  });
  fireEvent.click(
    within(await screen.findByRole("dialog", { name: "Unsaved draft edits" })).getByRole("button", {
      name: "Save copy and continue",
    }),
  );
  expect(documentBody().querySelector("h1")).toHaveTextContent("Board Memo");
  expect(documentBody().querySelectorAll("li")).toHaveLength(2);
  expect(screen.getByLabelText("Document title")).toHaveValue("board-memo");
  expect(
    storedDraftHistory().find((item) => item.title?.includes("unsaved copy"))?.content,
  ).toContain("Unsaved notes worth keeping.");
});

test("the attach menu closes on an outside press or Escape in document and deck modes", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  const paperclip = screen.getByRole("button", { name: "Attach file" });

  fireEvent.click(paperclip);
  fireEvent.pointerDown(screen.getByRole("menuitem", { name: /Google Drive/ }));
  expect(screen.getByRole("menu", { name: "Add draft attachment" })).toBeInTheDocument();
  fireEvent.pointerDown(documentBody());
  expect(screen.queryByRole("menu", { name: "Add draft attachment" })).not.toBeInTheDocument();

  fireEvent.click(paperclip);
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  expect(screen.queryByRole("menu", { name: "Add draft attachment" })).not.toBeInTheDocument();
  expect(paperclip).toHaveFocus();

  switchToDeckMode();
  fireEvent.click(screen.getByRole("button", { name: "Attach file" }));
  expect(screen.getByRole("menuitem", { name: /Open in editor.*Edit slides directly/ })).toBeInTheDocument();
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("menu", { name: "Add draft attachment" })).not.toBeInTheDocument();
});

const TINY_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function installDeckOpenFetchMock() {
  const requests: string[] = [];
  const agendaBullets = Array.from({ length: 10 }, (_, index) => ({
    text: `Agenda point ${index + 1}`,
    level: index === 1 ? 1 : 0,
  }));
  const fetchMock = globalThis.fetch as unknown as {
    mockImplementation: (implementation: typeof fetch) => void;
  };
  fetchMock.mockImplementation(async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    requests.push(url);
    if (url.includes("/api/drafts/deck-template/parse")) {
      return new Response(
        JSON.stringify({
          filename: "Q3 Review.pptx",
          slide_count: 5,
          theme: { colors: { accent1: "#aa3300" }, major_font: "Georgia", minor_font: null },
          logo_candidates: [],
          background_candidates: [],
          designs: [],
          slides: [
            { index: 0, title: "Q3 Review", blocks: ["Board update"], layout_name: "Title Slide", design_index: null, is_title_slide: true, subtitle: "Board update", bodies: [], notes: "", picture: null },
            { index: 1, title: "Agenda", blocks: [], layout_name: "Title and Content", design_index: null, is_title_slide: false, subtitle: null, bodies: [agendaBullets], notes: "Mention the hiring freeze.", picture: null },
            { index: 2, title: "Revenue chart", blocks: [], layout_name: "Title Only", design_index: null, is_title_slide: false, subtitle: null, bodies: [[{ text: "Quarterly revenue by region", level: 0 }]], notes: "", picture: { data_url: TINY_PNG_DATA_URL, width_px: 1, height_px: 1, alt: "Bar chart" } },
            { index: 4, title: "Site", blocks: [], layout_name: "Title Only", design_index: null, is_title_slide: false, subtitle: null, bodies: [agendaBullets], notes: "", picture: { data_url: TINY_PNG_DATA_URL, width_px: 1, height_px: 1, alt: "Site plan" } },
            { index: 3, title: "Compare", blocks: [], layout_name: "Two Content", design_index: null, is_title_slide: false, subtitle: null, bodies: [[{ text: "Left side", level: 0 }], [{ text: "Right side", level: 0 }]], notes: "", picture: null },
          ],
          warnings: ["The chart on slide 2 could not be brought in."],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ error: "offline" }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  });
  return requests;
}

test("deck mode opens a PowerPoint file into the slide layout area", async () => {
  const requests = installDeckOpenFetchMock();
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();

  fireEvent.change(screen.getByLabelText("Open a presentation in the deck editor"), {
    target: { files: [new File(["PK"], "Q3 Review.pptx", { type: "application/vnd.openxmlformats-officedocument.presentationml.presentation" })] },
  });

  await waitFor(() => expect(screen.getByText("Slide 1 of 5")).toBeInTheDocument());
  expect(requests.some((url) => url.includes("/api/drafts/deck-template/parse?content=true"))).toBe(true);
  expect(screen.getByLabelText("Document title")).toHaveValue("Q3 Review");
  expect(screen.queryByRole("list", { name: "Attached draft sources" })).not.toBeInTheDocument();

  const stored = storedDraftHistory().find((item) => item.title === "Q3 Review");
  const deck = JSON.parse(stored?.content ?? "{}") as {
    theme: { fonts: { major: string } };
    slides: Array<{ layout: string; notes: string; bullets?: Array<{ level: number }>; image?: { alt: string }; left?: unknown[]; right?: unknown[] }>;
  };
  expect(deck.slides.map((slide) => slide.layout)).toEqual(["title", "title-bullets", "image-caption", "image-bullets", "two-column"]);
  expect(deck.theme.fonts.major).toBe("Georgia");
  // Every point stays on its slide, beside a picture too.
  expect(deck.slides[1].bullets).toHaveLength(10);
  expect(deck.slides[3].bullets).toHaveLength(10);
  expect(deck.slides[3].image?.alt).toBe("Site plan");
  expect(deck.slides[1].bullets?.[1].level).toBe(1);
  expect(deck.slides[1].notes).toBe("Mention the hiring freeze.");
  expect(deck.slides[2].image?.alt).toBe("Bar chart");
  expect(deck.slides[4].left).toHaveLength(1);
  expect(deck.slides[4].right).toHaveLength(1);
  // The cover's subtitle is not repeated in its notes.
  expect(deck.slides[0].notes).toBe("");
  // What could not be opened is said on screen, by slide.
  expectProblem(/Q3 Review\.pptx opened in the deck editor, but not exactly as it was\. Import note: The chart on slide 2 could not be brought in\./);
});

test("deck open rejects non-PowerPoint files without touching the deck", async () => {
  const requests = installDeckOpenFetchMock();
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();

  fireEvent.change(screen.getByLabelText("Open a presentation in the deck editor"), {
    target: { files: [new File(["text"], "notes.txt", { type: "text/plain" })] },
  });

  await waitFor(() => expectProblem(/Could not open notes\.txt/));
  expect(requests.some((url) => url.includes("deck-template"))).toBe(false);
  expect(screen.getByText("Slide 1 of 1")).toBeInTheDocument();
});

test("open in editor rejects files it cannot read and leaves the draft alone", async () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  documentBody().innerHTML = "<p>Current draft stays.</p>";
  fireEvent.input(documentBody());

  fireEvent.change(screen.getByLabelText("Open a file in the editor"), {
    target: { files: [new File(["%PDF-1.7"], "scan.pdf", { type: "application/pdf" })] },
  });

  await waitFor(() => expectProblem(/Could not open scan\.pdf/));
  expect(documentText()).toContain("Current draft stays.");
  expect(screen.queryByRole("dialog", { name: "Unsaved draft edits" })).not.toBeInTheDocument();
});

test("uploaded draft sources reach the model and strict citations tighten the request", async () => {
  const chatRequests = installChatCompletionFetchMock("# Brief\n\nA synthetic brief.");
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);

  fireEvent.change(screen.getByLabelText("Attach draft source files"), {
    target: {
      files: [
        new File(["Synthetic notes"], "notes.txt", { type: "text/plain" }),
        new File(["%PDF"], "scan.pdf", { type: "application/pdf" }),
      ],
    },
  });
  const chips = screen.getByRole("list", { name: "Attached draft sources" });
  expect(within(chips).getAllByRole("listitem")).toHaveLength(2);
  // Sending waits for uploads so no request goes out without its sources.
  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: { value: "Write a one-page brief from my notes." },
  });
  expect(screen.getByRole("button", { name: "Apply instruction" })).toBeDisabled();
  await waitFor(() => expect(within(chips).getByText("notes.txt").closest("li")).toHaveClass("is-ready"));
  await waitFor(() => expect(within(chips).getByText("scan.pdf").closest("li")).toHaveClass("is-name-only"));

  fireEvent.click(screen.getByRole("button", { name: "Assistant settings" }));
  fireEvent.click(screen.getByLabelText("Require source citations"));
  expect(screen.getByRole("button", { name: "Strict citations settings" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));
  await waitFor(() => expect(chatRequests).toHaveLength(1));
  const payload = chatRequests[0] as { attachment_ids: string[]; attachment_names: string[]; messages: Array<{ content: string }> };
  expect(payload.attachment_ids).toEqual(["upload-notes.txt", "upload-scan.pdf"]);
  expect(payload.attachment_names).toEqual(["notes.txt", "scan.pdf"]);
  expect(payload.messages[0].content).toContain("Citation requirement:");

  // Removing a chip removes it from the next request.
  fireEvent.click(within(chips).getByRole("button", { name: "Remove scan.pdf" }));
  expect(within(chips).queryByText("scan.pdf")).not.toBeInTheDocument();
});

test("a failed upload is shown on its chip and never sent", async () => {
  const chatRequests = installChatCompletionFetchMock("# Draft\n\nSynthetic.", {
    uploadError: "Attachment exceeds the 25 MB chat upload limit.",
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.change(screen.getByLabelText("Attach draft source files"), {
    target: { files: [new File(["x"], "huge.txt", { type: "text/plain" })] },
  });
  const chips = screen.getByRole("list", { name: "Attached draft sources" });
  await waitFor(() => expect(within(chips).getByText("huge.txt").closest("li")).toHaveClass("is-error"));
  expectProblem(/huge.txt could not be attached: Attachment exceeds the 25 MB/);
  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: { value: "Write a short memo." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));
  await waitFor(() => expect(chatRequests).toHaveLength(1));
  expect((chatRequests[0] as { attachment_ids: string[] }).attachment_ids).toEqual([]);
});

test("empty draft chat offers starter requests that only fill the message box", () => {
  const chatRequests = installChatCompletionFetchMock("unused");
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  expect(screen.getByText("What should we write?")).toBeInTheDocument();
  const suggestions = within(screen.getByLabelText("Suggested requests")).getAllByRole("button");
  expect(suggestions).toHaveLength(3);
  fireEvent.click(suggestions[0]);
  expect(screen.getByLabelText("Ask the document assistant")).toHaveValue(suggestions[0].textContent);
  expect(chatRequests).toHaveLength(0);
});

test("Enter sends the draft instruction and Shift+Enter keeps a new line", async () => {
  const chatRequests = installChatCompletionFetchMock("# Memo\n\nSynthetic memo.");
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  const prompt = screen.getByLabelText("Ask the document assistant");
  fireEvent.change(prompt, { target: { value: "Write a short memo." } });
  fireEvent.keyDown(prompt, { key: "Enter", shiftKey: true });
  expect(chatRequests).toHaveLength(0);
  fireEvent.keyDown(prompt, { key: "Enter" });
  await waitFor(() => expect(chatRequests).toHaveLength(1));
});

test("deck requests use the selected workspace sources", async () => {
  const chatRequests = installChatCompletionFetchMock("unused deck reply");
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Deck", exact: true }));
  fireEvent.click(screen.getByRole("button", { name: "Sources and files" }));
  fireEvent.click(screen.getByLabelText(/Litigation Playbook/));
  const prompt = screen.getByRole("textbox", { name: "Ask the deck assistant" });
  fireEvent.change(prompt, { target: { value: "Build a 3-slide briefing." } });
  fireEvent.submit(prompt.closest("form")!);
  await waitFor(() => expect(chatRequests.length).toBeGreaterThan(0));
  const ids = (chatRequests[0] as { knowledge_config_ids: string[] }).knowledge_config_ids;
  expect(ids.length).toBe(1);
});

test("connects local source files and drafting settings to the workspace state", () => {
  // Approve one non-reasoning and one reasoning-capable model so the
  // reasoning rail's disabled and enabled states are both exercised.
  const data = {
    ...sampleData,
    models: sampleData.models.map((model) =>
      model.id === "openrouter-openai-gpt-4o-mini" || model.id === "openrouter-openai-gpt-5-5"
        ? { ...model, group_ids: ["group-litigation"], tenant_restricted: true }
        : model,
    ),
  };
  render(
    <DocumentAssistantWorkspace data={data} brandName="Aperture Chat" />,
  );

  expect(screen.getByRole("button", { name: "Export" })).toBeEnabled();

  fireEvent.change(screen.getByLabelText("Attach draft source files"), {
    target: {
      files: [new File(["source"], "supplemental-log.txt", { type: "text/plain" })],
    },
  });

  expect(screen.getByRole("list", { name: "Attached draft sources" })).toHaveTextContent(
    "supplemental-log.txt",
  );
  expectRailNotice(/Attached 1 draft source/);
  fireEvent.click(screen.getByRole("button", { name: "Sources and files" }));

  expect(screen.getByLabelText(/Litigation Playbook/)).not.toBeChecked();
  fireEvent.click(screen.getByLabelText(/Litigation Playbook/));
  expect(screen.getByLabelText(/Litigation Playbook/)).toBeChecked();
  expectRailNotice(/included in this draft context/);

  fireEvent.click(screen.getByLabelText(/Litigation Playbook/));
  expect(screen.getByLabelText(/Litigation Playbook/)).not.toBeChecked();
  expectRailNotice(/removed from this draft context/);

  fireEvent.click(screen.getByRole("button", { name: "Assistant settings" }));
  const agentSelector = screen.getByLabelText("Drafting agent");
  expect(agentSelector).toHaveValue("agent-client-update");

  fireEvent.change(agentSelector, {
    target: { value: "openrouter-openai-gpt-4o-mini" },
  });
  expect(
    screen.getByText(/OpenRouter: openai\/gpt-4o-mini selected for drafting/),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Require source citations")).not.toBeChecked();

  // The Fast, Balanced, and Smart rail replaced the retired approval toggle.
  // It stays honestly disabled while a non-reasoning model is selected.
  const lockedRail = screen.getByRole("radiogroup", { name: "Model reasoning level" });
  expect(within(lockedRail).getByRole("radio", { name: "Smart" })).toBeDisabled();
  expect(screen.getByRole("group", { name: "Reasoning level" })).toHaveTextContent(
    "does not support reasoning levels",
  );

  fireEvent.change(agentSelector, {
    target: { value: "openrouter-openai-gpt-5-5" },
  });
  const rail = screen.getByRole("radiogroup", { name: "Model reasoning level" });
  expect(within(rail).getByRole("radio", { name: "Smart" })).toBeEnabled();
  fireEvent.click(within(rail).getByRole("radio", { name: "Smart" }));
  expect(within(rail).getByRole("radio", { name: "Smart" })).toBeChecked();
  expect(screen.getByRole("button", { name: "Export" })).toBeEnabled();
});

// Drafts names the same three stops as chat, and each reaches the model as
// the same effort: Fast travels as "minimal" (the API sends it on as "low"),
// Balanced as "medium", and Smart as "high".
test.each([
  ["Fast", "Quicker answers, less time thinking.", "minimal"],
  ["Balanced", "A middle ground between speed and depth.", "medium"],
  ["Smart", "Takes longer and thinks it through.", "high"],
])("the %s reasoning stop in Drafts settings reaches the drafting request", async (stop, help, effort) => {
  const chatRequests = installChatCompletionFetchMock(providerPagedDraft("Reasoning Memo", 1, "Reasoning memo"));
  render(<DocumentAssistantWorkspace data={dataWithApprovedDraftModel("openrouter-openai-gpt-5-5")} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Assistant settings" }));
  fireEvent.change(screen.getByLabelText("Drafting agent"), { target: { value: "openrouter-openai-gpt-5-5" } });
  const rail = screen.getByRole("radiogroup", { name: "Model reasoning level" });
  fireEvent.click(within(rail).getByRole("radio", { name: stop }));
  expect(within(rail).getByRole("radio", { name: stop })).toBeChecked();
  expect(screen.getByRole("group", { name: "Reasoning level" })).toHaveTextContent(help);

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), {
    target: { value: "Write a one page memo." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));
  await waitFor(() => expect(chatRequests.length).toBeGreaterThan(0));
  expect((chatRequests[0] as { reasoning_effort: string | null }).reasoning_effort).toBe(effort);
});

// ---------------------------------------------------------------------------
// Server-first draft persistence
// ---------------------------------------------------------------------------

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function offlineResponse() {
  return jsonResponse({ error: "offline" }, 503);
}

function serverDraftSnapshot(id: string, title: string, content: string, revision: number) {
  const now = "2026-07-20T12:00:00Z";
  return {
    document: {
      id,
      tenant_id: "tenant-example",
      owner_user_id: "user-admin",
      matter_id: null,
      title,
      current_revision: revision,
      created_at: now,
      updated_at: now,
    },
    revision: {
      draft_id: id,
      tenant_id: "tenant-example",
      owner_user_id: "user-admin",
      revision,
      title,
      content,
      content_sha256: "0".repeat(64),
      sanitizer_version: "sanitized-html-v1",
      created_at: now,
    },
  };
}

type DraftsApiCall = {
  method: string;
  url: string;
  body: Record<string, unknown> | null;
};

function installDraftsApiFetchMock(handlers: {
  list?: () => Response | Promise<Response>;
  create?: (body: Record<string, unknown>) => Response | Promise<Response>;
  update?: (draftId: string, body: Record<string, unknown>) => Response | Promise<Response>;
  get?: (draftId: string) => Response | Promise<Response>;
}) {
  const calls: DraftsApiCall[] = [];
  const fetchMock = globalThis.fetch as unknown as {
    mockImplementation: (implementation: typeof fetch) => void;
  };
  fetchMock.mockImplementation(async (input, init) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    const draftsMatch = url.match(/\/api\/drafts(?:\/([^/?]+))?(?:\?.*)?$/);
    if (draftsMatch) {
      calls.push({ method, url, body });
      const draftId = draftsMatch[1] ? decodeURIComponent(draftsMatch[1]) : null;
      if (!draftId && method === "GET") return handlers.list?.() ?? jsonResponse([]);
      if (!draftId && method === "POST") {
        return handlers.create?.(body ?? {}) ?? offlineResponse();
      }
      if (draftId && method === "PUT") {
        return handlers.update?.(draftId, body ?? {}) ?? offlineResponse();
      }
      if (draftId && method === "GET") return handlers.get?.(draftId) ?? offlineResponse();
    }
    return offlineResponse();
  });
  return calls;
}

/** The one save status, beside Insert at the end of the formatting toolbar. */
function serverSaveIndicator() {
  return screen.getByRole("status", { name: "Save status" });
}

test("the formatting toolbar holds the only save status, which says Saving… until the server confirms", async () => {
  let resolveCreate!: (response: Response) => void;
  installDraftsApiFetchMock({ create: () => new Promise<Response>((resolve) => { resolveCreate = resolve; }) });
  render(<DocumentAssistantWorkspace data={sampleData} />);
  documentBody().innerHTML = "<p>Quarterly plan.</p>";
  fireEvent.input(documentBody());
  expect(serverSaveIndicator()).toHaveTextContent("Editing");

  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Saving…"));
  expect(serverSaveIndicator()).not.toHaveTextContent(/\bSaved\b/);
  expect(screen.getAllByRole("status", { name: /save/i })).toHaveLength(1);
  expect(within(screen.getByLabelText("Document formatting")).getByRole("status", { name: "Save status" }))
    .toBe(serverSaveIndicator());

  await act(async () => {
    resolveCreate(jsonResponse(serverDraftSnapshot("draft-one", "Untitled Draft", "<p>Quarterly plan.</p>", 1), 201));
  });
  await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Saved"));
  expect(within(serverSaveIndicator()).getByRole("button", { name: "Saved" }))
    .toHaveAttribute("data-tooltip", expect.stringContaining("Saved to your account (revision 1)"));
});

test("the save status still shows and hides the AI edit highlights", () => {
  render(<DocumentAssistantWorkspace data={sampleData} />);
  const toggle = within(serverSaveIndicator()).getByRole("button", { name: "Saved" });
  expect(toggle).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-pressed", "true");
  expect(documentBody().closest(".show-edits")).not.toBeNull();
});

test("queued saves retain their document identity when another draft opens before the response", async () => {
  let resolveFirst!: (response: Response) => void;
  const firstSave = new Promise<Response>((resolve) => { resolveFirst = resolve; });
  const draftB = serverDraftSnapshot("draft-B", "Draft B", "<p>Original B.</p>", 1);
  let creates = 0;
  const calls = installDraftsApiFetchMock({
    list: () => jsonResponse([draftB.document]),
    get: () => jsonResponse(draftB),
    create: () => { creates += 1; return firstSave; },
    update: (id, body) => jsonResponse(serverDraftSnapshot(id, String(body.title), String(body.content), Number(body.expected_revision) + 1)),
  });
  render(<DocumentAssistantWorkspace data={sampleData} />);
  documentBody().innerHTML = "<p>First draft A.</p>";
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(creates).toBe(1));
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Draft B/ }));
  await waitFor(() => expect(documentText()).toContain("Original B."));
  documentBody().innerHTML = "<p>Updated B.</p>";
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await act(async () => { resolveFirst(jsonResponse(serverDraftSnapshot("draft-A", "Untitled Draft", "<p>First draft A.</p>", 1), 201)); });
  await waitFor(() => expect(calls.filter((call) => call.method === "PUT")).toHaveLength(1));
  expect(calls.find((call) => call.method === "PUT")).toMatchObject({
    url: expect.stringContaining("/api/drafts/draft-B"),
    body: { expected_revision: 1, content: "<p>Updated B.</p>" },
  });
  expect(documentText()).toContain("Updated B.");
  await waitFor(() => expect(storedDraftHistory().find((item) => item.serverId === "draft-A")?.content).toContain("First draft A."));
  expect(storedDraftHistory().find((item) => item.serverId === "draft-B")?.content).toContain("Updated B.");
});

test("an earlier save acknowledgement never replaces a newer queued local version", async () => {
  let resolveFirst!: (response: Response) => void;
  const firstSave = new Promise<Response>((resolve) => { resolveFirst = resolve; });
  const calls = installDraftsApiFetchMock({ create: () => firstSave, update: () => offlineResponse() });
  render(<DocumentAssistantWorkspace data={sampleData} />);
  documentBody().innerHTML = "<p>Earlier snapshot.</p>";
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
  documentBody().innerHTML = "<p>Latest pending work.</p>";
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await act(async () => { resolveFirst(jsonResponse(serverDraftSnapshot("queued-1", "Untitled Draft", "<p>Earlier snapshot.</p>", 1), 201)); });
  await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Local only"));
  expect(storedDraftHistory()).toHaveLength(1);
  expect(storedDraftHistory()[0]).toMatchObject({ serverId: "queued-1", serverRevision: 1, content: "<p>Latest pending work.</p>", serverSavePending: true });
  expect(calls.find((call) => call.method === "PUT")?.body).toMatchObject({ expected_revision: 1, content: "<p>Latest pending work.</p>" });
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  expect(draftHistoryPanel()).toHaveTextContent("Local changes");
});

test("a background save after unmount preserves drafts saved by the new workspace", async () => {
  let resolveFirst!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { resolveFirst = resolve; });
  let creates = 0;
  installDraftsApiFetchMock({ create: () => { creates += 1; return creates === 1 ? pending : offlineResponse(); } });
  const first = render(<DocumentAssistantWorkspace data={sampleData} />);
  documentBody().innerHTML = "<p>Background first draft.</p>";
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(creates).toBe(1));
  first.unmount();
  render(<DocumentAssistantWorkspace data={sampleData} />);
  documentBody().innerHTML = "<p>New workspace draft.</p>";
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Local only"));
  await act(async () => { resolveFirst(jsonResponse(serverDraftSnapshot("background-first", "Untitled Draft", "<p>Background first draft.</p>", 1), 201)); });
  await waitFor(() => expect(storedDraftHistory().some((item) => item.serverId === "background-first")).toBe(true));
  expect(storedDraftHistory()).toHaveLength(2);
  expect(storedDraftHistory().some((item) => item.content?.includes("New workspace draft."))).toBe(true);
});

test("reopening a draft during its first save joins the same queue across workspace mounts", async () => {
  let resolveFirst!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { resolveFirst = resolve; });
  const calls = installDraftsApiFetchMock({ create: () => pending, update: () => offlineResponse() });
  const first = render(<DocumentAssistantWorkspace data={sampleData} />);
  documentBody().innerHTML = "<p>Original pending body.</p>";
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
  first.unmount();
  render(<DocumentAssistantWorkspace data={sampleData} />);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Untitled Draft/ }));
  documentBody().innerHTML = "<p>Newer reopened edits.</p>";
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
  await act(async () => { resolveFirst(jsonResponse(serverDraftSnapshot("same-pending", "Untitled Draft", "<p>Original pending body.</p>", 1), 201)); });
  await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
  expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
  expect(calls.find((call) => call.method === "PUT")?.body).toMatchObject({ expected_revision: 1, content: "<p>Newer reopened edits.</p>" });
  expect(storedDraftHistory()).toHaveLength(1);
  expect(storedDraftHistory()[0]).toMatchObject({ content: "<p>Newer reopened edits.</p>", serverSavePending: true });
});

test("a delayed acknowledgement preserves unsent edits written by another browser tab", async () => {
  let resolveSave!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { resolveSave = resolve; });
  const calls = installDraftsApiFetchMock({ create: () => pending });
  render(<DocumentAssistantWorkspace data={sampleData} />);
  documentBody().innerHTML = "<p>This tab's saved content.</p>";
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
  const otherTabDraft = {
    ...storedDraftHistory()[0],
    content: "<p>Other tab's unsent content.</p>",
    serverSavePending: true,
    cacheWriterId: "different-browser-tab",
  };
  window.localStorage.setItem(SCOPED_DRAFT_CACHE_KEY, JSON.stringify([otherTabDraft]));
  await act(async () => { resolveSave(jsonResponse(serverDraftSnapshot("cross-tab-save", "Untitled Draft", "<p>This tab's saved content.</p>", 1), 201)); });
  await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Saved"));
  expect(storedDraftHistory()[0]).toMatchObject({ content: "<p>Other tab's unsent content.</p>", serverSavePending: true });
});

test("a rename-only edit can be saved and survives reopening without duplicate history entries", async () => {
  const calls = installDraftsApiFetchMock({
    create: (body) => jsonResponse(serverDraftSnapshot("rename-1", String(body.title), String(body.content), 1), 201),
    update: (id, body) => jsonResponse(serverDraftSnapshot(id, String(body.title), String(body.content), Number(body.expected_revision) + 1)),
  });
  const view = render(<DocumentAssistantWorkspace data={sampleData} />);
  documentBody().innerHTML = "<p>Keep this body unchanged.</p>";
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Saved"));
  fireEvent.change(screen.getByRole("textbox", { name: "Document title" }), { target: { value: "Renamed memo" } });
  expect(screen.getByRole("button", { name: "Save version" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
  await waitFor(() => expect(storedDraftHistory()[0]?.title).toBe("Renamed memo"));
  expect(storedDraftHistory()).toHaveLength(1);
  view.unmount();
  render(<DocumentAssistantWorkspace data={sampleData} />);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Renamed memo/ }));
  expect(screen.getByRole("textbox", { name: "Document title" })).toHaveValue("Renamed memo");
  expect(documentText()).toContain("Keep this body unchanged.");
});

test("independent same-title drafts retain both local copies", async () => {
  installDraftsApiFetchMock({});
  const first = render(<DocumentAssistantWorkspace data={sampleData} />);
  documentBody().innerHTML = "<p>First unique memo.</p>";
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Local only"));
  first.unmount();
  render(<DocumentAssistantWorkspace data={sampleData} />);
  documentBody().innerHTML = "<p>Second unique memo.</p>";
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Local only"));
  expect(storedDraftHistory()).toHaveLength(2);
  expect(new Set(storedDraftHistory().map((item) => item.id)).size).toBe(2);
  expect(storedDraftHistory().map((item) => item.content).join(" ")).toContain("First unique memo.");
  expect(storedDraftHistory().map((item) => item.content).join(" ")).toContain("Second unique memo.");
});

test("a same-title document and deck keep separate history copies", async () => {
  installDraftsApiFetchMock({});
  render(<DocumentAssistantWorkspace data={sampleData} />);
  documentBody().innerHTML = "<h1>Original document</h1><p>Keep the document copy.</p>";
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Local only"));
  switchToDeckMode();
  fireEvent.click(screen.getByRole("button", { name: "Convert into slides" }));
  const entries = storedDraftHistory();
  expect(entries).toHaveLength(2);
  expect(new Set(entries.map((item) => item.id)).size).toBe(2);
  expect(entries.every((item) => item.title === "Untitled Draft")).toBe(true);
  expect(entries.some((item) => item.content?.startsWith("{"))).toBe(true);
  expect(entries.some((item) => item.content?.includes("<p>Keep the document copy.</p>"))).toBe(true);
});

test("storage and network failures report Not saved and retain content for retry", async () => {
  let online = false;
  installDraftsApiFetchMock({
    create: (body) => online
      ? jsonResponse(serverDraftSnapshot("retry-storage", String(body.title), String(body.content), 1), 201)
      : offlineResponse(),
  });
  render(<DocumentAssistantWorkspace data={sampleData} />);
  const storageWrite = vi.spyOn(window.localStorage, "setItem").mockImplementation(() => { throw new DOMException("Storage full", "QuotaExceededError"); });
  try {
    documentBody().innerHTML = "<p>This is the only remaining copy.</p>";
    fireEvent.input(documentBody());
    fireEvent.click(screen.getByRole("button", { name: "Save version" }));
    await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Not saved"));
    expect(serverSaveIndicator()).toHaveTextContent("browser storage could not keep a copy");
    expect(serverSaveIndicator()).not.toHaveTextContent("kept on this device");
    expect(storedDraftHistory()).toHaveLength(0);
    expect(documentText()).toContain("This is the only remaining copy.");
    online = true;
    storageWrite.mockRestore();
    fireEvent.click(within(serverSaveIndicator()).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Saved"));
    expect(storedDraftHistory()[0]?.content).toContain("This is the only remaining copy.");
  } finally {
    storageWrite.mockRestore();
  }
});

test("unsaved history navigation can be cancelled or preserve a recovery copy before restoring", async () => {
  const saved = serverDraftSnapshot("restore-target", "Saved target", "<p>Target body.</p>", 1);
  installDraftsApiFetchMock({ list: () => jsonResponse([saved.document]), get: () => jsonResponse(saved) });
  render(<DocumentAssistantWorkspace data={sampleData} />);
  documentBody().innerHTML = "<p>Unsaved work worth keeping.</p>";
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Saved target/ }));
  const dialog = await screen.findByRole("dialog", { name: "Unsaved draft edits" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));
  expect(documentText()).toContain("Unsaved work worth keeping.");
  expect(screen.queryByRole("dialog", { name: "Unsaved draft edits" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Restore Saved target/ }));
  fireEvent.click(within(await screen.findByRole("dialog", { name: "Unsaved draft edits" })).getByRole("button", { name: "Save copy and continue" }));
  expect(documentText()).toContain("Target body.");
  expect(storedDraftHistory().find((item) => item.title?.includes("unsaved copy"))?.content).toContain("Unsaved work worth keeping.");
});

test("restoring a prior version requires explicit discard and Escape keeps the edits", async () => {
  installDraftsApiFetchMock({});
  render(<DocumentAssistantWorkspace data={sampleData} />);
  documentBody().innerHTML = "<p>First saved version.</p>";
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Local only"));
  documentBody().innerHTML = "<p>Unsaved replacement.</p>";
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(screen.getByRole("button", { name: /Version 1/ }));
  expect(screen.getByRole("dialog", { name: "Unsaved draft edits" })).toBeInTheDocument();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(documentText()).toContain("Unsaved replacement.");
  fireEvent.click(screen.getByRole("button", { name: /Version 1/ }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Unsaved draft edits" })).getByRole("button", { name: "Discard and continue" }));
  expect(documentText()).not.toContain("Unsaved replacement.");
  expect(screen.getByText(/Version 1 restored in the editor/)).toBeInTheDocument();
});

test("a failed recovery checkpoint keeps the current edits until explicit discard", async () => {
  installDraftsApiFetchMock({});
  render(<DocumentAssistantWorkspace data={sampleData} />);
  documentBody().innerHTML = "<p>Saved body.</p>";
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Local only"));
  documentBody().innerHTML = "<p>Cannot lose this.</p>";
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(screen.getByRole("button", { name: /Version 1/ }));
  const storageWrite = vi.spyOn(window.localStorage, "setItem").mockImplementation(() => { throw new Error("Storage unavailable"); });
  try {
    fireEvent.click(within(screen.getByRole("dialog", { name: "Unsaved draft edits" })).getByRole("button", { name: "Save copy and continue" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Browser storage could not keep a recovery copy");
    expect(documentText()).toContain("Cannot lose this.");
    fireEvent.click(within(screen.getByRole("dialog", { name: "Unsaved draft edits" })).getByRole("button", { name: "Keep editing" }));
    expect(documentText()).toContain("Cannot lose this.");
  } finally {
    storageWrite.mockRestore();
  }
});

test("a manual save persists to the server first and only then reports Saved", async () => {
  const calls = installDraftsApiFetchMock({
    create: (body) =>
      jsonResponse(
        serverDraftSnapshot("draft-srv-1", String(body.title), String(body.content), 1),
        201,
      ),
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);

  const editor = documentBody();
  editor.innerHTML = "<p>Server persisted note.</p>";
  fireEvent.input(editor);
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));

  await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Saved"));
  const createCall = calls.find((call) => call.method === "POST");
  expect(createCall?.body).toMatchObject({
    title: "Untitled Draft",
    content: expect.stringContaining("Server persisted note."),
  });
  // The workspace never sends matter_id, so an existing server-side matter
  // assignment is always preserved (explicit null is the only way to clear).
  expect(createCall && createCall.body && "matter_id" in createCall.body).toBe(false);

  // The working cache lives under the tenant+user scoped key with the
  // server-assigned id, and the legacy unscoped key stays untouched.
  expect(storedDraftHistory()[0]).toMatchObject({ serverId: "draft-srv-1", serverRevision: 1 });
  expect(window.localStorage.getItem(LEGACY_DOCUMENT_HISTORY_STORAGE_KEY)).toBeNull();
});

test("a failed server save reports Local only, keeps the scoped cache, and can retry", async () => {
  let failCreates = true;
  installDraftsApiFetchMock({
    create: (body) =>
      failCreates
        ? offlineResponse()
        : jsonResponse(
            serverDraftSnapshot("draft-srv-2", String(body.title), String(body.content), 1),
            201,
          ),
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);

  const editor = documentBody();
  editor.innerHTML = "<p>Keep me local.</p>";
  fireEvent.input(editor);
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));

  await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Local only"));
  expect(serverSaveIndicator()).not.toHaveTextContent(/\bSaved\b/);
  expect(within(serverSaveIndicator()).getByRole("button", { name: "Local only" }))
    .toHaveAttribute("data-tooltip", expect.stringContaining("Server save failed"));
  // The local cache retains the content even though the server rejected it.
  expect(storedDraftHistory()[0]).toMatchObject({
    content: expect.stringContaining("Keep me local."),
  });
  expect(storedDraftHistory()[0].serverId ?? null).toBeNull();

  failCreates = false;
  fireEvent.click(within(serverSaveIndicator()).getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Saved"));
  expect(storedDraftHistory()[0]).toMatchObject({ serverId: "draft-srv-2", serverRevision: 1 });
});

test("a draft whose title is past the server limit still saves, under a shortened account title", async () => {
  const longTitle = `Napoleon and Make Sure to Include Pictures ${"of His Most Famous Battles ".repeat(12)}`.trim();
  expect(longTitle.length).toBeGreaterThan(240);
  window.localStorage.setItem(SCOPED_DRAFT_CACHE_KEY, JSON.stringify([{
    id: "pending-long-title", title: longTitle, content: "<p>Napoleon notes.</p>",
    summary: "Local changes", sourceLabel: "Local draft", updatedAt: new Date().toISOString(),
    status: "complete", serverSavePending: true,
  }]));
  // The server rejects titles past 240 characters with a 422, as the API does.
  const calls = installDraftsApiFetchMock({
    create: (body) =>
      String(body.title).length > 240
        ? jsonResponse({ detail: [{ type: "string_too_long", loc: ["body", "title"] }] }, 422)
        : jsonResponse(serverDraftSnapshot("draft-long", String(body.title), String(body.content), 1), 201),
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);

  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Napoleon and Make Sure/ }));
  await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Local only"));
  fireEvent.click(within(serverSaveIndicator()).getByRole("button", { name: "Retry" }));

  await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Saved"));
  const posts = calls.filter((call) => call.method === "POST");
  expect(posts).toHaveLength(1);
  const sentTitle = String(posts[0].body?.title);
  expect(Array.from(sentTitle).length).toBeLessThanOrEqual(240);
  expect(sentTitle).toMatch(/^Napoleon and Make Sure to Include Pictures of His .+…$/);
  expect(storedDraftHistory().find((item) => item.id === "pending-long-title")).toMatchObject({
    serverId: "draft-long",
    serverRevision: 1,
  });
});

test("a concurrent server change surfaces as an explicit conflict, never a silent overwrite", async () => {
  window.localStorage.setItem(
    SCOPED_DRAFT_CACHE_KEY,
    JSON.stringify([
      {
        id: "server-draft-srv-9",
        title: "Bound Draft",
        summary: "Saved earlier",
        sourceLabel: "Account draft",
        content: "<p>Cached copy.</p>",
        updatedAt: "2026-07-19T10:00:00Z",
        status: "complete",
        serverId: "draft-srv-9",
        serverRevision: 3,
        serverContentStale: false,
      },
    ]),
  );
  const calls = installDraftsApiFetchMock({
    list: () =>
      jsonResponse([serverDraftSnapshot("draft-srv-9", "Bound Draft", "<p>Cached copy.</p>", 3).document]),
    update: () =>
      jsonResponse({ detail: "The draft changed before this update completed." }, 409),
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);

  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Bound Draft/ }));
  await waitFor(() => expect(documentText()).toContain("Cached copy."));

  const editor = documentBody();
  editor.innerHTML = "<p>Cached copy.</p><p>Local edit.</p>";
  fireEvent.input(editor);
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));

  await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Draft changed elsewhere"));
  expect(
    within(serverSaveIndicator()).getByRole("button", { name: "Reload server copy" }),
  ).toBeInTheDocument();
  const putCall = calls.find((call) => call.method === "PUT");
  expect(putCall?.body).toMatchObject({ expected_revision: 3 });
  expect(putCall && putCall.body && "matter_id" in putCall.body).toBe(false);
  // Nothing was overwritten: the local edit is still in the editor.
  expect(documentText()).toContain("Local edit.");
});

test("conflict reload leaves local edits intact when their recovery copy cannot be stored", async () => {
  const server = serverDraftSnapshot("conflict-recovery", "Conflict recovery", "<p>Server original.</p>", 1);
  installDraftsApiFetchMock({
    list: () => jsonResponse([server.document]),
    get: () => jsonResponse(server),
    update: () => jsonResponse({ detail: "Changed elsewhere." }, 409),
  });
  render(<DocumentAssistantWorkspace data={sampleData} />);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Conflict recovery/ }));
  await waitFor(() => expect(documentText()).toContain("Server original."));
  documentBody().innerHTML = "<p>Local conflict edits.</p>";
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Draft changed elsewhere"));
  const storageWrite = vi.spyOn(window.localStorage, "setItem").mockImplementation(() => { throw new Error("Storage full"); });
  try {
    fireEvent.click(within(serverSaveIndicator()).getByRole("button", { name: "Reload server copy" }));
    await waitFor(() =>
      expect(within(serverSaveIndicator()).getByRole("button", { name: "Draft changed elsewhere" }))
        .toHaveAttribute("data-tooltip", expect.stringContaining("could not preserve your local edits")),
    );
    expect(documentText()).toContain("Local conflict edits.");
    expect(documentText()).not.toContain("Server original.");
  } finally {
    storageWrite.mockRestore();
  }
});

test("legacy unscoped drafts stay quarantined until an explicit confirmed import", async () => {
  window.localStorage.setItem(
    LEGACY_DOCUMENT_HISTORY_STORAGE_KEY,
    JSON.stringify([
      {
        id: "legacy-memo",
        title: "Legacy Memo",
        summary: "Saved before account scoping",
        sourceLabel: "No selected workspace source",
        content: "<p>Legacy content.</p>",
        updatedAt: "2026-01-05T10:00:00Z",
      },
    ]),
  );
  const calls = installDraftsApiFetchMock({
    create: (body) =>
      jsonResponse(
        serverDraftSnapshot("draft-srv-7", String(body.title), String(body.content), 1),
        201,
      ),
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);

  // Wait for the mount-time server list load; nothing may auto-upload.
  await waitFor(() => expect(calls.some((call) => call.method === "GET")).toBe(true));
  expect(calls.some((call) => call.method === "POST")).toBe(false);
  // Legacy entries never leak into the account-scoped history list.
  expect(storedDraftHistory().some((entry) => entry.id === "legacy-memo")).toBe(false);

  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  const legacySection = screen.getByLabelText("Legacy local drafts");
  expect(legacySection).toHaveTextContent("Legacy Memo");
  expect(legacySection).toHaveTextContent(/never uploaded unless you explicitly import/);

  fireEvent.click(
    within(legacySection).getByRole("button", { name: "Import Legacy Memo to my account" }),
  );
  // The first click only reveals the scoped confirmation; still no upload.
  expect(calls.some((call) => call.method === "POST")).toBe(false);
  expect(legacySection).toHaveTextContent("alex.morgan@example.com");

  fireEvent.click(within(legacySection).getByRole("button", { name: "Confirm import" }));
  await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
  await waitFor(() =>
    expect(storedDraftHistory().some((entry) => entry.serverId === "draft-srv-7")).toBe(true),
  );
  // The imported entry leaves the legacy quarantine; nothing else was migrated.
  expect(window.localStorage.getItem(LEGACY_DOCUMENT_HISTORY_STORAGE_KEY)).toBeNull();
});

test("restores cached draft HTML only through the sanitizer", async () => {
  window.localStorage.setItem(
    SCOPED_DRAFT_CACHE_KEY,
    JSON.stringify([
      {
        id: "cached-hostile",
        title: "Cached Draft",
        summary: "Cached copy",
        sourceLabel: "No selected workspace source",
        content:
          '<p>Safe body.</p><script>window.__draftPwned = true;</script>' +
          '<p onclick="window.__draftPwned = true">Click</p>' +
          '<img src="https://example.com/x.png" onerror="window.__draftPwned = true">',
        updatedAt: "2026-07-19T10:00:00Z",
        status: "complete",
      },
    ]),
  );
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);

  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(screen.getByRole("button", { name: /Restore Cached Draft/ }));

  await waitFor(() => expect(documentText()).toContain("Safe body."));
  const editorHtml = documentBody().innerHTML;
  expect(editorHtml).not.toContain("<script");
  expect(editorHtml).not.toContain("onerror");
  expect(editorHtml).not.toContain("onclick");
  expect((window as { __draftPwned?: boolean }).__draftPwned).toBeUndefined();
});

test("server draft content is sanitized before entering the editor", async () => {
  const hostileServerHtml =
    '<p>Server body.</p><img src="https://example.com/y.png" onerror="window.__srvPwned = true">';
  installDraftsApiFetchMock({
    list: () =>
      jsonResponse([serverDraftSnapshot("draft-srv-5", "Server Stored Draft", hostileServerHtml, 2).document]),
    get: () => jsonResponse(serverDraftSnapshot("draft-srv-5", "Server Stored Draft", hostileServerHtml, 2)),
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);

  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Server Stored Draft/ }));

  await waitFor(() => expect(documentText()).toContain("Server body."));
  expect(documentBody().innerHTML).not.toContain("onerror");
  expect((window as { __srvPwned?: boolean }).__srvPwned).toBeUndefined();
});

test("strikethrough, highlight, and font size apply real inline formatting", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  const editor = documentBody();
  editor.innerHTML = "<p>Formatting target text.</p>";
  fireEvent.input(editor);

  selectEditorText("Formatting");
  openDocumentTools("Text");
  fireEvent.click(screen.getByRole("button", { name: "Strikethrough" }));
  expect(editor.innerHTML).toContain("<s>Formatting</s>");

  selectEditorText("target");
  openDocumentTools("Text");
  fireEvent.click(screen.getByRole("button", { name: "Highlight in amber" }));
  expect(editor.innerHTML).toMatch(/background-color:\s*(#fde68a|rgb\(253,\s*230,\s*138\))/);

  selectEditorText("text");
  // Sizes are labeled in Word points; 24pt renders as its preview-px twin.
  openDocumentTools("Text");
  fireEvent.change(screen.getByLabelText("Text size"), { target: { value: "24" } });
  expect(editor.innerHTML).toContain("font-size: 35.4px");

  selectEditorText("text");
  openDocumentTools("Text");
  fireEvent.change(screen.getByLabelText("Text font"), { target: { value: "georgia" } });
  expect(editor.innerHTML).toMatch(/font-family:\s*georgia/i);

  // Default resets the override instead of stacking another span.
  selectEditorText("text");
  openDocumentTools("Text");
  fireEvent.change(screen.getByLabelText("Text font"), { target: { value: "default" } });
  expect(editor.innerHTML).not.toMatch(/font-family/i);
});

test("deck toolbar font and size selects restyle the highlighted slide text", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="S.F. Steward" />);
  switchToDeckMode();
  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Title + bullets" }));

  const bullets = document.querySelector("[data-deck-block].is-bullets") as HTMLElement;
  bullets.innerHTML = "<ul><li>Growth targets by region</li></ul>";
  fireEvent.input(bullets);
  const textNode = bullets.querySelector("li")!.firstChild!;
  const range = document.createRange();
  range.setStart(textNode, 0);
  range.setEnd(textNode, textNode.textContent!.length);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);

  openDocumentTools("Text");
  fireEvent.change(screen.getByLabelText("Slide text size"), { target: { value: "28" } });
  expect(bullets.innerHTML).toContain("font-size: 28px");

  const li = bullets.querySelector("li")!;
  const sizedText = li.firstChild!;
  const range2 = document.createRange();
  range2.selectNodeContents(li);
  selection.removeAllRanges();
  selection.addRange(range2);
  void sizedText;
  openDocumentTools("Text");
  fireEvent.change(screen.getByLabelText("Slide text font"), { target: { value: "times" } });
  expect(bullets.innerHTML).toMatch(/font-family:\s*(&quot;|['"])?times new roman/i);
});

test("paragraph alignment writes a real text-align the exports understand", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  const editor = documentBody();
  editor.innerHTML = "<p>Centered summary line.</p>";
  fireEvent.input(editor);

  placeEditorCaretAtTextStart("Centered");
  openDocumentTools("Paragraph");
  fireEvent.click(screen.getByRole("button", { name: "Align center" }));
  expect(editor.innerHTML).toContain('text-align: center');
  expect(screen.getByRole("button", { name: "Align center" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  openDocumentTools("Paragraph");
  fireEvent.click(screen.getByRole("button", { name: "Align left" }));
  expect(editor.innerHTML).not.toContain("text-align");
});

test("the link tool applies a validated web address to highlighted text", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  const editor = documentBody();
  editor.innerHTML = "<p>Read the annual report today.</p>";
  fireEvent.input(editor);

  selectEditorText("annual report");
  fireEvent.click(screen.getByRole("button", { name: "Insert content" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Link" }));
  const dialog = screen.getByRole("dialog", { name: "Link editor" });
  const input = within(dialog).getByLabelText("Link address");

  fireEvent.change(input, { target: { value: "not a real url" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Apply link" }));
  expect(within(dialog).getByRole("alert")).toHaveTextContent(/web address/i);
  expect(editor.innerHTML).not.toContain("<a");

  fireEvent.change(input, { target: { value: "example.com/annual-report" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Apply link" }));
  expect(editor.innerHTML).toContain('href="https://example.com/annual-report"');
  expect(screen.queryByRole("dialog", { name: "Link editor" })).not.toBeInTheDocument();
});

test("the link tool asks for a highlight instead of inventing a target", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  const editor = documentBody();
  editor.innerHTML = "<p>Nothing selected here.</p>";
  fireEvent.input(editor);
  window.getSelection()?.removeAllRanges();

  fireEvent.click(screen.getByRole("button", { name: "Insert content" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Link" }));
  expect(
    screen.getByText("Highlight the text you want to link, then choose Link again."),
  ).toBeInTheDocument();
  expect(editor.innerHTML).not.toContain("<a");
});

test("word count reports the live document length", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  expect(screen.getByText("0 words")).toBeInTheDocument();

  const editor = documentBody();
  editor.innerHTML = "<p>Five short words appear here.</p>";
  fireEvent.input(editor);
  expect(screen.getByText("5 words")).toBeInTheDocument();
});

function switchToDeckMode() {
  fireEvent.click(screen.getByRole("button", { name: "Deck" }));
}

test("mode switch starts a blank deck when the document is empty", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();

  expect(screen.getByRole("button", { name: "Deck" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("Blank deck started. Add slides from the filmstrip.")).toBeInTheDocument();
  expect(screen.getByText("Slide 1 of 1")).toBeInTheDocument();
  // Deck export menu is honest: PowerPoint + Markdown outline, no Word/print.
  fireEvent.click(screen.getByRole("button", { name: "Export" }));
  expect(screen.getByText("PowerPoint deck")).toBeInTheDocument();
  expect(screen.getByText("Markdown outline")).toBeInTheDocument();
  expect(screen.queryByText("Word document")).not.toBeInTheDocument();
  expect(screen.queryByText("PDF document")).not.toBeInTheDocument();
  expect(screen.queryByText("Print")).not.toBeInTheDocument();
});

test("the mobile assistant drawer traps keyboard focus and makes closed controls inert", () => {
  const previousWidth = window.innerWidth;
  window.innerWidth = 391;
  const view = render(<DocumentAssistantWorkspace data={sampleData} />);
  try {
    const rail = screen.getByLabelText("Assistant workflow");
    const editor = documentBody().closest("main")!;
    expect(rail).toHaveAttribute("inert");
    expect(rail).toHaveAttribute("aria-hidden", "true");
    expect(editor).not.toHaveAttribute("inert");
    const trigger = screen.getByRole("button", { name: "Open the document assistant" });
    trigger.focus();
    fireEvent.click(trigger);
    expect(rail).not.toHaveAttribute("inert");
    expect(rail).toHaveAttribute("aria-modal", "true");
    expect(editor).toHaveAttribute("inert");
    const first = within(rail).getByRole("button", { name: "Back to chat" });
    expect(first).toHaveFocus();
    fireEvent.change(within(rail).getByRole("textbox", { name: "Ask the document assistant" }), { target: { value: "Draft a memo" } });
    const send = within(rail).getByRole("button", { name: "Apply instruction" });
    send.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(first).toHaveFocus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(send).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(rail).toHaveAttribute("inert");
    expect(editor).not.toHaveAttribute("inert");
    expect(trigger).toHaveFocus();
  } finally {
    view.unmount();
    window.innerWidth = previousWidth;
  }
});

test("Escape closes an unsaved-edits dialog without also closing its mobile assistant drawer", () => {
  const previousWidth = window.innerWidth;
  window.innerWidth = 391;
  const onClose = vi.fn();
  const view = render(<DocumentAssistantWorkspace data={sampleData} onCloseDraft={onClose} />);
  try {
    documentBody().innerHTML = "<p>Keep my unsaved mobile draft.</p>";
    fireEvent.input(documentBody());
    fireEvent.click(screen.getByRole("button", { name: "Open the document assistant" }));
    const rail = screen.getByRole("dialog", { name: "Assistant workflow" });
    fireEvent.click(within(rail).getByRole("button", { name: "Back to chat" }));
    expect(screen.getByRole("dialog", { name: "Unsaved draft edits" })).toBeInTheDocument();
    expect(rail).toHaveAttribute("inert");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Unsaved draft edits" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Assistant workflow" })).not.toHaveAttribute("inert");
    expect(onClose).not.toHaveBeenCalled();
    expect(documentText()).toContain("Keep my unsaved mobile draft.");
  } finally {
    view.unmount();
    window.innerWidth = previousWidth;
  }
});

/** jsdom has no PointerEvent; React reads pointerType off the native event. */
function firePointer(node: Element, type: string, pointerType = "mouse", init: MouseEventInit = {}) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  fireEvent(node, event);
}

test("the compact assistant drawer opens from its seam pull tab and the ⌘. shortcut", () => {
  const previousWidth = window.innerWidth;
  window.innerWidth = 1000;
  const view = render(<DocumentAssistantWorkspace data={sampleData} />);
  try {
    const rail = screen.getByLabelText("Assistant workflow");
    expect(rail).toHaveAttribute("inert");
    // The seam tab is the drawer's only opener, so it must stay keyboard reachable.
    const tab = screen.getByRole("button", { name: "Open the document assistant" });
    expect(tab).toHaveClass("draft-rail-tab");
    expect(tab).not.toHaveAttribute("tabindex");
    expect(tab).toHaveAttribute("aria-keyshortcuts");
    expect(tab).toHaveAttribute("aria-expanded", "false");
    expect(document.querySelector(".document-editor-topbar .ai-pen-icon")).toBeNull();

    fireEvent.click(tab);
    expect(rail).toHaveAttribute("aria-modal", "true");
    expect(rail).not.toHaveAttribute("inert");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(rail).toHaveAttribute("inert");

    fireEvent.keyDown(document, { key: ".", metaKey: true });
    expect(rail).toHaveAttribute("aria-modal", "true");
    fireEvent.keyDown(document, { key: ".", ctrlKey: true });
    expect(rail).toHaveAttribute("inert");
    // Shift or Alt variants are left alone.
    fireEvent.keyDown(document, { key: ".", metaKey: true, shiftKey: true });
    expect(rail).toHaveAttribute("inert");
  } finally {
    view.unmount();
    window.innerWidth = previousWidth;
  }
});

test("resting the mouse on the drawer seam peeks the assistant without taking focus", async () => {
  const previousWidth = window.innerWidth;
  window.innerWidth = 1000;
  const view = render(<DocumentAssistantWorkspace data={sampleData} />);
  try {
    const rail = screen.getByLabelText("Assistant workflow");
    const editor = documentBody().closest("main")!;
    const edge = document.querySelector(".draft-rail-edge")!;
    documentBody().focus();

    // Touch never peeks; a quick mouse pass that leaves in time does nothing either.
    firePointer(edge, "pointerover", "touch");
    firePointer(edge, "pointerover");
    firePointer(edge, "pointerout", "mouse", { relatedTarget: editor });
    await new Promise((resolve) => setTimeout(resolve, 260));
    expect(rail).toHaveAttribute("inert");

    firePointer(edge, "pointerover");
    await waitFor(() => expect(rail).not.toHaveAttribute("inert"));
    expect(rail).toHaveClass("is-peek");
    expect(rail).not.toHaveAttribute("aria-modal");
    expect(editor).not.toHaveAttribute("inert");
    expect(documentBody()).toHaveFocus();

    // Wandering off the drawer tucks it away again.
    firePointer(documentBody(), "pointermove");
    await waitFor(() => expect(rail).toHaveAttribute("inert"));

    // A click inside a peeked drawer pins it as the modal panel.
    firePointer(edge, "pointerover");
    await waitFor(() => expect(rail).toHaveClass("is-peek"));
    firePointer(within(rail).getByRole("textbox", { name: "Ask the document assistant" }), "pointerdown");
    expect(rail).toHaveAttribute("aria-modal", "true");
    expect(rail).not.toHaveClass("is-peek");
    firePointer(documentBody(), "pointermove");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(rail).not.toHaveAttribute("inert");
  } finally {
    view.unmount();
    window.innerWidth = previousWidth;
  }
});

test("compact formatting controls expand on demand and reset between draft modes", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);

  const documentToggle = screen.getByRole("button", { name: "Expand document formatting" });
  expect(documentToggle).toHaveAttribute("aria-expanded", "false");
  expect(documentToggle).toHaveAttribute("aria-controls", "document-formatting-controls");

  fireEvent.click(documentToggle);
  expect(
    screen.getByRole("button", { name: "Collapse document formatting" }),
  ).toHaveAttribute("aria-expanded", "true");

  switchToDeckMode();
  const deckToggle = screen.getByRole("button", { name: "Expand deck formatting" });
  expect(deckToggle).toHaveAttribute("aria-expanded", "false");
  expect(deckToggle).toHaveAttribute("aria-controls", "deck-formatting-controls");

  fireEvent.click(deckToggle);
  expect(screen.getByRole("button", { name: "Collapse deck formatting" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );

  fireEvent.click(screen.getByRole("button", { name: "Document" }));
  expect(screen.getByRole("button", { name: "Expand document formatting" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
});

test("converting a document produces slides and keeps the document versions", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  const editor = documentBody();
  editor.innerHTML =
    "<h1>Expansion Brief</h1><h2>Goals</h2><ul><li>Hire two AEs</li><li>Open Boston</li></ul>";
  fireEvent.input(editor);
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));

  switchToDeckMode();
  expect(
    screen.getByRole("dialog", { name: "Switch to deck mode" }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Convert into slides" }));

  expect(screen.getByText(/2 slides created from/)).toBeInTheDocument();
  expect(screen.getByText("Slide 1 of 2")).toBeInTheDocument();

  // Switching back restores the document untouched.
  fireEvent.click(screen.getByRole("button", { name: "Document" }));
  expect(documentText()).toContain("Hire two AEs");
});

test("deck slides can be added, duplicated, reordered, and deleted honestly", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();

  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Title + bullets" }));
  expect(screen.getByText("Slide 2 of 2")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Duplicate slide 2" }));
  expect(screen.getByText("Slide 3 of 3")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Move slide 3 up" }));
  expect(screen.getByText(/Slide moved to position 2/)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Delete slide 2" }));
  expect(screen.getByText(/Slide 2 deleted/)).toBeInTheDocument();
  expect(screen.getByText("Slide 2 of 2")).toBeInTheDocument();

  // Undo restores the deleted slide through the deck undo stack.
  fireEvent.click(screen.getByRole("button", { name: "Undo deck edit" }));
  expect(screen.getByText(/Deck undo applied/)).toBeInTheDocument();
});

test("presents the deck full screen with notes, navigation, and an exit", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Title + bullets" }));

  // Give slide 2 (the selected one) real speaker notes.
  fireEvent.click(screen.getByRole("button", { name: /Speaker notes/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "Speaker notes" }), {
    target: { value: "Open with the quarterly numbers." },
  });

  fireEvent.click(screen.getByRole("button", { name: "Present deck" }));
  const overlay = screen.getByRole("dialog", { name: "Deck presentation" });
  expect(within(overlay).getByText("Slide 2 of 2")).toBeInTheDocument();
  // Notes opened automatically because the deck has notes, showing this slide's.
  expect(within(overlay).getByText("Open with the quarterly numbers.")).toBeInTheDocument();

  fireEvent.click(within(overlay).getByRole("button", { name: "Previous slide" }));
  expect(within(overlay).getByText("Slide 1 of 2")).toBeInTheDocument();
  expect(within(overlay).getByText("No notes for this slide.")).toBeInTheDocument();
  expect(within(overlay).getByRole("button", { name: "Previous slide" })).toBeDisabled();

  fireEvent.click(within(overlay).getByRole("button", { name: "Next slide" }));
  expect(within(overlay).getByText("Slide 2 of 2")).toBeInTheDocument();

  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "Deck presentation" })).not.toBeInTheDocument();
});

test("deck text edits flow into the model and into saved versions", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();

  const titleBlock = screen.getByRole("textbox", { name: /Title slide title/ });
  titleBlock.innerHTML = "Launch Plan";
  fireEvent.input(titleBlock);
  fireEvent.blur(titleBlock);

  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  expect(screen.getByText(/saved from deck edits/)).toBeInTheDocument();
  // A successful device save shows no badge (the Save tooltip carries the
  // local-only truth); only storage failures surface a badge.
  expect(screen.queryByText(/Local only — decks save on this device/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Not saved — too large/)).not.toBeInTheDocument();
});

test("deck versions restore through the validator and re-enter deck mode", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  const editor = documentBody();
  editor.innerHTML = "<p>Doc content stays.</p>";
  fireEvent.input(editor);
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));

  switchToDeckMode();
  fireEvent.click(screen.getByRole("button", { name: "Start a blank deck" }));
  const titleBlock = screen.getByRole("textbox", { name: /Title slide title/ });
  titleBlock.innerHTML = "Deck v1";
  fireEvent.input(titleBlock);
  fireEvent.blur(titleBlock);
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));

  // Back to the document: the document content is untouched.
  fireEvent.click(screen.getByRole("button", { name: "Document" }));
  expect(documentText()).toContain("Doc content stays.");

  // Back to the deck: the edited slide text is still there.
  fireEvent.click(screen.getByRole("button", { name: "Deck" }));
  expect(screen.getByRole("textbox", { name: /Title slide title/ })).toHaveTextContent("Deck v1");
});

function fencedDeckJson(): string {
  return [
    "```json",
    JSON.stringify({
      schema: "aperture-deck-v1",
      title: "Boston Expansion",
      slides: [
        { id: "g1", notes: "Open warmly", layout: "title", title: "Boston Expansion", subtitle: "Growth plan" },
        {
          id: "g2",
          notes: "Walk the numbers",
          layout: "title-bullets",
          title: "Why Boston",
          bullets: [
            { runs: [{ text: "Talent density" }], level: 0 },
            { runs: [{ text: "Customer cluster" }], level: 0 },
          ],
        },
        { id: "g3", notes: "", layout: "closing", title: "Next steps", body: "Approve the budget" },
      ],
    }),
    "```",
  ].join("\n");
}

test("the deck assistant drafts validated slides from the composer", async () => {
  const requests = installChatCompletionFetchMock(fencedDeckJson());
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();

  expect(screen.getByPlaceholderText("Ask the deck assistant what to build")).toBeInTheDocument();
  fireEvent.change(screen.getByPlaceholderText("Ask the deck assistant what to build"), {
    target: { value: "Draft a deck about our Boston expansion" },
  });
  fireEvent.submit(screen.getByRole("textbox", { name: "Ask the deck assistant" }).closest("form")!);

  await waitFor(() => expect(screen.getByText("Slide 1 of 3")).toBeInTheDocument());
  expect(screen.getByRole("textbox", { name: /Title slide title/ })).toHaveTextContent(
    "Boston Expansion",
  );
  expect(requests.length).toBeGreaterThan(0);
  const sent = requests[0] as { messages: Array<{ content: string }> };
  expect(sent.messages[0].content).toContain("aperture-deck-v1");
});

test("the deck assistant measures its slides and sends text that does not fit back before placing the deck", async () => {
  const crowded = "Revenue across every region grew faster than the plan assumed, ".repeat(9).trim();
  const results = {
    id: "s2",
    layout: "title-bullets",
    notes: "Results",
    title: "Results this year",
    bullets: Array.from({ length: 8 }, () => ({ runs: [{ text: crowded }], level: 0 })),
  };
  const draft = {
    schema: "aperture-deck-v1",
    title: "Boston Expansion",
    slides: [
      { id: "s1", layout: "title", title: "Boston Expansion", subtitle: "Growth plan", notes: "" },
      results,
      { id: "s3", layout: "closing", title: "Next steps", body: "Approve the budget", notes: "" },
    ],
  };
  const requests = installChatCompletionFetchMock((payload) => {
    const prompt = (payload.messages as Array<{ content: string }>)[0].content;
    if (prompt.startsWith("You are fixing slide layout")) {
      const tight = [
        "Revenue beat the plan in every region we serve this year",
        "Two new regions opened ahead of the planned schedule",
        "Churn fell to 4 percent after the onboarding redesign",
        "Average deal size grew by a fifth across mid-market",
        "Partner-sourced pipeline doubled in the second half",
        "Support response times dropped below two hours",
      ];
      return ["```json", JSON.stringify({ slides: [{ ...results, bullets: tight.map((text) => ({ runs: [{ text }], level: 0 })) }] }), "```"].join("\n");
    }
    return ["```json", JSON.stringify(draft), "```"].join("\n");
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  fireEvent.change(screen.getByPlaceholderText("Ask the deck assistant what to build"), {
    target: { value: "Draft a deck about our Boston expansion" },
  });
  fireEvent.submit(screen.getByRole("textbox", { name: "Ask the deck assistant" }).closest("form")!);

  await waitFor(() => expect(screen.getByText("Slide 1 of 3")).toBeInTheDocument());
  // The draft prompt carries each layout's measured capacity up front.
  const draftPrompt = (requests[0] as { messages: Array<{ content: string }> }).messages[0].content;
  expect(draftPrompt).toMatch(/"title-bullets".*Fits: title ≤\d+ chars; bullets ≤\d+ one-line bullets of ~\d+ chars\./);
  // The fit check sent only the crowded slide back, with its measurements,
  // and without web search or sources.
  expect(requests).toHaveLength(2);
  const fitRequest = requests[1] as { messages: Array<{ content: string }>; runtime?: Record<string, unknown> };
  const fitPrompt = fitRequest.messages[0].content;
  expect(fitPrompt).toContain('Slide 2 (id "s2", layout "title-bullets"):');
  expect(fitPrompt).toMatch(/"bullets" \(Bullets, 16pt\): "Revenue across every region/);
  expect(fitPrompt).toContain('exactly these slides, each complete with all of its fields: "s2".');
  expect(
    screen.getAllByText(/Fit check found 1 text field too large for slide 2; .* rewrote 1 slide to fit in 1 round; every slide now fits\./).length,
  ).toBeGreaterThan(0);

  fireEvent.click(screen.getByRole("button", { name: "Slide 2: Title + bullets" }));
  const bullets = screen.getByRole("textbox", { name: "Title + bullets slide bullets" });
  expect(bullets.querySelectorAll("li")).toHaveLength(6);
  expect(bullets).toHaveTextContent("Revenue beat the plan in every region we serve this year");
});

test("Edit slide with AI measures its reply and asks once for a version that fits", async () => {
  const crowded = "Pipeline coverage improved in every territory we track this quarter, ".repeat(10).trim();
  const requests = installChatCompletionFetchMock((payload) => {
    const messages = payload.messages as Array<{ content: string }>;
    const last = messages[messages.length - 1].content;
    const bullets = last.startsWith("You are fixing slide layout")
      ? [
          "Coverage up in every territory we track this quarter",
          "Two new segments added to the pipeline review",
          "Stage conversion improved from discovery to proposal",
          "Win rates held steady while deal sizes grew",
          "Forecast accuracy within five percent for two quarters",
          "Renewals pipeline built a full quarter ahead",
        ]
      : Array.from({ length: 8 }, () => crowded);
    return [
      "```json",
      JSON.stringify({
        slides: [{ id: "any", layout: "title-bullets", title: "Pipeline", notes: "", bullets: bullets.map((text) => ({ runs: [{ text }], level: 0 })) }],
      }),
      "```",
    ].join("\n");
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  fireEvent.click(screen.getByRole("button", { name: "Edit slide with AI" }));
  fireEvent.click(screen.getByRole("option", { name: "Improve this slide" }));

  const accept = await screen.findByRole("button", { name: "Accept AI suggestion" });
  expect(requests).toHaveLength(2);
  const followUp = (requests[1] as { messages: Array<{ role: string; content: string }> }).messages;
  // One conversation: the reply that did not fit, then the measured follow-up.
  expect(followUp.map((message) => message.role)).toEqual(["user", "assistant", "user"]);
  expect(followUp[2].content).toMatch(/^You are fixing slide layout: the editor laid out your reply exactly as PowerPoint will/);
  fireEvent.click(accept);
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "Title + bullets slide bullets" })).toHaveTextContent("Coverage up in every territory we track this quarter"),
  );
});

test("invalid deck JSON retries then falls back to a real outline deck", async () => {
  const requests = installChatCompletionFetchMock(
    "## Boston Expansion\n\n- Talent density\n- Customer cluster",
  );
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();

  fireEvent.change(screen.getByPlaceholderText("Ask the deck assistant what to build"), {
    target: { value: "Draft a Boston deck" },
  });
  fireEvent.submit(screen.getByRole("textbox", { name: "Ask the deck assistant" }).closest("form")!);

  await waitFor(() =>
    expect(screen.getAllByText(/structured output failed validation/).length).toBeGreaterThan(0),
  );
  // One retry happened, then the deterministic outline fallback produced slides.
  expect(requests).toHaveLength(2);
  expect(screen.getByText(/Slide 1 of/)).toBeInTheDocument();
});

test("a deck request asking for images plans picture slides and fills them with freely licensed photos", async () => {
  const deckReply = [
    "```json",
    JSON.stringify({
      schema: "aperture-deck-v1",
      title: "Boston Expansion",
      slides: [
        { id: "v1", notes: "", layout: "title", title: "Boston Expansion", subtitle: "Growth plan" },
        {
          id: "v2",
          notes: "",
          layout: "image-caption",
          title: "The market",
          image: { src: "", alt: "Boston skyline at dusk" },
          caption: "Downtown Boston",
        },
        { id: "v3", notes: "", layout: "closing", title: "Next steps", body: "Approve the budget" },
      ],
    }),
    "```",
  ].join("\n");
  const chatRequests: unknown[] = [];
  const fetchMock = globalThis.fetch as unknown as {
    mockImplementation: (implementation: typeof fetch) => void;
  };
  fetchMock.mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith("/api/chat/complete")) {
      chatRequests.push(JSON.parse(String(init?.body ?? "{}")));
      return new Response(
        JSON.stringify({ choices: [{ message: { role: "assistant", content: deckReply } }], citations: [] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.endsWith("/api/assets/licensed-pictures")) {
      return new Response(
        JSON.stringify({
          pictures: [
            {
              data_url: "data:image/jpeg;base64,SEFSQk9S",
              alt: "Boston Harbor",
              credit: "Sam Roe · Public domain · Wikimedia Commons",
              license: "Public domain",
              artist: "Sam Roe",
              source_url: "https://commons.wikimedia.org/wiki/File:Boston_Harbor.jpg",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response("unavailable", { status: 503 });
  });

  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  fireEvent.change(screen.getByPlaceholderText("Ask the deck assistant what to build"), {
    target: { value: "Create a five slide deck about Boston with images and graphics" },
  });
  fireEvent.submit(screen.getByRole("textbox", { name: "Ask the deck assistant" }).closest("form")!);

  await waitFor(() => expect(screen.getByText("Slide 1 of 3")).toBeInTheDocument());
  // The prompt carries the imagery guidance so the model plans picture slides.
  const sent = chatRequests[0] as { messages: Array<{ content: string }> };
  expect(sent.messages[0].content).toContain("describe the ideal photo");

  // The empty image-caption slide received a freely licensed photo, stored
  // inside the deck. (DocumentAssistantWorkspace.pictures.test.tsx covers
  // what is searched, the credit, and that backgrounds are never searched.)
  await waitFor(() => {
    expect(document.querySelector('img[src="data:image/jpeg;base64,SEFSQk9S"]')).toBeTruthy();
  });
});

test("deck blocks show corner resize handles and commit adjusted boxes", async () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();

  const titleBlock = screen.getByRole("textbox", { name: "Title slide title" });
  expect(titleBlock.style.maxHeight).toBe("122px");
  fireEvent.focus(titleBlock);

  // Focusing a block reveals a frame with all four corner grips.
  const seHandle = screen.getByRole("button", { name: /Resize the title block from the bottom right/ });
  expect(screen.getByRole("button", { name: /from the top left/ })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /from the top right/ })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /from the bottom left/ })).toBeInTheDocument();

  // Arrow keys nudge the corner; the block's box grows and the change lands
  // as a real deck edit.
  fireEvent.keyDown(seHandle, { key: "ArrowDown" });
  await waitFor(() => expect(titleBlock.style.maxHeight).toBe("126px"));
  expect(screen.getAllByText(/Slide block resized/).length).toBeGreaterThan(0);

  // Double-click restores the layout's default geometry.
  fireEvent.doubleClick(seHandle);
  await waitFor(() => expect(titleBlock.style.maxHeight).toBe("122px"));
});

test("deck templates drawer offers starters, brand upload, and honest AI image gating", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();

  // Templates drawer switches to the deck variant.
  fireEvent.click(screen.getByRole("button", { name: "Choose template" }));
  expect(screen.getByText("Pitch deck")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Upload brand template" })).toBeInTheDocument();
  expect(screen.getByText(/No brand theme/)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: /Start Pitch deck/ }));
  expect(screen.getByText("Slide 1 of 7")).toBeInTheDocument();
  expect(screen.getByText(/Pitch deck template started/)).toBeInTheDocument();

  // Image slide: the picture blade opens; AI generation is honestly gated
  // when no image-output model exists in the workspace catalog.
  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Image + caption" }));
  fireEvent.click(screen.getByRole("button", { name: "Add image" }));
  const dialog = screen.getByRole("dialog", { name: "Slide picture" });
  expect(dialog).toHaveClass("deck-blade");
  expect(within(dialog).getByRole("button", { name: "Upload from this device" })).toBeInTheDocument();
  expect(within(dialog).getByRole("button", { name: "Generate AI picture" })).toBeDisabled();
  const needsModel = "Your groups have no image model they can use. In the Admin console, open Model Access and share one with your group. If none is listed there, ask your service team to turn one on.";
  expect(within(dialog).getByRole("button", { name: "Generate AI picture" })).toHaveAttribute("data-tooltip", needsModel);
  // The reason is also written out under the button, where it cannot be missed.
  const notice = within(dialog).getByRole("status");
  expect(notice).toHaveTextContent(needsModel);
  expect(within(notice).getByText("Your groups have no image model they can use.").tagName).toBe("STRONG");
  expect(within(dialog).getByRole("button", { name: "Find web images" })).toBeInTheDocument();
});

test("deck panels open as one blade from the left and close with its X or Escape", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();

  // Add slide is pinned under the slide list, not inside it.
  const addSlide = screen.getByRole("button", { name: "Add slide" });
  expect(addSlide.closest(".deck-filmstrip")).toBeNull();
  expect(addSlide.closest(".deck-filmstrip-pane")).not.toBeNull();

  fireEvent.click(addSlide);
  const blade = screen.getByRole("dialog", { name: "Add a slide" });
  expect(blade).toHaveClass("deck-blade");
  expect(blade).toHaveTextContent("Goes after slide 1");
  expect(addSlide).toHaveAttribute("aria-expanded", "true");
  const menu = within(blade).getByRole("menu", { name: "Add a slide" });
  // Each layout is a live miniature in the deck's own theme.
  const option = within(menu).getByRole("menuitem", { name: "Two columns" });
  expect(option.querySelector(".deck-slide-canvas")).not.toBeNull();
  expect(document.activeElement).toBe(within(menu).getAllByRole("menuitem")[0]);
  // Its own close button closes it and hands focus back to Add slide.
  fireEvent.click(within(blade).getByRole("button", { name: "Close add a slide" }));
  expect(screen.queryByRole("dialog", { name: "Add a slide" })).not.toBeInTheDocument();
  expect(document.activeElement).toBe(addSlide);

  fireEvent.click(addSlide);
  fireEvent.click(within(screen.getByRole("menu", { name: "Add a slide" })).getByRole("menuitem", { name: "Image + caption" }));
  expect(screen.queryByRole("dialog", { name: "Add a slide" })).not.toBeInTheDocument();
  expect(screen.getByText("Slide 2 of 2")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Add image" }));
  expect(screen.getByRole("dialog", { name: "Slide picture" })).toHaveClass("deck-blade");
  // Opening the layout gallery swaps what the blade shows: never two at once.
  fireEvent.click(screen.getByRole("button", { name: "Slide layout" }));
  expect(screen.queryByRole("dialog", { name: "Slide picture" })).not.toBeInTheDocument();
  const switcher = screen.getByRole("dialog", { name: "Change layout" });
  expect(within(switcher).getByRole("menuitem", { name: "Image + caption" })).toHaveAttribute("aria-current", "true");
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "Change layout" })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Add image" }));
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Picture description" }), { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "Slide picture" })).not.toBeInTheDocument();

  // AI slide edits open in the same blade.
  fireEvent.click(screen.getByRole("button", { name: "Edit slide with AI" }));
  expect(screen.getByRole("dialog", { name: "Edit slide with AI" }).closest(".deck-blade")).not.toBeNull();
});

test("the picture button offers a picture layout for a slide without one and keeps its words", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Title + bullets" }));
  const title = screen.getByRole("textbox", { name: "Title + bullets slide title" });
  title.innerHTML = "Why this team";
  fireEvent.input(title);

  fireEvent.click(screen.getByRole("button", { name: "Slide pictures" }));
  const blade = screen.getByRole("dialog", { name: "Slide picture" });
  expect(blade).toHaveTextContent("Title + bullets has no picture");
  fireEvent.click(within(blade).getByRole("menuitem", { name: "Image + caption" }));

  expect(screen.getByRole("textbox", { name: "Image + caption slide title" })).toHaveTextContent("Why this team");
  // The blade now serves the new layout's picture.
  const pictures = screen.getByRole("dialog", { name: "Slide picture" });
  expect(within(pictures).getByRole("button", { name: "Upload from this device" })).toBeInTheDocument();
  // The description is searched outside the deployment, so it never starts
  // from the slide's own words.
  expect(within(pictures).getByRole("textbox", { name: "Picture description" })).toHaveValue("");
  // Moving to a slide without a picture puts the blade away; one press of the
  // picture button opens it again there.
  fireEvent.click(screen.getByRole("button", { name: "Slide 1: Title" }));
  expect(screen.queryByRole("dialog", { name: "Slide picture" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Slide pictures" }));
  expect(screen.getByRole("dialog", { name: "Slide picture" })).toHaveTextContent("Title has no picture");
});

test("a web search offers a choice of pictures and the chosen one lands with its description as alt text", async () => {
  let answer: (response: Response) => void = () => {};
  (globalThis.fetch as unknown as { mockImplementation: (implementation: typeof fetch) => void }).mockImplementation(
    () => new Promise<Response>((resolve) => { answer = resolve; }),
  );
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Image + caption" }));
  fireEvent.click(screen.getByRole("button", { name: "Add image" }));
  const blade = screen.getByRole("dialog", { name: "Slide picture" });
  fireEvent.change(within(blade).getByRole("textbox", { name: "Picture description" }), { target: { value: "harbor at dawn" } });
  fireEvent.click(within(blade).getByRole("button", { name: "Find web images" }));
  expect(within(blade).getByRole("button", { name: "Searching…" })).toBeDisabled();
  // The blade cannot be put away while the search is out.
  expect(within(blade).getByRole("button", { name: "Close slide picture dialog" })).toBeDisabled();

  const freePhoto = (name: string, data: string) => ({
    data_url: `data:image/jpeg;base64,${data}`,
    alt: name,
    credit: "Sam Roe · Public domain · Wikimedia Commons",
    license: "Public domain",
    artist: "Sam Roe",
    source_url: `https://commons.wikimedia.org/wiki/File:${name.replace(/ /g, "_")}.jpg`,
  });
  await act(async () => {
    answer(
      new Response(
        JSON.stringify({ pictures: [freePhoto("Harbor seal", "U0VBTA=="), freePhoto("Boston Harbor", "SEFSQk9S")] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
  });
  const results = await within(blade).findByRole("group", { name: "Web image results" });
  // The server's order.
  expect(within(results).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual([
    "Use Harbor seal",
    "Use Boston Harbor",
  ]);
  fireEvent.click(within(results).getByRole("button", { name: "Use Boston Harbor" }));
  // Placed on the slide, the empty caption takes the photo's short title, and
  // the alt text is the author's description.
  expect(screen.getAllByAltText("harbor at dawn").some((image) => image.getAttribute("src") === "data:image/jpeg;base64,SEFSQk9S")).toBe(true);
  expect(within(blade).getByRole("textbox", { name: "Picture alt text" })).toHaveValue("harbor at dawn");
  expect(screen.getByRole("textbox", { name: "Image + caption slide caption" })).toHaveTextContent("Boston Harbor");
  fireEvent.change(within(blade).getByRole("textbox", { name: "Picture alt text" }), { target: { value: "Boston Harbor at dawn" } });
  expect(screen.getAllByAltText("Boston Harbor at dawn").length).toBeGreaterThan(0);
  fireEvent.click(within(blade).getByRole("button", { name: "Done" }));
  expect(screen.queryByRole("dialog", { name: "Slide picture" })).not.toBeInTheDocument();
});

test("slide text shows a format toolbar; with nothing highlighted it formats the whole box", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Title + bullets" }));
  const body = screen.getByRole("textbox", { name: "Title + bullets slide bullets" });
  body.innerHTML = "<ul><li>First point</li><li>Second point</li></ul>";
  fireEvent.input(body);
  fireEvent.focus(body);
  const caret = document.createRange();
  caret.setStart(body.querySelectorAll("li")[1].firstChild!, 3);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(caret);

  const toolbar = screen.getByRole("toolbar", { name: "Slide text formatting" });
  expect(toolbar).toHaveTextContent("Whole box");
  // The layout sets bullets at 16pt.
  expect(within(toolbar).getByRole("button", { name: "Font size: 16 point" })).toBeInTheDocument();
  fireEvent.click(within(toolbar).getByRole("button", { name: "Increase font size" }));
  // Both bullets step up from the layout's size, one PowerPoint step.
  expect(body.innerHTML.match(/font-size: 18px/g)).toHaveLength(2);
  expect(body.querySelectorAll("li")).toHaveLength(2);
  expect(screen.getAllByText(/Text made larger to the whole text box\./).length).toBeGreaterThan(0);
  // The caret is back where it was.
  expect(window.getSelection()!.getRangeAt(0).startContainer.textContent).toBe("Second point");

  // With a highlight only that text changes, in a color from the deck's theme.
  const word = document.createRange();
  word.setStart(body.querySelectorAll("li")[0].querySelector("span")!.firstChild!, 0);
  word.setEnd(body.querySelectorAll("li")[0].querySelector("span")!.firstChild!, 5);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(word);
  fireEvent.click(within(toolbar).getByRole("button", { name: "Text color" }));
  fireEvent.click(within(toolbar).getByRole("menuitem", { name: "Accent 1" }));
  expect(body.querySelectorAll("li")[0].innerHTML).toMatch(/color: (#087d8b|rgb\(8, 125, 139\))[^>]*>First</);
  expect(body.querySelectorAll("li")[1].innerHTML).not.toMatch(/087d8b|rgb\(8, 125, 139\)/);
  expect(window.getSelection()!.toString()).toBe("First");

  // Leaving the text puts the toolbar away.
  fireEvent.blur(body);
  expect(screen.queryByRole("toolbar", { name: "Slide text formatting" })).not.toBeInTheDocument();
});

test("a bullet box stays bullets when its text is typed over as loose lines", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Title + bullets" }));
  const body = screen.getByRole("textbox", { name: "Title + bullets slide bullets" });
  body.innerHTML = "<div>Retyped point</div>";
  const caret = document.createRange();
  caret.setStart(body.querySelector("div")!.firstChild!, 7);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(caret);
  fireEvent.input(body);
  expect(body.querySelector("ul > li")).toHaveTextContent("Retyped point");
  const restored = window.getSelection()!.getRangeAt(0);
  expect(restored.startContainer.textContent).toBe("Retyped point");
  expect(restored.startOffset).toBe(7);
});

test("the layouts and themes strip folds away and comes back", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  expect(screen.getByLabelText("Browse slide layouts")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Fold away layouts and themes" }));
  expect(screen.queryByLabelText("Browse slide layouts")).not.toBeInTheDocument();
  expect(window.localStorage.getItem("aperture.drafts.deckLayoutStrip")).toBe("closed");
  // Picking a view brings the strip back.
  fireEvent.click(screen.getByRole("button", { name: "Themes" }));
  expect(screen.getByRole("group", { name: "Deck themes" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Fold away layouts and themes" })).toHaveAttribute("aria-expanded", "true");
});

test("slide background menu offers upload and honestly gates the remove actions", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();

  fireEvent.click(screen.getByRole("button", { name: "Slide background" }));
  const menu = screen.getByRole("menu", { name: "Slide background options" });
  expect(within(menu).getByRole("menuitem", { name: /Upload background/ })).toBeEnabled();
  // A deck with no background yet cannot spread, remove, or clear one.
  expect(within(menu).getByRole("menuitem", { name: "Use on every slide" })).toBeDisabled();
  expect(within(menu).getByRole("menuitem", { name: "Remove from this slide" })).toBeDisabled();
  expect(within(menu).getByRole("menuitem", { name: "Clear from all slides" })).toBeDisabled();

  const input = screen.getByLabelText("Upload slide background image");
  expect(input).toHaveAttribute("accept", "image/png,image/jpeg,image/webp");
});


test("deck AI tools: without a highlight the AI edits the whole slide, images need a model", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();

  // With nothing highlighted, AI edit targets the whole current slide.
  fireEvent.click(screen.getByRole("button", { name: "Edit slide with AI" }));
  const slideDialog = screen.getByRole("dialog", { name: "Edit slide with AI" });
  expect(slideDialog).toHaveTextContent("Slide 1");
  expect(within(slideDialog).getByRole("option", { name: "Split into two slides" })).toBeInTheDocument();
  expect(within(slideDialog).getByRole("option", { name: "Write speaker notes" })).toBeInTheDocument();
  fireEvent.click(within(slideDialog).getByRole("button", { name: "Close Edit slide with AI" }));
  expect(screen.queryByRole("dialog", { name: "Edit slide with AI" })).not.toBeInTheDocument();

  // No image model in this workspace: both image entry points disable with an
  // honest tooltip instead of pretending.
  const toolbarImage = screen.getByRole("button", { name: "Generate AI slide image" });
  expect(toolbarImage).toBeDisabled();
  expect(toolbarImage).toHaveAttribute(
    "data-tooltip",
    "Your groups have no image model they can use. In the Admin console, open Model Access and share one with your group. If none is listed there, ask your service team to turn one on.",
  );
  const composerToggle = screen.getByRole("button", { name: "Toggle AI slide images" });
  expect(composerToggle).toBeDisabled();
});

test("deck AI selection edit rewrites the highlighted text through the provider", async () => {
  const requests = installChatCompletionFetchMock("Pipeline expanded thirty percent");
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Title + bullets" }));

  const bullets = document.querySelector("[data-deck-block].is-bullets") as HTMLElement;
  bullets.innerHTML = "<ul><li>Pipeline grew 30 percent</li></ul>";
  fireEvent.input(bullets);
  const textNode = bullets.querySelector("li")!.firstChild!;
  const range = document.createRange();
  range.setStart(textNode, 0);
  range.setEnd(textNode, textNode.textContent!.length);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);

  fireEvent.click(screen.getByRole("button", { name: "Edit slide with AI" }));
  expect(screen.getByRole("dialog", { name: "Edit slide text with AI" })).toBeInTheDocument();
  submitInlineAiInstruction("Spell out the number");

  const accept = await screen.findByRole("button", { name: "Accept AI suggestion" });
  const sent = requests[0] as { messages: Array<{ content: string }> };
  expect(sent.messages[0].content).toContain("Pipeline grew 30 percent");
  expect(sent.messages[0].content).toContain("Spell out the number");
  // Reviewed first: the slide is untouched until the suggestion is accepted.
  expect(bullets.textContent).toContain("Pipeline grew 30 percent");
  fireEvent.click(accept);
  await waitFor(() =>
    expect(bullets.textContent).toContain("Pipeline expanded thirty percent"),
  );
});

test("whole-slide AI edit previews before and after, then splits the slide on accept", async () => {
  const requests = installChatCompletionFetchMock(
    [
      "```json",
      JSON.stringify({
        slides: [
          {
            id: "model-picked-id",
            layout: "title-bullets",
            title: "Growth drivers",
            bullets: [{ runs: [{ text: "Pipeline up 30%" }], level: 0 }],
            notes: "Walk through the pipeline numbers.",
          },
          { id: "slide-extra", layout: "quote", quote: "Fast onboarding keeps customers.", attribution: "CS lead", notes: "" },
        ],
      }),
      "```",
    ].join("\n"),
  );
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  expect(screen.getByText("Slide 1 of 1")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Edit slide with AI" }));
  fireEvent.click(screen.getByRole("option", { name: "Split into two slides" }));
  const accept = await screen.findByRole("button", { name: "Accept AI suggestion" });
  expect(screen.getByLabelText("AI suggestion")).toHaveTextContent("After · 2 slides");
  expect(screen.getByLabelText("AI suggestion")).toHaveTextContent("Walk through the pipeline numbers.");
  // Nothing changes until the suggestion is applied.
  expect(screen.getByText("Slide 1 of 1")).toBeInTheDocument();

  const prompt = (requests[0] as { messages: Array<{ content: string }> }).messages[0].content;
  expect(prompt).toContain("You are editing slide 1 of 1");
  expect(prompt).toContain("Split it into two focused slides");
  expect(prompt).not.toContain("data:image");

  fireEvent.click(accept);
  await waitFor(() => expect(screen.getByText("Slide 1 of 2")).toBeInTheDocument());
  expect(screen.getByRole("button", { name: "Slide 1: Title + bullets" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Slide 2: Quote" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Undo deck edit" }));
  await waitFor(() => expect(screen.getByText("Slide 1 of 1")).toBeInTheDocument());
});

test("highlighting slide text floats the Ask AI pill that opens the inline editor", async () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="S.F. Steward" />);
  switchToDeckMode();
  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Title + bullets" }));

  const bullets = document.querySelector("[data-deck-block].is-bullets") as HTMLElement;
  bullets.innerHTML = "<ul><li>Quarterly revenue targets</li></ul>";
  fireEvent.input(bullets);
  const textNode = bullets.querySelector("li")!.firstChild!;
  const range = document.createRange();
  range.setStart(textNode, 0);
  range.setEnd(textNode, textNode.textContent!.length);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  fireEvent.mouseUp(bullets);

  // The same floating affordance as the document editor, over slide text.
  const pill = await screen.findByRole("button", {
    name: "Ask AI to edit highlighted slide text",
  });
  fireEvent.click(pill);
  const dialog = screen.getByRole("dialog", { name: "Edit slide text with AI" });
  expect(dialog).toHaveTextContent("Quarterly revenue targets");
  // The same one-click actions as the document editor.
  expect(within(dialog).getByRole("option", { name: "Make shorter" })).toBeInTheDocument();
  expect(within(dialog).getByRole("option", { name: "Spanish" })).toBeInTheDocument();
  // Closing leaves the slide untouched.
  fireEvent.click(within(dialog).getByRole("button", { name: "Close Edit slide text with AI" }));
  expect(
    screen.queryByRole("dialog", { name: "Edit slide text with AI" }),
  ).not.toBeInTheDocument();
  expect(bullets.textContent).toContain("Quarterly revenue targets");
});

test("deck keyboard shortcuts duplicate, navigate, reorder, and delete slides", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  const firstThumb = screen.getByRole("button", { name: "Slide 1: Title" });
  firstThumb.focus();
  fireEvent.keyDown(firstThumb, { key: "d", metaKey: true });
  expect(screen.getByText("Slide 2 of 2")).toBeInTheDocument();

  fireEvent.keyDown(document.activeElement ?? firstThumb, { key: "n", metaKey: true, shiftKey: true });
  expect(screen.getByText("Slide 3 of 3")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Slide 3: Title + bullets" })).toBeInTheDocument();

  const thumb3 = screen.getByRole("button", { name: "Slide 3: Title + bullets" });
  fireEvent.keyDown(thumb3, { key: "ArrowUp", altKey: true });
  expect(screen.getByRole("button", { name: "Slide 2: Title + bullets" })).toBeInTheDocument();

  fireEvent.keyDown(screen.getByRole("button", { name: "Slide 2: Title + bullets" }), { key: "ArrowUp" });
  expect(screen.getByText("Slide 1 of 3")).toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("button", { name: "Slide 1: Title" }), { key: "Delete" });
  expect(screen.getByText(/of 2$/)).toBeInTheDocument();
  expect(screen.getByText(/Slide 1 deleted/)).toBeInTheDocument();

  fireEvent.keyDown(screen.getByRole("button", { name: /^Slide 1:/ }), { key: "z", metaKey: true });
  expect(screen.getByText(/of 3$/)).toBeInTheDocument();
});

test("slide sorter shows every slide and opens one on Enter", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Quote" }));
  fireEvent.click(screen.getByRole("button", { name: "Slide sorter" }));
  const sorter = screen.getByRole("listbox", { name: "Slide sorter" });
  expect(within(sorter).getAllByRole("option")).toHaveLength(2);
  fireEvent.keyDown(within(sorter).getByRole("option", { name: "Slide 1: Title" }), { key: "Enter" });
  expect(screen.queryByRole("listbox", { name: "Slide sorter" })).not.toBeInTheDocument();
  expect(screen.getByText("Slide 1 of 2")).toBeInTheDocument();
});

test("presenter view shows the next slide and timer; B blanks the screen; digits jump", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Quote" }));
  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Closing" }));
  fireEvent.click(screen.getByRole("button", { name: "Slide 1: Title" }));
  fireEvent.click(screen.getByRole("button", { name: "Present deck" }));
  const overlay = screen.getByRole("dialog", { name: "Deck presentation" });
  expect(overlay).toHaveTextContent("Slide 1 of 3");

  fireEvent.keyDown(window, { key: "p" });
  expect(within(overlay).getByLabelText("Presenter tools")).toHaveTextContent("Next · slide 2");
  expect(within(overlay).getByRole("button", { name: "Pause timer" })).toBeInTheDocument();

  fireEvent.keyDown(window, { key: "b" });
  expect(overlay.querySelector(".deck-present-blank.is-black")).not.toBeNull();
  fireEvent.keyDown(window, { key: "ArrowRight" });
  expect(overlay.querySelector(".deck-present-blank")).toBeNull();
  expect(overlay).toHaveTextContent("Slide 2 of 3");

  fireEvent.keyDown(window, { key: "3" });
  fireEvent.keyDown(window, { key: "Enter" });
  expect(overlay).toHaveTextContent("Slide 3 of 3");
  expect(within(overlay).getByLabelText("Presenter tools")).toHaveTextContent("End of deck");
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "Deck presentation" })).not.toBeInTheDocument();
});

test("the move grip nudges a slide block with the arrow keys as one undo step each", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  const title = screen.getByRole("textbox", { name: "Title slide title" });
  fireEvent.focus(title);
  const grip = screen.getByRole("button", { name: "Move the title block" });
  const before = parseFloat(title.style.left);
  fireEvent.keyDown(grip, { key: "ArrowRight", shiftKey: true });
  expect(parseFloat(screen.getByRole("textbox", { name: "Title slide title" }).style.left)).toBe(before + 10);
  fireEvent.keyDown(grip, { key: "ArrowLeft" });
  expect(parseFloat(screen.getByRole("textbox", { name: "Title slide title" }).style.left)).toBe(before + 9);
  fireEvent.click(screen.getByRole("button", { name: "Undo deck edit" }));
  expect(parseFloat(screen.getByRole("textbox", { name: "Title slide title" }).style.left)).toBe(before + 10);
});

test("a selected slide block can be deleted from its frame, and Undo brings it back", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  const title = screen.getByRole("textbox", { name: "Title slide title" });
  fireEvent.focus(title);
  title.innerHTML = "Quarterly review";
  fireEvent.input(title);
  expect(screen.queryByRole("button", { name: "Put back deleted blocks" })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Delete the title block" }));
  expect(screen.queryByRole("textbox", { name: "Title slide title" })).not.toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Title slide subtitle" })).toBeInTheDocument();
  expect(screen.getByText("Deleted the title from this slide. Undo brings it back.")).toBeInTheDocument();
  // Its frame goes with it: nothing is left selected.
  expect(screen.queryByRole("button", { name: "Move the title block" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Delete the title block" })).not.toBeInTheDocument();
  // The slide list shows the slide without its heading.
  expect(document.querySelector(".deck-slide-thumb")?.textContent).not.toContain("Quarterly review");

  fireEvent.click(screen.getByRole("button", { name: "Undo deck edit" }));
  expect(screen.getByRole("textbox", { name: "Title slide title" })).toHaveTextContent("Quarterly review");
  expect(screen.queryByRole("button", { name: "Put back deleted blocks" })).not.toBeInTheDocument();
});

test("Delete on a block's handles deletes it, and Put back deleted blocks restores every block empty", async () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  const subtitle = screen.getByRole("textbox", { name: "Title slide subtitle" });
  fireEvent.focus(subtitle);
  subtitle.innerHTML = "Prepared for the board";
  fireEvent.input(subtitle);
  const grip = screen.getByRole("button", { name: "Move the subtitle block" });
  // Only Delete and Backspace delete; other keys leave the block alone.
  fireEvent.keyDown(grip, { key: "d" });
  fireEvent.keyDown(grip, { key: "ArrowRight" });
  expect(screen.getByRole("textbox", { name: "Title slide subtitle" })).toHaveTextContent("Prepared for the board");
  // Delete is taken by the editor (fireEvent returns false once prevented).
  expect(fireEvent.keyDown(grip, { key: "d" })).toBe(true);
  expect(fireEvent.keyDown(grip, { key: "Delete" })).toBe(false);
  expect(screen.queryByRole("textbox", { name: "Title slide subtitle" })).not.toBeInTheDocument();
  expect(screen.getByText("Deleted the subtitle from this slide. Undo brings it back.")).toBeInTheDocument();

  // Focus lands on the way back, so the keyboard stays in the editor.
  const putBack = screen.getByRole("button", { name: "Put back deleted blocks" });
  await waitFor(() => expect(document.activeElement).toBe(putBack));

  fireEvent.focus(screen.getByRole("textbox", { name: "Title slide title" }));
  fireEvent.keyDown(screen.getByRole("button", { name: "Resize the title block from the top left corner" }), {
    key: "Backspace",
  });
  expect(screen.queryByRole("textbox", { name: "Title slide title" })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Put back deleted blocks" }));
  expect(screen.getByRole("textbox", { name: "Title slide title" })).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Title slide subtitle" })).toHaveTextContent("");
  expect(screen.getByText("The deleted blocks are back on this slide, empty.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Put back deleted blocks" })).not.toBeInTheDocument();
  // Focus stays on the stage's controls rather than dropping out of the editor.
  expect(document.activeElement).toBe(
    within(document.querySelector<HTMLElement>(".deck-stage-controls")!).getByRole("button", { name: "Title" }),
  );
  // Putting them back is its own undo step.
  fireEvent.click(screen.getByRole("button", { name: "Undo deck edit" }));
  expect(screen.queryByRole("textbox", { name: "Title slide title" })).not.toBeInTheDocument();
});

test("a slide's picture block can be deleted, and choosing its layout again puts it back", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Image + caption" }));
  expect(screen.getByRole("button", { name: "Add image" })).toBeInTheDocument();
  fireEvent.click(document.querySelector(".deck-media-slot")!);
  fireEvent.click(screen.getByRole("button", { name: "Delete the image block" }));
  expect(screen.queryByRole("button", { name: "Add image" })).not.toBeInTheDocument();
  expect(document.querySelector(".deck-media-slot")).toBeNull();
  expect(screen.getByText("Deleted the picture from this slide. Undo brings it back.")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Image + caption slide caption" })).toBeInTheDocument();

  const gallery = screen.getByLabelText("Browse slide layouts");
  fireEvent.click(within(gallery).getByRole("button", { name: "Apply Image + caption layout" }));
  expect(screen.getByRole("button", { name: "Add image" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Put back deleted blocks" })).not.toBeInTheDocument();
  // Nothing was lost by choosing the slide's own layout again.
  expect(screen.getByText("Image + caption layout applied.")).toBeInTheDocument();

  // A different layout also arrives whole, whatever was deleted before.
  fireEvent.click(document.querySelector(".deck-media-slot")!);
  fireEvent.click(screen.getByRole("button", { name: "Delete the image block" }));
  fireEvent.click(within(gallery).getByRole("button", { name: "Apply Picture + bullets layout" }));
  expect(screen.getByRole("button", { name: "Add image" })).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Picture + bullets slide bullets" })).toBeInTheDocument();
});

test("an AI slide edit leaves a deleted block deleted unless it writes words into it", async () => {
  let subtitle = "";
  let layout = "title";
  const requests = installChatCompletionFetchMock(() =>
    [
      "```json",
      JSON.stringify({ slides: [{ id: "any", layout, title: "Pipeline review", subtitle, notes: "" }] }),
      "```",
    ].join("\n"),
  );
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  fireEvent.focus(screen.getByRole("textbox", { name: "Title slide subtitle" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete the subtitle block" }));

  fireEvent.click(screen.getByRole("button", { name: "Edit slide with AI" }));
  fireEvent.click(screen.getByRole("option", { name: "Improve this slide" }));
  fireEvent.click(await screen.findByRole("button", { name: "Accept AI suggestion" }));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Title slide title" })).toHaveTextContent("Pipeline review"));
  expect(screen.queryByRole("textbox", { name: "Title slide subtitle" })).not.toBeInTheDocument();
  // The model is shown the slide's words, not the editor's bookkeeping.
  expect(JSON.stringify(requests[0])).not.toContain("removed");

  subtitle = "Prepared for the board";
  fireEvent.click(screen.getByRole("button", { name: "Edit slide with AI" }));
  fireEvent.click(screen.getByRole("option", { name: "Improve this slide" }));
  fireEvent.click(await screen.findByRole("button", { name: "Accept AI suggestion" }));
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "Title slide subtitle" })).toHaveTextContent("Prepared for the board"),
  );
  expect(screen.queryByRole("button", { name: "Put back deleted blocks" })).not.toBeInTheDocument();

  // A reply that changes the layout brings the whole layout: the subtitle
  // deleted from the old one is not deleted from the new one.
  fireEvent.focus(screen.getByRole("textbox", { name: "Title slide subtitle" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete the subtitle block" }));
  subtitle = "";
  layout = "section";
  fireEvent.click(screen.getByRole("button", { name: "Edit slide with AI" }));
  fireEvent.click(screen.getByRole("option", { name: "Improve this slide" }));
  fireEvent.click(await screen.findByRole("button", { name: "Accept AI suggestion" }));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Section slide subtitle" })).toBeInTheDocument());
  expect(screen.queryByRole("button", { name: "Put back deleted blocks" })).not.toBeInTheDocument();
});

test("the slide's plus offers Ask AI, a text box, a bullet list, or a picture, and adds what is chosen", async () => {
  installChatCompletionFetchMock("unused");
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  const plus = screen.getByRole("button", { name: "Add to this slide" });
  expect(plus).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(plus);
  expect(plus).toHaveAttribute("aria-expanded", "true");
  const menu = screen.getByRole("menu", { name: "Add to this slide" });
  expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    "Ask AI",
    "Text box",
    "Bullet list",
    "Picture",
  ]);
  // The menu takes the focus, on its first choice.
  expect(document.activeElement).toBe(within(menu).getByRole("menuitem", { name: "Ask AI" }));

  fireEvent.click(within(menu).getByRole("menuitem", { name: "Text box" }));
  expect(screen.queryByRole("menu", { name: "Add to this slide" })).not.toBeInTheDocument();
  const added = screen.getByRole("textbox", { name: "Added text box 1" });
  expect(screen.getByText("Added a text box to this slide.")).toBeInTheDocument();
  // It arrives selected, with the caret in it, ready to type.
  expect(screen.getByRole("button", { name: "Move the text box" })).toBeInTheDocument();
  await waitFor(() => expect(document.activeElement).toBe(added));
  expect(added).toHaveAttribute("data-placeholder", "Type here");
  added.innerHTML = "Revenue beat plan";
  fireEvent.input(added);
  // The slide's own blocks are still there, and the thumbnail shows the new words.
  expect(screen.getByRole("textbox", { name: "Title slide title" })).toBeInTheDocument();
  expect(document.querySelector(".deck-slide-thumb")?.textContent).toContain("Revenue beat plan");

  // A second one gets the next number; a list is a list.
  fireEvent.click(screen.getByRole("button", { name: "Add to this slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Bullet list" }));
  const list = screen.getByRole("textbox", { name: "Added bullet list 1" });
  expect(list).toHaveClass("is-bullets");
  expect(list).toHaveAttribute("data-placeholder", "Add a bullet…");
  expect(screen.getByText("Added a bullet list to this slide.")).toBeInTheDocument();
  list.innerHTML = "<ul><li>First step</li><li>Second step</li></ul>";
  fireEvent.input(list);
  // The two do not sit on top of each other.
  expect(`${list.style.left},${list.style.top}`).not.toBe(`${added.style.left},${added.style.top}`);

  // An added block is deleted like any other, and Undo brings it back with its words.
  fireEvent.focus(screen.getByRole("textbox", { name: "Added text box 1" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete the text box" }));
  expect(screen.queryByRole("textbox", { name: "Added text box 1" })).not.toBeInTheDocument();
  expect(screen.getByText("Deleted the text box from this slide. Undo brings it back.")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Added bullet list 1" })).toHaveTextContent("First stepSecond step");
  expect(screen.queryByRole("button", { name: "Put back deleted blocks" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Undo deck edit" }));
  expect(screen.getByRole("textbox", { name: "Added text box 1" })).toHaveTextContent("Revenue beat plan");

  // Added blocks belong to the slide: a new layout keeps them.
  fireEvent.click(within(screen.getByLabelText("Browse slide layouts")).getByRole("button", { name: "Apply Two columns layout" }));
  expect(screen.getByRole("textbox", { name: "Added text box 1" })).toHaveTextContent("Revenue beat plan");
  expect(screen.getByRole("textbox", { name: "Added bullet list 1" })).toHaveTextContent("First stepSecond step");
  expect(screen.getByRole("textbox", { name: "Two columns slide left" })).toBeInTheDocument();
});

test("the add menu closes on Escape, on a second press of the plus, and when the slide is pressed", () => {
  installChatCompletionFetchMock("unused");
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  const plus = screen.getByRole("button", { name: "Add to this slide" });
  const menu = () => screen.queryByRole("menu", { name: "Add to this slide" });

  fireEvent.click(plus);
  expect(fireEvent.keyDown(screen.getByRole("menuitem", { name: "Picture" }), { key: "ArrowDown" })).toBe(true);
  expect(menu()).toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("menuitem", { name: "Picture" }), { key: "Escape" });
  expect(menu()).not.toBeInTheDocument();
  expect(document.activeElement).toBe(plus);

  fireEvent.click(plus);
  // Pressing the plus does not pull the focus out of the open menu…
  expect(fireEvent.mouseDown(plus)).toBe(false);
  fireEvent.click(plus);
  // …so the second press closes it.
  expect(menu()).not.toBeInTheDocument();

  fireEvent.click(plus);
  fireEvent.pointerDown(document.querySelector(".deck-stage")!);
  expect(menu()).not.toBeInTheDocument();

  // Focus leaving the menu for anything else closes it too; moving inside it does not.
  fireEvent.click(plus);
  fireEvent.blur(screen.getByRole("menuitem", { name: "Ask AI" }), { relatedTarget: screen.getByRole("menuitem", { name: "Text box" }) });
  expect(menu()).toBeInTheDocument();
  fireEvent.blur(screen.getByRole("menuitem", { name: "Text box" }), { relatedTarget: screen.getByRole("button", { name: "Undo deck edit" }) });
  expect(menu()).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox", { name: /^Added/ })).not.toBeInTheDocument();
});

test("a right-click on empty slide space adds a block right there; on a block the browser's menu is left alone", () => {
  installChatCompletionFetchMock("unused");
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  const stage = document.querySelector<HTMLElement>(".deck-stage")!;
  const title = screen.getByRole("textbox", { name: "Title slide title" });
  // A heading is drawn centred on its `top`, so this point is on its words' line.
  const onTitle = { clientX: parseFloat(title.style.left) + 20, clientY: parseFloat(title.style.top) };
  expect(fireEvent.contextMenu(stage, onTitle)).toBe(true);
  expect(screen.queryByRole("menu", { name: "Add to this slide" })).not.toBeInTheDocument();

  // Empty space under the subtitle: the editor's menu opens instead of the browser's.
  expect(fireEvent.contextMenu(stage, { clientX: 300, clientY: 430 })).toBe(false);
  fireEvent.click(within(screen.getByRole("menu", { name: "Add to this slide" })).getByRole("menuitem", { name: "Text box" }));
  const added = screen.getByRole("textbox", { name: "Added text box 1" });
  expect(added.style.left).toBe("300px");
  expect(added.style.top).toBe("430px");
  expect(added.style.width).toBe("480px");

  // Near the right edge the block slides back so all of it stays on the slide.
  expect(fireEvent.contextMenu(stage, { clientX: 880, clientY: 60 })).toBe(false);
  fireEvent.click(screen.getByRole("menuitem", { name: "Text box" }));
  const second = screen.getByRole("textbox", { name: "Added text box 2" });
  expect(parseFloat(second.style.left) + parseFloat(second.style.width)).toBeLessThanOrEqual(920);
  expect(second.style.top).toBe("60px");
  // Where a block now sits is no longer empty space.
  expect(fireEvent.contextMenu(stage, { clientX: 320, clientY: 430 })).toBe(true);
});

test("an added picture opens the picture blade for itself, beside the layout's own picture", () => {
  installChatCompletionFetchMock("unused");
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Image + caption" }));
  expect(document.querySelectorAll(".deck-media-slot")).toHaveLength(1);

  fireEvent.click(screen.getByRole("button", { name: "Add to this slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Picture" }));
  expect(screen.getByText("Added a picture to this slide.")).toBeInTheDocument();
  expect(document.querySelectorAll(".deck-media-slot")).toHaveLength(2);
  expect(screen.getAllByRole("button", { name: "Add image" })).toHaveLength(2);
  // The blade opens on the new picture, which arrives selected.
  expect(screen.getByRole("dialog", { name: "Slide picture" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Move the picture" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Delete the picture" }));
  expect(document.querySelectorAll(".deck-media-slot")).toHaveLength(1);
  expect(screen.getByText("Deleted the picture from this slide. Undo brings it back.")).toBeInTheDocument();
  // The layout's own picture is still the layout's: deleting it offers the way back.
  fireEvent.click(document.querySelector(".deck-media-slot")!);
  fireEvent.click(screen.getByRole("button", { name: "Delete the image block" }));
  expect(document.querySelectorAll(".deck-media-slot")).toHaveLength(0);
  expect(screen.getByRole("button", { name: "Put back deleted blocks" })).toBeInTheDocument();
});

test("Ask AI in the add menu tells the model where to add, and places what it writes there", async () => {
  const requests = installChatCompletionFetchMock((payload) => {
    const messages = payload.messages as Array<{ content: string }>;
    const prompt = messages[0].content;
    const current = JSON.parse(prompt.slice(prompt.lastIndexOf("```json") + 7, prompt.lastIndexOf("```"))) as Record<string, unknown>;
    const added = Array.isArray(current.added) ? current.added : [];
    return [
      "```json",
      JSON.stringify({ slides: [{ ...current, added: [...added, { id: "text-new", text: "Key takeaway: revenue beat plan" }] }] }),
      "```",
    ].join("\n");
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  const title = screen.getByRole("textbox", { name: "Title slide title" });
  fireEvent.focus(title);
  title.innerHTML = "Quarterly review";
  fireEvent.input(title);

  const stage = document.querySelector<HTMLElement>(".deck-stage")!;
  fireEvent.contextMenu(stage, { clientX: 200, clientY: 440 });
  fireEvent.click(screen.getByRole("menuitem", { name: "Ask AI" }));
  expect(screen.queryByRole("menu", { name: "Add to this slide" })).not.toBeInTheDocument();
  const composer = screen.getByRole("dialog", { name: "Add to slide with AI" });
  expect(within(composer).getByPlaceholderText("Tell AI what to add to this slide…")).toBeInTheDocument();
  // The one-click choices are about adding, not rewriting the slide.
  expect(within(composer).queryByRole("option", { name: "Improve this slide" })).not.toBeInTheDocument();
  fireEvent.click(within(composer).getByRole("option", { name: "Add a key takeaway" }));

  fireEvent.click(await screen.findByRole("button", { name: "Accept AI suggestion" }));
  const added = await screen.findByRole("textbox", { name: "Added text box 1" });
  expect(added).toHaveTextContent("Key takeaway: revenue beat plan");
  // It lands where the author pointed, and the slide's own words are untouched.
  expect(added.style.left).toBe("200px");
  expect(added.style.top).toBe("440px");
  expect(screen.getByRole("textbox", { name: "Title slide title" })).toHaveTextContent("Quarterly review");

  const prompt = (requests[0] as { messages: Array<{ content: string }> }).messages[0].content;
  expect(prompt).toContain("The author pointed at an empty part of this slide");
  expect(prompt).toContain("Add a one-sentence key takeaway");
  expect(prompt).toMatch(/The space is about \d+ by \d+ pixels/);

  // An ordinary slide edit afterwards keeps the added box where it is, and is not told to add anything.
  fireEvent.click(screen.getByRole("button", { name: "Edit slide with AI" }));
  const editor = screen.getByRole("dialog", { name: "Edit slide with AI" });
  fireEvent.click(within(editor).getByRole("option", { name: "Improve this slide" }));
  fireEvent.click(await screen.findByRole("button", { name: "Accept AI suggestion" }));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Added text box 2" })).toBeInTheDocument());
  const kept = screen.getByRole("textbox", { name: "Added text box 1" });
  expect(`${kept.style.left},${kept.style.top}`).toBe("200px,440px");
  const second = (requests[1] as { messages: Array<{ content: string }> }).messages[0].content;
  expect(second).not.toContain("The author pointed at an empty part");
  // The model is shown the added box's words, never its position.
  expect(second).toContain('"id":"text-1","text":[{"text":"Key takeaway: revenue beat plan"}]');
  expect(second).not.toContain('"box"');
});

test("an added picture takes a web picture of its own and leaves the layout's picture and caption alone", async () => {
  let answer: (response: Response) => void = () => {};
  (globalThis.fetch as unknown as { mockImplementation: (implementation: typeof fetch) => void }).mockImplementation(
    () => new Promise<Response>((resolve) => { answer = resolve; }),
  );
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Image + caption" }));
  fireEvent.click(screen.getByRole("button", { name: "Add to this slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Picture" }));
  const blade = screen.getByRole("dialog", { name: "Slide picture" });
  fireEvent.change(within(blade).getByRole("textbox", { name: "Picture description" }), { target: { value: "harbor at dawn" } });
  fireEvent.click(within(blade).getByRole("button", { name: "Find web images" }));
  await act(async () => {
    answer(
      new Response(
        JSON.stringify({
          pictures: [
            {
              data_url: "data:image/jpeg;base64,SEFSQk9S",
              alt: "Boston Harbor",
              credit: "Sam Roe · Public domain · Wikimedia Commons",
              license: "Public domain",
              artist: "Sam Roe",
              source_url: "https://commons.wikimedia.org/wiki/File:Boston_Harbor.jpg",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
  });
  fireEvent.click(await within(blade).findByRole("button", { name: "Use Boston Harbor" }));

  // The added picture holds it; the layout's own picture is still empty, and
  // its caption is not filled from a picture that is not the layout's.
  const stage = document.querySelector<HTMLElement>(".deck-stage")!;
  expect(stage.querySelectorAll(".deck-media-image")).toHaveLength(1);
  expect(stage.querySelector(".deck-media-image")).toHaveAttribute("src", "data:image/jpeg;base64,SEFSQk9S");
  expect(stage.querySelectorAll(".deck-media-slot.has-image")).toHaveLength(1);
  expect(stage.querySelectorAll(".deck-media-slot.is-empty")).toHaveLength(1);
  expect(within(stage).getAllByText("No image yet")).toHaveLength(1);
  expect(within(stage).getByRole("button", { name: "Add image" })).toBeInTheDocument();
  expect(within(stage).getByRole("button", { name: "Replace image" })).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Image + caption slide caption" })).toHaveTextContent("");

  // The blade edits that picture's alt text, and no other.
  fireEvent.change(within(blade).getByRole("textbox", { name: "Picture alt text" }), { target: { value: "Boston Harbor at dawn" } });
  expect(stage.querySelector(".deck-media-image")).toHaveAttribute("alt", "Boston Harbor at dawn");

  // Removing the picture empties the added block and keeps the block.
  fireEvent.click(within(stage).getByRole("button", { name: "Remove" }));
  expect(stage.querySelectorAll(".deck-media-image")).toHaveLength(0);
  expect(stage.querySelectorAll(".deck-media-slot.is-empty")).toHaveLength(2);
  expect(screen.getByText("Slide image removed.")).toBeInTheDocument();
});

test("an added block moves with its grip, and a right-click is read from where the slide sits on screen", () => {
  installChatCompletionFetchMock("unused");
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  switchToDeckMode();
  const stage = document.querySelector<HTMLElement>(".deck-stage")!;
  // The slide is drawn 100 pixels in and 50 down.
  stage.getBoundingClientRect = () => ({ left: 100, top: 50, right: 1060, bottom: 590, width: 960, height: 540, x: 100, y: 50, toJSON: () => ({}) });
  fireEvent.contextMenu(stage, { clientX: 400, clientY: 480 });
  fireEvent.click(screen.getByRole("menuitem", { name: "Text box" }));
  const added = () => screen.getByRole("textbox", { name: "Added text box 1" });
  expect(`${added().style.left},${added().style.top}`).toBe("300px,430px");

  const title = screen.getByRole("textbox", { name: "Title slide title" });
  const titleLeft = title.style.left;
  fireEvent.keyDown(screen.getByRole("button", { name: "Move the text box" }), { key: "ArrowLeft", shiftKey: true });
  expect(`${added().style.left},${added().style.top}`).toBe("290px,430px");
  // Only that block moved.
  expect(screen.getByRole("textbox", { name: "Title slide title" }).style.left).toBe(titleLeft);
  fireEvent.click(screen.getByRole("button", { name: "Undo deck edit" }));
  expect(added().style.left).toBe("300px");
});

test("a starred drafting model survives mounts where it is temporarily unavailable", async () => {
  window.localStorage.setItem("aperture-document-draft-model-v1", "openrouter-openai-gpt-4o-mini");

  // Mount without the starred model in the usable list (bootstrap data not
  // loaded yet, or approvals filtered): the trigger falls back for display.
  const view = render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />,
  );
  expect(
    screen.getByRole("button", { name: "Document drafting model" }),
  ).not.toHaveTextContent("gpt-4o-mini");
  // The starred default is never overwritten by the display fallback.
  expect(window.localStorage.getItem("aperture-document-draft-model-v1")).toBe(
    "openrouter-openai-gpt-4o-mini",
  );

  // When the real agent list arrives on the same mount, the star wins again.
  view.rerender(
    <DocumentAssistantWorkspace
      data={dataWithApprovedDraftModel("openrouter-openai-gpt-4o-mini")}
      brandName="Aperture Chat"
    />,
  );
  await waitFor(() => {
    expect(
      screen.getByRole("button", { name: "Document drafting model" }),
    ).toHaveTextContent("OpenRouter: openai/gpt-4o-mini");
  });
});

test("history preview, archive, unarchive and confirmed deletion preserve the draft lifecycle", async () => {
  window.localStorage.setItem(SCOPED_DRAFT_CACHE_KEY, JSON.stringify([{
    id: 'history-audit', title: 'History audit', content: '<h1>History audit</h1><p>Preview passage.</p>',
    summary: 'A saved test draft', sourceLabel: 'Local draft', updatedAt: new Date().toISOString(), status: 'complete',
  }]));
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole('button', { name: 'Document history' }));
  const restore = screen.getByRole('button', { name: /Restore History audit from document history/ });
  fireEvent.focus(restore);
  await waitFor(() => expect(screen.getByRole('status', { name: 'Preview of History audit' })).toHaveTextContent('Preview passage.'));
  fireEvent.click(screen.getByRole('button', { name: 'Archive History audit' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: /Restore History audit from document history/ })).not.toBeInTheDocument());
  view.unmount();
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole('button', { name: 'Document history' }));
  fireEvent.click(screen.getByRole('button', { name: 'Archived', exact: true }));
  fireEvent.click(screen.getByRole('button', { name: 'Unarchive History audit' }));
  fireEvent.click(screen.getByRole('button', { name: 'Active', exact: true }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete History audit' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Delete draft' })).getByRole('button', { name: 'Cancel' }));
  expect(screen.getByRole('button', { name: /Restore History audit from document history/ })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Delete History audit' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Delete draft' })).getByRole('button', { name: 'Delete draft' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: /Restore History audit from document history/ })).not.toBeInTheDocument());
  expect(JSON.parse(window.localStorage.getItem(SCOPED_DRAFT_CACHE_KEY)!)).toEqual([]);
});

test('mode notch supports keyboard navigation', () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.keyDown(screen.getByRole('button', { name: 'Document', exact: true }), { key: 'ArrowRight' });
  expect(screen.getByRole('button', { name: 'Deck', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('returning from deck mode retains unsaved document edits', () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  const body = documentBody();
  body.innerHTML = '<h1>Working draft</h1><p>Unsaved passage retained.</p>';
  fireEvent.input(body);
  fireEvent.click(screen.getByRole('button', { name: 'Deck', exact: true }));
  fireEvent.click(screen.getByRole('button', { name: "Convert into slides" }));
  fireEvent.click(screen.getByRole('button', { name: 'Document', exact: true }));
  expect(documentText()).toContain('Unsaved passage retained.');
  expect(screen.getByRole('button', { name: 'Save version' })).toBeEnabled();
});

test('browser download remains available when a save picker is exposed', async () => {
  const downloads = installDownloadSpy();
  const picker = vi.fn();
  Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: picker });
  try {
    render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
    documentBody().innerHTML = '<h1>Download check</h1><p>Exported content.</p>';
    fireEvent.input(documentBody());
    fireEvent.click(screen.getByRole('button', { name: 'Save version' }));
    openExportDialog();
    fireEvent.change(screen.getByLabelText('Export destination'), { target: { value: 'download' } });
    fireEvent.click(screen.getByRole('button', { name: /Word document/ }));
    await waitFor(() => expect(downloads.downloads).toHaveLength(1));
    expect(picker).not.toHaveBeenCalled();
  } finally { downloads.restore(); }
});

test('MLA layout repairs a saved paper without a provider call and can be undone', () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  const editor = documentBody();
  editor.innerHTML = '<p>The validator has repeated findings.</p><p>[Student Name]</p><p>Teacher</p><p>History</p><p>[Date]</p><h2>River Crossing</h2><p>Keep this exact historical passage.</p>';
  fireEvent.input(editor);
  fireEvent.click(screen.getByRole('button', { name: 'Assistant settings' }));
  fireEvent.click(screen.getByRole('button', { name: 'Apply MLA layout' }));
  expect(documentText()).not.toContain('validator');
  expect(documentText()).toContain('Keep this exact historical passage.');
  expect(documentBody().querySelector('.document-mla-body')).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Undo document edit' }));
  expect(documentText()).toContain('The validator has repeated findings.');
});

test.each(['document', 'deck'] as const)('copy %s reports denied clipboard access and succeeds on retry', async (mode) => {
  const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const writeText = vi.fn().mockRejectedValueOnce(new Error('Permission denied')).mockResolvedValueOnce(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  try {
    render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
    documentBody().innerHTML = '<h1>Copy verification</h1><p>Preserved passage.</p>';
    fireEvent.input(documentBody());
    if (mode === 'deck') {
      fireEvent.click(screen.getByRole('button', { name: 'Deck', exact: true }));
      fireEvent.click(screen.getByRole('button', { name: 'Convert into slides' }));
    }
    openDocumentTools('More');
    const button = screen.getByRole('button', { name: mode === 'deck' ? 'Copy deck outline' : 'Copy document' });
    fireEvent.click(button);
    // Decks also report their server save in the save status; read the
    // workspace status line specifically.
    const statusLine = () =>
      screen.getAllByRole('status').filter((element) => element.getAttribute('aria-label') !== 'Save status')[0];
    await waitFor(() => expectProblem(/Could not access the clipboard\./));
    fireEvent.click(button);
    await waitFor(() => expect(statusLine()).toHaveTextContent(`${mode === 'deck' ? 'Deck outline' : 'Document'} copied to clipboard.`));
    expect(writeText.mock.calls[1][0]).toContain('Preserved passage.');
  } finally {
    if (previous) Object.defineProperty(navigator, 'clipboard', previous);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});

function serverDeckSnapshot(id: string, title: string, content: string, revision: number) {
  const snapshot = serverDraftSnapshot(id, title, content, revision);
  return {
    document: { ...snapshot.document, kind: "deck" },
    revision: { ...snapshot.revision, sanitizer_version: "deck-json-v1" },
  };
}

test("decks save to the server as kind deck and report Saved, conflicts, and size refusals honestly", async () => {
  let creates = 0;
  const calls = installDraftsApiFetchMock({
    create: (body) => {
      creates += 1;
      return jsonResponse(serverDeckSnapshot("deck-srv-1", String(body.title), String(body.content), 1), 201);
    },
    update: () => jsonResponse({ detail: "The draft changed before this update completed." }, 409),
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  documentBody().innerHTML = "<h1>Board deck</h1><p>Agenda item one.</p>";
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Deck", exact: true }));
  fireEvent.click(screen.getByRole("button", { name: "Convert into slides" }));

  await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Saved"));
  expect(within(screen.getByLabelText("Deck formatting")).getByRole("status", { name: "Save status" }))
    .toBe(serverSaveIndicator());
  const createCall = calls.find((call) => call.method === "POST");
  expect(createCall?.body).toMatchObject({ kind: "deck" });
  expect(String(createCall?.body?.content)).toContain('"schema":"aperture-deck-v1"');
  expect(screen.queryByText(/decks save on this device/)).not.toBeInTheDocument();
  const cached = storedDraftHistory().find((item) => item.serverId === "deck-srv-1") as Record<string, unknown> | undefined;
  expect(cached).toMatchObject({ serverId: "deck-srv-1", serverRevision: 1, kind: "deck" });
  expect(creates).toBe(1);

  // A second save is a CAS update; a 409 is an explicit conflict with a reload action.
  fireEvent.change(screen.getByLabelText("Document title"), { target: { value: "Board deck v2" } });
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Draft changed elsewhere"));
  expect(within(serverSaveIndicator()).getByRole("button", { name: "Reload server copy" })).toBeInTheDocument();
  expect(creates).toBe(1);
});

test("a server deck opened by id enters the deck editor bound to its server revision", async () => {
  const deck = JSON.stringify({
    schema: "aperture-deck-v1",
    title: "Kickoff",
    theme: {},
    slides: [
      { id: "s1", layout: "title", title: [{ text: "Kickoff" }], subtitle: [{ text: "Q4 plan" }], notes: "" },
      { id: "s2", layout: "title-bullets", title: [{ text: "Agenda" }], bullets: [{ runs: [{ text: "Roadmap review" }], level: 0 }], notes: "" },
    ],
  });
  const calls = installDraftsApiFetchMock({
    get: () => jsonResponse(serverDeckSnapshot("deck-srv-9", "Kickoff", deck, 3)),
    update: (_id, body) => jsonResponse(serverDeckSnapshot("deck-srv-9", "Kickoff", String(body.content), 4)),
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialServerDraftId="deck-srv-9" />);

  expect(await screen.findByRole("button", { name: "Document", exact: true })).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("button", { name: "Deck", exact: true })).toHaveAttribute("aria-pressed", "true"));
  expect(screen.getByLabelText("Document title")).toHaveValue("Kickoff");
  await waitFor(() => expect(serverSaveIndicator()).toHaveTextContent("Saved"));

  fireEvent.change(screen.getByLabelText("Document title"), { target: { value: "Kickoff (final)" } });
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
  const put = calls.find((call) => call.method === "PUT");
  expect(put?.url).toContain("/api/drafts/deck-srv-9");
  expect(put?.body).toMatchObject({ expected_revision: 3 });
  expect(String(put?.body?.content)).toContain("Roadmap review");
});


test("saved draft loading failures are visible and selecting the card retries", async () => {
  const saved = serverDraftSnapshot("open-retry", "Retry review", "<p>Recovered review.</p>", 1);
  let available = false;
  installDraftsApiFetchMock({ list: () => jsonResponse([saved.document]), get: () => available ? jsonResponse(saved) : offlineResponse() });
  render(<DocumentAssistantWorkspace data={sampleData} />);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Retry review/ }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not open");
  expect(screen.getAllByText("Document history")).toHaveLength(1);
  available = true;
  fireEvent.click(screen.getByRole("button", { name: /Restore Retry review/ }));
  await waitFor(() => expect(documentText()).toContain("Recovered review."));
});

test("slide layouts are directly browsable and applied to the selected slide", () => {
  render(<DocumentAssistantWorkspace data={sampleData} />);
  fireEvent.click(screen.getByRole("button", { name: "Deck" }));
  const gallery = screen.getByLabelText("Browse slide layouts");
  expect(within(gallery).getAllByRole("button")).toHaveLength(10);
  for (const layout of ["Statement", "Big number", "Picture + bullets"]) {
    expect(within(gallery).getByRole("button", { name: `Apply ${layout} layout` })).toBeInTheDocument();
  }
  fireEvent.click(within(gallery).getByRole("button", { name: "Apply Two columns layout" }));
  expect(within(gallery).getByRole("button", { name: "Apply Two columns layout" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "Deck starters & brand themes" }));
  expect(screen.getByLabelText("Deck starter templates")).toBeInTheDocument();
});


test("a theme restyles the slides' shapes, keeps their text, and can be undone", () => {
  const { container } = render(<DocumentAssistantWorkspace data={sampleData} />);
  fireEvent.click(screen.getByRole("button", { name: "Deck" }));
  const title = screen.getByRole("textbox", { name: "Title slide title" });
  title.innerHTML = "A title to keep";
  fireEvent.input(title);
  const stageShapes = () => Array.from(container.querySelectorAll(".deck-stage .deck-decoration"));
  // The classic look: one accent rule, no circles.
  expect(stageShapes()).toHaveLength(1);
  expect(container.querySelector(".deck-stage .deck-decoration.is-ellipse")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Themes", exact: true }));
  const themes = screen.getByRole("group", { name: "Deck themes" });
  expect(within(themes).getAllByRole("button")).toHaveLength(7);
  fireEvent.click(screen.getByRole("button", { name: "Apply Midnight theme" }));
  expect(screen.getByRole("textbox", { name: "Title slide title" })).toHaveTextContent("A title to keep");
  expect(screen.getByRole("button", { name: "Apply Midnight theme" })).toHaveAttribute("aria-pressed", "true");
  // Midnight draws circles, not a recolored rule.
  expect(container.querySelectorAll(".deck-stage .deck-decoration.is-ellipse")).toHaveLength(2);

  fireEvent.click(screen.getByRole("button", { name: "Undo deck edit" }));
  expect(screen.getByRole("button", { name: "Apply Aperture theme" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("textbox", { name: "Title slide title" })).toHaveTextContent("A title to keep");
  expect(container.querySelector(".deck-stage .deck-decoration.is-ellipse")).toBeNull();
});

test("local pending drafts can be archived without deleting their only copy", async () => {
  window.localStorage.setItem(SCOPED_DRAFT_CACHE_KEY, JSON.stringify([{
    id: "pending-archive", title: "Offline notes", content: "<p>Keep these notes.</p>",
    summary: "Local changes", sourceLabel: "Local draft", updatedAt: new Date().toISOString(),
    status: "complete", serverSavePending: true,
  }]));
  render(<DocumentAssistantWorkspace data={sampleData} />);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(screen.getByRole("button", { name: "Archive Offline notes" }));
  await waitFor(() => expect(storedDraftHistory().find(item => item.id === "pending-archive")).toMatchObject({archived: true, content: "<p>Keep these notes.</p>"}));
});


test("reopening the same document from deck mode rehydrates its newly mounted editor", async () => {
  const saved = serverDraftSnapshot("remount-doc", "Remount review", "<p>Document body survives mode changes.</p>", 1);
  installDraftsApiFetchMock({ list: () => jsonResponse([saved.document]), get: () => jsonResponse(saved) });
  render(<DocumentAssistantWorkspace data={sampleData} />);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Remount review/ }));
  await waitFor(() => expect(documentText()).toContain("Document body survives mode changes."));
  fireEvent.click(screen.getByRole("button", { name: "Deck" }));
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(screen.getByRole("button", { name: /Restore Remount review/ }));
  await waitFor(() => expect(documentText()).toContain("Document body survives mode changes."));
});


test("the deck starters shortcut opens its assistant drawer on a phone", () => {
  const width = window.innerWidth;
  window.innerWidth = 390;
  try {
    render(<DocumentAssistantWorkspace data={sampleData} />);
    fireEvent.click(screen.getByRole("button", { name: "Deck" }));
    fireEvent.click(screen.getByRole("button", { name: "Deck starters & brand themes" }));
    expect(screen.getByRole("dialog", { name: "Assistant workflow" })).toBeInTheDocument();
    expect(screen.getByLabelText("Deck starter templates")).toBeInTheDocument();
  } finally { window.innerWidth = width; }
});


test("restoring an old account draft rebuilds pages and keeps page numbers outside its body", async () => {
  const paragraph = "This restored paragraph remains part of the paper. ".repeat(30);
  const body = `<span class="document-page-label">Page 6</span><h2>Page 4 — Launch vehicle</h2>${Array.from({length: 8}, () => `<p>${paragraph}</p>`).join("")}<p>See page 4 of the reference.</p>`;
  const saved = serverDraftSnapshot("old-pagination", "Archived paper", body, 1);
  installDraftsApiFetchMock({ list: () => jsonResponse([saved.document]), get: () => jsonResponse(saved) });
  render(<DocumentAssistantWorkspace data={sampleData} />);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Archived paper/ }));
  await waitFor(() => expect(documentBody().querySelectorAll("section.document-page").length).toBeGreaterThan(1));
  expect(documentBody().querySelector(".document-page-label")).toBeNull();
  expect(documentText()).not.toContain("Page 6");
  expect(documentBody().querySelector("h2")).toHaveTextContent("Launch vehicle");
  expect(documentBody().querySelector("h2")).not.toHaveTextContent("Page 4");
  expect(documentText()).toContain("See page 4 of the reference.");
  const navigator = screen.getByRole("navigation", { name: /Page navigation/ });
  expect(documentBody()).not.toContainElement(navigator);
  expect(navigator).toHaveAttribute("aria-label", `Page navigation. Page 1 of ${documentBody().querySelectorAll("section.document-page").length}`);
});

test("restored explicit page breaks remain real boundaries without label text", async () => {
  const saved = serverDraftSnapshot("manual-pagination", "Manual breaks", "<p>First page.</p><hr class=\"document-page-break\"><p>Second page.</p>", 1);
  installDraftsApiFetchMock({ list: () => jsonResponse([saved.document]), get: () => jsonResponse(saved) });
  render(<DocumentAssistantWorkspace data={sampleData} />);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Manual breaks/ }));
  await waitFor(() => expect(documentBody().querySelectorAll("section.document-page")).toHaveLength(2));
  expect(documentBody().querySelectorAll("section.document-page")[1]).toHaveAttribute("data-page-break-before", "manual");
  expect(documentText()).toBe("First page.Second page.");
});

function chatHandoff(overrides: Partial<DraftHandoffRequest> = {}): DraftHandoffRequest {
  return {
    id: "handoff-1",
    kind: "document",
    prompt: "Write an essay about remote work for distributed teams",
    webSearch: false,
    modelId: null,
    knowledgeIds: [],
    attachments: [],
    chatContext: null,
    ...overrides,
  };
}

function dataWithTwoDraftModels() {
  const base = dataWithApprovedDraftModel("openrouter-openai-gpt-4o-mini");
  const model = base.models.find((item) => item.id === "openrouter-openai-gpt-4o-mini")!;
  return {
    ...base,
    models: [
      { ...model, id: "draft-first", name: "Draft first", is_custom: false },
      { ...model, id: "draft-second", name: "Draft second", is_custom: false },
    ],
  };
}

test("a request handed over from chat starts drafting once with its files and conversation", async () => {
  const requests = installChatCompletionFetchMock(
    "# Remote Work and the Modern Team\n\nTeams that write things down move faster.",
  ) as Array<Record<string, unknown>>;
  const started = vi.fn();
  const handoff = chatHandoff({
    attachments: [{ attachmentId: "upload-brief", name: "brief.docx", size: "2 KB", hasText: true }],
    chatContext: "User: Our churn fell to 2.1% in Q3.\n\nAssistant: Great news.",
  });
  const view = render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialRequest={handoff}
      onInitialRequestStarted={started}
    />,
  );

  await waitFor(() => expect(documentText()).toContain("Teams that write things down move faster."));
  expect(started).toHaveBeenCalledTimes(1);
  expect(requests).toHaveLength(1);
  const prompt = String((requests[0].messages as Array<{ content: string }>)[0].content);
  expect(prompt).toContain("User request: Write an essay about remote work for distributed teams");
  expect(prompt).toContain("<chat_conversation>\nUser: Our churn fell to 2.1% in Q3.");
  expect(requests[0].attachment_ids).toEqual(["upload-brief"]);
  expect(requests[0].web_enabled).toBe(false);
  expect(screen.getByText("brief.docx")).toBeInTheDocument();
  expect(screen.getByLabelText("Ask the document assistant")).toHaveValue("");

  // The same request arriving again (a re-render) never drafts twice, and
  // the chat conversation only shapes that first draft.
  view.rerender(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialRequest={handoff}
      onInitialRequestStarted={started}
    />,
  );
  await act(async () => {});
  expect(requests).toHaveLength(1);
  expect(started).toHaveBeenCalledTimes(1);
});

test("a deck handed over from chat is built in the deck editor", async () => {
  const requests = installChatCompletionFetchMock(fencedDeckJson()) as Array<Record<string, unknown>>;
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialRequest={chatHandoff({ kind: "deck", prompt: "Create a slide deck about our Boston expansion" })}
    />,
  );

  await waitFor(() => expect(screen.getByText("Slide 1 of 3")).toBeInTheDocument());
  expect(screen.getByRole("textbox", { name: /Title slide title/ })).toHaveTextContent("Boston Expansion");
  const prompt = String((requests[0].messages as Array<{ content: string }>)[0].content);
  expect(prompt).toContain("You are a presentation writer producing a slide deck");
  expect(prompt).toContain("Create a slide deck about our Boston expansion");
  expect(prompt).not.toContain("<chat_conversation>");
});

test("a handed-over request drafts with the chat's model unless a drafting default is starred", async () => {
  const requests = installChatCompletionFetchMock("# Memo\n\nSynthetic memo body.") as Array<Record<string, unknown>>;
  const first = render(
    <DocumentAssistantWorkspace
      data={dataWithTwoDraftModels()}
      brandName="Aperture Chat"
      initialRequest={chatHandoff({ modelId: "draft-second" })}
    />,
  );
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0].model).toBe("draft-second");
  first.unmount();

  window.localStorage.setItem("aperture-document-draft-model-v1", "draft-first");
  render(
    <DocumentAssistantWorkspace
      data={dataWithTwoDraftModels()}
      brandName="Aperture Chat"
      initialRequest={chatHandoff({ id: "handoff-2", modelId: "draft-second" })}
    />,
  );
  await waitFor(() => expect(requests).toHaveLength(2));
  expect(requests[1].model).toBe("draft-first");
});

test("opening export with unsaved edits asks to save them before any format is picked", async () => {
  const downloadSpy = installDownloadSpy();

  try {
    render(
      <DocumentAssistantWorkspace
        data={sampleData}
        brandName="Aperture Chat"
        initialDraft={{
          id: "chat-transfer-save-first",
          title: "Save First Draft",
          sourceLabel: "Save First Draft",
          createdAt: "9:17 AM",
          content: `# Save First Draft

The body arrives from the transfer and is already saved as Version 1.`,
        }}
      />,
    );

    const editor = documentBody();
    editor.innerHTML += "<p>An edit the user typed but has not saved.</p>";
    fireEvent.input(editor);

    openExportDialog();
    const panel = screen.getByRole("dialog", { name: "Export document" });
    // The save step is the first thing the panel shows, before any click.
    expect(within(panel).getByText("Save your edits first")).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole("button", { name: "Save version" }));

    expect(within(panel).queryByText("Save your edits first")).not.toBeInTheDocument();
    expect(within(panel).getByText(/Saved as Version 2/)).toBeInTheDocument();

    // Editing again retracts the confirmation and brings the save step back.
    editor.innerHTML += "<p>A second edit after that save.</p>";
    fireEvent.input(editor);
    expect(within(panel).queryByText(/Saved as Version 2/)).not.toBeInTheDocument();
    fireEvent.click(within(panel).getByRole("button", { name: "Save version" }));
    expect(within(panel).getByText(/Saved as Version 3/)).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole("button", { name: /Word document/ }));
    await waitFor(() => {
      expect(downloadSpy.downloads[0]).toMatchObject({ filename: "save-first-draft.docx" });
    });
    expect(within(panel).queryByText(/Saved as Version 3/)).not.toBeInTheDocument();
    const wordXml = await readBlobAsText(downloadSpy.downloads[0].blob);
    expect(wordXml).toContain("An edit the user typed but has not saved.");
    expect(wordXml).toContain("A second edit after that save.");
  } finally {
    downloadSpy.restore();
  }
});

test("the visual redline marks each change and draws fill-in blanks as lines, never struck-through underscores", async () => {
  // A Word import keeps its blanks as underscore runs.
  window.localStorage.setItem(SCOPED_DRAFT_CACHE_KEY, JSON.stringify([{
    id: "redline-blanks", title: "Site Agreement", summary: "Local changes", sourceLabel: "Local draft",
    updatedAt: new Date().toISOString(), status: "complete",
    content:
      `<p>The site is known as <span class="document-blank">____________</span> under this synthetic agreement.</p>` +
      `<p>This synthetic recital is dropped from the next version.</p>` +
      `<p>Signed: <span class="document-blank">________________</span></p>`,
  }]));
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Site Agreement/ }));
  await waitFor(() => expect(documentText()).toContain("known as"));

  const editor = documentBody();
  const paragraphs = Array.from(editor.querySelectorAll("p"));
  paragraphs[0].querySelector("span.document-blank")!.replaceWith(document.createTextNode("Willow Bend Commons"));
  paragraphs[1].remove();
  paragraphs[2].insertAdjacentHTML("afterend", "<p>A synthetic notice clause is new here.</p>");
  fireEvent.input(editor);
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  fireEvent.click(screen.getByRole("button", { name: "Compare versions" }));

  const redline = screen.getByRole("dialog", { name: "Visual redline" });
  const changed = redline.querySelector(".redline-row.is-changed .redline-text")!;
  expect(changed.textContent).toBe("The site is known as ____________ Willow Bend Commons under this synthetic agreement.");
  const [removedBlank] = Array.from(changed.querySelectorAll("del"));
  expect(removedBlank.textContent).toBe("____________");
  expect(removedBlank.className).toBe("redline-del redline-blank");
  expect(within(redline).getByText("Willow Bend Commons").className).toBe("redline-ins");
  // Whole paragraphs that were added or dropped are marked as a unit.
  expect(within(redline).getByText("This synthetic recital is dropped from the next version.").className).toBe("redline-del");
  expect(within(redline).getByText("A synthetic notice clause is new here.").className).toBe("redline-ins");
  // The untouched signature blank is drawn as a line too, with no change mark.
  expect(within(redline).getByText("________________").className).toBe("redline-blank");
});

/** The file behind an edit, served the way the attachment route serves it. */
function installEditFetchMock(reply: string, original: Response | (() => Response)) {
  const requests = installChatCompletionFetchMock(reply) as Array<Record<string, unknown>>;
  const chat = globalThis.fetch;
  const fetched: string[] = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.includes("/api/chat/attachments/")) return chat(input, init);
    fetched.push(url);
    return typeof original === "function" ? original() : original;
  }) as typeof fetch;
  return { requests, fetched };
}

function fileResponse(text: string) {
  return new Response(text, {
    status: 200,
    headers: { "Content-Disposition": 'attachment; filename="agreement.md"' },
  });
}

function editHandoff(overrides: Partial<DraftHandoffRequest> = {}) {
  return chatHandoff({
    kind: "edit",
    prompt: "Fill in the gaps with fake data",
    editTarget: { attachmentId: "upload-1", name: "agreement.md" },
    ...overrides,
  });
}

const AGREEMENT = "# Management Agreement\n\nThis agreement is between ____ and the Manager.\n\nThe term is one year.\n";

test("an edit handed over from chat opens the file and changes only what it must", async () => {
  const { requests, fetched } = installEditFetchMock(
    "@@ 2\nThis agreement is between Willow Harbor and the Manager.\n@@ end",
    fileResponse(AGREEMENT),
  );
  render(
    <DocumentAssistantWorkspace
      data={dataWithApprovedDraftModel("openrouter-openai-gpt-4o-mini")}
      brandName="Aperture Chat"
      initialRequest={editHandoff()}
    />,
  );

  await waitFor(() => expect(documentText()).toContain("Willow Harbor"));
  expect(fetched[0]).toContain("/api/chat/attachments/upload-1/original");
  expect(requests).toHaveLength(1);
  const prompt = String((requests[0].messages as Array<{ content: string }>)[0].content);
  expect(prompt).toContain("[1] Management Agreement");
  expect(prompt).toContain("[2] This agreement is between ____ and the Manager.");
  expect(prompt).toContain("Fill in the gaps with fake data");
  expect(requests[0].surface).toBe("draft");
  // Untouched blocks stay exactly as they opened.
  expect(documentBody().querySelector("h1")?.textContent).toBe("Management Agreement");
  expect(documentText()).toContain("The term is one year.");
  // The change is a new version, so the opened file stays one click away.
  expect((await screen.findAllByText(/Version 2 applied/)).length).toBeGreaterThan(0);
  // Each change stays lit and can be jumped to.
  const trail = await screen.findByRole("dialog", { name: "AI edit trail" });
  expect(within(trail).getAllByRole("listitem")).toHaveLength(1);
  expect(within(trail).getByText(/Willow Harbor/)).toBeInTheDocument();
});

test("an edit that needs no change says so and leaves the document alone", async () => {
  installEditFetchMock("@@ end", fileResponse(AGREEMENT));
  render(
    <DocumentAssistantWorkspace
      data={dataWithApprovedDraftModel("openrouter-openai-gpt-4o-mini")}
      brandName="Aperture Chat"
      initialRequest={editHandoff({ prompt: "Fix the typos" })}
    />,
  );

  expect((await screen.findAllByText(/nothing needed to change/i)).length).toBeGreaterThan(0);
  expect(documentText()).toMatch(/This agreement is between\s+and the Manager\./);
});

test("a reply cut off partway changes nothing", async () => {
  installEditFetchMock("@@ 2\nThis agreement is between Willow", fileResponse(AGREEMENT));
  render(
    <DocumentAssistantWorkspace
      data={dataWithApprovedDraftModel("openrouter-openai-gpt-4o-mini")}
      brandName="Aperture Chat"
      initialRequest={editHandoff()}
    />,
  );

  expect((await screen.findAllByText(/stopped before it finished/i)).length).toBeGreaterThan(0);
  expect(documentText()).toMatch(/This agreement is between\s+and the Manager\./);
});

test("a file whose original is gone says what to do and keeps the request", async () => {
  const { requests } = installEditFetchMock(
    "@@ end",
    new Response(JSON.stringify({ detail: "No stored file for this attachment." }), { status: 404 }),
  );
  render(
    <DocumentAssistantWorkspace
      data={dataWithApprovedDraftModel("openrouter-openai-gpt-4o-mini")}
      brandName="Aperture Chat"
      initialRequest={editHandoff()}
    />,
  );

  expect((await screen.findAllByText(/Could not open agreement\.md/)).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/Attach it again/).length).toBeGreaterThan(0);
  expect(requests).toHaveLength(0);
  expect(screen.getByLabelText("Ask the document assistant")).toHaveValue("Fill in the gaps with fake data");
});

test("an edit that asks for a new look goes through a full revision", async () => {
  const { requests } = installEditFetchMock(
    "# Management Agreement\n\n- The term is one year.\n- This agreement is between ____ and the Manager.",
    fileResponse(AGREEMENT),
  );
  render(
    <DocumentAssistantWorkspace
      data={dataWithApprovedDraftModel("openrouter-openai-gpt-4o-mini")}
      brandName="Aperture Chat"
      initialRequest={editHandoff({ prompt: "Turn these paragraphs into a bulleted list" })}
    />,
  );

  await waitFor(() => expect(requests).toHaveLength(1));
  const prompt = String((requests[0].messages as Array<{ content: string }>)[0].content);
  expect(prompt).toContain("Revision request: Turn these paragraphs into a bulleted list");
  expect(prompt).not.toContain("block by block");
});
