import { laterReadMarker } from "./chatReadState";
import { finishedRun, messageWithActiveResponseVersion, pendingRunId } from "./responseVersions";
import type { ChatMessage, ChatThread, ChatThreadChanges, ChatThreadDetail } from "./types";

/**
 * How this page's copy of a chat meets the server's.
 *
 * A chat can be open in several tabs and browsers, and be written to by the
 * server itself. Each page remembers the copy the server last confirmed
 * (`SyncedCopy`). Against it, a difference on this side is something this
 * person did here, and a difference on the server's side is something that
 * happened elsewhere, so neither is ever mistaken for the other. The API
 * merges saves by the same rules (app/core/chat_merge.py).
 */
export type SyncedCopy = {
  /** Each message the server has. Null when this page has since changed or
   * removed it and, after a reload, no longer knows its text. */
  messages: ReadonlyMap<string, ChatMessage | null>;
  /** A detail that is missing here was changed on this page before a reload. */
  details: ReadonlyMap<ChatThreadDetail, unknown>;
  updatedAt: string;
};

const DETAILS: readonly ChatThreadDetail[] = [
  "title",
  "model_id",
  "pinned",
  "archived",
  "folder_id",
  "used_agent",
  "agent_id",
];

const detailOf = (thread: ChatThread, name: ChatThreadDetail): unknown => thread[name] ?? null;

export function syncedCopy(server: ChatThread): SyncedCopy {
  return {
    messages: new Map(server.messages.map((message) => [message.id, message])),
    details: new Map(DETAILS.map((name) => [name, detailOf(server, name)])),
    updatedAt: server.updated_at,
  };
}

/** What this page did since the server's copy; everything, when there is none. */
export function changesSince(base: SyncedCopy | null, local: ChatThread): ChatThreadChanges {
  const messages: ChatThreadChanges["messages"] = {};
  for (const message of local.messages) {
    const known = base?.messages.get(message.id);
    if (known === undefined) messages[message.id] = "added";
    else if (known !== message) messages[message.id] = "changed";
  }
  const present = new Set(local.messages.map((message) => message.id));
  for (const id of base?.messages.keys() ?? []) {
    if (!present.has(id)) messages[id] = "removed";
  }
  return { messages, details: DETAILS.filter((name) => detailChanged(base, local, name)) };
}

function detailChanged(base: SyncedCopy | null, local: ChatThread, name: ChatThreadDetail): boolean {
  return !base?.details.has(name) || base.details.get(name) !== detailOf(local, name);
}

export function hasMessageChanges(changes: ChatThreadChanges): boolean {
  return Object.keys(changes.messages).length > 0;
}

export function hasChanges(changes: ChatThreadChanges): boolean {
  return changes.details.length > 0 || hasMessageChanges(changes);
}

/** Takes in the server's copy: what happened elsewhere arrives, and what was
 * done here and not confirmed yet stays. */
export function mergeThread(base: SyncedCopy | null, local: ChatThread, server: ChatThread): ChatThread {
  const known = (id: string) => base?.messages.has(id) ?? false;
  const localById = new Map(local.messages.map((message) => [message.id, message]));
  const serverIds = new Set(server.messages.map((message) => message.id));
  const messages = inOrder(
    server.messages
      .filter((message) => localById.has(message.id) || !known(message.id))
      .map((message) => shownMessage(base, localById.get(message.id), message)),
    local.messages.filter((message) => serverIds.has(message.id) || !known(message.id)),
  );
  const details = Object.fromEntries(
    DETAILS.map((name) => [name, (detailChanged(base, local, name) ? local : server)[name]]),
  ) as Pick<ChatThread, ChatThreadDetail>;
  const messageIds = messages.map((message) => message.id);
  return {
    ...server,
    ...details,
    messages,
    last_read_message_id: laterReadMarker(messageIds, server.last_read_message_id, local.last_read_message_id),
    pendingMatterId: local.pendingMatterId,
    matterError: local.matterError,
    syncPending: local.syncPending,
  };
}

function shownMessage(base: SyncedCopy | null, local: ChatMessage | undefined, server: ChatMessage): ChatMessage {
  if (!local) return server;
  if (messageWithActiveResponseVersion(local).status === "pending") return newestReply(local, server);
  return base?.messages.get(local.id) === local ? server : local;
}

/** A reply being written here against the server's copy of it. A copy that
 * finished this reply's run (the server itself, or another tab) wins, so a
 * finished answer is never reopened as in-flight. A copy finished by an older
 * run never replaces a newer attempt still running here. */
export function newestReply(pending: ChatMessage, server: ChatMessage): ChatMessage {
  const runId = pendingRunId(pending);
  const finished = runId ? finishedRun(server, runId) : messageWithActiveResponseVersion(server).status === "ok";
  return finished ? server : pending;
}

/** Both lists as one. Where both add after the same message, the server's come first. */
function inOrder(fromServer: ChatMessage[], fromHere: ChatMessage[]): ChatMessage[] {
  const hereIds = new Set(fromHere.map((message) => message.id));
  const waiting = [...fromServer];
  const result: ChatMessage[] = [];
  const takeServerOnly = () => {
    while (waiting.length > 0 && !hereIds.has(waiting[0].id)) result.push(waiting.shift()!);
  };
  takeServerOnly();
  for (const message of fromHere) {
    const index = waiting.findIndex((item) => item.id === message.id);
    if (index < 0) {
      result.push(message);
      continue;
    }
    result.push(...waiting.splice(index, 1));
    takeServerOnly();
  }
  return result;
}

/* Across a reload ------------------------------------------------------- */

/** The chat as it is written to this browser's storage. */
export function withUnsentRecord(base: SyncedCopy | null, thread: ChatThread): ChatThread {
  const { unsent: _previous, ...rest } = thread;
  if (!base) return rest;
  const changes = changesSince(base, thread);
  return hasChanges(changes) ? { ...rest, unsent: changes } : rest;
}

/** The server's copy as a chat read back from storage remembers it. Null for
 * a chat the server never confirmed, as far as this browser knows. */
export function restoredCopy(stored: ChatThread): SyncedCopy | null {
  const { unsent } = stored;
  if (!unsent) return stored.syncPending === false ? syncedCopy(stored) : null;
  const whole = syncedCopy(stored);
  const messages = new Map(whole.messages);
  for (const [id, change] of Object.entries(unsent.messages)) {
    if (change === "added") messages.delete(id);
    else messages.set(id, null);
  }
  const details = new Map(whole.details);
  for (const name of unsent.details) details.delete(name);
  return { ...whole, messages, details };
}

/* A chat deleted elsewhere, and other tabs -------------------------------- */

/** The messages known never to have reached the server. */
export function unsentMessages(base: SyncedCopy | null, thread: ChatThread): ChatMessage[] {
  return base ? thread.messages.filter((message) => !base.messages.has(message.id)) : [];
}

/**
 * Takes over what another tab of this browser could not send. All tabs write
 * the same stored list, so what only one of them holds would be lost with it.
 * Returns `mine` itself when there is nothing to take.
 */
export function adoptUnsent(mine: ChatThread[], theirs: ChatThread[]): ChatThread[] {
  return theirs.filter((thread) => thread.syncPending === true).reduce(adoptThread, mine);
}

function adoptThread(mine: ChatThread[], theirs: ChatThread): ChatThread[] {
  const own = mine.find((thread) => thread.id === theirs.id);
  if (!own) return [theirs, ...mine];
  const ownIds = new Set(own.messages.map((message) => message.id));
  const missing = unsentMessages(restoredCopy(theirs), theirs).filter(
    (message) => !ownIds.has(message.id) && message.status !== "pending",
  );
  if (missing.length === 0) return mine;
  const adopted = { ...own, syncPending: true, messages: [...own.messages, ...missing] };
  return mine.map((thread) => (thread.id === own.id ? adopted : thread));
}

/* What the page remembers -------------------------------------------------- */

export type SyncLedger = ReturnType<typeof createSyncLedger>;

/** The server's last confirmed copy of each chat, and when each arrived, so
 * an answer that was on its way before a newer one is not taken for news. */
export function createSyncLedger() {
  const copies = new Map<string, { copy: SyncedCopy; at: number }>();
  let clock = 0;
  const remember = (id: string, copy: SyncedCopy) => {
    clock += 1;
    copies.set(id, { copy, at: clock });
  };
  return {
    copyOf: (id: string): SyncedCopy | null => copies.get(id)?.copy ?? null,
    record: (server: ChatThread) => remember(server.id, syncedCopy(server)),
    /** Starts from what a chat read back from storage remembers. */
    restore: (stored: ChatThread) => {
      const copy = restoredCopy(stored);
      if (copy) remember(stored.id, copy);
    },
    /** Notes a new name the server gave a chat, without its messages. */
    amend: (id: string, { title, updatedAt }: { title: string; updatedAt: string }) => {
      const known = copies.get(id);
      if (!known) return;
      known.copy = { ...known.copy, details: new Map([...known.copy.details, ["title", title]]), updatedAt };
    },
    forget: (id: string) => copies.delete(id),
    /** The ids of the chats the server is known to have had. */
    ids: () => [...copies.keys()],
    moment: () => clock,
    isNewerThan: (id: string, moment: number) => (copies.get(id)?.at ?? 0) > moment,
  };
}
