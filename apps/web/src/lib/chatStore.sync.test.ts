import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import * as api from "./api";
import { useChatStore } from "./chatStore";
import type { Automation, AutomationRunResult, BootstrapData, ChatMessage, ChatThread, ModelConfig } from "./types";

/* One person's chats in several tabs and browsers at once. A small stand-in
 * for the server keeps chats the way the API does; each `open()` is a page. */

const USER = "user-sync";
const STORAGE_KEY = `aperture-chats-v2-${USER}`;

function model(id: string, patch: Partial<ModelConfig> = {}): ModelConfig {
  return {
    id,
    name: id,
    provider_id: "openrouter",
    provider_name: "OpenRouter",
    upstream_model_id: id,
    platform_enabled: true,
    tenant_restricted: false,
    group_ids: ["group-1"],
    capabilities: { output_modalities: ["text"] },
    ...patch,
  } as ModelConfig;
}

const agent = model("agent-research", {
  name: "Research agent",
  is_custom: true,
  created_by: "user-admin",
  platform_enabled: false,
  group_ids: [],
  visibility: "tenant",
});

const data: BootstrapData = {
  ...sampleData,
  me: { ...sampleData.me, id: USER, role: "USER", group_ids: ["group-1"] },
  groups: [{ ...sampleData.groups[0], id: "group-1" }],
  providers: [{ ...sampleData.providers[0], id: "openrouter", connected: true }],
  models: [model("text-model"), agent],
};

function message(id: string, patch: Partial<ChatMessage> = {}): ChatMessage {
  return { id, role: id.startsWith("a") ? "assistant" : "user", content: `text of ${id}`, createdAt: "9:00 AM", status: "ok", ...patch };
}

function chat(id: string, messages: Array<string | ChatMessage>, patch: Partial<ChatThread> = {}): ChatThread {
  return {
    id,
    tenant_id: "tenant-example",
    owner_user_id: USER,
    title: `Chat ${id}`,
    model_id: "text-model",
    group_id: "group-1",
    pinned: false,
    archived: false,
    folder_id: null,
    used_agent: false,
    agent_id: null,
    updated_at: "t0",
    last_read_message_id: null,
    messages: messages.map((item) => (typeof item === "string" ? message(item) : item)),
    ...patch,
  };
}

const copyOf = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const refuse = (status?: number) => new api.ChatRequestError(status ? `Refused ${status}` : "No connection.", status);

/** What the API keeps, and what it was asked. */
function startServer(...chats: ChatThread[]) {
  const threads = new Map(chats.map((item) => [item.id, copyOf(item)]));
  const deleted = new Set<string>();
  const held = new Set<string>();
  const state = { online: true, saves: 0 };
  const read = (id: string) => {
    if (!state.online) throw refuse();
    if (deleted.has(id)) throw refuse(410);
    return threads.get(id);
  };
  const stored = (thread: ChatThread) => {
    state.saves += 1;
    thread.updated_at = `t${state.saves}`;
    threads.set(thread.id, copyOf(thread));
    return copyOf(thread);
  };
  const spies = {
    list: vi.spyOn(api, "listChatThreads").mockImplementation(async () => {
      read("");
      return copyOf([...threads.values()]);
    }),
    sessions: vi.spyOn(api, "listChatSessions").mockImplementation(async () => {
      read("");
      return copyOf([...threads.values()]);
    }),
    load: vi.spyOn(api, "loadChatThread").mockImplementation(async (_user, id) => {
      const found = read(id);
      if (!found) throw refuse(404);
      return copyOf(found);
    }),
    save: vi.spyOn(api, "saveChatThread").mockImplementation(async (_user, sent, options) => {
      const thread = copyOf(sent);
      const existing = read(thread.id);
      const changes = options?.changes?.messages ?? {};
      if (!existing) return stored({ ...thread, matter_id: null });
      const sentIds = new Set(thread.messages.map((item) => item.id));
      const isHeld = held.has(thread.id);
      const keep = existing.messages.filter((item) => sentIds.has(item.id) || isHeld || changes[item.id] !== "removed");
      const known = new Set(keep.map((item) => item.id));
      const details = Object.fromEntries((options?.changes?.details ?? []).map((name) => [name, thread[name]]));
      const saved = stored({
        ...existing,
        ...details,
        messages: [
          ...keep.map((item) => (changes[item.id] === "changed" ? thread.messages.find((one) => one.id === item.id)! : item)),
          ...thread.messages.filter((item) => !known.has(item.id) && changes[item.id] === "added"),
        ],
      });
      return { ...saved, kept_for_hold: isHeld && Object.values(changes).includes("removed") };
    }),
    details: vi.spyOn(api, "changeChatThreadDetails").mockImplementation(async (_user, id, details) => {
      const found = read(id);
      if (!found) throw refuse(404);
      return stored({ ...found, ...details });
    }),
    remove: vi.spyOn(api, "deleteChatThread").mockImplementation(async (_user, id) => {
      if (!threads.delete(id)) throw refuse(404);
      deleted.add(id);
      return undefined as never;
    }),
    matter: vi.spyOn(api, "changeResourceMatter").mockResolvedValue(undefined),
    reply: vi.spyOn(api, "sendChatStream").mockImplementation(async () => {
      if (!state.online) throw refuse();
      return { content: "The reply.", citations: [], memoryUsed: 0, memorySaved: [] };
    }),
  };
  vi.spyOn(api, "generateChatThreadTitle").mockRejectedValue(new Error("Naming is not part of this test."));
  vi.spyOn(api, "markChatThreadRead").mockResolvedValue({ thread_id: "", last_read_message_id: null });
  const contents = (id: string) => threads.get(id)?.messages.map((item) => item.content);
  return { threads, deleted, held, state, contents, ...spies };
}

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

/** One tab or browser. `storage: "own"` gives it nothing another page left. */
async function open(openChat?: string, workspace: BootstrapData = data) {
  const notices: string[] = [];
  const view = renderHook(() => useChatStore(USER, workspace, { onNotice: (text) => notices.push(text) }));
  await settle();
  if (openChat) act(() => view.result.current.selectThread(openChat));
  const shown = (id = view.result.current.activeId) =>
    view.result.current.threads.find((item) => item.id === id)?.messages.map((item) => item.content);
  return { notices, shown, store: () => view.result.current, close: () => view.unmount() };
}

/** The person comes back to the page after a while. */
async function lookAgain() {
  const now = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(now + 60_000);
  act(() => { window.dispatchEvent(new Event("focus")); });
  await settle();
}

const storedChats = () => JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]") as ChatThread[];

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ iso: "2026-07-03T02:30:00+00:00", unix: 1783045800, timezone: "UTC" })));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("one chat in two pages", () => {
  test("a message from a page that is behind deletes nothing, and its reply sees the whole chat", async () => {
    const server = startServer(chat("c1", ["q1", "a1"]));
    const first = await open("c1");
    const second = await open("c1");
    await act(async () => { first.store().sendMessage("From the first page"); });
    await settle();

    await act(async () => { second.store().sendMessage("From the second page"); });
    await settle();

    const whole = ["text of q1", "text of a1", "From the first page", "The reply.", "From the second page", "The reply."];
    expect(server.contents("c1")).toEqual(whole);
    expect(second.shown("c1")).toEqual(whole);
    const asked = server.reply.mock.calls[1][1].messages.map((item) => item.content);
    expect(asked).toEqual(whole.slice(0, 5));
  });

  test("coming back to a page shows what was added elsewhere, and what was renamed", async () => {
    const server = startServer(chat("c1", ["q1", "a1"]), chat("c2", ["q5"]));
    const page = await open("c1");
    server.threads.set("c1", chat("c1", ["q1", "a1", "q2", "a2"], { updated_at: "later" }));
    server.threads.set("c2", chat("c2", ["q5", "a5"], { title: "Renamed elsewhere", updated_at: "later" }));
    server.threads.set("c3", chat("c3", ["q6"], { updated_at: "later" }));
    await lookAgain();
    expect(page.shown("c1")).toHaveLength(4);
    expect(page.shown("c2")).toHaveLength(2);
    expect(page.store().threads.find((item) => item.id === "c2")?.title).toBe("Renamed elsewhere");
    expect(page.shown("c3")).toEqual(["text of q6"]);
  });

  test("looking again without news asks for no messages of the other chats", async () => {
    const server = startServer(chat("c1", ["q1"]), chat("c2", ["q5"]));
    await open("c1");
    await lookAgain();
    expect(server.load).toHaveBeenCalledTimes(1);
    expect(server.list).toHaveBeenCalledTimes(1);
  });

  test("pinning, filing, archiving, and choosing a model or agent never carry messages", async () => {
    const server = startServer(chat("c1", ["q1", "a1"]));
    const page = await open("c1");
    server.threads.set("c1", chat("c1", ["q1", "a1", "q2"]));
    await act(async () => { page.store().togglePin("c1"); });
    await act(async () => { page.store().moveThreadToFolder("c1", "folder-1"); });
    await act(async () => { page.store().setThreadAgent("c1", "agent-research"); });
    await settle();
    expect(server.save).not.toHaveBeenCalled();
    expect(server.details.mock.calls.map((call) => call[2])).toEqual([
      { pinned: true },
      { folder_id: "folder-1" },
      { agent_id: "agent-research" },
    ]);
    expect(server.threads.get("c1")).toMatchObject({ pinned: true, folder_id: "folder-1", agent_id: "agent-research" });
    expect(page.shown("c1")).toHaveLength(3);
  });

  test("filing brings a chat back from the archive, unless only its folder changed", async () => {
    startServer(chat("c1", ["q1"], { archived: true }), chat("c2", ["q2"], { archived: true }));
    const page = await open("c1");
    await act(async () => { page.store().moveThreadToFolder("c1", "folder-1"); });
    await act(async () => { page.store().moveThreadToFolder("c2", "folder-1", { keepArchived: true }); });
    // With everything archived the page also opened a blank chat of its own.
    const filed = page.store().threads.filter((item) => item.folder_id);
    expect(filed.map((item) => [item.id, item.folder_id, item.archived])).toEqual([
      ["c1", "folder-1", false],
      ["c2", "folder-1", true],
    ]);
  });

  test("an edit replaces what followed it, but never a message this page had not seen", async () => {
    const server = startServer(chat("c1", ["q1", "a1", "q2", "a2"]));
    const page = await open("c1");
    server.threads.set("c1", chat("c1", ["q1", "a1", "q2", "a2", "q3"]));
    await act(async () => { page.store().editUserMessage("q2", "Asked better"); });
    await settle();
    expect(server.contents("c1")).toEqual(["text of q1", "text of a1", "text of q3", "Asked better", "The reply."]);
  });

  test("a regenerated reply is added to the chat as it is now", async () => {
    const server = startServer(chat("c1", ["q1", "a1"]));
    const page = await open("c1");
    server.threads.set("c1", chat("c1", ["q1", "a1", "q2", "a2"]));
    await act(async () => { page.store().regenerateResponse("a1"); });
    await settle();
    expect(server.contents("c1")).toEqual(["text of q1", "The reply.", "text of q2", "text of a2"]);
    expect(page.shown("c1")).toHaveLength(4);
  });
});

describe("a connection that comes and goes", () => {
  test("a message sent while offline survives a reload and is saved once the server answers", async () => {
    const server = startServer(chat("c1", ["q1", "a1"]));
    const page = await open("c1");
    server.state.online = false;
    await act(async () => { page.store().sendMessage("Written on a train"); });
    await settle();
    expect(page.store().unsyncedThreadCount).toBe(1);
    page.close();

    const offline = await open("c1");
    expect(offline.shown("c1")).toContain("Written on a train");
    offline.close();

    server.state.online = true;
    const online = await open("c1");
    expect(online.shown("c1")).toContain("Written on a train");
    expect(server.contents("c1")).toContain("Written on a train");
    expect(online.store().unsyncedThreadCount).toBe(0);
    expect(storedChats().find((item) => item.id === "c1")?.unsent).toBeUndefined();
  });

  test("the save is tried again as soon as the connection is back", async () => {
    const server = startServer(chat("c1", ["q1"]));
    const page = await open("c1");
    server.state.online = false;
    await act(async () => { page.store().togglePin("c1"); });
    expect(page.store().unsyncedThreadCount).toBe(1);
    server.state.online = true;
    act(() => { window.dispatchEvent(new Event("online")); });
    await settle();
    expect(server.threads.get("c1")?.pinned).toBe(true);
    expect(page.store().unsyncedThreadCount).toBe(0);
  });

  test("a save the server refuses is not repeated by itself, only when asked", async () => {
    const server = startServer(chat("c1", ["q1"]));
    const page = await open("c1");
    server.details.mockRejectedValue(refuse(403));
    await act(async () => { page.store().togglePin("c1"); });
    act(() => { window.dispatchEvent(new Event("online")); });
    await settle();
    expect(server.details).toHaveBeenCalledTimes(1);
    await act(async () => { await page.store().retryUnsyncedThreads(); });
    expect(server.details).toHaveBeenCalledTimes(2);
  });

  test("what one tab could not send is not lost when another tab writes the stored list", async () => {
    const server = startServer(chat("c1", ["q1", "a1"]));
    const first = await open("c1");
    const second = await open("c1");
    server.state.online = false;
    await act(async () => { first.store().sendMessage("Only in the first tab"); });
    await settle();
    // Browsers tell the other tabs what one of them stored.
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY, newValue: window.localStorage.getItem(STORAGE_KEY) }));
    });
    await act(async () => { second.store().togglePin("c1"); });
    first.close();
    second.close();
    const reopened = await open("c1");
    expect(reopened.shown("c1")).toContain("Only in the first tab");
  });
});

describe("a chat deleted elsewhere", () => {
  test("leaves this browser too, and is never made again", async () => {
    const server = startServer(chat("c1", ["q1"]), chat("c2", ["q2"]));
    const page = await open("c1");
    server.threads.delete("c1");
    server.deleted.add("c1");
    await lookAgain();
    expect(page.store().threads.map((item) => item.id)).not.toContain("c1");
    expect(page.store().activeThread?.messages).toEqual([]);
    expect(page.notices).toEqual(["“Chat c1” was deleted, so it was removed from this browser too."]);
    page.close();
    const reloaded = await open();
    expect(reloaded.store().threads.map((item) => item.id)).not.toContain("c1");
    expect(server.threads.has("c1")).toBe(false);
  });

  test("a chat the browser remembered is dropped at the next visit, without a word when it was not open", async () => {
    const server = startServer(chat("c1", ["q1"]), chat("c2", ["q2"]));
    (await open()).close();
    server.threads.delete("c1");
    const page = await open();
    expect(page.store().threads.map((item) => item.id)).toContain("c2");
    expect(page.store().threads.map((item) => item.id)).not.toContain("c1");
    expect(page.notices).toEqual([]);
    expect(storedChats().map((item) => item.id)).not.toContain("c1");
  });

  test("a message sent in it goes out in a new chat", async () => {
    const server = startServer(chat("c1", ["q1", "a1"]));
    const page = await open("c1");
    server.threads.delete("c1");
    server.deleted.add("c1");
    await act(async () => { page.store().sendMessage("Still want to know"); });
    await settle();
    const id = page.store().activeId;
    expect(id).not.toBe("c1");
    expect(server.contents(id)).toEqual(["Still want to know", "The reply."]);
    expect(server.threads.has("c1")).toBe(false);
  });

  test("what was written in it offline is kept in a new chat, and says it was not answered", async () => {
    const server = startServer(chat("c1", ["q1", "a1"], { matter_id: "matter-a" }));
    const page = await open("c1");
    server.state.online = false;
    await act(async () => { page.store().sendMessage("Written on a train"); });
    await settle();
    server.state.online = true;
    server.threads.delete("c1");
    server.deleted.add("c1");
    act(() => { window.dispatchEvent(new Event("online")); });
    await settle();
    const kept = page.store().activeThread!;
    expect(kept.id).not.toBe("c1");
    expect(kept.messages[0].content).toBe("Written on a train");
    expect(kept.messages[1].status).toBe("error");
    expect(server.contents(kept.id)?.[0]).toBe("Written on a train");
    expect(server.matter).toHaveBeenCalledWith(USER, "chat-threads", kept.id, null, "matter-a", expect.anything());
    expect(page.notices.join()).toContain("What you had not sent yet is in a new chat");
  });

  test("a chat that was never saved is not mistaken for a deleted one", async () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([{ ...chat("local-1", ["q1"]), syncPending: true }]));
    const server = startServer();
    const page = await open();
    expect(page.store().threads.map((item) => item.id)).toContain("local-1");
    expect(server.contents("local-1")).toEqual(["text of q1"]);
  });
});

describe("a chat on legal hold", () => {
  test("an edit keeps the earlier messages on screen and says why", async () => {
    const server = startServer(chat("c1", ["q1", "a1"]));
    server.held.add("c1");
    const page = await open("c1");
    await act(async () => { page.store().editUserMessage("q1", "Asked better"); });
    await settle();
    const whole = ["text of q1", "text of a1", "Asked better", "The reply."];
    expect(server.contents("c1")).toEqual(whole);
    expect(page.shown("c1")).toEqual(whole);
    expect(page.notices).toEqual([
      "This chat is on legal hold, so everything already in it was kept. To go another way from an earlier point, choose Branch under a reply.",
    ]);
  });
});

describe("branching", () => {
  test("a branch carries the whole conversation up to the reply, with files, sources, matter, and agent", async () => {
    const file = { id: "file-1", name: "lease.pdf", size: "20 KB", kind: "PDF" };
    const citation = { title: "Lease", source: "Lease.pdf" } as unknown as NonNullable<ChatMessage["citations"]>[number];
    const server = startServer(
      chat("c1", [message("q1", { attachments: [file] }), message("a1", { citations: [citation] }), "q2", "a2", "q3", "a3"], {
        matter_id: "matter-a",
        agent_id: "agent-research",
      }),
    );
    const page = await open("c1");
    await act(async () => { page.store().branchFromMessage("a2"); });
    await settle();
    const branch = page.store().activeThread!;
    expect(branch.messages.map((item) => item.content)).toEqual(["text of q1", "text of a1", "text of q2", "text of a2"]);
    expect(branch.messages[0].attachments).toEqual([file]);
    expect(branch.messages[1].citations).toEqual([citation]);
    expect(branch.agent_id).toBe("agent-research");
    expect(branch.messages.map((item) => item.id)).not.toContain("q1");
    expect(server.matter).toHaveBeenCalledWith(USER, "chat-threads", branch.id, null, "matter-a", expect.anything());
    expect(server.contents(branch.id)).toHaveLength(4);
    expect(server.contents("c1")).toHaveLength(6);
  });
});

describe("agents", () => {
  test("an agent made by an administrator answers, and the chat keeps the person's own model", async () => {
    const server = startServer(chat("c1", ["q1", "a1"]));
    const page = await open("c1");
    await act(async () => {
      page.store().sendMessage("Ask the agent", [], { agentEnabled: true, agentProfileId: agent.id, modelOverride: agent.id });
    });
    await settle();
    expect(server.reply.mock.calls[0][1].model).toBe(agent.id);
    const reply = page.store().activeThread!.messages.at(-1)!;
    expect(reply.activityTrace?.map((step) => step.label).join()).toContain("Research agent");
    expect(server.threads.get("c1")?.model_id).toBe("text-model");
  });

  test("the agent chosen for one chat stays with that chat", async () => {
    startServer(chat("c1", ["q1"]), chat("c2", ["q2"]));
    const page = await open("c1");
    await act(async () => { page.store().setThreadAgent("c1", agent.id); });
    const agentOf = (id: string) => page.store().threads.find((item) => item.id === id)?.agent_id ?? null;
    expect([agentOf("c1"), agentOf("c2")]).toEqual([agent.id, null]);
    page.close();
    const reloaded = await open();
    expect(reloaded.store().threads.find((item) => item.id === "c1")?.agent_id).toBe(agent.id);
    await act(async () => { reloaded.store().setThreadAgent("c1", null); });
    expect(reloaded.store().threads.find((item) => item.id === "c1")?.agent_id).toBeNull();
  });
});

test("signing out leaves no chat on the page, and signing in again reads them afresh", async () => {
  const server = startServer(chat("c1", ["q1", "a1"]));
  const page = await open("c1");
  act(() => page.store().forgetChats());
  expect(page.store().threads.flatMap((item) => item.messages)).toEqual([]);
  expect(server.threads.get("c1")?.messages).toHaveLength(2);
});

describe("opening a chat by its address", () => {
  test("a chat this browser has not loaded is fetched, then opened", async () => {
    const server = startServer(chat("c1", ["q1"]));
    const page = await open("c1");
    server.threads.set("c9", chat("c9", ["q9", "a9"]));
    let outcome: string | undefined;
    await act(async () => { outcome = await page.store().findThread("c9"); });
    expect(outcome).toBe("found");
    expect(page.store().activeId).toBe("c1");
    act(() => page.store().selectThread("c9"));
    expect(page.store().activeId).toBe("c9");
    expect(page.shown()).toEqual(["text of q9", "text of a9"]);
  });

  test.each([
    ["a chat that is gone or not theirs", true, "gone"],
    ["no answer from the server", false, "unreachable"],
  ])("%s leaves the open chat where it was", async (_case, online, expected) => {
    const server = startServer(chat("c1", ["q1"]));
    const page = await open("c1");
    server.state.online = online;
    let outcome: string | undefined;
    await act(async () => { outcome = await page.store().findThread("c9"); });
    expect(outcome).toBe(expected);
    expect(page.store().activeId).toBe("c1");
  });
});

describe("an automation run in a chat", () => {
  const automation = { id: "auto-1", name: "Weekly digest", enabled: true, prompt: "", steps: [] } as unknown as Automation;
  const source = (id: string, text: string) => ({ id, source_name: `${text}.pdf`, title: text, chunk_id: `chunk-${text}`, snippet: text });
  const step = (output: string, citations?: object[]) => ({ step: 1, model_id: "text-model", model_name: "Text", instruction: "", output, citations });

  test("the reply keeps the sources its markers point to, here and on the server", async () => {
    const server = startServer(chat("c1", ["q1", "a1"]));
    // Source numbers start again at each step: the first step's K1 is another passage.
    vi.spyOn(api, "runAutomation").mockResolvedValue({
      automation,
      transcript: [step("Notes [K1].", [source("K1", "Earlier")]), step("The rent is due monthly [K1].", [source("K1", "Lease")])],
      final_output: "The rent is due monthly [K1].",
    } as unknown as AutomationRunResult);
    const page = await open("c1");
    await act(async () => { await page.store().runAutomationNow(automation); });
    await settle();
    const reply = page.store().threads.find((item) => item.id === "c1")?.messages.at(-1);
    expect(reply).toMatchObject({ role: "assistant", status: "ok", citations: [source("K1", "Lease")] });
    expect(server.threads.get("c1")?.messages.at(-1)?.citations).toEqual([source("K1", "Lease")]);
  });

  test("a run without sources, or that failed, keeps none", async () => {
    startServer(chat("c1", ["q1"]));
    const run = vi.spyOn(api, "runAutomation").mockResolvedValue({
      automation, transcript: [step("Done.")], final_output: "Done.",
    } as unknown as AutomationRunResult);
    const page = await open("c1");
    await act(async () => { await page.store().runAutomationNow(automation); });
    run.mockRejectedValue(refuse(500));
    await act(async () => { await page.store().runAutomationNow(automation); });
    await settle();
    const replies = page.store().threads.find((item) => item.id === "c1")!.messages.filter((item) => item.role === "assistant");
    expect(replies.map((item) => [item.status, item.citations])).toEqual([["ok", []], ["error", []]]);
  });
});

describe("the reader opens another chat while a message is on its way", () => {
  /** Holds the start of the send, as a slow connection does. */
  function slowStart(server: ReturnType<typeof startServer>) {
    const load = server.load.getMockImplementation()!;
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    server.load.mockImplementation(async (...asked) => { await held; return load(...asked); });
    return () => act(async () => { release(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  }

  test.each([
    ["a message", (page: Awaited<ReturnType<typeof open>>) => page.store().sendMessage("Slow one")],
    ["asking for a reply again", (page: Awaited<ReturnType<typeof open>>) => page.store().regenerateResponse("a1")],
    ["an automation", (page: Awaited<ReturnType<typeof open>>) => void page.store().runAutomationNow({ id: "auto", name: "Digest" } as Automation)],
  ])("%s does not pull them back", async (_what, start) => {
    const server = startServer(chat("c1", ["q1", "a1"]), chat("c2", ["q5"]));
    vi.spyOn(api, "runAutomation").mockResolvedValue({ automation: {}, transcript: [], final_output: "Done." } as unknown as AutomationRunResult);
    const page = await open("c1");
    const release = slowStart(server);
    act(() => { start(page); });
    act(() => page.store().selectThread("c2"));

    await release();
    await settle();

    expect(page.store().activeId).toBe("c2");
  });

  test("the chat was deleted elsewhere: the message goes out in a new one, and they stay where they are", async () => {
    const server = startServer(chat("c1", ["q1", "a1"]), chat("c2", ["q5"]));
    const page = await open("c1");
    server.threads.delete("c1");
    server.deleted.add("c1");
    const release = slowStart(server);
    act(() => { page.store().sendMessage("Still want to know"); });
    act(() => page.store().selectThread("c2"));

    await release();
    await settle();

    expect(page.store().activeId).toBe("c2");
    expect([...server.threads.values()].flatMap((item) => item.messages.map((one) => one.content))).toContain("Still want to know");
  });

  test("a message sent in a new chat still opens that chat", async () => {
    startServer(chat("c1", ["q1", "a1"]));
    const page = await open("c1");
    let fresh: ChatThread | null = null;
    act(() => { fresh = page.store().sendMessageInNewThread("On its own"); });
    await settle();
    expect(page.store().activeId).toBe(fresh!.id);
  });
});

describe("naming a chat after its first answer", () => {
  const QUESTIONS = {
    intro: "",
    questions: [{ id: "q", question: "Which court?", options: [{ label: "State" }, { label: "Federal" }], multiple: false, recommended: 0 }],
  };
  const named = (server: ReturnType<typeof startServer>) =>
    vi.spyOn(api, "generateChatThreadTitle").mockImplementation(async (_user, id) => ({
      ...copyOf(server.threads.get(id)!),
      title: "Motion deadline",
    }));

  test("a reply that only asks something is not named yet; the answer after it is", async () => {
    const server = startServer();
    const naming = named(server);
    server.reply.mockResolvedValueOnce({ content: "", citations: [], memoryUsed: 0, memorySaved: [], questions: QUESTIONS } as never);
    const page = await open();
    await act(async () => { page.store().sendMessage("When is my motion due?"); });
    await settle();
    expect(naming).not.toHaveBeenCalled();

    const waiting = page.store().activeThread!.messages.at(-1)!;
    await act(async () => { page.store().answerQuestions(waiting.id, { kind: "decide" } as never); });
    await settle();

    expect(naming).toHaveBeenCalledTimes(1);
    expect(page.store().activeThread?.title).toBe("Motion deadline");
  });

  test("a chat the person named themselves keeps its name", async () => {
    const server = startServer();
    const naming = named(server);
    let finish = () => {};
    server.reply.mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve({ content: "The reply.", citations: [], memoryUsed: 0, memorySaved: [] } as never);
    }));
    vi.spyOn(api, "renameChatThread").mockImplementation(async (_user, id, title) => {
      const renamed = { ...server.threads.get(id)!, title };
      server.threads.set(id, renamed);
      return copyOf(renamed);
    });
    const page = await open();
    await act(async () => { page.store().sendMessage("When is my motion due?"); });
    await settle();
    await act(async () => { await page.store().renameThread(page.store().activeId, "Smith matter"); });
    await act(async () => { finish(); });
    await settle();
    expect(naming).not.toHaveBeenCalled();
    expect(page.store().activeThread?.title).toBe("Smith matter");
  });

  test("the second answer names nothing", async () => {
    const server = startServer();
    const naming = named(server);
    naming.mockRejectedValueOnce(refuse(503));
    const page = await open();
    for (const text of ["When is my motion due?", "And the reply brief?"]) {
      await act(async () => { page.store().sendMessage(text); });
      await settle();
    }
    expect(naming).toHaveBeenCalledTimes(1);
    expect(page.store().activeThread?.title).toBe("When is my motion due?");
  });
});
