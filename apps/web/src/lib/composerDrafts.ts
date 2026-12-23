import type { ChatRuntimeOptions } from "./api";
import type { DraftHandoffOffer } from "./draftHandoff";
import type { ChatAttachment } from "./types";

/** The unsent message of every chat, one per chat and per signed-in person.
 *
 * It lives outside the page, so leaving the chat screen loses nothing, and is
 * copied to this tab's session storage, so a reload loses only files that were
 * never uploaded. Work that outlives the screen (an upload, a dictation, a
 * rewrite) holds on to the message it was started from, never to whichever
 * chat is open when it finishes: one client's words must not reach another's
 * chat. */

export type PendingAttachment = ChatAttachment & {
  localId: string;
  file?: File;
  uploadStatus?: "ready" | "uploading" | "error";
  uploadError?: string;
};

export type ComposerTools = { Knowledge: boolean; Web: boolean; Agent: boolean };

/** A passage of a reply the message asks about. */
export type ComposerQuote = { id: string; text: string };

/** A document or deck request held unsent until the user picks Drafts or
 * chat. It keeps the composer settings it was sent with. */
export type HeldRequest = {
  id: string;
  kind: DraftHandoffOffer;
  text: string;
  quotes: ComposerQuote[];
  attachments: PendingAttachment[];
  composerTools: ComposerTools;
  knowledgeBaseId: string | null;
  createdAtIso: string;
  phase: "choosing" | "drafts" | "chat";
  error: string | null;
};

/** A message sent while a reply was still being written. It waits, ready to
 * go: its files are uploaded and its settings are the ones it was sent with. */
export type QueuedMessage = {
  id: string;
  text: string;
  quotes: ComposerQuote[];
  attachments: ChatAttachment[];
  toolIds: string[];
  runtime: ChatRuntimeOptions;
  /** The reply it waited for never finished, so it waits for the person. */
  paused?: boolean;
};

export type ComposerDraft = {
  text: string;
  /** The words before "Improve prompt" rewrote them. */
  originalText: string | null;
  quotes: ComposerQuote[];
  attachments: PendingAttachment[];
  fetchUrls: string[];
  link: { open: boolean; text: string; error: string | null };
  toolIds: string[];
  automationIds: string[];
  /** Only the switches this person touched here; the rest keep their defaults. */
  tools: Partial<ComposerTools>;
  knowledgeBaseId: string | null;
  /** The agent last picked here. A chat that exists keeps its own agent; a new
   * chat has nowhere else to keep one until its first message is sent. */
  agentId: string | null;
  held: HeldRequest | null;
  queued: QueuedMessage[];
  uploading: boolean;
  uploadError: string | null;
  improving: boolean;
  improveError: string | null;
  dictationError: string | null;
};

/** The key of the one chat that has not been created yet. */
export const NEW_CHAT = "new-chat";

/** One chat's message. Whatever is started from it keeps this handle, which
 * stays with the message when a new chat gets its id, and goes dead when the
 * message is cleared away. */
export type ComposerSlot = {
  readonly id: number;
  readonly userId: string;
  readonly chatKey: string;
  readonly value: ComposerDraft;
  readonly closed: boolean;
};
type OpenSlot = { -readonly [Field in keyof ComposerSlot]: ComposerSlot[Field] };

function emptyDraft(): ComposerDraft {
  return {
    text: "",
    originalText: null,
    quotes: [],
    attachments: [],
    fetchUrls: [],
    link: { open: false, text: "", error: null },
    toolIds: [],
    automationIds: [],
    tools: {},
    knowledgeBaseId: null,
    agentId: null,
    held: null,
    queued: [],
    uploading: false,
    uploadError: null,
    improving: false,
    improveError: null,
    dictationError: null,
  };
}

/** Every part of an unsent message. */
export const COMPOSER_FIELDS = Object.keys(emptyDraft()) as Array<keyof ComposerDraft>;

/* ------------------------------------------------------------------ */
/* The messages in memory                                              */
/* ------------------------------------------------------------------ */

const slots = new Map<string, OpenSlot>();
const listeners = new Set<() => void>();
let slotCount = 0;

export function subscribeComposer(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function changed() {
  for (const listener of [...listeners]) listener();
}

/** The message of a chat, picking up what a reload left when there is one. */
export function composerSlot(userId: string, chatKey: string): ComposerSlot {
  const key = storageKey(userId, chatKey);
  const found = slots.get(key);
  if (found) return found;
  slotCount += 1;
  const slot: OpenSlot = { id: slotCount, userId, chatKey, value: readCopy(key), closed: false };
  slots.set(key, slot);
  return slot;
}

export function changeComposer(slot: ComposerSlot, change: (draft: ComposerDraft) => Partial<ComposerDraft>) {
  if (slot.closed) return;
  const open = slot as OpenSlot;
  const next = { ...open.value, ...change(open.value) };
  if (COMPOSER_FIELDS.every((field) => Object.is(next[field], open.value[field]))) return;
  open.value = next;
  keepCopySoon(open);
  changed();
}

/** Whether a chat has a message of its own, on screen or kept from before a reload. */
export function hasComposer(userId: string, chatKey: string): boolean {
  const key = storageKey(userId, chatKey);
  return slots.has(key) || withStorage((storage) => storage.getItem(key) !== null, false);
}

/** A new chat was given its id: the message, and work still running for it, go along. */
export function moveComposer(slot: ComposerSlot, chatKey: string) {
  if (slot.closed || slot.chatKey === chatKey) return;
  const open = slot as OpenSlot;
  slots.delete(keyOf(open));
  dropCopy(keyOf(open));
  open.chatKey = chatKey;
  slots.set(keyOf(open), open);
  keepCopySoon(open);
  changed();
}

/** Returns a held request to its own chat's message, ahead of anything typed since. */
export function returnHeldRequest(slot: ComposerSlot) {
  if (slot.value.held) changeComposer(slot, withHeldReturned);
}

function withHeldReturned(draft: ComposerDraft): ComposerDraft {
  return draft.held ? { ...draft, held: null, ...ahead(draft.held, draft) } : draft;
}

/** What someone wrote earlier, put back in front of what they are writing now. */
export function ahead(earlier: Pick<ComposerDraft, "text" | "quotes" | "attachments">, now: ComposerDraft) {
  return {
    text: textAhead(earlier.text, now.text),
    quotes: [...earlier.quotes, ...now.quotes],
    attachments: [...earlier.attachments, ...now.attachments],
  };
}

/** Puts words in front of what is already typed, so neither is lost. */
function textAhead(first: string, typed: string): string {
  return first && typed.trim() ? `${first}\n\n${typed}` : first || typed;
}

/* ------------------------------------------------------------------ */
/* Clearing                                                            */
/* ------------------------------------------------------------------ */

function forget(shouldForget: (userId: string, chatKey: string) => boolean) {
  for (const [key, slot] of [...slots]) {
    if (!shouldForget(slot.userId, slot.chatKey)) continue;
    slot.closed = true;
    slots.delete(key);
    waiting.delete(slot);
  }
  for (const key of copyKeys()) {
    const [userId, chatKey] = ownerOf(key);
    if (shouldForget(userId, chatKey)) dropCopy(key);
  }
  changed();
}

/** Removes everything one person left unsent. Call it when they sign out. */
export function clearComposerDrafts(userId: string) {
  forget((owner) => owner === userId);
}

/** Removes what anyone else left unsent on this browser. */
export function forgetOtherPeople(userId: string) {
  forget((owner) => owner !== userId);
}

/** Removes the unsent messages of chats this person deleted. */
export function forgetDeletedChats(userId: string, deletedIds: readonly string[]) {
  const deleted = new Set(deletedIds);
  forget((owner, chatKey) => owner === userId && deleted.has(chatKey));
}

/* ------------------------------------------------------------------ */
/* The copy a reload reads                                             */
/* ------------------------------------------------------------------ */

const COPY_PREFIX = "aperture-unsent-message:";
/** Typing is copied at most this often, and whenever the page is left. */
const COPY_EVERY_MS = 400;
/** Session storage holds about five million characters for the whole site. A
 * longer message is not copied at all: it must never come back cut short. */
const LONGEST_COPY = 500_000;

function storageKey(userId: string, chatKey: string) {
  return `${COPY_PREFIX}${encodeURIComponent(userId)}/${encodeURIComponent(chatKey)}`;
}

function keyOf(slot: ComposerSlot) {
  return storageKey(slot.userId, slot.chatKey);
}

function ownerOf(key: string): [userId: string, chatKey: string] {
  const [userId = "", chatKey = ""] = key.slice(COPY_PREFIX.length).split("/").map(decodeURIComponent);
  return [userId, chatKey];
}

/** Storage can be switched off or full; the message on screen never depends on it. */
function withStorage<T>(use: (storage: Storage) => T, otherwise: T): T {
  try {
    return use(window.sessionStorage);
  } catch {
    return otherwise;
  }
}

function copyKeys(): string[] {
  return withStorage((storage) => Object.keys(storage).filter((key) => key.startsWith(COPY_PREFIX)), []);
}

function dropCopy(key: string) {
  withStorage((storage) => storage.removeItem(key), undefined);
}

const waiting = new Set<OpenSlot>();
let copyTimer: ReturnType<typeof setTimeout> | undefined;

function keepCopySoon(slot: OpenSlot) {
  // A message that was just sent must not come back with a quick reload.
  if (!hasContent(slot.value)) {
    waiting.delete(slot);
    keepCopy(slot);
    return;
  }
  waiting.add(slot);
  copyTimer ??= setTimeout(keepWaitingCopies, COPY_EVERY_MS);
}

function keepWaitingCopies() {
  clearTimeout(copyTimer);
  copyTimer = undefined;
  for (const slot of waiting) keepCopy(slot);
  waiting.clear();
}

function keepCopy(slot: OpenSlot) {
  const key = keyOf(slot);
  const copy = JSON.stringify(copyOf(slot.value));
  if (copy === JSON.stringify(copyOf(emptyDraft())) || copy.length > LONGEST_COPY) {
    dropCopy(key);
    return;
  }
  if (!withStorage((storage) => { storage.setItem(key, copy); return true; }, false)) dropCopy(key);
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", keepWaitingCopies);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") keepWaitingCopies();
  });
}

/** Something the person wrote or attached, as opposed to a switch they set. */
export function hasContent(draft: ComposerDraft): boolean {
  return Boolean(
    draft.text || draft.held || draft.quotes.length || draft.attachments.length ||
      draft.fetchUrls.length || draft.queued.length || draft.automationIds.length,
  );
}

type Copy = Pick<
  ComposerDraft,
  "text" | "quotes" | "attachments" | "fetchUrls" | "toolIds" | "automationIds" | "tools" | "knowledgeBaseId" | "agentId" | "queued"
> & { lostFiles: string[] };

/** On the server already, so a reload can point at it again. */
function isKept(file: PendingAttachment): boolean {
  return Boolean(file.id) && !file.file && file.uploadStatus !== "uploading";
}

function copyOf(draft: ComposerDraft): Copy {
  const { text, quotes, attachments, fetchUrls, toolIds, automationIds, tools, knowledgeBaseId, agentId, queued } = withHeldReturned(draft);
  return {
    text, quotes, fetchUrls, toolIds, automationIds, tools, knowledgeBaseId, agentId, queued,
    attachments: attachments.filter(isKept),
    lostFiles: attachments.filter((file) => !isKept(file)).map((file) => file.name),
  };
}

function readCopy(key: string): ComposerDraft {
  const stored = withStorage((storage) => storage.getItem(key), null);
  if (!stored) return emptyDraft();
  try {
    return draftFromCopy(JSON.parse(stored));
  } catch {
    return emptyDraft();
  }
}

type Json = Record<string, unknown>;
const isJson = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const words = (value: unknown): string => (typeof value === "string" ? value : "");
const idOrNull = (value: unknown): string | null => words(value) || null;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const strings = (value: unknown): string[] => list(value).filter((item): item is string => typeof item === "string");
const items = <T>(value: unknown, isItem: (item: Json) => boolean): T[] =>
  list(value).filter((item) => isJson(item) && isItem(item)) as T[];

const isQuote = (item: Json) => typeof item.id === "string" && typeof item.text === "string";
const isFile = (item: Json) => typeof item.id === "string" && typeof item.name === "string";
const isQueued = (item: Json) =>
  isQuote(item) && isJson(item.runtime) && [item.attachments, item.quotes, item.toolIds].every(Array.isArray);

function switches(value: unknown): Partial<ComposerTools> {
  if (!isJson(value)) return {};
  return Object.fromEntries(
    (["Knowledge", "Web", "Agent"] as const).filter((name) => typeof value[name] === "boolean").map((name) => [name, value[name]]),
  );
}

function draftFromCopy(copy: unknown): ComposerDraft {
  if (!isJson(copy)) return emptyDraft();
  return {
    ...emptyDraft(),
    text: words(copy.text),
    quotes: items<ComposerQuote>(copy.quotes, isQuote),
    attachments: items<PendingAttachment>(copy.attachments, (item) => isFile(item) && typeof item.localId === "string"),
    fetchUrls: strings(copy.fetchUrls),
    toolIds: strings(copy.toolIds),
    automationIds: strings(copy.automationIds),
    tools: switches(copy.tools),
    knowledgeBaseId: idOrNull(copy.knowledgeBaseId),
    agentId: idOrNull(copy.agentId),
    queued: items<QueuedMessage>(copy.queued, isQueued),
    uploadError: lostFilesNotice(strings(copy.lostFiles)),
  };
}

/** A file that was never uploaded exists only on this computer, and a reload
 * forgets which one it was. Say so rather than let the message go without it. */
function lostFilesNotice(names: string[]): string | null {
  if (names.length === 0) return null;
  const named = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return names.length === 1
    ? `${named} was not kept when the page reloaded. Attach it again.`
    : `${named} were not kept when the page reloaded. Attach them again.`;
}
