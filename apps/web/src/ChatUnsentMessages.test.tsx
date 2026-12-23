import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { preloadAllViewChunks } from "./lib/viewChunks";
import {
  REPLY, attach, chatServer, composer, gate, message, newChat, openApp, openChat, pressEnter, startChatServer, stopChatServer,
  flipSwitch, type,
} from "./test/chatScreen";

/* Each chat keeps its own unsent message. Words written for one client must
 * never turn up in another client's chat, and never be lost by looking away. */

beforeAll(() => preloadAllViewChunks(), 120_000);
beforeEach(() => startChatServer());
afterEach(stopChatServer);

test("words, files, and picks for one chat never show in another, and wait there", async () => {
  await openApp();
  type("Tell Adams the price is confidential");
  attach("adams.txt");
  flipSwitch(/^Knowledge /);
  expect(composer().getByText("adams.txt")).toBeInTheDocument();
  const picked = composer().getByRole("button", { name: "Turn off active tools" }).parentElement!.textContent;

  await openChat("Baker merger");
  expect(message()).toHaveValue("");
  expect(composer().queryByText("adams.txt")).not.toBeInTheDocument();
  expect(composer().getByRole("button", { name: "Turn off active tools" }).parentElement!.textContent).not.toBe(picked);

  newChat();
  expect(message()).toHaveValue("");
  type("A new matter");

  await openChat("Adams lease");
  expect(message()).toHaveValue("Tell Adams the price is confidential");
  expect(composer().getByText("adams.txt")).toBeInTheDocument();
  expect(composer().getByRole("button", { name: "Turn off active tools" }).parentElement!.textContent).toBe(picked);

  newChat();
  expect(message()).toHaveValue("A new matter");
});

test("an unsent message is still there after visiting another page", async () => {
  await openApp();
  type("Half a question");
  attach("adams.txt");
  fireEvent.click(screen.getByRole("link", { name: "Agents" }));
  await waitFor(() => expect(screen.queryByLabelText("Message")).not.toBeInTheDocument());
  await openChat("Adams lease");
  expect(message()).toHaveValue("Half a question");
  expect(composer().getByText("adams.txt")).toBeInTheDocument();
});

test("sending the first message of a new chat leaves the next new chat empty", async () => {
  await openApp();
  newChat();
  type("Is it assignable?");
  pressEnter();
  expect(await screen.findByText(REPLY)).toBeInTheDocument();
  type("And sublet?");
  newChat();
  expect(message()).toHaveValue("");
});

test("an upload that fails after the person moved on says so in its own chat", async () => {
  await openApp();
  const release = gate("/api/chat/attachments");
  chatServer.refusals["/api/chat/attachments"] = "Upload unavailable. Try again.";
  type("Read this");
  attach("adams.txt");
  pressEnter();

  await openChat("Baker merger");
  type("Unrelated");
  expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
  await release();
  expect(screen.queryByText("Upload unavailable. Try again.")).not.toBeInTheDocument();
  expect(composer().queryByText("adams.txt")).not.toBeInTheDocument();
  expect(message()).toHaveValue("Unrelated");

  await openChat("Adams lease");
  expect(await screen.findByText("Upload unavailable. Try again.")).toBeInTheDocument();
  expect(message()).toHaveValue("Read this");
  expect(chatServer.chatRequests).toHaveLength(0);
});

test("a file opened to be looked at stays with the chat it was added to", async () => {
  await openApp();
  const release = gate("/api/chat/attachments");
  attach("adams.txt");
  fireEvent.click(composer().getByRole("button", { name: /^Open adams\.txt|^View adams\.txt/ }));
  await openChat("Baker merger");
  await release();
  expect(composer().queryByText("adams.txt")).not.toBeInTheDocument();
  await openChat("Adams lease");
  expect(composer().getByText("adams.txt")).toBeInTheDocument();
});

test("an improved prompt lands in the chat it was asked in", async () => {
  await openApp();
  type("asign lease ok?");
  const release = gate("/api/chat/complete");
  fireEvent.click(screen.getByRole("button", { name: "Improve prompt" }));
  await openChat("Baker merger");
  type("Unrelated");
  await release();
  await waitFor(() => expect(chatServer.chatRequests).toHaveLength(1));
  expect(message()).toHaveValue("Unrelated");
  await openChat("Adams lease");
  await waitFor(() => expect(message()).toHaveValue(REPLY));
});

test("a request waiting for Drafts or chat goes back into its own chat's message", async () => {
  await openApp();
  type("Write an essay about remote work for distributed teams");
  pressEnter();
  await screen.findByRole("region", { name: "Write this in Drafts?" });

  await openChat("Baker merger");
  expect(message()).toHaveValue("");
  expect(screen.queryByRole("region", { name: "Write this in Drafts?" })).not.toBeInTheDocument();

  await openChat("Adams lease");
  expect(message()).toHaveValue("Write an essay about remote work for distributed teams");
});
