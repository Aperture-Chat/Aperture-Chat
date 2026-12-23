import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { preloadAllViewChunks } from "./lib/viewChunks";
import {
  chatServer, composer, message, openApp, openChat, pressEnter, startChatServer, stopChatServer, type,
} from "./test/chatScreen";

/* Selecting words in a reply offers "Ask about this". */

beforeAll(() => preloadAllViewChunks(), 120_000);
beforeEach(() => startChatServer());
afterEach(() => {
  window.getSelection()?.removeAllRanges();
  stopChatServer();
});

const ask = () => screen.queryByRole("button", { name: /Ask about this/ });
const nextFrame = () => act(() => new Promise<void>((resolve) => { requestAnimationFrame(() => requestAnimationFrame(() => resolve())); }));

/** Selects "answer about" in the first reply, as a drag or shift + arrows would. */
async function selectWords() {
  const words = screen.getByText("First answer about Adams lease").firstChild!;
  const range = document.createRange();
  range.setStart(words, 6);
  range.setEnd(words, 18);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  fireEvent(document, new Event("selectionchange"));
  await nextFrame();
}
async function clearSelection() {
  window.getSelection()!.removeAllRanges();
  fireEvent(document, new Event("selectionchange"));
  await nextFrame();
}

test("a selected passage goes into the message as a quote and is sent with the question", async () => {
  await openApp();
  await selectWords();
  fireEvent.click(ask()!);

  expect(message()).toHaveFocus();
  expect(ask()).not.toBeInTheDocument();
  expect(composer().getByText("answer about")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();

  type("What does this mean?");
  pressEnter();
  await waitFor(() => expect(chatServer.chatRequests).toHaveLength(1));
  const sent = chatServer.chatRequests[0].messages as Array<{ role: string; content: string }>;
  expect(sent.at(-1)!.content).toBe("About this part of the reply:\n\n> answer about\n\nWhat does this mean?");
  expect(composer().queryByText("answer about")).not.toBeInTheDocument();

  // In the chat the passage reads as a quote and the question as the question.
  const asked = (await screen.findByText("What does this mean?")).closest("article")!;
  expect(within(asked).getByText("answer about").closest("blockquote")).toBeInTheDocument();
  expect(asked).not.toHaveTextContent(">");
});

test("the quote can be taken out again, and stays in its own chat", async () => {
  await openApp();
  await selectWords();
  fireEvent.click(ask()!);
  await openChat("Baker merger");
  expect(composer().queryByText("answer about")).not.toBeInTheDocument();
  await openChat("Adams lease");
  fireEvent.click(composer().getByRole("button", { name: "Remove the quoted passage" }));
  expect(composer().queryByText("answer about")).not.toBeInTheDocument();
});

test("the button waits for the drag to end, and goes when the selection does", async () => {
  await openApp();
  fireEvent.pointerDown(document.body);
  await selectWords();
  expect(ask()).not.toBeInTheDocument();
  fireEvent.pointerUp(document.body);
  await nextFrame();
  expect(ask()).toBeInTheDocument();
  await clearSelection();
  expect(ask()).not.toBeInTheDocument();
});

test("it can be reached and dismissed from the keyboard, and pressing it leaves the selection to be copied", async () => {
  await openApp();
  await selectWords();
  // Kept by the browser when the press is prevented, so copying still works.
  expect(fireEvent.mouseDown(ask()!)).toBe(false);
  expect(window.getSelection()!.toString()).toBe("answer about");

  message().blur();
  fireEvent.keyDown(document.body, { key: "Tab" });
  expect(ask()).toHaveFocus();
  fireEvent.keyDown(ask()!, { key: "Escape" });
  expect(ask()).not.toBeInTheDocument();
});

test("one passage is quoted once, however often it is asked about", async () => {
  await openApp();
  await selectWords();
  fireEvent.click(ask()!);
  await selectWords();
  fireEvent.click(ask()!);
  expect(composer().getAllByText("answer about")).toHaveLength(1);
});

test("the button goes when the passage is scrolled out of sight, and returns with it", async () => {
  await openApp();
  let top = 200;
  const measured = Object.getOwnPropertyDescriptor(Range.prototype, "getBoundingClientRect");
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true, value: () => ({ top, bottom: top + 20, left: 100, right: 300 }),
  });
  try {
    await selectWords();
    expect(ask()).toBeInTheDocument();
    for (const [scrolledTo, shown] of [[-400, false], [200, true], [5000, false]] as const) {
      top = scrolledTo;
      fireEvent.scroll(window);
      await nextFrame();
      expect(Boolean(ask())).toBe(shown);
    }
  } finally {
    if (measured) Object.defineProperty(Range.prototype, "getBoundingClientRect", measured);
    else Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
  }
});
