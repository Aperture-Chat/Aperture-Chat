import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import { searchKnowledge } from "../lib/api/knowledge";
import { citationDestination } from "../lib/citationTargets";
import type { BootstrapData, KnowledgeBase, KnowledgeDocument } from "../lib/types";
import { KnowledgeLibrary } from "./KnowledgeLibrary";

const uploadMock = vi.hoisted(() => vi.fn());
vi.mock("../lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/api")>()),
  uploadKnowledgeFile: uploadMock,
}));

const NOT_AVAILABLE = /That knowledge base is not available/;

function base(id: string, name: string, overrides: Partial<KnowledgeBase> = {}): KnowledgeBase {
  return {
    id,
    name,
    description: "Uploaded files.",
    source: "Uploaded files",
    source_type: "upload",
    linked_sources: [],
    connector_id: "upload",
    status: "synced",
    document_count: 1,
    last_sync: "Dec 20, 2026, 9:00 PM UTC",
    acl: "Groups: Litigation",
    owner_group_id: "group-litigation",
    owner_user_id: sampleData.me.id,
    enabled: true,
    ...overrides,
  };
}

const LEASES = base("kb-leases", "Leases");
const POLICIES = base("kb-policies", "Policies");

type Hit = Record<string, unknown>;
let asked: unknown[] = [];

function stubFetch({ hits = [], searchStatus = 200 }: { hits?: Hit[]; searchStatus?: number } = {}) {
  asked = [];
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/api/knowledge/search")) {
      asked.push(JSON.parse(String(init?.body)));
      return searchStatus === 200
        ? reply({ query: "", knowledge_config_ids: [], hits })
        : reply({ detail: "Knowledge access is turned off for your groups." }, searchStatus);
    }
    if (url.endsWith("/api/knowledge/limits")) {
      return reply({ upload_max_mb: 250, max_extracted_chars: 10_000_000, ocr_enabled: true, ocr_max_pages: 250, semantic_search: "on" });
    }
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    if (url.includes("/documents")) return reply([]);
    if (url.includes("/index-status")) {
      return reply({ semantic_search: "on", total_chunks: 0, pending_chunks: 0, pending_by_document: {} });
    }
    return reply({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

type Shown = { openConfigId?: string; bases: KnowledgeBase[] };

/** The library as a page would hold it; `show` changes the address or the bases. */
function renderLibrary(initial: Shown, onOpenConfigChange = vi.fn()) {
  let show: (next: Partial<Shown>) => void = () => {};
  function Page() {
    const [shown, setShown] = useState(initial);
    show = (next) => setShown((current) => ({ ...current, ...next }));
    const data: BootstrapData = {
      ...sampleData,
      me: { ...sampleData.me, role: "TENANT_ADMIN" },
      knowledgeBases: shown.bases,
    };
    return (
      <KnowledgeLibrary
        data={data}
        openConfigId={shown.openConfigId}
        onOpenConfigChange={onOpenConfigChange}
        onDataChange={(updater) =>
          setShown((current) => ({ ...current, bases: updater({ ...data, knowledgeBases: current.bases }).knowledgeBases }))
        }
      />
    );
  }
  render(<Page />);
  return { onOpenConfigChange, show: (next: Partial<Shown>) => act(() => show(next)) };
}

const openedBase = () => screen.queryByRole("heading", { level: 2, name: /Leases|Policies/ })?.textContent ?? null;
const isList = () => screen.queryByRole("searchbox", { name: "Search knowledge bases" }) !== null;

beforeEach(() => {
  uploadMock.mockReset();
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------- address

test("an address that names a knowledge base opens it with its files", async () => {
  const fetchMock = stubFetch();
  renderLibrary({ openConfigId: "kb-policies", bases: [LEASES, POLICIES] });

  expect(openedBase()).toBe("Policies");
  await waitFor(() =>
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContainEqual(
      expect.stringMatching(/\/api\/knowledge\/kb-policies\/documents$/),
    ),
  );
  expect(screen.queryByText(NOT_AVAILABLE)).not.toBeInTheDocument();
});

test("the library follows the address while it is open", async () => {
  stubFetch();
  const { show } = renderLibrary({ openConfigId: "kb-leases", bases: [LEASES, POLICIES] });

  show({ openConfigId: "kb-policies" });
  expect(openedBase()).toBe("Policies");

  show({ openConfigId: undefined });
  expect(isList()).toBe(true);
  expect(screen.queryByText(NOT_AVAILABLE)).not.toBeInTheDocument();
});

test("an address to a base the person cannot see shows the list and says so", () => {
  stubFetch();
  const { show } = renderLibrary({ openConfigId: "kb-secret", bases: [LEASES] });

  expect(isList()).toBe(true);
  expect(screen.getByRole("status")).toHaveTextContent(NOT_AVAILABLE);
  expect(document.body).not.toHaveTextContent("kb-secret");

  show({ openConfigId: "kb-leases" });
  expect(openedBase()).toBe("Leases");
});

test("someone with no knowledge bases at all is still told the address leads nowhere", () => {
  stubFetch();
  renderLibrary({ openConfigId: "kb-secret", bases: [] });

  expect(screen.getByRole("status")).toHaveTextContent(NOT_AVAILABLE);
});

test("a base that is removed while open gives way to the list and the same line", () => {
  stubFetch();
  const { show } = renderLibrary({ openConfigId: "kb-leases", bases: [LEASES, POLICIES] });

  show({ bases: [POLICIES] });

  expect(isList()).toBe(true);
  expect(screen.getByRole("status")).toHaveTextContent(NOT_AVAILABLE);
});

test("opening and leaving a base are reported so the address can follow", () => {
  stubFetch();
  const { onOpenConfigChange } = renderLibrary({ bases: [LEASES, POLICIES] });

  fireEvent.click(screen.getByRole("button", { name: "Leases" }));
  expect(onOpenConfigChange.mock.calls).toEqual([["kb-leases"]]);

  fireEvent.click(screen.getByRole("button", { name: "All knowledge bases" }));
  expect(onOpenConfigChange.mock.calls).toEqual([["kb-leases"], [null]]);
  expect(isList()).toBe(true);
});

test("following the address is not reported back as something the person did", () => {
  stubFetch();
  const { onOpenConfigChange, show } = renderLibrary({ openConfigId: "kb-leases", bases: [LEASES, POLICIES] });
  show({ openConfigId: "kb-policies" });
  show({ openConfigId: undefined });

  expect(onOpenConfigChange).not.toHaveBeenCalled();
});

test("deleting the open base leaves its address", async () => {
  stubFetch();
  const { onOpenConfigChange } = renderLibrary({ openConfigId: "kb-leases", bases: [LEASES, POLICIES] });

  fireEvent.click(screen.getByRole("button", { name: "More actions for Leases" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Delete knowledge base/ }));

  await waitFor(() => expect(onOpenConfigChange).toHaveBeenLastCalledWith(null));
  expect(await screen.findByText("Leases was deleted.")).toBeInTheDocument();
  expect(isList()).toBe(true);
});

// ------------------------------------------------------- files already here

test("a file that was already there is not reported as added", async () => {
  stubFetch();
  const record = { id: LEASES.id, tenant_id: "tenant-example", name: LEASES.name, source_type: "upload", connector_config_id: null, enabled: true, acl_group_ids: [], owner_user_id: null, secret_set: false, settings: {} };
  uploadMock.mockResolvedValue({
    config: record,
    documents: [] satisfies KnowledgeDocument[],
    status: "synced",
    synced_at: "now",
    provider_status: "unchanged",
    provider_message: "lease.txt is already in this knowledge base, so it was not added again.",
  });
  renderLibrary({ openConfigId: "kb-leases", bases: [LEASES] });

  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files: [new File(["The lease."], "lease.txt", { type: "text/plain" })] },
  });

  const uploads = await screen.findByRole("region", { name: "Uploads" });
  await within(uploads).findByText(/Not added · lease.txt is already in this knowledge base/);
});

// --------------------------------------------------------- test a question

const HIT: Hit = {
  id: "chunk-7",
  knowledge_config_id: "kb-leases",
  document_id: "doc-lease",
  source_name: "Harbor lease.pdf",
  source_uri: "upload://x",
  source_type: "upload",
  text: "The landlord repairs the roof.",
  page_start: 4,
  page_end: 4,
  locator: "Page 4",
  score: 12.3,
};

function openQuestions(overrides: Partial<KnowledgeBase> = {}) {
  renderLibrary({ openConfigId: "kb-leases", bases: [{ ...LEASES, ...overrides }] });
  const tab = screen.getByRole("tab", { name: "Test a question" });
  fireEvent.mouseDown(tab);
  fireEvent.click(tab);
}

function ask(question: string) {
  fireEvent.change(screen.getByRole("textbox", { name: "Your question" }), { target: { value: question } });
  fireEvent.click(screen.getByRole("button", { name: /Show matches/ }));
}

test("testing a question shows the passages this base would answer with, and where they are", async () => {
  stubFetch({ hits: [HIT, { ...HIT, id: "chunk-9", source_name: "Rider.txt", text: "Repairs are shared.", page_start: null, page_end: null, locator: null }] });
  openQuestions();

  ask("  Who repairs the roof? ");

  const found = await screen.findByRole("region", { name: "Search matches" });
  expect(asked).toEqual([{ query: "Who repairs the roof?", knowledge_config_ids: ["kb-leases"], limit: 4 }]);
  expect(within(found).getByText("2 matches found (most relevant first)")).toBeInTheDocument();
  const [first, second] = within(found).getAllByRole("listitem");
  expect(first).toHaveTextContent("Harbor lease.pdf");
  expect(first).toHaveTextContent("Page 4");
  expect(first).toHaveTextContent("The landlord repairs the roof.");
  expect(second).toHaveTextContent("Repairs are shared.");
  expect(within(first).getByRole("button", { name: "Open Harbor lease.pdf, Page 4" })).toBeInTheDocument();
});

test("opening a passage found marks all of it, since no reply picked out a sentence", async () => {
  stubFetch({ hits: [HIT] });

  const [found] = await searchKnowledge(sampleData.me.id, "kb-leases", "Who repairs the roof?");

  expect(citationDestination(found)).toEqual({
    kind: "viewer",
    request: expect.objectContaining({ documentId: "doc-lease", chunkId: "chunk-7", passage: HIT.text, pageHint: 4 }),
  });
});

test("a question with no answer here says so plainly", async () => {
  stubFetch({ hits: [] });
  openQuestions();

  ask("What is the capital of France?");

  expect(await screen.findByText(/No matching results were found in this knowledge base/)).toBeInTheDocument();
});

test("a question that could not be tested says why and can be asked again", async () => {
  stubFetch({ searchStatus: 403 });
  openQuestions();

  ask("Who repairs the roof?");

  expect(await screen.findByRole("alert")).toHaveTextContent("Knowledge access is turned off for your groups.");
  expect(screen.getByRole("textbox", { name: "Your question" })).toHaveValue("Who repairs the roof?");
  expect(screen.getByRole("button", { name: /Show matches/ })).toBeEnabled();
});

test("an empty question is not sent", () => {
  stubFetch();
  openQuestions();

  ask("   ");

  expect(asked).toEqual([]);
});

test("a base that is off says to turn it on first", () => {
  stubFetch();
  openQuestions({ enabled: false });

  expect(screen.queryByRole("textbox", { name: "Your question" })).not.toBeInTheDocument();
  expect(screen.getByText(/Turn this knowledge base on to test a question/)).toBeInTheDocument();
});
