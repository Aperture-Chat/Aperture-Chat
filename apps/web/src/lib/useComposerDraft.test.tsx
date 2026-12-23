import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { clearComposerDrafts } from "./composerDrafts";
import type { ChatThread, ModelConfig } from "./types";
import { composerChoices, useComposerDraft, type ComposerChat } from "./useComposerDraft";

const JANE = "user-jane";
const CASEY = "user-casey";

const thread = (id: string, over: Partial<ChatThread> = {}) =>
  ({ id, title: "Lease", messages: [{ id: "m1" }], ...over }) as ChatThread;
const blank = (id: string, over: Partial<ChatThread> = {}) => thread(id, { title: "New chat", messages: [], ...over });

function chatWith(activeThread: ChatThread | null, over: Partial<ComposerChat> = {}): ComposerChat {
  return {
    activeThread,
    threads: activeThread ? [activeThread] : [],
    composerFocusToken: 0,
    setThreadAgent: vi.fn(),
    ...over,
  };
}
const composerFor = (chat: ComposerChat, userId = JANE) =>
  renderHook(({ chat: now, userId: who }) => useComposerDraft(who, now), { initialProps: { chat, userId } });

beforeEach(() => {
  window.sessionStorage.clear();
  clearComposerDrafts(JANE);
  clearComposerDrafts(CASEY);
});

describe("the message on screen", () => {
  test("is the open chat's, and what a chat started lands in that chat", () => {
    const threads = [thread("a"), thread("b")];
    const view = composerFor(chatWith(thread("a"), { threads }));
    act(() => view.result.current.set.text("For Adams"));
    const startedInA = view.result.current;
    view.rerender({ chat: chatWith(thread("b"), { threads }), userId: JANE });
    expect(view.result.current.draft.text).toBe("");
    expect(startedInA.isShown()).toBe(false);
    act(() => startedInA.set.text((typed) => `${typed}, late words`));
    expect(view.result.current.draft.text).toBe("");
    view.rerender({ chat: chatWith(thread("a"), { threads }), userId: JANE });
    expect(view.result.current.draft.text).toBe("For Adams, late words");
    expect(view.result.current.isShown()).toBe(true);
  });

  test("survives the new chat being given another id before its first message", () => {
    const view = composerFor(chatWith(blank("local-1")));
    act(() => view.result.current.set.text("Typed early"));
    view.rerender({ chat: chatWith(blank("server-1")), userId: JANE });
    expect(view.result.current.draft.text).toBe("Typed early");
  });

  test("goes with the new chat when its first message is sent, even before the chat shows it", () => {
    const view = composerFor(chatWith(blank("a")));
    act(() => view.result.current.set.text("Next question"));
    act(() => view.result.current.startChat());
    expect(view.result.current.draft.text).toBe("Next question");
    view.rerender({ chat: chatWith(thread("a")), userId: JANE });
    expect(view.result.current.draft.text).toBe("Next question");
    view.rerender({ chat: chatWith(blank("b")), userId: JANE });
    expect(view.result.current.draft.text).toBe("");
  });

  test("is gone once its chat is deleted", () => {
    const view = composerFor(chatWith(thread("a"), { threads: [thread("a"), thread("b")] }));
    act(() => view.result.current.set.text("For Adams"));
    view.rerender({ chat: chatWith(thread("b"), { threads: [thread("b")] }), userId: JANE });
    view.rerender({ chat: chatWith(thread("a"), { threads: [thread("a"), thread("b")] }), userId: JANE });
    expect(view.result.current.draft.text).toBe("");
  });

  test("stays when other chats are deleted, added, or started", () => {
    const view = composerFor(chatWith(thread("a"), { threads: [thread("a"), thread("b")] }));
    act(() => view.result.current.set.text("For Adams"));
    for (const threads of [[thread("a")], [thread("c"), thread("a")], [thread("a"), thread("c"), thread("d")]]) {
      view.rerender({ chat: chatWith(thread("a"), { threads }), userId: JANE });
      expect(view.result.current.draft.text).toBe("For Adams");
      // Not replaced by an empty one either: what is typed next still lands.
      act(() => view.result.current.set.text((typed) => typed));
      expect(view.result.current.draft.text).toBe("For Adams");
    }
  });

  test("can be written before there is any chat at all", () => {
    const view = composerFor(chatWith(null));
    act(() => view.result.current.set.text("First words"));
    act(() => view.result.current.chooseAgent("agent-1"));
    act(() => view.result.current.startChat());
    expect(view.result.current.draft).toMatchObject({ text: "First words", agentId: "agent-1" });
    view.rerender({ chat: chatWith(blank("a")), userId: JANE });
    expect(view.result.current.draft.text).toBe("First words");
  });

  test("of an existing chat does not move when more is sent in it", () => {
    const view = composerFor(chatWith(thread("a")));
    act(() => view.result.current.set.text("Next question"));
    act(() => view.result.current.startChat());
    expect(view.result.current.draft.text).toBe("Next question");
    expect(view.result.current.slot.chatKey).toBe("a");
  });

  test("never passes to the next person who signs in, nor waits for the first to return", () => {
    const view = composerFor(chatWith(thread("a")));
    act(() => view.result.current.set.text("Jane's words"));
    view.rerender({ chat: chatWith(thread("a")), userId: CASEY });
    expect(view.result.current.draft.text).toBe("");
    view.rerender({ chat: chatWith(thread("a")), userId: JANE });
    expect(view.result.current.draft.text).toBe("");
  });
});

describe("starting a new chat", () => {
  test("turns web search back to its default and keeps the words waiting there", () => {
    const view = composerFor(chatWith(blank("n")));
    act(() => { view.result.current.set.text("Kept"); view.result.current.set.tools({ Web: false, Knowledge: true }); });
    view.rerender({ chat: chatWith(blank("n"), { composerFocusToken: 1 }), userId: JANE });
    expect(view.result.current.draft.text).toBe("Kept");
    expect(view.result.current.draft.tools).toEqual({ Knowledge: true });
  });

  test("leaves an existing chat's web switch alone", () => {
    const view = composerFor(chatWith(thread("a")));
    act(() => view.result.current.set.tools({ Web: false }));
    view.rerender({ chat: chatWith(thread("a"), { composerFocusToken: 1 }), userId: JANE });
    expect(view.result.current.draft.tools).toEqual({ Web: false });
  });
});

describe("a chat's agent", () => {
  test("is saved with the chat when picked and when cleared", () => {
    const chat = chatWith(thread("a"));
    const view = composerFor(chat);
    act(() => view.result.current.chooseAgent("agent-1"));
    expect(chat.setThreadAgent).toHaveBeenLastCalledWith("a", "agent-1");
    act(() => view.result.current.chooseAgent(null));
    expect(chat.setThreadAgent).toHaveBeenLastCalledWith("a", null);
    // Switching the agent on again offers the one used last.
    expect(view.result.current.draft.agentId).toBe("agent-1");
  });

  test("picked before the first message follows the new chat, whatever id it is given", () => {
    const view = composerFor(chatWith(blank("local-1")));
    act(() => view.result.current.chooseAgent("agent-1"));
    const later = chatWith(blank("server-1"));
    view.rerender({ chat: later, userId: JANE });
    expect(later.setThreadAgent).toHaveBeenLastCalledWith("server-1", "agent-1");
    act(() => view.result.current.chooseAgent(null));
    expect(later.setThreadAgent).toHaveBeenLastCalledWith("server-1", null);
  });

  test("is never changed by opening the chat", () => {
    const chat = chatWith(thread("a", { agent_id: "agent-9" }));
    composerFor(chat);
    expect(chat.setThreadAgent).not.toHaveBeenCalled();
  });
});

describe("what the next message will use", () => {
  const agents = [{ id: "agent-1" }, { id: "agent-2" }] as ModelConfig[];
  const bases = [{ id: "kb-1" }, { id: "kb-2" }];
  const base = {
    draft: { tools: {}, agentId: null, knowledgeBaseId: null },
    thread: thread("a"),
    agents,
    knowledgeBases: bases,
    webSupported: () => true,
  };

  test("starts with web search only", () => {
    expect(composerChoices(base)).toEqual({ tools: { Knowledge: false, Web: true, Agent: false }, agent: undefined, knowledgeBaseId: null });
  });

  test("has the chat's own agent, and none once that agent is out of reach", () => {
    const own = { ...base, thread: thread("a", { agent_id: "agent-2" }) };
    expect(composerChoices(own)).toMatchObject({ agent: { id: "agent-2" }, tools: { Agent: true } });
    expect(composerChoices({ ...own, agents: agents.slice(0, 1) })).toMatchObject({ agent: undefined, tools: { Agent: false } });
  });

  test("has a new chat's agent only while it is switched on", () => {
    const fresh = { ...base, thread: blank("n"), draft: { ...base.draft, agentId: "agent-2", tools: { Agent: true } } };
    expect(composerChoices(fresh)).toMatchObject({ agent: { id: "agent-2" }, tools: { Agent: true } });
    expect(composerChoices({ ...fresh, draft: { ...fresh.draft, tools: { Agent: false } } })).toMatchObject({ agent: undefined, tools: { Agent: false } });
  });

  test("can switch agent mode on when there is no agent to pick", () => {
    const none = { ...base, agents: [], draft: { ...base.draft, tools: { Agent: true } } };
    expect(composerChoices(none)).toMatchObject({ agent: undefined, tools: { Agent: true } });
    expect(composerChoices({ ...none, draft: { ...none.draft, tools: {} } }).tools.Agent).toBe(false);
  });

  test("searches the web only where the answering model can", () => {
    const webSupported = (agent?: ModelConfig) => agent?.id !== "agent-2";
    expect(composerChoices({ ...base, webSupported }).tools.Web).toBe(true);
    expect(composerChoices({ ...base, webSupported, thread: thread("a", { agent_id: "agent-2" }) }).tools.Web).toBe(false);
    expect(composerChoices({ ...base, draft: { ...base.draft, tools: { Web: false } } }).tools.Web).toBe(false);
  });

  test("falls back to the first knowledge base when the picked one is gone", () => {
    const on = { ...base, draft: { ...base.draft, tools: { Knowledge: true }, knowledgeBaseId: "kb-2" } };
    expect(composerChoices(on).knowledgeBaseId).toBe("kb-2");
    expect(composerChoices({ ...on, knowledgeBases: bases.slice(0, 1) }).knowledgeBaseId).toBe("kb-1");
    expect(composerChoices({ ...on, knowledgeBases: [] }).knowledgeBaseId).toBeNull();
  });
});
