import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { preloadAllViewChunks } from "./lib/viewChunks";
import { sampleData } from "./data/sampleData";
import { renderMermaidPngDataUrl } from "./lib/mermaidRender";

// Pages that load on first visit are loaded up front, so each test draws
// them as it did when they were part of the main bundle.
beforeAll(() => preloadAllViewChunks(), 120_000);

vi.mock("./lib/mermaidRender", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/mermaidRender")>()),
  renderMermaidPngDataUrl: vi.fn(),
}));

// One reply sent from chat to Drafts makes one account draft, however often
// the Drafts workspace is mounted afterwards; sending it again on purpose
// makes another.

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}

function serverDraft(id: string, title: string, content: string, kind: string) {
  const now = "2026-12-01T12:00:00Z";
  return {
    document: { id, tenant_id: "tenant-example", owner_user_id: "user-admin", matter_id: null, title, kind, current_revision: 1, created_at: now, updated_at: now },
    revision: { draft_id: id, tenant_id: "tenant-example", owner_user_id: "user-admin", revision: 1, title, content, content_sha256: "0".repeat(64), sanitizer_version: "sanitized-html-v1", created_at: now },
  };
}

const SHARING = { owner: { id: "user-admin", display_name: "Alex Morgan", email: "alex@example.test" }, role: "owner", can_manage: true, matter_bound: false, groups: [], people: [] };

function seedChat(reply = "# Harbor memo\n\nThe light at dawn.") {
  window.localStorage.setItem("aperture-session-user-id", "user-admin");
  window.localStorage.setItem(
    "aperture-chats-v2-user-admin",
    JSON.stringify([
      {
        id: "thread-harbor",
        owner_user_id: "user-admin",
        title: "Harbor chat",
        model_id: "gpt-4o-mini",
        group_id: "group-litigation",
        pinned: false,
        used_agent: false,
        updated_at: "12:00 PM",
        messages: [{ id: "response-harbor", role: "assistant", content: reply, createdAt: "12:00 PM", status: "ok" }],
      },
    ]),
  );
}

/** The account: counts the drafts it is asked to create. */
function installAccount() {
  const creates: string[] = [];
  const kinds: string[] = [];
  const contents: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.includes("/api/bootstrap")) return json(sampleData);
    if (url.includes("/api/server-time")) return json({ unix: Math.floor(Date.now() / 1000) });
    const sharing = url.match(/\/api\/drafts\/([^/?]+)\/sharing$/);
    if (sharing) return json({ draft_id: sharing[1], ...SHARING });
    if (/\/api\/drafts$/.test(url) && method === "GET") return json([]);
    if (/\/api\/drafts$/.test(url) && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { title?: string; content?: string; kind?: string };
      creates.push(body.title ?? "");
      kinds.push(body.kind ?? "document");
      contents.push(body.content ?? "");
      return json(serverDraft(`draft-${creates.length}`, body.title ?? "Untitled", body.content ?? "", body.kind ?? "document"), 201);
    }
    return new Response("Unavailable", { status: 503 });
  }));
  return { creates, kinds, contents };
}

const pause = (ms: number) => act(() => new Promise((resolve) => window.setTimeout(resolve, ms)));
const saveStatus = () => screen.getByRole("status", { name: "Save status" });

async function transferReply(format: RegExp = /^Word document/) {
  fireEvent.click(await screen.findByRole("button", { name: "Harbor chat", exact: true }));
  fireEvent.click(await screen.findByRole("button", { name: "Transfer response to Drafts" }));
  fireEvent.click(screen.getByRole("menuitem", { name: format }));
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));
}

async function backToChat() {
  fireEvent.click(screen.getByRole("button", { name: "Back to chat" }));
  await waitFor(() => expect(window.location.pathname).not.toBe("/drafts"));
  expect(screen.queryByRole("status", { name: "Save status" })).toBeNull();
}

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("aperture-ask-when-unclear-user-admin", "off");
  window.history.pushState({}, "", "/");
  seedChat();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.pushState({}, "", "/");
});

test.each([
  ["Word document", /^Word document/, "document"],
  ["Slide deck", /^Slide deck/, "deck"],
  ["Spreadsheet", /^Spreadsheet/, "spreadsheet"],
] as const)("going back to chat and then pressing the browser's Back button does not make a second account draft (%s)", async (_label, format, kind) => {
  const account = installAccount();
  render(<StrictMode><App /></StrictMode>);
  await transferReply(format);
  await backToChat();

  act(() => {
    window.history.replaceState({}, "", "/drafts");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await waitFor(() => expect(screen.getByRole("status", { name: "Save status" })).toBeInTheDocument());
  await pause(50);

  expect(account.creates).toEqual(["Harbor chat"]);
  expect(account.kinds).toEqual([kind]);
}, 15_000);

test("sending the same reply to Drafts again on purpose makes a second account draft", async () => {
  const account = installAccount();
  render(<App />);
  await transferReply();
  await backToChat();

  await transferReply();
  await pause(50);

  expect(account.creates).toEqual(["Harbor chat", "Harbor chat"]);
}, 15_000);

// A 4x2 PNG: what the diagram renderer hands back.
const DIAGRAM_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAYAAAB/qH1jAAAAEUlEQVR42mP8z8DwnwEJMAIAKAYB/2bsWJMAAAAASUVORK5CYII=";

test("a reply with a diagram sent as a slide deck makes one account draft, with the diagram on its own slide", async () => {
  vi.mocked(renderMermaidPngDataUrl).mockResolvedValue(DIAGRAM_PNG);
  seedChat("# Harbor memo\n\n## Intake\n\n```mermaid\nflowchart LR\n  A[Dock] --> B[Survey]\n```\n\nAfter the diagram.");
  const account = installAccount();
  render(<StrictMode><App /></StrictMode>);
  await transferReply(/^Slide deck/);
  await pause(50);

  expect(account.creates).toEqual(["Harbor chat"]);
  expect(account.kinds).toEqual(["deck"]);
  const deck = JSON.parse(account.contents[0]) as { slides: Array<{ layout: string; title?: Array<{ text: string }>; image?: { src: string } }> };
  const pictures = deck.slides.filter((slide) => slide.layout === "image-caption");
  expect(pictures.map((slide) => [slide.title?.map((run) => run.text).join(""), slide.image?.src])).toEqual([["Intake", DIAGRAM_PNG]]);
  expect(screen.queryByText(/open the draft until diagrams appear/)).toBeNull();
}, 15_000);
