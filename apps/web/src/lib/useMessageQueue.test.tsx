import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { clearComposerDrafts, type QueuedMessage } from "./composerDrafts";
import type { ChatMessage, ChatThread } from "./types";
import { useComposerDraft } from "./useComposerDraft";
import { queueStatus, useMessageQueue, type QueueStatus } from "./useMessageQueue";

const JANE = "user-jane";
const waiting = (id: string, over: Partial<QueuedMessage> = {}): QueuedMessage => ({
  id, text: `Message ${id}`, quotes: [], attachments: [], toolIds: [], runtime: {}, ...over,
});
const chat = (id: string) => ({
  activeThread: { id, title: "Lease", messages: [{ id: "m" }] } as ChatThread,
  threads: [{ id: "a" }, { id: "b" }] as ChatThread[],
  composerFocusToken: 0,
  setThreadAgent: vi.fn(),
});

function queueIn(first: { thread: string; status: QueueStatus }, prepare = async (item: QueuedMessage) => item) {
  const send = vi.fn();
  const view = renderHook(
    ({ thread, status }) => {
      const composer = useComposerDraft(JANE, chat(thread));
      return { composer, queue: useMessageQueue({ composer, status, prepare, send }) };
    },
    { initialProps: first },
  );
  return { view, send, add: (item: QueuedMessage) => act(async () => view.result.current.queue.add(item)) };
}
const settle = () => act(async () => undefined);
const texts = (send: ReturnType<typeof vi.fn>) => send.mock.calls.map(([item]) => item.text);

beforeEach(() => {
  window.sessionStorage.clear();
  clearComposerDrafts(JANE);
});

test("a message waits while a reply is written and goes when it finishes, one at a time", async () => {
  const { view, send, add } = queueIn({ thread: "a", status: "writing" });
  await add(waiting("1"));
  await add(waiting("2"));
  expect(send).not.toHaveBeenCalled();
  view.rerender({ thread: "a", status: "finished" });
  await settle();
  expect(texts(send)).toEqual(["Message 1"]);
  view.rerender({ thread: "a", status: "writing" });
  view.rerender({ thread: "a", status: "finished" });
  await settle();
  expect(texts(send)).toEqual(["Message 1", "Message 2"]);
  expect(view.result.current.composer.draft.queued).toEqual([]);
});

test("a reply that was stopped or failed sends nothing, not even after a later one finishes", async () => {
  const { view, send, add } = queueIn({ thread: "a", status: "writing" });
  await add(waiting("1"));
  view.rerender({ thread: "a", status: "unfinished" });
  await settle();
  view.rerender({ thread: "a", status: "writing" });
  view.rerender({ thread: "a", status: "finished" });
  await settle();
  expect(send).not.toHaveBeenCalled();
  expect(view.result.current.composer.draft.queued).toMatchObject([{ id: "1", paused: true }]);
  await act(async () => view.result.current.queue.sendNow("1"));
  expect(texts(send)).toEqual(["Message 1"]);
});

test("Stop holds the message even when the reply finishes at that very moment", async () => {
  const { view, send, add } = queueIn({ thread: "a", status: "writing" });
  await add(waiting("1"));
  act(() => view.result.current.queue.hold());
  view.rerender({ thread: "a", status: "finished" });
  await settle();
  expect(send).not.toHaveBeenCalled();
});

test("Send now waits its turn while a reply is being written", async () => {
  const { view, send, add } = queueIn({ thread: "a", status: "writing" });
  await add(waiting("1", { paused: true }));
  await act(async () => view.result.current.queue.sendNow("1"));
  expect(send).not.toHaveBeenCalled();
  view.rerender({ thread: "a", status: "finished" });
  await settle();
  expect(texts(send)).toEqual(["Message 1"]);
});

test("knows whether the reply is being written now, also for a chat left since", async () => {
  const { view } = queueIn({ thread: "a", status: "writing" });
  const atThatTime = view.result.current.queue;
  expect(atThatTime.isWriting()).toBe(true);
  view.rerender({ thread: "a", status: "unfinished" });
  expect(atThatTime.isWriting()).toBe(false);
  view.rerender({ thread: "b", status: "finished" });
  expect(atThatTime.isWriting()).toBe(true);
});

test("a message goes only in its own chat, once that chat is open again", async () => {
  const { view, send, add } = queueIn({ thread: "a", status: "writing" });
  await add(waiting("1"));
  view.rerender({ thread: "b", status: "finished" });
  await settle();
  expect(send).not.toHaveBeenCalled();
  view.rerender({ thread: "a", status: "finished" });
  await settle();
  expect(texts(send)).toEqual(["Message 1"]);
});

test("a message taken out, or a chat left, while it is being made ready is not sent", async () => {
  const ready: Array<() => void> = [];
  const { view, send, add } = queueIn({ thread: "a", status: "finished" }, (item) => new Promise((resolve) => ready.push(() => resolve(item))));
  await add(waiting("1"));
  act(() => view.result.current.composer.set.queued([]));
  await act(async () => ready[0]());
  await add(waiting("2"));
  view.rerender({ thread: "b", status: "finished" });
  await act(async () => ready[1]());
  expect(send).not.toHaveBeenCalled();
  view.rerender({ thread: "a", status: "finished" });
  await act(async () => ready[2]());
  expect(texts(send)).toEqual(["Message 2"]);
});

test("a question from the assistant is answered before anything waiting is sent", async () => {
  const { send, add } = queueIn({ thread: "a", status: "asking" });
  await add(waiting("1"));
  await settle();
  expect(send).not.toHaveBeenCalled();
});

test.each<[string, boolean, Partial<ChatMessage> | undefined, QueueStatus]>([
  ["a reply in progress", true, { role: "assistant", status: "ok" }, "writing"],
  ["a finished reply", false, { role: "assistant", status: "ok" }, "finished"],
  ["a stopped reply", false, { role: "assistant", status: "error" }, "unfinished"],
  ["a question nobody replied to", false, { role: "user", status: "ok" }, "unfinished"],
  ["an empty chat", false, undefined, "finished"],
])("knows %s", (_name, sending, last, expected) => {
  expect(queueStatus(sending, last ? ({ id: "m", content: "", ...last } as ChatMessage) : undefined)).toBe(expected);
});
