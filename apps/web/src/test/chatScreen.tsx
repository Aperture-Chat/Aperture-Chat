import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { vi } from "vitest";
import { App } from "../App";
import { clearComposerDrafts } from "../lib/composerDrafts";
import { forgetServerClock } from "../lib/serverClock";
import type { BootstrapData, ChatMessage, ChatThread } from "../lib/types";

/* The whole app on the chat screen, with two chats to move between and a
 * server that answers what the chat asks for. */

export const USER = "user-admin";
export const REPLY = "The lease is assignable with consent.";

export const chatServer = {
  /** What was sent to a model, oldest first. */
  chatRequests: [] as Array<Record<string, unknown>>,
  gates: {} as Record<string, Promise<unknown>>,
  refusals: {} as Record<string, string>,
  /** The signed-in person's workspace; the bundled sample stands in without one. */
  workspace: null as BootstrapData | null,
};

export function answered(id: string, content: string, over: Partial<ChatMessage> = {}): ChatMessage {
  return { id, role: "assistant", content, createdAt: "12:00 PM", status: "ok", ...over };
}

export function savedChat(id: string, title: string, over: Partial<ChatThread> = {}): ChatThread {
  return {
    id, title, tenant_id: "tenant-example", owner_user_id: USER, model_id: "openrouter-openai-gpt-4o-mini", group_id: "group-litigation",
    pinned: false, used_agent: false, updated_at: "12:00 PM",
    messages: [
      { id: `${id}-ask`, role: "user", content: `First question about ${title}`, createdAt: "12:00 PM", status: "ok" },
      answered(`${id}-answer`, `First answer about ${title}`),
    ],
    ...over,
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function answer(url: string, init?: RequestInit): Response {
  if (url.includes("/api/time")) return json({ iso: "2026-07-03T02:30:00+00:00", unix: 1783045800, timezone: "UTC" });
  if (url.endsWith("/api/chat/attachments")) {
    const file = (init?.body as FormData).get("file") as File;
    return json({ id: `upload-${file.name}`, name: file.name, size: "1 KB", kind: "Text", source_type: "upload", status: "uploaded" });
  }
  if (url.includes("/api/chat/complete")) {
    chatServer.chatRequests.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return json({ id: "r", choices: [{ index: 0, message: { role: "assistant", content: REPLY } }], citations: [], model: "gpt-4o", usage: {} });
  }
  if (chatServer.workspace && url.includes("/api/bootstrap")) return json(chatServer.workspace);
  return new Response("unavailable", { status: 500 });
}

const aborted = (signal?: AbortSignal | null) => new Promise<never>((_resolve, reject) => {
  signal?.addEventListener("abort", () => reject(new DOMException("Stopped", "AbortError")));
});

/** Call before each test. */
export function startChatServer(chats: ChatThread[] = [savedChat("chat-a", "Adams lease"), savedChat("chat-b", "Baker merger")]) {
  forgetServerClock();
  clearComposerDrafts(USER);
  window.sessionStorage.clear();
  window.localStorage.clear();
  window.localStorage.setItem("aperture-session-user-id", USER);
  window.localStorage.setItem(`aperture-chats-v2-${USER}`, JSON.stringify(chats));
  Object.assign(chatServer, { chatRequests: [], gates: {}, refusals: {}, workspace: null });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const held = Object.keys(chatServer.gates).find((address) => url.includes(address));
    if (held) await Promise.race([chatServer.gates[held], aborted(init?.signal)]);
    const refused = Object.keys(chatServer.refusals).find((address) => url.includes(address));
    return refused ? json({ detail: chatServer.refusals[refused] }, 503) : answer(url, init);
  }));
}

/** Call after each test. */
export function stopChatServer() {
  vi.unstubAllGlobals();
  window.history.pushState({}, "", "/");
}

/** Holds back every answer from an address until the returned function is called. */
export function gate(address: string) {
  let open!: () => void;
  chatServer.gates[address] = new Promise<void>((resolve) => { open = resolve; });
  return () => act(async () => { open(); await chatServer.gates[address]; });
}

export async function openApp(lastWords?: string) {
  render(<App />);
  await openChat("Adams lease", lastWords);
}
export async function openChat(title: string, lastWords = `First answer about ${title}`) {
  fireEvent.click(await screen.findByRole("button", { name: title }));
  await screen.findByText(lastWords);
}
export const newChat = () => fireEvent.click(screen.getByRole("button", { name: "New chat" }));
export const message = () => screen.getByLabelText<HTMLTextAreaElement>("Message");
export const composer = () => within(message().closest("form")!);
export const type = (value: string) => fireEvent.change(message(), { target: { value } });
export const pressEnter = () => fireEvent.keyDown(message(), { key: "Enter" });
export const attach = (name: string) =>
  fireEvent.change(screen.getByLabelText("Upload files from computer"), {
    target: { files: [new File(["words"], name, { type: "text/plain" })] },
  });
export function flipSwitch(option: RegExp) {
  fireEvent.click(composer().getByRole("button", { name: "Send options" }));
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: option }));
  fireEvent.keyDown(document, { key: "Escape" });
}
