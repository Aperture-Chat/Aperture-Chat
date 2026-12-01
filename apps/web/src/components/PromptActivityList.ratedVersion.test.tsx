import { render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import type { UserPromptRecord } from "../lib/types";
import { FeedbackConversationPreview, type FeedbackPreviewItem } from "./PromptActivityList";

function exchange(id: string, question: string, replyId: string): UserPromptRecord {
  return {
    id,
    user_id: "user-jane",
    user_name: "Jane Smith",
    user_email: "jane@example.test",
    thread_id: "thread-lease",
    thread_title: "Lease question",
    model_id: "model-synthetic",
    content: question,
    created_at: "12:00 PM",
    alert_count: 0,
    response_message_id: replyId,
    response_content: `Answer to: ${question}`,
  };
}

const CONVERSATION = [
  exchange("prompt-1", "What is the cure period?", "msg-reply-1"),
  exchange("prompt-2", "Who pays the escrow fee?", "msg-reply-2"),
];

function preview(messageId: string) {
  const item: FeedbackPreviewItem = {
    thread_id: "thread-lease",
    thread_title: "Lease question",
    message_id: messageId,
    rating: "negative",
    user_name: "Jane Smith",
    model_id: "model-synthetic",
  };
  render(
    <FeedbackConversationPreview
      item={item}
      sentLabel="Aug 17, 12:06 PM"
      loadThreadRecords={() => CONVERSATION}
      onClose={vi.fn()}
    />,
  );
}

async function ratedQuestion() {
  const badge = await screen.findByText("Rated exchange");
  return badge.closest("article");
}

test("a rating on a reply's first version marks its exchange", async () => {
  preview("msg-reply-2");

  const rated = await ratedQuestion();
  expect(rated).not.toBeNull();
  expect(within(rated as HTMLElement).getByText("Who pays the escrow fee?")).toBeInTheDocument();
  expect(screen.getAllByText("Rated exchange")).toHaveLength(1);
});

test("a rating on a regenerated version still marks the exchange of its reply", async () => {
  // A later version's rating is kept under the reply's id and the version's id.
  preview("msg-reply-2@version-b");

  const rated = await ratedQuestion();
  expect(rated).not.toBeNull();
  expect(within(rated as HTMLElement).getByText("Who pays the escrow fee?")).toBeInTheDocument();
  expect(screen.getAllByText("Rated exchange")).toHaveLength(1);
});
