import { beforeEach, expect, test, vi } from "vitest";
import { ChatRequestError } from "./api/http";
import { feedbackRatingForMessage, recordChatFeedback, sendRating } from "./chatFeedback";

beforeEach(() => {
  window.localStorage.clear();
});

function refusal(status?: number) {
  return new ChatRequestError("The rating was refused.", status);
}

test("a rating the server accepts is sent once and the chat is not saved", async () => {
  const send = vi.fn(async () => ({}));
  const saveChat = vi.fn(async () => true);

  await sendRating(send, saveChat);

  expect(send).toHaveBeenCalledOnce();
  expect(saveChat).not.toHaveBeenCalled();
});

test("a rating refused because the chat does not hold the reply yet saves the chat and is sent once more", async () => {
  const send = vi.fn<() => Promise<unknown>>().mockRejectedValueOnce(refusal(409)).mockResolvedValue({});
  const saveChat = vi.fn(async () => true);

  await sendRating(send, saveChat);

  expect(send).toHaveBeenCalledTimes(2);
  expect(saveChat).toHaveBeenCalledOnce();
});

test("a rating is not sent again when the chat could not be saved", async () => {
  const send = vi.fn<() => Promise<unknown>>().mockRejectedValue(refusal(409));
  const saveChat = vi.fn(async () => false);

  await sendRating(send, saveChat);

  expect(send).toHaveBeenCalledOnce();
  expect(saveChat).toHaveBeenCalledOnce();
});

test("a rating refused a second time is left alone: one save, two tries, no error", async () => {
  const send = vi.fn<() => Promise<unknown>>().mockRejectedValue(refusal(409));
  const saveChat = vi.fn(async () => true);

  await expect(sendRating(send, saveChat)).resolves.toBeUndefined();

  expect(send).toHaveBeenCalledTimes(2);
  expect(saveChat).toHaveBeenCalledOnce();
});

test.each([
  ["a server error", refusal(500)],
  ["a refusal for another reason", refusal(403)],
  ["no answer at all", refusal(undefined)],
  ["an error that is not from the API", Object.assign(new Error("offline"), { status: 409 })],
])("%s is not retried, triggers no save, and never throws", async (_label, error) => {
  const send = vi.fn<() => Promise<unknown>>().mockRejectedValue(error);
  const saveChat = vi.fn(async () => true);

  await expect(sendRating(send, saveChat)).resolves.toBeUndefined();

  expect(send).toHaveBeenCalledOnce();
  expect(saveChat).not.toHaveBeenCalled();
});

test("this browser's copy of a rating is read back by its rating key", () => {
  const rated = {
    thread_id: "thread-1",
    thread_title: "Notice period",
    rating: "positive" as const,
    message_preview: "Second answer.",
    model_id: "gpt-4o",
    user_id: "user-jane",
    user_name: "Jane Smith",
  };
  recordChatFeedback({ ...rated, message_id: "msg-1@version-2" });

  expect(feedbackRatingForMessage("msg-1@version-2")).toBe("positive");
  // The first version of the same reply, and a branch's copy, hold nothing.
  expect(feedbackRatingForMessage("msg-1")).toBeNull();
  expect(feedbackRatingForMessage("msg-copy@version-2")).toBeNull();
});
