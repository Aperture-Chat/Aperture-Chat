import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { preloadAllViewChunks } from "./lib/viewChunks";
import { REPLY, message, openApp, openChat, pressEnter, savedChat, startChatServer, stopChatServer, type } from "./test/chatScreen";

/* An archived chat is out of the list, so one opened from a link or a search
 * says so, and writing in it brings it back. */

beforeAll(() => preloadAllViewChunks(), 120_000);
beforeEach(() => startChatServer([savedChat("chat-a", "Adams lease"), savedChat("chat-old", "Old matter", { archived: true })]));
afterEach(stopChatServer);

const sidebar = () => within(document.querySelector(".sidebar") as HTMLElement);
async function openByLink() {
  await openApp();
  expect(sidebar().queryByRole("button", { name: "Old matter" })).not.toBeInTheDocument();
  act(() => {
    window.history.pushState({}, "", "/chat/chat-old");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await screen.findByText("First answer about Old matter");
}

test("an archived chat says so and can be restored", async () => {
  await openByLink();
  expect(screen.getByText(/This chat is archived/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Restore" }));
  expect(screen.queryByText(/This chat is archived/)).not.toBeInTheDocument();
  expect(sidebar().getByRole("button", { name: "Old matter" })).toBeInTheDocument();
  expect(message()).toHaveFocus();
});

test("sending a message in an archived chat restores it, and it stays restored", async () => {
  await openByLink();
  type("Any news?");
  pressEnter();
  await screen.findByText(REPLY);
  await waitFor(() => expect(sidebar().getByRole("button", { name: "Old matter" })).toBeInTheDocument());
  expect(screen.queryByText(/This chat is archived/)).not.toBeInTheDocument();
});

test("a chat that is not archived has no such line", async () => {
  await openApp();
  await openChat("Adams lease");
  expect(screen.queryByText(/This chat is archived/)).not.toBeInTheDocument();
});
