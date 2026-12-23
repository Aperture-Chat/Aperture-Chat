import { act, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { preloadAllViewChunks } from "./lib/viewChunks";
import { PlatformConsole } from "./components/PlatformConsole";
import { sampleData } from "./data/sampleData";
import { clearComposerDrafts } from "./lib/composerDrafts";
import { forgetServerClock } from "./lib/serverClock";

// Pages that load on first visit are loaded up front, so each test draws
// them as it did when they were part of the main bundle.
beforeAll(() => preloadAllViewChunks(), 120_000);

const CANNED = "Mocked compliance review: four key risks identified across the draft.";
const SESSION_STORAGE_KEY = "aperture-session-user-id";
const originalCreateObjectUrl = URL.createObjectURL;
const originalRevokeObjectUrl = URL.revokeObjectURL;
let chatRequests: Array<Record<string, unknown>> = [];
let uploadRequests: Array<{
  name: string;
  type: string;
  tenantId: FormDataEntryValue | null;
}> = [];
let cloudListRequests: string[];
let cloudImportRequests: Array<Record<string, unknown>>;
let feedbackRequests: Array<Record<string, unknown>>;
/** Statuses the next rating requests are answered with; 200 once it runs out. */
let feedbackStatuses: number[];
/** Chat saves fail by default, as they do with no server behind the app. */
let threadSavesSucceed = false;
let threadSaves: Array<Record<string, unknown>>;
/** Rating and chat-save requests in the order the app made them. */
let ratingAndSaveCalls: string[];
let previewRequests: string[];
let assistantReply = CANNED;
let chatCompletionGate: Promise<void> | null = null;
let completionUsage: Record<string, number> = {};
let completionCitations: Array<Record<string, unknown>> = [];
let objectUrlSequence = 0;

beforeEach(() => {
  // Each test's fetch mock is its own platform clock.
  forgetServerClock();
  window.localStorage.clear();
  // Unsent messages outlive the page; each test starts with none.
  clearComposerDrafts("user-admin");
  window.localStorage.setItem(SESSION_STORAGE_KEY, "user-admin");
  chatRequests = [];
  uploadRequests = [];
  cloudListRequests = [];
  cloudImportRequests = [];
  feedbackRequests = [];
  feedbackStatuses = [];
  threadSavesSucceed = false;
  threadSaves = [];
  ratingAndSaveCalls = [];
  previewRequests = [];
  assistantReply = CANNED;
  chatCompletionGate = null;
  completionUsage = {};
  completionCitations = [];
  objectUrlSequence = 0;
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => `blob:attachment-preview-${++objectUrlSequence}`),
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: vi.fn(),
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/time")) {
        return new Response(
          JSON.stringify({
            iso: "2026-07-03T02:30:00+00:00",
            unix: 1783045800,
            timezone: "UTC",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/chat/feedback")) {
        const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
        feedbackRequests.push(body);
        ratingAndSaveCalls.push("rating");
        const feedbackStatus = feedbackStatuses.shift() ?? 200;
        if (feedbackStatus !== 200) {
          return new Response(JSON.stringify({ detail: "The rating was refused." }), {
            status: feedbackStatus,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(
          JSON.stringify({
            id: "feedback-server-1",
            tenant_id: "tenant-example",
            user_id: "user-admin",
            user_name: "Admin",
            thread_id: body.thread_id,
            thread_title: body.thread_title ?? "",
            message_id: body.message_id,
            rating: body.rating,
            comment: body.comment ?? "",
            message_preview: body.message_preview ?? "",
            model_id: body.model_id ?? "",
            created_at: "2026-07-03T02:30:00Z",
            updated_at: "2026-07-03T02:30:00Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (/\/api\/chat\/threads\/[^/]+$/.test(url) && init?.method === "PUT") {
        ratingAndSaveCalls.push("save");
        if (threadSavesSucceed) {
          const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
          const saved = { id: decodeURIComponent(url.split("/").pop() ?? ""), owner_user_id: "user-admin", ...body };
          threadSaves.push(saved);
          return new Response(JSON.stringify(saved), { status: 200, headers: { "Content-Type": "application/json" } });
        }
      }
      if (url.includes("/api/tools/") && url.endsWith("/approve")) {
        const configId = url.split("/api/tools/")[1].split("/")[0];
        return new Response(
          JSON.stringify({
            tool_config_id: configId,
            name: configId,
            approval_token: `approval-${configId}`,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/chat/cloud-attachments/google-drive/items")) {
        const parsed = new URL(url, "http://aperture.test");
        cloudListRequests.push(parsed.searchParams.get("tenant_id") ?? "");
        return new Response(
          JSON.stringify([
            {
              id: "drive-policy-1",
              name: "Drive policy memo.txt",
              kind: "Text",
              item_type: "file",
              mime_type: "text/plain",
              size: "42 B",
              size_bytes: 42,
              source_type: "google-drive",
              source_uri: "gdrive://files/drive-policy-1",
              modified_at: "2026-07-03T12:00:00Z",
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/chat/cloud-attachments/google-drive/attachments")) {
        const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
        cloudImportRequests.push(body);
        return new Response(
          JSON.stringify([
            {
              id: "cloud-drive-policy",
              tenant_id: "tenant-example",
              owner_user_id: "user-admin",
              name: "Drive policy memo.txt",
              size: "42 B",
              kind: "Text",
              mime_type: "text/plain",
              size_bytes: 42,
              source_type: "google-drive",
              source_uri: "gdrive://files/drive-policy-1",
              status: "attached",
              uploaded_at: "Now",
              text_preview: "Drive policy memo text.",
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (/\/api\/chat\/attachments\/[^/]+\/preview$/.test(url)) {
        previewRequests.push(url);
        return new Response(new Uint8Array([82, 73, 70, 70]), {
          status: 200,
          headers: { "Content-Type": "image/webp" },
        });
      }
      if (url.endsWith("/api/chat/attachments")) {
        const form = init?.body as FormData;
        const file = form.get("file");
        const name = file instanceof File ? file.name : "brief.pdf";
        const type = file instanceof File ? file.type : "application/pdf";
        const size = file instanceof File ? file.size : 11;
        const kind = type.startsWith("image/")
          ? "Image"
          : name.endsWith(".docx") || name.endsWith(".doc")
            ? "Word"
            : "PDF";
        uploadRequests.push({ name, type, tenantId: form.get("tenant_id") });
        return new Response(
          JSON.stringify({
            id: "upload-brief",
            tenant_id: "tenant-example",
            owner_user_id: "user-admin",
            name,
            size: "11 B",
            kind,
            mime_type: type,
            size_bytes: size,
            source_type: "upload",
            source_uri: "upload://upload-brief",
            status: "uploaded",
            uploaded_at: "Now",
            text_preview: kind === "Word" ? "Extracted scenario text from the Word document." : null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/chat/complete")) {
        let body: Record<string, unknown> = {};
        if (typeof init?.body === "string") {
          body = JSON.parse(init.body) as Record<string, unknown>;
          chatRequests.push(body);
        }
        // Mirrors the backend contract: a blocked/failed ad-hoc URL fails the
        // whole request explicitly before any model call.
        const fetchUrlList = Array.isArray(body.fetch_urls) ? (body.fetch_urls as string[]) : [];
        if (fetchUrlList.includes("https://blocked.example.com/page")) {
          return new Response(
            JSON.stringify({ detail: "The web page could not be fetched: the address is not allowed." }),
            { status: 422, headers: { "Content-Type": "application/json" } },
          );
        }
        if (chatCompletionGate) {
          await chatCompletionGate;
        }
        const attachmentIds = Array.isArray(body.attachment_ids) ? body.attachment_ids : [];
        return new Response(
          JSON.stringify({
            id: "test",
            choices: [
              {
                index: 0,
                message: { role: "assistant", content: assistantReply },
              },
            ],
            citations: [
              ...(attachmentIds.length
                ? [
                    {
                      id: "cite-upload-brief",
                      source_name: "brief.pdf",
                      source_type: "upload",
                      source_uri: "upload://upload-brief",
                      snippet: "Uploaded PDF file (11 B) available to this chat turn.",
                    },
                  ]
                : []),
              ...completionCitations,
            ],
            model: "gpt-4o",
            usage: completionUsage,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      // Bootstrap (and anything else) fails so the app falls back to bundled sample data.
      return new Response("unavailable", { status: 500 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  // The shell keeps the open thread in the URL; reset it between tests.
  window.history.pushState({}, "", "/");
  if (originalCreateObjectUrl) {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: originalCreateObjectUrl,
    });
  } else {
    Reflect.deleteProperty(URL, "createObjectURL");
  }
  if (originalRevokeObjectUrl) {
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: originalRevokeObjectUrl,
    });
  } else {
    Reflect.deleteProperty(URL, "revokeObjectURL");
  }
});

function readBlobText(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Unable to read blob"));
    reader.readAsText(blob);
  });
}

/** A hand-driven SSE response: tests push deltas and completion markers one
 * at a time to observe the pending bubble between tokens. */
function stagedSseResponse() {
  const encoder = new TextEncoder();
  let pushChunk!: (event: string) => void;
  let closeStream!: () => void;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      pushChunk = (event: string) => controller.enqueue(encoder.encode(event));
      closeStream = () => controller.close();
    },
  });
  return {
    response: new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } }),
    push: (event: string) => pushChunk(event),
    close: () => closeStream(),
  };
}

function stubSseChatFetch(sse: ReturnType<typeof stagedSseResponse>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/chat/complete")) return sse.response;
      // Bootstrap and everything else fails so the app uses bundled sample data.
      return new Response("unavailable", { status: 500 });
    }),
  );
}

/** Render the app and wait for the workspace shell: the session-restore
 * screen paints first while bootstrap data loads, so the sidebar is not
 * available synchronously after render. */
async function renderApp() {
  const view = render(<App />);
  await screen.findByRole("button", { name: "New chat" });
  return view;
}

function chatSidebar() {
  return document.querySelector(".sidebar") as HTMLElement;
}

/** Document and deck requests wait on an inline Drafts-or-chat choice. */
async function keepRequestInChat() {
  fireEvent.click(await screen.findByRole("button", { name: "Continue in chat" }));
}

function sendFromComposer(text: string) {
  const textarea = screen.getByLabelText("Message");
  fireEvent.change(textarea, { target: { value: text } });
  fireEvent.keyDown(textarea, { key: "Enter" });
}

function draftRequests() {
  return chatRequests.filter((request) => request.surface === "draft");
}

function requestText(request: Record<string, unknown> | undefined) {
  const messages = (request?.messages ?? []) as Array<{ content?: unknown }>;
  return messages.map((message) => String(message.content ?? "")).join("\n");
}

/** Opens a sidebar chat row's "More actions" menu and picks one action. */
function chooseChatRowAction(sidebar: HTMLElement, action: string, title?: string) {
  const trigger = title
    ? within(sidebar).getByRole("button", { name: `More actions for ${title}` })
    : within(sidebar).getAllByRole("button", { name: /^More actions for / })[0];
  fireEvent.click(trigger);
  // The menu is portaled to the top layer, outside the sidebar.
  fireEvent.click(screen.getByRole("menuitem", { name: action }));
}

test("image-only branding keeps the wordmark in the welcome area and a separate reply icon", async () => {
  const tenant = sampleData.currentTenant;
  sampleData.currentTenant = { ...tenant, chat_brand_name: "", logo_url: "/wordmark.png", icon_url: "/square.png" };
  try {
    await renderApp();
    const identity = document.querySelector(".empty-brand-identity") as HTMLElement;
    expect(identity.textContent).toBe("");
    expect(identity.querySelector("img")).toHaveAttribute("src", "/wordmark.png");
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Review this policy." } });
    fireEvent.keyDown(screen.getByLabelText("Message"), { key: "Enter" });
    expect(await screen.findByText(CANNED)).toBeInTheDocument();
    expect(document.querySelector(".message-brand-logo")).toHaveAttribute("src", "/square.png");
    const assistant = document.querySelector(".assistant-message") as HTMLElement;
    expect(assistant.querySelector(".message-meta strong")).toBeNull();
  } finally {
    sampleData.currentTenant = tenant;
  }
});

test("signing in asks the server for the chat list once, after the account's workspace is known", async () => {
  const realFetch = globalThis.fetch;
  const order: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const path = new URL(url, "http://aperture.test").pathname;
      if (path === "/api/chat/threads" && (init?.method ?? "GET") === "GET") order.push("threads");
      if (path === "/api/bootstrap" || path === "/api/auth/session") order.push("workspace");
      return realFetch(input, init);
    }),
  );
  await renderApp();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  expect(order.filter((step) => step === "threads")).toHaveLength(1);
  expect(order.indexOf("workspace")).toBeLessThan(order.indexOf("threads"));
});

test("real chat flow: send, render assistant reply, list in Recent, and persist", async () => {
  await renderApp();

  // No demo chats are seeded — the chat history starts empty.
  const sidebar = chatSidebar();
  expect(await screen.findByText("Your conversations will appear here.")).toBeInTheDocument();

  // Start a fresh chat and type into the live composer.
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, {
    target: { value: "Is this policy compliant?" },
  });
  fireEvent.keyDown(textarea, { key: "Enter" });

  // The user's message and the assistant reply both render in the conversation.
  expect(await screen.findByText(CANNED)).toBeInTheDocument();
  const conversation = document.querySelector(".message-list") as HTMLElement;
  expect(within(conversation).getByText("Is this policy compliant?")).toBeInTheDocument();

  // The new chat now appears in the sidebar, titled from the first message.
  expect(within(sidebar).getByText("Is this policy compliant?")).toBeInTheDocument();

  // The conversation is persisted to localStorage keyed by persona.
  await waitFor(() => {
    const raw = window.localStorage.getItem("aperture-chats-v2-user-admin");
    expect(raw).toContain(CANNED);
    expect(raw).toContain('"createdAtIso":"2026-07-03T02:30:00+00:00"');
  });
  expect(chatRequests[0].surface).toBe("chat");
  expect(chatRequests[0].client_started_at).toBe("2026-07-03T02:30:00+00:00");
});

test("the first completed exchange automatically receives a subject-based AI title", async () => {
  const requestOrder: string[] = [];
  const generatedTitleRequests: string[] = [];
  const observedRequests: string[] = [];
  let latestSavedThread: Record<string, unknown> = {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      observedRequests.push(`${init?.method ?? "GET"} ${url}`);
      if (url.includes("/api/time")) {
        return Response.json({
          iso: "2026-07-03T02:30:00+00:00",
          unix: 1783045800,
          timezone: "UTC",
        });
      }
      if (url.includes("/api/chat/complete")) {
        return Response.json({
          id: "test-subject-title",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: "Here is the Artemis II mission paper." },
            },
          ],
          citations: [],
          model: "gpt-4o-mini",
          usage: {},
        });
      }
      if (/\/api\/chat\/threads\/[^/?]+$/.test(url) && init?.method === "PUT") {
        requestOrder.push("save");
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        latestSavedThread = {
          ...body,
          id: url.split("/threads/")[1],
          tenant_id: "tenant-example",
          owner_user_id: "user-admin",
        };
        return Response.json(latestSavedThread);
      }
      if (url.includes("/title/generate") && init?.method === "POST") {
        requestOrder.push("generate");
        generatedTitleRequests.push(url);
        return Response.json({
          ...latestSavedThread,
          title: "Artemis II Mission Research Paper",
          updated_at: "Just now",
        });
      }
      return new Response("unavailable", { status: 500 });
    }),
  );

  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, {
    target: {
      value: "I would like you to create a 15-page paper on the Artemis II mission with astronaut biographies.",
    },
  });
  fireEvent.keyDown(textarea, { key: "Enter" });
  await keepRequestInChat();

  await waitFor(() => {
    expect(generatedTitleRequests, observedRequests.join("\n")).toHaveLength(1);
  });
  expect(await screen.findByRole("heading", { name: "Artemis II Mission Research Paper" })).toBeInTheDocument();
  const sidebar = chatSidebar();
  expect(within(sidebar).getByText("Artemis II Mission Research Paper")).toBeInTheDocument();
  expect(requestOrder.at(-1)).toBe("generate");
  expect(generatedTitleRequests).toHaveLength(1);
  expect(generatedTitleRequests[0]).toContain(
    "expected_title=I%20would%20like%20you%20to%20create%20a",
  );
});

test("streams the reply into the pending bubble token by token", async () => {
  const sse = stagedSseResponse();
  stubSseChatFetch(sse);
  await renderApp();

  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Stream a short answer." } });
  fireEvent.keyDown(textarea, { key: "Enter" });

  // The first tokens render while the reply is still pending — below the
  // activity trace, which keeps working through its steps alongside the
  // streamed text.
  sse.push('data: {"delta":"Oak trees grow "}\n\n');
  expect(await screen.findByText(/Oak trees grow/)).toBeInTheDocument();
  expect(screen.getByText(/is working/)).toBeInTheDocument();
  expect(screen.getByText(/Writing reply/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Stop this response" })).toBeInTheDocument();

  sse.push('data: {"delta":"slowly and live for centuries."}\n\n');
  expect(await screen.findByText(/live for centuries\./)).toBeInTheDocument();
  expect(screen.getByText(/Writing reply/)).toBeInTheDocument();

  sse.push('data: {"done":true,"citations":[],"usage":null}\n\n');
  sse.push("data: [DONE]\n\n");
  sse.close();

  // Completion swaps the streaming chrome for the normal finished message.
  await waitFor(() => {
    expect(screen.queryByText(/Writing reply/)).not.toBeInTheDocument();
  });
  expect(screen.getByText(/Oak trees grow slowly and live for centuries\./)).toBeInTheDocument();
});

test("the work trace grows from what the API reports and the reply itself, then settles with checks", async () => {
  const sse = stagedSseResponse();
  const savedThreads: Array<{ messages?: Array<{ role: string; status?: string; activityTrace?: Array<{ id: string }> }> }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/chat/complete")) return sse.response;
      if (/\/api\/chat\/threads\/[^/]+$/.test(url) && init?.method === "PUT") savedThreads.push(JSON.parse(String(init.body)));
      return new Response("unavailable", { status: 500 });
    }),
  );
  await renderApp();

  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  sendFromComposer("Stream a short answer.");

  // The timeline is open while the reply runs, and each step lands in turn.
  const running = await screen.findByRole("status", { name: "Aperture Chat activity trace" });
  const runningSteps = within(running).getByRole("list", { name: "Steps so far" });
  expect(await within(runningSteps).findByText("Thinking", {}, { timeout: 3000 })).toBeInTheDocument();
  expect(within(running).getByText("Start writing the reply")).toBeInTheDocument();

  sse.push('data: {"activity":{"kind":"knowledge","passages":3,"sources":1}}\n\n');
  sse.push('data: {"delta":"## Plan\\n\\nOak trees"}\n\n');
  expect(await within(runningSteps).findByText("Found 3 passages in workspace knowledge", {}, { timeout: 3000 })).toBeInTheDocument();
  expect(within(runningSteps).queryByText("Drafting “Plan”")).not.toBeInTheDocument();
  expect(await within(runningSteps).findByText("Drafting “Plan”", {}, { timeout: 3000 })).toBeInTheDocument();
  expect(within(running).getByText("Check the work and finish")).toBeInTheDocument();

  sse.push('data: {"delta":"\\n\\n```html\\n<!doctype html>\\n<html>"}\n\n');
  fireEvent.click(within(running).getByRole("button", { name: "Collapse work trace" }));
  expect(await within(running).findByText("Writing html · 2 lines", {}, { timeout: 3000 })).toBeInTheDocument();
  fireEvent.click(within(running).getByRole("button", { name: "Expand work trace" }));

  sse.push('data: {"delta":"\\n</html>\\n```\\n\\nDone [K1]."}\n\n');
  sse.push(
    'data: {"activity":{"kind":"requirements","phase":"checked","checks":[{"label":"Include a markdown table","met":false}]}}\n\n',
  );
  sse.push(
    'data: {"done":true,"citations":[{"id":"k1","source_name":"Policy","source_type":"knowledge","source_uri":"kb://p","snippet":"","k_index":1}],"usage":null}\n\n',
  );
  sse.push("data: [DONE]\n\n");
  sse.close();

  // The same open timeline carries over into the finished reply; opening it
  // again by hand lays out every step at once.
  const finished = await screen.findByRole("region", { name: "Aperture Chat activity trace" });
  expect(within(finished).getByText(/^\d+ steps · 3 checks passed · 1 flag$/)).toBeInTheDocument();
  expect(within(finished).getByRole("list", { name: "Steps" })).toBeInTheDocument();
  fireEvent.click(within(finished).getByRole("button", { name: "Collapse work trace" }));
  fireEvent.click(within(finished).getByRole("button", { name: "Expand work trace" }));
  for (const label of [
    "Found 3 passages in workspace knowledge",
    "Drafted “Plan”",
    "Wrote html",
    "Not met: Include a markdown table",
    "Code blocks are complete",
    "HTML page is complete",
    "Every citation links to a source",
    "Delivered the reply",
  ]) {
    expect(within(finished).getByText(label)).toBeInTheDocument();
  }

  // The settled trace is what the thread saves (ids, labels, details only).
  await waitFor(() => {
    const reply = savedThreads.at(-1)?.messages?.find((message) => message.role === "assistant");
    expect(reply?.status).toBe("ok");
    expect(reply?.activityTrace?.map((step) => step.id)).toEqual(
      expect.arrayContaining(["knowledge:hits", "code:c1", "flag:req-1", "check:html-1", "done:reply"]),
    );
  });
});

test("a failed stream keeps the streamed text and shows a compact failure note", async () => {
  const sse = stagedSseResponse();
  stubSseChatFetch(sse);
  await renderApp();

  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Stream a short answer." } });
  fireEvent.keyDown(textarea, { key: "Enter" });

  sse.push('data: {"delta":"# Peptides\\n\\nGLP-1 drugs are only the beginning."}\n\n');
  await screen.findByText(/GLP-1 drugs are only the beginning\./);
  sse.push('data: {"error":"OpenRouter did not return a completion: HTTP 400","retryable":false}\n\n');
  sse.close();

  // The streamed text survives as rendered markdown (the heading proves it
  // is not one flat error paragraph) with the failure as a compact note.
  expect(
    await screen.findByText("OpenRouter did not return a completion: HTTP 400"),
  ).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Peptides" })).toBeInTheDocument();
  expect(screen.getByText(/GLP-1 drugs are only the beginning\./)).toBeInTheDocument();
});

test("reloads a pending chat and continues the partial reply", async () => {
  assistantReply = "the rest of the draft.";
  window.localStorage.setItem(
    "aperture-chats-v2-user-admin",
    JSON.stringify([
      {
        id: "thread-resume-pending",
        tenant_id: "tenant-example",
        owner_user_id: "user-admin",
        title: "Artemis paper",
        model_id: "gpt-4o-mini",
        group_id: "group-litigation",
        pinned: false,
        archived: false,
        folder_id: null,
        used_agent: false,
        updated_at: "Just now",
        messages: [
          {
            id: "msg-user-resume",
            role: "user",
            content: "Write the Artemis paper",
            createdAt: "9:00 AM",
            status: "ok",
          },
          {
            id: "msg-assistant-resume",
            role: "assistant",
            content: "Partial draft already streamed.",
            createdAt: "9:00 AM",
            status: "pending",
            startedAtMs: Date.now() - 5000,
          },
        ],
      },
    ]),
  );

  await renderApp();

  await waitFor(() => {
    expect(
      chatRequests.some((body) => {
        const messages = body.messages as Array<{ role: string; content: string }> | undefined;
        return (
          Array.isArray(messages) &&
          messages.some((message) =>
            message.content.includes("Continue exactly where the previous answer stopped"),
          )
        );
      }),
    ).toBe(true);
  });

  const sidebar = chatSidebar();
  fireEvent.click(within(sidebar).getByText("Artemis paper"));
  expect(await screen.findByText(/Partial draft already streamed/)).toBeInTheDocument();
  expect(await screen.findByText(/the rest of the draft/)).toBeInTheDocument();
  expect(screen.queryByText(/interrupted before it finished/)).not.toBeInTheDocument();
});

test("Stream replies toggled off keeps the finished-only pending view and persists", async () => {
  const sse = stagedSseResponse();
  stubSseChatFetch(sse);
  await renderApp();

  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  await screen.findByLabelText("Message");
  fireEvent.click(screen.getByRole("button", { name: "Send options" }));
  const streamToggle = await screen.findByRole("checkbox", { name: "Stream replies" });
  expect(streamToggle).toBeChecked();
  fireEvent.click(streamToggle);
  expect(streamToggle).not.toBeChecked();
  expect(window.localStorage.getItem("aperture-live-stream-user-admin")).toBe("off");
  fireEvent.keyDown(document, { key: "Escape" });

  const textarea = screen.getByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Stream a short answer." } });
  fireEvent.keyDown(textarea, { key: "Enter" });

  sse.push('data: {"delta":"Oak trees grow slowly."}\n\n');
  // Give the stream render throttle time to fire, then confirm the partial
  // text stays hidden while the preference is off.
  await new Promise((resolve) => setTimeout(resolve, 220));
  expect(screen.queryByText(/Oak trees grow slowly\./)).not.toBeInTheDocument();
  expect(screen.queryByText(/Writing reply/)).not.toBeInTheDocument();

  sse.push('data: {"done":true,"citations":[],"usage":null}\n\n');
  sse.push("data: [DONE]\n\n");
  sse.close();

  expect(await screen.findByText(/Oak trees grow slowly\./)).toBeInTheDocument();
});

test("a long-form prompt stays on the user-selected model", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const modelSelector = await screen.findByRole("button", { name: "Select model" });
  expect(modelSelector).toHaveTextContent("Client Update Agent");

  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, {
    target: { value: "Write a detailed multi-step report on the policy." },
  });
  fireEvent.keyDown(textarea, { key: "Enter" });
  await keepRequestInChat();

  expect(await screen.findByText(CANNED)).toBeInTheDocument();
  await waitFor(() => {
    expect(chatRequests.at(-1)?.model).toBe("agent-client-update");
  });
  expect(modelSelector).toHaveTextContent("Client Update Agent");
});

test("the composer tucks the reasoning rail inside the send options menu", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  await screen.findByRole("button", { name: "Select model" });
  // Hidden until the send options dropdown opens.
  expect(screen.queryByLabelText("Model reasoning level")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Send options" }));
  const rail = await screen.findByRole("radiogroup", { name: "Model reasoning level" });
  // Honest state: this persona's default model has no reasoning control, so
  // the rail stays disabled and says why instead of pretending to work.
  for (const stop of within(rail).getAllByRole("radio")) expect(stop).toBeDisabled();
  expect(within(rail).getByRole("radio", { name: "Balanced" })).toBeChecked();
  expect(screen.getByRole("group", { name: "Reasoning level" })).toHaveTextContent("doesn't support adjustable reasoning levels");

  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => {
    expect(screen.queryByLabelText("Model reasoning level")).not.toBeInTheDocument();
  });
});

// Fast travels as "minimal", the fast-path marker the API sends on as "low".
test.each([
  ["Fast", "Quicker answers, less time thinking.", "minimal"],
  ["Smart", "Takes more time for deeper, more thorough answers.", "high"],
])("the %s reasoning stop chosen in send options reaches the chat request", async (stop, help, effort) => {
  const model = sampleData.models.find((item) => item.id === "agent-client-update")!;
  const capabilities = model.capabilities;
  model.capabilities = { ...capabilities, supported_parameters: ["reasoning_effort"] };
  try {
    await renderApp();
    const textarea = await screen.findByLabelText("Message");
    fireEvent.click(screen.getByRole("button", { name: "Send options" }));
    const rail = await screen.findByRole("radiogroup", { name: "Model reasoning level" });
    expect(within(rail).getByRole("radio", { name: "Balanced" })).toBeChecked();
    fireEvent.click(within(rail).getByRole("radio", { name: stop }));
    expect(within(rail).getByRole("radio", { name: stop })).toBeChecked();
    expect(screen.getByRole("group", { name: "Reasoning level" })).toHaveTextContent(help);

    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.change(textarea, { target: { value: "Think this through." } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    await waitFor(() => expect(chatRequests).toHaveLength(1));
    expect(chatRequests[0].reasoning_effort).toBe(effort);
  } finally {
    model.capabilities = capabilities;
  }
});

test("Balanced asks a reasoning model for medium effort", async () => {
  const model = sampleData.models.find((item) => item.id === "agent-client-update")!;
  const capabilities = model.capabilities;
  model.capabilities = { ...capabilities, supported_parameters: ["reasoning_effort"] };
  try {
    await renderApp();
    const textarea = await screen.findByLabelText("Message");
    fireEvent.change(textarea, { target: { value: "An ordinary question." } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    await waitFor(() => expect(chatRequests).toHaveLength(1));
    expect(chatRequests[0].reasoning_effort).toBe("medium");
  } finally {
    model.capabilities = capabilities;
  }
});

/** Gives the persona's default model real reasoning control for one test. */
async function withReasoningControl(run: () => Promise<void>) {
  const model = sampleData.models.find((item) => item.id === "agent-client-update")!;
  const capabilities = model.capabilities;
  model.capabilities = { ...capabilities, supported_parameters: ["reasoning_effort"] };
  try {
    await run();
  } finally {
    model.capabilities = capabilities;
  }
}

function autoReasoningBox() {
  return screen.getByRole("checkbox", { name: "Auto: choose the reasoning level automatically" });
}

async function openSendOptions() {
  fireEvent.click(screen.getByRole("button", { name: "Send options" }));
  return screen.findByRole("radiogroup", { name: "Model reasoning level" });
}

test("Auto reasoning is off by default and the manual level is sent", async () => {
  await withReasoningControl(async () => {
    await renderApp();
    await screen.findByLabelText("Message");
    const rail = await openSendOptions();
    expect(autoReasoningBox()).not.toBeChecked();
    expect(autoReasoningBox()).toBeEnabled();
    fireEvent.click(within(rail).getByRole("radio", { name: "Smart" }));
    fireEvent.keyDown(document, { key: "Escape" });
    sendFromComposer("hi");
    await waitFor(() => expect(chatRequests).toHaveLength(1));
    expect(chatRequests[0].reasoning_effort).toBe("high");
  });
});

test("checking Auto is remembered in a later session", async () => {
  await withReasoningControl(async () => {
    const first = await renderApp();
    await screen.findByLabelText("Message");
    await openSendOptions();
    fireEvent.click(autoReasoningBox());
    expect(autoReasoningBox()).toBeChecked();
    expect(screen.getByRole("group", { name: "Reasoning level" })).toHaveTextContent(
      "Automatically adjusts depth based on each message.",
    );
    first.unmount();

    await renderApp();
    await screen.findByLabelText("Message");
    await openSendOptions();
    expect(autoReasoningBox()).toBeChecked();
  });
});

test.each([
  ["a trivial message", "thanks!", "Fast", "minimal"],
  ["a clearly complex message", "Compare the indemnification clauses and weigh the risks for our client.", "Smart", "high"],
])("with Auto on, %s is sent at the level Auto picks", async (_name, text, stop, effort) => {
  window.localStorage.setItem("aperture-reasoning-auto-user-admin", "on");
  await withReasoningControl(async () => {
    await renderApp();
    const textarea = await screen.findByLabelText("Message");
    fireEvent.change(textarea, { target: { value: text } });
    const rail = await openSendOptions();
    expect(within(rail).getByRole("radio", { name: stop })).toBeChecked();
    for (const option of within(rail).getAllByRole("radio")) expect(option).toBeDisabled();
    fireEvent.click(within(rail).getByRole("radio", { name: "Balanced" }));
    expect(within(rail).getByRole("radio", { name: stop })).toBeChecked();
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.keyDown(textarea, { key: "Enter" });
    await waitFor(() => expect(chatRequests).toHaveLength(1));
    expect(chatRequests[0].reasoning_effort).toBe(effort);
  });
});

test("unchecking Auto restores the user's own level untouched", async () => {
  await withReasoningControl(async () => {
    await renderApp();
    const textarea = await screen.findByLabelText("Message");
    fireEvent.change(textarea, { target: { value: "hi" } });
    const rail = await openSendOptions();
    fireEvent.click(within(rail).getByRole("radio", { name: "Smart" }));
    fireEvent.click(autoReasoningBox());
    expect(within(rail).getByRole("radio", { name: "Fast" })).toBeChecked();
    fireEvent.click(autoReasoningBox());
    expect(within(rail).getByRole("radio", { name: "Smart" })).toBeChecked();
    expect(within(rail).getByRole("radio", { name: "Fast" })).toBeEnabled();
    expect(screen.getByRole("group", { name: "Reasoning level" })).toHaveTextContent(
      "Takes more time for deeper, more thorough answers.",
    );
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.keyDown(textarea, { key: "Enter" });
    await waitFor(() => expect(chatRequests).toHaveLength(1));
    expect(chatRequests[0].reasoning_effort).toBe("high");
  });
});

test("Continue in chat sends at the level Auto picks for the held request", async () => {
  window.localStorage.setItem("aperture-reasoning-auto-user-admin", "on");
  await withReasoningControl(async () => {
    await renderApp();
    await screen.findByLabelText("Message");
    // The held request leaves the composer empty, which alone reads Balanced.
    sendFromComposer("Draft a memo on the indemnification risk in our vendor contract.");
    await keepRequestInChat();
    await waitFor(() => expect(chatRequests).toHaveLength(1));
    expect(chatRequests[0].reasoning_effort).toBe("high");
  });
});

test("a model without reasoning levels disables Auto and sends no effort", async () => {
  window.localStorage.setItem("aperture-reasoning-auto-user-admin", "on");
  await renderApp();
  const textarea = await screen.findByLabelText("Message");
  await openSendOptions();
  expect(autoReasoningBox()).toBeDisabled();
  expect(screen.getByRole("group", { name: "Reasoning level" })).toHaveTextContent("doesn't support adjustable reasoning levels");
  fireEvent.keyDown(document, { key: "Escape" });
  fireEvent.change(textarea, { target: { value: "Compare these two options in depth." } });
  fireEvent.keyDown(textarea, { key: "Enter" });
  await waitFor(() => expect(chatRequests).toHaveLength(1));
  // No effort travels: the request carries none for the provider to apply.
  expect(chatRequests[0].reasoning_effort ?? null).toBeNull();
});

test("composer grows with the draft, caps its height, and shrinks when cleared", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  const textarea = await screen.findByLabelText("Message");
  let measuredScrollHeight = 124;
  Object.defineProperty(textarea, "scrollHeight", {
    configurable: true,
    get: () => measuredScrollHeight,
  });

  fireEvent.change(textarea, { target: { value: "Line one\nLine two\nLine three" } });
  await waitFor(() => expect(textarea.style.height).toBe("124px"));
  expect(textarea.style.overflowY).toBe("hidden");

  measuredScrollHeight = 240;
  fireEvent.change(textarea, {
    target: { value: "A long prompt that needs more room but should not take over the conversation." },
  });
  await waitFor(() => expect(textarea.style.height).toBe("172px"));
  expect(textarea.style.overflowY).toBe("auto");

  measuredScrollHeight = 76;
  fireEvent.change(textarea, { target: { value: "" } });
  await waitFor(() => expect(textarea.style.height).toBe("76px"));
  expect(textarea.style.overflowY).toBe("hidden");
});

test("session details panel reports provider token usage and gathered sources", async () => {
  completionUsage = {
    prompt_tokens: 119,
    completion_tokens: 26,
    total_tokens: 145,
  };
  completionCitations = [
    {
      id: "cite-web-python",
      source_name: "Python.org release notes",
      source_type: "web",
      source_uri: "https://www.python.org/downloads/",
      snippet: "Python release listing.",
    },
  ];

  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, {
    target: { value: "What is the latest Python release?" },
  });
  fireEvent.keyDown(textarea, { key: "Enter" });
  expect(await screen.findByText(CANNED)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Session info" }));
  const panel = document.querySelector(".session-panel") as HTMLElement;
  expect(within(panel).getByText("Tokens used")).toBeInTheDocument();
  expect(within(panel).getByText("119 in · 26 out")).toBeInTheDocument();
  expect(within(panel).getByText("145 total")).toBeInTheDocument();
  expect(within(panel).getByText("Context window")).toBeInTheDocument();
  expect(within(panel).getByText("Context window has room")).toBeInTheDocument();
  expect(within(panel).getByText("145 of 128,000 tokens used")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Context window has room: <1% used/i })).toBeInTheDocument();
  expect(within(panel).queryByText("Sources gathered")).not.toBeInTheDocument();

  const conversation = document.querySelector(".message-list") as HTMLElement;
  expect(within(conversation).queryByText("Python release listing.")).not.toBeInTheDocument();
  expect(within(conversation).queryByText("1 citation available")).not.toBeInTheDocument();
  expect(conversation.querySelector(".source-chip")).toBeNull();
  fireEvent.click(within(conversation).getByRole("button", { name: /View 1 source/i }));
  expect(within(panel).getByText("Sources gathered")).toBeInTheDocument();
  expect(within(panel).getByText("Selected response · 1")).toBeInTheDocument();
  const sourceLink = within(panel).getByRole("link", {
    name: "Python.org release notes",
  });
  expect(sourceLink).toHaveAttribute("href", "https://www.python.org/downloads/");
  expect(within(panel).getByText("python.org")).toBeInTheDocument();
  expect(within(panel).getByText("Python release listing.")).toBeInTheDocument();
});

test("citation controls prioritize the clicked response and expand hidden sources", async () => {
  const citationSet = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, index) => ({
      id: `${prefix}-${index + 1}`,
      source_name: `${prefix} source ${index + 1}`,
      source_type: "web",
      source_uri: `https://example.com/${prefix}/${index + 1}`,
      snippet: `${prefix} snippet ${index + 1}.`,
    }));

  completionCitations = citationSet("first", 8);
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "First cited question" } });
  fireEvent.keyDown(textarea, { key: "Enter" });
  expect(await screen.findByText(CANNED)).toBeInTheDocument();

  completionCitations = citationSet("second", 10);
  const followUpTextarea = screen.getByLabelText("Message");
  fireEvent.change(followUpTextarea, {
    target: { value: "Second cited question" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(chatRequests).toHaveLength(2));

  const conversation = document.querySelector(".message-list") as HTMLElement;
  const citationButtons = within(conversation).getAllByRole("button", {
    name: /View \d+ sources/i,
  });
  expect(citationButtons).toHaveLength(2);
  fireEvent.click(citationButtons[1]);

  const panel = document.querySelector(".session-panel") as HTMLElement;
  expect(within(panel).getByText("Selected response · 10")).toBeInTheDocument();
  expect(within(panel).getByText("second source 1")).toBeInTheDocument();
  expect(within(panel).queryByText("second source 10")).not.toBeInTheDocument();
  fireEvent.click(
    within(panel).getByRole("button", {
      name: "Show 4 more sources in this response",
    }),
  );
  expect(within(panel).getByText("second source 10")).toBeInTheDocument();

  fireEvent.click(citationButtons[0]);
  expect(within(panel).getByText("Selected response · 8")).toBeInTheDocument();
  const panelText = panel.textContent ?? "";
  expect(panelText.indexOf("first source 1")).toBeGreaterThanOrEqual(0);
  expect(panelText.indexOf("second source 1")).toBeGreaterThanOrEqual(0);
  expect(panelText.indexOf("first source 1")).toBeLessThan(panelText.indexOf("second source 1"));
});

test("session details panel labels the estimate when the provider reports no usage", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, {
    target: { value: "Is this policy compliant?" },
  });
  fireEvent.keyDown(textarea, { key: "Enter" });
  expect(await screen.findByText(CANNED)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Session info" }));
  const panel = document.querySelector(".session-panel") as HTMLElement;
  // Token totals stay strictly provider-reported; only the context meter
  // falls back to a clearly labeled length-based estimate.
  expect(within(panel).getByText("Not reported by this model")).toBeInTheDocument();
  expect(within(panel).getByText("Context window has room (estimated)")).toBeInTheDocument();
  expect(within(panel).getByText(/tokens used \(estimated\)/)).toBeInTheDocument();
  expect(
    within(panel).getByText(/Estimated from the length of this chat/),
  ).toBeInTheDocument();
  const contextButton = screen.getByRole("button", {
    name: /Context window has room \(estimated\)/i,
  });
  expect(contextButton).toHaveClass("is-safe");
  expect(contextButton).toHaveClass("has-context-progress");
  expect(contextButton.querySelector(".context-window-ring")).toHaveTextContent("<1%");
  expect(within(panel).queryByText("Sources gathered")).not.toBeInTheDocument();
});

test("empty chats show no context usage until there is something to measure", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  const contextButton = screen.getByRole("button", {
    name: /No usage yet/i,
  });
  expect(contextButton).toHaveClass("is-unknown");
  expect(contextButton).toHaveClass("is-empty");
  expect(contextButton.querySelector(".context-window-ring")).toHaveTextContent("");
});

test("context window meter warns without blocking when reported usage reaches the model limit", async () => {
  completionUsage = {
    prompt_tokens: 110000,
    completion_tokens: 20000,
    total_tokens: 130000,
  };

  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, {
    target: { value: "Summarize the whole matter file." },
  });
  fireEvent.keyDown(textarea, { key: "Enter" });
  expect(await screen.findByText(CANNED)).toBeInTheDocument();

  expect(
    screen.getByText("This chat has reached the model's context limit. Earlier details may be missed — start a new chat for best results."),
  ).toBeInTheDocument();
  const contextButton = screen.getByRole("button", {
    name: /Context window full: 100% used/i,
  });
  expect(contextButton).toHaveClass("is-full");

  fireEvent.click(contextButton);
  const panel = document.querySelector(".session-panel") as HTMLElement;
  expect(within(panel).getByText("Context window full")).toBeInTheDocument();
  expect(within(panel).getByText("130,000 of 128,000 tokens used")).toBeInTheDocument();
  expect(within(panel).getByRole("meter", { name: "Context window full" })).toHaveAttribute("aria-valuenow", "100");
  fireEvent.change(screen.getByLabelText("Message"), {
    target: { value: "Can I still ask a follow-up?" },
  });
  expect(screen.getByRole("button", { name: "Send message" })).not.toBeDisabled();
});

test("an approaching context window shows an early warning without blocking the composer", async () => {
  completionUsage = {
    prompt_tokens: 100000,
    completion_tokens: 8000,
    total_tokens: 108000,
  };

  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, {
    target: { value: "Summarize the whole matter file." },
  });
  fireEvent.keyDown(textarea, { key: "Enter" });
  expect(await screen.findByText(CANNED)).toBeInTheDocument();

  // 108,000 of 128,000 tokens = 84%: warned early, never blocked.
  expect(
    screen.getByText(
      "This chat is 84% full. You can keep going, or start a new chat when you want a fresh start with full attention on your details.",
    ),
  ).toBeInTheDocument();
  expect(
    screen.queryByText("This chat has reached the model's context limit. Earlier details may be missed — start a new chat for best results."),
  ).not.toBeInTheDocument();
  const contextButton = screen.getByRole("button", {
    name: /Context window getting full: 84% used/i,
  });
  expect(contextButton).toHaveClass("is-danger");
  fireEvent.change(screen.getByLabelText("Message"), {
    target: { value: "Can I still ask a follow-up?" },
  });
  expect(screen.getByRole("button", { name: "Send message" })).not.toBeDisabled();
});

test("a failed turn's error text is never resent as assistant history", async () => {
  const followUpRequests: Array<Record<string, unknown>> = [];
  let failNextCompletion = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/chat/complete")) {
        if (typeof init?.body === "string") {
          followUpRequests.push(JSON.parse(init.body) as Record<string, unknown>);
        }
        if (failNextCompletion) {
          failNextCompletion = false;
          return new Response(
            'data: {"error":"OpenRouter did not return a completion: HTTP 400","retryable":false}\n\n',
            { status: 200, headers: { "Content-Type": "text/event-stream" } },
          );
        }
        return new Response(
          JSON.stringify({
            id: "test",
            choices: [{ index: 0, message: { role: "assistant", content: CANNED } }],
            citations: [],
            model: "gpt-4o",
            usage: {},
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("unavailable", { status: 500 });
    }),
  );
  await renderApp();

  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "hi" } });
  fireEvent.keyDown(textarea, { key: "Enter" });
  expect(
    await screen.findByText("OpenRouter did not return a completion: HTTP 400"),
  ).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("Message"), {
    target: { value: "write me a 100 word story on the odyssey" },
  });
  fireEvent.keyDown(screen.getByLabelText("Message"), { key: "Enter" });
  expect(await screen.findByText(CANNED)).toBeInTheDocument();

  const resentMessages = followUpRequests.at(-1)?.messages as Array<{
    role: string;
    content: string;
  }>;
  // The failed attempt carried no model output, so the follow-up history
  // holds only the real user turns — never the stored error text.
  expect(resentMessages.map((message) => message.role)).toEqual(["user", "user"]);
  expect(JSON.stringify(resentMessages)).not.toContain("did not return a completion");
});

test("context window meter uses the latest reported request instead of cumulative token spend", async () => {
  completionUsage = {
    prompt_tokens: 81000,
    completion_tokens: 9000,
    total_tokens: 90000,
  };

  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "First long question." } });
  fireEvent.keyDown(textarea, { key: "Enter" });
  expect(await screen.findByText(CANNED)).toBeInTheDocument();

  completionUsage = {
    prompt_tokens: 45000,
    completion_tokens: 5000,
    total_tokens: 50000,
  };
  const followUpTextarea = screen.getByLabelText("Message");
  fireEvent.change(followUpTextarea, {
    target: { value: "Second shorter follow-up." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(chatRequests).toHaveLength(2));

  expect(
    screen.queryByText("This chat has reached the model's context limit. Earlier details may be missed — start a new chat for best results."),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Context window has room: 39% used/i })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Session info" }));
  const panel = document.querySelector(".session-panel") as HTMLElement;
  expect(within(panel).getByText("140,000 total")).toBeInTheDocument();
  expect(within(panel).getByText("50,000 of 128,000 tokens used")).toBeInTheDocument();
});

test("session summary tools row reflects the chat's active tools", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  fireEvent.click(screen.getByRole("button", { name: "Session info" }));
  const panel = document.querySelector(".session-panel") as HTMLElement;
  const toolsRow = () => within(panel).getByText("Tools").closest(".audit-row") as HTMLElement;

  // Web search is on by default, so it counts as an active tool.
  expect(within(toolsRow()).getByText("Web search")).toBeInTheDocument();
  expect(within(toolsRow()).getByText("1 on")).toBeInTheDocument();

  const composer = document.querySelector(".composer") as HTMLElement;
  fireEvent.click(within(composer).getByRole("button", { name: "Send options" }));
  fireEvent.click(
    screen.getByRole("menuitemcheckbox", {
      name: "Agent Let a specialized assistant answer.",
    }),
  );
  fireEvent.keyDown(document, { key: "Escape" });
  expect(within(toolsRow()).getByText("Web search, Client Update Agent")).toBeInTheDocument();
  expect(within(toolsRow()).getByText("2 on")).toBeInTheDocument();

  fireEvent.click(within(composer).getByRole("button", { name: "Turn off active tools" }));
  expect(within(toolsRow()).getByText("None on for this chat")).toBeInTheDocument();
  expect(within(toolsRow()).getByText("Off")).toBeInTheDocument();
});

test("assistant message actions copy readable text and branch response context", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(window.navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  assistantReply = `## Formatted Result

**Plain language:** [Read this source](https://example.com/source).

| Topic | Status |
|---|---|
| Copy behavior | Should be readable |`;

  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Explain formatted copy" } });
  fireEvent.keyDown(textarea, { key: "Enter" });

  expect(await screen.findByText("Formatted Result")).toBeInTheDocument();
  const conversation = document.querySelector(".message-list") as HTMLElement;

  fireEvent.click(within(conversation).getByRole("button", { name: "Copy response text" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  const copied = String(writeText.mock.calls[0][0]);
  expect(copied).toContain("Formatted Result");
  expect(copied).toContain("Plain language:");
  expect(copied).toContain("Read this source https://example.com/source");
  expect(copied).toContain("Copy behavior Should be readable");
  expect(copied).not.toContain("**");
  expect(copied).not.toContain("|---|");

  fireEvent.click(
    within(conversation).getByRole("button", {
      name: "Branch response into new chat",
    }),
  );

  expect(
    await screen.findByRole("heading", {
      name: "Branch: Explain formatted copy",
    }),
  ).toBeInTheDocument();
  const branchConversation = document.querySelector(".message-list") as HTMLElement;
  expect(within(branchConversation).getByText("Explain formatted copy")).toBeInTheDocument();
  expect(within(branchConversation).getByText("Formatted Result")).toBeInTheDocument();
});

test("assistant response copy writes rich html plus plain text when supported", async () => {
  class MockClipboardItem {
    items: Record<string, Blob>;

    constructor(items: Record<string, Blob>) {
      this.items = items;
    }
  }
  vi.stubGlobal("ClipboardItem", MockClipboardItem);
  const write = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(window.navigator, "clipboard", {
    configurable: true,
    value: { write },
  });
  assistantReply = `## Rich Result

**Plain language:** [Read this source](https://example.com/source).

![Demo chart](https://example.com/chart.png "Demo chart")

| Topic | Status |
|---|---|
| Copy behavior | Keeps formatting |`;

  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Explain rich copy" } });
  fireEvent.keyDown(textarea, { key: "Enter" });

  expect(await screen.findByText("Rich Result")).toBeInTheDocument();
  const conversation = document.querySelector(".message-list") as HTMLElement;

  fireEvent.click(within(conversation).getByRole("button", { name: "Copy response text" }));

  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  const item = write.mock.calls[0][0][0] as MockClipboardItem;
  const html = await readBlobText(item.items["text/html"]);
  const plain = await readBlobText(item.items["text/plain"]);

  expect(html).toContain("<strong>Plain language:</strong>");
  expect(html).toContain('<a href="https://example.com/source"');
  expect(html).toContain("<img");
  expect(html).toContain('src="https://example.com/chart.png"');
  expect(html).toContain("<table");
  expect(html).not.toContain("**");
  expect(html).not.toContain("|---|");
  expect(plain).toContain("Rich Result");
  expect(plain).toContain("Read this source https://example.com/source");
  expect(plain).toContain("[Image: Demo chart] https://example.com/chart.png");
  expect(plain).not.toContain("**");
  expect(await within(conversation).findByRole("status")).toHaveTextContent("Copied");
});

test("assistant response copy falls back to plain text when rich clipboard writes are blocked", async () => {
  class MockClipboardItem {
    items: Record<string, Blob>;

    constructor(items: Record<string, Blob>) {
      this.items = items;
    }
  }
  vi.stubGlobal("ClipboardItem", MockClipboardItem);
  const write = vi.fn().mockRejectedValue(new Error("Clipboard denied"));
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(window.navigator, "clipboard", {
    configurable: true,
    value: { write, writeText },
  });
  const documentWithMutableCommand = document as Document & { execCommand?: Document["execCommand"] };
  const originalExecCommand = Object.getOwnPropertyDescriptor(document, "execCommand");
  Object.defineProperty(document, "execCommand", {
    configurable: true,
    value: vi.fn(() => false),
  });
  assistantReply = `**Plain output** with [Source](https://example.com/source).

| Item | Value |
|---|---|
| Copy | Plain text |`;

  try {
    await renderApp();
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));

    const textarea = await screen.findByLabelText("Message");
    fireEvent.change(textarea, { target: { value: "Copy this response" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(await screen.findByText("Plain output")).toBeInTheDocument();
    const conversation = document.querySelector(".message-list") as HTMLElement;

    fireEvent.click(within(conversation).getByRole("button", { name: "Copy response text" }));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(write).toHaveBeenCalledTimes(1);
    const copiedViaFallback = String(writeText.mock.calls[0][0]);
    expect(copiedViaFallback).toContain("Plain output");
    expect(copiedViaFallback).toContain("Source https://example.com/source");
    expect(copiedViaFallback).toContain("Copy Plain text");
    expect(copiedViaFallback).not.toContain("**");
    expect(copiedViaFallback).not.toContain("|---|");
    expect(await within(conversation).findByRole("status")).toHaveTextContent("Copied");
  } finally {
    if (originalExecCommand) {
      Object.defineProperty(document, "execCommand", originalExecCommand);
    } else {
      delete documentWithMutableCommand.execCommand;
    }
  }
});

test("assistant response can be regenerated from the same prompt", async () => {
  assistantReply = "Version one response.";

  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Draft a better answer" } });
  fireEvent.keyDown(textarea, { key: "Enter" });

  expect(await screen.findByText("Version one response.")).toBeInTheDocument();
  expect(chatRequests).toHaveLength(1);

  assistantReply = "Version two response.";
  const conversation = document.querySelector(".message-list") as HTMLElement;
  fireEvent.click(within(conversation).getByRole("button", { name: "Regenerate response" }));

  await waitFor(() => expect(chatRequests).toHaveLength(2));
  const regenerateMessages = chatRequests.at(-1)?.messages as Array<{
    role: string;
    content: string;
  }>;
  expect(regenerateMessages[0]).toEqual(
    expect.objectContaining({
      role: "system",
      content: expect.stringContaining("quality floor"),
    }),
  );
  expect(regenerateMessages.at(-1)).toEqual({
    role: "user",
    content: "Draft a better answer",
  });
  expect(await screen.findByText("Version two response.")).toBeInTheDocument();
  expect(within(conversation).queryByText("Version one response.")).not.toBeInTheDocument();
  expect(within(conversation).getAllByText("Draft a better answer")).toHaveLength(1);
  expect(document.querySelectorAll(".message-list > .message")).toHaveLength(2);
  expect(within(conversation).getByText("2 / 2")).toBeInTheDocument();

  fireEvent.click(
    within(conversation).getByRole("button", {
      name: "Previous response version",
    }),
  );
  expect(await screen.findByText("Version one response.")).toBeInTheDocument();
  expect(within(conversation).queryByText("Version two response.")).not.toBeInTheDocument();
  expect(within(conversation).getByText("1 / 2")).toBeInTheDocument();

  fireEvent.click(within(conversation).getByRole("button", { name: "Next response version" }));
  expect(await screen.findByText("Version two response.")).toBeInTheDocument();
  expect(within(conversation).queryByText("Version one response.")).not.toBeInTheDocument();
});

test("assistant response feedback persists into platform owner analytics", async () => {
  assistantReply = "Feedback target response with a useful but imperfect answer.";

  const appView = await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Rate this response" } });
  fireEvent.keyDown(textarea, { key: "Enter" });

  expect(await screen.findByText(assistantReply)).toBeInTheDocument();
  const conversation = document.querySelector(".message-list") as HTMLElement;
  fireEvent.click(
    within(conversation).getByRole("button", {
      name: "Send negative feedback",
    }),
  );

  await waitFor(() => {
    expect(window.localStorage.getItem("aperture-chat-feedback-v1")).toContain('"rating":"negative"');
  });
  // The rating reaches the server immediately, before any note is written.
  await waitFor(() => {
    expect(feedbackRequests).toHaveLength(1);
  });
  expect(feedbackRequests[0]).toMatchObject({ rating: "negative" });
  expect(feedbackRequests[0]).not.toHaveProperty("comment");

  // Every thumb click offers an optional written note.
  const noteField = within(conversation).getByPlaceholderText("What went wrong? Add a note (optional)");
  fireEvent.change(noteField, { target: { value: "It cited the wrong clause." } });
  fireEvent.click(within(conversation).getByRole("button", { name: "Send note" }));
  await waitFor(() => {
    expect(feedbackRequests).toHaveLength(2);
  });
  expect(feedbackRequests[1]).toMatchObject({
    rating: "negative",
    comment: "It cited the wrong clause.",
  });
  // Sending the note closes the composer.
  expect(
    within(conversation).queryByPlaceholderText("What went wrong? Add a note (optional)"),
  ).not.toBeInTheDocument();

  appView.unmount();
  const owner = sampleData.users.find((user) => user.role === "PLATFORM_OWNER") ?? sampleData.me;
  render(
    <PlatformConsole
      data={{ ...sampleData, me: owner, visibleUsers: sampleData.users }}
      onDataChange={(updater) => {
        void updater;
      }}
    />,
  );
  const analyticsTab = await screen.findByRole("tab", { name: "Analytics" });
  fireEvent.mouseDown(analyticsTab, { button: 0, ctrlKey: false });
  fireEvent.click(analyticsTab);

  expect(await screen.findByText("Chat Feedback")).toBeInTheDocument();
  const feedbackPanel = screen.getByRole("heading", { name: "Chat Feedback" }).closest(".panel") as HTMLElement;
  const expandButton = within(feedbackPanel).queryByRole("button", { name: "Expand panel" });
  if (expandButton) fireEvent.click(expandButton);
  expect(screen.getByText("Rated unhelpful")).toBeInTheDocument();
  expect(screen.getByText(assistantReply)).toBeInTheDocument();
});

// --- a rating belongs to the reply version on screen ------------------------

async function sendAndAwaitReply(prompt: string, reply: string) {
  assistantReply = reply;
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: prompt } });
  fireEvent.keyDown(textarea, { key: "Enter" });
  expect(await screen.findByText(reply)).toBeInTheDocument();
  return document.querySelector(".message-list") as HTMLElement;
}

async function regenerateAndAwaitReply(reply: string) {
  assistantReply = reply;
  const conversation = document.querySelector(".message-list") as HTMLElement;
  // A real model takes time to answer. Hold the reply until the new version
  // is on screen, so the store has drawn it before the reply settles.
  let release!: () => void;
  chatCompletionGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  fireEvent.click(within(conversation).getByRole("button", { name: "Regenerate response" }));
  await screen.findByRole("button", { name: "Stop this response" });
  release();
  chatCompletionGate = null;
  expect(await screen.findByText(reply)).toBeInTheDocument();
  return conversation;
}

function thumb(conversation: HTMLElement, rating: "positive" | "negative") {
  return within(conversation).getByRole("button", { name: `Send ${rating} feedback` });
}

function noteBox(conversation: HTMLElement) {
  return within(conversation).queryByRole("group", { name: "Feedback note" });
}

function stepVersion(conversation: HTMLElement, direction: "Previous" | "Next") {
  fireEvent.click(within(conversation).getByRole("button", { name: `${direction} response version` }));
}

test("each version of a regenerated reply holds its own rating, and an open note does not follow the version", async () => {
  threadSavesSucceed = true;
  await renderApp();
  const conversation = await sendAndAwaitReply("Draft a better answer", "Version one response.");

  fireEvent.click(thumb(conversation, "positive"));
  await waitFor(() => expect(feedbackRequests).toHaveLength(1));
  expect(thumb(conversation, "positive")).toHaveAttribute("aria-pressed", "true");
  // A note is started but never sent.
  fireEvent.change(within(conversation).getByLabelText("Feedback note (optional)"), {
    target: { value: "A half-written note." },
  });

  await regenerateAndAwaitReply("Version two response.");

  // The new version starts unrated, and the note for the earlier one is gone.
  expect(thumb(conversation, "positive")).toHaveAttribute("aria-pressed", "false");
  expect(thumb(conversation, "negative")).toHaveAttribute("aria-pressed", "false");
  expect(noteBox(conversation)).not.toBeInTheDocument();

  fireEvent.click(thumb(conversation, "negative"));
  await waitFor(() => expect(feedbackRequests).toHaveLength(2));
  const [first, second] = feedbackRequests;
  expect(second.thread_id).toBe(first.thread_id);
  expect(second.message_id).not.toBe(first.message_id);
  // A later version is keyed by the message and the version together.
  expect(String(second.message_id).startsWith(`${first.message_id}@`)).toBe(true);
  expect(first).toMatchObject({ rating: "positive", message_preview: "Version one response." });
  expect(second).toMatchObject({ rating: "negative", message_preview: "Version two response." });
  // Each rating names the model its own version was sent to.
  expect(first.model_id).toBe(chatRequests[0].model);
  expect(second.model_id).toBe(chatRequests[1].model);

  // The saved chat records that model on both versions.
  await waitFor(() => {
    const saved = threadSaves.at(-1)?.messages as Array<{ metadata?: Record<string, unknown> }>;
    const versions = saved?.at(-1)?.metadata?.responseVersions as Array<{ metadata?: Record<string, unknown> }>;
    expect(versions?.map((version) => version.metadata?.sentToModelId)).toEqual([
      chatRequests[0].model,
      chatRequests[1].model,
    ]);
  });

  expect(noteBox(conversation)).toBeInTheDocument();
  stepVersion(conversation, "Previous");
  expect(await screen.findByText("Version one response.")).toBeInTheDocument();
  expect(thumb(conversation, "positive")).toHaveAttribute("aria-pressed", "true");
  expect(thumb(conversation, "negative")).toHaveAttribute("aria-pressed", "false");
  // The note box belonged to the version that was on screen.
  expect(noteBox(conversation)).not.toBeInTheDocument();

  stepVersion(conversation, "Next");
  expect(await screen.findByText("Version two response.")).toBeInTheDocument();
  expect(thumb(conversation, "negative")).toHaveAttribute("aria-pressed", "true");
  expect(thumb(conversation, "positive")).toHaveAttribute("aria-pressed", "false");
});

test("a branched reply starts unrated on every version, and rating it never reuses the source's keys", async () => {
  await renderApp();
  const conversation = await sendAndAwaitReply("Explain the notice period", "Version one response.");
  fireEvent.click(thumb(conversation, "positive"));
  await regenerateAndAwaitReply("Version two response.");
  fireEvent.click(thumb(conversation, "positive"));
  await waitFor(() => expect(feedbackRequests).toHaveLength(2));

  fireEvent.click(within(conversation).getByRole("button", { name: "Branch response into new chat" }));
  expect(await screen.findByRole("heading", { name: /^Branch: / })).toBeInTheDocument();
  const branch = document.querySelector(".message-list") as HTMLElement;

  expect(within(branch).getByText("Version two response.")).toBeInTheDocument();
  expect(thumb(branch, "positive")).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(thumb(branch, "negative"));
  stepVersion(branch, "Previous");
  expect(await within(branch).findByText("Version one response.")).toBeInTheDocument();
  expect(thumb(branch, "positive")).toHaveAttribute("aria-pressed", "false");
  expect(thumb(branch, "negative")).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(thumb(branch, "negative"));
  await waitFor(() => expect(feedbackRequests).toHaveLength(4));

  const [sourceFirst, sourceSecond, branchSecond, branchFirst] = feedbackRequests;
  expect(new Set(feedbackRequests.map((request) => request.message_id)).size).toBe(4);
  expect(branchFirst.thread_id).toBe(branchSecond.thread_id);
  expect(branchFirst.thread_id).not.toBe(sourceFirst.thread_id);
  expect(String(sourceSecond.message_id).startsWith(`${sourceFirst.message_id}@`)).toBe(true);
  expect(String(branchSecond.message_id).startsWith(`${branchFirst.message_id}@`)).toBe(true);
  expect(String(branchFirst.message_id)).not.toContain("@");
  expect(branchFirst.message_preview).toBe("Version one response.");
  expect(branchSecond.message_preview).toBe("Version two response.");

  // Back in the source chat its ratings are as they were left, and a reply
  // that is already rated does not reopen its note box.
  fireEvent.click(within(chatSidebar()).getByText("Explain the notice period"));
  const source = document.querySelector(".message-list") as HTMLElement;
  expect(await within(source).findByText("Version two response.")).toBeInTheDocument();
  expect(thumb(source, "positive")).toHaveAttribute("aria-pressed", "true");
  expect(thumb(source, "negative")).toHaveAttribute("aria-pressed", "false");
  expect(noteBox(source)).not.toBeInTheDocument();
});

test("a rating the server refuses because the chat is not saved yet saves the chat and is sent once more", async () => {
  await renderApp();
  const conversation = await sendAndAwaitReply("Rate this response", "A reply whose chat never reached the server.");
  // Saves had been failing; from here on the server accepts them.
  threadSavesSucceed = true;
  ratingAndSaveCalls = [];
  feedbackStatuses = [409];

  fireEvent.click(thumb(conversation, "positive"));

  await waitFor(() => expect(ratingAndSaveCalls).toEqual(["rating", "save", "rating"]));
  expect(feedbackRequests[1]).toEqual(feedbackRequests[0]);
  expect(feedbackRequests[1]).toMatchObject({ rating: "positive" });
  // The chat is never interrupted and the thumb stays as the person set it.
  expect(thumb(conversation, "positive")).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(ratingAndSaveCalls).toEqual(["rating", "save", "rating"]);
});

test("a refused rating is not sent again when the chat cannot be saved, or when it is refused twice", async () => {
  await renderApp();
  const conversation = await sendAndAwaitReply("Rate this response", "A reply whose chat cannot be saved.");
  ratingAndSaveCalls = [];
  feedbackStatuses = [409];

  fireEvent.click(thumb(conversation, "positive"));

  // The save fails, so the rating is not repeated.
  await waitFor(() => expect(ratingAndSaveCalls).toEqual(["rating", "save"]));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(ratingAndSaveCalls).toEqual(["rating", "save"]);

  // Refused again after a save that worked: one more try and no loop.
  threadSavesSucceed = true;
  ratingAndSaveCalls = [];
  feedbackStatuses = [409, 409];
  fireEvent.click(thumb(conversation, "negative"));
  await waitFor(() => expect(ratingAndSaveCalls).toEqual(["rating", "save", "rating"]));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(ratingAndSaveCalls).toEqual(["rating", "save", "rating"]);
  expect(thumb(conversation, "negative")).toHaveAttribute("aria-pressed", "true");
});

test("a rating that fails for any other reason is sent once and triggers no save", async () => {
  await renderApp();
  const conversation = await sendAndAwaitReply("Rate this response", "A reply rated while the server is down.");
  ratingAndSaveCalls = [];
  feedbackStatuses = [500];

  fireEvent.click(thumb(conversation, "negative"));

  await waitFor(() => expect(ratingAndSaveCalls).toEqual(["rating"]));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(ratingAndSaveCalls).toEqual(["rating"]);
  expect(thumb(conversation, "negative")).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("a created chat can be pinned and unpinned from the sidebar", async () => {
  await renderApp();

  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Draft an NDA summary" } });
  fireEvent.keyDown(textarea, { key: "Enter" });
  await screen.findByText(CANNED);

  const sidebar = chatSidebar();
  chooseChatRowAction(sidebar, "Pin chat");

  // Pinning moves the chat into the Pinned group, whose row menu offers Unpin.
  const pinned = within(sidebar).getByRole("group", { name: "Pinned" });
  expect(within(pinned).getByText("Draft an NDA summary")).toBeInTheDocument();
  fireEvent.click(within(pinned).getAllByRole("button", { name: /^More actions for / })[0]);
  expect(screen.getByRole("menuitem", { name: "Unpin chat" })).toBeInTheDocument();
  fireEvent.keyDown(document, { key: "Escape" });

  // Pin state survives a reload (persisted to localStorage).
  await waitFor(() => {
    const raw = window.localStorage.getItem("aperture-chats-v2-user-admin");
    expect(raw).toContain('"pinned":true');
  });

  // Unpinning returns the chat to Recent and the menu offers Pin again.
  chooseChatRowAction(sidebar, "Unpin chat");
  expect(within(sidebar).queryByRole("group", { name: "Pinned" })).not.toBeInTheDocument();
  fireEvent.click(within(sidebar).getAllByRole("button", { name: /^More actions for / })[0]);
  expect(screen.getByRole("menuitem", { name: "Pin chat" })).toBeInTheDocument();
});

test("attaching a file shows a removable chip and rides along in the sent message", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File(["dummy-bytes"], "brief.pdf", {
    type: "application/pdf",
  });
  fireEvent.change(fileInput, { target: { files: [file] } });

  // The attachment chip appears in the composer with a remove control.
  expect(await screen.findByText("brief.pdf")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Remove brief.pdf" })).toBeInTheDocument();

  // Send and confirm the file renders inside the user message.
  const textarea = screen.getByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Please review" } });
  fireEvent.keyDown(textarea, { key: "Enter" });

  await waitFor(() => expect(uploadRequests).toHaveLength(1));
  await waitFor(() => expect(chatRequests).toHaveLength(1));
  expect(await screen.findByText(CANNED)).toBeInTheDocument();
  const conversation = document.querySelector(".message-list") as HTMLElement;
  expect(within(conversation).getByText("brief.pdf")).toBeInTheDocument();
  expect(within(conversation).queryByText("[1] brief.pdf")).not.toBeInTheDocument();
  expect(
    within(conversation).queryByText("Uploaded PDF file (11 B) available to this chat turn."),
  ).not.toBeInTheDocument();
  fireEvent.click(within(conversation).getByRole("button", { name: /View 1 source/i }));
  const panel = document.querySelector(".session-panel") as HTMLElement;
  expect(within(panel).getByText("Sources gathered")).toBeInTheDocument();
  expect(within(panel).getByText("Selected response · 1")).toBeInTheDocument();
  expect(within(panel).getByText("brief.pdf")).toBeInTheDocument();
  expect(within(panel).getByText("Uploaded PDF file (11 B) available to this chat turn.")).toBeInTheDocument();
  expect(uploadRequests).toEqual([{ name: "brief.pdf", type: "application/pdf", tenantId: "tenant-example" }]);
  expect(chatRequests.at(-1)?.attachment_ids).toEqual(["upload-brief"]);
  expect(chatRequests.at(-1)?.attachment_names).toEqual(["brief.pdf"]);
});

test("user messages render the signed-in profile photo with initials as the fallback", async () => {
  const originalAvatarUrl = sampleData.me.avatar_url;
  const fallbackUser = sampleData.users.find((user) => user.id === "user-admin");
  const originalFallbackAvatarUrl = fallbackUser?.avatar_url;
  const profileUrl = "https://images.example.test/alex-morgan-profile.png";
  sampleData.me.avatar_url = profileUrl;
  if (fallbackUser) fallbackUser.avatar_url = profileUrl;
  try {
    await renderApp();
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));

    const textarea = await screen.findByLabelText("Message");
    fireEvent.change(textarea, { target: { value: "Show my profile photo beside this prompt" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(await screen.findByText(CANNED)).toBeInTheDocument();
    const conversation = document.querySelector(".message-list") as HTMLElement;
    const prompt = within(conversation)
      .getByText("Show my profile photo beside this prompt")
      .closest("article");
    const avatar = prompt?.querySelector(".user-message-avatar img") as HTMLImageElement | null;
    expect(avatar).not.toBeNull();
    expect(avatar?.getAttribute("src")).toBe(sampleData.me.avatar_url);
    expect(prompt?.querySelector(".user-message-avatar")?.textContent).not.toContain("AM");
  } finally {
    sampleData.me.avatar_url = originalAvatarUrl;
    if (fallbackUser) fallbackUser.avatar_url = originalFallbackAvatarUrl;
  }
});

test("image attachments render a thumbnail and a viewport-level hover or focus preview", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File(["jpeg-bytes"], "IMG_2833.jpeg", { type: "image/jpeg" });
  fireEvent.change(fileInput, { target: { files: [file] } });

  const textarea = screen.getByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Preview this image" } });
  fireEvent.keyDown(textarea, { key: "Enter" });

  expect(await screen.findByText(CANNED)).toBeInTheDocument();
  const conversation = document.querySelector(".message-list") as HTMLElement;
  const chip = within(conversation).getByText("IMG_2833.jpeg").closest(".file-chip") as HTMLElement;
  await waitFor(() => {
    expect(chip.querySelector(".file-image-thumbnail img")).not.toBeNull();
  });
  expect(chip.querySelector(".file-icon")).toBeNull();
  expect(previewRequests.some((url) => url.endsWith("/api/chat/attachments/upload-brief/preview"))).toBe(true);

  fireEvent.pointerEnter(chip);
  expect(await screen.findByRole("img", { name: "Preview of IMG_2833.jpeg" })).toBeInTheDocument();
  expect(document.querySelector("body > .attachment-image-preview")).not.toBeNull();
  fireEvent.pointerLeave(chip);
  await waitFor(() => {
    expect(screen.queryByRole("img", { name: "Preview of IMG_2833.jpeg" })).not.toBeInTheDocument();
  });

  fireEvent.focus(chip);
  expect(await screen.findByRole("img", { name: "Preview of IMG_2833.jpeg" })).toBeInTheDocument();
  fireEvent.keyDown(chip, { key: "Escape" });
  expect(screen.queryByRole("img", { name: "Preview of IMG_2833.jpeg" })).not.toBeInTheDocument();
});

test("google drive picker imports selected files into the chat composer", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const composer = document.querySelector(".composer") as HTMLElement;
  fireEvent.click(within(composer).getByRole("button", { name: "Add attachment" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Google Drive" }));

  const dialog = await screen.findByRole("dialog", {
    name: "Choose from Google Drive",
  });
  expect(await within(dialog).findByText("Drive policy memo.txt")).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("option", { name: /Drive policy memo.txt/i }));
  fireEvent.click(within(dialog).getByRole("button", { name: /Attach selected \(1\)/i }));

  await waitFor(() => expect(cloudImportRequests).toHaveLength(1));
  expect(await screen.findByRole("button", { name: "Remove Drive policy memo.txt" })).toBeInTheDocument();
  expect(uploadRequests).toHaveLength(0);
  expect(cloudListRequests).toEqual(["tenant-example"]);
  expect(cloudImportRequests).toEqual([{ item_ids: ["drive-policy-1"], tenant_id: "tenant-example" }]);

  const textarea = screen.getByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Summarize the Drive memo" } });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));

  await waitFor(() => expect(chatRequests).toHaveLength(1));
  expect(chatRequests.at(-1)?.attachment_ids).toEqual(["cloud-drive-policy"]);
  expect(chatRequests.at(-1)?.attachment_names).toEqual(["Drive policy memo.txt"]);
});

test("text-only user prompt keeps new-chat action without clipboard copy", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Copy this prompt only" } });
  fireEvent.keyDown(textarea, { key: "Enter" });

  await waitFor(() => expect(chatRequests).toHaveLength(1));
  expect(await screen.findByText(CANNED)).toBeInTheDocument();

  const conversation = document.querySelector(".message-list") as HTMLElement;
  const promptMessage = within(conversation).getByText("Copy this prompt only").closest(".message") as HTMLElement;

  expect(within(promptMessage).queryByRole("button", { name: "Copy prompt" })).not.toBeInTheDocument();
  expect(
    within(promptMessage).getByRole("button", {
      name: "Load prompt in new chat",
    }),
  ).toBeInTheDocument();
});

test("document prompt hides copy action but can stage into a new session", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File(["docx-bytes"], "scenario-matrix.docx", {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
  fireEvent.change(fileInput, { target: { files: [file] } });
  expect(await screen.findByText("scenario-matrix.docx")).toBeInTheDocument();

  const textarea = screen.getByLabelText("Message");
  fireEvent.change(textarea, {
    target: { value: "Review this scenario matrix" },
  });
  fireEvent.keyDown(textarea, { key: "Enter" });

  await waitFor(() => expect(chatRequests).toHaveLength(1));
  expect(await screen.findByText(CANNED)).toBeInTheDocument();

  const conversation = document.querySelector(".message-list") as HTMLElement;
  const promptMessage = within(conversation)
    .getByText("Review this scenario matrix")
    .closest(".message") as HTMLElement;

  expect(within(promptMessage).queryByRole("button", { name: "Copy prompt" })).not.toBeInTheDocument();

  fireEvent.click(
    within(promptMessage).getByRole("button", {
      name: "Load prompt in new chat",
    }),
  );

  await waitFor(() => expect(screen.getByLabelText("Message")).toHaveValue("Review this scenario matrix"));
  expect(chatRequests).toHaveLength(1);
  expect(await screen.findByRole("heading", { name: /Good (morning|afternoon|evening), |Burning the midnight oil, / })).toBeInTheDocument();
  expect(screen.getByText("scenario-matrix.docx")).toBeInTheDocument();

  const stagedComposer = screen.getByLabelText("Message");
  fireEvent.change(stagedComposer, {
    target: { value: "Review this scenario matrix with valuation sensitivity" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));

  await waitFor(() => expect(chatRequests).toHaveLength(2));
  expect(uploadRequests).toHaveLength(1);
  const stagedRequest = chatRequests.at(-1);
  const stagedMessages = stagedRequest?.messages as Array<{
    role: string;
    content: string;
  }>;
  expect(stagedMessages).toEqual([
    {
      role: "user",
      content: "Review this scenario matrix with valuation sensitivity\n\n[Attached files: scenario-matrix.docx]",
    },
  ]);
  expect(stagedRequest?.attachment_ids).toEqual(["upload-brief"]);
  expect(stagedRequest?.attachment_names).toEqual(["scenario-matrix.docx"]);
  const stagedConversation = document.querySelector(".message-list") as HTMLElement;
  expect(
    within(stagedConversation).getByText("Review this scenario matrix with valuation sensitivity"),
  ).toBeInTheDocument();
  expect(within(stagedConversation).queryByText("Review this scenario matrix")).not.toBeInTheDocument();
});

test("use in chat from Agents sends the selected agent profile runtime", async () => {
  await renderApp();
  expect(await screen.findByText("Your conversations will appear here.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("link", { name: "Agents" }));

  const profileCard = (await screen.findByText("Client Update Agent")).closest(".agent-card");
  expect(profileCard).not.toBeNull();
  fireEvent.click(within(profileCard as HTMLElement).getByRole("button", { name: "Chat" }));

  const composer = await screen.findByLabelText("Message");
  fireEvent.change(composer, {
    target: { value: "Check the connected matter files." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));

  const approvalPanel = (await screen.findByText(/^Allow .+ for this message\?$/)).closest(
    ".composer-approval-request",
  ) as HTMLElement;
  expect(within(approvalPanel).getByText(/Hermes Agent MCP/)).toBeInTheDocument();
  expect(chatRequests).toHaveLength(0);
  fireEvent.click(within(approvalPanel).getByRole("button", { name: "Approve" }));

  await waitFor(() => expect(chatRequests).toHaveLength(1));
  expect(chatRequests[0]).toMatchObject({
    model: "agent-client-update",
    agent_enabled: true,
    agent_profile_id: "agent-client-update",
  });
  expect(chatRequests[0].knowledge_config_ids).toEqual(["kb-litigation-playbook", "kb-box-matter"]);
  expect(chatRequests[0].tool_config_ids).toEqual([
    "tool-agent-workflow",
    "tool-hermes-agent-mcp",
    "tool-template-prompts",
    "tool-skill-library",
  ]);
  expect(chatRequests[0].approved_tool_config_ids).toEqual(["tool-hermes-agent-mcp"]);
  // Approval is proven to the backend with a signed token fetched on approve.
  expect(chatRequests[0].approval_tokens).toEqual(["approval-tool-hermes-agent-mcp"]);
});

test("denying approval-required MCP tools prevents the chat API call", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const composerShell = document.querySelector(".composer") as HTMLElement;
  fireEvent.click(within(composerShell).getByRole("button", { name: "Send options" }));
  fireEvent.click(
    screen.getByRole("menuitemcheckbox", {
      name: "Agent Let a specialized assistant answer.",
    }),
  );

  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, {
    target: { value: "Use the agent tools only if approved." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));

  const approvalPanel = (await screen.findByText(/^Allow .+ for this message\?$/)).closest(
    ".composer-approval-request",
  ) as HTMLElement;
  expect(chatRequests).toHaveLength(0);
  fireEvent.click(within(approvalPanel).getByRole("button", { name: "Deny" }));

  expect(screen.getByText("Tool access declined. Your message wasn't sent.")).toBeInTheDocument();
  expect(chatRequests).toHaveLength(0);
});

test("composer runtime toggles are sent to the chat API", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const composer = document.querySelector(".composer") as HTMLElement;
  fireEvent.click(within(composer).getByRole("button", { name: "Send options" }));
  fireEvent.click(
    screen.getByRole("menuitemcheckbox", {
      name: "Knowledge Answer from your knowledge bases.",
    }),
  );
  // Web search defaults on for OpenRouter-backed models that support it.
  const webOption = screen.getByRole("menuitemcheckbox", {
    name: "Web Look up current information online.",
  });
  expect(webOption).toBeEnabled();
  expect(webOption).toHaveAttribute("aria-checked", "true");
  fireEvent.click(
    screen.getByRole("menuitemcheckbox", {
      name: "Agent Let a specialized assistant answer.",
    }),
  );

  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, {
    target: { value: "Use my sources and agent tools" },
  });
  fireEvent.keyDown(textarea, { key: "Enter" });

  const approvalPanel = (await screen.findByText(/^Allow .+ for this message\?$/)).closest(
    ".composer-approval-request",
  ) as HTMLElement;
  expect(chatRequests).toHaveLength(0);
  fireEvent.click(within(approvalPanel).getByRole("button", { name: "Approve" }));

  expect(await screen.findByText(CANNED)).toBeInTheDocument();
  const body = chatRequests.at(-1);
  expect(body?.knowledge_config_ids).toEqual(expect.arrayContaining(["kb-litigation-playbook", "kb-box-matter"]));
  expect(body?.tool_config_ids).toEqual(expect.arrayContaining(["tool-agent-workflow"]));
  expect(body?.approved_tool_config_ids).toEqual(["tool-hermes-agent-mcp"]);
  expect(body?.approval_tokens).toEqual(["approval-tool-hermes-agent-mcp"]);
  expect(body?.web_enabled).toBe(true);
  expect(body?.agent_enabled).toBe(true);
  expect(body?.citations_enabled).toBe(true);
});

test("turning web search off lasts only for the current chat", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const composer = document.querySelector(".composer") as HTMLElement;
  // Web starts on; the × turns it off for this chat.
  fireEvent.click(within(composer).getByRole("button", { name: "Turn off active tools" }));
  fireEvent.click(within(composer).getByRole("button", { name: "Send options" }));
  expect(
    screen.getByRole("menuitemcheckbox", {
      name: "Web Look up current information online.",
    }),
  ).toHaveAttribute("aria-checked", "false");
  fireEvent.keyDown(document, { key: "Escape" });

  // Opening a new chat re-arms the default.
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  const freshComposer = document.querySelector(".composer") as HTMLElement;
  fireEvent.click(within(freshComposer).getByRole("button", { name: "Send options" }));
  expect(
    screen.getByRole("menuitemcheckbox", {
      name: "Web Look up current information online.",
    }),
  ).toHaveAttribute("aria-checked", "true");
});

test("pending assistant response shows an activity trace for enabled tools", async () => {
  let resolveCompletion!: () => void;
  chatCompletionGate = new Promise((resolve) => {
    resolveCompletion = resolve;
  });
  window.localStorage.setItem("aperture-default-model-user-admin", "openrouter-openai-gpt-4o-mini");

  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const composer = document.querySelector(".composer") as HTMLElement;
  fireEvent.click(within(composer).getByRole("button", { name: "Send options" }));
  fireEvent.click(
    screen.getByRole("menuitemcheckbox", {
      name: "Knowledge Answer from your knowledge bases.",
    }),
  );
  // Web search is already on by default for this OpenRouter-backed model.
  expect(
    screen.getByRole("menuitemcheckbox", {
      name: "Web Look up current information online.",
    }),
  ).toHaveAttribute("aria-checked", "true");

  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, {
    target: { value: "Write a 25 page paper on Artemis II" },
  });
  fireEvent.keyDown(textarea, { key: "Enter" });
  await keepRequestInChat();

  const trace = await screen.findByRole("status", {
    name: "Aperture Chat activity trace",
  });
  // Open by default: the timeline shows each step as the run reaches it.
  expect(within(trace).getByText("Aperture Chat is working")).toBeInTheDocument();
  expect(within(trace).getByRole("button", { name: "Collapse work trace" })).toHaveAttribute("aria-expanded", "true");
  expect(await within(trace).findByText("Thinking", {}, { timeout: 3000 })).toBeInTheDocument();
  // Only what is known for certain is shown up front: the route and what the
  // user switched on. No preset steps are promised before they happen.
  expect(within(trace).getByText("Sent to Client Update Agent")).toBeInTheDocument();
  expect(within(trace).getByText(/^With \d+ knowledge sources? and web search$/)).toBeInTheDocument();
  expect(within(trace).queryByText("Content validator loop")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Aperture Chat is typing")).not.toBeInTheDocument();
  await waitFor(() => expect(chatRequests.at(-1)?.model).toBe("agent-client-update"));

  resolveCompletion();
  expect(await screen.findByText(CANNED)).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Aperture Chat activity trace" })).toBeInTheDocument();
});

test("exposed think tags move into a nested subsection of the work trace", async () => {
  assistantReply = [
    "<think>",
    "I compared the available routes before choosing the approved model.",
    "</think>",
    "",
    "## Final answer",
    "Use the selected Groq route.",
  ].join("\n");

  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Choose the route" } });
  fireEvent.keyDown(textarea, { key: "Enter" });

  const finalHeading = await screen.findByRole("heading", { name: "Final answer" });
  const renderedResponse = finalHeading.closest(".message-rendered-response") as HTMLElement;
  expect(renderedResponse).not.toHaveTextContent("I compared the available routes");
  expect(renderedResponse).not.toHaveTextContent("<think>");

  const trace = screen.getByRole("region", { name: "Aperture Chat activity trace" });
  expect(within(trace).getByText(/^\d+ steps · thinking$/)).toBeInTheDocument();
  fireEvent.click(within(trace).getByRole("button", { name: "Expand work trace" }));

  const thinkingSummary = within(trace).getByText("Model reasoning").closest("summary");
  expect(thinkingSummary).not.toBeNull();
  fireEvent.click(thinkingSummary!);
  expect(within(trace).getByText("I compared the available routes before choosing the approved model.")).toBeInTheDocument();
});

test("a pending response in one chat does not block sending from a new chat", async () => {
  let resolveCompletion!: () => void;
  chatCompletionGate = new Promise((resolve) => {
    resolveCompletion = resolve;
  });

  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const firstComposer = await screen.findByLabelText("Message");
  fireEvent.change(firstComposer, {
    target: { value: "Draft the long paper" },
  });
  fireEvent.keyDown(firstComposer, { key: "Enter" });
  await keepRequestInChat();

  await waitFor(() => expect(chatRequests).toHaveLength(1));
  expect(await screen.findByRole("status", { name: "Aperture Chat activity trace" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  expect(await screen.findByRole("heading", { name: "New chat" })).toBeInTheDocument();

  const secondComposer = screen.getByLabelText("Message");
  fireEvent.change(secondComposer, {
    target: { value: "Summarize the independent issue" },
  });
  const sendButton = screen.getByRole("button", { name: "Send message" });
  expect(sendButton).toBeEnabled();
  fireEvent.click(sendButton);

  await waitFor(() => expect(chatRequests).toHaveLength(2));
  const sidebar = chatSidebar();
  expect(within(sidebar).getByText("Draft the long paper")).toBeInTheDocument();
  expect(within(sidebar).getByText("Summarize the independent issue")).toBeInTheDocument();

  resolveCompletion();
  expect(await screen.findByText(CANNED)).toBeInTheDocument();
});

test("send options dropdown can toggle runtime tools and send", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const composer = document.querySelector(".composer") as HTMLElement;
  expect(within(composer).queryByRole("button", { name: "Knowledge" })).not.toBeInTheDocument();
  expect(within(composer).queryByRole("button", { name: "Web" })).not.toBeInTheDocument();
  expect(within(composer).queryByRole("button", { name: "Agent" })).not.toBeInTheDocument();
  // Web search defaults on, so the tools status chip shows that specific tool.
  expect(composer.querySelector(".composer-tools-status")).toHaveTextContent("Web search");
  expect(composer.querySelector(".composer-tools-status b")).not.toBeInTheDocument();

  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Use send options" } });

  fireEvent.click(within(composer).getByRole("button", { name: "Send options" }));
  fireEvent.click(
    screen.getByRole("menuitemcheckbox", {
      name: "Knowledge Answer from your knowledge bases.",
    }),
  );
  expect(screen.getByRole("group", { name: "Knowledge source" })).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("menuitemradio", {
      name: /Box Matter Knowledge/,
    }),
  );
  expect(composer.querySelector(".composer-tools-status")).toHaveTextContent("Tools");
  expect(composer.querySelector(".composer-tools-status b")).toHaveTextContent("2");
  fireEvent.click(within(composer).getByRole("button", { name: "Turn off active tools" }));
  expect(composer.querySelector(".composer-tools-status")).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("menuitemcheckbox", {
      name: "Web Look up current information online.",
    }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Send now" }),
  );

  expect(await screen.findByText(CANNED)).toBeInTheDocument();
  const body = chatRequests.at(-1);
  expect(body?.knowledge_config_ids).toEqual([]);
  expect(body?.web_enabled).toBe(true);
});

test("assistant markdown tables render as native tables and transfer into Drafts", async () => {
  assistantReply = `## List of Scientific Discoveries from Artemis II

As of June 2024, the list of scientific discoveries from Artemis II is:

| Category | Discovery Status |
|---|---|
| Lunar geology | No discoveries yet; mission had not flown |
| Lunar samples | No discoveries; Artemis II does not collect samples |

---

**Summary:** Artemis II had no completed mission-specific scientific discoveries as of June 2024.`;
  completionCitations = [
    {
      id: "cite-artemis",
      source_name: "NASA Artemis II overview",
      source_type: "web",
      source_uri: "https://www.nasa.gov/artemis-ii/",
      snippet: "NASA Artemis II source.",
    },
  ];

  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, {
    target: { value: "List Artemis II discoveries" },
  });
  fireEvent.keyDown(textarea, { key: "Enter" });

  const table = await screen.findByRole("table");
  expect(table).toHaveTextContent("Category");
  expect(table).toHaveTextContent("Lunar geology");

  const conversation = document.querySelector(".message-list") as HTMLElement;
  expect(conversation).not.toHaveTextContent("|---|---|");
  expect(conversation).not.toHaveTextContent("**Summary:**");
  expect(conversation).not.toHaveTextContent("NASA Artemis II source.");

  fireEvent.click(
    within(conversation).getByRole("button", {
      name: "Transfer response to Drafts",
    }),
  );
  fireEvent.click(screen.getByRole("menuitem", { name: /^Word document/ }));

  expect(await screen.findByRole("heading", { name: "Document Assistant" })).toBeInTheDocument();
  expect(screen.getByLabelText("Document title")).toHaveValue("List Artemis II discoveries");
  const editor = screen.getByRole("textbox", { name: "Document body" });
  expect(editor).toHaveClass("is-paginated");
  expect(editor.querySelectorAll(".document-page")).toHaveLength(1);
  expect(editor).toHaveTextContent("Lunar geology");
  expect(editor).toHaveTextContent("Summary:");
  expect(editor).toHaveTextContent("Sources");
  expect(editor).toHaveTextContent("NASA Artemis II overview");
  expect(editor).toHaveTextContent("NASA Artemis II source.");
  expect(document.querySelector(".document-data-table")).toBeInTheDocument();
  expect(editor.innerHTML).not.toContain("|---|---|");
  expect(editor.innerHTML).not.toContain("**Summary:**");
});

test("assistant markdown images render and transfer into Drafts", async () => {
  assistantReply = `## Artemis II Visuals

![Artemis II crew portrait](https://commons.wikimedia.org/wiki/Special:FilePath/Artemis%202%20Crew%20Portrait.jpg "Artemis II crew portrait; source: NASA via Wikimedia Commons")

The crew portrait should sit near the crew section of the paper.`;

  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Add Artemis II images" } });
  fireEvent.keyDown(textarea, { key: "Enter" });

  const image = await screen.findByRole("img", {
    name: "Artemis II crew portrait",
  });
  expect(image).toHaveClass("md-image");
  expect(image.closest("figure")).toHaveClass("md-figure");
  expect(image).toHaveAttribute("src", expect.stringContaining("Artemis%202%20Crew%20Portrait.jpg"));

  const conversation = document.querySelector(".message-list") as HTMLElement;
  fireEvent.click(
    within(conversation).getByRole("button", {
      name: "Transfer response to Drafts",
    }),
  );
  fireEvent.click(screen.getByRole("menuitem", { name: /^Word document/ }));

  expect(await screen.findByRole("heading", { name: "Document Assistant" })).toBeInTheDocument();
  const editor = screen.getByRole("textbox", { name: "Document body" });
  const transferredImage = editor.querySelector("img");
  expect(transferredImage).not.toBeNull();
  expect(transferredImage?.closest("figure")).toHaveClass("document-image-figure");
  expect(transferredImage?.getAttribute("src")).toContain("Artemis%202%20Crew%20Portrait.jpg");
  expect(editor).toHaveTextContent("Artemis II crew portrait; source: NASA via Wikimedia Commons");
});

test("mixed Mermaid, JSON, and real YAML diagrams all transfer into Drafts as figures", async () => {
  const json = JSON.stringify({
    title: "JSON Structure",
    rows: [[{ id: "json", title: "JSON card" }]],
  });
  const yaml = `title: YAML Structure
rows:
  - cards:
      - id: yaml
        title: YAML card`;
  assistantReply = [
    "## Architecture diagrams",
    "",
    "```mermaid",
    "flowchart LR",
    "  Input --> Review",
    "```",
    "",
    "```json",
    json,
    "```",
    "",
    "```yaml",
    yaml,
    "```",
    "",
    "All three diagrams belong in the draft.",
  ].join("\n");

  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Create mixed diagrams" } });
  fireEvent.keyDown(textarea, { key: "Enter" });

  await waitFor(() =>
    expect(document.querySelectorAll(".message-list .md-diagram-panel")).toHaveLength(3),
  );
  const conversation = document.querySelector(".message-list") as HTMLElement;
  expect(conversation.querySelector(".md-code-panel")).toBeNull();

  fireEvent.click(
    within(conversation).getByRole("button", {
      name: "Transfer response to Drafts",
    }),
  );
  fireEvent.click(screen.getByRole("menuitem", { name: /^Word document/ }));

  expect(await screen.findByRole("heading", { name: "Document Assistant" })).toBeInTheDocument();
  const editor = screen.getByRole("textbox", { name: "Document body" });
  expect(editor.querySelectorAll(".document-diagram-figure")).toHaveLength(3);
  expect(editor.querySelectorAll(".document-diagram-pending")).toHaveLength(3);
  expect(editor.querySelector(".document-code-block")).toBeNull();
  expect(editor).not.toHaveTextContent("flowchart LR");
  expect(editor).not.toHaveTextContent("JSON card");
  expect(editor).not.toHaveTextContent("YAML card");
  expect(editor).toHaveTextContent("All three diagrams belong in the draft.");
});

test("backend chat threads hydrate into Recent and persist pin and model selection", async () => {
  const savedThreads: Array<Record<string, unknown>> = [];
  const serverThread = {
    id: "thread-server-matter",
    tenant_id: "tenant-example",
    owner_user_id: "user-admin",
    title: "Server backed matter",
    model_id: "gpt-4o-mini",
    group_id: "group-litigation",
    pinned: false,
    used_agent: false,
    updated_at: "11:00 AM",
    messages: [
      {
        id: "msg-1",
        role: "user",
        content: "Summarize the matter",
        createdAt: "10:59 AM",
        status: "ok",
      },
      {
        id: "msg-2",
        role: "assistant",
        content: "Server reply",
        createdAt: "11:00 AM",
        status: "ok",
      },
    ],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/chat/threads") && (!init?.method || init.method === "GET")) {
        return new Response(
          JSON.stringify([serverThread]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/chat/threads") && init?.method === "PATCH") {
        const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
        savedThreads.push(body);
        const saved = { ...serverThread, ...body };
        return new Response(JSON.stringify(saved), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("unavailable", { status: 500 });
    }),
  );

  await renderApp();

  const sidebar = chatSidebar();
  expect(await within(sidebar).findByText("Server backed matter")).toBeInTheDocument();
  fireEvent.click(within(sidebar).getByText("Server backed matter"));
  expect(await screen.findByText("Server reply")).toBeInTheDocument();

  chooseChatRowAction(sidebar, "Pin chat", "Server backed matter");
  await waitFor(() => {
    expect(savedThreads.some((thread) => thread.pinned === true)).toBe(true);
  });

  fireEvent.click(screen.getByRole("button", { name: "Select model" }));
  expect(screen.queryByRole("option", { name: /OpenRouter: openai\/gpt-4o-mini/i })).not.toBeInTheDocument();
  expect(screen.queryByRole("option", { name: /OpenAI: GPT-5\.5/i })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("option", { name: /Client Update Agent/i }));
  await waitFor(() => {
    expect(savedThreads.some((thread) => thread.model_id === "agent-client-update")).toBe(true);
  });

  fireEvent.click(screen.getByRole("button", { name: "Select model" }));
  fireEvent.click(
    screen.getByRole("button", {
      name: /Set Client Update Agent as default model/i,
    }),
  );
  expect(window.localStorage.getItem("aperture-default-model-user-admin")).toBe("agent-client-update");
});

test("renaming the workspace title updates Recent and persists through the title endpoint", async () => {
  const originalThread = {
    id: "thread-rename-live",
    tenant_id: "tenant-example",
    owner_user_id: "user-admin",
    title: "Uploaded Document Knowledge Base",
    model_id: "gpt-4o-mini",
    group_id: "group-litigation",
    pinned: false,
    archived: false,
    folder_id: null,
    used_agent: false,
    updated_at: "11:00 AM",
    messages: [
      {
        id: "msg-rename-user",
        role: "user",
        content: "Summarize this knowledge base.",
        createdAt: "10:59 AM",
        status: "ok",
      },
      {
        id: "msg-rename-assistant",
        role: "assistant",
        content: "Knowledge base summary.",
        createdAt: "11:00 AM",
        status: "ok",
      },
    ],
  };
  const renameRequests: Array<{ url: string; method?: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/chat/threads/thread-rename-live/title") && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        renameRequests.push({ url, method: init.method, body });
        return Response.json({ ...originalThread, title: body.title, updated_at: "Just now" });
      }
      if (url.includes("/api/chat/threads") && (!init?.method || init.method === "GET")) {
        return Response.json([originalThread]);
      }
      return new Response("unavailable", { status: 500 });
    }),
  );

  await renderApp();

  const sidebar = document.querySelector(".sidebar") as HTMLElement;
  fireEvent.click(await within(sidebar).findByText("Uploaded Document Knowledge Base"));

  expect(await screen.findByRole("heading", { name: "Uploaded Document Knowledge Base" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Rename chat" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Chat name" }), {
    target: { value: "Client knowledge base review" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save chat name" }));

  expect(await screen.findByRole("heading", { name: "Client knowledge base review" })).toBeInTheDocument();
  expect(within(sidebar).getByText("Client knowledge base review")).toBeInTheDocument();
  expect(within(sidebar).queryByText("Uploaded Document Knowledge Base")).not.toBeInTheDocument();
  expect(renameRequests).toEqual([
    {
      url: expect.stringContaining("/api/chat/threads/thread-rename-live/title"),
      method: "PATCH",
      body: { title: "Client knowledge base review" },
    },
  ]);
});

test("AI rename appears only after a finalized reply and persists through the generate endpoint", async () => {
  const baseThread = {
    tenant_id: "tenant-example",
    owner_user_id: "user-admin",
    model_id: "gpt-4o-mini",
    group_id: "group-litigation",
    pinned: false,
    archived: false,
    folder_id: null,
    used_agent: false,
    updated_at: "11:00 AM",
  };
  const finalizedThread = {
    ...baseThread,
    id: "thread-ai-title-live",
    title: "Uploaded Document Knowledge Base",
    messages: [
      {
        id: "msg-ai-user",
        role: "user",
        content: "Draft a vendor NDA checklist.",
        createdAt: "10:59 AM",
        status: "ok",
      },
      {
        id: "msg-ai-assistant",
        role: "assistant",
        content: "Vendor NDA checklist: parties, term, remedies.",
        createdAt: "11:00 AM",
        status: "ok",
      },
    ],
  };
  const unfinishedThread = {
    ...baseThread,
    id: "thread-ai-title-unfinished",
    title: "Unanswered question",
    messages: [
      {
        id: "msg-ai-unfinished-user",
        role: "user",
        content: "Still waiting on this one.",
        createdAt: "10:30 AM",
        status: "ok",
      },
      {
        id: "msg-ai-unfinished-assistant",
        role: "assistant",
        content: "",
        createdAt: "10:30 AM",
        status: "error",
      },
    ],
  };
  const generateRequests: Array<{ url: string; method?: string }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/chat/threads/thread-ai-title-live/title/generate") && init?.method === "POST") {
        generateRequests.push({ url, method: init.method });
        return Response.json({
          ...finalizedThread,
          title: "Vendor NDA Checklist Drafting",
          updated_at: "Just now",
        });
      }
      if (url.includes("/api/chat/threads") && (!init?.method || init.method === "GET")) {
        return Response.json([finalizedThread, unfinishedThread]);
      }
      return new Response("unavailable", { status: 500 });
    }),
  );

  await renderApp();

  const sidebar = document.querySelector(".sidebar") as HTMLElement;

  fireEvent.click(await within(sidebar).findByText("Unanswered question"));
  expect(await screen.findByRole("heading", { name: "Unanswered question" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Rename chat" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Rename chat with AI" })).not.toBeInTheDocument();

  fireEvent.click(within(sidebar).getByText("Uploaded Document Knowledge Base"));
  expect(await screen.findByRole("heading", { name: "Uploaded Document Knowledge Base" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Rename chat with AI" }));

  expect(await screen.findByRole("heading", { name: "Vendor NDA Checklist Drafting" })).toBeInTheDocument();
  expect(within(sidebar).getByText("Vendor NDA Checklist Drafting")).toBeInTheDocument();
  expect(within(sidebar).queryByText("Uploaded Document Knowledge Base")).not.toBeInTheDocument();
  expect(generateRequests).toEqual([
    {
      url: expect.stringContaining("/api/chat/threads/thread-ai-title-live/title/generate"),
      method: "POST",
    },
  ]);
});

test("cached archived chats are filtered to the signed-in owner", async () => {
  const cachedThread = (id: string, ownerUserId: string, title: string) => ({
    id,
    tenant_id: "tenant-example",
    owner_user_id: ownerUserId,
    title,
    model_id: "gpt-4o-mini",
    group_id: "group-litigation",
    pinned: false,
    archived: true,
    folder_id: null,
    used_agent: false,
    updated_at: "Just now",
    messages: [
      {
        id: `${id}-message`,
        role: "user",
        content: title,
        createdAt: "9:00 AM",
        status: "ok",
      },
    ],
  });
  window.localStorage.setItem(
    "aperture-chats-v2-user-admin",
    JSON.stringify([
      cachedThread("thread-admin-archive", "user-admin", "My archived matter"),
      cachedThread("thread-other-archive", "user-owner", "Another owner's archived matter"),
    ]),
  );

  await renderApp();

  fireEvent.click(
    await screen.findByRole("button", { name: "Account: Alex Morgan, Admin" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "View archived chats" }));

  expect(screen.getByText("My archived matter")).toBeInTheDocument();
  expect(screen.queryByText("Another owner's archived matter")).not.toBeInTheDocument();
  await waitFor(() => {
    const cached = window.localStorage.getItem("aperture-chats-v2-user-admin");
    expect(cached).toContain("thread-admin-archive");
    expect(cached).not.toContain("thread-other-archive");
  });
});

test("citations panel shows K labels and page or locator pills only when reported", async () => {
  completionCitations = [
    {
      id: "cite-chunk-1",
      source_name: "Discovery playbook",
      source_type: "knowledge",
      source_uri: "knowledge://kb-litigation/playbook",
      snippet: "Deadline chunk.",
      page_start: 3,
      page_end: 5,
      locator: null,
      chunk_id: "chunk-1",
      k_index: 1,
    },
    {
      id: "cite-chunk-2",
      source_name: "Discovery playbook",
      source_type: "knowledge",
      source_uri: "knowledge://kb-litigation/playbook",
      snippet: "Budget chunk.",
      page_start: 7,
      page_end: 7,
      locator: "Sheet: Q3",
      chunk_id: "chunk-2",
      k_index: 2,
    },
    {
      id: "cite-legacy",
      source_name: "Legacy memo",
      source_type: "knowledge",
      source_uri: "knowledge://kb-litigation/legacy",
      snippet: "Legacy snippet.",
    },
  ];

  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Where are the discovery deadlines?" } });
  fireEvent.keyDown(textarea, { key: "Enter" });
  expect(await screen.findByText(CANNED)).toBeInTheDocument();

  const conversation = document.querySelector(".message-list") as HTMLElement;
  fireEvent.click(within(conversation).getByRole("button", { name: /View 3 sources/i }));
  const panel = document.querySelector(".session-panel") as HTMLElement;
  expect(within(panel).getByText("Selected response · 3")).toBeInTheDocument();

  // Distinct chunks from the same source stay distinct entries.
  expect(within(panel).getAllByText("Discovery playbook")).toHaveLength(2);
  expect(within(panel).getByText("Deadline chunk.")).toBeInTheDocument();
  expect(within(panel).getByText("Budget chunk.")).toBeInTheDocument();

  // K labels plus page/locator pills come straight from the reported fields.
  expect(within(panel).getByText("K1")).toBeInTheDocument();
  expect(within(panel).getByText("K2")).toBeInTheDocument();
  expect(within(panel).getByText("Pages 3–5")).toBeInTheDocument();
  expect(within(panel).getByText("Sheet: Q3")).toBeInTheDocument();

  // Legacy citations render exactly as before: no K label, no fabricated page.
  const legacyItem = within(panel).getByText("Legacy memo").closest("li") as HTMLElement;
  expect(legacyItem.querySelector(".session-source-location")).toBeNull();
  expect(legacyItem.textContent).not.toMatch(/page/i);
});

test("editing a user message truncates the thread and resends through the normal send path", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "First question" } });
  fireEvent.keyDown(textarea, { key: "Enter" });
  expect(await screen.findByText(CANNED)).toBeInTheDocument();

  assistantReply = "Second answer.";
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Second question" } });
  fireEvent.keyDown(screen.getByLabelText("Message"), { key: "Enter" });
  expect(await screen.findByText("Second answer.")).toBeInTheDocument();
  expect(chatRequests).toHaveLength(2);

  const conversation = document.querySelector(".message-list") as HTMLElement;
  const firstPrompt = within(conversation).getByText("First question").closest(".message") as HTMLElement;
  fireEvent.click(within(firstPrompt).getByRole("button", { name: "Edit message" }));

  const editor = screen.getByRole("textbox", { name: "Edit message" });
  expect(editor).toHaveValue("First question");

  // Cancel restores the untouched thread and sends nothing.
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("textbox", { name: "Edit message" })).not.toBeInTheDocument();
  expect(within(conversation).getByText("Second question")).toBeInTheDocument();
  expect(within(conversation).getByText("Second answer.")).toBeInTheDocument();
  expect(chatRequests).toHaveLength(2);

  // Submitting the edit truncates at that message and re-runs the send path.
  assistantReply = "Revised answer.";
  const firstPromptAgain = within(conversation).getByText("First question").closest(".message") as HTMLElement;
  fireEvent.click(within(firstPromptAgain).getByRole("button", { name: "Edit message" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Edit message" }), {
    target: { value: "First question, revised" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send edited message" }));

  expect(await screen.findByText("Revised answer.")).toBeInTheDocument();
  expect(chatRequests).toHaveLength(3);
  // The resent request history contains only the edited turn — nothing stale.
  expect(chatRequests.at(-1)?.messages).toEqual([{ role: "user", content: "First question, revised" }]);

  const editedConversation = document.querySelector(".message-list") as HTMLElement;
  expect(within(editedConversation).getByText("First question, revised")).toBeInTheDocument();
  expect(within(editedConversation).queryByText("Second question")).not.toBeInTheDocument();
  expect(within(editedConversation).queryByText("Second answer.")).not.toBeInTheDocument();
  expect(within(editedConversation).queryByText(CANNED)).not.toBeInTheDocument();
  expect(document.querySelectorAll(".message-list > .message")).toHaveLength(2);

  // The persisted thread history holds no stale later messages either.
  await waitFor(() => {
    const raw = window.localStorage.getItem("aperture-chats-v2-user-admin") ?? "";
    expect(raw).toContain("Revised answer.");
    expect(raw).not.toContain("Second question");
    expect(raw).not.toContain("Second answer.");
  });
});

test("composer web links ride as fetch_urls and surface returned web citations", async () => {
  completionCitations = [
    {
      id: "cite-fetch-1",
      source_name: "example.com/page",
      source_type: "web",
      source_uri: "https://example.com/page",
      snippet: "Fetched page excerpt.",
    },
  ];

  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const composer = document.querySelector(".composer") as HTMLElement;
  fireEvent.click(within(composer).getByRole("button", { name: "Add attachment" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Web page by link/ }));
  fireEvent.change(within(composer).getByRole("textbox", { name: "Web page address" }), {
    target: { value: "https://example.com/page" },
  });
  fireEvent.click(within(composer).getByRole("button", { name: "Add link" }));
  expect(within(composer).getByRole("button", { name: "Remove link https://example.com/page" })).toBeInTheDocument();

  const textarea = screen.getByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Summarize the linked page" } });
  fireEvent.keyDown(textarea, { key: "Enter" });

  await waitFor(() => expect(chatRequests).toHaveLength(1));
  expect(chatRequests[0].fetch_urls).toEqual(["https://example.com/page"]);
  expect(await screen.findByText(CANNED)).toBeInTheDocument();
  // The links belong to the sent message, so the chips clear with the draft.
  expect(screen.queryByRole("button", { name: "Remove link https://example.com/page" })).not.toBeInTheDocument();

  const conversation = document.querySelector(".message-list") as HTMLElement;
  fireEvent.click(within(conversation).getByRole("button", { name: /View 1 source/i }));
  const panel = document.querySelector(".session-panel") as HTMLElement;
  const sourceLink = within(panel).getByRole("link", { name: "example.com/page" });
  expect(sourceLink).toHaveAttribute("href", "https://example.com/page");
  expect(within(panel).getByText("Fetched page excerpt.")).toBeInTheDocument();
});

test("sources hidden by workspace admins never appear in the chat attach menu", async () => {
  const connectors = sampleData.connectors;
  sampleData.connectors = connectors.map((connector) =>
    ["imanage", "microsoft-graph"].includes(connector.id) ? { ...connector, hidden: true } : connector,
  );
  try {
    await renderApp();
    const composer = document.querySelector(".composer") as HTMLElement;
    fireEvent.click(within(composer).getByRole("button", { name: "Add attachment" }));
    const menu = screen.getByRole("menu", { name: "Add attachment" });
    expect(within(menu).getByRole("menuitem", { name: "Google Drive" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Box" })).toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: "iManage" })).not.toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: "OneDrive" })).not.toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: "SharePoint" })).not.toBeInTheDocument();
  } finally {
    sampleData.connectors = connectors;
  }
});

test("the composer rejects invalid links and more than three links with honest copy", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const composer = document.querySelector(".composer") as HTMLElement;
  fireEvent.click(within(composer).getByRole("button", { name: "Add attachment" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Web page by link/ }));

  const addLink = (value: string) => {
    fireEvent.change(within(composer).getByRole("textbox", { name: "Web page address" }), {
      target: { value },
    });
    fireEvent.click(within(composer).getByRole("button", { name: "Add link" }));
  };

  addLink("not-a-link");
  expect(
    within(composer).getByText("Enter a full web address starting with http:// or https://."),
  ).toBeInTheDocument();

  addLink("https://example.com/a");
  addLink("https://example.com/b");
  addLink("https://example.com/c");
  expect(within(composer).getAllByRole("button", { name: /^Remove link/ })).toHaveLength(3);

  addLink("https://example.com/d");
  expect(within(composer).getByText("You can attach up to 3 web links per message.")).toBeInTheDocument();
  expect(within(composer).getAllByRole("button", { name: /^Remove link/ })).toHaveLength(3);
  expect(within(composer).queryByRole("button", { name: "Remove link https://example.com/d" })).not.toBeInTheDocument();

  const textarea = screen.getByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Use only the accepted links" } });
  fireEvent.keyDown(textarea, { key: "Enter" });

  await waitFor(() => expect(chatRequests).toHaveLength(1));
  expect(chatRequests[0].fetch_urls).toEqual([
    "https://example.com/a",
    "https://example.com/b",
    "https://example.com/c",
  ]);
});

test("a blocked ad-hoc URL surfaces the backend error with no success state", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const composer = document.querySelector(".composer") as HTMLElement;
  fireEvent.click(within(composer).getByRole("button", { name: "Add attachment" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Web page by link/ }));
  fireEvent.change(within(composer).getByRole("textbox", { name: "Web page address" }), {
    target: { value: "https://blocked.example.com/page" },
  });
  fireEvent.click(within(composer).getByRole("button", { name: "Add link" }));

  const textarea = screen.getByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Summarize the blocked page" } });
  fireEvent.keyDown(textarea, { key: "Enter" });

  const error = await screen.findByText("The web page could not be fetched: the address is not allowed.");
  expect(error).toHaveClass("message-error");
  expect(screen.queryByText(CANNED)).not.toBeInTheDocument();
});


test("the empty-chat greeting follows the time of day", async () => {
  const { timeOfDayGreeting } = await import("./components/ChatWorkspace");
  expect(timeOfDayGreeting(5, "Taylor Example")).toBe("Good morning, Taylor.");
  expect(timeOfDayGreeting(11, "Taylor Example")).toBe("Good morning, Taylor.");
  expect(timeOfDayGreeting(12, "Jane Smith")).toBe("Good afternoon, Jane.");
  expect(timeOfDayGreeting(16, "Jane Smith")).toBe("Good afternoon, Jane.");
  expect(timeOfDayGreeting(17, "Casey Doe")).toBe("Good evening, Casey.");
  expect(timeOfDayGreeting(20, "Casey Doe")).toBe("Good evening, Casey.");
  expect(timeOfDayGreeting(23, "Drew Parker")).toBe("Burning the midnight oil, Drew?");
  expect(timeOfDayGreeting(2, "Drew Parker")).toBe("Burning the midnight oil, Drew?");
  expect(timeOfDayGreeting(9, "")).toBe("Good morning, there.");
});

test("provider cards resolve real brand marks with an honest letter fallback", async () => {
  const { providerBrandIconPath } = await import("./components/providerIcons");
  expect(providerBrandIconPath("OpenRouter", "openrouter")).toBeTruthy();
  expect(providerBrandIconPath("OpenAI", "openai")).toBeTruthy();
  expect(providerBrandIconPath("Anthropic", "anthropic")).toBeTruthy();
  // Groq rides the generic openai-compatible runtime: it gets its own bundled
  // mark and must NOT inherit the OpenAI logo from its kind.
  expect(providerBrandIconPath("Groq", "openai-compatible")).toBeTruthy();
  expect(providerBrandIconPath("Groq", "openai-compatible")).not.toBe(
    providerBrandIconPath("OpenAI", "openai"),
  );
  // Unknown vendors still fall back to the honest letter.
  expect(providerBrandIconPath("Cerebras", "openai-compatible")).toBeNull();
});

test("prompt improver stays hidden until there is a draft, then rewrites in place", async () => {
  assistantReply = "Review the attached Q3 vendor policy for compliance gaps, citing each violated clause.";
  let releaseCompletion!: () => void;
  chatCompletionGate = new Promise<void>((resolve) => {
    releaseCompletion = resolve;
  });

  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  const textarea = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;

  expect(screen.queryByRole("button", { name: "Improve prompt" })).not.toBeInTheDocument();

  fireEvent.change(textarea, { target: { value: "check policy ok?" } });
  const expandButton = screen.getByRole("button", { name: "Expand prompt editor" });
  fireEvent.click(expandButton);
  expect(screen.getByText("Expanded prompt")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Send message" })).not.toBeInTheDocument();
  fireEvent.keyDown(textarea, { key: "Enter" });
  expect(chatRequests).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Collapse prompt editor" }));
  expect(screen.queryByText("Expanded prompt")).not.toBeInTheDocument();

  const improveButton = screen.getByRole("button", { name: "Improve prompt" });
  expect(improveButton).toBeEnabled();
  fireEvent.click(improveButton);

  // While the rewrite runs: the composer carries the progress rail, the draft
  // is locked, and sending is blocked so the old text cannot slip out mid-rewrite.
  await waitFor(() => {
    expect(document.querySelector(".composer.is-improving")).toBeTruthy();
  });
  expect(document.querySelector(".composer-improve-rail.is-running")).toBeTruthy();
  expect(textarea).toHaveAttribute("readonly");
  expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();

  releaseCompletion();

  // The rewrite lands in the composer — nothing was sent to the conversation —
  // and the improving state stops so the user can review and send.
  await waitFor(() => {
    expect(textarea.value).toBe(
      "Review the attached Q3 vendor policy for compliance gaps, citing each violated clause.",
    );
  });
  expect(document.querySelector(".composer.is-improving")).toBeNull();
  expect(document.querySelector(".message-list")).toBeNull();
  const restoreButton = screen.getByRole("button", { name: "Restore original prompt" });
  fireEvent.click(restoreButton);
  expect(textarea.value).toBe("check policy ok?");
  expect(screen.queryByRole("button", { name: "Restore original prompt" })).not.toBeInTheDocument();

  // The improver call is a real completion with the improver contract: the
  // system instruction rides along and the draft is quoted for rewriting only.
  expect(chatRequests).toHaveLength(1);
  const messages = chatRequests[0].messages as Array<{ role: string; content: string }>;
  expect(messages[0].role).toBe("system");
  expect(messages[0].content).toContain("Do not answer the prompt");
  expect(messages[1].content).toContain("check policy ok?");
});


test("knowledge shortcut loads delayed files through draft rerenders and retries a failed listing", async () => {
  const originalFetch = globalThis.fetch;
  let releaseDocuments!: () => void;
  const gate = new Promise<void>((resolve) => { releaseDocuments = resolve; });
  let fail = true;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (/\/api\/knowledge\/[^/]+\/documents$/.test(url)) {
      await gate;
      if (fail) return new Response("unavailable", { status: 503 });
      return new Response(JSON.stringify([{ id: `doc-handbook-${url.split("/").at(-2)}`, name: "Team handbook.pdf" }]), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    }
    return originalFetch(input, init);
  }));
  await renderApp();
  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "#" } });
  expect(screen.getByText("Loading files…")).toBeInTheDocument();
  fireEvent.change(textarea, { target: { value: "#Team" } });
  await act(async () => releaseDocuments());
  expect(await screen.findByText(/Some files could not be loaded/)).toBeInTheDocument();
  expect(screen.queryByText("Loading files…")).not.toBeInTheDocument();
  fail = false;
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  const choices = await screen.findAllByRole("option", { name: /Team handbook.pdf/ });
  fireEvent.click(choices[0]);
  expect(textarea).toHaveValue("");
  expect(screen.queryByText(/Some files could not be loaded/)).not.toBeInTheDocument();
});

test("IME confirmation does not send a message or choose a shortcut", async () => {
  await renderApp();
  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "日本語の質問" } });
  fireEvent.keyDown(textarea, { key: "Enter", isComposing: true });
  expect(chatRequests).toHaveLength(0);
  expect(textarea).toHaveValue("日本語の質問");
  fireEvent.keyDown(textarea, { key: "Enter", keyCode: 229 });
  expect(chatRequests).toHaveLength(0);
  fireEvent.keyDown(textarea, { key: "Enter" });
  await waitFor(() => expect(chatRequests).toHaveLength(1));
});

test("composer shortcut lists do not trap Tab and expose the highlighted choice", async () => {
  await renderApp();
  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "#" } });
  const list = screen.getByRole("listbox", { name: "Knowledge commands" });
  expect(textarea).toHaveAttribute("aria-controls", list.id);
  const activeId = textarea.getAttribute("aria-activedescendant");
  expect(activeId && document.getElementById(activeId)).toHaveAttribute("aria-selected", "true");
  expect(fireEvent.keyDown(textarea, { key: "Tab" })).toBe(true);
  expect(screen.queryByRole("listbox", { name: "Knowledge commands" })).not.toBeInTheDocument();
});

test("send options consolidates settings and searchable resources", async () => {
  await renderApp();
  expect(await screen.findByLabelText("Message")).not.toHaveAttribute("data-tooltip");
  expect(screen.queryByRole("button", { name: "Composer shortcuts" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Send options" }));
  const panel = screen.getByRole("dialog", { name: "Send options" });
  expect(within(panel).getByRole("checkbox", { name: "Stream replies" })).toBeInTheDocument();
  expect(within(panel).getByRole("group", { name: "Reasoning level" })).toBeInTheDocument();
  expect(within(panel).getByRole("button", { name: "Send now" })).toBeDisabled();
  fireEvent.click(within(panel).getByRole("radio", { name: "Resources" }));
  expect(within(panel).getByRole("textbox", { name: "Find a resource" })).toBeInTheDocument();
  expect(panel).toHaveTextContent("Shift + Enter adds a line");
  const guide = within(panel).getByRole("group", { name: "Type shortcuts in chat" });
  expect(guide).toHaveTextContent("Type a symbol directly in the chat message box");
  // The symbol legend is for people who want it, so it starts folded away.
  expect(guide).not.toHaveAttribute("open");
  for (const [symbol, label] of [["/", "Prompts & connections"], ["@", "Agents"], ["#", "Knowledge bases & files"], ["$", "Skill files"], [">", "Automations"]]) {
    const description = within(guide).getByText(label).closest("div")!;
    expect(description.querySelector("dt")).toHaveTextContent(symbol);
  }
  fireEvent.click(within(panel).getByRole("button", { name: "Close send options" }));
  expect(screen.queryByRole("dialog", { name: "Send options" })).not.toBeInTheDocument();
});

test("resources open on category tiles and show one category at a time", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "Send options" }));
  fireEvent.click(screen.getByRole("radio", { name: "Resources" }));
  const panel = screen.getByRole("dialog", { name: "Send options" });
  const categories = () => within(panel).getByRole("group", { name: "Resource categories" });
  expect(within(categories()).getAllByRole("button").map((tile) => tile.querySelector("strong")?.textContent)).toEqual([
    "Knowledge bases", "Knowledge files", "Connections", "Prompts", "Agents", "Skill files", "Automations", "All resources",
  ]);
  expect(within(panel).queryByRole("button", { name: /^Hermes Agent MCP/ })).not.toBeInTheDocument();

  fireEvent.click(within(categories()).getByRole("button", { name: /^Connections/ }));
  expect(within(panel).queryByRole("group", { name: "Resource categories" })).not.toBeInTheDocument();
  expect(within(panel).queryByRole("button", { name: /^Approval Email/ })).not.toBeInTheDocument();
  expect(within(panel).getByRole("heading", { name: "Connections" })).toBeInTheDocument();
  fireEvent.click(within(panel).getByRole("button", { name: /^Hermes Agent MCP/ }));

  fireEvent.click(within(panel).getByRole("button", { name: "Back" }));
  expect(within(categories()).getByRole("button", { name: /^Connections/ })).toHaveTextContent("1 in use");
  await waitFor(() => expect(within(categories()).getByRole("button", { name: /^Connections/ })).toHaveFocus());

  fireEvent.click(within(categories()).getByRole("button", { name: /^All resources/ }));
  expect(within(panel).getByRole("button", { name: /^Hermes Agent MCP/ })).toHaveAttribute("aria-pressed", "true");
  expect(within(panel).getByRole("button", { name: /^Approval Email/ })).toBeInTheDocument();
});

test("resource search looks across categories and clearing it returns to the tiles", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "Send options" }));
  fireEvent.click(screen.getByRole("radio", { name: "Resources" }));
  const panel = screen.getByRole("dialog", { name: "Send options" });
  const search = within(panel).getByRole("textbox", { name: "Find a resource" });
  fireEvent.change(search, { target: { value: "Approval" } });
  expect(within(panel).getByRole("heading", { name: "Search results" })).toBeInTheDocument();
  expect(within(panel).queryByRole("group", { name: "Resource categories" })).not.toBeInTheDocument();
  // Typing must stay in the search box even though the results view just appeared.
  search.focus();
  expect(search).toHaveFocus();
  expect(within(panel).getByRole("button", { name: /^Approval Email/ })).toBeInTheDocument();

  fireEvent.change(search, { target: { value: "" } });
  expect(within(panel).getByRole("group", { name: "Resource categories" })).toBeInTheDocument();

  fireEvent.change(search, { target: { value: "Approval" } });
  fireEvent.click(within(panel).getByRole("button", { name: "Back" }));
  expect(search).toHaveValue("");
  expect(within(panel).getByRole("group", { name: "Resource categories" })).toBeInTheDocument();
});

test("send options follows the visible viewport when the phone keyboard opens", async () => {
  const viewport = Object.assign(new EventTarget(), { width: 390, height: 844, offsetTop: 0, offsetLeft: 0 });
  vi.stubGlobal("visualViewport", viewport);
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "Send options" }));
  const panel = screen.getByRole("dialog", { name: "Send options" });
  expect(panel.style.maxWidth).toBe("366px");
  viewport.height = 360;
  viewport.offsetTop = 100;
  fireEvent(viewport, new Event("resize"));
  expect(panel.style.maxHeight).toBe("336px");
  expect(Number.parseFloat(panel.style.top)).toBeGreaterThanOrEqual(112);
  expect(Number.parseFloat(panel.style.top)).toBeLessThanOrEqual(448);
  fireEvent.click(screen.getByRole("button", { name: "Close send options" }));
  viewport.height = 844;
  fireEvent(viewport, new Event("resize"));
  expect(panel.style.maxHeight).toBe("336px");
});

test("resource search inserts a prompt while preserving the existing draft", async () => {
  await renderApp();
  const textarea = await screen.findByLabelText("Message") as HTMLTextAreaElement;
  fireEvent.change(textarea, { target: { value: "Keep this draft." } });
  textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  fireEvent.click(screen.getByRole("button", { name: "Send options" }));
  fireEvent.click(screen.getByRole("radio", { name: "Resources" }));
  const search = screen.getByRole("textbox", { name: "Find a resource" });
  fireEvent.change(search, { target: { value: "Approval Email" } });
  fireEvent.keyDown(search, { key: "Enter" });
  expect(chatRequests).toHaveLength(0);
  expect(screen.queryByRole("button", { name: /^Hermes Agent MCP/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /^Approval Email/ }));
  expect(textarea.value).toMatch(/^Keep this draft\. Before any external send/);
  expect(screen.queryByRole("dialog", { name: "Send options" })).not.toBeInTheDocument();
});

test("MCP picked through commands and resources has one summary and one request entry", async () => {
  window.localStorage.setItem("aperture-default-model-user-admin", "openrouter-openai-gpt-4o-mini");
  await renderApp();
  const textarea = await screen.findByLabelText("Message");
  fireEvent.click(screen.getByRole("button", { name: "Send options" }));
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /^Agent / }));
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /^Agent / }));
  fireEvent.click(screen.getByRole("button", { name: "Close send options" }));
  fireEvent.change(textarea, { target: { value: "/Hermes" } });
  fireEvent.click(screen.getByRole("option", { name: /Hermes Agent MCP/ }));
  fireEvent.change(textarea, { target: { value: "/Hermes" } });
  fireEvent.click(screen.getByRole("option", { name: /Hermes Agent MCP/ }));
  fireEvent.click(screen.getByRole("button", { name: "Send options" }));
  fireEvent.click(screen.getByRole("radio", { name: "Resources" }));
  const panel = screen.getByRole("dialog", { name: "Send options" });
  fireEvent.click(within(panel).getByRole("button", { name: /^Connections/ }));
  const connection = within(panel).getByRole("button", { name: /^Hermes Agent MCP/ });
  expect(connection).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(connection);
  expect(connection).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(connection);
  expect(connection).toHaveAttribute("aria-pressed", "true");
  expect(document.querySelectorAll(".composer-mcp-chip")).toHaveLength(0);
  expect(document.querySelectorAll(".composer-tools-status")).toHaveLength(1);
  expect(document.querySelector(".composer-tools-status b")).toHaveTextContent("2"); // Web + one connection.
  fireEvent.click(within(panel).getByRole("button", { name: "Close send options" }));
  fireEvent.change(textarea, { target: { value: "Find the project notes." } });
  fireEvent.keyDown(textarea, { key: "Enter" });
  const approval = (await screen.findByText(/^Allow .+ for this message\?$/)).closest(".composer-approval-request") as HTMLElement;
  fireEvent.click(within(approval).getByRole("button", { name: "Approve" }));
  await waitFor(() => expect(chatRequests).toHaveLength(1));
  expect(chatRequests[0].tool_config_ids).toEqual(["tool-hermes-agent-mcp"]);
  expect(chatRequests[0].agent_profile_id).toBeNull();
});

test("clearing the single summary removes connections selected in resources", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "Send options" }));
  fireEvent.click(screen.getByRole("radio", { name: "Resources" }));
  fireEvent.click(screen.getByRole("button", { name: /^Connections/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Hermes Agent MCP/ }));
  fireEvent.click(screen.getByRole("button", { name: "Close send options" }));
  fireEvent.click(screen.getByRole("button", { name: "Turn off active tools" }));
  expect(document.querySelector(".composer-tools-status")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Send options" }));
  expect(screen.getByRole("button", { name: /^Hermes Agent MCP/ })).toHaveAttribute("aria-pressed", "false");
});

test("attachment send preserves the next prompt and files staged while an upload is in flight", async () => {
  const originalFetch = globalThis.fetch;
  let releaseUpload!: () => void;
  const gate = new Promise<void>((resolve) => { releaseUpload = resolve; });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.endsWith("/api/chat/attachments")) await gate;
    return originalFetch(input, init);
  }));
  await renderApp();
  const textarea = await screen.findByLabelText("Message");
  const fileInput = screen.getByLabelText("Upload files from computer");
  fireEvent.change(textarea, { target: { value: "Read the first document." } });
  fireEvent.change(fileInput, { target: { files: [new File(["first"], "first.pdf", { type: "application/pdf" })] } });
  fireEvent.keyDown(textarea, { key: "Enter" });
  fireEvent.change(textarea, { target: { value: "Compare this second document next." } });
  fireEvent.change(fileInput, { target: { files: [new File(["second"], "second.pdf", { type: "application/pdf" })] } });
  await act(async () => releaseUpload());
  await waitFor(() => expect(chatRequests).toHaveLength(1));
  const nextTextarea = screen.getByLabelText("Message");
  expect(nextTextarea).toHaveValue("Compare this second document next.");
  const composer = nextTextarea.closest("form")!;
  expect(within(composer).getByRole("button", { name: "Remove second.pdf" })).toBeInTheDocument();
  expect(within(composer).queryByRole("button", { name: "Remove first.pdf" })).not.toBeInTheDocument();
  expect(uploadRequests.map((request) => request.name)).toEqual(["first.pdf"]);
});

test("a failed upload keeps the draft and staged files without marking later attachments as failed", async () => {
  const originalFetch = globalThis.fetch;
  let releaseUpload!: () => void;
  const gate = new Promise<void>((resolve) => { releaseUpload = resolve; });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.endsWith("/api/chat/attachments")) {
      await gate;
      return new Response(JSON.stringify({ detail: "Upload unavailable. Try again." }), {
        status: 503, headers: { "Content-Type": "application/json" },
      });
    }
    return originalFetch(input, init);
  }));
  await renderApp();
  const textarea = await screen.findByLabelText("Message");
  const fileInput = screen.getByLabelText("Upload files from computer");
  fireEvent.change(textarea, { target: { value: "Review these documents." } });
  fireEvent.change(fileInput, { target: { files: [new File(["first"], "first.pdf", { type: "application/pdf" })] } });
  fireEvent.keyDown(textarea, { key: "Enter" });
  fireEvent.change(fileInput, { target: { files: [new File(["second"], "second.pdf", { type: "application/pdf" })] } });
  await act(async () => releaseUpload());
  expect(await screen.findByText("Upload unavailable. Try again.")).toBeInTheDocument();
  expect(textarea).toHaveValue("Review these documents.");
  expect(chatRequests).toHaveLength(0);
  expect(screen.getByRole("button", { name: "Remove first.pdf" }).closest(".attach-chip")).toHaveClass("is-error");
  expect(screen.getByRole("button", { name: "Remove second.pdf" }).closest(".attach-chip")).not.toHaveClass("is-error");
});

test("starter actions stage an editable prompt without sending it", async () => {
  await renderApp();
  const textarea = await screen.findByLabelText("Message");
  fireEvent.click(screen.getByRole("button", { name: "Compare options" }));
  expect(textarea).toHaveValue("Help me compare these options: ");
  expect(textarea).toHaveFocus();
  expect(chatRequests).toHaveLength(0);
  expect(screen.queryByRole("group", { name: "Start a conversation" })).not.toBeInTheDocument();
});

test("expanded composer and its nested file picker contain focus and dismiss one layer at a time", async () => {
  await renderApp();
  const textarea = await screen.findByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Review this document." } });
  const expand = screen.getByRole("button", { name: "Expand prompt editor" });
  act(() => expand.focus());
  fireEvent.click(expand);
  const editor = screen.getByRole("dialog", { name: "Expanded prompt editor" });
  expect(textarea).toHaveFocus();
  expect(within(editor).queryByRole("button", { name: "Expand prompt editor" })).not.toBeInTheDocument();
  const attach = within(editor).getByRole("button", { name: "Add attachment" });
  fireEvent.click(attach);
  fireEvent.click(within(editor).getByRole("menuitem", { name: "Google Drive" }));
  const picker = await screen.findByRole("dialog", { name: "Choose from Google Drive" });
  const pickerClose = within(picker).getByRole("button", { name: "Close" });
  expect(pickerClose).toHaveFocus();
  fireEvent.keyDown(pickerClose, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "Choose from Google Drive" })).not.toBeInTheDocument();
  expect(screen.getByRole("dialog", { name: "Expanded prompt editor" })).toBeInTheDocument();
  expect(attach).toHaveFocus();
  fireEvent.keyDown(attach, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "Expanded prompt editor" })).not.toBeInTheDocument();
  expect(expand).toHaveFocus();
  expect(textarea).toHaveValue("Review this document.");
});

test("session details behaves as a keyboard modal on smaller screens", async () => {
  const previousWidth = window.innerWidth;
  Object.defineProperty(window, "innerWidth", { value: 700, configurable: true, writable: true });
  try {
    await renderApp();
    const trigger = screen.getByRole("button", { name: "Session info" });
    act(() => trigger.focus());
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Session details" });
    const close = within(dialog).getByRole("button", { name: "Close session details" });
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Session details" })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  } finally {
    Object.defineProperty(window, "innerWidth", { value: previousWidth, configurable: true, writable: true });
    act(() => window.dispatchEvent(new Event("resize")));
  }
});

test("session details lists every composer symbol shortcut", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "Session info" }));
  const shortcuts = await screen.findByRole("group", { name: "Symbol shortcuts" });
  expect(shortcuts).toHaveTextContent("Start a word in the message box with a symbol");
  for (const [symbol, label] of [["/", "Prompts & connections"], ["@", "Agents"], ["#", "Knowledge bases & files"], ["$", "Skill files"], [">", "Automations"]]) {
    const row = within(shortcuts).getByText(label).closest("div")!;
    expect(row.querySelector("dt")).toHaveTextContent(symbol);
  }
});

test("cloud file arrow navigation moves focus and Space toggles a file without attaching it", async () => {
  const originalFetch = globalThis.fetch;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/chat/cloud-attachments/google-drive/items")) {
      return new Response(JSON.stringify(["Alpha memo", "Beta memo"].map((name, index) => ({
        id: `file-${index}`, name, kind: "Text", size: "10 B", mime_type: "text/plain", item_type: "file",
      }))), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return originalFetch(input, init);
  }));
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "Add attachment" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Google Drive" }));
  const first = await screen.findByRole("option", { name: /Alpha memo/ });
  const second = screen.getByRole("option", { name: /Beta memo/ });
  expect(screen.getByRole("listbox", { name: "Google Drive files" })).toHaveAttribute("aria-multiselectable", "true");
  act(() => first.focus());
  fireEvent.keyDown(first, { key: "ArrowDown" });
  expect(second).toHaveFocus();
  expect(second).toHaveAttribute("aria-selected", "false");
  fireEvent.keyDown(second, { key: " " });
  expect(second).toHaveAttribute("aria-selected", "true");
  expect(cloudImportRequests).toHaveLength(0);
  fireEvent.keyDown(second, { key: "Home" });
  expect(first).toHaveFocus();
});

test("a document request waits for a choice, then starts writing in Drafts", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  await screen.findByLabelText("Message");
  sendFromComposer("Write an essay about remote work for distributed teams");

  const offer = await screen.findByRole("region", { name: "Write this in Drafts?" });
  expect(within(offer).getByRole("button", { name: "Write in Drafts" })).toBeEnabled();
  expect(within(offer).getByRole("button", { name: "Continue in chat" })).toBeEnabled();
  // Held, not sent: nothing reached a model and the composer is cleared.
  expect(screen.getByText("Write an essay about remote work for distributed teams")).toBeInTheDocument();
  expect(chatRequests).toHaveLength(0);
  expect(screen.getByLabelText("Message")).toHaveValue("");
  expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();

  fireEvent.click(within(offer).getByRole("button", { name: "Write in Drafts" }));

  await waitFor(() => expect(draftRequests()).toHaveLength(1));
  expect(window.location.pathname).toBe("/drafts");
  expect(requestText(draftRequests()[0])).toContain("User request: Write an essay about remote work for distributed teams");
  // A new chat has no earlier conversation to carry.
  expect(requestText(draftRequests()[0])).not.toContain("<chat_conversation>");
  expect(chatRequests.filter((request) => request.surface !== "draft")).toHaveLength(0);
  expect(await screen.findByText("Writing the document you asked for in chat.")).toBeInTheDocument();
});

test("a slide deck request builds in the Drafts deck editor", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  await screen.findByLabelText("Message");
  sendFromComposer("I want to see a PowerPoint on our Q3 results for the board");

  const offer = await screen.findByRole("region", { name: "Build this as a slide deck?" });
  fireEvent.click(within(offer).getByRole("button", { name: "Build in deck editor" }));

  await waitFor(() => expect(draftRequests().length).toBeGreaterThan(0));
  expect(window.location.pathname).toBe("/drafts");
  expect(requestText(draftRequests()[0])).toContain("You are a presentation writer producing a slide deck");
  expect(requestText(draftRequests()[0])).toContain("I want to see a PowerPoint on our Q3 results for the board");
  expect(await screen.findByText("Building the slide deck you asked for in chat.")).toBeInTheDocument();
  // The deck editor is active, not the document editor.
  expect(screen.getByText("Deck Assistant")).toBeInTheDocument();
});

test("a spreadsheet request offers the Drafts spreadsheet editor and builds the workbook there", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  await screen.findByLabelText("Message");
  sendFromComposer("Create a spreadsheet of our Q3 marketing budget by channel");

  const offer = await screen.findByRole("region", { name: "Build this as a spreadsheet?" });
  expect(within(offer).getByText(/exports to Excel/)).toBeInTheDocument();
  expect(within(offer).getByRole("button", { name: "Continue in chat" })).toBeEnabled();
  expect(chatRequests).toHaveLength(0);
  fireEvent.click(within(offer).getByRole("button", { name: "Build in spreadsheet editor" }));

  await waitFor(() => expect(draftRequests().length).toBeGreaterThan(0));
  expect(window.location.pathname).toBe("/drafts");
  expect(requestText(draftRequests()[0])).toContain("You are the spreadsheet assistant inside Aperture Drafts");
  expect(requestText(draftRequests()[0])).toContain("User request: Create a spreadsheet of our Q3 marketing budget by channel");
  expect(await screen.findByText("Building the spreadsheet you asked for in chat.")).toBeInTheDocument();
  // The spreadsheet editor is active, not the document or deck editor.
  expect(screen.getByText("Spreadsheet Assistant")).toBeInTheDocument();
  expect(screen.getByRole("group", { name: "Draft format" })).toHaveAttribute("data-mode", "spreadsheet");
});

test("a spreadsheet request can stay in chat", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  await screen.findByLabelText("Message");
  sendFromComposer("Build a pivot table of revenue by region");

  const offer = await screen.findByRole("region", { name: "Build this as a spreadsheet?" });
  fireEvent.click(within(offer).getByRole("button", { name: "Continue in chat" }));

  expect(await screen.findByText(CANNED)).toBeInTheDocument();
  expect(chatRequests).toHaveLength(1);
  expect(window.location.pathname).not.toBe("/drafts");
  expect(screen.queryByRole("region", { name: "Build this as a spreadsheet?" })).not.toBeInTheDocument();
});

test("continue in chat sends the held request once, as typed", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  await screen.findByLabelText("Message");
  sendFromComposer("Draft a memo to the board about the Q3 offsite");

  const offer = await screen.findByRole("region", { name: "Write this in Drafts?" });
  // Sending again while a choice is open never sends a second request.
  sendFromComposer("Also mention the budget");
  expect(chatRequests).toHaveLength(0);
  expect(screen.getByLabelText("Message")).toHaveValue("Also mention the budget");

  fireEvent.click(within(offer).getByRole("button", { name: "Continue in chat" }));

  expect(await screen.findByText(CANNED)).toBeInTheDocument();
  expect(chatRequests).toHaveLength(1);
  expect(chatRequests[0].surface).toBe("chat");
  expect(requestText(chatRequests[0])).toContain("Draft a memo to the board about the Q3 offsite");
  expect(screen.queryByRole("region", { name: "Write this in Drafts?" })).not.toBeInTheDocument();
  expect(window.location.pathname).not.toBe("/drafts");
  expect(screen.getByLabelText("Message")).toHaveValue("Also mention the budget");
});

test("edit request puts the held request back in the composer", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  await screen.findByLabelText("Message");
  sendFromComposer("Create a slide deck about onboarding best practices");

  const offer = await screen.findByRole("region", { name: "Build this as a slide deck?" });
  fireEvent.click(within(offer).getByRole("button", { name: "Edit request" }));

  expect(screen.getByLabelText("Message")).toHaveValue("Create a slide deck about onboarding best practices");
  expect(screen.queryByRole("region", { name: "Build this as a slide deck?" })).not.toBeInTheDocument();
  expect(chatRequests).toHaveLength(0);
});

test("ordinary chat messages never show the Drafts offer", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  await screen.findByLabelText("Message");
  sendFromComposer("How do I write a good cover letter?");

  expect(await screen.findByText(CANNED)).toBeInTheDocument();
  expect(chatRequests).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "Write in Drafts" })).not.toBeInTheDocument();
});

test("a request that states its length gets the Drafts offer, and a short email is answered in chat", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  await screen.findByLabelText("Message");
  sendFromComposer("Write a two-sentence email thanking the board");

  expect(await screen.findByText(CANNED)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Write in Drafts" })).not.toBeInTheDocument();

  sendFromComposer("Please write a ten-page analysis of the zoning change");

  const offer = await screen.findByRole("region", { name: "Write this in Drafts?" });
  expect(within(offer).getByRole("button", { name: "Write in Drafts" })).toBeEnabled();
  expect(within(offer).getByRole("button", { name: "Continue in chat" })).toBeEnabled();
  // Held, not sent: only the email reached a model.
  expect(chatRequests).toHaveLength(1);
});

test("a stated length gets no Drafts offer when a link is attached to be read", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const composer = document.querySelector(".composer") as HTMLElement;
  fireEvent.click(within(composer).getByRole("button", { name: "Add attachment" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Web page by link/ }));
  fireEvent.change(within(composer).getByRole("textbox", { name: "Web page address" }), {
    target: { value: "https://example.com/page" },
  });
  fireEvent.click(within(composer).getByRole("button", { name: "Add link" }));
  sendFromComposer("Please write an 8-page overview of our parental leave options");

  expect(await screen.findByText(CANNED)).toBeInTheDocument();
  expect(chatRequests).toHaveLength(1);
  expect(chatRequests[0].fetch_urls).toEqual(["https://example.com/page"]);
  expect(screen.queryByRole("button", { name: "Write in Drafts" })).not.toBeInTheDocument();
});

test("a stated length gets no Drafts offer in Agent mode", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));

  const composer = document.querySelector(".composer") as HTMLElement;
  fireEvent.click(within(composer).getByRole("button", { name: "Send options" }));
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Agent Let a specialized assistant answer." }));
  fireEvent.keyDown(document, { key: "Escape" });
  await screen.findByLabelText("Message");
  sendFromComposer("Please write an 8-page overview of our parental leave options");

  // Agent mode goes on to its own step (the tool approval), never to the offer.
  expect(await screen.findByText(/^Allow .+ for this message\?$/)).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Write this in Drafts?" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Write in Drafts" })).not.toBeInTheDocument();
});

test("a mid-chat document request carries the earlier conversation into Drafts", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  await screen.findByLabelText("Message");
  sendFromComposer("Our churn fell to 2.1% in Q3 and partner leads grew 30%.");
  expect(await screen.findByText(CANNED)).toBeInTheDocument();

  sendFromComposer("Now write a report on this for the leadership team");
  const offer = await screen.findByRole("region", { name: "Write this in Drafts?" });
  expect(within(offer).getByText("This conversation comes along if you pick Drafts.")).toBeInTheDocument();
  fireEvent.click(within(offer).getByRole("button", { name: "Write in Drafts" }));

  await waitFor(() => expect(draftRequests().length).toBeGreaterThan(0));
  const prompt = requestText(draftRequests()[0]);
  expect(prompt).toContain("User request: Now write a report on this for the leadership team");
  expect(prompt).toContain("<chat_conversation>");
  expect(prompt).toContain("User: Our churn fell to 2.1% in Q3 and partner leads grew 30%.");
  expect(prompt).toContain(`Assistant: ${CANNED}`);
});

const MATRIX_REPLY = [
  "To build the state-by-state P&L matrix, which of these should it cover?",
  "",
  "| Focus | What the matrix would include |",
  "| --- | --- |",
  "| **State taxes and compliance** | Taxes affecting profit and filing requirements |",
  "| **Internal P&L management** | Margins by state |",
  "",
  "What type of business are you working with?",
].join("\n");

function sheetCellText(address: string) {
  return document.querySelector(`.sheet-pane [data-cell='${address}'] .sheet-cell-text`)?.textContent ?? null;
}

test("a matrix request offers the spreadsheet editor before chat answers it", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  await screen.findByLabelText("Message");
  sendFromComposer("Create a state-by-state matrix for P&L management");

  const offer = await screen.findByRole("region", { name: "Build this as a spreadsheet?" });
  expect(within(offer).getByRole("button", { name: "Build in spreadsheet editor" })).toBeEnabled();
  expect(within(offer).getByRole("button", { name: "Continue in chat" })).toBeEnabled();
  expect(chatRequests).toHaveLength(0);
});

test("a table edited in chat transfers into a spreadsheet exactly as edited", async () => {
  assistantReply = MATRIX_REPLY;
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  await screen.findByLabelText("Message");
  sendFromComposer("Create a state-by-state matrix for P&L management");
  await keepRequestInChat();

  const table = await screen.findByRole("table");
  fireEvent.click(within(table).getByText("Margins by state").closest("td")!);
  const editor = screen.getByRole("textbox", { name: "Edit What the matrix would include, row 2" });
  editor.innerHTML = "Margins and cost allocation by state";
  fireEvent.input(editor);
  act(() => editor.blur());
  expect(within(table).getByText("Margins and cost allocation by state")).toBeInTheDocument();
  fireEvent.click(within(table).getByText("Focus").closest("th")!);
  fireEvent.click(screen.getByRole("button", { name: "Add column to the right" }));
  fireEvent.click(screen.getByRole("button", { name: "Done editing table" }));
  expect(within(screen.getByRole("table")).getByText("New column")).toBeInTheDocument();

  const conversation = document.querySelector(".message-list") as HTMLElement;
  fireEvent.click(within(conversation).getByRole("button", { name: "Transfer response to Drafts" }));
  const menu = screen.getByRole("menu", { name: "Open in Drafts as" });
  expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    expect.stringMatching(/^Word document/),
    expect.stringMatching(/^Slide deck/),
    expect.stringMatching(/^SpreadsheetSuggested/),
  ]);
  // The request asked for a matrix, so the spreadsheet is suggested and focused.
  const spreadsheet = within(menu).getByRole("menuitem", { name: /^Spreadsheet \(suggested\)/ });
  expect(spreadsheet).toHaveFocus();
  fireEvent.click(spreadsheet);

  await waitFor(() => expect(screen.getByRole("group", { name: "Draft format" })).toHaveAttribute("data-mode", "spreadsheet"));
  expect(window.location.pathname).toBe("/drafts");
  await waitFor(() => expect(sheetCellText("A1")).toBe("Focus"));
  expect(sheetCellText("B1")).toBe("New column");
  expect(sheetCellText("A2")).toBe("State taxes and compliance");
  expect(sheetCellText("C3")).toBe("Margins and cost allocation by state");
});

test("Transfer to Drafts can open a reply as a slide deck", async () => {
  assistantReply = [
    "## Why we are here",
    "- Q3 revenue grew 12%",
    "- Churn fell to 3%",
    "## Next steps",
    "- Hire two engineers",
  ].join("\n");
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  await screen.findByLabelText("Message");
  sendFromComposer("Summarize our Q3 results");
  expect(await screen.findByText("Q3 revenue grew 12%")).toBeInTheDocument();

  const conversation = document.querySelector(".message-list") as HTMLElement;
  fireEvent.click(within(conversation).getByRole("button", { name: "Transfer response to Drafts" }));
  // Prose with no request for a format suggests a document.
  expect(screen.getByRole("menuitem", { name: /^Word document \(suggested\)/ })).toHaveFocus();
  fireEvent.click(screen.getByRole("menuitem", { name: /^Slide deck/ }));

  expect(await screen.findByText("Deck Assistant")).toBeInTheDocument();
  expect(screen.getByRole("group", { name: "Draft format" })).toHaveAttribute("data-mode", "deck");
  expect(await screen.findByText(/slides? built from the chat response/)).toBeInTheDocument();
});

test("the Drafts format chooser works from the keyboard and closes without moving", async () => {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  await screen.findByLabelText("Message");
  sendFromComposer("Stream a short answer.");
  expect(await screen.findByText(CANNED)).toBeInTheDocument();

  const trigger = within(document.querySelector(".message-list") as HTMLElement).getByRole("button", {
    name: "Transfer response to Drafts",
  });
  fireEvent.click(trigger);
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  const menu = screen.getByRole("menu", { name: "Open in Drafts as" });
  fireEvent.keyDown(menu, { key: "ArrowDown" });
  expect(within(menu).getByRole("menuitem", { name: /^Slide deck/ })).toHaveFocus();
  fireEvent.keyDown(menu, { key: "End" });
  expect(within(menu).getByRole("menuitem", { name: /^Spreadsheet/ })).toHaveFocus();
  fireEvent.keyDown(menu, { key: "ArrowDown" });
  expect(within(menu).getByRole("menuitem", { name: /^Word document/ })).toHaveFocus();
  fireEvent.keyDown(menu, { key: "Escape" });

  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
  expect(window.location.pathname).not.toBe("/drafts");
});

/** The attachment routes the viewer and the composer use. */
function stubAttachmentDocumentRoutes({ name = "brief.pdf", original = "Teh fee is ten percent." } = {}) {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ url: string; method: string }> = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const isAttachmentRoute = /\/api\/chat\/attachments\/[^/]+/.test(url) && !url.endsWith("/preview");
    if (!isAttachmentRoute) return originalFetch(input, init);
    requests.push({ url, method });
    if (method === "DELETE") return new Response(JSON.stringify({ status: "deleted" }), { status: 200 });
    if (url.endsWith("/original")) {
      return new Response(original, {
        status: 200,
        headers: { "Content-Disposition": `attachment; filename="${name}"` },
      });
    }
    return new Response(
      JSON.stringify({
        document_id: "upload-brief",
        knowledge_config_id: "",
        attachment_id: "upload-brief",
        name,
        content_type: "text/plain",
        mode: "text",
        file_url: null,
        original_available: true,
        page_count: null,
        target: null,
        segments: [{ id: "upload-brief:0", page: null, locator: null, text: "The whole file." }],
        notice: null,
        properties: [],
        passage_count: 1,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;
  return requests;
}

function stageFile(name: string, type = "application/pdf", content = "dummy-bytes") {
  const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(fileInput, { target: { files: [new File([content], name, { type })] } });
}

async function openNewChat() {
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  await screen.findByLabelText("Message");
}

test("a staged file opens before it is sent, and sending does not upload it twice", async () => {
  stubAttachmentDocumentRoutes();
  await openNewChat();
  stageFile("brief.pdf");

  fireEvent.click(await screen.findByRole("button", { name: "Open brief.pdf" }));

  expect(await screen.findByRole("dialog", { name: "brief.pdf" })).toBeInTheDocument();
  expect(await screen.findByText("The whole file.")).toBeInTheDocument();
  expect(uploadRequests).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Close document" }));

  sendFromComposer("Please review");

  await waitFor(() => expect(chatRequests).toHaveLength(1));
  expect(uploadRequests).toHaveLength(1);
  expect(chatRequests[0].attachment_ids).toEqual(["upload-brief"]);
});

test("removing a file that was opened takes it back from the server", async () => {
  const requests = stubAttachmentDocumentRoutes();
  await openNewChat();
  stageFile("brief.pdf");
  fireEvent.click(await screen.findByRole("button", { name: "Open brief.pdf" }));
  await screen.findByRole("dialog", { name: "brief.pdf" });
  fireEvent.click(screen.getByRole("button", { name: "Close document" }));

  fireEvent.click(screen.getByRole("button", { name: "Remove brief.pdf" }));

  await waitFor(() =>
    expect(requests).toContainEqual({ url: expect.stringContaining("/api/chat/attachments/upload-brief"), method: "DELETE" }),
  );
  expect(screen.queryByRole("button", { name: "Open brief.pdf" })).not.toBeInTheDocument();
});

test("removing a file that was never uploaded asks the server for nothing", async () => {
  const requests = stubAttachmentDocumentRoutes();
  await openNewChat();
  stageFile("brief.pdf");

  fireEvent.click(await screen.findByRole("button", { name: "Remove brief.pdf" }));

  expect(screen.queryByText("brief.pdf")).not.toBeInTheDocument();
  expect(requests).toHaveLength(0);
  expect(uploadRequests).toHaveLength(0);
});

test("a sent file opens from its message", async () => {
  stubAttachmentDocumentRoutes();
  await openNewChat();
  stageFile("brief.pdf");
  sendFromComposer("Please review");
  await screen.findByText(CANNED);

  const conversation = document.querySelector(".message-list") as HTMLElement;
  fireEvent.click(within(conversation).getByRole("button", { name: "Open brief.pdf" }));

  expect(await screen.findByRole("dialog", { name: "brief.pdf" })).toBeInTheDocument();
});

test("a later message sends the documents shared earlier, for the server to search", async () => {
  await openNewChat();
  stageFile("brief.pdf");
  sendFromComposer("Please review");
  await screen.findByText(CANNED);

  sendFromComposer("What does it say about fees?");

  await waitFor(() => expect(chatRequests).toHaveLength(2));
  expect(chatRequests[1].context_attachment_ids).toEqual(["upload-brief"]);
});

const WORD_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

test("a request to change an attached document offers Drafts or chat", async () => {
  await openNewChat();
  stageFile("HOA PMA.docx", WORD_TYPE);

  sendFromComposer("Fill in the gaps of this document with fake data.");

  const offer = await screen.findByRole("region", { name: "Edit this document in Drafts?" });
  expect(within(offer).getByRole("button", { name: "Edit in Drafts" })).toBeEnabled();
  expect(within(offer).getByText(/HOA PMA\.docx/)).toBeInTheDocument();
  expect(chatRequests).toHaveLength(0);

  fireEvent.click(within(offer).getByRole("button", { name: "Continue in chat" }));

  await waitFor(() => expect(chatRequests).toHaveLength(1));
  expect(chatRequests[0].attachment_ids).toEqual(["upload-brief"]);
});

test("asking about an attached document stays in chat", async () => {
  await openNewChat();
  stageFile("HOA PMA.docx", WORD_TYPE);

  sendFromComposer("What does section 3 mean?");

  await waitFor(() => expect(chatRequests).toHaveLength(1));
  expect(screen.queryByRole("region", { name: "Edit this document in Drafts?" })).not.toBeInTheDocument();
});

test("a file Drafts cannot open gets no offer", async () => {
  await openNewChat();
  stageFile("clip.mp3", "audio/mpeg");

  sendFromComposer("Fix the typos");

  await waitFor(() => expect(chatRequests).toHaveLength(1));
  expect(screen.queryByRole("region", { name: "Edit this document in Drafts?" })).not.toBeInTheDocument();
});

test("a change to a document shared earlier offers Drafts when the words name it", async () => {
  await openNewChat();
  stageFile("agreement.docx", WORD_TYPE);
  sendFromComposer("Please review");
  await screen.findByText(CANNED);

  sendFromComposer("Change the fee in the agreement to five percent");

  expect(await screen.findByRole("region", { name: "Edit this document in Drafts?" })).toBeInTheDocument();
});

test("editing in Drafts opens the file and makes the change there", async () => {
  stubAttachmentDocumentRoutes({ name: "notes.md", original: "# Notes\n\nTeh fee is ten percent.\n" });
  await openNewChat();
  stageFile("notes.md", "text/markdown");
  sendFromComposer("Fix the typos");
  const offer = await screen.findByRole("region", { name: "Edit this document in Drafts?" });

  fireEvent.click(within(offer).getByRole("button", { name: "Edit in Drafts" }));

  await waitFor(() => expect(draftRequests()).toHaveLength(1));
  expect(window.location.pathname).toBe("/drafts");
  const prompt = requestText(draftRequests()[0]);
  expect(prompt).toContain("Fix the typos");
  expect(prompt).toContain("Teh fee is ten percent.");
  // The file being changed is the document itself, not also a source beside it.
  expect(draftRequests()[0].attachment_ids ?? []).toEqual([]);
});

const HASH_FILE = "Harbor lease.pdf";
const HASH_BASE = "kb-litigation-playbook";
const HASH_ATTACHMENT = {
  id: "knowledge-lease",
  tenant_id: "tenant-example",
  owner_user_id: "user-1",
  name: HASH_FILE,
  size: "2.1 MB",
  kind: "PDF",
  mime_type: null,
  size_bytes: 2_200_000,
  source_type: "knowledge",
  source_uri: "knowledge://kb-litigation-playbook/doc-lease",
  status: "uploaded",
  uploaded_at: "Now",
  text_preview: null,
};

const HASH_BASE_ATTACHMENT = {
  ...HASH_ATTACHMENT,
  id: "knowledge-playbook",
  name: "Litigation Playbook",
  size: "12 files",
  kind: "Knowledge",
  size_bytes: null,
  source_uri: "knowledge://kb-litigation-playbook",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** One knowledge file to find with #, and the route that pulls it in. */
function stubHashFile(
  attach: (body: { document_id?: string }) => Promise<Response> | Response = () => jsonResponse(HASH_ATTACHMENT),
) {
  const originalFetch = globalThis.fetch;
  const pulled: unknown[] = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith(`/api/knowledge/${HASH_BASE}/documents`)) {
      return jsonResponse([{ id: "doc-lease", name: HASH_FILE }]);
    }
    if (/\/api\/knowledge\/[^/]+\/documents$/.test(url)) return jsonResponse([]);
    if (url.endsWith("/api/chat/attachments/knowledge")) {
      const body = JSON.parse(String(init?.body));
      pulled.push(body);
      return attach(body);
    }
    return originalFetch(input, init);
  }) as typeof fetch;
  return pulled;
}

async function pickHashFile(text: string, caret = text.length) {
  const textarea = screen.getByLabelText("Message") as HTMLTextAreaElement;
  fireEvent.change(textarea, { target: { value: text, selectionStart: caret, selectionEnd: caret } });
  fireEvent.click(await screen.findByRole("option", { name: new RegExp(HASH_FILE) }));
  return textarea;
}

test("a file picked with # turns into a file block, and the text goes", async () => {
  const pulled = stubHashFile();
  await openNewChat();

  const textarea = await pickHashFile("#Harbor");

  expect(textarea).toHaveValue("");
  expect(await screen.findByRole("button", { name: `Open ${HASH_FILE}` })).toBeEnabled();
  expect(pulled).toEqual([{ knowledge_config_id: HASH_BASE, document_id: "doc-lease" }]);
});

test("the block goes with the message and the base stays unsearched", async () => {
  stubHashFile();
  await openNewChat();
  await pickHashFile("#Harbor");
  await screen.findByRole("button", { name: `Open ${HASH_FILE}` });

  sendFromComposer("Summarize this");

  await waitFor(() => expect(chatRequests).toHaveLength(1));
  expect(chatRequests[0].attachment_ids).toEqual(["knowledge-lease"]);
  expect(chatRequests[0].knowledge_config_ids).toEqual([]);
  // The sent block opens too.
  expect(await screen.findByRole("button", { name: `Open ${HASH_FILE}` })).toBeInTheDocument();
});

test("the block opens the document before and after it is sent", async () => {
  const requests = stubAttachmentDocumentRoutes({ name: HASH_FILE });
  stubHashFile();
  await openNewChat();
  await pickHashFile("#Harbor");

  fireEvent.click(await screen.findByRole("button", { name: `Open ${HASH_FILE}` }));

  expect(await screen.findByRole("dialog", { name: HASH_FILE })).toBeInTheDocument();
  expect(requests.map((request) => request.url).join(" ")).toContain("/api/chat/attachments/knowledge-lease/view");
  fireEvent.click(screen.getByRole("button", { name: "Close document" }));

  sendFromComposer("Summarize this");
  await waitFor(() => expect(chatRequests).toHaveLength(1));
  fireEvent.click(await screen.findByRole("button", { name: `Open ${HASH_FILE}` }));

  expect(await screen.findByRole("dialog", { name: HASH_FILE })).toBeInTheDocument();
});

test("picking a file mid-sentence leaves the sentence whole", async () => {
  stubHashFile();
  await openNewChat();

  const textarea = await pickHashFile("Compare #Harbor with last year", "Compare #Harbor".length);

  expect(textarea).toHaveValue("Compare with last year");
});

test("picking a file at the start of the message leaves no stray space", async () => {
  stubHashFile();
  await openNewChat();

  const textarea = await pickHashFile("#Harbor needs a summary", "#Harbor".length);

  expect(textarea).toHaveValue("needs a summary");
});

test("a file chosen from Resources attaches and leaves the message as typed", async () => {
  const pulled = stubHashFile();
  await openNewChat();
  const textarea = screen.getByLabelText("Message") as HTMLTextAreaElement;
  // The caret sits between two spaces, and a pick here has no typed token to replace.
  fireEvent.change(textarea, { target: { value: "Summarize  this lease", selectionStart: 10, selectionEnd: 10 } });
  fireEvent.click(screen.getByRole("button", { name: "Send options" }));
  fireEvent.click(screen.getByRole("radio", { name: "Resources" }));
  const panel = screen.getByRole("dialog", { name: "Send options" });
  fireEvent.change(within(panel).getByRole("textbox", { name: "Find a resource" }), { target: { value: "Harbor" } });

  fireEvent.click(await within(panel).findByRole("button", { name: new RegExp(HASH_FILE) }));

  expect(await screen.findByRole("button", { name: `Open ${HASH_FILE}` })).toBeInTheDocument();
  expect(textarea).toHaveValue("Summarize  this lease");
  expect(pulled).toEqual([{ knowledge_config_id: HASH_BASE, document_id: "doc-lease" }]);
  expect(screen.queryByRole("dialog", { name: "Send options" })).not.toBeInTheDocument();
});

test("the same file picked twice is one block", async () => {
  const pulled = stubHashFile();
  await openNewChat();
  await pickHashFile("#Harbor");
  await screen.findByRole("button", { name: `Open ${HASH_FILE}` });
  // A pick puts the caret back on the next frame, and nobody types faster.
  await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

  await pickHashFile("#Harbor");

  expect(screen.getAllByRole("button", { name: `Open ${HASH_FILE}` })).toHaveLength(1);
  expect(pulled).toHaveLength(1);
  expect(screen.getByLabelText("Message")).toHaveValue("");
});

test("a file that cannot be pulled in says so and leaves no block", async () => {
  stubHashFile(() => jsonResponse({ detail: "Unknown knowledge document." }, 404));
  await openNewChat();

  await pickHashFile("#Harbor");

  expect(await screen.findByText("Unknown knowledge document.")).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole("button", { name: `Open ${HASH_FILE}` })).not.toBeInTheDocument());
});

test("sending waits for a file still on its way", async () => {
  let arrive!: (response: Response) => void;
  stubHashFile(() => new Promise<Response>((resolve) => { arrive = resolve; }));
  await openNewChat();
  await pickHashFile("#Harbor");
  await waitFor(() => expect(arrive).toBeDefined());

  const textarea = screen.getByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "Summarize this" } });
  fireEvent.keyDown(textarea, { key: "Enter" });

  expect(chatRequests).toHaveLength(0);
  expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();

  await act(async () => arrive(jsonResponse(HASH_ATTACHMENT)));
  fireEvent.keyDown(textarea, { key: "Enter" });

  await waitFor(() => expect(chatRequests).toHaveLength(1));
  expect(chatRequests[0].attachment_ids).toEqual(["knowledge-lease"]);
});

test("a block removed while it arrives leaves nothing behind", async () => {
  const requests = stubAttachmentDocumentRoutes({ name: HASH_FILE });
  let arrive!: (response: Response) => void;
  stubHashFile(() => new Promise<Response>((resolve) => { arrive = resolve; }));
  await openNewChat();
  await pickHashFile("#Harbor");
  await waitFor(() => expect(arrive).toBeDefined());

  fireEvent.click(await screen.findByRole("button", { name: `Remove ${HASH_FILE}` }));
  await act(async () => arrive(jsonResponse(HASH_ATTACHMENT)));

  await waitFor(() => expect(requests).toContainEqual(
    expect.objectContaining({ method: "DELETE", url: expect.stringContaining("/api/chat/attachments/knowledge-lease") }),
  ));
  expect(screen.queryByRole("button", { name: `Open ${HASH_FILE}` })).not.toBeInTheDocument();
});

test("picking a knowledge base turns it into a block that goes with the message", async () => {
  const pulled = stubHashFile(() => jsonResponse(HASH_BASE_ATTACHMENT));
  await openNewChat();
  const textarea = screen.getByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "#Litigation" } });

  fireEvent.click((await screen.findAllByRole("option", { name: /^Litigation Playbook/ }))[0]);

  expect(textarea).toHaveValue("");
  const block = await screen.findByRole("button", { name: "Open Litigation Playbook" });
  expect(block).toHaveTextContent("12 files · Knowledge");
  expect(pulled).toEqual([{ knowledge_config_id: HASH_BASE }]);
  sendFromComposer("What should a pleading preserve?");
  await waitFor(() => expect(chatRequests).toHaveLength(1));
  expect(chatRequests[0].attachment_ids).toEqual(["knowledge-playbook"]);
  // The block is the whole base, so nothing also turns the search on.
  expect(chatRequests[0].knowledge_config_ids).toEqual([]);
});

test("a bare # lists knowledge bases and their files together", async () => {
  stubHashFile();
  await openNewChat();

  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "#" } });

  expect(await screen.findByRole("option", { name: new RegExp(HASH_FILE) })).toBeInTheDocument();
  expect(screen.getByRole("option", { name: /^Litigation Playbook/ })).toBeInTheDocument();
  expect(screen.getByText("Choose a file to attach it, or a knowledge base to include all of its files.")).toBeInTheDocument();
});

test("typing a file's name also shows the base it lives in, and no others", async () => {
  stubHashFile();
  await openNewChat();

  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "#Harbor" } });

  const file = await screen.findByRole("option", { name: new RegExp(HASH_FILE) });
  expect(file).toHaveTextContent("In Litigation Playbook");
  const options = screen.getAllByRole("option");
  expect(options).toEqual([file, screen.getByRole("option", { name: /^Litigation Playbook/ })]);
  expect(file).toHaveAttribute("aria-selected", "true");
});

test("a pick that leaves text touches nothing after it", async () => {
  await openNewChat();
  const textarea = screen.getByLabelText("Message");
  const typed = "Ask @Client about this";
  fireEvent.change(textarea, { target: { value: typed, selectionStart: "Ask @Client".length, selectionEnd: "Ask @Client".length } });

  fireEvent.click(await screen.findByRole("option", { name: /^Client Update Agent/ }));

  expect(textarea).toHaveValue("Ask @Client Update Agent  about this");
});

test("the Resources tiles count the blocks a pick brought in", async () => {
  stubHashFile((body) => jsonResponse(body.document_id ? HASH_ATTACHMENT : HASH_BASE_ATTACHMENT));
  await openNewChat();
  await pickHashFile("#Harbor");
  await screen.findByRole("button", { name: `Open ${HASH_FILE}` });
  await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "#Litigation" } });
  fireEvent.click((await screen.findAllByRole("option", { name: /^Litigation Playbook/ }))[0]);
  await screen.findByRole("button", { name: "Open Litigation Playbook" });

  fireEvent.click(screen.getByRole("button", { name: "Send options" }));
  fireEvent.click(screen.getByRole("radio", { name: "Resources" }));

  const tiles = within(screen.getByRole("dialog", { name: "Send options" })).getByRole("group", { name: "Resource categories" });
  expect(within(tiles).getByRole("button", { name: /^Knowledge bases/ })).toHaveTextContent("1 in use");
  expect(within(tiles).getByRole("button", { name: /^Knowledge files/ })).toHaveTextContent("1 in use");
});

test("a base block counts beside the Knowledge search when both are on", async () => {
  stubHashFile(() => jsonResponse(HASH_BASE_ATTACHMENT));
  await openNewChat();
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "#Litigation" } });
  fireEvent.click((await screen.findAllByRole("option", { name: /^Litigation Playbook/ }))[0]);
  await screen.findByRole("button", { name: "Open Litigation Playbook" });
  fireEvent.click(screen.getByRole("button", { name: "Send options" }));
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Knowledge Answer from your knowledge bases." }));
  fireEvent.click(screen.getByRole("radio", { name: "Resources" }));

  const tiles = within(screen.getByRole("dialog", { name: "Send options" })).getByRole("group", { name: "Resource categories" });
  expect(within(tiles).getByRole("button", { name: /^Knowledge bases/ })).toHaveTextContent("2 in use");
  expect(within(tiles).getByRole("button", { name: /^Knowledge files/ })).not.toHaveTextContent("in use");
});

function placeComposer(rect: { mockImplementation: (next: (this: HTMLElement) => DOMRect) => unknown }, real: () => DOMRect, top: number) {
  rect.mockImplementation(function (this: HTMLElement) {
    if (this.matches(".workspace-header")) return { top: 0, bottom: 66 } as DOMRect;
    if (this.matches("form.composer")) return { top, bottom: 560 } as DOMRect;
    return real.call(this);
  });
}

test("the symbol menu shrinks to the room above the composer", async () => {
  stubHashFile();
  await openNewChat();
  const realRect = HTMLElement.prototype.getBoundingClientRect;
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
  placeComposer(rect, realRect, 322);

  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "#" } });

  const menu = await screen.findByRole("listbox", { name: "Knowledge commands" });
  expect(menu.style.getPropertyValue("--command-menu-room")).toBe("240px");
  expect(menu).not.toHaveClass("is-folded");

  placeComposer(rect, realRect, 272);
  fireEvent(window, new Event("resize"));

  expect(menu.style.getPropertyValue("--command-menu-room")).toBe("190px");
  rect.mockRestore();
});

test("the symbol menu folds into the composer when there is no room above it, and opens back out", async () => {
  stubHashFile();
  await openNewChat();
  const realRect = HTMLElement.prototype.getBoundingClientRect;
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
  placeComposer(rect, realRect, 120);

  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "#" } });

  const menu = await screen.findByRole("listbox", { name: "Knowledge commands" });
  expect(menu).toHaveClass("is-folded");

  placeComposer(rect, realRect, 400);
  fireEvent(window, new Event("resize"));

  expect(menu).not.toHaveClass("is-folded");
  expect(menu.style.getPropertyValue("--command-menu-room")).toBe("318px");
  rect.mockRestore();
});

/** jsdom lays nothing out, so the text box is given the size a browser would. */
function sizeEditor(textarea: HTMLTextAreaElement) {
  Object.defineProperty(textarea, "clientHeight", { configurable: true, value: 200 });
  Object.defineProperty(textarea, "scrollHeight", { configurable: true, value: 1000 });
}

test("the line being typed stays in view when the expanded editor gives up room to the menu", async () => {
  stubHashFile();
  await openNewChat();
  const textarea = screen.getByLabelText("Message") as HTMLTextAreaElement;
  fireEvent.change(textarea, { target: { value: "Some words" } });
  fireEvent.click(screen.getByRole("button", { name: "Expand prompt editor" }));
  sizeEditor(textarea);

  const typed = `${"word ".repeat(40)}#`;
  fireEvent.change(textarea, { target: { value: typed, selectionStart: typed.length, selectionEnd: typed.length } });

  await screen.findByRole("listbox", { name: "Knowledge commands" });
  expect(textarea.scrollTop).toBe(800);
});

test("the caret keeps its place when it sits partway through the expanded editor", async () => {
  stubHashFile();
  await openNewChat();
  const textarea = screen.getByLabelText("Message") as HTMLTextAreaElement;
  fireEvent.change(textarea, { target: { value: "Some words" } });
  fireEvent.click(screen.getByRole("button", { name: "Expand prompt editor" }));
  sizeEditor(textarea);

  const opening = `${"a".repeat(248)} #`;
  const typed = `${opening} ${"b".repeat(749)}`;
  fireEvent.change(textarea, { target: { value: typed, selectionStart: 250, selectionEnd: 250 } });

  await screen.findByRole("listbox", { name: "Knowledge commands" });
  // A quarter of the way into 1000px of text puts the caret at 250, past a 200px view.
  expect(textarea.scrollTop).toBe(50);
});

test("the normal composer is not scrolled by the menu", async () => {
  stubHashFile();
  await openNewChat();
  const textarea = screen.getByLabelText("Message") as HTMLTextAreaElement;
  sizeEditor(textarea);

  const typed = `${"word ".repeat(40)}#`;
  fireEvent.change(textarea, { target: { value: typed, selectionStart: typed.length, selectionEnd: typed.length } });

  await screen.findByRole("listbox", { name: "Knowledge commands" });
  expect(textarea.scrollTop).toBe(0);
});

test("a new chat filed under a typed client-matter number is linked once its first message is saved", async () => {
  const sse = stagedSseResponse();
  const matterCalls: string[] = [];
  let linkedMatter: string | null = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? "GET";
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
      if (url.includes("/api/chat/complete")) return sse.response;
      if (url.includes("/api/matters")) {
        matterCalls.push(`${method} ${url.slice(url.indexOf("/api/matters"))}`);
        if (method === "GET") return json([]);
        if (method === "POST") {
          const { name } = JSON.parse(String(init?.body));
          return json({ id: "matter-new", tenant_id: "tenant-example", name, created_by_user_id: "user-admin", version: 1, created_at: "2026-11-03T00:00:00Z", updated_at: "2026-11-03T00:00:00Z" }, 201);
        }
        linkedMatter = "matter-new";
        return json({ resource_type: "chat-threads", matter_id: "matter-new" });
      }
      if (url.includes("/api/chat/threads/") && method === "PUT") {
        const id = decodeURIComponent(url.slice(url.lastIndexOf("/") + 1));
        // Like the server, a save keeps whatever link the chat has.
        return json({ id, ...JSON.parse(String(init?.body)), matter_id: linkedMatter });
      }
      return new Response("unavailable", { status: 500 });
    }),
  );
  await renderApp();

  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  await screen.findByLabelText("Message");
  fireEvent.click(screen.getByRole("button", { name: "Send options" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Matter Add a client-matter number." }));
  fireEvent.change(screen.getByRole("textbox", { name: "Client-matter number" }), { target: { value: "100234-0001" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  // The choice shows at once; the unsent chat is not linked until it exists.
  expect(await screen.findByRole("menuitem", { name: "Matter Filed under 100234-0001 when you send." })).toBeInTheDocument();
  expect(matterCalls).toEqual(["GET /api/matters?limit=200", "POST /api/matters"]);
  fireEvent.keyDown(document, { key: "Escape" });

  sendFromComposer("Summarize the lease terms.");
  sse.push('data: {"delta":"The lease runs five years."}\n\n');
  sse.push('data: {"done":true,"citations":[],"usage":null}\n\n');
  sse.push("data: [DONE]\n\n");
  sse.close();
  expect(await screen.findByText(/The lease runs five years\./)).toBeInTheDocument();

  await waitFor(() =>
    expect(matterCalls.some((call) => /^PUT \/api\/matters\/matter-new\/resources\/chat-threads\/.+/.test(call))).toBe(true),
  );
  fireEvent.click(screen.getByRole("button", { name: "Send options" }));
  expect(await screen.findByRole("menuitem", { name: "Matter Filed under 100234-0001." })).toBeInTheDocument();
  expect(matterCalls.filter((call) => call.startsWith("PUT"))).toHaveLength(1);
});

/* ------------------------------------------------------------------ */
/* Clarifying questions                                                */
/* ------------------------------------------------------------------ */

const CLARIFY_QUESTIONS = {
  intro: "One question first.",
  questions: [
    {
      id: "q1",
      question: "Which state's law applies?",
      options: [{ label: "California" }, { label: "New York" }],
      multiple: false,
      recommended: 0,
    },
  ],
};

/** Each chat request gets its own hand-driven stream, in order. */
function stubClarifyingChat() {
  const streams: Array<ReturnType<typeof stagedSseResponse>> = [];
  const bodies: Array<Record<string, unknown>> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/chat/complete")) {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        const sse = stagedSseResponse();
        streams.push(sse);
        return sse.response;
      }
      return new Response("unavailable", { status: 500 });
    }),
  );
  return { streams, bodies };
}

function pauseToAsk(sse: ReturnType<typeof stagedSseResponse>) {
  sse.push('data: {"activity":{"kind":"ask","questions":1}}\n\n');
  sse.push(`data: ${JSON.stringify({ questions: CLARIFY_QUESTIONS })}\n\n`);
  sse.push('data: {"done":true,"citations":[],"usage":null}\n\ndata: [DONE]\n\n');
  sse.close();
}

test("a reply that pauses to ask shows its questions, and answering carries the same reply on", async () => {
  const { streams, bodies } = stubClarifyingChat();
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  sendFromComposer("Which notice period applies to my lease?");
  await waitFor(() => expect(streams).toHaveLength(1));
  expect(bodies[0].clarify_mode).toBe("ask");

  pauseToAsk(streams[0]);

  const card = await screen.findByRole("region", { name: "Aperture Chat has a question before continuing" });
  expect(within(card).getByText("One question first.")).toBeInTheDocument();
  expect(await screen.findByText("Waiting for your answer")).toBeInTheDocument();
  fireEvent.click(within(card).getByRole("radio", { name: /California/ }));
  fireEvent.click(within(card).getByRole("button", { name: "Continue" }));

  await waitFor(() => expect(streams).toHaveLength(2));
  expect(bodies[1].clarify_mode).toBe("answered");
  expect((bodies[1].messages as Array<{ content: string }>).slice(-2).map((message) => message.content)).toEqual([
    "One question first.\n\nI paused to ask:\n1. Which state's law applies? (California / New York)",
    "My answers:\n1. Which state's law applies? California\n\nContinue with these answers.",
  ]);
  expect(screen.queryByRole("region", { name: "Aperture Chat has a question before continuing" })).not.toBeInTheDocument();

  streams[1].push('data: {"delta":"The clause, under California law."}\n\n');
  streams[1].push('data: {"done":true,"citations":[],"usage":null}\n\ndata: [DONE]\n\n');
  streams[1].close();

  expect(await screen.findByText("The clause, under California law.")).toBeInTheDocument();
  expect(screen.getAllByRole("article").filter((item) => item.classList.contains("assistant-message"))).toHaveLength(1);
  const trace = await screen.findByRole("region", { name: "Aperture Chat activity trace" });
  fireEvent.click(within(trace).getByRole("button", { name: "Collapse work trace" }));
  fireEvent.click(within(trace).getByRole("button", { name: "Expand work trace" }));
  expect(within(trace).getByText("Paused to ask you 1 question")).toBeInTheDocument();
  expect(within(trace).getByText("You answered 1 question")).toBeInTheDocument();
  expect(within(trace).getByText("California")).toBeInTheDocument();
});

test("a reply that researches on its own lists each step it took in the work trace", async () => {
  const { streams, bodies } = stubClarifyingChat();
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  sendFromComposer("What is the monthly interest on the note?");
  await waitFor(() => expect(streams).toHaveLength(1));
  expect(bodies[0].work_steps).toBe(true);

  streams[0].push('data: {"activity":{"kind":"step","number":1,"do":"search_knowledge","ok":true,"found":2,"about":"note interest rate"}}\n\n');
  streams[0].push('data: {"activity":{"kind":"step","number":2,"do":"calculate","ok":true,"found":1,"about":"1250000 * 0.065 / 12"}}\n\n');
  streams[0].push('data: {"delta":"The monthly interest is $6,770.83."}\n\n');
  streams[0].push('data: {"done":true,"citations":[],"usage":null}\n\ndata: [DONE]\n\n');
  streams[0].close();

  expect(await screen.findByText("The monthly interest is $6,770.83.")).toBeInTheDocument();
  const trace = await screen.findByRole("region", { name: "Aperture Chat activity trace" });
  fireEvent.click(within(trace).getByRole("button", { name: "Collapse work trace" }));
  fireEvent.click(within(trace).getByRole("button", { name: "Expand work trace" }));
  expect(within(trace).getByText("Searched workspace knowledge again · 2 passages")).toBeInTheDocument();
  expect(within(trace).getByText("For “note interest rate”")).toBeInTheDocument();
  expect(within(trace).getByText("Ran a calculation")).toBeInTheDocument();
  expect(within(trace).getByText("1250000 * 0.065 / 12")).toBeInTheDocument();
});

test("turning off Ask me when unclear tells the assistant to make the choices", async () => {
  const { streams, bodies } = stubClarifyingChat();
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  await screen.findByLabelText("Message");
  fireEvent.click(screen.getByRole("button", { name: "Send options" }));
  const askToggle = await screen.findByRole("checkbox", { name: "Ask me when unclear" });
  expect(askToggle).toBeChecked();
  fireEvent.click(askToggle);
  expect(askToggle).not.toBeChecked();
  expect(window.localStorage.getItem("aperture-ask-when-unclear-user-admin")).toBe("off");
  fireEvent.keyDown(document, { key: "Escape" });

  sendFromComposer("Which notice period applies to my lease?");

  await waitFor(() => expect(streams).toHaveLength(1));
  expect(bodies[0].clarify_mode).toBe("decide");
});

test("Always decide for me lets the assistant decide now and stops it asking later", async () => {
  const { streams, bodies } = stubClarifyingChat();
  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  sendFromComposer("Which notice period applies to my lease?");
  await waitFor(() => expect(streams).toHaveLength(1));
  pauseToAsk(streams[0]);

  const card = await screen.findByRole("region", { name: "Aperture Chat has a question before continuing" });
  fireEvent.click(within(card).getByRole("button", { name: "Always decide for me" }));

  await waitFor(() => expect(streams).toHaveLength(2));
  expect((bodies[1].messages as Array<{ content: string }>).at(-1)?.content).toMatch(/^Make these choices yourself/);
  expect(window.localStorage.getItem("aperture-ask-when-unclear-user-admin")).toBe("off");
});
