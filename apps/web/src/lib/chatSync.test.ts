import { describe, expect, test } from "vitest";
import {
  adoptUnsent,
  changesSince,
  createSyncLedger,
  hasChanges,
  mergeThread,
  restoredCopy,
  syncedCopy,
  unsentMessages,
  withUnsentRecord,
} from "./chatSync";
import type { ChatMessage, ChatThread } from "./types";

/* One chat open in several pages: what each page knows, what it changed, and
 * what it may drop. Synthetic data only. */

function message(id: string, patch: Partial<ChatMessage> = {}): ChatMessage {
  return { id, role: id.startsWith("a") ? "assistant" : "user", content: id, createdAt: "9:00 AM", status: "ok", ...patch };
}

function chat(ids: Array<string | ChatMessage>, patch: Partial<ChatThread> = {}): ChatThread {
  return {
    id: "thread-1",
    tenant_id: "tenant-example",
    owner_user_id: "user-1",
    title: "Lease question",
    model_id: "text-model",
    group_id: "group-1",
    pinned: false,
    archived: false,
    folder_id: null,
    used_agent: false,
    updated_at: "9:00 AM",
    messages: ids.map((item) => (typeof item === "string" ? message(item) : item)),
    ...patch,
  };
}

const ids = (thread: ChatThread) => thread.messages.map((item) => item.id);

/** The chat with some messages, keeping the ones already in it as they are. */
const withMessages = (thread: ChatThread, next: Array<string | ChatMessage>): ChatThread => ({
  ...thread,
  messages: next.map((item) =>
    typeof item === "string" ? (thread.messages.find((known) => known.id === item) ?? message(item)) : item,
  ),
});

describe("what this page changed", () => {
  test("nothing, right after the server's copy arrives", () => {
    const server = chat(["q1", "a1"]);
    expect(hasChanges(changesSince(syncedCopy(server), server))).toBe(false);
  });

  test("added, rewritten, and removed messages are each named", () => {
    const server = chat(["q1", "a1", "q2"]);
    const local = withMessages(server, ["q1", message("a1", { content: "edited" }), "q3"]);
    expect(changesSince(syncedCopy(server), local)).toEqual({
      messages: { a1: "changed", q2: "removed", q3: "added" },
      details: [],
    });
  });

  test("a pin or folder change carries no messages", () => {
    const server = chat(["q1"]);
    expect(changesSince(syncedCopy(server), { ...server, pinned: true, folder_id: "folder-1" })).toEqual({
      messages: {},
      details: ["pinned", "folder_id"],
    });
  });

  test("a missing field and an empty one are the same", () => {
    const server = chat([], { agent_id: null });
    expect(hasChanges(changesSince(syncedCopy(server), chat([], { folder_id: undefined })))).toBe(false);
  });

  test("everything in a chat the server never confirmed", () => {
    const changes = changesSince(null, chat(["q1", "a1"]));
    expect(changes.messages).toEqual({ q1: "added", a1: "added" });
    expect(changes.details).toContain("title");
  });
});

describe("taking in the server's copy", () => {
  const known = chat(["q1", "a1"]);

  test("messages added elsewhere arrive and this page's unsent ones stay", () => {
    const local = withMessages(known, ["q1", "a1", "q3"]);
    const merged = mergeThread(syncedCopy(known), local, chat(["q1", "a1", "q2", "a2"]));
    expect(ids(merged)).toEqual(["q1", "a1", "q2", "a2", "q3"]);
  });

  test("messages removed elsewhere go, and ones removed here do not come back", () => {
    const base = chat(["q1", "a1", "q2", "a2"]);
    const local = withMessages(base, ["q1", "a1", "q2b"]);
    expect(ids(mergeThread(syncedCopy(base), local, base))).toEqual(["q1", "a1", "q2b"]);
    expect(ids(mergeThread(syncedCopy(base), base, chat(["q1", "a1"])))).toEqual(["q1", "a1"]);
  });

  test("a message rewritten here is kept until it is sent; otherwise the server's text shows", () => {
    const local = withMessages(known, ["q1", message("a1", { content: "edited here" })]);
    const server = chat([message("q1", { content: "concealed" }), message("a1", { content: "edited there" })]);
    expect(mergeThread(syncedCopy(known), local, server).messages.map((item) => item.content)).toEqual([
      "concealed",
      "edited here",
    ]);
  });

  test("a name given elsewhere arrives without undoing a pin made here", () => {
    const merged = mergeThread(syncedCopy(known), { ...known, pinned: true }, chat(["q1", "a1"], { title: "Renamed" }));
    expect([merged.title, merged.pinned]).toEqual(["Renamed", true]);
  });

  test("a reply being written here is not replaced by an older copy of it", () => {
    const writing = message("a2", { content: "half a rep", status: "pending" });
    const local = withMessages(known, ["q1", "a1", writing]);
    const server = chat(["q1", "a1", message("a2", { content: "", status: "pending" })]);
    expect(mergeThread(syncedCopy(server), local, server).messages[2]).toBe(writing);
  });

  test("the read position never moves back", () => {
    const merged = mergeThread(syncedCopy(known), { ...known, last_read_message_id: "a1" }, chat(["q1", "a1"]));
    expect(merged.last_read_message_id).toBe("a1");
  });

  test("the matter just chosen here is kept, and what belongs to the server comes from the server", () => {
    const local = { ...known, pendingMatterId: "matter-b", matterError: "Refused." };
    const merged = mergeThread(syncedCopy(known), local, chat(["q1", "a1"], { matter_id: "matter-a" }));
    expect([merged.pendingMatterId, merged.matterError, merged.matter_id]).toEqual(["matter-b", "Refused.", "matter-a"]);
  });

  test("a chat on legal hold shows again what an edit tried to replace", () => {
    const sent = chat(["q1", "a1", "q2b"]);
    const kept = chat(["q1", "a1", "q2", "a2", "q2b"]);
    expect(ids(mergeThread(syncedCopy(sent), sent, kept))).toEqual(["q1", "a1", "q2", "a2", "q2b"]);
  });
});

describe("after a reload", () => {
  const reload = (thread: ChatThread) => JSON.parse(JSON.stringify(thread)) as ChatThread;

  test("unsent work is still known as unsent, and deletions elsewhere are still followed", () => {
    const server = chat(["q1", "a1", "q2", "a2"]);
    const local = { ...withMessages(server, ["q1", "a1", "q3"]), pinned: true, syncPending: true };
    const stored = reload(withUnsentRecord(syncedCopy(server), local));
    const base = restoredCopy(stored);

    expect(changesSince(base, stored)).toEqual({
      messages: { q3: "added", q2: "removed", a2: "removed" },
      details: ["pinned"],
    });
    expect(ids(mergeThread(base, stored, chat(["q1"])))).toEqual(["q1", "q3"]);
  });

  test("a rewritten message is still this page's to send", () => {
    const server = chat(["q1", "a1"]);
    const local = withMessages(server, ["q1", message("a1", { content: "edited" })]);
    const stored = reload(withUnsentRecord(syncedCopy(server), local));
    expect(changesSince(restoredCopy(stored), stored).messages).toEqual({ a1: "changed" });
  });

  test("a chat whose every change was confirmed carries no record", () => {
    const server = { ...chat(["q1"]), syncPending: false };
    const stored = withUnsentRecord(syncedCopy(server), server);
    expect(stored.unsent).toBeUndefined();
    expect(hasChanges(changesSince(restoredCopy(stored), stored))).toBe(false);
  });

  test.each([undefined, true])("a chat the server never confirmed (syncPending %s) is not taken for a known one", (syncPending) => {
    expect(restoredCopy(chat(["q1"], { syncPending }))).toBeNull();
  });
});

describe("a chat deleted elsewhere", () => {
  test("leaves only what was never sent", () => {
    const server = chat(["q1", "a1"]);
    expect(unsentMessages(syncedCopy(server), withMessages(server, ["q1", "a1", "q2"])).map((item) => item.id)).toEqual(["q2"]);
    expect(unsentMessages(syncedCopy(server), server)).toEqual([]);
  });

  test("a chat with no record of the server's copy has nothing known to be unsent", () => {
    expect(unsentMessages(null, chat(["q1"]))).toEqual([]);
  });
});

describe("two tabs of one browser", () => {
  test("a tab keeps what another tab could not send", () => {
    const mine = chat(["q1", "a1"]);
    const theirs = withUnsentRecord(syncedCopy(mine), { ...withMessages(mine, ["q1", "a1", "q2"]), syncPending: true });
    const [adopted] = adoptUnsent([mine], [theirs]);
    expect(ids(adopted)).toEqual(["q1", "a1", "q2"]);
    expect(adopted.syncPending).toBe(true);
  });

  test("a chat only the other tab has is kept when it could not be sent, and nothing else is copied", () => {
    const unsentChat = { ...chat(["q9"], { id: "thread-9" }), syncPending: true };
    const sentChat = { ...chat(["q8"], { id: "thread-8" }), syncPending: false };
    const mine = [chat(["q1"])];
    expect(adoptUnsent(mine, [unsentChat, sentChat]).map((item) => item.id)).toEqual(["thread-9", "thread-1"]);
    expect(adoptUnsent(mine, [sentChat])).toBe(mine);
    const again = adoptUnsent(mine, [unsentChat]);
    expect(adoptUnsent(again, [unsentChat])).toBe(again);
  });
});

test("a reply another tab is still writing is left to that tab", () => {
  const mine = chat(["q1"]);
  const theirs = withUnsentRecord(syncedCopy(mine), {
    ...withMessages(mine, ["q1", "q2", message("a2", { status: "pending" })]),
    syncPending: true,
  });
  expect(ids(adoptUnsent([mine], [theirs])[0])).toEqual(["q1", "q2"]);
});

test("a name the server gives a chat is remembered, but never invents a chat", () => {
  const ledger = createSyncLedger();
  const named = { title: "Lease renewal", updatedAt: "t2" };
  ledger.amend("thread-1", named);
  expect(ledger.copyOf("thread-1")).toBeNull();
  ledger.record(chat(["q1"]));
  ledger.amend("thread-1", named);
  expect(ledger.copyOf("thread-1")?.details.get("title")).toBe("Lease renewal");
  expect(ledger.copyOf("thread-1")?.updatedAt).toBe("t2");
  expect(ledger.copyOf("thread-1")?.messages.size).toBe(1);
});

test("the ledger says whether a copy arrived after a request was made", () => {
  const ledger = createSyncLedger();
  const before = ledger.moment();
  ledger.record(chat(["q1"]));
  expect(ledger.isNewerThan("thread-1", before)).toBe(true);
  expect(ledger.isNewerThan("thread-1", ledger.moment())).toBe(false);
  expect(ledger.isNewerThan("unknown", before)).toBe(false);
  ledger.forget("thread-1");
  expect(ledger.copyOf("thread-1")).toBeNull();
});
