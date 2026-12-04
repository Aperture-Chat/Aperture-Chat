import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  LEGACY_DRAFT_HISTORY_STORAGE_KEY,
  loadLegacyDraftHistory,
  loadScopedDraftCache,
  mergeServerDraftsIntoCache,
  removeLegacyDraftHistoryEntry,
  contentOnlyOnAccount,
  draftContentDigest,
  mayLetGoOfCopy,
  saveScopedDraftCache,
  serverSavePendingAfter,
  storeScopedDraftCache,
  scopedDraftCacheKey,
  uncheckedCopies,
  withCheckedCopies,
  createKeyAfter,
  sameWork,
  timeOf,
  HELD_COPY_BUDGET_CHARS,
  utf8ByteLength,
  writeMakingRoomFromDrafts,
  awaitsKeyedFirstSave,
  withoutSpareCopies,
  draftCreateKey,
  serverIdAfter,
  registerOpenDrafts,
  DOCUMENT_HISTORY_UPDATED_EVENT,
} from "./draftServerSync";
import type { DraftDocument } from "./api/drafts";
import { limitBrowserStorage } from "./__fixtures__/browserStorageQuota";

type Entry = {
  id: string;
  title: string;
  content: string;
  updatedAt: string;
  serverId?: string | null;
  serverRevision?: number | null;
  serverContentStale?: boolean;
  serverSavePending?: boolean;
  serverListedRevision?: number;
  serverContentDigest?: string;
  status?: "running" | "complete" | "failed";
};

function isEntry(value: unknown): value is Entry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Entry;
  return typeof entry.id === "string" && typeof entry.content === "string";
}

function serverDoc(overrides: Partial<DraftDocument> = {}): DraftDocument {
  return {
    id: "draft-srv-1",
    tenant_id: "tenant-example",
    owner_user_id: "user-admin",
    matter_id: null,
    title: "Server Draft",
    current_revision: 1,
    created_at: "2026-07-19T10:00:00Z",
    updated_at: "2026-07-19T10:00:00Z",
    ...overrides,
  };
}

const scopeA = { tenantId: "tenant-example", userId: "user-admin" };
const scopeB = { tenantId: "tenant-example", userId: "user-other" };

beforeEach(() => {
  window.localStorage.clear();
});

describe("scoped draft cache", () => {
  test("cache key is scoped by both tenant and user with encoded components", () => {
    expect(scopedDraftCacheKey(scopeA)).toBe("aperture-drafts-cache-v2:tenant-example:user-admin");
    expect(scopedDraftCacheKey({ tenantId: "t:1", userId: "u:2" })).toBe(
      "aperture-drafts-cache-v2:t%3A1:u%3A2",
    );
  });

  test("entries saved for one identity are invisible to another", () => {
    const entry: Entry = {
      id: "draft-1",
      title: "Mine",
      content: "<p>Mine</p>",
      updatedAt: "2026-07-19T10:00:00Z",
    };
    saveScopedDraftCache(scopeA, [entry]);
    expect(loadScopedDraftCache(scopeA, isEntry)).toHaveLength(1);
    expect(loadScopedDraftCache(scopeB, isEntry)).toHaveLength(0);
  });

  test("never reads the legacy unscoped key as a fallback", () => {
    window.localStorage.setItem(
      LEGACY_DRAFT_HISTORY_STORAGE_KEY,
      JSON.stringify([
        { id: "legacy-1", title: "Old", content: "<p>Old</p>", updatedAt: "2026-01-01T00:00:00Z" },
      ]),
    );
    expect(loadScopedDraftCache(scopeA, isEntry)).toHaveLength(0);
  });

  test.each(["save and reload", "load existing cache"])(
    "%s preserves every local-only draft and pending save while bounding recoverable server copies",
    (operation) => {
      const synced: Entry[] = Array.from({ length: 30 }, (_, index) => ({
        id: `synced-${index}`,
        title: `Synced draft ${index}`,
        content: `<p>Synced content ${index}</p>`,
        updatedAt: "2026-07-20T10:00:00Z",
        serverId: `server-${index}`,
        serverRevision: 1,
        serverContentDigest: draftContentDigest(`<p>Synced content ${index}</p>`),
      }));
      const localOnly: Entry[] = Array.from({ length: 27 }, (_, index) => ({
        id: `local-${index}`,
        title: `Local draft ${index}`,
        content: `<p>Only copy of content ${index}</p>`,
        updatedAt: "2026-07-19T10:00:00Z",
      }));
      const pending: Entry = {
        id: "pending-draft",
        title: "Unsynced edits",
        content: "<p>Changes waiting for the server</p>",
        updatedAt: "2026-07-18T10:00:00Z",
        serverId: "pending-server-draft",
        serverRevision: 2,
        serverSavePending: true,
      };
      const entries = [...synced, ...localOnly, pending];
      const expected = [...synced.slice(0, 24), ...localOnly, pending];

      if (operation === "save and reload") {
        expect(saveScopedDraftCache(scopeA, entries)).toBe(true);
        expect(JSON.parse(window.localStorage.getItem(scopedDraftCacheKey(scopeA))!)).toEqual(expected);
      } else {
        window.localStorage.setItem(scopedDraftCacheKey(scopeA), JSON.stringify(entries));
      }

      expect(loadScopedDraftCache(scopeA, isEntry)).toEqual(expected);
    },
  );
});

function stored(): Entry[] {
  return JSON.parse(window.localStorage.getItem(scopedDraftCacheKey(scopeA)) ?? "[]") as Entry[];
}

const big = (chars: number) => `<p>${"A".repeat(chars)}</p>`;

describe("a full browser cache", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** A copy whose content the account was seen to hold (saved or fetched). */
  const onAccount = (id: string, day: number, content = big(1_000_000)): Entry => ({
    id,
    title: id,
    content,
    updatedAt: `2026-11-0${day}T12:00:00.000Z`,
    serverId: `server-${id}`,
    serverRevision: 3,
    serverContentDigest: draftContentDigest(content),
  });
  /** What a copy that gave its content up looks like: an account stub. */
  const emptied = (entry: Entry): Entry => {
    const { serverContentDigest: _digest, ...rest } = entry;
    return { ...rest, content: "", serverRevision: null, serverListedRevision: 3, serverContentStale: true };
  };
  const onlyHere: Entry = { id: "only-here", title: "Only here", content: big(1_000_000), updatedAt: "2026-11-01T09:00:00.000Z" };
  const unsent: Entry = { ...onAccount("unsent", 1), serverSavePending: true };

  test("makes room by emptying the copies used longest ago that the account holds, and keeps every other copy whole", () => {
    // Small enough that every copy fits the drafts' budget; the browser's
    // storage is what is full.
    limitBrowserStorage(1_800_000);
    const size = big(400_000);
    const newest = onAccount("newest", 1, size);
    const here = { ...onlyHere, content: size };
    const waiting = { ...onAccount("unsent", 1, size), serverSavePending: true };
    const entries = [newest, onAccount("middle", 5, size), here, waiting, onAccount("oldest", 9, size)];

    expect(saveScopedDraftCache(scopeA, entries)).toBe(true);

    const byId = new Map(stored().map((entry) => [entry.id, entry]));
    // The list is newest first, so the last copy was used longest ago.
    expect(byId.get("oldest")).toEqual(emptied(onAccount("oldest", 9, size)));
    expect(byId.get("middle")).toEqual(onAccount("middle", 5, size));
    expect(byId.get("newest")).toEqual(newest);
    expect(byId.get("only-here")).toEqual(here);
    expect(byId.get("unsent")).toEqual(waiting);
    expect([...byId.keys()]).toEqual(["newest", "middle", "only-here", "unsent", "oldest"]);
  });

  test("never empties the copy being written, even when it is the only one that could make room", () => {
    window.localStorage.setItem(scopedDraftCacheKey(scopeA), JSON.stringify([onlyHere]));
    limitBrowserStorage(1_500_000);

    expect(saveScopedDraftCache(scopeA, [onAccount("reopened", 1), onlyHere])).toBe(false);

    expect(stored()).toEqual([onlyHere]);
  });

  test.each([
    ["the same time", "2026-12-01T12:00:00Z"],
    ["no time", undefined],
  ])("copies saved at %s give up content in order of use, oldest use first", (_label, updatedAt) => {
    limitBrowserStorage(1_600_000);
    const entries = ["first", "second", "third"].map((id) => ({ ...onAccount(id, 1, big(700_000)), updatedAt }) as Entry);

    expect(saveScopedDraftCache(scopeA, entries)).toBe(true);

    expect(stored().map((entry) => entry.content.length)).toEqual([700_007, 700_007, 0]);
  });

  test("never empties a copy that is open now", () => {
    limitBrowserStorage(1_600_000);
    const entries = ["first", "open", "third"].map((id) => onAccount(id, 1, big(700_000)));

    expect(saveScopedDraftCache(scopeA, entries, { keepIds: new Set(["third"]) })).toBe(true);

    expect(stored().map((entry) => entry.content.length)).toEqual([700_007, 0, 700_007]);
  });

  test.each<[string, Partial<Entry>]>([
    ["has edits the account has not received", { content: big(1_000_001) }],
    ["is a revision the assistant is still writing", { status: "running" }],
    ["was never seen on the account (stored before this was known)", { serverContentDigest: undefined }],
    ["is waiting to be sent", { serverSavePending: true }],
    ["exists only here", { serverId: null }],
  ])("never empties a copy that %s", (_label, change) => {
    window.localStorage.setItem(scopedDraftCacheKey(scopeA), JSON.stringify([onlyHere]));
    limitBrowserStorage(1_500_000);
    const copy = { ...onAccount("copy", 1), ...change };

    expect(saveScopedDraftCache(scopeA, [onlyHere, copy])).toBe(false);

    expect(stored()).toEqual([onlyHere]);
  });

  test("a failed revision whose content is what the account holds may give it up", () => {
    limitBrowserStorage(1_500_000);
    const failed = { ...onAccount("failed", 1), status: "failed" as const };

    expect(saveScopedDraftCache(scopeA, [onlyHere, failed])).toBe(true);

    expect(stored()[1]).toEqual(emptied(failed));
  });

  test("when storage is turned off, it tries once and gives up", () => {
    const write = vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("Storage access is denied.", "SecurityError");
    });
    const entries = [onlyHere, ...[1, 2, 3, 4].map((day) => onAccount(`copy-${day}`, day, big(100_000)))];

    expect(saveScopedDraftCache(scopeA, entries)).toBe(false);

    expect(write).toHaveBeenCalledTimes(1);
  });

  test("when the copies that must stay cannot fit, it stops after one more try", () => {
    const { writes } = limitBrowserStorage(1_000_000);
    const entries = [onlyHere, ...Array.from({ length: 24 }, (_, index) => onAccount(`copy-${index}`, 1, big(50_000)))];

    expect(saveScopedDraftCache(scopeA, entries)).toBe(false);

    expect(writes()).toBe(2);
  });

  test("finds the room it needs in a handful of writes", () => {
    const { writes } = limitBrowserStorage(1_000_000);
    const entries = Array.from({ length: 24 }, (_, index) => onAccount(`copy-${index}`, 1, big(100_000)));

    expect(saveScopedDraftCache(scopeA, entries)).toBe(true);

    // Nine copies of 100,000 characters fit under 1,000,000; the 15 used longest ago gave theirs up.
    expect(stored().map((entry) => (entry.content ? 1 : 0)).join("")).toBe("111111111000000000000000");
    expect(writes()).toBeLessThanOrEqual(7);
  });

  test("a copy whose account draft is no longer listed is the only copy, and is kept whole", () => {
    const deletedElsewhere = onAccount("deleted-elsewhere", 1);
    const merged = mergeServerDraftsIntoCache([deletedElsewhere], [], (doc) => ({
      id: `server-${doc.id}`, title: doc.title, content: "", updatedAt: doc.updated_at, serverId: doc.id,
    }));
    window.localStorage.setItem(scopedDraftCacheKey(scopeA), JSON.stringify(merged));
    limitBrowserStorage(1_500_000);

    expect(saveScopedDraftCache(scopeA, [onlyHere, ...merged])).toBe(false);

    expect(stored()[0].content).toBe(deletedElsewhere.content);
  });

  test("a copy that gave its content up stays marked for fetching when the account list is merged", () => {
    limitBrowserStorage(1_500_000);
    saveScopedDraftCache(scopeA, [onlyHere, onAccount("kept", 1)]);
    const [, given] = stored();

    const merged = mergeServerDraftsIntoCache([given], [serverDoc({ id: "server-kept", current_revision: 3 })], (doc) => ({
      id: `server-${doc.id}`, title: doc.title, content: "", updatedAt: doc.updated_at, serverId: doc.id,
    }));

    expect(merged[0]).toMatchObject({ content: "", serverContentStale: true, serverRevision: null, serverListedRevision: 3 });
    expect(contentOnlyOnAccount(merged[0])).toBe(true);
  });
});

describe("contentOnlyOnAccount", () => {
  const base: Entry = { id: "d", title: "D", content: "", updatedAt: "2026-11-01T12:00:00Z", serverId: "server-d", serverRevision: 2 };

  test.each<[string, Entry, boolean]>([
    ["an account stub", { ...base, serverRevision: null, serverContentStale: true }, true],
    ["an empty copy of unknown origin", base, true],
    ["a draft the account holds empty", { ...base, serverContentDigest: draftContentDigest("") }, false],
    ["edits that empty a draft, not yet sent", { ...base, serverSavePending: true }, false],
    ["a local draft", { ...base, serverId: null }, false],
    ["a copy with content", { ...base, content: "<p>Body</p>" }, false],
  ])("%s: %s", (_label, entry, expected) => {
    expect(contentOnlyOnAccount(entry)).toBe(expected);
  });
});

describe("legacy quarantine", () => {
  test("loading legacy history never writes or migrates anything", () => {
    const raw = JSON.stringify([
      { id: "legacy-1", title: "Old", content: "<p>Old</p>", updatedAt: "2026-01-01T00:00:00Z" },
    ]);
    window.localStorage.setItem(LEGACY_DRAFT_HISTORY_STORAGE_KEY, raw);
    const legacy = loadLegacyDraftHistory(isEntry);
    expect(legacy).toHaveLength(1);
    expect(window.localStorage.getItem(LEGACY_DRAFT_HISTORY_STORAGE_KEY)).toBe(raw);
    expect(window.localStorage.getItem(scopedDraftCacheKey(scopeA))).toBeNull();
  });

  test("removing one imported entry keeps the rest quarantined", () => {
    window.localStorage.setItem(
      LEGACY_DRAFT_HISTORY_STORAGE_KEY,
      JSON.stringify([
        { id: "legacy-1", title: "A", content: "<p>A</p>", updatedAt: "2026-01-01T00:00:00Z" },
        { id: "legacy-2", title: "B", content: "<p>B</p>", updatedAt: "2026-01-02T00:00:00Z" },
      ]),
    );
    removeLegacyDraftHistoryEntry("legacy-1");
    const remaining = loadLegacyDraftHistory(isEntry);
    expect(remaining.map((entry) => entry.id)).toEqual(["legacy-2"]);
    removeLegacyDraftHistoryEntry("legacy-2");
    expect(window.localStorage.getItem(LEGACY_DRAFT_HISTORY_STORAGE_KEY)).toBeNull();
  });
});

describe("mergeServerDraftsIntoCache", () => {
  const stub = (doc: DraftDocument): Entry => ({
    id: `server-${doc.id}`,
    title: doc.title,
    content: "",
    updatedAt: doc.updated_at,
    serverId: doc.id,
    serverRevision: null,
    serverContentStale: true,
  });

  test("keeps local content when revisions match and clears the stale flag", () => {
    const cached: Entry[] = [
      {
        id: "draft-a",
        title: "A",
        content: "<p>Full local copy</p>",
        updatedAt: "2026-07-19T09:00:00Z",
        serverId: "draft-srv-1",
        serverRevision: 1,
        serverContentStale: true,
      },
    ];
    const merged = mergeServerDraftsIntoCache(cached, [serverDoc()], stub);
    expect(merged).toHaveLength(1);
    expect(merged[0].content).toBe("<p>Full local copy</p>");
    expect(merged[0].serverContentStale).toBe(false);
  });

  test("flags the entry stale when the server revision is ahead without advancing the CAS revision", () => {
    const cached: Entry[] = [
      {
        id: "draft-a",
        title: "A",
        content: "<p>Older local copy</p>",
        updatedAt: "2026-07-19T09:00:00Z",
        serverId: "draft-srv-1",
        serverRevision: 1,
      },
    ];
    const merged = mergeServerDraftsIntoCache(
      cached,
      [serverDoc({ current_revision: 4, title: "A (renamed)", updated_at: "2026-07-20T08:00:00Z" })],
      stub,
    );
    expect(merged[0].serverContentStale).toBe(true);
    expect(merged[0].serverRevision).toBe(1);
    expect(merged[0].title).toBe("A (renamed)");
  });

  test("creates stubs for unknown server drafts and preserves local-only entries", () => {
    const cached: Entry[] = [
      {
        id: "local-only",
        title: "Local only",
        content: "<p>Never synced</p>",
        updatedAt: "2026-07-20T09:00:00Z",
      },
    ];
    const merged = mergeServerDraftsIntoCache(cached, [serverDoc()], stub);
    expect(merged.map((entry) => entry.id).sort()).toEqual(["local-only", "server-draft-srv-1"]);
    const stubEntry = merged.find((entry) => entry.id === "server-draft-srv-1");
    expect(stubEntry?.serverContentStale).toBe(true);
    expect(stubEntry?.content).toBe("");
    const local = merged.find((entry) => entry.id === "local-only");
    expect(local?.serverId).toBeUndefined();
  });

  test.each([false, true])(
    "preserves every pending alias for one server draft (canonical alias first: %s)",
    (canonicalFirst) => {
      const pending: Entry[] = [
        {
          id: "local-alias-newer",
          title: "Unsent rename from this workspace",
          content: "<p>Newer edits not yet saved to the account.</p>",
          updatedAt: "2026-07-21T10:00:00Z",
          serverId: "draft-srv-1",
          serverRevision: 1,
          serverSavePending: true,
        },
        {
          id: "local-alias-older",
          title: "Separate unsent rename",
          content: "<p>Other unsent edits that still need recovery.</p>",
          updatedAt: "2026-07-20T10:00:00Z",
          serverId: "draft-srv-1",
          serverRevision: 1,
          serverSavePending: true,
        },
      ];
      const canonical: Entry = {
        id: "server-draft-srv-1",
        title: "Server Draft",
        content: "<p>Recoverable account content.</p>",
        updatedAt: "2026-07-19T10:00:00Z",
        serverId: "draft-srv-1",
        serverRevision: 2,
        serverContentDigest: draftContentDigest("<p>Recoverable account content.</p>"),
      };
      const cached = canonicalFirst ? [canonical, ...pending] : [...pending, canonical];

      const merged = mergeServerDraftsIntoCache(cached, [serverDoc({ current_revision: 2 })], stub);

      expect(merged.map((entry) => entry.id)).toEqual(pending.map((entry) => entry.id));
      for (const entry of pending) {
        expect(merged.find((item) => item.id === entry.id)).toMatchObject(entry);
      }
    },
  );

  test.each([false, true])(
    "preserves an older draft beyond the server cache window (server save pending: %s)",
    (serverSavePending) => {
      const cached: Entry = {
        id: "older-draft",
        title: "Older draft",
        content: "<p>The only copy of these edits</p>",
        updatedAt: "2026-01-01T00:00:00Z",
        ...(serverSavePending
          ? { serverId: "older-server-draft", serverRevision: 1, serverSavePending: true }
          : {}),
      };
      const newerSummaries = Array.from({ length: 30 }, (_, index) =>
        serverDoc({ id: `newer-server-${index}`, title: `Newer draft ${index}` }),
      );
      const summaries = serverSavePending
        ? [
            ...newerSummaries,
            serverDoc({ id: "older-server-draft", title: cached.title, updated_at: cached.updatedAt }),
          ]
        : newerSummaries;

      const merged = mergeServerDraftsIntoCache([cached], summaries, stub);

      expect(merged).toHaveLength(25);
      expect(merged.find((entry) => entry.id === cached.id)).toMatchObject(cached);
      expect(merged.filter((entry) => entry.id.startsWith("server-newer-server-"))).toHaveLength(24);
    },
  );
});

describe("letting go of a copy", () => {
  const listedStub = (doc: DraftDocument): Entry => ({
    id: `server-${doc.id}`, title: doc.title, content: "", updatedAt: doc.updated_at, serverId: doc.id,
    serverRevision: null, serverListedRevision: doc.current_revision, serverContentStale: true,
  });
  const newerDrafts = Array.from({ length: 24 }, (_, index) =>
    serverDoc({ id: `newer-${index + 1}`, title: `Newer ${index + 1}`, updated_at: `2026-11-${String(index + 1).padStart(2, "0")}T12:00:00Z` }),
  );
  const accountCopy = (id: string, content: string): Entry => ({
    id, title: id, content, updatedAt: "2026-10-01T12:00:00Z", serverId: `server-${id}`, serverRevision: 2,
    serverSavePending: false, serverContentDigest: draftContentDigest(content), status: "complete",
  });

  test("a copy whose account draft was deleted elsewhere outlives 24 newer drafts", () => {
    const merged = mergeServerDraftsIntoCache([accountCopy("deleted", "<p>Only surviving copy</p>")], newerDrafts, listedStub);

    expect(merged.find((entry) => entry.id === "deleted")?.content).toBe("<p>Only surviving copy</p>");
  });

  test("edits a failed revision left on an account draft outlive 24 newer drafts", () => {
    const failed = { ...accountCopy("failed", "<p>Account text</p>"), content: "<p>Unsaved edits</p>", status: "failed" as const };
    const merged = mergeServerDraftsIntoCache([failed], [...newerDrafts, serverDoc({ id: "server-failed", updated_at: failed.updatedAt })], listedStub);

    expect(merged.find((entry) => entry.id === "failed")?.content).toBe("<p>Unsaved edits</p>");
  });

  test("past 24, only copies the account holds, and empty account stubs, are let go", () => {
    const held = Array.from({ length: 26 }, (_, index) => accountCopy(`held-${index}`, `<p>Held ${index}</p>`));
    const stubs = newerDrafts.slice(0, 3).map(listedStub);
    const older = { ...accountCopy("older-build", "<p>Stored by an older build</p>"), serverContentDigest: undefined };

    window.localStorage.setItem(scopedDraftCacheKey(scopeA), JSON.stringify([...held, older, ...stubs]));

    const kept = loadScopedDraftCache(scopeA, isEntry).map((entry) => entry.id);
    expect(kept).toEqual([...held.slice(0, 24).map((entry) => entry.id), "older-build"]);
  });

  test("a second copy of a listed draft is dropped only when the account holds it", () => {
    const listed = serverDoc({ id: "draft-1", current_revision: 2 });
    const pending: Entry = { ...accountCopy("pending", "<p>Unsent</p>"), serverId: "draft-1", serverSavePending: true };
    const held: Entry = { ...accountCopy("held", "<p>Account text</p>"), serverId: "draft-1" };
    const unsure: Entry = { ...accountCopy("unsure", "<p>Edited, never sent</p>"), serverId: "draft-1", serverContentDigest: undefined };

    const merged = mergeServerDraftsIntoCache([pending, held, unsure], [listed], listedStub);

    expect(merged.map((entry) => entry.id).sort()).toEqual(["pending", "unsure"]);
  });

  test.each<[string, Partial<Entry>, boolean]>([
    ["holds what the account holds", {}, true],
    ["is an empty account stub", { content: "", serverContentDigest: undefined }, true],
    ["has edits the account has not received", { content: "<p>Edited</p>" }, false],
    ["is waiting to be sent", { serverSavePending: true }, false],
    ["is a revision still being written", { status: "running" }, false],
    ["is an empty revision still being written", { content: "", status: "running" }, false],
    ["exists only here", { serverId: null }, false],
    ["exists only here and is empty", { serverId: null, content: "" }, false],
  ])("a copy that %s may be let go: %s", (_label, change, expected) => {
    expect(mayLetGoOfCopy({ ...accountCopy("copy", "<p>Account text</p>"), ...change })).toBe(expected);
  });
});

describe("copies stored by older builds", () => {
  // An older build stored no record of what the account holds, so these
  // copies are checked against the account once before they may be let go.
  const listed = [serverDoc({ id: "s-1", current_revision: 3 }), serverDoc({ id: "s-2", current_revision: 2 })];
  const olderCopy = (id: string, serverId: string, content: string, change: Partial<Entry> = {}): Entry => ({
    id, title: id, content, updatedAt: "2026-10-01T12:00:00Z", serverId, serverRevision: 2,
    serverContentStale: false, serverSavePending: false, status: "complete", ...change,
  });

  test("only copies bound to a listed draft, holding content, settled, and never checked are checked, largest first", () => {
    const small = olderCopy("small", "s-1", "<p>a</p>");
    const large = olderCopy("large", "s-2", "<p>much more text</p>");
    const entries = [
      small,
      large,
      olderCopy("pending", "s-1", "<p>x</p>", { serverSavePending: true }),
      olderCopy("running", "s-1", "<p>x</p>", { status: "running" }),
      olderCopy("stub", "s-1", ""),
      olderCopy("gone", "s-9", "<p>x</p>"),
      olderCopy("local", "s-1", "<p>x</p>", { serverId: null }),
      olderCopy("no-revision", "s-1", "<p>x</p>", { serverRevision: null }),
      olderCopy("recorded", "s-1", "<p>x</p>", { serverContentDigest: draftContentDigest("<p>x</p>") }),
      olderCopy("checked", "s-1", "<p>x</p>", { serverContentDigest: null as unknown as string }),
    ];

    expect(uncheckedCopies(entries, listed).map((entry) => entry.id)).toEqual(["large", "small"]);
  });

  test("a copy the account holds is recorded as its copy, and may then be let go", () => {
    const copy = olderCopy("held", "s-1", "<p>Held</p>");

    const [checked] = withCheckedCopies([copy], [{ id: "held", title: "held", content: "<p>Held</p>", held: true }]);

    expect(mayLetGoOfCopy(checked)).toBe(true);
    expect(uncheckedCopies([checked], listed)).toEqual([]);
  });

  test("a copy holding something the account lacks is kept whole and not checked again", () => {
    const copy = olderCopy("edited", "s-1", "<p>Edited here</p>");

    const [checked] = withCheckedCopies([copy], [{ id: "edited", title: "edited", content: "<p>Edited here</p>", held: false }]);

    expect(checked.content).toBe("<p>Edited here</p>");
    expect(mayLetGoOfCopy(checked)).toBe(false);
    expect(uncheckedCopies([checked], listed)).toEqual([]);
  });

  test("a copy renamed after it was checked is left as it is", () => {
    const renamed = olderCopy("renamed", "s-1", "<p>Held</p>", { title: "Renamed here" });

    const [result] = withCheckedCopies([renamed], [{ id: "renamed", title: "renamed", content: "<p>Held</p>", held: true }]);

    expect(result).toEqual(renamed);
  });

  test("a copy that changed after it was checked, or became unsent work, is left as it is", () => {
    const changed = olderCopy("changed", "s-1", "<p>Changed since</p>");
    const waiting = olderCopy("waiting", "s-1", "<p>Held</p>", { serverSavePending: true });

    const result = withCheckedCopies([changed, waiting], [
      { id: "changed", title: "changed", content: "<p>Held</p>", held: true },
      { id: "waiting", title: "waiting", content: "<p>Held</p>", held: true },
    ]);

    expect(result).toEqual([changed, waiting]);
    expect(result.some(mayLetGoOfCopy)).toBe(false);
  });

  test("once recorded, copies past 24 that the account holds are let go, oldest first", () => {
    const copies = Array.from({ length: 26 }, (_, index) => olderCopy(`old-${index}`, "s-1", `<p>${index}</p>`));
    const checked = withCheckedCopies(copies, copies.map((copy) => ({ id: copy.id, title: copy.title, content: copy.content, held: true })));
    saveScopedDraftCache(scopeA, checked);

    expect(loadScopedDraftCache(scopeA, isEntry).map((entry) => entry.id)).toEqual(copies.slice(0, 24).map((entry) => entry.id));
  });
});

describe("room for everything else", () => {
  // Copies the account holds are fetched again when opened, so together they
  // keep at most HELD_COPY_BUDGET_CHARS of content; the rest of the browser's
  // storage stays free for unsent work and the rest of the site.
  const third = Math.floor(HELD_COPY_BUDGET_CHARS / 3);
  const held = (id: string, chars: number, day: number): Entry => {
    const content = "H".repeat(chars);
    return { id, title: id, content, updatedAt: `2026-11-${String(day).padStart(2, "0")}T09:00:00.000Z`, serverId: `s-${id}`, serverRevision: 2, serverContentDigest: draftContentDigest(content) };
  };
  const contents = () => Object.fromEntries((JSON.parse(window.localStorage.getItem(scopedDraftCacheKey(scopeA)) ?? "[]") as Entry[]).map((entry) => [entry.id, entry.content.length]));

  test("copies the account holds past the budget give their content up, the ones used longest ago first", () => {
    const entries = [held("new", 1, 9), held("a", third, 8), held("b", third, 7), held("c", third, 6), held("d", third, 5)];

    saveScopedDraftCache(scopeA, entries);

    expect(contents()).toEqual({ new: 1, a: third, b: third, c: third, d: 0 });
  });

  test("one copy larger than the budget gives its content up, and smaller ones used before it keep theirs", () => {
    saveScopedDraftCache(scopeA, [held("new", 10, 9), held("huge", HELD_COPY_BUDGET_CHARS + 1, 8), held("small", 100, 7)]);

    expect(contents()).toEqual({ new: 10, huge: 0, small: 100 });
  });

  test("the copy being written, copies open now, and copies the account lacks keep their content, and count against it", () => {
    const sixth = Math.floor(third / 2);
    const unsent: Entry = { ...held("unsent", sixth, 8), serverSavePending: true };
    const local: Entry = { id: "local", title: "local", content: "L".repeat(sixth), updatedAt: "2026-11-07T09:00:00.000Z" };
    const entries = [held("written", sixth, 9), unsent, local, held("open", sixth, 6), held("kept", 10, 5), held("over", third, 4)];

    saveScopedDraftCache(scopeA, entries, { keepIds: new Set(["open"]) });

    expect(contents()).toEqual({ written: sixth, unsent: sixth, local: sixth, open: sixth, kept: 10, over: 0 });
  });

  test("a large draft being written leaves room for the rest of the site in a full-size browser", () => {
    // Chromium gives one site 5,242,880 characters; the chats kept on this
    // device need room beside the drafts.
    limitBrowserStorage(5_242_308);
    const entries = [held("written-big", 2_600_000, 9), held("older-1", 1_200_000, 8), held("older-2", 1_200_000, 7)];

    expect(saveScopedDraftCache(scopeA, entries)).toBe(true);

    expect(contents()).toEqual({ "written-big": 2_600_000, "older-1": 0, "older-2": 0 });
    expect(() => window.localStorage.setItem("aperture-chats-v2-user-admin", "C".repeat(300_000))).not.toThrow();
  });

  test("an open deck and the draft being written count too", () => {
    const entries = [held("written", 1_500_000, 9), held("open-deck", 1_500_000, 8), held("older-1", 1_000_000, 7), held("older-2", 1_000_000, 6)];

    saveScopedDraftCache(scopeA, entries, { keepIds: new Set(["open-deck"]) });

    expect(contents()).toEqual({ written: 1_500_000, "open-deck": 1_500_000, "older-1": 0, "older-2": 0 });
  });
});

describe("awaitsKeyedFirstSave", () => {
  const waiting = { id: "w", content: "<p>Memo.</p>", serverId: null, serverSavePending: true, createKey: draftCreateKey("w"), status: "complete" };

  test("only a finished copy this build wrote, waiting for its first save, is one", () => {
    expect(awaitsKeyedFirstSave(waiting)).toBe(true);
    expect(awaitsKeyedFirstSave({ ...waiting, createKey: undefined })).toBe(false);
    // A key an earlier pass made at random is not this draft's key.
    expect(awaitsKeyedFirstSave({ ...waiting, createKey: "0f8e6c1a-4b2d-4e9f-9a3c-5d7e8f901234" })).toBe(false);
    expect(awaitsKeyedFirstSave({ ...waiting, firstSaveRefused: true })).toBe(false);
    expect(awaitsKeyedFirstSave({ ...waiting, serverId: "s-1" })).toBe(false);
    expect(awaitsKeyedFirstSave({ ...waiting, serverSavePending: false })).toBe(false);
    expect(awaitsKeyedFirstSave({ ...waiting, status: "running" })).toBe(false);
    expect(awaitsKeyedFirstSave({ ...waiting, archived: true })).toBe(false);
  });
});

describe("withoutSpareCopies", () => {
  const body = "<p>Account text.</p>";
  const bound = { id: "bound", content: "<p>Mine.</p>", updatedAt: "2026-12-03T10:00:00Z", serverId: "s-1", serverRevision: 1, serverSavePending: true };
  const stub = { id: "server-s-1", content: "", updatedAt: "2026-12-03T11:00:00Z", serverId: "s-1", serverRevision: null, status: "complete" };
  const held = { id: "held", content: body, updatedAt: "2026-12-03T09:00:00Z", serverId: "s-1", serverRevision: 1, serverContentDigest: draftContentDigest(body) };
  const other = { id: "other", content: "", updatedAt: "2026-12-03T08:00:00Z", serverId: "s-2", status: "complete" };

  test("keeps one card per account draft: copies holding nothing the account lacks go", () => {
    expect(withoutSpareCopies([stub, bound, held, other]).map((entry) => entry.id)).toEqual(["bound", "other"]);
  });

  test("never drops a copy holding work the account lacks, or one that is open", () => {
    const unsent = { ...held, id: "unsent", serverSavePending: true };
    expect(withoutSpareCopies([stub, bound, unsent]).map((entry) => entry.id)).toEqual(["bound", "unsent"]);
    expect(withoutSpareCopies([stub, bound], new Set(["server-s-1"])).map((entry) => entry.id)).toEqual(["server-s-1", "bound"]);
  });
});

describe("writeMakingRoomFromDrafts", () => {
  // A chat whose save has not reached the account lives only in this
  // browser, so when storage is full, draft copies the account holds make
  // room for it. Nothing the account lacks gives way, and nothing of another
  // person's.
  const copy = (id: string, content: string, fields: Record<string, unknown> = {}) => ({
    id, title: id, content, updatedAt: "2026-11-01T09:00:00.000Z", serverId: `s-${id}`, serverRevision: 2, serverContentDigest: draftContentDigest(content), ...fields,
  });
  const stored = (key: string) => JSON.parse(window.localStorage.getItem(key) ?? "[]") as Array<{ id: string; content: string; serverContentStale?: boolean }>;
  const mine = (tenant: string) => `aperture-drafts-cache-v2:${tenant}:user-admin`;
  const CHAT = "aperture-chats-v2-user-admin";

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("stores at once when there is room, and changes no draft", () => {
    window.localStorage.setItem(mine("tenant-a"), JSON.stringify([copy("held", "H".repeat(100))]));

    expect(writeMakingRoomFromDrafts(CHAT, "chat", "user-admin")).toBe(true);

    expect(window.localStorage.getItem(CHAT)).toBe("chat");
    expect(stored(mine("tenant-a"))[0].content).toHaveLength(100);
  });

  test("when storage is full, copies the account holds give their content up, the one used longest ago first, only as many as needed", () => {
    const unsent = copy("unsent", "U".repeat(300_000), { serverSavePending: true });
    const local = { id: "local", title: "local", content: "L".repeat(300_000), updatedAt: "2026-10-01T09:00:00.000Z" };
    const running = copy("running", "R".repeat(10), { status: "running" });
    window.localStorage.setItem(mine("tenant-a"), JSON.stringify([copy("held-a", "A".repeat(400_000), { updatedAt: "2026-11-02T09:00:00.000Z" }), unsent, local, running]));
    window.localStorage.setItem(mine("tenant-b"), JSON.stringify([copy("held-b", "B".repeat(400_000))]));
    window.localStorage.setItem("aperture-drafts-cache-v2:tenant-a:user-other", JSON.stringify([copy("theirs", "T".repeat(400_000), { updatedAt: "2020-01-01T00:00:00.000Z" })]));
    limitBrowserStorage(2_100_000);

    expect(writeMakingRoomFromDrafts(CHAT, "C".repeat(500_000), "user-admin")).toBe(true);

    expect(window.localStorage.getItem(CHAT)).toHaveLength(500_000);
    // held-b was used longest ago and freeing it was enough: held-a stays.
    expect(stored(mine("tenant-b"))[0]).toMatchObject({ content: "", serverContentStale: true });
    expect(stored(mine("tenant-a")).map((entry) => [entry.id, entry.content.length])).toEqual([["held-a", 400_000], ["unsent", 300_000], ["local", 300_000], ["running", 10]]);
    expect(stored("aperture-drafts-cache-v2:tenant-a:user-other")[0].content).toHaveLength(400_000);
  });

  test("when even every copy the account holds would not make room, all are put back as they were", () => {
    // 1.1 MB unsent, 0.5 MB and 0.2 MB held in two workspaces: a 1 MB chat
    // cannot fit under 2 MB even with both emptied (the reviewer's 3a).
    limitBrowserStorage(2_000_000);
    const heldA = copy("held-a", "A".repeat(500_000));
    const heldB = copy("held-b", "B".repeat(200_000));
    window.localStorage.setItem(mine("tenant-a"), JSON.stringify([copy("unsent", "U".repeat(1_100_000), { serverSavePending: true }), heldA]));
    window.localStorage.setItem(mine("tenant-b"), JSON.stringify([heldB]));
    const before = [window.localStorage.getItem(mine("tenant-a")), window.localStorage.getItem(mine("tenant-b"))];
    const told = vi.fn();
    window.addEventListener(DOCUMENT_HISTORY_UPDATED_EVENT, told);

    expect(writeMakingRoomFromDrafts(CHAT, "C".repeat(1_000_000), "user-admin")).toBe(false);
    window.removeEventListener(DOCUMENT_HISTORY_UPDATED_EVENT, told);

    expect([window.localStorage.getItem(mine("tenant-a")), window.localStorage.getItem(mine("tenant-b"))]).toEqual(before);
    expect(window.localStorage.getItem(CHAT)).toBeNull();
    expect(told).not.toHaveBeenCalled();
  });

  test("a copy open in this window is never emptied, and open workspaces are told what changed", () => {
    // The reviewer's 3b: freeing the old closed copy is enough.
    limitBrowserStorage(1_600_000);
    window.localStorage.setItem(mine("tenant-a"), JSON.stringify([
      copy("draft-open", "O".repeat(500_000), { updatedAt: "2026-10-01T00:00:00.000Z" }),
      copy("draft-old", "X".repeat(500_000), { updatedAt: "2026-10-02T00:00:00.000Z" }),
    ]));
    window.localStorage.setItem(mine("tenant-b"), JSON.stringify([copy("draft-other-ws", "T".repeat(300_000), { updatedAt: "2026-12-03T00:00:00.000Z" })]));
    const goodbye = registerOpenDrafts({}, () => ["draft-open"]);
    const told: Array<{ scope: { tenantId: string; userId: string }; items: Array<{ id: string; content: string }> }> = [];
    const listen = (event: Event) => told.push((event as CustomEvent).detail);
    window.addEventListener(DOCUMENT_HISTORY_UPDATED_EVENT, listen);

    expect(writeMakingRoomFromDrafts(CHAT, "C".repeat(400_000), "user-admin")).toBe(true);
    window.removeEventListener(DOCUMENT_HISTORY_UPDATED_EVENT, listen);
    goodbye();

    expect(stored(mine("tenant-a")).map((entry) => [entry.id, entry.content.length])).toEqual([["draft-open", 500_000], ["draft-old", 0]]);
    expect(stored(mine("tenant-b"))[0].content).toHaveLength(300_000);
    expect(told).toHaveLength(1);
    expect(told[0].scope).toEqual({ tenantId: "tenant-a", userId: "user-admin" });
    expect(told[0].items.map((entry) => [entry.id, entry.content.length])).toEqual([["draft-open", 500_000], ["draft-old", 0]]);
  });

  test("storage turned off (not full) empties nothing", () => {
    window.localStorage.setItem(mine("tenant-a"), JSON.stringify([copy("held", "H".repeat(100))]));
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    });

    expect(writeMakingRoomFromDrafts(CHAT, "chat", "user-admin")).toBe(false);

    expect(stored(mine("tenant-a"))[0].content).toHaveLength(100);
  });

  test("says so when even then the browser refuses, and leaves unsent work whole", () => {
    window.localStorage.setItem(mine("tenant-a"), JSON.stringify([copy("unsent", "U".repeat(400_000), { serverSavePending: true })]));
    limitBrowserStorage(600_000);

    expect(writeMakingRoomFromDrafts(CHAT, "C".repeat(300_000), "user-admin")).toBe(false);

    expect(window.localStorage.getItem(CHAT)).toBeNull();
    expect(stored(mine("tenant-a"))[0].content).toHaveLength(400_000);
  });
});

describe("dates", () => {
  test("a missing or unreadable date counts as the oldest, so the newest draft still comes first", () => {
    const copy = (id: string, updatedAt: string): Entry => ({ id, title: id, content: `<p>${id}</p>`, updatedAt, serverId: `s-${id}`, serverRevision: 1 });
    const listed = (id: string, updated_at: string) => serverDoc({ id: `s-${id}`, title: id, updated_at, current_revision: 1 });

    const merged = mergeServerDraftsIntoCache(
      [copy("oldest", "2026-01-01T12:00:00Z"), copy("bad", "not-a-date"), copy("newer", "2026-12-03T12:00:00Z")],
      [listed("oldest", "2026-01-01T12:00:00Z"), listed("bad", "not-a-date"), listed("newer", "2026-12-03T12:00:00Z")],
      (doc) => ({ id: `server-${doc.id}`, title: doc.title, content: "", updatedAt: doc.updated_at, serverId: doc.id }),
    );

    expect(merged.map((entry) => entry.id)).toEqual(["newer", "oldest", "bad"]);
    expect([timeOf("not-a-date"), timeOf(undefined), timeOf("2026-01-01T00:00:00Z") > 0]).toEqual([0, 0, true]);
  });
});

describe("a new draft's first-save key", () => {
  test("is the same for the same draft wherever it is computed, and differs between drafts", () => {
    const key = draftCreateKey("draft-0f8e6c1a-4b2d-4e9f-9a3c-5d7e8f901234");
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(draftCreateKey("draft-0f8e6c1a-4b2d-4e9f-9a3c-5d7e8f901234")).toBe(key);
    const keys = new Set(Array.from({ length: 5000 }, (_, index) => draftCreateKey(`draft-run-memo-${1_733_000_000_000 + index}`)));
    expect(keys.size).toBe(5000);
    expect(keys.has(key)).toBe(false);
  });

  test("a copy written while not on the account carries its key as the marker; one on the account carries none", () => {
    expect(createKeyAfter({}, {}, "d")).toBe(draftCreateKey("d"));
    expect(createKeyAfter({ serverId: "s-1" }, {}, "d")).toBeUndefined();
    expect(createKeyAfter({}, { serverId: "s-1" }, "d")).toBeUndefined();
  });

  test("a known account id is never replaced by none", () => {
    expect(serverIdAfter({ serverId: null }, { serverId: "s-1" })).toBe("s-1");
    expect(serverIdAfter({}, { serverId: "s-1" })).toBe("s-1");
    expect(serverIdAfter({ serverId: "s-2" }, { serverId: "s-1" })).toBe("s-2");
    expect(serverIdAfter({ serverId: null }, {})).toBeNull();
    expect(serverIdAfter({}, { serverId: null })).toBeNull();
    expect(serverIdAfter({}, {})).toBeUndefined();
  });
});

describe("sameWork", () => {
  const work = { title: "Client brief", content: "<p>Clause 1.</p>", kind: "document" as const };

  test.each<[string, Partial<typeof work> & { kind?: "document" | "deck" | "spreadsheet" }, boolean]>([
    ["the same title, content and kind", {}, true],
    ["a title the save would store the same way", { title: "  Client brief " }, true],
    // The account's one title rule (the shared table in __fixtures__).
    ["a title with spaces inside that the account collapses", { title: "Client \u00a0  brief" }, true],
    ["a title the account keeps a byte-order mark in", { title: "\ufeffClient brief" }, false],
    ["a title longer than the account keeps, the same up to the cut", { title: `${"Client brief ".repeat(30)}` }, false],
    ["a renamed title", { title: "FINAL EXECUTED AGREEMENT" }, false],
    ["other content", { content: "<p>Clause 1 amended.</p>" }, false],
    ["another kind", { kind: "deck" }, false],
  ])("%s: %s", (_label, change, same) => {
    expect(sameWork(work, { ...work, ...change })).toBe(same);
  });

  test("a copy that says no kind is a document", () => {
    expect(sameWork({ title: "A", content: "x" }, { title: "A", content: "x", kind: "document" })).toBe(true);
  });
});

describe("serverSavePendingAfter", () => {
  test.each<[string, Entry["serverSavePending"], Partial<Entry>, boolean | undefined]>([
    ["a new save waits", false, { serverSavePending: true }, true],
    ["the account's answer ends the wait", true, { serverSavePending: false, serverContentDigest: "7:abc" }, false],
    ["a copy fetched from the account ends the wait", true, { serverContentDigest: "7:abc" }, undefined],
    ["a shared draft's saved version ends the wait", true, { serverSavePending: false, serverContentDigest: null }, false],
    ["any other write keeps unsent work unsent", true, { serverSavePending: false }, true],
    ["a write that says nothing keeps unsent work unsent", true, {}, true],
    ["a write that says nothing leaves saved work saved", false, {}, false],
  ])("%s", (_label, before, written, expected) => {
    expect(serverSavePendingAfter(written, { serverSavePending: before })).toBe(expected);
  });
});

describe("storeScopedDraftCache", () => {
  test("returns what was stored, with the copies that made room emptied", () => {
    limitBrowserStorage(1_500_000);
    const onlyHere: Entry = { id: "only-here", title: "Only here", content: big(1_000_000), updatedAt: "2026-11-02T09:00:00.000Z" };
    const content = big(1_000_000);
    const held: Entry = { id: "held", title: "Held", content, updatedAt: "2026-11-01T09:00:00.000Z", serverId: "s-held", serverRevision: 3, serverContentDigest: draftContentDigest(content) };

    const result = storeScopedDraftCache(scopeA, [onlyHere, held]);

    expect(result).toEqual(stored());
    expect(result?.[1].content).toBe("");
  });

  test("returns null when nothing could be stored", () => {
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("Storage access is denied.", "SecurityError");
    });

    expect(storeScopedDraftCache(scopeA, [{ id: "a", title: "A", content: "x", updatedAt: "2026-11-01T09:00:00.000Z" }])).toBeNull();
    vi.restoreAllMocks();
  });
});

test("utf8ByteLength counts multibyte characters", () => {
  expect(utf8ByteLength("abc")).toBe(3);
  expect(utf8ByteLength("é")).toBe(2);
});
