import { useCallback, useEffect, useRef, type MutableRefObject } from "react";
import {
  changeChatThreadDetails,
  ChatRequestError,
  listChatSessions,
  listChatThreads,
  loadChatThread,
  markChatThreadRead,
  saveChatThread,
  SEPARATE_THREAD_DETAILS,
  type ChatThreadDetails,
  type SavedChatThread,
} from "./api";
import { laterReadMarker } from "./chatReadState";
import {
  changesSince,
  hasChanges,
  hasMessageChanges,
  mergeThread,
  syncedCopy,
  unsentMessages,
  type SyncedCopy,
  type SyncLedger,
} from "./chatSync";
import type { ChatMessage, ChatSession, ChatThread, ChatThreadChanges, ChatThreadDetail } from "./types";

/** How often a page that is looked at asks what happened elsewhere, at most. */
const CHECK_IN_INTERVAL_MS = 5_000;
/** How often a save that did not get through is tried again. */
const RETRY_INTERVAL_MS = 30_000;
/** A message is not held up longer than this for news from other pages. */
const CATCH_UP_LIMIT_MS = 2_500;

export const HELD_CHAT_NOTICE =
  "This chat is on legal hold, so everything already in it was kept. To go another way from an earlier point, choose Branch under a reply.";
const goneNotice = (title: string) => `“${title}” was deleted, so it was removed from this browser too.`;
const rescuedNotice = (title: string) =>
  `“${title}” was deleted somewhere else. What you had not sent yet is in a new chat, so nothing you wrote is lost.`;
const NOT_ANSWERED = "This message was not answered, because the chat it was in was deleted. Choose Regenerate to send it now.";

/** What a look at one chat on the server found. */
export type ThreadLookup = "found" | "gone" | "unreachable";

type ChatSyncOptions = {
  persona: string;
  enabled: boolean;
  /** False until the page knows whose chats these are; it asks nothing before. */
  ready: boolean;
  /** Always the newest list of chats; `setThreads` updates it at once. */
  threadsRef: MutableRefObject<ChatThread[]>;
  activeIdRef: MutableRefObject<string>;
  ledgerRef: MutableRefObject<SyncLedger>;
  setThreads: (update: (threads: ChatThread[]) => ChatThread[]) => void;
  /** Puts a server copy in the form this app shows and stores. */
  normalize: (thread: ChatThread) => ChatThread;
  isBlank: (thread: ChatThread) => boolean;
  isSending: (threadId: string) => boolean;
  /** Counts the chat's matter changes, so an older answer cannot undo one. */
  matterChangeCount: (threadId: string) => number;
  syncThreadMatter: (threadId: string, afterSave: boolean) => Promise<void>;
  /** The open chat was deleted elsewhere: open this one, or a blank one. */
  onOpenChatGone: (replacementId: string | null) => void;
  onNotice: (text: string) => void;
  /** Fired when a chat starts or stops waiting to be sent. */
  onSyncChanged: () => void;
  newId: (prefix: string) => string;
};

/** Keeps this page's chats and the server's the same, in both directions. */
export function useChatSync(options: ChatSyncOptions) {
  // The newest options, so the functions below never change identity.
  const latest = useRef(options);
  latest.current = options;
  const lanes = useRef(new Map<string, { running: Promise<ChatThread | null>; waiting: Promise<ChatThread | null> | null }>());
  // Chats whose save the server refused for a reason time will not fix.
  const refused = useRef(new Set<string>());

  const find = (threadId: string) => latest.current.threadsRef.current.find((thread) => thread.id === threadId);

  const change = useCallback((threadId: string, update: (thread: ChatThread) => ChatThread) => {
    latest.current.setThreads((threads) => threads.map((thread) => (thread.id === threadId ? update(thread) : thread)));
  }, []);

  /** Folds a server copy into the chat on this page. `base` is what the copy
   * is news against; `matterChanges` is the count when it was asked for. */
  const accept = useCallback((base: SyncedCopy | null, received: ChatThread, matterChanges: number) => {
    const { persona, ledgerRef, normalize, matterChangeCount } = latest.current;
    const server = normalize(received);
    const local = find(server.id);
    if (!local) return;
    ledgerRef.current.record(server);
    const matterIsNewer = matterChangeCount(server.id) !== matterChanges;
    const merged = {
      ...mergeThread(base, local, server),
      ...(matterIsNewer ? { matter_id: local.matter_id } : {}),
    };
    change(server.id, () => merged);
    // The reply may have been read before the server had it; the position can
    // be sent now that the message is stored.
    const position = laterReadMarker(
      server.messages.map((message) => message.id),
      server.last_read_message_id,
      merged.last_read_message_id,
    );
    if (position && position !== (server.last_read_message_id ?? null)) {
      void markChatThreadRead(persona, server.id, position).catch(() => undefined);
    }
  }, [change]);

  /** A chat that was deleted elsewhere leaves this browser too. Messages that
   * never reached the server move to a new chat instead of going with it. */
  const removeGone = useCallback((threadId: string) => {
    const { threadsRef, activeIdRef, ledgerRef, setThreads, onOpenChatGone, onNotice, onSyncChanged } = latest.current;
    const thread = find(threadId);
    if (!thread) return;
    const rescued = rescuedChat(thread, ledgerRef.current.copyOf(threadId), latest.current.newId);
    ledgerRef.current.forget(threadId);
    refused.current.delete(threadId);
    const wasOpen = activeIdRef.current === threadId;
    setThreads(() => [
      ...(rescued ? [rescued] : []),
      ...threadsRef.current.filter((item) => item.id !== threadId),
    ]);
    if (wasOpen) onOpenChatGone(rescued?.id ?? null);
    if (rescued) onNotice(rescuedNotice(thread.title));
    else if (wasOpen) onNotice(goneNotice(thread.title));
    onSyncChanged();
    if (rescued) void persistThread(rescued);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- persistThread below never changes identity.
  }, []);

  const saveFailed = useCallback((threadId: string, error: unknown) => {
    const status = error instanceof ChatRequestError ? error.status : undefined;
    if (status === 410) {
      removeGone(threadId);
      return;
    }
    // A 404 can also mean the chosen model is gone: look before deciding.
    if (status === 404) void catchUp(threadId);
    if (isLastingRefusal(status)) refused.current.add(threadId);
    change(threadId, (thread) => ({ ...thread, syncPending: true }));
    latest.current.onSyncChanged();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- catchUp below never changes identity.
  }, [change, removeGone]);

  const send = useCallback(async (threadId: string): Promise<ChatThread | null> => {
    const { persona, ledgerRef, matterChangeCount, syncThreadMatter, onNotice, onSyncChanged } = latest.current;
    const thread = find(threadId);
    if (!thread || latest.current.isBlank(thread)) return null;
    const matterChanges = matterChangeCount(threadId);
    const changes = changesSince(ledgerRef.current.copyOf(threadId), thread);
    try {
      const news = hasChanges(changes);
      const saved: SavedChatThread = news ? await store(persona, thread, changes) : thread;
      refused.current.delete(threadId);
      // Against what was sent, not against the older copy: what this save
      // removed and the server kept is news to this page.
      if (news) accept(syncedCopy(thread), saved, matterChanges);
      change(threadId, (item) => (item.syncPending === false ? item : { ...item, syncPending: false }));
      onSyncChanged();
      if (saved.kept_for_hold) onNotice(HELD_CHAT_NOTICE);
      if (find(threadId)?.pendingMatterId !== undefined) void syncThreadMatter(threadId, true);
      return saved;
    } catch (error) {
      saveFailed(threadId, error);
      return null;
    }
  }, [accept, change, saveFailed]);

  /** Saves a chat as it is now. Saves of one chat follow one another, and
   * those asked for while one is on its way become a single save after it. */
  const persistThread = useCallback((thread: ChatThread): Promise<ChatThread | null> => {
    if (!latest.current.enabled || latest.current.isBlank(thread)) return Promise.resolve(null);
    const start = () => {
      const running = send(thread.id).finally(() => {
        if (lanes.current.get(thread.id)?.running === running) lanes.current.delete(thread.id);
      });
      lanes.current.set(thread.id, { running, waiting: null });
      return running;
    };
    const lane = lanes.current.get(thread.id);
    if (!lane) return start();
    lane.waiting ??= lane.running.then(start);
    return lane.waiting;
  }, [send]);

  /** Looks at one chat on the server and takes in what happened to it. */
  const refreshThread = useCallback(async (threadId: string): Promise<ThreadLookup> => {
    const { persona, ledgerRef, matterChangeCount } = latest.current;
    const ledger = ledgerRef.current;
    const moment = ledger.moment();
    const matterChanges = matterChangeCount(threadId);
    try {
      const server = await loadChatThread(persona, threadId);
      if (ledgerRef.current !== ledger || ledger.isNewerThan(threadId, moment)) return "found";
      if (find(threadId)) accept(ledger.copyOf(threadId), server, matterChanges);
      else latest.current.setThreads((threads) => [...threads, received(server)]);
      return "found";
    } catch (error) {
      return wasDeleted(error) ? "gone" : "unreachable";
    }
    // `received` records the copy and puts it in the app's form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accept]);

  const received = (server: ChatThread): ChatThread => {
    const thread = latest.current.normalize(server);
    latest.current.ledgerRef.current.record(thread);
    return { ...thread, syncPending: false };
  };

  /** Brings one chat up to date before something is added to it. A chat the
   * server never had needs no look, and a slow answer is not waited for. */
  const catchUp = useCallback(async (threadId: string): Promise<ThreadLookup> => {
    if (!latest.current.ledgerRef.current.copyOf(threadId)) return "found";
    const found = await Promise.race([refreshThread(threadId), afterDelay(CATCH_UP_LIMIT_MS)]);
    if (found === "gone") removeGone(threadId);
    return found;
  }, [refreshThread, removeGone]);

  /** Takes in the whole list of the person's chats. `moment` is the ledger's
   * when the list was asked for: what is newer than that is not touched. */
  const applyList = useCallback((serverThreads: ChatThread[], moment: number) => {
    const { persona, ledgerRef, threadsRef, setThreads, matterChangeCount } = latest.current;
    const ledger = ledgerRef.current;
    const listed = new Set(serverThreads.map((thread) => thread.id));
    const deleted = ledger
      .ids()
      .filter((id) => !listed.has(id) && !ledger.isNewerThan(id, moment) && !lanes.current.has(id));
    const arriving: ChatThread[] = [];
    for (const server of serverThreads) {
      if (server.owner_user_id && server.owner_user_id !== persona) continue;
      if (ledger.isNewerThan(server.id, moment)) continue;
      if (find(server.id)) accept(ledger.copyOf(server.id), server, matterChangeCount(server.id));
      else arriving.push(received(server));
    }
    // The server's order first, then what only this browser has.
    const position = new Map(serverThreads.map((thread, index) => [thread.id, index]));
    const place = (thread: ChatThread) => position.get(thread.id) ?? serverThreads.length;
    setThreads(() => [...threadsRef.current, ...arriving].sort((a, b) => place(a) - place(b)));
    deleted.forEach(removeGone);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accept, removeGone]);

  /** Sends what is still waiting. `everything` also tries what was refused. */
  const sendWaiting = useCallback(async (everything: boolean) => {
    const { threadsRef, ledgerRef, isBlank, isSending } = latest.current;
    const waiting = threadsRef.current.filter((thread) => {
      if (isBlank(thread) || isSending(thread.id)) return false;
      if (!everything && refused.current.has(thread.id)) return false;
      return thread.syncPending || hasChanges(changesSince(ledgerRef.current.copyOf(thread.id), thread));
    });
    await Promise.all(waiting.map((thread) => persistThread(thread)));
  }, [persistThread]);

  const refreshAll = useCallback(async () => {
    const { persona, ledgerRef } = latest.current;
    const ledger = ledgerRef.current;
    const moment = ledger.moment();
    const threads = await listChatThreads(persona);
    if (ledgerRef.current === ledger) applyList(threads, moment);
  }, [applyList]);

  const lastCheckIn = useRef(0);
  /** The person came back to this page: send what waits, and see what changed. */
  const checkIn = useCallback(async () => {
    const { persona, ledgerRef, activeIdRef, isSending } = latest.current;
    if (Date.now() - lastCheckIn.current < CHECK_IN_INTERVAL_MS) return;
    lastCheckIn.current = Date.now();
    void sendWaiting(false);
    const openId = activeIdRef.current;
    if (!isSending(openId)) void catchUp(openId);
    const ledger = ledgerRef.current;
    const sessions = await listChatSessions(persona).catch(() => null);
    if (sessions && ledgerRef.current === ledger && listDiffers(ledger, sessions)) await refreshAll().catch(() => undefined);
  }, [catchUp, refreshAll, sendWaiting]);

  const listens = options.enabled && options.ready;
  useEffect(() => {
    if (!listens) return;
    const whenLookedAt = () => {
      if (document.visibilityState === "visible") void checkIn();
    };
    const whenOnline = () => void sendWaiting(false);
    const timer = window.setInterval(() => {
      if (latest.current.threadsRef.current.some((thread) => thread.syncPending)) void sendWaiting(false);
    }, RETRY_INTERVAL_MS);
    window.addEventListener("focus", whenLookedAt);
    document.addEventListener("visibilitychange", whenLookedAt);
    window.addEventListener("online", whenOnline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", whenLookedAt);
      document.removeEventListener("visibilitychange", whenLookedAt);
      window.removeEventListener("online", whenOnline);
    };
  }, [checkIn, listens, sendWaiting]);

  return { persistThread, refreshThread, catchUp, applyList, sendWaiting };
}

/** Sends only what changed when the messages did not, else the whole chat. */
function store(persona: string, thread: ChatThread, changes: ChatThreadChanges): Promise<SavedChatThread> {
  const separate = changes.details.every(isSeparateDetail);
  if (hasMessageChanges(changes) || !separate) return saveChatThread(persona, thread, { changes });
  const details = Object.fromEntries(changes.details.map((name) => [name, thread[name] ?? null])) as ChatThreadDetails;
  return changeChatThreadDetails(persona, thread.id, details);
}

function isSeparateDetail(name: ChatThreadDetail): boolean {
  return (SEPARATE_THREAD_DETAILS as readonly string[]).includes(name);
}

function wasDeleted(error: unknown): boolean {
  return error instanceof ChatRequestError && (error.status === 404 || error.status === 410);
}

/** A refusal that trying again will not change, unlike an outage or a limit. */
function isLastingRefusal(status: number | undefined): boolean {
  return status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

function listDiffers(ledger: SyncLedger, sessions: ChatSession[]): boolean {
  if (!Array.isArray(sessions)) return false;
  const known = new Set(ledger.ids());
  return (
    sessions.length !== known.size ||
    sessions.some((session) => ledger.copyOf(session.id)?.updatedAt !== session.updated_at)
  );
}

/** What was written in a deleted chat and never sent, as a chat of its own.
 * Null when there is nothing of the person's to keep. */
function rescuedChat(thread: ChatThread, base: SyncedCopy | null, newId: (prefix: string) => string): ChatThread | null {
  const kept = unsentMessages(base, thread).filter((message) => message.status !== "pending");
  if (!kept.some((message) => message.role === "user")) return null;
  const last = kept[kept.length - 1];
  const unanswered: ChatMessage[] =
    last.role === "user"
      ? [{ id: newId("msg"), role: "assistant", content: NOT_ANSWERED, createdAt: last.createdAt, createdAtIso: last.createdAtIso, status: "error" }]
      : [];
  return {
    ...thread,
    id: newId("local"),
    pinned: false,
    archived: false,
    matter_id: null,
    pendingMatterId: thread.pendingMatterId ?? thread.matter_id ?? undefined,
    last_read_message_id: null,
    syncPending: true,
    messages: [...kept, ...unanswered],
  };
}

function afterDelay(delayMs: number): Promise<ThreadLookup> {
  return new Promise((resolve) => window.setTimeout(() => resolve("unreachable"), delayMs));
}
