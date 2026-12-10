import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import * as thinking from "../lib/assistantThinking";
import type { ChatThread } from "../lib/types";
import { ChatPreview } from "./ChatPreview";

afterEach(() => {
  vi.restoreAllMocks();
});

function thread(reply: string): ChatThread {
  return {
    id: "thread-1",
    owner_user_id: "user-1",
    title: "Lease review",
    model_id: "m",
    group_id: null,
    pinned: false,
    used_agent: false,
    updated_at: "Just now",
    messages: [
      { id: "u1", role: "user", content: "Review the lease", createdAt: "12:00 PM", status: "ok" },
      { id: "a1", role: "assistant", content: reply, createdAt: "12:00 PM", status: "pending" },
    ],
  } as ChatThread;
}

test("a closed preview does no work while its chat streams, and an opened one shows the newest turns", () => {
  const split = vi.spyOn(thinking, "splitAssistantThinking");
  const view = render(
    <ChatPreview thread={thread("The")}>
      <button type="button">Lease review</button>
    </ChatPreview>,
  );
  for (const text of ["The lease", "The lease runs", "The lease runs five years."]) {
    view.rerender(
      <ChatPreview thread={thread(text)}>
        <button type="button">Lease review</button>
      </ChatPreview>,
    );
  }
  expect(split).not.toHaveBeenCalled();

  fireEvent.focus(screen.getByRole("button", { name: "Lease review" }));
  const card = screen.getByRole("tooltip");
  expect(card).toHaveTextContent("Review the lease");
  expect(card).toHaveTextContent("The lease runs five years.");
  expect(card).toHaveTextContent("1 prompt · 1 output");
});
