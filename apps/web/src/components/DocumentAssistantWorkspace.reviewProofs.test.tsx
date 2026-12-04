/**
 * The reviews' proofs, kept (neon-recheck-store5: findings and sound checks).
 * The account, not the browser, judges whether a copy is the same work as a
 * stored revision; a draft bound at an unknown revision is acted on by
 * nothing until the person chooses.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import { accountDraftTitle, draftTitleForAccount, MAX_DRAFT_TITLE_CHARS } from "../lib/api/drafts";
import { sampleChartHtml } from "../lib/documentChart";
import { sameLocalWork } from "../lib/draftCopyCheck";
import { draftHtmlForAccount } from "../lib/draftPageLayout";
import { sanitizeDocumentHtml } from "../lib/draftRedline";
import { limitBrowserStorage } from "../lib/__fixtures__/browserStorageQuota";
import { awaitsKeyedFirstSave, draftContentDigest, draftCreateKey, writeMakingRoomFromDrafts } from "../lib/draftServerSync";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";

const CACHE_KEY = "aperture-drafts-cache-v2:tenant-example:user-admin";
const CHAT_KEY = "aperture-chats-v2-user-admin";
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}

function serverDraft(id: string, title: string, content: string, revision: number, kind = "document") {
  const now = "2026-12-03T12:00:00Z";
  return {
    document: {
      id,
      tenant_id: "tenant-example",
      owner_user_id: "user-admin",
      matter_id: null,
      title,
      kind,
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

function readReq(input: RequestInfo | URL, init?: RequestInit) {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
  return { url, method: (init?.method ?? "GET").toUpperCase(), body };
}

function browserCopies() {
  return JSON.parse(window.localStorage.getItem(CACHE_KEY) ?? "[]") as Array<Record<string, unknown>>;
}

const pause = (ms: number) => act(() => new Promise((resolve) => window.setTimeout(resolve, ms)));

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("aperture-ask-when-unclear-user-admin", "off");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("A draft bound at an unknown revision is left alone until the person chooses", () => {
  test("1a: a first save that meets other work on a shared draft joins no live co-editing and keeps the editor text", async () => {
    const historyId = "draft-shared-conflict-1a";
    const tabAText = "<p>Tab A confidential settlement terms ($5M).</p>";
    const tabBText = "<p>Tab B shared draft text.</p>";

    // Seed localStorage with an unbound pending copy (not auto-finished because createKey omitted)
    window.localStorage.setItem(
      CACHE_KEY,
      JSON.stringify([
        {
          id: historyId,
          title: "Settlement Memo",
          summary: "Local edits",
          sourceLabel: "Manual",
          content: tabAText,
          updatedAt: "2026-12-03T12:00:00.000Z",
          status: "complete",
          kind: "document",
          serverId: null,
          serverRevision: null,
          serverSavePending: true,
        },
      ]),
    );

    const livePuts: Array<Record<string, unknown> | null> = [];
    let liveGets = 0;

    const fetchMock = globalThis.fetch as unknown as { mockImplementation: (fn: typeof fetch) => void };
    fetchMock.mockImplementation(async (input, init) => {
      const req = readReq(input, init);
      if (req.url.endsWith("/api/drafts") && req.method === "GET") return json([]);
      if (req.url.endsWith("/api/drafts") && req.method === "POST") {
        // Key already exists on a SHARED server draft with different rev 1 content
        return json({ ...serverDraft("srv-shared-1", "Settlement Memo", tabBText, 1), created: false }, 200);
      }
      if (req.url.endsWith("/api/drafts/srv-shared-1/sharing")) {
        return json({
          draft_id: "srv-shared-1",
          owner: { id: "user-admin", display_name: "Alex Morgan", email: "alex@example.test" },
          role: "owner",
          can_manage: true,
          matter_bound: false,
          groups: [],
          people: [{ id: "user-colleague", display_name: "Pat Counsel", email: "pat@example.test" }],
        });
      }
      if (req.url.endsWith("/api/drafts/srv-shared-1/live") && req.method === "GET") {
        liveGets += 1;
        return json({
          live: {
            draft_id: "srv-shared-1",
            seq: 3,
            current_revision: 1,
            title: "Settlement Memo",
            content: tabBText,
            updated_by_user_id: "user-colleague",
            updated_by_client: "c-other",
            updated_at: "2026-12-03T12:01:00Z",
          },
          updated_by_name: "Pat Counsel",
        });
      }
      if (req.url.endsWith("/api/drafts/srv-shared-1/live") && req.method === "PUT") {
        livePuts.push(req.body);
        return json({
          live: {
            draft_id: "srv-shared-1",
            seq: 4,
            current_revision: 1,
            title: String(req.body?.title ?? ""),
            content: String(req.body?.content ?? ""),
            updated_by_user_id: "user-admin",
            updated_by_client: String(req.body?.client_id ?? ""),
            updated_at: "2026-12-03T12:02:00Z",
          },
          updated_by_name: "Alex Morgan",
        });
      }
      if (req.url.includes("/api/drafts/srv-shared-1/events")) {
        return new Response("", { status: 200, headers: { "Content-Type": "text/event-stream" } });
      }
      if (req.url.endsWith("/api/drafts/srv-shared-1/versions")) return json([]);
      return json({ error: "unexpected" }, 404);
    });

    render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
    // Open history and restore our unbound draft
    fireEvent.click(screen.getByRole("button", { name: /History/i }));
    const restoreBtn = await screen.findByRole("button", { name: /Restore Settlement Memo/i });
    fireEvent.click(restoreBtn);

    // Confirm editor holds Tab A's text
    const editor = document.querySelector("[contenteditable='true']") as HTMLElement;
    await waitFor(() => expect(editor.textContent).toContain("Tab A confidential settlement terms ($5M)"));

    // Click Retry -> createDraftOnce gets created:false with different rev 1 -> binds revision:null + 409
    fireEvent.click(screen.getByRole("button", { name: /^Retry$/i }));
    await waitFor(() => expect(screen.getByRole("status", { name: "Save status" })).toHaveTextContent(/changed elsewhere/i));
    await pause(150);

    // REQUIRED: A draft bound with unknown revision (409 conflict) MUST NOT join live co-editing
    // and MUST NOT overwrite Tab A's editor text!
    expect(editor.textContent).toContain("Tab A confidential settlement terms ($5M)");
    expect(liveGets).toBe(0);
    expect(livePuts).toHaveLength(0);
  });

  test("1b: reopening a draft kept waiting on that choice joins no live co-editing and keeps the editor text", async () => {
    const historyId = "draft-unknown-rev-1b";
    const localText = "<p>Local conflicted edits awaiting user choice.</p>";
    const remoteLiveText = "<p>Remote live copy from collaborator.</p>";

    window.localStorage.setItem(
      CACHE_KEY,
      JSON.stringify([
        {
          id: historyId,
          title: "Shared Brief",
          summary: "Conflicted copy",
          sourceLabel: "Manual",
          content: localText,
          updatedAt: "2026-12-03T12:00:00.000Z",
          status: "complete",
          kind: "document",
          serverId: "srv-shared-1b",
          serverRevision: null,
          serverContentStale: true,
          serverSavePending: true,
        },
      ]),
    );

    let liveGets = 0;
    const fetchMock = globalThis.fetch as unknown as { mockImplementation: (fn: typeof fetch) => void };
    fetchMock.mockImplementation(async (input, init) => {
      const req = readReq(input, init);
      if (req.url.endsWith("/api/drafts") && req.method === "GET") return json([]);
      if (req.url.endsWith("/api/drafts/srv-shared-1b/sharing")) {
        return json({
          draft_id: "srv-shared-1b",
          owner: { id: "user-admin", display_name: "Alex Morgan", email: "alex@example.test" },
          role: "owner",
          can_manage: true,
          matter_bound: false,
          groups: [],
          people: [{ id: "user-colleague", display_name: "Pat Counsel", email: "pat@example.test" }],
        });
      }
      if (req.url.endsWith("/api/drafts/srv-shared-1b/live") && req.method === "GET") {
        liveGets += 1;
        return json({
          live: {
            draft_id: "srv-shared-1b",
            seq: 5,
            current_revision: 2,
            title: "Shared Brief",
            content: remoteLiveText,
            updated_by_user_id: "user-colleague",
            updated_by_client: "c-other",
            updated_at: "2026-12-03T12:01:00Z",
          },
          updated_by_name: "Pat Counsel",
        });
      }
      if (req.url.includes("/api/drafts/srv-shared-1b/events")) {
        return new Response("", { status: 200, headers: { "Content-Type": "text/event-stream" } });
      }
      if (req.url.endsWith("/api/drafts/srv-shared-1b/versions")) return json([]);
      return json({ error: "unexpected" }, 404);
    });

    render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
    fireEvent.click(screen.getByRole("button", { name: /History/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Restore Shared Brief/i }));

    const editor = document.querySelector("[contenteditable='true']") as HTMLElement;
    await pause(150);

    expect(editor.textContent).toContain("Local conflicted edits awaiting user choice.");
    expect(liveGets).toBe(0);
  });

  test("1c: a conflicted draft never joins live co-editing, so typing pushes nothing to the shared draft", async () => {
    const historyId = "draft-live-bypass-1c";
    const tabAText = "<p>Tab A unsaved draft.</p>";
    const tabBText = "<p>Tab B shared draft.</p>";

    window.localStorage.setItem(
      CACHE_KEY,
      JSON.stringify([
        {
          id: historyId,
          title: "Co-edited Contract",
          summary: "Local edits",
          sourceLabel: "Manual",
          content: tabAText,
          updatedAt: "2026-12-03T12:00:00.000Z",
          status: "complete",
          kind: "document",
          serverId: null,
          serverRevision: null,
          serverSavePending: true,
        },
      ]),
    );

    let liveGetStarted = false;
    let resolveLiveGet!: (resp: Response) => void;
    const liveGetDeferred = new Promise<Response>((resolve) => {
      resolveLiveGet = resolve;
    });
    const livePuts: Array<Record<string, unknown> | null> = [];

    const fetchMock = globalThis.fetch as unknown as { mockImplementation: (fn: typeof fetch) => void };
    fetchMock.mockImplementation(async (input, init) => {
      const req = readReq(input, init);
      if (req.url.endsWith("/api/drafts") && req.method === "GET") return json([]);
      if (req.url.endsWith("/api/drafts") && req.method === "POST") {
        return json({ ...serverDraft("srv-shared-1c", "Co-edited Contract", tabBText, 1), created: false }, 200);
      }
      if (req.url.endsWith("/api/drafts/srv-shared-1c/sharing")) {
        return json({
          draft_id: "srv-shared-1c",
          owner: { id: "user-admin", display_name: "Alex Morgan", email: "alex@example.test" },
          role: "owner",
          can_manage: true,
          matter_bound: false,
          groups: [],
          people: [{ id: "user-colleague", display_name: "Pat Counsel", email: "pat@example.test" }],
        });
      }
      if (req.url.endsWith("/api/drafts/srv-shared-1c/live") && req.method === "GET") {
        liveGetStarted = true;
        return liveGetDeferred;
      }
      if (req.url.endsWith("/api/drafts/srv-shared-1c/live") && req.method === "PUT") {
        livePuts.push(req.body);
        return json({
          live: {
            draft_id: "srv-shared-1c",
            seq: 4,
            current_revision: 1,
            title: String(req.body?.title ?? ""),
            content: String(req.body?.content ?? ""),
            updated_by_user_id: "user-admin",
            updated_by_client: String(req.body?.client_id ?? ""),
            updated_at: "2026-12-03T12:02:00Z",
          },
          updated_by_name: "Alex Morgan",
        });
      }
      if (req.url.includes("/api/drafts/srv-shared-1c/events")) {
        return new Response("", { status: 200, headers: { "Content-Type": "text/event-stream" } });
      }
      if (req.url.endsWith("/api/drafts/srv-shared-1c/versions")) return json([]);
      return json({ error: "unexpected" }, 404);
    });

    render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
    fireEvent.click(screen.getByRole("button", { name: /History/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Restore Co-edited Contract/i }));

    const editor = document.querySelector("[contenteditable='true']") as HTMLElement;
    fireEvent.click(screen.getByRole("button", { name: /^Retry$/i }));
    await waitFor(() => expect(screen.getByRole("status", { name: "Save status" })).toHaveTextContent(/changed elsewhere/i));
    // The reviewer waited here for co-editing to start; it now never does.
    await pause(200);
    expect(liveGetStarted).toBe(false);

    // User types while GET /live is in flight -> mine !== loadedFrom -> merge triggers PUT /live!
    editor.innerHTML = "<p>Tab A unsaved draft.</p><p>Extra conflicted sentence typed by Tab A.</p>";
    fireEvent.input(editor);
    resolveLiveGet(
      json({
        live: {
          draft_id: "srv-shared-1c",
          seq: 3,
          current_revision: 1,
          title: "Co-edited Contract",
          content: tabBText,
          updated_by_user_id: "user-colleague",
          updated_by_client: "c-other",
          updated_at: "2026-12-03T12:01:00Z",
        },
        updated_by_name: "Pat Counsel",
      }),
    );

    await pause(200);
    // REQUIRED: MUST NOT push conflicted text to PUT /live!
    expect(livePuts).toHaveLength(0);
  });
});

describe("One payload drives the size check, the send and the stored proof", () => {
  // Builds and measures a page over 8 MB: seconds of work on a slow machine.
  test("3: a document whose drawn diagrams make the page over 8 MB, but whose sent form is small, saves", async () => {
    const hugePng = `data:image/png;base64,${"A".repeat(4_500_000)}`;
    const twoDrawnDiagrams =
      `<section class="document-page" data-page-number="1"><span class="document-page-label">Page 1</span>` +
      `<p>Executive summary.</p>` +
      `<figure class="document-media-block document-diagram-figure" data-diagram-source="flowchart%20TD%0A%20%20A--%3EB" data-diagram-rendered="true"><img src="${hugePng}" alt="D1"></figure>` +
      `<figure class="document-media-block document-diagram-figure" data-diagram-source="flowchart%20TD%0A%20%20C--%3ED" data-diagram-rendered="true"><img src="${hugePng}" alt="D2"></figure>` +
      `</section>`;
    expect(twoDrawnDiagrams.length).toBeGreaterThan(8_388_608);

    let postCount = 0;
    const fetchMock = globalThis.fetch as unknown as { mockImplementation: (fn: typeof fetch) => void };
    fetchMock.mockImplementation(async (input, init) => {
      const req = readReq(input, init);
      if (req.url.endsWith("/api/drafts") && req.method === "GET") return json([]);
      if (req.url.endsWith("/api/drafts") && req.method === "POST") {
        postCount += 1;
        return json(serverDraft("srv-big-diag", String(req.body?.title ?? ""), String(req.body?.content ?? ""), 1), 201);
      }
      if (req.url.includes("/sharing")) {
        return json({ draft_id: "srv-big-diag", owner: { id: "user-admin", display_name: "Alex", email: "a@b.c" }, role: "owner", can_manage: true, matter_bound: false, groups: [], people: [] });
      }
      return json({ error: "unexpected" }, 404);
    });

    render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
    const editor = document.querySelector("[contenteditable='true']") as HTMLElement;
    fireEvent.input(editor, { target: { innerHTML: twoDrawnDiagrams } });
    fireEvent.click(screen.getByRole("button", { name: /Save version/i }));

    // REQUIRED: draftHtmlForAccount strips the two drawn PNGs to < 1 KB, so POST /api/drafts MUST succeed!
    await waitFor(() => expect(postCount).toBe(1));
    expect(screen.getByRole("status", { name: "Save status" })).toHaveTextContent("Saved");
  }, 60_000);
});

describe("Making room re-reads each cache, leaves another tab's changes alone, and announces what it changed", () => {
  test("4a: another tab's unsent draft written after the caches were read is never wiped out", () => {
    const heldContent = `<p>${"H".repeat(20_000)}</p>`;
    const heldEntry = {
      id: "held-1",
      title: "Held memo",
      content: heldContent,
      updatedAt: "2026-12-01T10:00:00.000Z",
      status: "complete",
      serverId: "srv-1",
      serverRevision: 1,
      serverSavePending: false,
      serverContentDigest: draftContentDigest(heldContent),
    };
    window.localStorage.setItem(CACHE_KEY, JSON.stringify([heldEntry]));

    const tabBUnsent = {
      id: "unsent-from-tab-b",
      title: "Tab B critical unsent edits",
      content: "<p>Never lose this.</p>",
      updatedAt: "2026-12-03T12:00:00.000Z",
      status: "complete",
      serverId: null,
      serverRevision: null,
      serverSavePending: true,
    };

    // Tab B writes its unsent draft right after Tab A reads the caches
    // (after the first quota-exceeded chat write). localStorage has no
    // compare-and-set, so a write inside Tab A's own setItem cannot be seen;
    // the reviewer's original timing is that one, this is the window the
    // re-read before each write closes.
    // The tests' storage is its own object (test-setup.ts), not a Storage.
    const proto = window.localStorage;
    const realSetItem = proto.setItem.bind(proto);
    const realGetItem = proto.getItem.bind(proto);
    let injectedTabB = false;
    let chatAttempts = 0;
    vi.spyOn(proto, "getItem").mockImplementation((k: string) => {
      const value = realGetItem(k);
      if (k === CACHE_KEY && chatAttempts === 1 && !injectedTabB) {
        injectedTabB = true;
        const current = JSON.parse(value ?? "[]") as unknown[];
        realSetItem(CACHE_KEY, JSON.stringify([tabBUnsent, ...current]));
      }
      return value;
    });

    vi.spyOn(proto, "setItem").mockImplementation((k: string, v: string) => {
      if (k === CHAT_KEY) chatAttempts += 1;
      // The first chat write is over quota; later ones fit.
      if (k === CHAT_KEY && chatAttempts === 1) throw new DOMException("Quota exceeded", "QuotaExceededError");
      return realSetItem(k, v);
    });

    writeMakingRoomFromDrafts(CHAT_KEY, "X".repeat(5_000), "user-admin");

    const after = browserCopies();
    expect(injectedTabB).toBe(true);
    expect(after.some((entry) => entry.id === "unsent-from-tab-b")).toBe(true);
    expect(after.find((entry) => entry.id === "held-1")?.content).toBe(heldContent);
  });

  test("4b: when the freed space is taken before the put-back, the copies come back or every workspace is told", () => {
    const heldA = `<p>${"A".repeat(30_000)}</p>`;
    const heldB = `<p>${"B".repeat(30_000)}</p>`;
    window.localStorage.setItem(
      CACHE_KEY,
      JSON.stringify([
        {
          id: "held-a",
          title: "Held A",
          content: heldA,
          updatedAt: "2026-12-01T10:00:00.000Z",
          status: "complete",
          serverId: "srv-a",
          serverRevision: 1,
          serverContentDigest: draftContentDigest(heldA),
        },
        {
          id: "held-b",
          title: "Held B",
          content: heldB,
          updatedAt: "2026-12-02T10:00:00.000Z",
          status: "complete",
          serverId: "srv-b",
          serverRevision: 1,
          serverContentDigest: draftContentDigest(heldB),
        },
      ]),
    );

    const events: Event[] = [];
    const listener = (e: Event) => events.push(e);
    window.addEventListener("aperture-document-history-updated", listener);

    // Custom 100 KB quota that simulates another tab grabbing 25 KB as soon as CACHE_KEY shrinks
    const storage = window.localStorage;
    const rawSet = storage.setItem.bind(storage);
    let stoleSpace = false;
    vi.spyOn(storage, "setItem").mockImplementation((k: string, v: string) => {
      let used = k.length + String(v).length;
      for (let i = 0; i < storage.length; i += 1) {
        const other = storage.key(i)!;
        if (other !== k) used += other.length + (storage.getItem(other) ?? "").length;
      }
      if (used > 100_000) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      rawSet(k, v);
      if (k === CACHE_KEY && !stoleSpace && v.length < 40_000) {
        stoleSpace = true;
        rawSet("other-tab-key", "Z".repeat(45_000));
      }
    });

    try {
      // Chat write needs 95 KB (cannot fit even if both held copies are emptied)
      const ok = writeMakingRoomFromDrafts(CHAT_KEY, "C".repeat(95_000), "user-admin");
      expect(ok).toBe(false);

      const after = browserCopies();
      // Either putBack restored BOTH copies byte-for-byte OR (if putBack failed) workspaces were notified!
      const restoredAll = after.every((e) => typeof e.content === "string" && e.content.length > 0);
      expect(restoredAll || events.length > 0).toBe(true);
    } finally {
      window.removeEventListener("aperture-document-history-updated", listener);
    }
  });
});

describe("Every id a first-save key is made from has real randomness", () => {
  test("5: two AI drafts of the same request started in the same millisecond make two account drafts", async () => {
    const fixedNow = Date.parse("2026-12-03T15:00:00.000Z");
    vi.spyOn(Date, "now").mockReturnValue(fixedNow);

    let aiCall = 0;
    const createKeys: string[] = [];
    const createdByKey = new Map<string, ReturnType<typeof serverDraft>>();
    let nextId = 0;

    const fetchMock = globalThis.fetch as unknown as { mockImplementation: (fn: typeof fetch) => void };
    fetchMock.mockImplementation(async (input, init) => {
      const req = readReq(input, init);
      if (req.url.endsWith("/api/drafts") && req.method === "GET") return json([]);
      if (req.url.endsWith("/api/time")) return json({ unix: fixedNow / 1000, iso: "2026-12-03T15:00:00Z" });
      if (req.url.endsWith("/api/chat/complete")) {
        aiCall += 1;
        const text = aiCall === 1 ? "# Brief\n\nAlpha analysis unique to Tab 1." : "# Brief\n\nBeta analysis unique to Tab 2.";
        return json({ choices: [{ message: { role: "assistant", content: text } }], citations: [] });
      }
      if (req.url.endsWith("/api/drafts") && req.method === "POST") {
        const key = String(req.body?.create_key ?? "");
        createKeys.push(key);
        const existing = createdByKey.get(key);
        if (existing) return json({ ...existing, created: false }, 200);
        nextId += 1;
        const made = serverDraft(`srv-ai-${nextId}`, String(req.body?.title ?? ""), String(req.body?.content ?? ""), 1);
        createdByKey.set(key, made);
        return json({ ...made, created: true }, 201);
      }
      if (req.url.includes("/sharing")) {
        return json({ draft_id: "srv-ai-1", owner: { id: "user-admin", display_name: "Alex", email: "a@b.c" }, role: "owner", can_manage: true, matter_bound: false, groups: [], people: [] });
      }
      return json({ error: "unexpected" }, 404);
    });

    const handoff1 = {
      id: "handoff-a",
      kind: "document" as const,
      prompt: "Write a brief about merger terms",
      webSearch: false,
      modelId: null,
      knowledgeIds: [],
      attachments: [],
      chatContext: null,
    };
    const w1 = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialRequest={handoff1} />);
    await waitFor(() => expect(createKeys.length).toBe(1));
    w1.unmount();

    // Second device / browser starts another AI draft with the same prompt at the same ms
    window.localStorage.clear();
    window.localStorage.setItem("aperture-ask-when-unclear-user-admin", "off");
    const handoff2 = { ...handoff1, id: "handoff-b" };
    const w2 = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialRequest={handoff2} />);
    await waitFor(() => expect(createKeys.length).toBe(2));

    // REQUIRED: Two distinct AI drafts must derive DISTINCT create_keys and create TWO account drafts!
    expect(createKeys[0]).not.toBe(createKeys[1]);
    expect(createdByKey.size).toBe(2);
    w2.unmount();
  });
});

describe("A first save this window sent, whose answer was lost, continues at revision 2", () => {
  test("6: after the follow-up save fails in passing, Retry saves revision 2 and shows no false conflict", async () => {
    let postAttempt = 0;
    let putAttempt = 0;
    let storedRev1: ReturnType<typeof serverDraft> | null = null;

    const fetchMock = globalThis.fetch as unknown as { mockImplementation: (fn: typeof fetch) => void };
    fetchMock.mockImplementation(async (input, init) => {
      const req = readReq(input, init);
      if (req.url.endsWith("/api/drafts") && req.method === "GET") return json([]);
      if (req.url.endsWith("/api/drafts") && req.method === "POST") {
        postAttempt += 1;
        if (postAttempt === 1) {
          // Server creates rev 1 = S1, but network drops the response!
          storedRev1 = serverDraft("srv-rule-b", String(req.body?.title ?? ""), String(req.body?.content ?? ""), 1);
          throw new TypeError("Failed to fetch");
        }
        return json({ ...storedRev1!, created: false, same_as_first_revision: false }, 200);
      }
      if (req.url.endsWith("/api/drafts/srv-rule-b/versions/1/match") && req.method === "POST") {
        const first = storedRev1!.revision;
        return json({ same: req.body?.title === first.title && req.body?.content === first.content });
      }
      if (req.url.endsWith("/api/drafts/srv-rule-b") && req.method === "PUT") {
        putAttempt += 1;
        if (putAttempt === 1) {
          // Transient network blip on the follow-up PUT expected_revision: 1!
          throw new TypeError("Failed to fetch");
        }
        return json(serverDraft("srv-rule-b", String(req.body?.title ?? ""), String(req.body?.content ?? ""), 2), 200);
      }
      if (req.url.includes("/sharing")) {
        return json({ draft_id: "srv-rule-b", owner: { id: "user-admin", display_name: "Alex", email: "a@b.c" }, role: "owner", can_manage: true, matter_bound: false, groups: [], people: [] });
      }
      return json({ error: "unexpected" }, 404);
    });

    render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
    const editor = document.querySelector("[contenteditable='true']") as HTMLElement;

    // 1. Save S1 -> server creates rev 1, response lost
    fireEvent.input(editor, { target: { innerHTML: "<p>First version S1.</p>" } });
    fireEvent.click(screen.getByRole("button", { name: /Save version/i }));
    await waitFor(() => expect(screen.getByRole("status", { name: "Save status" })).toHaveTextContent(/Local only/i));

    // 2. Edit to S2 and Save version -> POST returns created:false (rev 1 == S1), PUT fails transiently
    fireEvent.input(editor, { target: { innerHTML: "<p>Second version S2 with key edits.</p>" } });
    fireEvent.click(screen.getByRole("button", { name: /Save version/i }));
    await waitFor(() => expect(putAttempt).toBe(1));
    await waitFor(() => expect(screen.getByRole("status", { name: "Save status" })).toHaveTextContent(/Local only/i));

    // 3. Network is back! Click Retry -> MUST send PUT expected_revision: 1 and succeed as Saved!
    fireEvent.click(screen.getByRole("button", { name: /^Retry$/i }));
    await waitFor(() => expect(screen.getByRole("status", { name: "Save status" })).toHaveTextContent("Saved"));
    expect(putAttempt).toBe(2);
  });
});

describe("Only drafts with a save in flight are bound across workspaces", () => {
  test("7: reopening a waiting draft another tab edited sends what is on screen on Retry", async () => {
    const historyId = "draft-stale-binding-7";
    const oldContent = "<p>Old text from before Tab B edited.</p>";
    const newContent = "<p>New text from Tab B that is on screen now.</p>";

    window.localStorage.setItem(
      CACHE_KEY,
      JSON.stringify([
        {
          id: historyId,
          title: "Fee Agreement",
          summary: "Local edits",
          sourceLabel: "Manual",
          content: oldContent,
          updatedAt: "2026-12-03T12:00:00.000Z",
          status: "complete",
          kind: "document",
          serverId: null,
          serverRevision: null,
          serverSavePending: true,
        },
        {
          id: "draft-other-7",
          title: "Other Memo",
          summary: "Saved",
          sourceLabel: "Manual",
          content: "<p>Other memo.</p>",
          updatedAt: "2026-12-03T11:00:00.000Z",
          status: "complete",
          kind: "document",
          serverId: "srv-other",
          serverRevision: 1,
          serverSavePending: false,
          serverContentDigest: draftContentDigest("<p>Other memo.</p>"),
        },
      ]),
    );

    const sentPayloads: Array<{ method: string; url: string; content: string }> = [];
    const fetchMock = globalThis.fetch as unknown as { mockImplementation: (fn: typeof fetch) => void };
    fetchMock.mockImplementation(async (input, init) => {
      const req = readReq(input, init);
      if (req.url.endsWith("/api/drafts") && req.method === "GET") return json([]);
      if (req.url.endsWith("/api/drafts") && req.method === "POST") {
        sentPayloads.push({ method: "POST", url: req.url, content: String(req.body?.content ?? "") });
        return json(serverDraft("srv-fee-1", String(req.body?.title ?? ""), String(req.body?.content ?? ""), 1), 201);
      }
      if (req.url.endsWith("/api/drafts/srv-fee-1") && req.method === "PUT") {
        sentPayloads.push({ method: "PUT", url: req.url, content: String(req.body?.content ?? "") });
        return json(serverDraft("srv-fee-1", String(req.body?.title ?? ""), String(req.body?.content ?? ""), 2), 200);
      }
      if (req.url.includes("/sharing")) {
        return json({ draft_id: "srv-fee-1", owner: { id: "user-admin", display_name: "Alex", email: "a@b.c" }, role: "owner", can_manage: true, matter_bound: false, groups: [], people: [] });
      }
      return json({ error: "unexpected" }, 404);
    });

    render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
    // 1. Open Fee Agreement (puts stale binding into draftServerBindings), then switch to Other Memo without saving
    fireEvent.click(screen.getByRole("button", { name: /History/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Restore Fee Agreement/i }));
    fireEvent.click(screen.getByRole("button", { name: /History/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Restore Other Memo/i }));

    // 2. Meanwhile another tab saves Fee Agreement to srv-fee-1 rev 1 and makes new offline edits
    const updatedDisk = [
      {
        id: historyId,
        title: "Fee Agreement",
        summary: "Tab B newer offline edits",
        sourceLabel: "Manual",
        content: newContent,
        updatedAt: "2026-12-03T12:05:00.000Z",
        status: "complete",
        kind: "document",
        serverId: "srv-fee-1",
        serverRevision: 1,
        serverSavePending: true,
      },
      ...browserCopies().filter((c) => c.id !== historyId),
    ];
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(updatedDisk));
    act(() => {
      window.dispatchEvent(
        new CustomEvent("aperture-document-history-updated", {
          detail: { scope: { tenantId: "tenant-example", userId: "user-admin" }, items: updatedDisk },
        }),
      );
    });

    // 3. Reopen Fee Agreement -> editor shows Tab B's NEW text!
    fireEvent.click(screen.getByRole("button", { name: /History/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Restore Fee Agreement/i }));
    const editor = document.querySelector("[contenteditable='true']") as HTMLElement;
    await waitFor(() => expect(editor.textContent).toContain("New text from Tab B"));

    // 4. Click Retry -> MUST send the NEW text shown on screen (via PUT to srv-fee-1), NEVER the stale old text!
    fireEvent.click(screen.getByRole("button", { name: /^Retry$/i }));
    await waitFor(() => expect(sentPayloads.length).toBeGreaterThan(0));

    expect(sentPayloads[0].method).toBe("PUT");
    expect(sentPayloads[0].content).toContain("New text from Tab B");
  });
});

describe("Sound 1: Offline reload of locally stored documents (inStoredForm -> sanitizeDocumentHtml)", () => {
  test("1a: unsaved loose pictures, older-build sourceless diagrams, charts, manual page breaks, and tracked changes survive offline round-trip", () => {
    const looseUrl = "/api/chat/generated-images/0123456789abcdef0123456789abcdef.jpg?token=v1.sig";
    const onScreen = [
      `<section class="document-page" data-page-number="1"><span class="document-page-label">Page 1</span>`,
      `<p>Unsaved picture: <img src="${looseUrl}" alt="Generated exhibit"></p>`,
      `<figure class="document-media-block document-diagram-figure"><img src="${PNG}" alt="Legacy diagram"><figcaption>Legacy chart</figcaption></figure>`,
      sampleChartHtml(),
      `<p>Tracked: <del class="document-redline-removed">old</del><ins class="document-redline-added">new</ins> <span class="document-ai-suggestion" data-ai-edit-at="2026-12-03T12:00:00Z" data-ai-edit-by="Model">suggested</span>.</p>`,
      `</section>`,
      `<section class="document-page" data-page-number="2" data-page-break-before="manual"><span class="document-page-label">Page 2</span>`,
      `<p>After manual break.</p>`,
      `</section>`,
    ].join("");

    // Stored in localStorage via inStoredForm (draftHtmlForAccount):
    const stored = draftHtmlForAccount(onScreen);
    expect(stored).toContain(looseUrl);
    expect(stored).toContain(PNG); // older-build sourceless diagram picture kept!
    expect(stored).toContain("document-chart-block");
    expect(stored).toContain('class="document-page-break"');
    expect(stored).toContain("document-redline-removed");
    expect(stored).toContain("data-ai-edit-by");

    // Reopened offline through sanitizeDocumentHtml:
    const reopened = sanitizeDocumentHtml(stored);
    expect(reopened).toContain(looseUrl);
    expect(reopened).toContain(PNG);
    expect(reopened).toContain("Legacy chart");
    expect(reopened).toContain("document-chart-block");
    expect(reopened).toContain("document-chart-bars");
    expect(reopened).toContain("document-page-break");
    expect(reopened).toContain("document-redline-removed");
    expect(reopened).toContain("document-redline-added");
    expect(reopened).toContain("data-ai-edit-by");

    // And a copy with loose pictures NEVER compares equal to an account copy that dropped them:
    const accountDropped = stored.replace(` src="${looseUrl}"`, "");
    expect(sameLocalWork({ title: "Memo", content: stored }, { title: "Memo", content: accountDropped })).toBe(false);
  });
});

describe("Sound 2: Background finisher cross-tab private draft conflict -> Reload server copy keeps all text safely", () => {
  test("2a: Tab B finishes draft in background while Tab A edits offline -> Tab A sees conflict and Reload server copy keeps Tab A edits as (local copy)", async () => {
    const historyId = "draft-cross-tab-bg-2a";
    const initialContent = "<p>Initial draft text.</p>";
    const tabAEdited = "<p>Initial draft text. Plus $2M indemnity clause from Tab A.</p>";

    // Seed localStorage as if Tab A reloaded offline with an unbound keyed copy
    window.localStorage.setItem(
      CACHE_KEY,
      JSON.stringify([
        {
          id: historyId,
          title: "Indemnity Memo",
          summary: "Initial",
          sourceLabel: "Manual",
          content: initialContent,
          updatedAt: "2026-12-03T12:00:00.000Z",
          status: "complete",
          kind: "document",
          serverId: null,
          serverRevision: null,
          serverSavePending: true,
          createKey: draftCreateKey(historyId),
        },
      ]),
    );

    const serverMap = new Map<string, ReturnType<typeof serverDraft>>();
    const fetchMock = globalThis.fetch as unknown as { mockImplementation: (fn: typeof fetch) => void };
    let online = false;
    fetchMock.mockImplementation(async (input, init) => {
      const req = readReq(input, init);
      if (!online) return json({ error: "offline" }, 503);
      if (req.url.endsWith("/api/drafts") && req.method === "GET") {
        return json([...serverMap.values()].map((s) => s.document));
      }
      if (req.url.endsWith("/api/drafts") && req.method === "POST") {
        const key = String(req.body?.create_key ?? "");
        const existing = serverMap.get(key);
        if (existing) return json({ ...existing, created: false }, 200);
        const created = serverDraft("srv-bg-1", String(req.body?.title ?? ""), String(req.body?.content ?? ""), 1);
        serverMap.set(key, created);
        return json({ ...created, created: true }, 201);
      }
      if (req.url.endsWith("/api/drafts/srv-bg-1") && req.method === "GET") {
        return json(serverMap.get(draftCreateKey(historyId))!);
      }
      if (req.url.includes("/sharing")) {
        return json({ draft_id: "srv-bg-1", owner: { id: "user-admin", display_name: "Alex", email: "a@b.c" }, role: "owner", can_manage: true, matter_bound: false, groups: [], people: [] });
      }
      return json({ error: "unexpected" }, 404);
    });

    // Tab A opens the draft offline (firstSaves is empty after reload!)
    render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
    fireEvent.click(screen.getByRole("button", { name: /History/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Restore Indemnity Memo/i }));
    const editor = document.querySelector("[contenteditable='true']") as HTMLElement;
    await waitFor(() => expect(editor.textContent).toContain("Initial draft text."));

    // Network comes back; Tab B's background finisher creates srv-bg-1 rev 1 = initialContent
    online = true;
    serverMap.set(draftCreateKey(historyId), serverDraft("srv-bg-1", "Indemnity Memo", initialContent, 1));

    // Tab A edits and clicks Save version -> sees "Draft changed elsewhere" (nothing overwritten on server!)
    fireEvent.input(editor, { target: { innerHTML: tabAEdited } });
    fireEvent.click(screen.getByRole("button", { name: /Save version/i }));
    await waitFor(() => expect(screen.getByRole("status", { name: "Save status" })).toHaveTextContent(/changed elsewhere/i));
    expect(serverMap.get(draftCreateKey(historyId))!.revision.content).toBe(initialContent);

    // Tab A clicks "Reload server copy" -> editor loads rev 1 AND Tab A's edits are preserved as "(local copy)"!
    fireEvent.click(screen.getByRole("button", { name: /Reload server copy/i }));
    await waitFor(() => expect(editor.textContent).toContain("Initial draft text."));
    await waitFor(() => {
      const copies = browserCopies();
      const localCopy = copies.find((c) => String(c.title).includes("(local copy)"));
      expect(localCopy).toBeDefined();
      expect(String(localCopy?.content)).toContain("$2M indemnity clause from Tab A");
    });
  });

  test("2b: old opus-storefix4 random createKey is ignored by awaitsKeyedFirstSave", () => {
    const entry = {
      id: "draft-legacy-pass4",
      serverId: null,
      serverSavePending: true,
      createKey: "11111111-2222-4333-8444-555555555555",
      status: "complete",
    };
    expect(awaitsKeyedFirstSave(entry)).toBe(false);
    expect(awaitsKeyedFirstSave({ ...entry, createKey: draftCreateKey(entry.id) })).toBe(true);
  });
});

describe("Sound 3: syncDraftSnapshotToServer split preserves 409, 404, 413, 422, network failure, and queued saves", () => {
  test.each<[number, RegExp]>([
    [409, /changed elsewhere/i],
    [404, /Local only/i],
    [413, /Local only/i],
    [422, /Local only/i],
  ])("3a: bound PUT returning HTTP %i surfaces expected save status without overwriting", async (status, expectedStatus) => {
    const historyId = `draft-http-${status}`;
    window.localStorage.setItem(
      CACHE_KEY,
      JSON.stringify([
        {
          id: historyId,
          title: `Draft ${status}`,
          summary: "Saved",
          sourceLabel: "Manual",
          content: "<p>Rev 1 text.</p>",
          updatedAt: "2026-12-03T12:00:00.000Z",
          status: "complete",
          kind: "document",
          serverId: `srv-${status}`,
          serverRevision: 1,
          serverContentStale: false,
          serverSavePending: false,
          serverContentDigest: draftContentDigest("<p>Rev 1 text.</p>"),
        },
      ]),
    );

    const fetchMock = globalThis.fetch as unknown as { mockImplementation: (fn: typeof fetch) => void };
    fetchMock.mockImplementation(async (input, init) => {
      const req = readReq(input, init);
      if (req.url.endsWith("/api/drafts") && req.method === "GET") {
        return json([serverDraft(`srv-${status}`, `Draft ${status}`, "<p>Rev 1 text.</p>", 1).document]);
      }
      if (req.url.endsWith(`/api/drafts/srv-${status}`) && req.method === "PUT") {
        return json({ detail: `Simulated ${status}` }, status);
      }
      if (req.url.includes("/sharing")) {
        return json({ draft_id: `srv-${status}`, owner: { id: "user-admin", display_name: "Alex", email: "a@b.c" }, role: "owner", can_manage: true, matter_bound: false, groups: [], people: [] });
      }
      return json({ error: "unexpected" }, 404);
    });

    render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
    fireEvent.click(screen.getByRole("button", { name: /Document history/i }));
    const btn = await screen.findByRole("button", { name: new RegExp(`Restore Draft ${status}`, "i") });
    fireEvent.click(btn);
    const editor = screen.getByRole("textbox", { name: "Document body" });
    await waitFor(() => expect(editor.textContent).toContain("Rev 1 text."));
    editor.innerHTML = `<p>Edited for ${status}.</p>`;
    fireEvent.input(editor);
    fireEvent.click(screen.getByRole("button", { name: /Save version/i }));

    await waitFor(() => expect(screen.getByRole("status", { name: "Save status" })).toHaveTextContent(expectedStatus));
    // Local edits kept in localStorage as pending
    const saved = browserCopies().find((c) => c.id === historyId);
    expect(saved?.serverSavePending).toBe(true);
  });

  test("3b: two rapid queued saves execute in order and advance revisions 1 -> 2 -> 3", async () => {
    const sent: Array<{ method: string; expected?: number; content: string }> = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const fetchMock = globalThis.fetch as unknown as { mockImplementation: (fn: typeof fetch) => void };
    fetchMock.mockImplementation(async (input, init) => {
      const req = readReq(input, init);
      if (req.url.endsWith("/api/drafts") && req.method === "GET") return json([]);
      if (req.url.endsWith("/api/drafts") && req.method === "POST") {
        await firstGate;
        sent.push({ method: "POST", content: String(req.body?.content ?? "") });
        return json(serverDraft("srv-q", String(req.body?.title ?? ""), String(req.body?.content ?? ""), 1), 201);
      }
      if (req.url.endsWith("/api/drafts/srv-q") && req.method === "PUT") {
        const exp = Number(req.body?.expected_revision);
        sent.push({ method: "PUT", expected: exp, content: String(req.body?.content ?? "") });
        return json(serverDraft("srv-q", String(req.body?.title ?? ""), String(req.body?.content ?? ""), exp + 1), 200);
      }
      if (req.url.includes("/sharing")) {
        return json({ draft_id: "srv-q", owner: { id: "user-admin", display_name: "Alex", email: "a@b.c" }, role: "owner", can_manage: true, matter_bound: false, groups: [], people: [] });
      }
      return json({ error: "unexpected" }, 404);
    });

    render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
    const editor = document.querySelector("[contenteditable='true']") as HTMLElement;

    fireEvent.input(editor, { target: { innerHTML: "<p>Queued 1.</p>" } });
    fireEvent.click(screen.getByRole("button", { name: /Save version/i }));
    fireEvent.input(editor, { target: { innerHTML: "<p>Queued 2.</p>" } });
    fireEvent.click(screen.getByRole("button", { name: /Save version/i }));

    releaseFirst();
    await waitFor(() => expect(sent).toHaveLength(2));
    await waitFor(() => expect(screen.getByRole("status", { name: "Save status" })).toHaveTextContent("Saved"));

    expect(sent[0].method).toBe("POST");
    expect(sent[0].content).toContain("Queued 1.");
    expect(sent[1].method).toBe("PUT");
    expect(sent[1].expected).toBe(1);
    expect(sent[1].content).toContain("Queued 2.");
  });
});

describe("Sound 4: Title normalization matches Python str.split() on U+FEFF, Unicode spaces, 240-char limit, and blank titles", () => {
  test("4: edge-case titles produce server-valid titles <= 240 code points", () => {
    expect(draftTitleForAccount("\ufeffClient\ufeffbrief")).toBe("\ufeffClient\ufeffbrief");
    expect(draftTitleForAccount("\ufeff")).toBe("\ufeff");
    expect(draftTitleForAccount("\u0085\x1c\x1d\x1e\x1f\u00a0\u3000")).toBe("");
    expect(accountDraftTitle("\u0085\x1c\x1d\x1e\x1f\u00a0\u3000")).toBe("Untitled Draft");
    expect(accountDraftTitle("\x00   \x00")).toBe("Untitled Draft");
    expect(Array.from(draftTitleForAccount("A".repeat(240))).length).toBe(240);
    expect(Array.from(draftTitleForAccount("A".repeat(241))).length).toBeLessThanOrEqual(MAX_DRAFT_TITLE_CHARS);
    expect(Array.from(draftTitleForAccount("📝".repeat(241))).length).toBeLessThanOrEqual(MAX_DRAFT_TITLE_CHARS);
    expect(draftTitleForAccount("Motion\u0085to\x1cDismiss")).toBe("Motion to Dismiss");
  });
});
