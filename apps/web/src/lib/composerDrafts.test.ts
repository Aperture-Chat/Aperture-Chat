import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  NEW_CHAT,
  changeComposer,
  clearComposerDrafts,
  composerSlot,
  forgetDeletedChats,
  ahead,
  forgetOtherPeople,
  hasComposer,
  moveComposer,
  returnHeldRequest,
  subscribeComposer,
  type ComposerDraft,
  type PendingAttachment,
} from "./composerDrafts";

const JANE = "user-jane";
const CASEY = "user-casey";

const uploaded = (id: string, name: string): PendingAttachment => ({
  id, name, size: "2 KB", kind: "PDF", localId: `local-${id}`, uploadStatus: "ready",
});
const onDisk = (name: string): PendingAttachment => ({
  name, size: "2 KB", kind: "Text", localId: `local-${name}`, uploadStatus: "ready", file: new File(["words"], name),
});

function put(user: string, chat: string, change: Partial<ComposerDraft>) {
  const slot = composerSlot(user, chat);
  changeComposer(slot, () => change);
  return slot;
}
const read = (user: string, chat: string) => composerSlot(user, chat).value;

/** The storage this page really uses; `Storage.prototype` is not always it. */
const storageMethods = () => Object.getPrototypeOf(window.sessionStorage) as Storage;
function refuse(method: "getItem" | "setItem") {
  return vi.spyOn(storageMethods(), method).mockImplementation(() => { throw new DOMException("refused", "QuotaExceededError"); });
}

/** The page goes away and comes back: memory is gone, this tab's storage stays. */
async function reload() {
  window.dispatchEvent(new Event("pagehide"));
  vi.resetModules();
  return import("./composerDrafts");
}

beforeEach(() => {
  window.sessionStorage.clear();
  clearComposerDrafts(JANE);
  clearComposerDrafts(CASEY);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("an unsent message belongs to its chat", () => {
  test("what is typed and picked in one chat never shows in another", () => {
    put(JANE, "chat-b", { text: "Confidential words for client B", attachments: [onDisk("b.txt")], knowledgeBaseId: "kb-b", toolIds: ["tool-b"], agentId: "agent-b" });
    expect(read(JANE, "chat-a")).toMatchObject({ text: "", attachments: [], knowledgeBaseId: null, toolIds: [], agentId: null });
    expect(read(JANE, NEW_CHAT)).toMatchObject({ text: "", attachments: [] });
    expect(read(JANE, "chat-b")).toMatchObject({ text: "Confidential words for client B", knowledgeBaseId: "kb-b" });
  });

  test("starts with nothing open, running, or wrong", () => {
    expect(read(JANE, "chat-a")).toMatchObject({
      link: { open: false }, uploading: false, improving: false, uploadError: null, improveError: null, dictationError: null, held: null,
    });
  });

  test("work still running when the person moves on finishes in the chat it began in", () => {
    const began = put(JANE, "chat-a", { attachments: [{ ...onDisk("a.pdf"), uploadStatus: "uploading" }] });
    composerSlot(JANE, "chat-b");
    changeComposer(began, (draft) => ({ attachments: draft.attachments.map((file) => ({ ...file, uploadStatus: "ready" as const })) }));
    expect(read(JANE, "chat-a").attachments[0].uploadStatus).toBe("ready");
    expect(read(JANE, "chat-b").attachments).toEqual([]);
  });

  test("once the new chat's first message is sent, what is left moves with it and the next new chat is empty", () => {
    const began = put(JANE, NEW_CHAT, { text: "Typed while the first was being sent" });
    moveComposer(began, "chat-1");
    expect(read(JANE, "chat-1").text).toBe("Typed while the first was being sent");
    expect(read(JANE, NEW_CHAT).text).toBe("");
    // A file that was on its way still finds the chat it was added to.
    changeComposer(began, () => ({ attachments: [uploaded("f1", "late.pdf")] }));
    expect(read(JANE, "chat-1").attachments).toHaveLength(1);
    expect(read(JANE, NEW_CHAT).attachments).toEqual([]);
  });

  test("a composer on screen hears about every change, and about being replaced", () => {
    const listener = vi.fn();
    const stop = subscribeComposer(listener);
    const slot = put(JANE, "chat-a", { text: "One" });
    const before = read(JANE, "chat-a");
    moveComposer(slot, "chat-z");
    expect(listener).toHaveBeenCalledTimes(2);
    expect(read(JANE, "chat-a")).not.toBe(before);
    stop();
    changeComposer(slot, () => ({ text: "Two" }));
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test("setting what is already set tells nobody", () => {
    const slot = put(JANE, "chat-a", { text: "One" });
    const listener = vi.fn();
    const stop = subscribeComposer(listener);
    changeComposer(slot, () => ({ text: "One", uploading: false }));
    expect(listener).not.toHaveBeenCalled();
    stop();
  });
});

describe("after a reload", () => {
  test("the words, uploaded files, and choices of every chat come back", async () => {
    put(JANE, "chat-a", {
      text: "Half a question",
      attachments: [uploaded("f1", "lease.pdf")],
      fetchUrls: ["https://example.com/a"],
      toolIds: ["tool-1"],
      automationIds: ["auto-1"],
      tools: { Web: false, Knowledge: true },
      knowledgeBaseId: "kb-1",
      agentId: "agent-1",
    });
    put(JANE, NEW_CHAT, { text: "Not started yet" });

    const after = await reload();

    expect(after.composerSlot(JANE, "chat-a").value).toMatchObject({
      text: "Half a question",
      attachments: [expect.objectContaining({ id: "f1", name: "lease.pdf", uploadStatus: "ready" })],
      fetchUrls: ["https://example.com/a"],
      toolIds: ["tool-1"],
      automationIds: ["auto-1"],
      tools: { Web: false, Knowledge: true },
      knowledgeBaseId: "kb-1",
      agentId: "agent-1",
      uploadError: null,
    });
    expect(after.composerSlot(JANE, NEW_CHAT).value.text).toBe("Not started yet");
    expect(after.composerSlot(CASEY, "chat-a").value.text).toBe("");
  });

  test("a file that was still only on this computer is named, so it can be attached again", async () => {
    put(JANE, "chat-a", { text: "Read these", attachments: [onDisk("note.txt")] });
    put(JANE, "chat-b", { attachments: [onDisk("a.txt"), { ...uploaded("", "b.pdf"), id: undefined, uploadStatus: "uploading" }] });
    const after = await reload();
    const one = after.composerSlot(JANE, "chat-a").value;
    expect(one.attachments).toEqual([]);
    expect(one.uploadError).toBe("note.txt was not kept when the page reloaded. Attach it again.");
    expect(after.composerSlot(JANE, "chat-b").value.uploadError).toBe(
      "a.txt and b.pdf were not kept when the page reloaded. Attach them again.",
    );
  });

  test("a request held for Drafts or chat comes back as an unsent message", async () => {
    put(JANE, "chat-a", {
      text: "And another thought",
      held: {
        id: "h1", kind: "document", text: "Write a memo", quotes: [], attachments: [uploaded("f1", "facts.pdf")],
        composerTools: { Knowledge: false, Web: true, Agent: false }, knowledgeBaseId: null,
        createdAtIso: "2026-01-01T00:00:00Z", phase: "choosing", error: null,
      },
    });
    const after = await reload();
    expect(after.composerSlot(JANE, "chat-a").value).toMatchObject({
      text: "Write a memo\n\nAnd another thought",
      held: null,
      attachments: [expect.objectContaining({ id: "f1" })],
    });
  });

  test("a sent message does not come back, even when the reload follows at once", async () => {
    vi.useFakeTimers();
    const slot = put(JANE, "chat-a", { text: "Send this" });
    vi.runAllTimers();
    changeComposer(slot, () => ({ text: "" }));
    vi.resetModules();
    const after = await import("./composerDrafts");
    expect(after.composerSlot(JANE, "chat-a").value.text).toBe("");
  });

  test("a message too long for this tab's storage stays on screen and never comes back cut short", async () => {
    const slot = put(JANE, "chat-a", { text: "short" });
    window.dispatchEvent(new Event("pagehide"));
    changeComposer(slot, () => ({ text: "x".repeat(600_000) }));
    expect(read(JANE, "chat-a").text).toHaveLength(600_000);
    const after = await reload();
    expect(after.composerSlot(JANE, "chat-a").value.text).toBe("");
  });

  test("a full or refused storage never stops the typing", () => {
    const refused = refuse("setItem");
    const slot = put(JANE, "chat-a", { text: "Still here" });
    window.dispatchEvent(new Event("pagehide"));
    expect(refused).toHaveBeenCalled();
    expect(slot.value.text).toBe("Still here");
  });

  test("a damaged copy starts an empty message", async () => {
    put(JANE, "chat-a", { text: "ok" });
    window.dispatchEvent(new Event("pagehide"));
    const [key] = Object.keys(window.sessionStorage);
    for (const damaged of ["{not json", "null", "[]", '{"text":7,"attachments":[{"name":1}, null],"toolIds":"x","tools":"no","queued":[{"id":1}]}']) {
      window.sessionStorage.setItem(key, damaged);
      vi.resetModules();
      const after = await import("./composerDrafts");
      expect(after.composerSlot(JANE, "chat-a").value).toMatchObject({ text: "", attachments: [], toolIds: [], tools: {}, queued: [] });
    }
  });
});

describe("nothing passes between people on one browser", () => {
  test("signing out removes that person's unsent messages from memory and storage, and only theirs", async () => {
    put(JANE, "chat-a", { text: "Jane's words" });
    put(`${JANE}:2`, "chat-a", { text: "Someone with a similar id" });
    window.dispatchEvent(new Event("pagehide"));

    clearComposerDrafts(JANE);

    expect(read(JANE, "chat-a").text).toBe("");
    expect(JSON.stringify({ ...window.sessionStorage })).not.toContain("Jane's words");
    expect(read(`${JANE}:2`, "chat-a").text).toBe("Someone with a similar id");
    clearComposerDrafts(`${JANE}:2`);
  });

  test("a copy waiting to be written is not written after signing out", () => {
    vi.useFakeTimers();
    put(JANE, "chat-a", { text: "Jane's words" });
    clearComposerDrafts(JANE);
    vi.runAllTimers();
    window.dispatchEvent(new Event("pagehide"));
    expect({ ...window.sessionStorage }).toEqual({});
  });

  test("an upload that finishes after signing out leaves nothing behind", () => {
    const began = put(JANE, "chat-a", { text: "x" });
    clearComposerDrafts(JANE);
    changeComposer(began, () => ({ attachments: [uploaded("f1", "late.pdf")] }));
    moveComposer(began, "chat-b");
    expect(read(JANE, "chat-a").attachments).toEqual([]);
    expect(read(JANE, "chat-b").attachments).toEqual([]);
  });

  test("another person signing in clears what the last one left, in memory and from before a reload", async () => {
    put(CASEY, "chat-c", { text: "Casey's words" });
    const after = await reload();
    after.changeComposer(after.composerSlot("user-sam", "chat-s"), () => ({ text: "Sam's words" }));
    after.changeComposer(after.composerSlot(JANE, "chat-a"), () => ({ text: "Jane's words" }));
    after.forgetOtherPeople(JANE);
    window.dispatchEvent(new Event("pagehide"));
    const stored = JSON.stringify({ ...window.sessionStorage });
    expect(stored).not.toContain("Casey's words");
    expect(stored).not.toContain("Sam's words");
    expect(after.composerSlot("user-sam", "chat-s").value.text).toBe("");
    expect(after.composerSlot(JANE, "chat-a").value.text).toBe("Jane's words");
  });
});

describe("a deleted chat", () => {
  test("takes its unsent message with it, and the others keep theirs", () => {
    put(JANE, "chat-gone", { text: "Gone" });
    put(JANE, "chat-kept", { text: "Kept" });
    put(JANE, NEW_CHAT, { text: "New" });
    put(CASEY, "chat-gone", { text: "Casey's" });
    window.dispatchEvent(new Event("pagehide"));
    forgetDeletedChats(JANE, ["chat-gone"]);
    expect(read(JANE, "chat-gone").text).toBe("");
    expect(read(JANE, "chat-kept").text).toBe("Kept");
    expect(read(JANE, NEW_CHAT).text).toBe("New");
    expect(read(CASEY, "chat-gone").text).toBe("Casey's");
    expect(JSON.stringify({ ...window.sessionStorage })).not.toContain("Gone");
  });
});

describe("a request held for Drafts or chat", () => {
  test("goes back into its own chat's message, ahead of anything typed since", () => {
    const slot = put(JANE, "chat-a", {
      text: "Later words",
      attachments: [uploaded("f2", "later.pdf")],
      held: {
        id: "h1", kind: "document", text: "Write a memo", quotes: [], attachments: [uploaded("f1", "facts.pdf")],
        composerTools: { Knowledge: false, Web: true, Agent: false }, knowledgeBaseId: null,
        createdAtIso: "2026-01-01T00:00:00Z", phase: "choosing", error: null,
      },
    });
    returnHeldRequest(slot);
    expect(slot.value).toMatchObject({ text: "Write a memo\n\nLater words", held: null });
    expect(slot.value.attachments.map((file) => file.name)).toEqual(["facts.pdf", "later.pdf"]);
    returnHeldRequest(slot);
    expect(slot.value.text).toBe("Write a memo\n\nLater words");
  });
});

const KEY = `aperture-unsent-message:${JANE}/chat-a`;
const quote = { id: "q", text: "The rent is due monthly." };
const waitingMessage = { id: "w", text: "Next question", quotes: [], attachments: [], toolIds: [], runtime: {} };

describe("what comes back after a reload", () => {
  test.each<[string, Partial<ComposerDraft>]>([
    ["a quoted passage", { quotes: [quote] }],
    ["a link", { fetchUrls: ["https://example.com/a"] }],
    ["a message waiting its turn", { queued: [waitingMessage] }],
    ["an automation", { automationIds: ["auto-1"] }],
    ["a file", { attachments: [uploaded("f1", "lease.pdf")] }],
  ])("%s is kept on its own, without writing at every change", async (_name, change) => {
    const written = vi.spyOn(storageMethods(), "setItem");
    put(JANE, "chat-a", change);
    expect(written).not.toHaveBeenCalled();
    const { composerSlot: slotAfter } = await reload();
    expect(slotAfter(JANE, "chat-a").value).toMatchObject(change);
  });

  test("damaged pieces are left out and the sound ones stay", async () => {
    const file = uploaded("f1", "lease.pdf");
    window.sessionStorage.setItem(KEY, JSON.stringify({
      text: 7, agentId: 7, toolIds: ["tool-a", 7, null], tools: { Web: false, Agent: "yes" },
      quotes: [quote, { id: "no-text" }, { text: "no id" }, null, "words"],
      attachments: [file, { ...file, localId: undefined }, { ...file, id: 7 }, { ...file, name: 7 }],
      queued: [waitingMessage, { ...waitingMessage, runtime: null }, { ...waitingMessage, quotes: "none" }, { ...waitingMessage, text: 7 }],
    }));
    const { composerSlot: slotAfter } = await reload();
    const { value } = slotAfter(JANE, "chat-a");
    expect(value).toMatchObject({ text: "", agentId: null, toolIds: ["tool-a"], quotes: [quote], attachments: [file], queued: [waitingMessage] });
    expect(value.tools).toEqual({ Web: false });
  });

  test("a file still on its way to the server is named as lost, with every other one", async () => {
    put(JANE, "chat-a", { attachments: [
      { ...uploaded("f1", "one.pdf"), uploadStatus: "uploading" }, { ...uploaded("f2", "two.pdf"), file: new File(["w"], "two.pdf") }, onDisk("three.txt"), uploaded("f4", "kept.pdf"),
    ] });
    const { composerSlot: slotAfter } = await reload();
    const { value } = slotAfter(JANE, "chat-a");
    expect(value.attachments.map((file) => file.name)).toEqual(["kept.pdf"]);
    expect(value.uploadError).toBe("one.pdf, two.pdf and three.txt were not kept when the page reloaded. Attach them again.");
  });

  test("words that no longer fit do not leave older words behind", async () => {
    put(JANE, "chat-a", { text: "Older words" });
    window.dispatchEvent(new Event("pagehide"));
    expect(window.sessionStorage.getItem(KEY)).toContain("Older words");
    refuse("setItem");
    put(JANE, "chat-a", { text: "Newer words" });
    window.dispatchEvent(new Event("pagehide"));
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
  });
});

describe("which chat a message is in", () => {
  test("every message has a number of its own, and a chat is asked for only once", () => {
    const ids = ["chat-a", "chat-b", "chat-c"].map((chat) => composerSlot(JANE, chat).id);
    expect(new Set(ids).size).toBe(3);
    expect(composerSlot(JANE, "chat-a").id).toBe(ids[0]);
  });

  test("a chat has none until something asks for it, also when storage refuses", () => {
    expect(hasComposer(JANE, "chat-new")).toBe(false);
    refuse("getItem");
    expect(hasComposer(JANE, "chat-new")).toBe(false);
    composerSlot(JANE, "chat-new");
    expect(hasComposer(JANE, "chat-new")).toBe(true);
  });

  test("a message cleared at sign-out cannot be moved into a chat afterwards", () => {
    const left = put(JANE, NEW_CHAT, { text: "Confidential" });
    clearComposerDrafts(JANE);
    moveComposer(left, "chat-a");
    expect(hasComposer(JANE, "chat-a")).toBe(false);
  });
});

test.each([
  ["first", "typed", "first\n\ntyped"],
  ["first", "  ", "first"],
  ["", "typed", "typed"],
  ["", "", ""],
])("words put back ahead of others: %j before %j", (first, typed, both) => {
  const now = { ...read(JANE, "chat-a"), text: typed };
  expect(ahead({ text: first, quotes: [], attachments: [] }, now).text).toBe(both);
});
