import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { sampleData } from "./data/sampleData";
import { setSessionToken } from "./lib/api";
import { preloadAllViewChunks } from "./lib/viewChunks";

/* Opening a chat by its address, and what signing out leaves behind. */

beforeAll(() => preloadAllViewChunks(), 120_000);

const SESSION_KEY = "aperture-session-user-id";
const JANE = sampleData.users.find((user) => user.id === "user-admin")!;
const CASEY = sampleData.users.find((user) => user.role === "USER")!;
const chatsKey = (userId: string) => `aperture-chats-v2-${userId}`;

const chat = (id: string, words: string, owner = JANE.id) => ({
  id,
  tenant_id: sampleData.currentTenant.id,
  owner_user_id: owner,
  title: `Chat ${id}`,
  model_id: "gpt-4o-mini",
  group_id: null,
  pinned: false,
  archived: false,
  used_agent: false,
  updated_at: "2026-09-04T12:00:00Z",
  last_read_message_id: null,
  messages: [{ id: `m-${id}`, role: "user", content: words, createdAt: "12:00 PM", status: "ok" }],
});

/** The server: the chats it lists, those it holds but does not list, and
 * whether it takes saves. */
function serve(listed: ReturnType<typeof chat>[], unlisted: ReturnType<typeof chat>[] = []) {
  const state = { me: JANE, savesWork: true, findsWork: true, saved: [] as string[] };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const chatId = url.pathname.match(/^\/api\/chat\/threads\/([^/]+)$/)?.[1];
    if (url.pathname === "/api/bootstrap") return json({ ...sampleData, me: state.me });
    if (url.pathname === "/api/auth/options") {
      return json({ local_auth_enabled: true, password_auth_enabled: true, bootstrap_required: false, providers: [] });
    }
    if (url.pathname === "/api/auth/login") return json({ user: state.me, bootstrap: { ...sampleData, me: state.me } });
    if (url.pathname === "/api/chat/threads") return json(state.me === JANE ? listed : []);
    if (chatId && (init?.method === "PUT" || init?.method === "PATCH")) {
      if (!state.savesWork) return json({ detail: "Unavailable" }, 503);
      state.saved.push(chatId);
      return json({ ...listed.find((item) => item.id === chatId), ...JSON.parse(String(init.body)), id: chatId });
    }
    if (chatId) {
      if (!state.findsWork) return json({ detail: "Unavailable" }, 503);
      const found = [...listed, ...unlisted].find((item) => item.id === chatId);
      return found ? json(found) : json({ detail: "This chat is not available." }, 404);
    }
    if (url.pathname === "/api/search") {
      return json({ query: "lease", sections: [{ kind: "chat", title: "Chats", results: ["elsewhere", "vanished"].map((id) => ({
        id, kind: "chat", title: `Chat ${id}`, snippet: "", score: 1, metadata: {}, navigation: { view: "chat", thread_id: id },
      })) }] });
    }
    return json([]);
  }));
  return state;
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  setSessionToken(null);
  window.localStorage.setItem(SESSION_KEY, JANE.id);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  window.localStorage.clear();
  window.history.pushState({}, "", "/");
});

async function pickSearchResult(name: RegExp) {
  fireEvent.click(await screen.findByRole("button", { name: "Search", exact: true }));
  fireEvent.change(within(screen.getByRole("dialog", { name: "Search past work" })).getByRole("combobox"), { target: { value: "lease" } });
  fireEvent.click(await screen.findByRole("option", { name }));
}

test("a search result this browser has not loaded opens as that chat, never as a blank one", async () => {
  window.history.pushState({}, "", "/chat/here");
  serve([chat("here", "The chat on screen.")], [chat("elsewhere", "Written in another browser.")]);
  render(<App />);
  await screen.findByText("The chat on screen.");
  await pickSearchResult(/Chat elsewhere/);
  expect(screen.getByText("Opening the chat…")).toBeInTheDocument();
  expect(await screen.findByText("Written in another browser.")).toBeInTheDocument();
  expect(screen.queryByText("Opening the chat…")).not.toBeInTheDocument();
  expect(window.location.pathname).toBe("/chat/elsewhere");
});

test.each([
  ["is gone", true, /That chat is not available/],
  ["cannot be reached", false, /That chat could not be opened/],
])("a search result whose chat %s says so and stays put", async (_case, findsWork, words) => {
  window.history.pushState({}, "", "/chat/here");
  const server = serve([chat("here", "The chat on screen.")]);
  render(<App />);
  await screen.findByText("The chat on screen.");
  server.findsWork = findsWork;
  await pickSearchResult(/Chat vanished/);
  expect(await screen.findByText(words)).toBeInTheDocument();
  expect(screen.getByText("The chat on screen.")).toBeInTheDocument();
  expect(window.location.pathname).toBe("/chat/here");
});

test("a link to a chat the list did not include is fetched and opened", async () => {
  window.history.pushState({}, "", "/chat/elsewhere");
  serve([chat("here", "The chat on screen.")], [chat("elsewhere", "Written in another browser.")]);
  render(<App />);
  expect(await screen.findByText("Written in another browser.")).toBeInTheDocument();
  expect(window.location.pathname).toBe("/chat/elsewhere");
});

const signOut = async () => {
  fireEvent.click(await screen.findByRole("button", { name: /Account:/ }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Account" })).getByRole("button", { name: /Sign out/ }));
};
const everythingStored = () =>
  [localStorage, sessionStorage]
    .flatMap((storage) => Array.from({ length: storage.length }, (_, index) => storage.getItem(storage.key(index)!)))
    .join("\n");

test("signing out takes the chats off this computer", async () => {
  window.history.pushState({}, "", "/chat/here");
  serve([chat("here", "Privileged advice about the lease.")]);
  render(<App />);
  await screen.findByText("Privileged advice about the lease.");
  await waitFor(() => expect(everythingStored()).toContain("Privileged advice"));
  await signOut();
  expect(await screen.findByRole("heading", { name: "Sign in to continue" })).toBeInTheDocument();
  expect(everythingStored()).not.toContain("Privileged advice");
});

/** Jane at work with one chat this browser could not send. */
async function withAnUnsentChat() {
  const server = serve([]);
  server.savesWork = false;
  localStorage.setItem(chatsKey(JANE.id), JSON.stringify([{ ...chat("mine", "Never reached the account."), syncPending: true }]));
  render(<App />);
  await screen.findByRole("button", { name: /Account:/ });
  return server;
}

test("signing out sends what is waiting first", async () => {
  const server = await withAnUnsentChat();
  server.savesWork = true;
  await signOut();
  expect(await screen.findByRole("heading", { name: "Sign in to continue" })).toBeInTheDocument();
  expect(server.saved).toContain("mine");
  expect(everythingStored()).not.toContain("Never reached");
});

test("what cannot be sent is named, and the person chooses", async () => {
  const server = await withAnUnsentChat();
  await signOut();
  const question = await screen.findByRole("dialog", { name: "Sign out before everything is sent?" });
  expect(question).toHaveTextContent("1 chat");
  fireEvent.click(within(question).getByRole("button", { name: "Try sending again" }));
  expect(await within(question).findByText(/still could not be sent/)).toBeInTheDocument();
  expect(everythingStored()).toContain("Never reached");

  fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("button", { name: /Account:/ })).toBeInTheDocument();

  await signOut();
  const again = await screen.findByRole("dialog", { name: "Sign out before everything is sent?" });
  server.savesWork = true;
  fireEvent.click(within(again).getByRole("button", { name: "Try sending again" }));
  expect(await screen.findByRole("heading", { name: "Sign in to continue" })).toBeInTheDocument();
  expect(server.saved).toContain("mine");
});

test("signing out anyway removes even what was not sent", async () => {
  await withAnUnsentChat();
  await signOut();
  const question = await screen.findByRole("dialog", { name: "Sign out before everything is sent?" });
  fireEvent.click(within(question).getByRole("button", { name: "Sign out anyway" }));
  expect(await screen.findByRole("heading", { name: "Sign in to continue" })).toBeInTheDocument();
  expect(everythingStored()).not.toContain("Never reached");
});

test("another person signing in finds nothing the last one left", async () => {
  localStorage.setItem(chatsKey(CASEY.id), JSON.stringify([chat("theirs", "Casey's own words.", CASEY.id)]));
  localStorage.setItem(chatsKey("user-someone-else"), JSON.stringify([chat("old", "Left by someone else.", "user-someone-else")]));
  localStorage.setItem(SESSION_KEY, CASEY.id);
  const server = serve([]);
  server.me = CASEY;
  render(<App />);
  await screen.findByRole("button", { name: /Account:/ });
  await waitFor(() => expect(everythingStored()).not.toContain("Left by someone else."));
});

test.each([401, 503])("a sign-in the server has not confirmed (%s) clears nobody's work", async (status) => {
  vi.stubEnv("DEV", false);
  localStorage.setItem(chatsKey("user-someone-else"), JSON.stringify([chat("old", "Left by someone else.", "user-someone-else")]));
  vi.stubGlobal("fetch", vi.fn(async () => new Response("Unavailable", { status })));
  render(<App />);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
  expect(everythingStored()).toContain("Left by someone else.");
});

test("signing out in one tab signs the other out too", async () => {
  window.history.pushState({}, "", "/chat/here");
  serve([chat("here", "Privileged advice about the lease.")]);
  render(<App />);
  await screen.findByText("Privileged advice about the lease.");
  localStorage.removeItem(chatsKey(JANE.id));
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key: chatsKey(JANE.id), newValue: null })); });
  expect(await screen.findByRole("heading", { name: "Sign in to continue" })).toBeInTheDocument();
  expect(everythingStored()).not.toContain("Privileged advice");
});
