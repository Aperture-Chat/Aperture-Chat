import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { ChatMessage } from "./lib/types";
import { preloadAllViewChunks } from "./lib/viewChunks";
import { REPLY, answered, openApp, openChat, savedChat, startChatServer, stopChatServer } from "./test/chatScreen";

/* A reply that was stopped or failed is still a reply: the good answer it
 * replaced can be brought back, and the question can be asked again. These
 * chats are read back as a reload finds them. */

const STOPPED = "You stopped this response before it finished. Regenerate or resend the message to run it again.";
const GOOD = "First answer about Adams lease";

const version = (id: string, content: string, status: "ok" | "error", metadata = {}) => ({ id, label: id, content, status, citations: [], metadata });
const regenerated = (second: ReturnType<typeof version>) =>
  answered("chat-a-answer", second.content, {
    status: second.status,
    metadata: { ...second.metadata, responseVersions: [version("v1", GOOD, "ok"), second], activeResponseVersionIndex: 1, activeResponseVersionId: second.id },
  });

function openWith(reply: ChatMessage) {
  const chat = savedChat("chat-a", "Adams lease");
  startChatServer([{ ...chat, messages: [chat.messages[0], reply] }]);
}
async function openReply(words: string) {
  await openApp(words);
  return within(screen.getByText(words).closest("article")!);
}

beforeAll(() => preloadAllViewChunks(), 120_000);
beforeEach(() => startChatServer());
afterEach(stopChatServer);

test("the good answer is one click away after a regenerate is stopped", async () => {
  openWith(regenerated(version("v2", STOPPED, "error")));
  const reply = await openReply(STOPPED);
  expect(reply.getByText("2 / 2")).toBeInTheDocument();
  fireEvent.click(reply.getByRole("button", { name: "Previous response version" }));
  expect(await reply.findByText(GOOD)).toBeInTheDocument();
  expect(reply.queryByText(STOPPED)).not.toBeInTheDocument();
});

test("a reply stopped part way can be copied and asked again", async () => {
  openWith(answered("chat-a-answer", "The lease says", { status: "error", metadata: { failureNotice: STOPPED } }));
  const writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  const reply = await openReply("The lease says");
  fireEvent.click(reply.getByRole("button", { name: "Copy response text" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith("The lease says"));
  // Rating, branching, and Drafts are for finished answers.
  for (const name of ["Send positive feedback", "Branch response into new chat"]) {
    expect(reply.queryByRole("button", { name })).not.toBeInTheDocument();
  }
  fireEvent.click(reply.getByRole("button", { name: "Regenerate response" }));
  expect(await reply.findByText(REPLY)).toBeInTheDocument();
  expect(reply.getByText("2 / 2")).toBeInTheDocument();
});

test("a reply that failed with nothing written can be asked again", async () => {
  openWith(answered("chat-a-answer", "The model did not answer. Try again.", { status: "error" }));
  const reply = await openReply("The model did not answer. Try again.");
  fireEvent.click(reply.getByRole("button", { name: "Regenerate response" }));
  expect(await reply.findByText(REPLY)).toBeInTheDocument();
});

test("a finished reply keeps all of its buttons", async () => {
  const reply = await openReply(GOOD);
  for (const name of ["Copy response text", "Regenerate response", "Branch response into new chat", "Send positive feedback"]) {
    expect(reply.getByRole("button", { name })).toBeInTheDocument();
  }
});

function installVoice() {
  const speak = vi.fn();
  vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(public text: string) {} });
  vi.stubGlobal("speechSynthesis", {
    getVoices: () => [{ name: "Samantha", lang: "en-US", localService: true, default: true }],
    speak, cancel: vi.fn(), resume: vi.fn(),
  });
  return speak;
}

test("a reply can be read aloud, and stops when asked or when the chat changes", async () => {
  const speak = installVoice();
  let reply = await openReply(GOOD);
  fireEvent.click(reply.getByRole("button", { name: "Read aloud" }));
  expect(speak.mock.calls.map(([utterance]) => utterance.text)).toEqual([GOOD]);
  fireEvent.click(reply.getByRole("button", { name: "Stop reading" }));
  expect(window.speechSynthesis.cancel).toHaveBeenCalledTimes(1);

  fireEvent.click(reply.getByRole("button", { name: "Read aloud" }));
  await openChat("Baker merger");
  expect(window.speechSynthesis.cancel).toHaveBeenCalledTimes(2);
  await openChat("Adams lease");
  reply = within(screen.getByText(GOOD).closest("article")!);
  expect(reply.getByRole("button", { name: "Read aloud" })).toBeInTheDocument();
});

test("showing another version stops reading the one before it", async () => {
  installVoice();
  openWith(regenerated(version("v2", "A second answer", "ok")));
  const reply = await openReply("A second answer");
  fireEvent.click(reply.getByRole("button", { name: "Read aloud" }));
  fireEvent.click(reply.getByRole("button", { name: "Previous response version" }));
  expect(window.speechSynthesis.cancel).toHaveBeenCalledTimes(1);
  expect(reply.getByRole("button", { name: "Read aloud" })).toBeInTheDocument();
});

test("reading aloud is not offered where the browser has no speech", async () => {
  const reply = await openReply(GOOD);
  expect(reply.queryByRole("button", { name: "Read aloud" })).not.toBeInTheDocument();
});
