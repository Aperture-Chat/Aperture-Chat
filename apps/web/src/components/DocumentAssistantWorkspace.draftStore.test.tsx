import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import { limitBrowserStorage } from "../lib/__fixtures__/browserStorageQuota";
import { draftFlowHtml } from "../lib/draftPageLayout";
import { draftContentDigest, draftCreateKey, HELD_COPY_BUDGET_CHARS, holdsAccountCopy, saveScopedDraftCache, writeMakingRoomFromDrafts } from "../lib/draftServerSync";
import { blankSlideDeck, serializeSlideDeck } from "../lib/deck/deckModel";
import { blankWorkbook, serializeWorkbook } from "../lib/sheet/sheetModel";
import type { DraftHandoffRequest } from "../lib/draftHandoff";
import type { DraftImportPayload } from "./DocumentAssistantWorkspace";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";
import { summarizeUnsyncedWork } from "./UnsyncedWorkBadge";

// Where a draft is kept: one account draft per transfer from chat, and a
// browser copy that never costs the person work when the browser's storage
// is full. These tests use the workspace the way a person does and read what
// reached the account and what stayed in the browser.

type Sent = { url: string; method: string; body: Record<string, unknown> | null };

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}

function serverDraft(id: string, title: string, content: string, revision: number, kind = "document") {
  const now = "2026-12-01T12:00:00Z";
  return {
    document: { id, tenant_id: "tenant-example", owner_user_id: "user-admin", matter_id: null, title, kind, current_revision: revision, created_at: now, updated_at: now },
    revision: { draft_id: id, tenant_id: "tenant-example", owner_user_id: "user-admin", revision, title, content, content_sha256: "0".repeat(64), sanitizer_version: "sanitized-html-v1", created_at: now },
  };
}

type Request = Sent & { draftId: string | undefined };

const SHARING = { owner: { id: "user-admin", display_name: "Alex Morgan", email: "alex@example.test" }, role: "owner", can_manage: true, matter_bound: false, groups: [], people: [] };

type Account = {
  /** Drafts the account lists, by number (`account-<n>`, "Picture memo <n>"). */
  listed?: number[];
  /** What reading a draft returns. */
  read?: { title: string; content: string; updatedAt: string };
  /** Drafts deleted on the account. */
  missing?: string[];
};

function listedDrafts(numbers: number[]) {
  return numbers.map((n) => ({ ...serverDraft(`account-${n}`, `Picture memo ${n}`, "", 2).document, updated_at: `2026-11-0${n}T12:00:00.000Z` }));
}

function readDraft(draftId: string, account: Account) {
  if (account.missing?.includes(draftId)) return json({ detail: "Draft not found." }, 404);
  const read = account.read ?? { title: "Picture memo 1", content: "<p>Picture memo 1 as the account keeps it.</p>", updatedAt: "2026-12-01T12:00:00Z" };
  const answer = serverDraft(draftId, read.title, read.content, 2);
  return json({ ...answer, document: { ...answer.document, updated_at: read.updatedAt } });
}

/** The account's answers to draft requests: each new draft gets its own id,
 * an update moves the revision on, and a read returns the account's copy. */
function draftAnswer(request: Request, created: number, account: Account) {
  const { method, draftId } = request;
  const { title, content, kind = "document", expected_revision: expected } = (request.body ?? {}) as Record<string, string>;
  if (method === "POST") return json(serverDraft(`draft-${created}`, title, content, 1, kind), 201);
  if (!draftId) return account.listed ? json(listedDrafts(account.listed)) : json({ error: "offline" }, 503);
  if (method === "PUT") return json(serverDraft(draftId, title, content, Number(expected) + 1));
  return readDraft(draftId, account);
}

function chatAnswer(reply: string, options: { providerDown?: boolean; aiReply?: Promise<Response> }) {
  if (options.aiReply) return options.aiReply;
  if (options.providerDown) return json({ error: "provider down" }, 503);
  return json({ choices: [{ message: { role: "assistant", content: reply } }], citations: [] });
}

function readRequest(input: RequestInfo | URL, init?: RequestInit): Sent {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
  return { url, method: (init?.method ?? "GET").toUpperCase(), body };
}

/** Stands in for the account: drafts are created (each with its own id),
 * updated, listed, read, and archived; `offline` makes every draft request
 * fail until `goOnline`. Every request is kept. */
function install(options: { offline?: boolean; reply?: string; providerDown?: boolean; aiReply?: Promise<Response> } & Account = {}) {
  const sent: Sent[] = [];
  let created = 0;
  let offline = Boolean(options.offline);
  const reply = options.reply ?? "# Memo\n\nSynthetic memo body.";
  const fetchMock = globalThis.fetch as unknown as { mockImplementation: (implementation: typeof fetch) => void };
  fetchMock.mockImplementation(async (input, init) => {
    const request = readRequest(input, init);
    sent.push(request);
    const sharing = request.url.match(/\/api\/drafts\/([^/?]+)\/sharing$/);
    if (sharing) return json({ draft_id: sharing[1], ...SHARING });
    if (request.url.endsWith("/api/chat/complete")) return chatAnswer(reply, options);
    const archive = request.url.match(/\/api\/drafts\/([^/?]+)\/archive\?/);
    if (archive && !offline) return json({ ...serverDraft(archive[1], "Archived", "", 2).document, archived: true });
    const draft = request.url.match(/\/api\/drafts(?:\/([^/?]+))?$/);
    if (!draft || offline) return json({ error: "offline" }, 503);
    if (request.method === "POST") created += 1;
    return draftAnswer({ ...request, draftId: draft[1] }, created, options);
  });
  return {
    goOnline: () => {
      offline = false;
    },
    asked: (path: string) => sent.filter((request) => request.url.endsWith(path)),
    listed: () => sent.filter((request) => request.url.endsWith("/api/drafts") && request.method === "GET"),
    creates: () => sent.filter((request) => /\/api\/drafts$/.test(request.url) && request.method === "POST"),
  };
}

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("aperture-ask-when-unclear-user-admin", "off");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const CACHE_KEY = "aperture-drafts-cache-v2:tenant-example:user-admin";

type BrowserCopy = { id: string; title: string; content: string; serverId?: string | null; serverSavePending?: boolean; updatedAt: string; status?: string; kind?: string };

function browserCopies(): BrowserCopy[] {
  return JSON.parse(window.localStorage.getItem(CACHE_KEY) ?? "[]") as BrowserCopy[];
}

const pause = (ms: number) => act(() => new Promise((resolve) => window.setTimeout(resolve, ms)));

const REPLY = "# Harbor memo\n\nThe light at dawn.\n\n| Pier | Boats |\n| --- | --- |\n| North | 4 |";

function transfer(format: DraftImportPayload["format"]): DraftImportPayload {
  return { id: `reply-${format}`, title: "Harbor memo", sourceLabel: "transferred chat", createdAt: "7:11 PM", content: REPLY, format };
}

test.each(["document", "deck", "spreadsheet"] as const)(
  "one chat reply sent to Drafts as a %s makes one account draft, even when React runs the opening twice",
  async (format) => {
    const api = install();
    render(
      <StrictMode>
        <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialDraft={transfer(format)} />
      </StrictMode>,
    );
    await waitFor(() => expect(screen.getByRole("status", { name: "Save status" })).toHaveTextContent("Saved"));
    await pause(50);
    expect(api.creates()).toHaveLength(1);
    // The browser keeps one copy too, bound to that account draft.
    expect(browserCopies().map((entry) => entry.serverId)).toEqual(["draft-1"]);
  },
);

test("a workspace kept open opens each new transfer, and never the same transfer twice", async () => {
  const api = install();
  const opened = vi.fn();
  const workspace = (draft: DraftImportPayload | null) => (
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialDraft={draft} onInitialDraftOpened={opened} />
  );
  const view = render(workspace(transfer("document")));
  await waitFor(() => expect(api.creates()).toHaveLength(1));
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));

  view.rerender(workspace(null));
  view.rerender(workspace(transfer("document")));
  await pause(50);
  expect(api.creates()).toHaveLength(1);

  view.rerender(workspace({ ...transfer("document"), id: "reply-sent-again" }));
  await waitFor(() => expect(api.creates()).toHaveLength(2));
  expect(opened).toHaveBeenCalledTimes(2);
});

test("a request handed over from chat writes one draft, even when React runs the opening twice", async () => {
  const api = install({ reply: "# Remote Work\n\nTeams that write things down move faster." });
  const handoff: DraftHandoffRequest = {
    id: "handoff-1",
    kind: "document",
    prompt: "Write an essay about remote work for distributed teams",
    webSearch: false,
    modelId: null,
    knowledgeIds: [],
    attachments: [],
    chatContext: null,
  };
  render(
    <StrictMode>
      <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialRequest={handoff} />
    </StrictMode>,
  );
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Document body" })).toHaveTextContent("Teams that write things down move faster."));
  await waitFor(() => expect(screen.getByRole("status", { name: "Save status" })).toHaveTextContent("Saved"));
  await pause(50);
  expect(api.asked("/api/chat/complete")).toHaveLength(1);
  expect(api.creates()).toHaveLength(1);
});

/* A full browser. The quota is scaled down (copies of 100,000 characters
 * under a 330,000-character limit) so the tests stay quick; the rule does not
 * depend on size, and the real 5 MB limit with picture-sized drafts is
 * checked in Chromium (tmp/export-fixes/opus-store/realQuota.py). */
const QUOTA = 330_000;
const COPY_CHARS = 100_000;

/** A draft already saved on the account whose browser copy is `chars` long
 * (a draft with its pictures stored in it), recorded as the account's copy. */
function accountCopy(index: number, chars = COPY_CHARS, body = `<p>${"A".repeat(chars)}</p>`): BrowserCopy & Record<string, unknown> {
  return {
    id: `kept-${index}`,
    title: `Picture memo ${index}`,
    summary: "Pictures stored with the draft",
    sourceLabel: "transferred chat",
    content: body,
    updatedAt: `2026-11-0${index}T12:00:00.000Z`,
    status: "complete",
    serverId: `account-${index}`,
    serverRevision: 2,
    serverSavePending: false,
    serverContentDigest: draftContentDigest(body),
  };
}

const LONG_REPLY = `# Harbor memo\n\n${"The light at dawn. ".repeat(3_000)}`;

function fillBrowserCopies() {
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([3, 2, 1].map((index) => accountCopy(index))));
}

function transferLongReply() {
  return render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{ id: "reply-long", title: "Harbor memo", sourceLabel: "transferred chat", createdAt: "7:11 PM", content: LONG_REPLY }}
    />,
  );
}

const saveStatus = () => screen.getByRole("status", { name: "Save status" });

/** The status word and the reason it shows when pointed at. */
function keptOnThisDevice() {
  expect(saveStatus()).toHaveTextContent("Local only");
  expect(saveStatus().querySelector("[data-tooltip]")).toHaveAttribute("data-tooltip", expect.stringContaining("Your changes are kept on this device."));
}

const contentOf = (id: string) => browserCopies().find((entry) => entry.id === id)?.content;

test("with the browser's storage full and the account out of reach, a new draft is still kept on this device", async () => {
  fillBrowserCopies();
  install({ offline: true });
  limitBrowserStorage(QUOTA);
  transferLongReply();

  await waitFor(keptOnThisDevice);
  expect(saveStatus()).not.toHaveTextContent("browser storage could not keep a copy");
  const harbor = browserCopies().find((entry) => entry.title === "Harbor memo");
  expect(harbor?.content).toContain("The light at dawn.");
  expect(harbor?.serverId ?? null).toBeNull();
  // Room came from the copy used longest ago, which the account holds; the others stay whole.
  expect(contentOf("kept-1")).toBe("");
  expect(contentOf("kept-2")).toHaveLength(COPY_CHARS + 7);
  expect(contentOf("kept-3")).toHaveLength(COPY_CHARS + 7);
});

test("with the browser's storage full, a draft saved on the account keeps its browser copy too", async () => {
  fillBrowserCopies();
  install();
  limitBrowserStorage(QUOTA);
  transferLongReply();

  await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));
  await pause(50);
  const harbor = browserCopies().find((entry) => entry.title === "Harbor memo");
  expect(harbor).toMatchObject({ serverId: "draft-1", serverSavePending: false });
  expect(harbor?.content).toContain("The light at dawn.");
  expect(contentOf("kept-1")).toBe("");
});

test("with storage turned off and the account out of reach, the person is told the draft is only in this window", async () => {
  install({ offline: true });
  vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
    throw new DOMException("Storage access is denied.", "SecurityError");
  });
  transferLongReply();

  await waitFor(() => expect(saveStatus().querySelector("[data-tooltip]")).toHaveAttribute("data-tooltip", expect.stringContaining("browser storage could not keep a copy")));
});

test("after a reload, a draft whose browser copy made room opens from the account, and keeps its copy once opened", async () => {
  fillBrowserCopies();
  const accountBody = `<p>Picture memo 1 as the account keeps it. ${"B".repeat(COPY_CHARS)}</p>`;
  const api = install({ offline: true, listed: [1, 2, 3], read: { title: "Picture memo 1", content: accountBody, updatedAt: "2026-11-01T12:00:00Z" } });
  limitBrowserStorage(QUOTA);
  const first = transferLongReply();
  await waitFor(keptOnThisDevice);
  expect(contentOf("kept-1")).toBe("");

  first.unmount();
  api.goOnline();
  const listedBefore = api.listed().length;
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  await waitFor(() => expect(api.listed()).toHaveLength(listedBefore + 1));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Picture memo 1/ }));

  await waitFor(() => expect(screen.getByRole("textbox", { name: "Document body" })).toHaveTextContent("Picture memo 1 as the account keeps it."));
  expect(api.asked("/api/drafts/account-1").length).toBeGreaterThan(0);
  // The draft just opened is the one used most recently: another copy made room for it.
  expect(contentOf("kept-1")).toContain("Picture memo 1 as the account keeps it.");
  expect(browserCopies().filter((entry) => entry.content === "")).toHaveLength(1);
});

test("a copy whose account draft was deleted elsewhere is kept whole, and opens from this device", async () => {
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([accountCopy(3), accountCopy(2), { ...accountCopy(1), title: "Deleted elsewhere" }]));
  const api = install({ listed: [2, 3] });
  limitBrowserStorage(QUOTA);
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await waitFor(() => expect(api.listed()).toHaveLength(1));
  await pause(20);

  const editor = screen.getByRole("textbox", { name: "Document body" });
  editor.innerHTML = `<p>New memo. ${"N".repeat(60_000)}</p>`;
  fireEvent.input(editor);
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));

  expect(contentOf("kept-1")).toHaveLength(COPY_CHARS + 7);
  expect(browserCopies().filter((entry) => entry.content === "").map((entry) => entry.id)).toEqual(["kept-2"]);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Deleted elsewhere/ }));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Document body" }).textContent).toMatch(/^A{100}/));
});

test("a stub whose account draft is gone says so when it cannot be opened", async () => {
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([{ ...accountCopy(1), content: "", serverRevision: null, serverListedRevision: 2, serverContentStale: true, serverContentDigest: undefined }]));
  install({ missing: ["account-1"] });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Picture memo 1/ }));

  expect(await screen.findByRole("alert")).toHaveTextContent("“Picture memo 1” is no longer in your account.");
});

test("a copy that made room can still be archived", async () => {
  fillBrowserCopies();
  const api = install({ offline: true });
  limitBrowserStorage(QUOTA);
  const first = transferLongReply();
  await waitFor(keptOnThisDevice);
  first.unmount();
  api.goOnline();

  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(await screen.findByRole("button", { name: "Archive Picture memo 1" }));

  await waitFor(() => expect(api.asked("/api/drafts/account-1/archive?expected_revision=2&archived=true")).toHaveLength(1));
});

test("an older workbook copy that made room still shows as a spreadsheet", async () => {
  const workbook = serializeWorkbook(blankWorkbook());
  const { kind: _kind, ...workbookCopy } = { ...accountCopy(1, 0, workbook), title: "Budget workbook", kind: undefined };
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([accountCopy(3), accountCopy(2), workbookCopy]));
  install({ offline: true });
  limitBrowserStorage(240_000);
  const first = transferLongReply();
  await waitFor(keptOnThisDevice);
  expect(contentOf("kept-1")).toBe("");

  first.unmount();
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  const card = await screen.findByRole("button", { name: /Restore Budget workbook/ });
  expect(card.querySelector(".lucide-sheet")).not.toBeNull();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/** Opens a draft from the history panel of the workspace in `scope`. */
async function openFromHistory(scope: HTMLElement, title: string) {
  fireEvent.click(within(scope).getByRole("button", { name: "Document history" }));
  fireEvent.click(await within(scope).findByRole("button", { name: new RegExp(`Restore ${title}`) }));
}

function askAssistant(scope: HTMLElement, instruction: string) {
  fireEvent.change(within(scope).getByLabelText("Ask the document assistant"), { target: { value: instruction } });
  fireEvent.click(within(scope).getByRole("button", { name: "Apply instruction" }));
}

test("edits the account has not received are never emptied to make room, even after a failed assistant revision", async () => {
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([{ ...accountCopy(4), title: "Other memo" }, { ...accountCopy(1), title: "Client brief" }]));
  const api = install({ offline: true, providerDown: true });
  limitBrowserStorage(QUOTA);
  const first = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await openFromHistory(first.container, "Client brief");
  const editor = within(first.container).getByRole("textbox", { name: "Document body" });
  await waitFor(() => expect(editor.textContent).toMatch(/^A{100}/));
  editor.innerHTML = `<p>Unsaved edit. ${"E".repeat(40_000)}</p>${editor.innerHTML}`;
  fireEvent.input(editor);
  askAssistant(first.container, "Polish the opening paragraph.");
  await within(first.container).findByText(/Provider revision could not complete/);
  expect(contentOf("kept-1")).toContain("Unsaved edit.");

  // The person leaves; the failed revision's copy is now the only place the
  // edits live. A new draft too big for the room left arrives: only a copy
  // the account holds may give way, so the new draft's copy is refused instead.
  first.unmount();
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{ id: "reply-big", title: "Big memo", sourceLabel: "transferred chat", createdAt: "7:11 PM", content: `# Big memo\n\n${"N".repeat(200_000)}` }}
    />,
  );
  await waitFor(() => expect(api.creates().length).toBeGreaterThan(0));
  await pause(30);

  expect(contentOf("kept-1")).toContain("Unsaved edit.");
});

/** Leaves the browser copy of `id` without content, as an earlier build
 * that emptied copies too eagerly could. */
function loseBrowserContent(id: string) {
  const copies = browserCopies().map((entry) => (entry.id === id ? { ...entry, content: "" } : entry));
  window.localStorage.setItem(CACHE_KEY, JSON.stringify(copies));
}

test("an account copy with no content never empties an open editor, and is never saved back empty", async () => {
  const contract = `<p>Important contract body. ${"S".repeat(40_000)}</p>`;
  const otherStub = { ...accountCopy(4, 0, ""), title: "Other draft", serverRevision: null, serverContentStale: true, serverContentDigest: undefined };
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([otherStub, { ...accountCopy(1, 0, contract), title: "Contract" }]));
  const aiReply = deferred<Response>();
  const api = install({ aiReply: aiReply.promise, read: { title: "Other draft", content: "<p>Other draft body.</p>", updatedAt: "2026-11-04T12:00:00Z" } });
  const first = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await openFromHistory(first.container, "Contract");
  askAssistant(first.container, "Tighten clause 1.");
  await waitFor(() => expect(browserCopies().find((entry) => entry.id === "kept-1")?.status).toBe("running"));
  const second = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await openFromHistory(second.container, "Contract");
  const secondEditor = within(second.container).getByRole("textbox", { name: "Document body" });
  await waitFor(() => expect(secondEditor).toHaveTextContent("Important contract body."));

  // While the assistant works, the running copy loses its content and the
  // first workspace opens another draft (fetched, so its history is re-read).
  loseBrowserContent("kept-1");
  await openFromHistory(first.container, "Other draft");
  const firstEditor = within(first.container).getByRole("textbox", { name: "Document body" });
  await waitFor(() => expect(firstEditor).toHaveTextContent("Other draft body."));
  aiReply.resolve(json({ error: "boom" }, 503));
  await waitFor(() => expect(browserCopies().find((entry) => entry.id === "kept-1")?.status).toBe("failed"));
  expect(contentOf("kept-1")).toContain("Important contract body.");

  // Even when the failed copy is left empty, the open editor keeps the draft.
  loseBrowserContent("kept-1");
  firstEditor.innerHTML = "<p>Other draft body edited.</p>";
  fireEvent.input(firstEditor);
  fireEvent.click(within(first.container).getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(contentOf("kept-4")).toContain("Other draft body edited."));
  await pause(30);

  expect(secondEditor).toHaveTextContent("Important contract body.");
  expect(api.asked("/api/drafts/account-1").filter((request) => request.method === "PUT")).toHaveLength(0);
}, 15_000);

/* Whether a copy waits for the account comes from the account's answer, not
 * from whichever code wrote it last. */

const SCOPE = { tenantId: "tenant-example", userId: "user-admin" };

function editHandoff(id: string): DraftHandoffRequest {
  return {
    id,
    kind: "edit",
    prompt: "Fix any typos",
    webSearch: false,
    modelId: null,
    knowledgeIds: [],
    attachments: [],
    chatContext: null,
    editTarget: { attachmentId: "att-1", name: "brief.txt" },
  };
}

type Route = (request: Sent) => Promise<Response> | Response | undefined;

/** Answers the file a chat edit starts from, then `route`, then "offline". */
function installRoutes(route: Route) {
  const fetchMock = globalThis.fetch as unknown as { mockImplementation: (implementation: typeof fetch) => void };
  fetchMock.mockImplementation(async (input, init) => {
    const request = readRequest(input, init);
    if (request.url.endsWith("/original")) return new Response("Clause 1: Original contract text.\n", { status: 200, headers: { "Content-Type": "text/plain" } });
    const sharing = request.url.match(/\/api\/drafts\/([^/?]+)\/sharing$/);
    if (sharing) return json({ draft_id: sharing[1], ...SHARING });
    return (await route(request)) ?? json({ error: "offline" }, 503);
  });
}

const NO_CHANGE = () => json({ choices: [{ message: { role: "assistant", content: "@@ end" } }], citations: [] });

test("a revision that changes nothing while a save is still on its way leaves the draft marked as not yet saved", async () => {
  const aiReply = deferred<Response>();
  const put = deferred<Response>();
  installRoutes(({ url, method, body }) => {
    if (url.endsWith("/api/chat/complete")) return aiReply.promise;
    if (/\/api\/drafts$/.test(url) && method === "POST") return json(serverDraft("draft-1", String(body?.title), String(body?.content), 1), 201);
    if (/\/api\/drafts\/draft-1$/.test(url) && method === "PUT") return put.promise;
    return undefined;
  });
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialRequest={editHandoff("edit-in-flight")} />);
  await waitFor(() => expect(browserCopies()[0]).toMatchObject({ serverId: "draft-1", status: "running" }));

  // While the assistant works, the person renames the draft and shares it, which saves it.
  fireEvent.change(within(view.container).getByDisplayValue("brief"), { target: { value: "Renamed brief" } });
  fireEvent.click(within(view.container).getByRole("button", { name: /^Share/ }));
  await waitFor(() => expect(browserCopies()[0]?.serverSavePending).toBe(true));
  aiReply.resolve(NO_CHANGE());
  await within(view.container).findByText("The assistant found nothing needed to change.");

  fireEvent.click(within(view.container).getByRole("button", { name: "Document history" }));
  const card = await within(view.container).findByRole("button", { name: /Restore Renamed brief/ });
  expect(card.getAttribute("aria-label")).toContain("Local changes");
  expect(summarizeUnsyncedWork({ threads: [] }, SCOPE).total).toBe(1);
  put.resolve(json({ error: "offline" }, 503));
  await pause(20);
  expect(browserCopies()[0]).toMatchObject({ title: "Renamed brief", serverSavePending: true });
});

test("a draft the account never received still says Local only after a revision that changes nothing, and after a reload", async () => {
  installRoutes(({ url }) => (url.endsWith("/api/chat/complete") ? NO_CHANGE() : undefined));
  const first = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialRequest={editHandoff("edit-offline")} />);
  await within(first.container).findByText("The assistant found nothing needed to change.");
  first.unmount();

  const second = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await openFromHistory(second.container, "brief");
  await waitFor(() => expect(within(second.container).getByRole("textbox", { name: "Document body" })).toHaveTextContent("Original contract text."));
  expect(saveStatus()).toHaveTextContent("Local only");
  expect(within(second.container).getByRole("button", { name: "Retry" })).toBeInTheDocument();
});

test("edits left by a failed revision are not replaced by a newer account copy when the draft is opened again", async () => {
  const original = "<p>Clause 1: Original account text.</p>";
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([{ ...accountCopy(1, 0, original), title: "Client brief" }]));
  let account = { revision: 2, body: original };
  let lists = 0;
  installRoutes(({ url, method }) => {
    if (url.endsWith("/api/chat/complete")) return json({ error: "provider down" }, 503);
    if (/\/api\/drafts$/.test(url) && method === "GET" && ++lists) return json([{ ...serverDraft("account-1", "Client brief", "", account.revision).document, updated_at: "2026-12-02T12:00:00Z" }]);
    if (/\/api\/drafts\/account-1$/.test(url) && method === "GET") return json(serverDraft("account-1", "Client brief", account.body, account.revision));
    return undefined;
  });
  const first = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await waitFor(() => expect(lists).toBe(1));
  await pause(20);
  await openFromHistory(first.container, "Client brief");
  const editor = within(first.container).getByRole("textbox", { name: "Document body" });
  await waitFor(() => expect(editor).toHaveTextContent("Original account text."));
  editor.innerHTML = "<p>Clause 1: Unsaved manual work.</p>";
  fireEvent.input(editor);
  askAssistant(first.container, "Polish the opening paragraph.");
  await within(first.container).findByText(/Provider revision could not complete/);
  first.unmount();

  // Another device moves the account draft on; this device opens it again.
  account = { revision: 3, body: "<p>Clause 1: Phone edit (rev 3).</p>" };
  const second = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await waitFor(() => expect(lists).toBe(2));
  await pause(20);
  await openFromHistory(second.container, "Client brief");
  const reopened = within(second.container).getByRole("textbox", { name: "Document body" });
  await waitFor(() => expect(reopened).toHaveTextContent("Unsaved manual work."));
  expect(saveStatus()).toHaveTextContent("Local only");
});

test("a draft opened from search keeps edits the account never received as a local copy", async () => {
  const unsent = { ...accountCopy(1, 0, "<p>Edits the account never received.</p>"), id: "server-account-1", title: "Client brief", serverSavePending: true };
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([unsent]));
  installRoutes(({ url, method }) => {
    if (/\/api\/drafts\/account-1$/.test(url) && method === "GET") return json(serverDraft("account-1", "Client brief", "<p>The account copy.</p>", 3));
    return undefined;
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialServerDraftId="account-1" />);
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Document body" })).toHaveTextContent("The account copy."));

  const kept = browserCopies().find((entry) => entry.title === "Client brief (local copy)");
  expect(kept?.content).toBe("<p>Edits the account never received.</p>");
});

test("archiving a draft when storage is tight never empties the draft that is open", async () => {
  const local = { id: "local-1", title: "Scratch note", summary: "Local only", sourceLabel: "Manual draft", content: `<p>${"L".repeat(120_000)}</p>`, updatedAt: "2026-11-02T12:00:00Z", status: "complete" };
  const open = { ...accountCopy(1, 0, `<p>Currently open memo. ${"O".repeat(120_000)}</p>`), title: "Open memo" };
  const before = JSON.stringify([local, open]);
  window.localStorage.setItem(CACHE_KEY, before);
  install({ offline: true });
  limitBrowserStorage(before.length + 5);
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await openFromHistory(view.container, "Open memo");
  await waitFor(() => expect(within(view.container).getByRole("textbox", { name: "Document body" })).toHaveTextContent("Currently open memo."));

  fireEvent.click(within(view.container).getByRole("button", { name: "Document history" }));
  fireEvent.click(await within(view.container).findByRole("button", { name: "Archive Scratch note" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Browser storage could not save the history change. Please retry.");
  expect(window.localStorage.getItem(CACHE_KEY)).toBe(before);
  expect(within(view.container).getByRole("button", { name: "Archive Scratch note" })).toBeInTheDocument();
});

test("a deck that is no longer open can make room for a new draft", async () => {
  const deck = blankSlideDeck("Big deck");
  deck.slides[0].body = "D".repeat(120_000);
  const deckCopy = { ...accountCopy(1, 0, serializeSlideDeck(deck)), title: "Big deck", kind: "deck" };
  const localDoc = { id: "local-doc", title: "Local memo", summary: "Local only", sourceLabel: "Manual draft", content: `<p>Local memo. ${"M".repeat(120_000)}</p>`, updatedAt: "2026-11-02T12:00:00Z", status: "complete" };
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([localDoc, deckCopy]));
  install({ offline: true });
  limitBrowserStorage(280_000);
  const workspace = (initialDraft?: DraftImportPayload) => <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialDraft={initialDraft} />;
  const view = render(workspace());
  await openFromHistory(view.container, "Big deck");
  await waitFor(() => expect(within(view.container).getByDisplayValue("Big deck")).toBeInTheDocument());
  await openFromHistory(view.container, "Local memo");
  await waitFor(() => expect(within(view.container).getByRole("textbox", { name: "Document body" })).toHaveTextContent("Local memo."));

  view.rerender(workspace({ id: "offline-transfer", title: "Urgent brief", sourceLabel: "transferred chat", createdAt: "9:00 AM", content: `# Urgent brief\n\n${"U".repeat(100_000)}` }));

  await waitFor(keptOnThisDevice);
  expect(browserCopies().find((entry) => entry.title === "Urgent brief")?.content).toContain("UUUU");
  expect(contentOf("kept-1")).toBe("");
});

test("a draft whose picture address the account dropped keeps its browser copy whole", async () => {
  const picture = "/api/chat/generated-images/0123456789abcdef0123456789abcdef.jpg?token=v1.sig";
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([accountCopy(2), accountCopy(1)]));
  installRoutes(({ url, method, body }) => {
    if (!(/\/api\/drafts$/.test(url) && method === "POST")) return undefined;
    // The account keeps pictures only as PNG or JPEG data.
    const stored = String(body?.content).replace(/\ssrc="\/api\/chat\/generated-images\/[^"]*"/g, "");
    return json(serverDraft("draft-pic", String(body?.title), stored, 1), 201);
  });
  limitBrowserStorage(QUOTA);
  const first = render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{ id: "pic-transfer", title: "Photo report", sourceLabel: "transferred chat", createdAt: "9:00 AM", content: `# Photo report\n\n![Chart](${picture})\n\n${"P".repeat(100_000)}` }}
    />,
  );
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));
  first.unmount();
  const photo = browserCopies().find((entry) => entry.title === "Photo report")!;
  expect(photo.content).toContain(picture);

  // A later write that needs room.
  const locals = [1, 2, 3].map((n) => ({ id: `local-${n}`, title: `Local ${n}`, content: `<p>${"X".repeat(90_000)}</p>`, updatedAt: `2026-12-0${n}T12:00:00Z` }));
  saveScopedDraftCache(SCOPE, [...locals, photo]);

  expect(browserCopies().find((entry) => entry.title === "Photo report")?.content).toContain(picture);
});

test("other windows are told the history as it was stored, including copies that made room", async () => {
  fillBrowserCopies();
  install({ offline: true });
  limitBrowserStorage(QUOTA);
  const told: unknown[] = [];
  const listen = (event: Event) => told.push((event as CustomEvent<{ items: unknown }>).detail.items);
  window.addEventListener("aperture-document-history-updated", listen);
  transferLongReply();
  await waitFor(keptOnThisDevice);
  window.removeEventListener("aperture-document-history-updated", listen);

  expect(contentOf("kept-1")).toBe("");
  expect(told.at(-1)).toEqual(browserCopies());
});

/* One piece of unsent work is kept once. Every path that puts something over
 * edits the account never received keeps one "(local copy)" of them. */

const localCopies = () => browserCopies().filter((entry) => entry.title.endsWith("(local copy)"));

/** An account draft open in the editor whose save was refused because the
 * account copy moved on; `id` is the history entry that holds it. */
async function conflictedEdit(id: string) {
  const original = "<p>Clause 1: Original account text.</p>";
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([{ ...accountCopy(1, 0, original), id, title: "Client brief" }]));
  installRoutes(({ url, method }) => {
    if (/\/api\/drafts\/account-1$/.test(url) && method === "PUT") return json({ detail: "Changed elsewhere." }, 409);
    if (/\/api\/drafts\/account-1$/.test(url) && method === "GET") return json(serverDraft("account-1", "Client brief", "<p>Clause 1: Phone edit (rev 3).</p>", 3));
    return undefined;
  });
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await openFromHistory(view.container, "Client brief");
  const editor = within(view.container).getByRole("textbox", { name: "Document body" });
  await waitFor(() => expect(editor).toHaveTextContent("Original account text."));
  editor.innerHTML = "<p>Clause 1: Unsent edit.</p>";
  fireEvent.input(editor);
  fireEvent.click(within(view.container).getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Draft changed elsewhere"));
  return view;
}

test.each(["server-account-1", "kept-1"])(
  "reloading the account copy over unsent edits (entry %s) keeps one local copy of them",
  async (id) => {
    const view = await conflictedEdit(id);
    fireEvent.click(within(view.container).getByRole("button", { name: "Reload server copy" }));
    await waitFor(() => expect(within(view.container).getByRole("textbox", { name: "Document body" })).toHaveTextContent("Phone edit (rev 3)."));
    await pause(20);

    expect(localCopies().map((entry) => entry.content)).toEqual([expect.stringContaining("Unsent edit.")]);
    // The draft itself is now the account's copy; only the local copy waits.
    expect(summarizeUnsyncedWork({ threads: [] }, SCOPE).total).toBe(1);
    expect(browserCopies().filter((entry) => entry.content.includes("Unsent edit."))).toHaveLength(1);
  },
);

test("opening a draft from search twice keeps one local copy of the edits it replaced", async () => {
  const unsent = { ...accountCopy(1, 0, "<p>Edits the account never received.</p>"), id: "server-account-1", title: "Client brief", serverSavePending: true };
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([unsent]));
  installRoutes(({ url, method }) => {
    if (/\/api\/drafts\/account-1$/.test(url) && method === "GET") return json(serverDraft("account-1", "Client brief", "<p>The account copy.</p>", 3));
    return undefined;
  });
  const first = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialServerDraftId="account-1" />);
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Document body" })).toHaveTextContent("The account copy."));
  first.unmount();
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialServerDraftId="account-1" />);
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Document body" })).toHaveTextContent("The account copy."));
  await pause(20);

  expect(localCopies().map((entry) => entry.content)).toEqual(["<p>Edits the account never received.</p>"]);
  expect(summarizeUnsyncedWork({ threads: [] }, SCOPE).total).toBe(1);
});

test("opening by its address a draft this browser already keeps shows one card for it, not two", async () => {
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([{ ...accountCopy(1, 0, "<p>The account copy.</p>"), title: "Client brief" }]));
  installRoutes(({ url, method }) => {
    if (/\/api\/drafts\/account-1$/.test(url) && method === "GET") return json(serverDraft("account-1", "Client brief", "<p>The account copy.</p>", 2));
    return undefined;
  });
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialServerDraftId="account-1" />);
  await waitFor(() => expect(within(view.container).getByRole("textbox", { name: "Document body" })).toHaveTextContent("The account copy."));
  await pause(20);

  expect(browserCopies().filter((entry) => entry.serverId === "account-1").map((entry) => entry.id)).toEqual(["kept-1"]);
  fireEvent.click(within(view.container).getByRole("button", { name: "Document history" }));
  expect(await within(view.container).findAllByRole("button", { name: /Restore Client brief/ })).toHaveLength(1);
});

test("opening by its address a draft whose copy here holds unsent edits leaves that copy as it is", async () => {
  const unsent = { ...accountCopy(1, 0, "<p>Edits the account never received.</p>"), title: "Client brief", serverSavePending: true };
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([unsent]));
  installRoutes(({ url, method }) => {
    if (/\/api\/drafts\/account-1$/.test(url) && method === "GET") return json(serverDraft("account-1", "Client brief", "<p>The account copy.</p>", 3));
    return undefined;
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialServerDraftId="account-1" />);
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Document body" })).toHaveTextContent("The account copy."));
  await pause(20);

  expect(contentOf("kept-1")).toBe("<p>Edits the account never received.</p>");
});

test("opening by its address a draft this browser does not keep adds one card for it", async () => {
  installRoutes(({ url, method }) => {
    if (/\/api\/drafts\/account-1$/.test(url) && method === "GET") return json(serverDraft("account-1", "Client brief", "<p>The account copy.</p>", 2));
    return undefined;
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialServerDraftId="account-1" />);
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Document body" })).toHaveTextContent("The account copy."));
  await pause(20);

  expect(browserCopies().filter((entry) => entry.serverId === "account-1").map((entry) => entry.id)).toEqual(["server-account-1"]);
});

test("saving over another tab's unsent edits keeps one local copy of them, through the save and the next", async () => {
  const theirs = { ...accountCopy(1, 0, "<p>Edits from the other tab.</p>"), title: "Client brief", serverSavePending: true, cacheWriterId: "other-tab" };
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([theirs]));
  install();
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await openFromHistory(view.container, "Client brief");
  const editor = within(view.container).getByRole("textbox", { name: "Document body" });
  await waitFor(() => expect(editor).toHaveTextContent("Edits from the other tab."));
  for (const text of ["First edit here.", "Second edit here."]) {
    editor.innerHTML = `<p>${text}</p>`;
    fireEvent.input(editor);
    fireEvent.click(within(view.container).getByRole("button", { name: "Save version" }));
    await waitFor(() => expect(contentOf("kept-1")).toContain(text));
    await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));
  }
  await pause(20);

  expect(localCopies().map((entry) => entry.content)).toEqual(["<p>Edits from the other tab.</p>"]);
});

test("a different person signing in on this workspace neither sees nor copies the first person's unsent edits", async () => {
  install({ offline: true });
  const other = { ...sampleData, me: { ...sampleData.me, id: "user-other" } };
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  const editor = () => within(view.container).getByRole("textbox", { name: "Document body" });
  editor().innerHTML = "<p>First person's unsent edit.</p>";
  fireEvent.input(editor());
  fireEvent.click(within(view.container).getByRole("button", { name: "Save version" }));
  await waitFor(keptOnThisDevice);
  const firstPerson = window.localStorage.getItem(CACHE_KEY);

  view.rerender(<DocumentAssistantWorkspace data={other} brandName="Aperture Chat" />);
  editor().innerHTML = "<p>Second person's edit.</p>";
  fireEvent.input(editor());
  fireEvent.click(within(view.container).getByRole("button", { name: "Save version" }));
  await pause(50);

  const otherCopies = JSON.parse(window.localStorage.getItem("aperture-drafts-cache-v2:tenant-example:user-other") ?? "[]") as BrowserCopy[];
  expect(otherCopies.some((entry) => entry.content.includes("First person"))).toBe(false);
  expect(window.localStorage.getItem(CACHE_KEY)).toBe(firstPerson);
  expect(browserCopies().filter((entry) => entry.content.includes("First person's unsent edit."))).toHaveLength(1);
});

/* Copies stored by an older build carry no record of what the account holds.
 * Once the account's list arrives, each is compared with the account revision
 * it was saved as; one the account holds can then make room. The shape is the
 * one origin/dev writes (no serverContentDigest). */

function olderBuildCopy(index: number, body = `<p>${"A".repeat(COPY_CHARS)}</p>`) {
  const { serverContentDigest: _digest, ...copy } = { ...accountCopy(index, 0, body), serverContentStale: false, kind: "document" };
  return copy;
}

/** The account: lists `account-1..n` at revision 2, answers each revision
 * with `accountBodies`, and creates new drafts. Every request is kept. */
function installOlderBuildAccount(accountBodies: Record<string, string>) {
  const sent: Sent[] = [];
  installRoutes((request) => {
    sent.push(request);
    const { url, method, body } = request;
    if (/\/api\/drafts$/.test(url) && method === "GET") {
      return json(Object.keys(accountBodies).map((id, n) => ({ ...serverDraft(id, `Picture memo ${n + 1}`, "", 2).document, updated_at: `2026-11-0${n + 1}T12:00:00.000Z` })));
    }
    // The account judges: is this exactly revision 2? (It stores what it is
    // sent unchanged, so exactly means written the same.)
    const asked = url.match(/\/api\/drafts\/([^/]+)\/versions\/2\/match$/);
    if (asked && method === "POST") {
      return json({ same: body?.title === `Picture memo ${asked[1].split("-")[1]}` && body?.content === accountBodies[asked[1]] });
    }
    if (/\/api\/drafts$/.test(url) && method === "POST") return json(serverDraft("draft-new", String(body?.title), String(body?.content), 1), 201);
    return undefined;
  });
  return { checks: () => sent.filter((request) => request.url.includes("/versions/")) };
}

test("copies an older build stored that the account holds make room for a new draft once checked", async () => {
  const copies = [3, 2, 1].map((index) => olderBuildCopy(index));
  window.localStorage.setItem(CACHE_KEY, JSON.stringify(copies));
  const account = installOlderBuildAccount(Object.fromEntries(copies.map((copy) => [copy.serverId, copy.content])));
  limitBrowserStorage(QUOTA);
  const first = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await waitFor(() => expect(account.checks()).toHaveLength(3));
  await pause(30);
  first.unmount();

  transferLongReply();
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));
  await pause(30);

  expect(browserCopies().find((entry) => entry.title === "Harbor memo")?.content).toContain("The light at dawn.");
  expect(contentOf("kept-1")).toBe("");
  // Each copy is checked once.
  expect(account.checks()).toHaveLength(3);
});

test("a copy an older build stored with edits the account lacks is kept whole, and checked only once", async () => {
  const edited = olderBuildCopy(1, `<p>Edits the account never received. ${"E".repeat(COPY_CHARS)}</p>`);
  const copies = [olderBuildCopy(3), olderBuildCopy(2), edited];
  window.localStorage.setItem(CACHE_KEY, JSON.stringify(copies));
  const account = installOlderBuildAccount({ "account-3": copies[0].content, "account-2": copies[1].content, "account-1": `<p>${"A".repeat(COPY_CHARS)}</p>` });
  limitBrowserStorage(QUOTA);
  const first = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await waitFor(() => expect(account.checks()).toHaveLength(3));
  await pause(30);
  first.unmount();

  transferLongReply();
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));
  await pause(30);

  expect(contentOf("kept-1")).toContain("Edits the account never received.");
  expect(contentOf("kept-2")).toBe("");
  expect(account.checks()).toHaveLength(3);
});

/* A draft's first save carries the draft's own key (made from its history
 * id, so every page sends the same one for it). The account makes
 * one draft per key and person, and answers a key it has already seen with
 * that draft (200, created: false) without writing anything. So a first save
 * sent again, after a reload, Retry, or from a second window, never makes a
 * second draft, and a draft is never written into another one. */

type KeyedDraft = { id: string; title: string; content: string; revision: number; kind: string };

const KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The account, keyed. The first `loseAnswers` first saves are made, but the
 * connection drops before the answer arrives. `keys` are keys that
 * already made a draft; `answersWait` holds every first save until it
 * settles; `offline` refuses draft requests until `goOnline`; `listed` answers
 * the account's list. Every request is kept. */
function installKeyedAccount(options: { loseAnswers?: number; drafts?: KeyedDraft[]; keys?: Record<string, string>; reply?: string; answersWait?: Promise<void>; offline?: boolean; listed?: boolean; refuseCreates?: number; cleans?: (content: string) => string } = {}) {
  const sent: Sent[] = [];
  let offline = Boolean(options.offline);
  const drafts = new Map((options.drafts ?? []).map((draft) => [draft.id, { ...draft }]));
  // Revision 1 of each draft, as the account stored it. The account judges
  // sameness by its own cleaning (`cleans`, unchanged text by default).
  const firsts = new Map((options.drafts ?? []).map((draft) => [draft.id, { ...draft }]));
  const clean = options.cleans ?? ((content: string) => content);
  const stores = (stored: KeyedDraft | undefined, body: Record<string, unknown> | null) =>
    Boolean(stored && stored.title === body?.title && stored.content === clean(String(body?.content)) && stored.kind === String(body?.kind ?? stored.kind));
  const byKey = new Map(Object.entries(options.keys ?? {}));
  let lose = options.loseAnswers ?? 0;
  const snapshot = (draft: KeyedDraft) => serverDraft(draft.id, draft.title, draft.content, draft.revision, draft.kind);
  const create = (body: Record<string, unknown> | null) => {
    if (options.refuseCreates) return json({ detail: "The account cannot keep this draft." }, options.refuseCreates);
    const key = body?.create_key as string | undefined;
    const made = key ? drafts.get(byKey.get(key) ?? "") : undefined;
    if (made) return json({ ...snapshot(made), created: false, same_as_first_revision: made.revision === 1 && stores(firsts.get(made.id), body) });
    const draft = { id: `draft-${drafts.size + 1}`, title: String(body?.title), content: String(body?.content), revision: 1, kind: String(body?.kind ?? "document") };
    drafts.set(draft.id, draft);
    firsts.set(draft.id, { ...draft });
    if (key) byKey.set(key, draft.id);
    if (lose > 0) {
      lose -= 1;
      return Promise.reject(new TypeError("Failed to fetch"));
    }
    return json({ ...snapshot(draft), created: true }, 201);
  };
  const update = (draft: KeyedDraft, body: Record<string, unknown> | null) => {
    if (Number(body?.expected_revision) !== draft.revision) return json({ detail: "Changed elsewhere." }, 409);
    // Like the account, a save that changes nothing makes no new revision.
    if (draft.title !== body?.title || draft.content !== body?.content) {
      Object.assign(draft, { title: String(body?.title), content: String(body?.content), revision: draft.revision + 1 });
    }
    return json(snapshot(draft));
  };
  installRoutes((request) => {
    sent.push(request);
    const { url, method, body } = request;
    if (url.endsWith("/api/chat/complete")) return json({ choices: [{ message: { role: "assistant", content: options.reply ?? "# Memo\n\nSynthetic memo body." } }], citations: [] });
    if (offline && url.includes("/api/drafts")) return json({ error: "offline" }, 503);
    if (/\/api\/drafts$/.test(url) && method === "POST") return (options.answersWait ?? Promise.resolve()).then(() => create(body));
    const asked = url.match(/\/api\/drafts\/([^/?]+)\/versions\/(\d+)\/match$/);
    if (asked && method === "POST") {
      const now = drafts.get(asked[1]);
      const stored = asked[2] === "1" ? firsts.get(asked[1]) : now?.revision === Number(asked[2]) ? now : undefined;
      return stored ? json({ same: stores(stored, body) }) : json({ detail: "Not found." }, 404);
    }
    const draft = drafts.get(url.match(/\/api\/drafts\/([^/?]+)$/)?.[1] ?? "");
    if (draft && method === "PUT") return update(draft, body);
    if (draft && method === "GET") return json(snapshot(draft));
    if (options.listed && /\/api\/drafts$/.test(url) && method === "GET") return json([...drafts.values()].map((item) => snapshot(item).document));
    return undefined;
  });
  return {
    goOnline: () => {
      offline = false;
    },
    drafts: () => [...drafts.values()],
    creates: () => sent.filter((request) => /\/api\/drafts$/.test(request.url) && request.method === "POST"),
    puts: () => sent.filter((request) => request.method === "PUT"),
    lists: () => sent.filter((request) => /\/api\/drafts$/.test(request.url) && request.method === "GET"),
    reads: (id: string) => sent.filter((request) => request.url.endsWith(`/api/drafts/${id}`) && request.method === "GET"),
    sent,
    /** A draft another tab or window made with `key`. */
    add: (draft: KeyedDraft, key: string) => {
      drafts.set(draft.id, { ...draft });
      firsts.set(draft.id, { ...draft });
      byKey.set(key, draft.id);
    },
  };
}

/** A copy a page stored for a draft whose first save had not answered when
 * the page went away. */
function waitingCopy(fields: { id?: string; title?: string; content?: string; createKey?: string } = {}) {
  return {
    id: fields.id ?? "draft-local",
    title: fields.title ?? "Harbor memo",
    summary: "Transferred",
    sourceLabel: "transferred chat",
    content: fields.content ?? "<p>Harbor memo body.</p>",
    updatedAt: "2026-12-03T10:00:00Z",
    status: "complete",
    kind: "document",
    serverId: null,
    serverRevision: null,
    serverSavePending: true,
    cacheWriterId: "page-before-reload",
    ...(fields.createKey ? { createKey: fields.createKey } : {}),
  };
}

// The waiting copy's key: made from its history id, as every page makes it.
const FIRST_KEY = draftCreateKey("draft-local");

async function retryFromHistory(scope: HTMLElement, title: string, text: string) {
  await openFromHistory(scope, title);
  await waitFor(() => expect(within(scope).getByRole("textbox", { name: "Document body" })).toHaveTextContent(text));
  fireEvent.click(within(scope).getByRole("button", { name: "Retry" }));
}

test("a first save whose answer never arrived makes one account draft, through a reload and Retry", async () => {
  const account = installKeyedAccount({ loseAnswers: 1, reply: "# Remote Work\n\nTeams that write things down move faster." });
  const handoff: DraftHandoffRequest = { id: "handoff-lost", kind: "document", prompt: "Write an essay about remote work", webSearch: false, modelId: null, knowledgeIds: [], attachments: [], chatContext: null };
  const first = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialRequest={handoff} />);
  await waitFor(() => expect(account.creates()).toHaveLength(1));
  first.unmount();

  const second = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await retryFromHistory(second.container, "Remote Work", "Teams that write things down move faster.");
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));
  await pause(20);

  const keys = account.creates().map((request) => request.body?.create_key);
  expect(keys).toHaveLength(2);
  expect(keys[0]).toMatch(KEY_PATTERN);
  expect(keys[1]).toBe(keys[0]);
  expect(account.drafts()).toHaveLength(1);
  expect(account.drafts()[0].content).toContain("Teams that write things down move faster.");
  expect(browserCopies().filter((entry) => entry.title.startsWith("Remote Work"))).toMatchObject([{ serverId: "draft-1", serverSavePending: false }]);
});

/** The workspace as another browser tab loads it: its own copy of the page's
 * code, so nothing held in memory is shared, only the browser's storage. */
async function workspaceInAnotherTab(): Promise<typeof DocumentAssistantWorkspace> {
  const path = "./DocumentAssistantWorkspace?another-tab";
  return ((await import(/* @vite-ignore */ path)) as { DocumentAssistantWorkspace: typeof DocumentAssistantWorkspace }).DocumentAssistantWorkspace;
}

test("a first save cut off by a reload finishes by itself once the account's list is in: one draft, one card", async () => {
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([waitingCopy({ createKey: FIRST_KEY })]));
  const account = installKeyedAccount({
    drafts: [{ id: "draft-1", title: "Harbor memo", content: "<p>Harbor memo body.</p>", revision: 1, kind: "document" }],
    keys: { [FIRST_KEY]: "draft-1" },
    listed: true,
  });
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await waitFor(() => expect(browserCopies()).toMatchObject([{ id: "draft-local", serverId: "draft-1", serverSavePending: false }]));
  await pause(20);

  expect(account.creates().map((request) => request.body?.create_key)).toEqual([FIRST_KEY]);
  expect(account.drafts()).toMatchObject([{ id: "draft-1", content: "<p>Harbor memo body.</p>", revision: 1 }]);
  expect(browserCopies()).toHaveLength(1);
  fireEvent.click(within(view.container).getByRole("button", { name: "Document history" }));
  expect(await within(view.container).findAllByRole("button", { name: /^Restore Harbor memo/ })).toHaveLength(1);
  expect(within(view.container).queryByRole("button", { name: /Restore Harbor memo.*Local only/ })).toBeNull();
});

test("a waiting copy with no key is left for the person to send, never sent by itself", async () => {
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([waitingCopy()]));
  const account = installKeyedAccount({ drafts: [{ id: "draft-1", title: "Harbor memo", content: "<p>Harbor memo body.</p>", revision: 1, kind: "document" }], listed: true });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await pause(80);

  expect(account.creates()).toHaveLength(0);
  expect(browserCopies().find((entry) => entry.id === "draft-local")).toMatchObject({ serverId: null, serverSavePending: true });
});

test("a first save sent from two tabs at once makes one account draft", async () => {
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([waitingCopy({ createKey: FIRST_KEY })]));
  const answers = deferred<void>();
  const account = installKeyedAccount({ answersWait: answers.promise });
  const OtherTab = await workspaceInAnotherTab();
  const one = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  const two = render(<OtherTab data={sampleData} brandName="Aperture Chat" />);
  for (const view of [one, two]) {
    await openFromHistory(view.container, "Harbor memo");
    await waitFor(() => expect(within(view.container).getByRole("textbox", { name: "Document body" })).toHaveTextContent("Harbor memo body."));
  }
  for (const view of [one, two]) fireEvent.click(within(view.container).getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(account.creates()).toHaveLength(2));
  answers.resolve();
  for (const view of [one, two]) {
    await waitFor(() => expect(within(view.container).getByRole("status", { name: "Save status" })).toHaveTextContent("Saved"));
  }
  await pause(20);

  expect(account.creates().map((request) => request.body?.create_key)).toEqual([FIRST_KEY, FIRST_KEY]);
  expect(account.drafts()).toMatchObject([{ id: "draft-1", content: "<p>Harbor memo body.</p>", revision: 1 }]);
  expect(browserCopies()).toMatchObject([{ id: "draft-local", serverId: "draft-1", serverSavePending: false }]);
});

test("a new draft saved while offline, then sent with Retry, keeps one key and makes one account draft", async () => {
  const account = installKeyedAccount({ offline: true });
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  const editor = within(view.container).getByRole("textbox", { name: "Document body" });
  editor.innerHTML = "<p>Written on the train.</p>";
  fireEvent.input(editor);
  fireEvent.click(within(view.container).getByRole("button", { name: "Save version" }));
  await waitFor(keptOnThisDevice);
  account.goOnline();
  fireEvent.click(within(view.container).getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));

  const keys = account.creates().map((request) => request.body?.create_key);
  expect(keys.length).toBeGreaterThanOrEqual(2);
  expect(new Set(keys)).toEqual(new Set([keys[0]]));
  expect(keys[0]).toMatch(KEY_PATTERN);
  expect(account.drafts()).toMatchObject([{ id: "draft-1", content: expect.stringContaining("Written on the train.") }]);
});

test("the same reply sent to Drafts twice makes two drafts, each with its own key", async () => {
  const account = installKeyedAccount();
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialDraft={transfer("document")} />);
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));
  view.rerender(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialDraft={{ ...transfer("document"), id: "reply-sent-again" }} />);
  await waitFor(() => expect(account.creates()).toHaveLength(2));
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));

  const [first, second] = account.creates().map((request) => request.body?.create_key);
  expect(first).toMatch(KEY_PATTERN);
  expect(second).toMatch(KEY_PATTERN);
  expect(second).not.toBe(first);
  expect(account.drafts().map((draft) => draft.id)).toEqual(["draft-1", "draft-2"]);
});

test("a key whose draft has moved on since is a conflict: neither the account draft nor the copy is overwritten", async () => {
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([waitingCopy({ content: "<p>My offline text.</p>", createKey: FIRST_KEY })]));
  const account = installKeyedAccount({
    drafts: [{ id: "draft-1", title: "Harbor memo", content: "<p>Phone edit.</p>", revision: 2, kind: "document" }],
    keys: { [FIRST_KEY]: "draft-1" },
  });
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await retryFromHistory(view.container, "Harbor memo", "My offline text.");
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Draft changed elsewhere"));
  await pause(20);

  expect(account.drafts()).toMatchObject([{ id: "draft-1", content: "<p>Phone edit.</p>", revision: 2 }]);
  expect(within(view.container).getByRole("textbox", { name: "Document body" })).toHaveTextContent("My offline text.");
  expect(browserCopies().filter((entry) => entry.content.includes("My offline text."))).toMatchObject([{ id: "draft-local", serverId: "draft-1", serverSavePending: true }]);
});

test("a waiting copy an older build stored with no key is saved as a new draft, never into another with its title", async () => {
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([waitingCopy({ content: "<p>My own memo.</p>" })]));
  const account = installKeyedAccount({ drafts: [{ id: "draft-1", title: "Harbor memo", content: "<p>Someone else's memo.</p>", revision: 1, kind: "document" }] });
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await retryFromHistory(view.container, "Harbor memo", "My own memo.");
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));

  expect(account.creates()).toHaveLength(1);
  expect(account.puts()).toHaveLength(0);
  expect(account.drafts()).toMatchObject([{ id: "draft-1", content: "<p>Someone else's memo.</p>" }, { id: "draft-2", content: "<p>My own memo.</p>" }]);
});

/* Unsent title changes are unsent work, like unsent text. */

test("another tab's unsent rename is kept, and still waits to be saved, when this tab's save of the old title lands", async () => {
  const unsent = { ...accountCopy(1, 0, "<p>Clause 1: Offline edit.</p>"), title: "Client brief", serverSavePending: true, cacheWriterId: "page-before-reload" };
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([unsent]));
  const put = deferred<Response>();
  installRoutes(({ url, method }) => (/\/api\/drafts\/account-1$/.test(url) && method === "PUT" ? put.promise : undefined));
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await retryFromHistory(view.container, "Client brief", "Offline edit.");
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([{ ...unsent, title: "Final executed agreement", updatedAt: "2026-12-03T10:01:00Z", cacheWriterId: "other-tab" }]));
  put.resolve(json(serverDraft("account-1", "Client brief", "<p>Clause 1: Offline edit.</p>", 3)));
  await pause(50);

  expect(browserCopies().find((entry) => entry.id === "kept-1")).toMatchObject({ title: "Final executed agreement", serverSavePending: true });
});

test("reloading the account copy over an unsent rename keeps the renamed version as a local copy", async () => {
  const canonical = serializeWorkbook(blankWorkbook());
  const sheet = { id: "sheet-1", title: "Q1 Budget", content: canonical, updatedAt: "2026-12-03T10:00:00Z", status: "complete", kind: "spreadsheet", serverId: "account-sheet-1", serverRevision: 2, serverSavePending: false, serverContentDigest: draftContentDigest(canonical) };
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([sheet]));
  installRoutes(({ url, method }) => {
    if (/\/api\/drafts\/account-sheet-1$/.test(url) && method === "PUT") return json({ detail: "Changed elsewhere." }, 409);
    if (/\/api\/drafts\/account-sheet-1$/.test(url) && method === "GET") return json(serverDraft("account-sheet-1", "Partner budget", canonical, 3, "spreadsheet"));
    return undefined;
  });
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await openFromHistory(view.container, "Q1 Budget");
  fireEvent.change(await within(view.container).findByDisplayValue("Q1 Budget"), { target: { value: "My final budget" } });
  fireEvent.click(within(view.container).getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Draft changed elsewhere"));
  fireEvent.click(within(view.container).getByRole("button", { name: "Reload server copy" }));
  await waitFor(() => expect(within(view.container).getByDisplayValue("Partner budget")).toBeInTheDocument());
  await pause(30);

  expect(browserCopies().filter((entry) => entry.title.startsWith("My final budget"))).toHaveLength(1);
});

test("a deck reopened with edits the account never received says Local only and offers Retry", async () => {
  const deck = { id: "deck-pending", title: "Board update", content: serializeSlideDeck(blankSlideDeck("Board update")), updatedAt: "2026-12-03T10:00:00Z", status: "complete", kind: "deck", serverId: "account-deck-1", serverRevision: 1, serverSavePending: true };
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([deck]));
  installRoutes(() => undefined);
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await openFromHistory(view.container, "Board update");
  await waitFor(() => expect(within(view.container).getByDisplayValue("Board update")).toBeInTheDocument());

  expect(saveStatus()).toHaveTextContent("Local only");
  expect(within(view.container).getByRole("button", { name: "Retry" })).toBeInTheDocument();
});

/* Each person's drafts stay theirs, and checks stop when the workspace goes. */

const OTHER_CACHE_KEY = "aperture-drafts-cache-v2:tenant-example:user-other";

test("a different person signing in on an open workspace, online, never sees or stores the first person's draft", async () => {
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([waitingCopy({ title: "Confidential term sheet", content: "<p>Acquisition price 42.</p>" })]));
  let online = false;
  const sent: Sent[] = [];
  installRoutes((request) => {
    sent.push(request);
    return online && /\/api\/drafts$/.test(request.url) && request.method === "GET" ? json([]) : undefined;
  });
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  online = true;
  view.rerender(<DocumentAssistantWorkspace data={{ ...sampleData, me: { ...sampleData.me, id: "user-other" } }} brandName="Aperture Chat" />);
  await pause(80);

  expect(window.localStorage.getItem(OTHER_CACHE_KEY) ?? "").not.toContain("Acquisition price");
  fireEvent.click(within(view.container).getByRole("button", { name: "Document history" }));
  expect(within(view.container).queryByRole("button", { name: /Restore Confidential term sheet/ })).toBeNull();
  expect(sent.filter((request) => request.method !== "GET")).toHaveLength(0);
  expect(browserCopies().filter((entry) => entry.content.includes("Acquisition price"))).toHaveLength(1);
});

const versionReadsOf = (sent: Sent[]) => sent.filter((request) => /\/versions\/\d+\/match$/.test(request.url));

test("checks of older copies stop when the workspace closes", async () => {
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([olderBuildCopy(2, "<p>Two.</p>"), olderBuildCopy(1, "<p>One.</p>")]));
  const sent: Sent[] = [];
  const firstRead = deferred<Response>();
  installRoutes((request) => {
    sent.push(request);
    const { url, method } = request;
    if (/\/api\/drafts$/.test(url) && method === "GET") return json([serverDraft("account-1", "Picture memo 1", "", 2).document, serverDraft("account-2", "Picture memo 2", "", 2).document]);
    if (/\/versions\/2\/match$/.test(url) && versionReadsOf(sent).length === 1) return firstRead.promise;
    if (/\/versions\/2\/match$/.test(url)) return json({ same: true });
    return undefined;
  });
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await waitFor(() => expect(versionReadsOf(sent)).toHaveLength(1));
  view.unmount();
  firstRead.resolve(json({ same: true }));
  await pause(50);

  expect(versionReadsOf(sent)).toHaveLength(1);
});

test("older copies are asked about one at a time, largest first, and asked again after an answer that did not come", async () => {
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([olderBuildCopy(1, "<p>Small.</p>"), olderBuildCopy(2, `<p>${"L".repeat(5_000)}</p>`)]));
  const sent: Sent[] = [];
  const firstAnswer = deferred<Response>();
  let busy = true;
  installRoutes((request) => {
    sent.push(request);
    if (/\/api\/drafts$/.test(request.url) && request.method === "GET") return json([serverDraft("account-1", "Picture memo 1", "", 2).document, serverDraft("account-2", "Picture memo 2", "", 2).document]);
    if (!request.url.endsWith("/match")) return undefined;
    if (versionReadsOf(sent).length === 1) return firstAnswer.promise;
    return busy ? json({ detail: "Busy." }, 503) : json({ same: true });
  });
  const first = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await waitFor(() => expect(versionReadsOf(sent)).toHaveLength(1));
  await pause(30);
  expect(versionReadsOf(sent)).toHaveLength(1);
  expect(versionReadsOf(sent)[0].url).toContain("/api/drafts/account-2/");
  firstAnswer.resolve(json({ detail: "Busy." }, 503));
  await waitFor(() => expect(versionReadsOf(sent)).toHaveLength(2));
  await pause(30);
  first.unmount();
  expect(browserCopies().every((entry) => !("serverContentDigest" in entry))).toBe(true);

  busy = false;
  const second = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await waitFor(() => expect(versionReadsOf(sent)).toHaveLength(4));
  await pause(30);
  second.unmount();

  expect(browserCopies().map((entry) => typeof entry.serverContentDigest)).toEqual(["string", "string"]);
});

test("a copy whose account revision is gone is checked once, and kept whole", async () => {
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([{ ...olderBuildCopy(1, "<p>Old content.</p>"), serverRevision: 1 }]));
  const sent: Sent[] = [];
  installRoutes((request) => {
    sent.push(request);
    if (/\/api\/drafts$/.test(request.url) && request.method === "GET") return json([serverDraft("account-1", "Picture memo 1", "", 5).document]);
    if (/\/versions\/1\/match$/.test(request.url)) return json({ detail: "Revision not found." }, 404);
    return undefined;
  });
  const first = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await waitFor(() => expect(versionReadsOf(sent)).toHaveLength(1));
  await pause(30);
  first.unmount();
  const second = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await pause(80);
  second.unmount();

  expect(versionReadsOf(sent)).toHaveLength(1);
  expect(contentOf("kept-1")).toBe("<p>Old content.</p>");
});

test("a copy an older build stored and renamed here is never counted as the account's", async () => {
  const body = `<p>${"B".repeat(1_000)}</p>`;
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([{ ...olderBuildCopy(1, body), title: "Final renamed motion" }]));
  const account = installOlderBuildAccount({ "account-1": body });
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await waitFor(() => expect(account.checks()).toHaveLength(1));
  await pause(50);
  view.unmount();

  expect(browserCopies().find((entry) => entry.id === "kept-1")).toMatchObject({ title: "Final renamed motion", serverContentDigest: null });
});

test("a draft the assistant wrote says it is not yet saved after a reload, when its first save never answered", async () => {
  const create = deferred<Response>();
  installRoutes(({ url, method }) => {
    if (url.endsWith("/api/chat/complete")) return json({ choices: [{ message: { role: "assistant", content: "# Remote Work\n\nTeams that write things down move faster." } }], citations: [] });
    if (/\/api\/drafts$/.test(url) && method === "POST") return create.promise;
    return undefined;
  });
  const handoff: DraftHandoffRequest = { id: "handoff-lost", kind: "document", prompt: "Write an essay about remote work", webSearch: false, modelId: null, knowledgeIds: [], attachments: [], chatContext: null };
  const first = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialRequest={handoff} />);
  await waitFor(() => expect(within(first.container).getByRole("textbox", { name: "Document body" })).toHaveTextContent("Teams that write things down move faster."));
  await pause(30);
  first.unmount();

  const second = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await openFromHistory(second.container, "Remote Work");
  await waitFor(() => expect(within(second.container).getByRole("textbox", { name: "Document body" })).toHaveTextContent("Teams that write things down move faster."));
  expect(saveStatus()).toHaveTextContent("Local only");
  expect(within(second.container).getByRole("button", { name: "Retry" })).toBeInTheDocument();
});

test("unsent edits from before a reload, sent with Retry, are recorded as saved, and the copy can then make room", async () => {
  const unsent = { ...accountCopy(1, 0, "<p>Clause 1: Offline edit.</p>"), title: "Client brief", serverSavePending: true, cacheWriterId: "page-before-reload" };
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([unsent]));
  const api = install();
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await openFromHistory(view.container, "Client brief");
  await waitFor(() => expect(within(view.container).getByRole("textbox", { name: "Document body" })).toHaveTextContent("Offline edit."));
  fireEvent.click(within(view.container).getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));
  await pause(20);

  expect(api.asked("/api/drafts/account-1").filter((request) => request.method === "PUT")).toHaveLength(1);
  expect(browserCopies().find((entry) => entry.id === "kept-1")).toMatchObject({ serverSavePending: false, serverRevision: 3 });
  expect(summarizeUnsyncedWork({ threads: [] }, SCOPE).total).toBe(0);
});

test("another tab's newer unsent edits are still never marked saved by this tab's save of older ones", async () => {
  const unsent = { ...accountCopy(1, 0, "<p>Clause 1: Offline edit.</p>"), title: "Client brief", serverSavePending: true, cacheWriterId: "page-before-reload" };
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([unsent]));
  const put = deferred<Response>();
  installRoutes(({ url, method }) => (/\/api\/drafts\/account-1$/.test(url) && method === "PUT" ? put.promise : undefined));
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await openFromHistory(view.container, "Client brief");
  await waitFor(() => expect(within(view.container).getByRole("textbox", { name: "Document body" })).toHaveTextContent("Offline edit."));
  fireEvent.click(within(view.container).getByRole("button", { name: "Retry" }));
  // While that save is on its way, the other tab stores newer edits.
  const newer = { ...unsent, content: "<p>Clause 1: Newer edit in the other tab.</p>", cacheWriterId: "other-tab" };
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([newer]));
  put.resolve(json(serverDraft("account-1", "Client brief", "<p>Clause 1: Offline edit.</p>", 3)));
  await pause(50);

  expect(browserCopies().find((entry) => entry.id === "kept-1")).toMatchObject({ content: newer.content, serverSavePending: true });
});

/* A first save's key answered "already made" (opus-storefix5). The page goes
 * into that draft only where no one else's work can be replaced; otherwise
 * the person is told it changed elsewhere and nothing is sent. */

const editorIn = (scope: HTMLElement) => within(scope).getByRole("textbox", { name: "Document body" });

function typeAndSave(scope: HTMLElement, html: string) {
  editorIn(scope).innerHTML = html;
  fireEvent.input(editorIn(scope));
  fireEvent.click(within(scope).getByRole("button", { name: "Save version" }));
}

test("a first save sent again by itself never goes into a draft whose first revision is other work", async () => {
  // Another tab saved newer work under this draft's key; this browser still
  // holds the older copy (the reviewer's finding 1a).
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([waitingCopy({ content: "<p>Original unedited template.</p>", createKey: FIRST_KEY })]));
  const account = installKeyedAccount({
    drafts: [{ id: "draft-1", title: "Harbor memo", content: "<p>Final negotiated terms.</p>", revision: 1, kind: "document" }],
    keys: { [FIRST_KEY]: "draft-1" },
    listed: true,
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await waitFor(() => expect(browserCopies().find((entry) => entry.id === "draft-local")?.serverId).toBe("draft-1"));
  await pause(30);

  expect(account.creates()).toHaveLength(1);
  expect(account.puts()).toHaveLength(0);
  expect(account.drafts()).toMatchObject([{ id: "draft-1", content: "<p>Final negotiated terms.</p>", revision: 1 }]);
  expect(browserCopies().find((entry) => entry.id === "draft-local")).toMatchObject({ content: "<p>Original unedited template.</p>", serverSavePending: true, serverRevision: null });
});

test("Retry of a first save whose draft holds other work says it changed elsewhere, sends nothing, and keeps both", async () => {
  // The reviewer's finding 1b.
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([waitingCopy({ content: "<p>Fee schedule $500.</p>", createKey: FIRST_KEY })]));
  const account = installKeyedAccount({
    drafts: [{ id: "draft-1", title: "Harbor memo", content: "<p>Signed fee schedule $950.</p>", revision: 1, kind: "document" }],
    keys: { [FIRST_KEY]: "draft-1" },
  });
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await retryFromHistory(view.container, "Harbor memo", "Fee schedule $500.");
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Draft changed elsewhere"));
  await pause(20);

  expect(account.puts()).toHaveLength(0);
  expect(account.drafts()).toMatchObject([{ id: "draft-1", content: "<p>Signed fee schedule $950.</p>", revision: 1 }]);
  expect(editorIn(view.container)).toHaveTextContent("Fee schedule $500.");

  fireEvent.click(within(view.container).getByRole("button", { name: /Reload server copy/i }));
  await waitFor(() => expect(editorIn(view.container)).toHaveTextContent("Signed fee schedule $950."));
  expect(browserCopies().filter((entry) => entry.content.includes("Fee schedule $500."))).toMatchObject([{ title: "Harbor memo (local copy)", serverId: null }]);
  expect(account.puts()).toHaveLength(0);
});

test("a first save whose answer was lost, then more edits in the same window, saves as the next revision of one draft", async () => {
  const account = installKeyedAccount({ loseAnswers: 1 });
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  typeAndSave(view.container, "<p>First words.</p>");
  await waitFor(keptOnThisDevice);
  typeAndSave(view.container, "<p>First words. More words.</p>");
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));
  await pause(20);

  expect(account.creates().map((request) => request.body?.create_key)).toEqual([account.creates()[0].body?.create_key, account.creates()[0].body?.create_key]);
  expect(account.drafts()).toHaveLength(1);
  expect(account.drafts()[0]).toMatchObject({ revision: 2, content: expect.stringContaining("More words.") });
  expect(account.puts().map((request) => request.body?.expected_revision)).toEqual([1]);
});

test("a draft open in one workspace is left to it by a second workspace in the same window: one account draft", async () => {
  // The reviewer's finding 2a.
  const account = installKeyedAccount({ offline: true, listed: true });
  const one = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialDraft={transfer("document")} />);
  await waitFor(() => expect(account.creates()).toHaveLength(1));
  await waitFor(() => expect(within(one.container).getByRole("button", { name: "Retry" })).toBeTruthy());
  account.goOnline();
  const two = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await waitFor(() => expect(account.lists().length).toBeGreaterThanOrEqual(1));
  await pause(60);
  expect(account.creates()).toHaveLength(1);

  fireEvent.click(within(one.container).getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(within(one.container).getByRole("status", { name: "Save status" })).toHaveTextContent("Saved"));
  await pause(20);
  two.unmount();

  expect(account.drafts()).toHaveLength(1);
  expect(new Set(account.creates().map((request) => request.body?.create_key)).size).toBe(1);
});

test("a rename saved after another tab bound the same draft goes into that one draft, never a second", async () => {
  // The reviewer's finding 2b: the other tab sent the same first save this
  // window sent offline, and bound the browser copy to it.
  const account = installKeyedAccount({ offline: true });
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialDraft={transfer("document")} />);
  await waitFor(() => expect(account.creates()).toHaveLength(1));
  await waitFor(keptOnThisDevice);
  const local = browserCopies()[0];
  const firstSave = account.creates()[0].body ?? {};
  account.goOnline();
  account.add({ id: "draft-tab-b", title: String(firstSave.title), content: String(firstSave.content), revision: 1, kind: "document" }, draftCreateKey(local.id));
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([{ ...local, serverId: "draft-tab-b", serverRevision: 1, serverSavePending: false, serverContentDigest: draftContentDigest(local.content), createKey: undefined }]));

  fireEvent.change(within(view.container).getByLabelText("Document title"), { target: { value: "Harbor memo, final" } });
  fireEvent.click(within(view.container).getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));
  await pause(20);

  expect(account.drafts()).toMatchObject([{ id: "draft-tab-b", title: "Harbor memo, final", revision: 2 }]);
  expect(browserCopies().filter((entry) => entry.id === local.id)).toMatchObject([{ serverId: "draft-tab-b", serverSavePending: false }]);
});

test("a first save the account refuses for good is not sent again by itself, only when the person asks", async () => {
  // The reviewer's finding 5a. (Each test here uses its own draft: a draft
  // opened in an earlier test keeps its binding in this module.)
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([waitingCopy({ id: "draft-refused", createKey: draftCreateKey("draft-refused") })]));
  const account = installKeyedAccount({ refuseCreates: 422, listed: true });
  for (let open = 1; open <= 3; open += 1) {
    const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
    await waitFor(() => expect(account.lists()).toHaveLength(open));
    await pause(40);
    view.unmount();
  }
  expect(account.creates()).toHaveLength(1);
  expect(browserCopies()[0]).toMatchObject({ id: "draft-refused", firstSaveRefused: true, serverSavePending: true });

  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await retryFromHistory(view.container, "Harbor memo", "Harbor memo body.");
  await waitFor(() => expect(account.creates()).toHaveLength(2));
});

test("a first save sent by itself stops when its workspace closes: nothing more is sent or stored", async () => {
  // The reviewer's finding 5b.
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([waitingCopy({ id: "draft-closing", createKey: draftCreateKey("draft-closing") })]));
  const answers = deferred<void>();
  const account = installKeyedAccount({
    drafts: [{ id: "draft-1", title: "Harbor memo", content: "<p>Older text.</p>", revision: 1, kind: "document" }],
    keys: { [draftCreateKey("draft-closing")]: "draft-1" },
    listed: true,
    answersWait: answers.promise,
  });
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await waitFor(() => expect(account.creates()).toHaveLength(1));
  view.unmount();
  answers.resolve();
  await pause(60);

  expect(account.puts()).toHaveLength(0);
  expect(browserCopies()[0]).toMatchObject({ id: "draft-closing", serverId: null, serverSavePending: true });
});

test("reloading the account's copy over the same work, written with other spaces in its title, keeps no local copy", async () => {
  // The reviewer's finding 6a: one title rule for every comparison.
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([{ ...waitingCopy({ id: "server-draft-1", title: "Motion   to  Dismiss", content: "<p>Body</p>" }), serverId: "draft-1", serverRevision: 1 }]));
  installKeyedAccount({ drafts: [{ id: "draft-1", title: "Motion to Dismiss", content: "<p>Body</p>", revision: 2, kind: "document" }] });
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await retryFromHistory(view.container, "Motion\\s+to\\s+Dismiss", "Body");
  fireEvent.click(await within(view.container).findByRole("button", { name: /Reload server copy/i }));
  await pause(60);

  expect(browserCopies().filter((entry) => entry.title.endsWith("(local copy)"))).toHaveLength(0);
});

const matchesAsked = (sent: Sent[]) => sent.filter((request) => request.url.endsWith("/match"));

test("reloading the account's copy keeps no local copy when the account says it holds exactly what the editor shows", async () => {
  // Written differently here, the same to the account (its own cleaning).
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([{ ...waitingCopy({ id: "server-draft-1", title: "Lease", content: "<p><strong>Rent</strong> due monthly.</p>" }), serverId: "draft-1", serverRevision: 1 }]));
  const account = installKeyedAccount({ drafts: [{ id: "draft-1", title: "Lease", content: "<p>Rent due monthly.</p>", revision: 2, kind: "document" }], cleans: (content) => content.replace(/<\/?strong>/g, "") });
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await retryFromHistory(view.container, "Lease", "due monthly");
  fireEvent.click(await within(view.container).findByRole("button", { name: /Reload server copy/i }));
  await waitFor(() => expect(editorIn(view.container).innerHTML).not.toContain("<strong>"));
  await pause(30);

  expect(matchesAsked(account.sent)).toMatchObject([{ method: "POST", url: expect.stringContaining("/api/drafts/draft-1/versions/2/match") }]);
  expect(browserCopies().filter((entry) => entry.title.endsWith("(local copy)"))).toHaveLength(0);
  expect(browserCopies()).toMatchObject([{ id: "server-draft-1", serverId: "draft-1", serverRevision: 2 }]);
  expect(browserCopies()[0].serverSavePending ?? false).toBe(false);
});

test("reloading the account's copy over a picture only this browser holds keeps the editor's work as a local copy, without asking", async () => {
  const address = "/api/chat/generated-images/a.jpg?token=v1.synthetic2";
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([{ ...waitingCopy({ id: "server-draft-1", title: "Site visit", content: `<p><img src="${address}" alt="View"></p><p>Calm water.</p>` }), serverId: "draft-1", serverRevision: 1 }]));
  const account = installKeyedAccount({ drafts: [{ id: "draft-1", title: "Site visit", content: '<p><img alt="View"></p><p>Calm water.</p>', revision: 2, kind: "document" }], cleans: (content) => content.replace(/ src="\/api\/chat\/[^"]*"/g, "") });
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await retryFromHistory(view.container, "Site visit", "Calm water");
  fireEvent.click(await within(view.container).findByRole("button", { name: /Reload server copy/i }));
  await waitFor(() => expect(browserCopies().filter((entry) => entry.title.endsWith("(local copy)"))).toHaveLength(1));

  expect(matchesAsked(account.sent)).toHaveLength(0);
  expect(browserCopies().find((entry) => entry.title.endsWith("(local copy)"))?.content).toContain(address);
});

test("a draft that changed elsewhere says why in the Share dialog, and opening it sends nothing", async () => {
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([{ ...waitingCopy({ id: "server-draft-1", title: "Lease", content: "<p>Our edits.</p>" }), serverId: "draft-1", serverRevision: 1 }]));
  const account = installKeyedAccount({ drafts: [{ id: "draft-1", title: "Lease", content: "<p>Their edits.</p>", revision: 2, kind: "document" }] });
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await retryFromHistory(view.container, "Lease", "Our edits.");
  await waitFor(() => expect(saveStatus()).toHaveTextContent(/changed elsewhere/i));
  const writes = account.sent.filter((request) => request.method !== "GET").length;
  fireEvent.click(within(view.container).getByRole("button", { name: "Share" }));
  await pause(60);

  expect(await screen.findByText(/could not be saved to your account yet/i)).toBeInTheDocument();
  expect(account.sent.filter((request) => request.method !== "GET")).toHaveLength(writes);
  expect(account.drafts()).toMatchObject([{ id: "draft-1", content: "<p>Their edits.</p>", revision: 2 }]);
});

test("the preview of a copy waiting to be saved shows what this browser holds, never the account's newer revision", async () => {
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([{ ...waitingCopy({ id: "server-draft-1", title: "Lease", content: "<p>Our waiting edits.</p>" }), serverId: "draft-1", serverRevision: 1, serverContentStale: true }]));
  const account = installKeyedAccount({ drafts: [{ id: "draft-1", title: "Lease", content: "<p>Their edits.</p>", revision: 2, kind: "document" }] });
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(within(view.container).getByRole("button", { name: "Document history" }));
  const card = await within(view.container).findByRole("button", { name: /Restore Lease/ });
  fireEvent.mouseEnter(card.closest(".draft-history-entry")!);

  expect(await screen.findByText(/Our waiting edits\./)).toBeInTheDocument();
  expect(account.reads("draft-1")).toHaveLength(0);
});

test("a copy emptied to make room for chat text is fetched from the account when opened, never shown empty", async () => {
  const body = `<p>Old memo body. ${"M".repeat(200_000)}</p>`;
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([
    { ...accountCopy(1, 0, body), title: "Old memo", serverRevision: 1, serverContentDigest: draftContentDigest(body), updatedAt: "2026-10-01T12:00:00.000Z" },
  ]));
  const account = installKeyedAccount({ drafts: [{ id: "account-1", title: "Old memo", content: body, revision: 1, kind: "document" }] });
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(within(view.container).getByRole("button", { name: "Document history" }));
  await within(view.container).findByRole("button", { name: /Restore Old memo/ });

  limitBrowserStorage(JSON.stringify(browserCopies()).length + 120_000);
  let stored = false;
  act(() => {
    stored = writeMakingRoomFromDrafts("aperture-chats-v2-user-admin", "C".repeat(150_000), "user-admin");
  });
  expect(stored).toBe(true);
  expect(contentOf("kept-1")).toBe("");

  fireEvent.click(await within(view.container).findByRole("button", { name: /Restore Old memo/ }));
  await waitFor(() => expect(editorIn(view.container)).toHaveTextContent("Old memo body."));
  expect(account.reads("account-1")).toHaveLength(1);
});

test("copies an older build stored of real documents are recognised as the account's, so storage stays within its budget", async () => {
  // The reviewer's finding 4b: documents the editor writes, laid out in
  // pages, that the account says it holds. The page never predicts the
  // account's cleaning; it offers each copy as the older build sent it.
  const bodies = ['<p style="text-align: center;"><strong>Styled</strong> terms.</p>', "<table><tbody><tr><td>Fee</td><td>4%</td></tr></tbody></table>",
    '<figure class="document-media-block document-chart-figure"><p>Chart.</p></figure>', '<figure class="document-media-block document-diagram-figure" data-diagram-source="flowchart%20LR"><div class="document-diagram-pending">Diagram will render on this page.</div></figure>'];
  const picture = `data:image/png;base64,${"A".repeat(1_100_000)}`;
  const copies = bodies.map((body, index) => olderBuildCopy(4 - index, `<section class="document-page" data-page-number="1"><span class="document-page-label">Page 1</span>${body}<p><img src="${picture}" alt="Exhibit"></p></section>`));
  window.localStorage.setItem(CACHE_KEY, JSON.stringify(copies));
  const account = installOlderBuildAccount(Object.fromEntries(copies.map((copy) => [copy.serverId!, draftFlowHtml(copy.content)])));
  const before = window.localStorage.getItem(CACHE_KEY)!.length;
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await waitFor(() => expect(account.checks()).toHaveLength(4));
  await waitFor(() => expect(window.localStorage.getItem(CACHE_KEY)!.length).toBeLessThan(HELD_COPY_BUDGET_CHARS));

  expect(before).toBeGreaterThan(4_400_000);
  expect(browserCopies().filter((entry) => entry.content === "")).toHaveLength(2);
});

test("the browser keeps a document as the account stores it: a drawn diagram as its source, not its picture", async () => {
  // opus-diagramfix's note for the storage owner: the page form carries each
  // drawn diagram's picture (often hundreds of KB) that the page draws again
  // on open, so the browser keeps the form the account gets.
  const picture = `data:image/png;base64,${"iVBORw0KGgo".repeat(20_000)}`;
  const figure = '<figure class="document-media-block document-diagram-figure" contenteditable="false" data-diagram-language="mermaid" ' +
    `data-diagram-source="flowchart%20LR%0A%20%20A%20--%3E%20B" data-diagram-rendered="true"><img src="${picture}" alt="Flow"></figure>`;
  const pageForm = `<section class="document-page"><p>Harbor memo body.</p>${figure}</section>`;
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([waitingCopy({ id: "draft-drawn", content: pageForm, createKey: draftCreateKey("draft-drawn") })]));
  const account = installKeyedAccount({ listed: true });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await waitFor(() => expect(browserCopies()).toMatchObject([{ id: "draft-drawn", serverId: "draft-1", serverSavePending: false }]));
  await pause(20);

  const [copy] = browserCopies();
  expect(account.drafts()).toHaveLength(1);
  expect(copy.content).not.toContain("data:image/png");
  expect(copy.content).not.toContain("document-page");
  expect(copy.content).toContain('data-diagram-source="flowchart%20LR%0A%20%20A%20--%3E%20B"');
  expect(copy.content.length).toBeLessThan(pageForm.length / 100);
  expect(holdsAccountCopy(copy as Parameters<typeof holdsAccountCopy>[0])).toBe(true);
});

test("a transfer whose pictures are still addresses, cut off by a reload, finishes as its own draft: no conflict, nothing overwritten", async () => {
  // Seen in a real browser: the account drops picture addresses, so its
  // revision 1 never matched the copy, and the person was told the draft had
  // changed elsewhere. Revision 1 is exactly what this same send stores.
  // Its own id: earlier tests leave this window holding a binding for draft-local.
  const GOLF_KEY = draftCreateKey("draft-golf");
  const sentContent = '<h1>Golf survey</h1><p><img src="/api/chat/generated-images/a.jpg?token=v1.synthetic1" alt="Station 1 view"></p><p>Calm water.</p>';
  const storedByAccount = '<h1>Golf survey</h1><p><img alt="Station 1 view"></p><p>Calm water.</p>';
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([waitingCopy({ id: "draft-golf", title: "Golf survey", content: sentContent, createKey: GOLF_KEY })]));
  const account = installKeyedAccount({
    drafts: [{ id: "draft-1", title: "Golf survey", content: storedByAccount, revision: 1, kind: "document" }],
    keys: { [GOLF_KEY]: "draft-1" },
    listed: true,
    cleans: (content) => content.replace(/ src="\/api\/chat\/[^"]*"/g, ""),
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  await waitFor(() => expect(browserCopies()).toMatchObject([{ id: "draft-golf", serverId: "draft-1", serverRevision: 1, serverSavePending: false }]));
  await pause(20);

  expect(account.puts()).toHaveLength(0);
  expect(account.drafts()).toMatchObject([{ id: "draft-1", content: storedByAccount, revision: 1 }]);
  expect(browserCopies()[0].content).toContain("/api/chat/generated-images/a.jpg");
  expect(browserCopies()[0]).not.toMatchObject({ serverContentStale: true });
});
