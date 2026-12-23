import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { preloadAllViewChunks } from "./lib/viewChunks";
import {
  chatServer, composer, flipSwitch, newChat, openApp, openChat, pressEnter, savedChat, startChatServer, stopChatServer, type,
} from "./test/chatScreen";

/* The agent that answers belongs to the chat, not to the page. */

beforeAll(() => preloadAllViewChunks(), 120_000);
beforeEach(() => startChatServer([
  savedChat("chat-a", "Adams lease", { agent_id: "agent-client-update" }),
  savedChat("chat-b", "Baker merger"),
  savedChat("chat-c", "Cole estate", { agent_id: "agent-taken-away" }),
]));
afterEach(stopChatServer);

const chip = () => composer().getByRole("button", { name: "Turn off active tools" }).parentElement!;
const agentSwitch = () => {
  fireEvent.click(composer().getByRole("button", { name: "Send options" }));
  const state = screen.getByRole("menuitemcheckbox", { name: /^Agent / }).getAttribute("aria-checked");
  fireEvent.keyDown(document, { key: "Escape" });
  return state;
};

test("each chat opens with its own agent, named beside the message", async () => {
  await openApp();
  expect(chip()).toHaveTextContent("Client Update Agent");

  await openChat("Baker merger");
  expect(chip()).not.toHaveTextContent("Client Update Agent");
  expect(agentSwitch()).toBe("false");

  newChat();
  expect(agentSwitch()).toBe("false");

  await openChat("Adams lease");
  expect(chip()).toHaveTextContent("Client Update Agent");
});

test("the agent is still named where a narrow screen leaves the chip only its icon", async () => {
  await openApp();
  expect(composer().getByRole("group", { name: /^\d+ tools? on\. .*Client Update Agent/ })).toBe(chip());
});

test("the empty message box says who will answer", async () => {
  await openApp();
  expect(composer().getByPlaceholderText("Ask Client Update Agent...")).toBeInTheDocument();
  await openChat("Baker merger");
  expect(composer().getByPlaceholderText("Ask anything...")).toBeInTheDocument();
});

test("an agent this person can no longer use is not chosen, and no other takes its place", async () => {
  await openApp();
  await openChat("Cole estate");
  expect(agentSwitch()).toBe("false");
  type("Any news?");
  pressEnter();
  await waitFor(() => expect(chatServer.chatRequests).toHaveLength(1));
  expect(chatServer.chatRequests[0].agent_enabled).toBe(false);
  expect(chatServer.chatRequests[0].agent_profile_id ?? null).toBeNull();
});

test("an agent picked before the first message stays with the chat that message starts", async () => {
  await openApp();
  newChat();
  flipSwitch(/^Agent /);
  const picked = chip().querySelector("span")!.textContent!;
  expect(picked).toMatch(/Agent/);
  await openChat("Baker merger");
  newChat();
  expect(chip()).toHaveTextContent(picked);

  type("Is it assignable?");
  pressEnter();
  const approve = await screen.findByRole("button", { name: "Approve" }).catch(() => null);
  if (approve) fireEvent.click(approve);
  await waitFor(() => expect(chatServer.chatRequests).toHaveLength(1));
  expect(chatServer.chatRequests[0]).toMatchObject({ agent_enabled: true });
  await openChat("Baker merger");
  fireEvent.click(await within(document.querySelector(".sidebar") as HTMLElement).findByRole("button", { name: "Is it assignable?" }));
  await screen.findAllByText("Is it assignable?");
  expect(chip()).toHaveTextContent(picked);
  newChat();
  expect(agentSwitch()).toBe("false");
});
