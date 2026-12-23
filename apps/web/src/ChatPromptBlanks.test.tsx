import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { sampleData } from "./data/sampleData";
import { preloadAllViewChunks } from "./lib/viewChunks";
import { composer, message, openApp, startChatServer, stopChatServer } from "./test/chatScreen";

/* A saved prompt with {{blanks}} asks for them before it joins the message. */

const [letter] = sampleData.promptTemplates;
const status = { ...letter, id: "template-status", name: "Status Letter", content: "Write to {{client_name}} about the lease.\n" };

beforeAll(async () => {
  sampleData.promptTemplates.push(status);
  await preloadAllViewChunks();
}, 120_000);
afterAll(() => { sampleData.promptTemplates.splice(sampleData.promptTemplates.indexOf(status), 1); });
beforeEach(() => startChatServer());
afterEach(stopChatServer);

const dialog = () => screen.queryByRole("dialog", { name: "Status Letter" });
const nextFrame = () => act(() => new Promise<void>((resolve) => { requestAnimationFrame(() => resolve()); }));

/** Types into the message with the caret somewhere inside it. */
function typeAt(value: string, caret: number) {
  fireEvent.change(message(), { target: { value, selectionStart: caret, selectionEnd: caret } });
}
function fillIn(client: string) {
  fireEvent.change(screen.getByLabelText("Client name"), { target: { value: client } });
  fireEvent.click(screen.getByRole("button", { name: "Add to message" }));
}
function pickFromResources() {
  fireEvent.click(composer().getByRole("button", { name: "Send options" }));
  fireEvent.click(screen.getByRole("radio", { name: "Resources" }));
  fireEvent.click(screen.getByRole("button", { name: /^Prompts/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Status Letter/ }));
}

test("a prompt picked with / is filled in first, and lands where the / was", async () => {
  await openApp();
  typeAt("Please /Status and keep it short", "Please /Status".length);
  fireEvent.click(screen.getByRole("option", { name: /Status Letter/ }));

  await waitFor(() => expect(dialog()).toBeInTheDocument());
  expect(screen.queryByRole("option", { name: /Status Letter/ })).not.toBeInTheDocument();
  expect(message()).toHaveValue("Please /Status and keep it short");

  fillIn("Jane Park");
  expect(dialog()).not.toBeInTheDocument();
  expect(message()).toHaveValue("Please Write to Jane Park about the lease.  and keep it short");
  await waitFor(() => expect(message()).toHaveFocus());
  await nextFrame();
  expect(message().selectionStart).toBe("Please Write to Jane Park about the lease. ".length);
});

test("a prompt picked from the resource list is filled in first, beside what is already typed", async () => {
  await openApp();
  typeAt("Dear team,", 10);
  pickFromResources();
  // The closing list must not take the keyboard back from the first blank.
  await waitFor(() => expect(screen.getByLabelText("Client name")).toHaveFocus());
  expect(screen.queryByRole("dialog", { name: "Send options" })).not.toBeInTheDocument();
  expect(message()).toHaveValue("Dear team,");

  fillIn("Jane Park");
  expect(message()).toHaveValue("Dear team, Write to Jane Park about the lease. ");
  await waitFor(() => expect(message()).toHaveFocus());
});

test("closing it leaves the message as typed and goes back to the message", async () => {
  await openApp();
  typeAt("Please /Status", 14);
  fireEvent.click(screen.getByRole("option", { name: /Status Letter/ }));
  await waitFor(() => expect(dialog()).toBeInTheDocument());
  fireEvent.click(within(dialog()!).getByRole("button", { name: "Cancel" }));
  expect(dialog()).not.toBeInTheDocument();
  expect(message()).toHaveValue("Please /Status");
  await waitFor(() => expect(message()).toHaveFocus());
});

test("a prompt without blanks goes straight in", async () => {
  await openApp();
  typeAt("/Approval", 9);
  fireEvent.click(screen.getByRole("option", { name: /Approval Email/ }));
  expect(screen.queryByRole("button", { name: "Add to message" })).not.toBeInTheDocument();
  expect(message().value).toMatch(/^Before any external send/);
});
