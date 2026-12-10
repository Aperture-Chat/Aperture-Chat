import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";
import * as thinking from "./lib/assistantThinking";
import * as markdown from "./lib/markdown";
import { forgetServerClock } from "./lib/serverClock";

/* What a streaming reply and typing cost the rest of the conversation: the
 * finished replies above must not be drawn again on every streamed token or
 * every keystroke. */

const HISTORY = Array.from({ length: 6 }, (_, index) => `Earlier answer ${index + 1}: **settled** text about clause ${index + 1}.`);

function seedConversation() {
  window.localStorage.setItem("aperture-session-user-id", "user-admin");
  window.localStorage.setItem(
    "aperture-chats-v2-user-admin",
    JSON.stringify([
      {
        id: "thread-history",
        owner_user_id: "user-admin",
        title: "Lease questions",
        model_id: "gpt-4o-mini",
        group_id: "group-litigation",
        pinned: false,
        used_agent: false,
        updated_at: "12:00 PM",
        messages: HISTORY.flatMap((answer, index) => [
          { id: `ask-${index}`, role: "user", content: `Question ${index + 1}`, createdAt: "12:00 PM", status: "ok" },
          { id: `answer-${index}`, role: "assistant", content: answer, createdAt: "12:00 PM", status: "ok" },
        ]),
      },
    ]),
  );
}

function sseResponse() {
  const encoder = new TextEncoder();
  let push!: (event: string) => void;
  let close!: () => void;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      push = (event) => controller.enqueue(encoder.encode(event));
      close = () => controller.close();
    },
  });
  return {
    response: new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } }),
    push: (event: string) => push(event),
    close: () => close(),
  };
}

let sse: ReturnType<typeof sseResponse>;

beforeEach(() => {
  forgetServerClock();
  window.localStorage.clear();
  seedConversation();
  sse = sseResponse();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/time")) return Response.json({ iso: "2026-07-03T02:30:00+00:00", unix: 1783045800, timezone: "UTC" });
      if (url.includes("/api/chat/complete")) return sse.response;
      return new Response("unavailable", { status: 500 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.pushState({}, "", "/");
});

/** How many times the finished replies above were drawn. */
function historyDraws(split: ReturnType<typeof vi.spyOn>) {
  return split.mock.calls.filter(([content]) => typeof content === "string" && HISTORY.includes(content)).length;
}

async function openConversation() {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Lease questions", exact: true }));
  expect(await screen.findByText(/Earlier answer 6/)).toBeInTheDocument();
}

test("streaming a reply does not draw the finished replies above it again", async () => {
  await openConversation();
  const split = vi.spyOn(thinking, "splitAssistantThinking");
  const parse = vi.spyOn(markdown, "parseMarkdownBlocks");

  const textarea = screen.getByLabelText("Message");
  fireEvent.change(textarea, { target: { value: "One more question" } });
  fireEvent.keyDown(textarea, { key: "Enter" });
  sse.push('data: {"delta":"Token 0 "}\n\n');
  expect(await screen.findByText(/Token 0/)).toBeInTheDocument();
  const drawsBefore = historyDraws(split);

  let streamed = "Token 0 ";
  for (let tick = 1; tick <= 8; tick += 1) {
    streamed += `Token ${tick} `;
    sse.push(`data: ${JSON.stringify({ delta: `Token ${tick} ` })}\n\n`);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 90));
    });
  }
  expect(await screen.findByText(new RegExp(`Token 8`))).toBeInTheDocument();
  const drawsDuringStream = historyDraws(split) - drawsBefore;
  const historyParses = parse.mock.calls.filter(([source]) => HISTORY.includes(source)).length;
  console.info(`[render-cost] history draws during 8 ticks: ${drawsDuringStream}; history parses: ${historyParses}`);
  expect(drawsDuringStream).toBe(0);

  sse.push('data: {"done":true}\n\n');
  sse.close();
  expect(await screen.findByText(/Token 8/)).toBeInTheDocument();
  expect(screen.getByText(/Earlier answer 1/)).toBeInTheDocument();
});

test("typing in the composer does not draw the conversation again", async () => {
  await openConversation();
  const split = vi.spyOn(thinking, "splitAssistantThinking");
  const textarea = screen.getByLabelText("Message");
  let typed = "";
  for (const letter of "Is the lease assignable?") {
    typed += letter;
    fireEvent.change(textarea, { target: { value: typed } });
  }
  const draws = historyDraws(split);
  console.info(`[render-cost] history draws while typing ${typed.length} characters: ${draws}`);
  expect(draws).toBe(0);
  expect(textarea).toHaveValue("Is the lease assignable?");
});
