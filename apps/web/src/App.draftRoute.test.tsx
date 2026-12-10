import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { preloadAllViewChunks } from "./lib/viewChunks";
import { draftContentDigest } from "./lib/draftServerSync";
import { installDraftAccount as installAccount } from "./lib/__fixtures__/draftAccount";

// A new draft gets its own address once the account has it, the way a new
// chat does: the address bar moves to /drafts/<id> in place (Back does not
// return to a blank draft), and the open workspace stays as it is.

beforeAll(() => preloadAllViewChunks(), 120_000);

const saveStatus = () => screen.getByRole("status", { name: "Save status" });

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("aperture-session-user-id", "user-admin");
  window.localStorage.setItem("aperture-ask-when-unclear-user-admin", "off");
  window.history.pushState({}, "", "/chat");
  window.history.pushState({}, "", "/drafts");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.pushState({}, "", "/");
});

test("the first save of a new document moves the address to the draft's own, in place", async () => {
  const account = installAccount();
  render(<StrictMode><App /></StrictMode>);
  const editor = await screen.findByRole("textbox", { name: "Document body" });
  const entries = window.history.length;

  editor.innerHTML = "<p>Harbor lease notes.</p>";
  fireEvent.input(editor);
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));

  await waitFor(() => expect(window.location.pathname).toBe("/drafts/draft-1"));
  expect(window.history.length).toBe(entries);
  // The same workspace stays open: nothing reloads the draft just saved.
  expect(screen.getByRole("textbox", { name: "Document body" })).toBe(editor);
  expect(editor).toHaveTextContent("Harbor lease notes.");
  expect(account.asked.filter((call) => /^GET .*\/api\/drafts\/draft-1(\?|$)/.test(call))).toEqual([]);
  expect(account.kinds).toEqual(["document"]);

  // Back leaves Drafts instead of returning to a blank draft.
  act(() => {
    window.history.back();
  });
  await waitFor(() => expect(window.location.pathname).toBe("/chat"));
}, 20_000);

test("opening another saved draft in the workspace moves the address to it, in the same workspace", async () => {
  const body = "<p>Client brief body.</p>";
  window.localStorage.setItem("aperture-drafts-cache-v2:tenant-example:user-admin", JSON.stringify([{
    id: "kept-9", title: "Client brief", summary: "Saved", sourceLabel: "Manual draft", content: body,
    updatedAt: "2026-11-09T12:00:00.000Z", status: "complete", kind: "document",
    serverId: "account-9", serverRevision: 2, serverSavePending: false, serverContentDigest: draftContentDigest(body),
  }]));
  const account = installAccount();
  render(<StrictMode><App /></StrictMode>);
  const editor = await screen.findByRole("textbox", { name: "Document body" });
  editor.innerHTML = "<p>Harbor lease notes.</p>";
  fireEvent.input(editor);
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(window.location.pathname).toBe("/drafts/draft-1"));

  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Client brief/ }));
  await waitFor(() => expect(editor).toHaveTextContent("Client brief body."));

  await waitFor(() => expect(window.location.pathname).toBe("/drafts/account-9"));
  expect(screen.getByRole("textbox", { name: "Document body" })).toBe(editor);
  expect(editor).toHaveTextContent("Client brief body.");
  expect(account.asked.filter((call) => /^GET .*\/api\/drafts\/(draft-1|account-9)(\?|$)/.test(call))).toEqual([]);
}, 20_000);

test("an address that names a draft stays as it is while that draft cannot be opened", async () => {
  window.history.replaceState({}, "", "/drafts/draft-7");
  const account = installAccount();
  render(<App />);
  await screen.findByRole("textbox", { name: "Document body" });
  await waitFor(() => expect(account.asked.some((call) => /^GET .*\/api\/drafts\/draft-7$/.test(call))).toBe(true));
  await act(() => new Promise((resolve) => window.setTimeout(resolve, 50)));

  expect(window.location.pathname).toBe("/drafts/draft-7");
}, 20_000);

test.each([
  ["Slide deck", "Deck", "deck"],
  ["Spreadsheet", "Spreadsheet", "spreadsheet"],
] as const)("the first save of a new %s moves the address to the draft's own", async (_label, tab, kind) => {
  const account = installAccount();
  render(<App />);
  await screen.findByRole("textbox", { name: "Document body" });
  fireEvent.click(screen.getByRole("button", { name: tab, exact: true }));
  const entries = window.history.length;

  fireEvent.change(await screen.findByRole("textbox", { name: "Document title" }), { target: { value: "Harbor schedule" } });
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(account.kinds).toEqual([kind]));

  await waitFor(() => expect(window.location.pathname).toBe("/drafts/draft-1"));
  expect(window.history.length).toBe(entries);
  expect(screen.getByRole("textbox", { name: "Document title" })).toHaveValue("Harbor schedule");
}, 20_000);

// Text typed into a new draft lives only in the page until Save version. The
// browser asks before a reload or close would throw it away, and stops
// asking once the account has it.
test("a new draft with typed text asks before the page is left, and not after it is saved", async () => {
  installAccount();
  render(<App />);
  const editor = await screen.findByRole("textbox", { name: "Document body" });
  const leave = () => {
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    return unload.defaultPrevented;
  };
  expect(leave()).toBe(false);

  editor.innerHTML = "<p>Harbor lease notes.</p>";
  fireEvent.input(editor);
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Editing"));
  expect(leave()).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));
  expect(leave()).toBe(false);
}, 20_000);
