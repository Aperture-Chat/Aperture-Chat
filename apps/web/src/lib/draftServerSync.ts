/**
 * Scoped local draft cache + server merge helpers for the Drafts workspace.
 *
 * Persistence is server-first: the server copy (services/api drafts routes) is
 * the durable record, and localStorage is only a per-tenant, per-user working
 * cache under `aperture-drafts-cache-v2:<tenantId>:<userId>`.
 *
 * The legacy unscoped `aperture-document-history-v1` key predates per-account
 * scoping, so its entries may belong to a different person who used this
 * browser. That history is quarantined: it is read-only here and must NEVER be
 * uploaded under the signed-in identity without an explicit, per-entry user
 * confirmation that names the account it would be imported into.
 */
import { accountDraftTitle, type DraftDocument } from "./api/drafts";

export const SCOPED_DRAFT_CACHE_KEY_PREFIX = "aperture-drafts-cache-v2";
export const LEGACY_DRAFT_HISTORY_STORAGE_KEY = "aperture-document-history-v1";
export const SCOPED_DRAFT_CACHE_LIMIT = 24;
/** Content, in characters, that copies the account holds may keep together:
 * about half of one site's storage in Chromium (5,242,880 characters), so the
 * rest stays free for unsent work, the copies open now, and the rest of the
 * site (chats kept on this device, templates, settings). */
export const HELD_COPY_BUDGET_CHARS = 2_500_000;

export type DraftCacheScope = {
  tenantId: string;
  userId: string;
};

/** Server-sync bookkeeping carried on each cached entry. */
export type DraftSyncFields = {
  archived?: boolean;
  /** "deck" entries hold canonical deck JSON and "spreadsheet" entries canonical
   * workbook JSON; absent means an HTML document. */
  kind?: "document" | "deck" | "spreadsheet";
  serverListedRevision?: number;
  /** Server-assigned draft id; missing/null means the entry is local only. */
  serverId?: string | null;
  /** The server revision that the cached `content` corresponds to. Used as the
   * CAS `expected_revision` — never advanced without fetching the content. */
  serverRevision?: number | null;
  /** True when the server copy advanced past the cached content (edited from
   * another device/session); restoring must fetch the server copy first. */
  serverContentStale?: boolean;
  /** The cached content has not yet been acknowledged by the server. */
  serverSavePending?: boolean;
  /** `draftContentDigest` of the content the account was seen to hold: set
   * when that content is saved there or fetched from there. While the cached
   * content still has this digest it is a copy of the account's, and only
   * such a copy may give its content up when the browser's storage is full. */
  serverContentDigest?: string | null;
  /** Identifies the browser session that owns unsent edits in shared storage. */
  cacheWriterId?: string;
  /** Set (to `draftCreateKey(id)`) on a copy this build wrote while it was
   * not yet on the account: every first save of it carried its key, so a
   * page may send that save again by itself (`awaitsKeyedFirstSave`). A copy
   * without it, from an older build, is sent only by the person. */
  createKey?: string;
  /** The account refused this copy's first save for good (it is too large,
   * or not a draft it accepts). It is not sent again by itself until the
   * person edits it or presses Retry. */
  firstSaveRefused?: boolean;
};

/** The key every first save of a draft carries: made from the draft's own
 * history id, so every tab, workspace, reload and window computes the same
 * key for the same draft and nothing can lose it or make a second one. The
 * account makes one draft per key and person. UUID-shaped, as the account
 * requires. */
export function draftCreateKey(historyId: string): string {
  const hex = [0x9e3779b9, 0x85ebca6b, 0xc2b2ae35, 0x27d4eb2f]
    .map((seed) => hash32(historyId, seed).toString(16).padStart(8, "0"))
    .join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function hash32(value: string, seed: number): number {
  let hash = seed >>> 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 0x5bd1e995);
    hash ^= hash >>> 15;
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}

/** The marker a copy carries after a write (see `createKey`): none once it
 * is on the account, otherwise its key. */
export function createKeyAfter(written: DraftSyncFields, existing: DraftSyncFields, historyId: string): string | undefined {
  return serverIdAfter(written, existing) ? undefined : draftCreateKey(historyId);
}

/** The account draft a copy belongs to after a write. A known account id is
 * never replaced by none: a window that does not know it (its first save is
 * still on its way, or another tab bound the copy) leaves it in place. */
export function serverIdAfter(written: DraftSyncFields, existing: DraftSyncFields): string | null | undefined {
  return written.serverId || existing.serverId || (written.serverId !== undefined ? written.serverId : existing.serverId);
}

/** What a save sends: the title, the content, and the kind. */
export type DraftWork = { title: string; content: string; kind?: "document" | "deck" | "spreadsheet" };

/** Whether two copies hold the same work, by everything a save sends. The
 * title is compared as the account stores it (`accountDraftTitle`, the one
 * title rule); anything else that differs, however slightly, is other work. */
export function sameWork(a: DraftWork, b: DraftWork): boolean {
  return accountDraftTitle(a.title) === accountDraftTitle(b.title) && a.content === b.content &&
    (a.kind ?? "document") === (b.kind ?? "document");
}

/** A date's time, with a missing or unreadable date as the oldest of all. */
export function timeOf(value: string | undefined | null): number {
  return Date.parse(value ?? "") || 0;
}

/** Entries that exist only on this browser: never uploaded, or edited since
 * the last acknowledged server save. Drives the "only on this device" badge. */
export function unsyncedDraftEntries<T extends DraftSyncFields>(entries: T[]): T[] {
  return entries.filter((entry) => !entry.serverId || Boolean(entry.serverSavePending));
}

/** Whether a copy still waits for the account after a write. Only the
 * account's answer ends the wait: a write that says what the account now
 * holds (`serverContentDigest`, from a save it acknowledged or a copy fetched
 * from it). Any other write keeps unsent work unsent, whatever it says. */
export function serverSavePendingAfter(written: DraftSyncFields, existing: DraftSyncFields): boolean | undefined {
  if (written.serverSavePending || written.serverContentDigest !== undefined) return written.serverSavePending;
  if (existing.serverSavePending) return true;
  return written.serverSavePending ?? existing.serverSavePending;
}

/** What a cached copy may hold; older or foreign entries may lack fields. */
type CopyFields = DraftSyncFields & { content?: unknown; status?: string };

/** The one rule for dropping a copy, or emptying it to make room: nothing is
 * lost only when the account holds exactly this content, or the copy is an
 * account stub that holds none. Every other copy may be the only one. */
export function mayLetGoOfCopy(entry: CopyFields): boolean {
  return holdsAccountCopy(entry) || isEmptyAccountStub(entry);
}

function isEmptyAccountStub(entry: CopyFields): boolean {
  return Boolean(entry.serverId) && !entry.serverSavePending && entry.status !== "running" && !entry.content;
}

/** Keeps at most SCOPED_DRAFT_CACHE_LIMIT copies that `mayLetGoOfCopy` (the
 * account has them), and every other copy. */
export function limitDraftCacheEntries<T extends CopyFields>(entries: T[]): T[] {
  let recoverableCount = 0;
  return entries.filter((entry) => !mayLetGoOfCopy(entry) || recoverableCount++ < SCOPED_DRAFT_CACHE_LIMIT);
}

type CacheEntryBase = DraftSyncFields & {
  id: string;
  updatedAt?: string;
  content?: unknown;
  status?: string;
};

export function scopedDraftCacheKey(scope: DraftCacheScope): string {
  // Component ids are URI-encoded so a ":" inside a tenant or user id can
  // never collide with another scope's key.
  return `${SCOPED_DRAFT_CACHE_KEY_PREFIX}:${encodeURIComponent(scope.tenantId)}:${encodeURIComponent(scope.userId)}`;
}

/** Reads only the scoped cache; never falls back to the legacy unscoped key. */
export function loadScopedDraftCache<T extends CopyFields>(
  scope: DraftCacheScope,
  isEntry: (value: unknown) => value is T,
): T[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(scopedDraftCacheKey(scope));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return limitDraftCacheEntries(parsed.filter(isEntry));
  } catch {
    return [];
  }
}

/** A cached entry whose content this browser holds. */
type CachedDraftEntry = DraftSyncFields & { id: string; content: string; updatedAt?: string; status?: string };

/** A short fingerprint of a draft's content: its length and a 53-bit hash
 * (cyrb53). Two different contents sharing one is vanishingly unlikely. */
export function draftContentDigest(content: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < content.length; index += 1) {
    const code = content.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${content.length}:${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}`;
}

/** True only when this copy's content is exactly what the account holds (saved
 * there or fetched from there, unchanged since), so it can be fetched again.
 * Any other copy may be the only one: unsent edits, a revision the assistant
 * is writing, or a copy from before this was recorded. */
export function holdsAccountCopy(entry: CopyFields): boolean {
  if (!entry.serverId || entry.serverSavePending || entry.status === "running") return false;
  if (typeof entry.content !== "string" || !entry.content) return false;
  const digest = entry.serverContentDigest;
  return Boolean(digest?.startsWith(`${entry.content.length}:`)) && digest === draftContentDigest(entry.content);
}

/** This browser holds no content for an account draft: a stub from the
 * account list, or a copy that gave its content up for room. It is fetched
 * before it is shown or saved, and is never taken for an empty document. */
export function contentOnlyOnAccount(entry: CachedDraftEntry): boolean {
  return Boolean(entry.serverId) && !entry.serverSavePending && !entry.content &&
    entry.serverContentDigest !== draftContentDigest("");
}

/** Copies stored by builds that recorded no `serverContentDigest`: bound to
 * a revision of a draft the account lists, holding content, not waiting or
 * running, and never checked (a checked copy has a digest, or null). Each is
 * compared with that revision once (`withCheckedCopies`) so that one the
 * account holds can be let go. Largest first: they free the most room. */
export function uncheckedCopies<T extends CacheEntryBase>(entries: T[], listed: DraftDocument[]): T[] {
  const listedIds = new Set(listed.map((doc) => doc.id));
  return entries
    .filter((entry) => entry.serverContentDigest === undefined && Boolean(entry.serverId && listedIds.has(entry.serverId)) && isSettledCopy(entry))
    .sort((a, b) => String(b.content).length - String(a.content).length);
}

function isSettledCopy(entry: CacheEntryBase): boolean {
  return typeof entry.serverRevision === "number" && !entry.serverSavePending && entry.status !== "running" &&
    typeof entry.content === "string" && entry.content.length > 0;
}

/** The outcome of comparing a copy (`title`, `content`, `kind` as read)
 * with the account's revision. */
export type CopyCheck = DraftWork & { id: string; held: boolean };

/** Records checks: a copy that still holds the work checked, and that is
 * still settled, gets the digest of that content when the account holds it,
 * or null when it holds something the account lacks (kept whole, not checked
 * again). Every other copy is left as it is. */
export function withCheckedCopies<T extends CacheEntryBase & { title: string }>(entries: T[], checks: CopyCheck[]): T[] {
  const byId = new Map(checks.map((check) => [check.id, check]));
  return entries.map((entry) => {
    const check = byId.get(entry.id);
    if (!check || !sameWork(entry as DraftWork, check) || entry.serverContentDigest !== undefined || !isSettledCopy(entry)) return entry;
    return { ...entry, serverContentDigest: check.held ? draftContentDigest(check.content) : null };
  });
}

export type DraftCacheWriteOptions = {
  /** Copies open in an editor now; they keep their content. */
  keepIds?: ReadonlySet<string>;
};

/**
 * Writes the cache. When the browser's storage is full (drafts with their
 * pictures stored in them are large, and one site gets about 5 MB), copies
 * that `mayLetGoOfCopy` give their content up, the one used longest ago
 * first, until the write fits; opening one fetches it from the account. The
 * copy being written (the first; the list is newest first) and copies open now
 * are never emptied. Returns false when the browser still refuses (storage
 * turned off, or copies with nowhere else to live that do not fit) so callers
 * can say so instead of showing a "saved" state that never happened.
 */
export function saveScopedDraftCache<T extends CachedDraftEntry>(
  scope: DraftCacheScope,
  entries: T[],
  options: DraftCacheWriteOptions = {},
): boolean {
  return storeScopedDraftCache(scope, entries, options) !== null;
}

/** `saveScopedDraftCache`, returning the entries as stored (copies that made
 * room are empty), or null when nothing was stored. */
export function storeScopedDraftCache<T extends CachedDraftEntry>(
  scope: DraftCacheScope,
  entries: T[],
  options: DraftCacheWriteOptions = {},
): T[] | null {
  if (typeof window === "undefined") return null;
  const next = withinHeldBudget(limitDraftCacheEntries(entries), options.keepIds);
  // Each entry is serialised once; retries only re-serialise emptied ones.
  const parts = next.map((entry) => JSON.stringify(entry));
  const written = writeScopedDraftCache(scope, parts);
  if (written !== "full") return written === "stored" ? next : null;
  const order = givingUpOrder(next, options.keepIds);
  const emptied = makeRoom(scope, next, parts, order);
  if (emptied === null) return null;
  const emptiedIndexes = new Set(order.slice(0, emptied));
  return next.map((entry, index) => (emptiedIndexes.has(index) ? emptiedCopy(entry) : entry));
}

/** All the drafts' content stays within HELD_COPY_BUDGET_CHARS where it can:
 * what must stay (the copy being written, the first; copies open now; work
 * the account lacks) counts first, and copies the account holds keep their
 * content, the ones used most recently first, only while there is room left;
 * the others give it up (fetched again when opened). What must stay is never
 * emptied, however large. */
function withinHeldBudget<T extends CachedDraftEntry>(entries: T[], keepIds?: ReadonlySet<string>): T[] {
  const mayEmpty = (entry: T, index: number) => index > 0 && !keepIds?.has(entry.id) && holdsAccountCopy(entry);
  let kept = entries.reduce((sum, entry, index) => (mayEmpty(entry, index) ? sum : sum + contentLength(entry)), 0);
  return entries.map((entry, index) => {
    if (!mayEmpty(entry, index)) return entry;
    if (kept + entry.content.length > HELD_COPY_BUDGET_CHARS) return emptiedCopy(entry);
    kept += entry.content.length;
    return entry;
  });
}

function contentLength(entry: CopyFields): number {
  return typeof entry.content === "string" ? entry.content.length : 0;
}

/** A refused write leaves the in-memory state authoritative. */
function writeScopedDraftCache(scope: DraftCacheScope, parts: string[]): StorageWrite {
  return writeStorage(scopedDraftCacheKey(scope), `[${parts.join(",")}]`);
}

/** Only a full storage can be helped by emptying copies. */
function isQuotaError(error: unknown): boolean {
  return error instanceof DOMException &&
    (error.name === "QuotaExceededError" || error.name === "NS_ERROR_DOM_QUOTA_REACHED");
}

/** Indexes of the copies that may give their content up, used longest ago
 * first. Index 0, the copy being written, is never one of them. */
function givingUpOrder(entries: CachedDraftEntry[], keepIds?: ReadonlySet<string>): number[] {
  const order: number[] = [];
  for (let index = entries.length - 1; index > 0; index -= 1) {
    const entry = entries[index];
    if (!keepIds?.has(entry.id) && mayLetGoOfCopy(entry)) order.push(index);
  }
  return order;
}

/** Empties the fewest copies, in `order`, that lets the write fit, and says
 * how many (null when even emptying all does not). Emptying every one is
 * tried first, so a write that cannot fit stops there; a binary search then
 * gives content back to as many as fit (the last stored write is always the
 * one with `fits` copies emptied). */
function makeRoom(scope: DraftCacheScope, entries: CachedDraftEntry[], parts: string[], order: number[]): number | null {
  const emptying = (count: number) => withEmptied(entries, parts, order.slice(0, count));
  if (order.length === 0 || writeScopedDraftCache(scope, emptying(order.length)) !== "stored") return null;
  let fits = order.length;
  let tooFew = 0;
  while (fits - tooFew > 1) {
    const middle = Math.floor((fits + tooFew) / 2);
    if (writeScopedDraftCache(scope, emptying(middle)) === "stored") fits = middle;
    else tooFew = middle;
  }
  return fits;
}

function withEmptied(entries: CachedDraftEntry[], parts: string[], indexes: number[]): string[] {
  const next = [...parts];
  for (const index of indexes) next[index] = JSON.stringify(emptiedCopy(entries[index]));
  return next;
}

/** A copy that gave its content up is an account stub: no cached revision,
 * the account's revision remembered for archive and delete, fetched on open. */
function emptiedCopy<T extends CachedDraftEntry>(entry: T): T {
  return {
    ...entry,
    content: "",
    serverRevision: null,
    serverListedRevision: Math.max(entry.serverRevision ?? 0, entry.serverListedRevision ?? 0),
    serverContentStale: true,
    serverContentDigest: undefined,
  };
}

/** Told to every Drafts workspace in this window when a draft cache changed
 * under it; `detail` is `{ scope, items }`, the entries as stored. */
export const DOCUMENT_HISTORY_UPDATED_EVENT = "aperture-document-history-updated";

// The drafts open in an editor in this window, one reader per workspace.
const openDraftReaders = new Map<object, () => string[]>();

/** A workspace says which of its drafts are open; returns its goodbye. */
export function registerOpenDrafts(owner: object, read: () => string[]): () => void {
  openDraftReaders.set(owner, read);
  return () => {
    openDraftReaders.delete(owner);
  };
}

/** History ids of the drafts open in an editor in this window now. */
export function openDraftIds(): ReadonlySet<string> {
  return new Set([...openDraftReaders.values()].flatMap((read) => read()));
}

/**
 * Writes something else this browser must keep (a chat whose save has not
 * reached the account lives only here). Only when the browser says its
 * storage is full, copies of `userId`'s drafts that the account holds give
 * their content up (fetched again when opened), the one used longest ago
 * first, one at a time, until the write fits. Copies open in this window,
 * copies with work the account lacks, copies being written, and other
 * people's drafts are never touched. Each cache is read again right before it
 * is written, and one another tab changed meanwhile is left as that tab wrote
 * it. If even that is not enough, every cache this changed is put back as it
 * was. Drafts workspaces are told what each cache holds whenever it ends up
 * other than it was. False when the write was not stored.
 */
export function writeMakingRoomFromDrafts(key: string, value: string, userId: string): boolean {
  const first = writeStorage(key, value);
  if (first !== "full") return first === "stored";
  const caches = personDraftCaches(userId);
  let stored = false;
  for (const copy of heldCopiesOldestFirst(caches, openDraftIds())) {
    const emptied = giveUpContent(copy);
    if (emptied === "full") break;
    if (emptied === "emptied" && writeStorage(key, value) === "stored") {
      stored = true;
      break;
    }
  }
  if (!stored) putBack(caches);
  announceChanged(caches);
  return stored;
}

type StorageWrite = "stored" | "full" | "refused";

function writeStorage(key: string, value: string): StorageWrite {
  try {
    window.localStorage.setItem(key, value);
    return "stored";
  } catch (error) {
    return isQuotaError(error) ? "full" : "refused";
  }
}

/** One stored draft cache: as it was first read (`raw`), as this last saw
 * or wrote it (`seen`), and its entries then. */
type StoredCache = { key: string; scope: DraftCacheScope; raw: string; seen: string; entries: unknown[] };
type HeldCopy = { cache: StoredCache; index: number; entry: CachedDraftEntry };

/** Every workspace's draft cache of one person (the user id is the key's
 * last, URI-encoded part) that holds a list. */
function personDraftCaches(userId: string): StoredCache[] {
  const suffix = `:${encodeURIComponent(userId)}`;
  const caches: StoredCache[] = [];
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index);
    if (!key?.startsWith(`${SCOPED_DRAFT_CACHE_KEY_PREFIX}:`) || !key.endsWith(suffix)) continue;
    const cache = readCache(key);
    if (cache) caches.push(cache);
  }
  return caches;
}

function readCache(key: string): StoredCache | null {
  const [, tenant = "", user = ""] = key.slice(SCOPED_DRAFT_CACHE_KEY_PREFIX.length).split(":");
  try {
    const raw = window.localStorage.getItem(key) ?? "";
    const entries = JSON.parse(raw) as unknown;
    const scope = { tenantId: decodeURIComponent(tenant), userId: decodeURIComponent(user) };
    return Array.isArray(entries) ? { key, scope, raw, seen: raw, entries } : null;
  } catch {
    return null;
  }
}

function storedNow(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function heldCopiesOldestFirst(caches: StoredCache[], open: ReadonlySet<string>): HeldCopy[] {
  const held = caches.flatMap((cache) => cache.entries.flatMap((entry, index) =>
    isHeldClosedCopy(entry, open) ? [{ cache, index, entry: entry as CachedDraftEntry }] : []));
  return held.sort((a, b) => timeOf(a.entry.updatedAt) - timeOf(b.entry.updatedAt));
}

function isHeldClosedCopy(entry: unknown, open: ReadonlySet<string>): boolean {
  if (typeof entry !== "object" || entry === null) return false;
  const copy = entry as CopyFields & { id?: unknown };
  return typeof copy.id === "string" && !open.has(copy.id) && holdsAccountCopy(copy);
}

/** Empties one copy in its stored cache, unless another tab wrote that cache
 * since it was read ("changed": left alone). The cache gets smaller, so the
 * write fits wherever the larger one did. */
function giveUpContent({ cache, index, entry }: HeldCopy): "emptied" | "changed" | "full" {
  if (storedNow(cache.key) !== cache.seen) return "changed";
  cache.entries[index] = emptiedCopy(entry);
  const next = JSON.stringify(cache.entries);
  if (writeStorage(cache.key, next) !== "stored") return "full";
  cache.seen = next;
  return "emptied";
}

/** Each cache this emptied copies in, as it was: the write that needed the
 * room never landed. A cache another tab wrote since is left as it is. */
function putBack(caches: StoredCache[]): void {
  for (const cache of caches) {
    if (cache.seen !== cache.raw && storedNow(cache.key) === cache.seen) writeStorage(cache.key, cache.raw);
  }
}

/** Tells workspaces in this window what each cache this touched holds now,
 * when that is not what it was, so what they keep in memory matches it. */
function announceChanged(caches: StoredCache[]): void {
  for (const cache of caches) {
    const now = storedNow(cache.key);
    if (cache.seen === cache.raw || now === null || now === cache.raw) continue;
    try {
      const items = JSON.parse(now) as unknown;
      window.dispatchEvent(new CustomEvent(DOCUMENT_HISTORY_UPDATED_EVENT, { detail: { scope: cache.scope, items } }));
    } catch {
      // A workspace that missed this reads the cache again when it next writes.
    }
  }
}

/**
 * Read-only view of the legacy unscoped history. Loading never migrates,
 * copies, or uploads anything — imports require an explicit user confirmation
 * handled by the caller.
 */
export function loadLegacyDraftHistory<T>(isEntry: (value: unknown) => value is T): T[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LEGACY_DRAFT_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isEntry);
  } catch {
    return [];
  }
}

/** Removes one entry from the legacy key after a confirmed, successful import
 * so the same draft is not offered for import twice. Other entries stay put. */
export function removeLegacyDraftHistoryEntry(id: string): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(LEGACY_DRAFT_HISTORY_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return;
    const remaining = parsed.filter(
      (entry) => !entry || typeof entry !== "object" || (entry as { id?: unknown }).id !== id,
    );
    if (remaining.length === 0) {
      window.localStorage.removeItem(LEGACY_DRAFT_HISTORY_STORAGE_KEY);
    } else {
      window.localStorage.setItem(LEGACY_DRAFT_HISTORY_STORAGE_KEY, JSON.stringify(remaining));
    }
  } catch {
    // Leaving the legacy entry in place is safe; it stays quarantined.
  }
}

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/**
 * Merges the server draft summary list into the scoped cache:
 *
 * - a cached entry bound to a listed server draft keeps its full-fidelity
 *   local content; when the server revision is ahead, the entry is flagged
 *   `serverContentStale` (server wins — restore must fetch) without advancing
 *   `serverRevision`, so a stale save still CAS-fails instead of overwriting;
 * - listed server drafts with no cached entry become stubs via
 *   `makeServerEntry` (content fetched on restore);
 * - cached entries the server does not list (local-only, or outside the list
 *   window) are preserved; one bound to an account draft is no longer known
 *   to be a copy of the account's, so it keeps its content when room is needed.
 */
export function mergeServerDraftsIntoCache<T extends CacheEntryBase>(
  cached: T[],
  server: DraftDocument[],
  makeServerEntry: (doc: DraftDocument) => T,
): T[] {
  const byServerId = cachedCopyPerServerDraft(cached);
  const merged = server.map((doc) => {
    const existing = byServerId.get(doc.id);
    return existing ? withListedDraft(existing, doc) : makeServerEntry(doc);
  });
  merged.push(...entriesNotMerged(cached, server, merged));
  return limitDraftCacheEntries(
    merged.sort((a, b) => timeOf(b.updatedAt) - timeOf(a.updatedAt)),
  );
}

/** The cached copy that speaks for account draft `serverId`, if this browser
 * keeps one: opening that draft again updates it, so it keeps one card. */
export function cachedCopyOf<T extends CacheEntryBase>(cached: T[], serverId: string): T | undefined {
  return cachedCopyPerServerDraft(cached).get(serverId);
}

/** For each server draft, the cached copy that speaks for it: unsent edits
 * first, then the newest. */
function cachedCopyPerServerDraft<T extends CacheEntryBase>(cached: T[]): Map<string, T> {
  const byServerId = new Map<string, T>();
  for (const entry of cached) {
    if (!entry.serverId) continue;
    const previous = byServerId.get(entry.serverId);
    if (!previous || speaksBefore(entry, previous)) byServerId.set(entry.serverId, entry);
  }
  return byServerId;
}

/** A finished copy whose keyed first save never answered (a reload or a
 * dropped connection mid-save). Sending it again is safe: the account answers
 * a key it has seen with the draft that key made. A copy with no key (from an
 * older build) is never one: only the person sends it. */
export function awaitsKeyedFirstSave(entry: CopyFields & { id: string; archived?: boolean }): boolean {
  return Boolean(entry.serverSavePending && !entry.serverId && !entry.firstSaveRefused && !entry.archived) &&
    entry.createKey === draftCreateKey(entry.id) && (entry.status ?? "complete") === "complete";
}

/** One card per account draft, by the rule the account's list applies: of
 * the copies of one draft, the one that speaks first stays, and the others go
 * only when they hold nothing the account lacks. Open copies (`keepIds`)
 * stay. */
export function withoutSpareCopies<T extends CacheEntryBase>(entries: T[], keepIds?: ReadonlySet<string>): T[] {
  const chosen = cachedCopyPerServerDraft(entries);
  return entries.filter((entry) =>
    !entry.serverId || chosen.get(entry.serverId) === entry || keepIds?.has(entry.id) || !mayLetGoOfCopy(entry));
}

function speaksBefore(entry: CacheEntryBase, previous: CacheEntryBase): boolean {
  if (Boolean(entry.serverSavePending) !== Boolean(previous.serverSavePending)) return Boolean(entry.serverSavePending);
  return timeOf(entry.updatedAt) > timeOf(previous.updatedAt);
}

/** A cached copy of a listed draft, brought up to what the list says. */
function withListedDraft<T extends CacheEntryBase>(existing: T, doc: DraftDocument): T {
  const knownRevision = existing.serverRevision ?? 0;
  if (doc.current_revision <= knownRevision) {
    return { ...existing, archived: doc.archived ?? false, serverContentStale: false } as T;
  }
  // Cast: spreading a generic narrows literal fields; entries only ever
  // gain the DraftSyncFields updated here.
  return {
    ...existing,
    archived: doc.archived ?? false,
    title: existing.serverSavePending ? (existing as T & { title?: string }).title : doc.title,
    updatedAt: existing.serverSavePending ? existing.updatedAt : doc.updated_at,
    serverContentStale: true,
  } as T;
}

/** Cached entries the list did not speak for: local drafts, other copies of
 * a listed draft that the account may not hold (unsent edits under another
 * id), and copies of drafts the account no longer lists. */
function entriesNotMerged<T extends CacheEntryBase>(cached: T[], server: DraftDocument[], merged: T[]): T[] {
  const listedServerIds = new Set(server.map((doc) => doc.id));
  const mergedIds = new Set(merged.map((entry) => entry.id));
  return cached.flatMap((entry) => {
    if (!entry.serverId) return [entry];
    // Not listed: the account draft may be gone, so this copy may be the only one.
    if (!listedServerIds.has(entry.serverId)) return [{ ...entry, serverContentDigest: undefined }];
    // Another copy of a listed draft goes only when the account holds it.
    return mergedIds.has(entry.id) || mayLetGoOfCopy(entry) ? [] : [entry];
  });
}
