import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { preloadAllViewChunks } from "./lib/viewChunks";
import {
  REPLY, attach, chatServer, composer, gate, message, openApp, openChat, pressEnter, startChatServer, stopChatServer, type,
} from "./test/chatScreen";

/* A message written while a reply is still being written waits its turn. */

beforeAll(() => preloadAllViewChunks(), 120_000);
beforeEach(() => startChatServer());
afterEach(stopChatServer);

const waiting = () => within(screen.getByRole("list", { name: "Waiting to be sent" }));
const nothingWaiting = () => expect(screen.queryByRole("list", { name: "Waiting to be sent" })).not.toBeInTheDocument();
const sent = () => chatServer.chatRequests.map((request) => (request.messages as Array<{ content: string }>).at(-1)!.content);

/** Asks one question whose reply does not come until the returned function is called. */
async function askAndWait() {
  await openApp();
  const reply = gate("/api/chat/complete");
  type("First question");
  pressEnter();
  await screen.findByRole("button", { name: /^Stop/ });
  return reply;
}

test("it is shown as waiting and goes when the reply finishes", async () => {
  const reply = await askAndWait();
  type("Second question");
  attach("lease.txt");
  pressEnter();
  await screen.findByRole("list", { name: "Waiting to be sent" });
  expect(waiting().getByText("Second question")).toBeInTheDocument();
  expect(waiting().getByText("With lease.txt")).toBeInTheDocument();
  expect(message()).toHaveValue("");
  expect(composer().queryByText("lease.txt")).not.toBeInTheDocument();

  await reply();
  await waitFor(() => expect(sent()).toHaveLength(2));
  expect(sent()[1]).toMatch(/^Second question/);
  expect(chatServer.chatRequests[1].attachment_ids).toEqual(["upload-lease.txt"]);
  nothingWaiting();
  await waitFor(() => expect(screen.getAllByText(REPLY)).toHaveLength(2));
});

test("Stop does not send it; the person can still send it", async () => {
  const reply = await askAndWait();
  type("Second question");
  pressEnter();
  await screen.findByText("Second question");
  fireEvent.click(screen.getByRole("button", { name: /^Stop/ }));
  expect(await waiting().findByText("Not sent because the previous reply didn't finish.")).toBeInTheDocument();
  await reply();
  expect(sent()).not.toContain("Second question");

  fireEvent.click(waiting().getByRole("button", { name: "Send now" }));
  await waitFor(() => expect(sent()).toContain("Second question"));
  nothingWaiting();
});

test("it can be changed or removed while it waits, and stays in its own chat", async () => {
  const reply = await askAndWait();
  type("Second question");
  pressEnter();
  type("Third question");
  pressEnter();
  await screen.findByText("Third question");

  await openChat("Baker merger");
  nothingWaiting();
  await openChat("Adams lease");

  type("half a thought");
  fireEvent.click(waiting().getByRole("button", { name: "Change “Second question”" }));
  expect(message()).toHaveValue("Second question\n\nhalf a thought");
  expect(message()).toHaveFocus();
  fireEvent.click(waiting().getByRole("button", { name: "Remove “Third question”" }));
  nothingWaiting();
  await reply();
  await screen.findByText(REPLY);
  expect(sent()).toEqual(["First question"]);
});

test("the message box works in full while a reply is being written", async () => {
  await askAndWait();
  type("Second question");
  for (const name of ["Expand prompt editor", "Improve prompt"]) {
    expect(composer().getByRole("button", { name })).toBeEnabled();
  }
});

test("a request that could go to Drafts also waits when it is continued in chat", async () => {
  const reply = await askAndWait();
  type("Draft a memo on the indemnification risk in our vendor contract.");
  pressEnter();
  fireEvent.click(await screen.findByRole("button", { name: "Continue in chat" }));
  await screen.findByRole("list", { name: "Waiting to be sent" });
  expect(waiting().getByText(/^Draft a memo/)).toBeInTheDocument();
  expect(sent()).toHaveLength(0);

  await reply();
  await waitFor(() => expect(sent()).toHaveLength(2));
  expect(sent()[1]).toMatch(/^Draft a memo/);
});
