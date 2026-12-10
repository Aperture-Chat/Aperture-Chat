import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import * as api from "./api";
import { useChatStore } from "./chatStore";
import { forgetServerClock } from "./serverClock";
import type { BootstrapData, ChatThread, ModelConfig } from "./types";

/* How the chat list reaches this browser's storage while a reply streams,
 * and how often the store asks the server for it. */

const USER = "fresh-user";
const STORAGE_KEY = `aperture-chats-v2-${USER}`;

function model(id: string): ModelConfig {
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
  } as ModelConfig;
}

function workspace(): BootstrapData {
  return {
    ...sampleData,
    me: { ...sampleData.me, id: USER, role: "USER", group_ids: ["group-1"] },
    providers: [{ ...sampleData.providers[0], id: "openrouter", connected: true }],
    models: [model("text-model")],
  };
}

function storedThreads(): ChatThread[] {
  return JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]") as ChatThread[];
}

function storedReply(): string | undefined {
  return storedThreads()
    .flatMap((thread) => thread.messages)
    .find((message) => message.role === "assistant")?.content;
}

function chatWrites(setItem: ReturnType<typeof vi.spyOn>): number {
  return setItem.mock.calls.filter(([key]) => key === STORAGE_KEY).length;
}

beforeEach(() => {
  forgetServerClock();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ iso: "2026-07-03T02:30:00+00:00", unix: 1783045800, timezone: "UTC" })),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
});

type StreamOptions = Parameters<typeof api.sendChatStream>[1];

/** A chat whose reply streams until `finish` is called. */
async function streamingChat() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.spyOn(api, "listChatThreads").mockResolvedValue([]);
  vi.spyOn(api, "saveChatThread").mockImplementation(async (_user, saved) => saved);
  vi.spyOn(api, "generateChatThreadTitle").mockRejectedValue(new Error("Naming is not part of this test."));
  let options: StreamOptions | undefined;
  let finish: (content: string) => void = () => {};
  vi.spyOn(api, "sendChatStream").mockImplementation((_user, streamOptions) => {
    options = streamOptions;
    return new Promise((resolve) => {
      finish = (content) => resolve({ content, citations: [], memoryUsed: 0, memorySaved: [] });
    });
  });
  const data = workspace();
  const view = renderHook(() => useChatStore(USER, data));
  await act(async () => {});
  await act(async () => {
    view.result.current.sendMessage("Write me a long answer");
  });
  await act(async () => {});
  const setItem = vi.spyOn(window.localStorage, "setItem");
  /** Streams `ticks` deltas 100 ms apart, as a model does. */
  const stream = async (ticks: number) => {
    let text = "";
    for (let tick = 1; tick <= ticks; tick += 1) {
      text += `word${tick} `;
      await act(async () => {
        options?.onDelta?.(text);
        if (tick % 5 === 0) options?.onActivity?.({ kind: "step", number: tick / 5, do: "search", ok: true, found: 2, about: "more" });
        vi.advanceTimersByTime(100);
      });
    }
    return text;
  };
  return { view, setItem, stream, finish: (content: string) => finish(content) };
}

test("a streaming reply is not written to this browser on every tick", async () => {
  const { setItem, stream } = await streamingChat();
  await stream(25);
  // 25 ticks over 2.5 seconds: at most one write per two seconds, plus the
  // write after the background save the stream makes every 2.5 seconds;
  // the research steps it reports on the way wait with the text.
  expect(chatWrites(setItem)).toBeLessThanOrEqual(3);
});

test("leaving the page mid-stream writes the newest streamed text before it closes, and a reload restores it", async () => {
  const { view, stream } = await streamingChat();
  const streamed = await stream(7);
  window.dispatchEvent(new Event("pagehide"));
  expect(storedReply()).toBe(streamed);

  view.unmount();
  vi.spyOn(api, "sendChatStream").mockReturnValue(new Promise(() => {}));
  const reloaded = renderHook(() => useChatStore(USER, workspace()));
  const reply = reloaded.result.current.threads.flatMap((thread) => thread.messages).find((message) => message.role === "assistant");
  expect(reply?.content).toBe(streamed);
  expect(reply?.status).toBe("pending");
});

test("hiding the tab mid-stream writes the newest streamed text", async () => {
  const { stream } = await streamingChat();
  const streamed = await stream(5);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
  expect(storedReply()).toBe(streamed);
});

test("a finished reply is written at once, and a reload shows it finished", async () => {
  const { view, stream, finish } = await streamingChat();
  await stream(4);
  await act(async () => {
    finish("The whole answer.");
  });
  await act(async () => {});
  const reply = storedThreads().flatMap((thread) => thread.messages).find((message) => message.role === "assistant");
  expect(reply?.content).toBe("The whole answer.");
  expect(reply?.status).toBe("ok");

  view.unmount();
  const reloaded = renderHook(() => useChatStore(USER, workspace()));
  const restored = reloaded.result.current.threads.flatMap((thread) => thread.messages).find((message) => message.role === "assistant");
  expect(restored?.content).toBe("The whole answer.");
});

test("a change the user makes while another reply streams is written at once", async () => {
  const { view, stream } = await streamingChat();
  await stream(3);
  const streamingId = view.result.current.activeId;
  act(() => view.result.current.togglePin(streamingId));
  expect(storedThreads().find((thread) => thread.id === streamingId)?.pinned).toBe(true);
});

test("the thread list is fetched once, only after the signed-in workspace is known", async () => {
  const list = vi.spyOn(api, "listChatThreads").mockResolvedValue([]);
  const real = workspace();
  const view = renderHook(
    ({ data, ready }: { data: BootstrapData; ready: boolean }) => useChatStore(USER, data, { ready }),
    { initialProps: { data: sampleData, ready: false } },
  );
  await act(async () => {});
  expect(list).not.toHaveBeenCalled();
  expect(view.result.current.hydrated).toBe(false);

  view.rerender({ data: real, ready: true });
  await act(async () => {});
  expect(list).toHaveBeenCalledTimes(1);
  expect(view.result.current.hydrated).toBe(true);

  // A later bootstrap refresh (a profile edit, a role preview) is not a reason to ask again.
  view.rerender({ data: { ...real, me: { ...real.me, name: "Renamed" } }, ready: true });
  await act(async () => {});
  expect(list).toHaveBeenCalledTimes(1);
});
