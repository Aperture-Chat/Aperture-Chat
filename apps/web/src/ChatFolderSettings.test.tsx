import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import * as api from "./lib/api";
import type { ChatFolder } from "./lib/api";
import { preloadAllViewChunks } from "./lib/viewChunks";
import { answered, chatServer, newChat, openApp, openChat, pressEnter, savedChat, startChatServer, stopChatServer, type } from "./test/chatScreen";

/* A folder's notes and knowledge bases, from the sidebar to a chat in it. */

const folder = (id: string, name: string, over: Partial<ChatFolder> = {}): ChatFolder => ({
  id, name, created_at: `2026-06-29T00:00:0${id.length}.000Z`, ...over,
});
let kept: Map<string, ChatFolder>;

beforeAll(() => preloadAllViewChunks(), 120_000);
beforeEach(() => {
  kept = new Map([
    folder("f", "Harborview", { instructions: "We act for Harborview.", knowledge_config_ids: ["kb-litigation-playbook"] }),
    folder("ff", "Discovery", { parent_id: "f" }),
    folder("fff", "Misc"),
  ].map((item) => [item.id, item]));
  vi.spyOn(api, "listChatFolders").mockImplementation(async () => [...kept.values()]);
  vi.spyOn(api, "saveChatFolder").mockImplementation(async (_user, item) => { kept.set(item.id, item); return item; });
  vi.spyOn(api, "deleteChatFolder").mockImplementation(async (_user, id) => { kept.delete(id); return { status: "deleted", id, cleared_thread_ids: [] }; });
  startChatServer([savedChat("chat-a", "Adams lease"), savedChat("chat-b", "Baker merger", { folder_id: "f" })]);
});
afterEach(() => { stopChatServer(); vi.restoreAllMocks(); });

const sidebar = () => within(document.querySelector(".sidebar") as HTMLElement);
const line = () => document.querySelector(".folder-use-line");
const pick = (label: string) => fireEvent.click(screen.getByRole("menuitem", { name: label }));
const inMenu = async (name: string, label: string) => {
  fireEvent.click(await sidebar().findByRole("button", { name: `More actions for the folder ${name}` }));
  pick(label);
};
const settings = (name: string) => screen.findByRole("dialog", { name: `Settings of ${name}` }, { timeout: 5000 });
const openFolder = (name: RegExp) => fireEvent.click(sidebar().getByRole("button", { name }));

test("a chat started in a folder says what it goes by, and goes there with its first message", async () => {
  await openApp();
  await inMenu("Harborview", "New chat in this folder");
  expect(line()).toHaveTextContent("Uses the notes and 1 knowledge base of Harborview");
  type("Can they assign?");
  pressEnter();
  await waitFor(() => expect(chatServer.chatRequests).toHaveLength(1));
  expect(chatServer.chatRequests[0]).toMatchObject({ folder_id: "f" });
  await waitFor(() => expect(sidebar().getByRole("button", { name: "Can they assign?" }).closest(".folder-block")).toHaveTextContent("Harborview"));
  expect(line()).toHaveTextContent("Uses the notes and 1 knowledge base of Harborview");
});

test("an ordinary new chat is in no folder, even right after one that was", async () => {
  await openApp();
  await inMenu("Harborview", "New chat in this folder");
  await openChat("Adams lease");
  expect(line()).toBeNull();
  newChat();
  expect(line()).toBeNull();
  type("Can they assign?");
  pressEnter();
  await waitFor(() => expect(chatServer.chatRequests).toHaveLength(1));
  expect(chatServer.chatRequests[0].folder_id).toBeNull();
});

test("a new chat in a plain folder says where it goes, and one inside another uses that one too", async () => {
  await openApp();
  await inMenu("Misc", "New chat in this folder");
  expect(line()).toHaveTextContent("This chat will be kept in Misc");
  openFolder(/^Harborview/);
  await inMenu("Discovery", "New chat in this folder");
  expect(line()).toHaveTextContent("Uses the notes and 1 knowledge base of Discovery");
});

test("the line opens the settings, and what is saved there counts for the chat at once", async () => {
  await openApp();
  openFolder(/^Harborview/);
  await openChat("Baker merger");
  fireEvent.click(screen.getByRole("button", { name: /Uses the notes and 1 knowledge base of Harborview/ }));
  const dialog = within(await settings("Harborview"));
  expect(dialog.getByLabelText("Notes for every chat in this folder")).toHaveValue("We act for Harborview.");
  fireEvent.change(dialog.getByLabelText("Folder name"), { target: { value: "Harborview LLC" } });
  fireEvent.click(dialog.getByRole("checkbox", { name: /Litigation Playbook/ }));
  await act(async () => { fireEvent.click(dialog.getByRole("button", { name: "Save" })); });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(line()).toHaveTextContent("Uses the notes of Harborview LLC");
  expect(kept.get("f")).toMatchObject({ name: "Harborview LLC", knowledge_config_ids: [], instructions: "We act for Harborview." });
});

test("the settings open with what another window saved a moment ago", async () => {
  await openApp();
  await sidebar().findByRole("button", { name: /^Misc/ });
  kept.set("fff", folder("fff", "Misc", { instructions: "Written elsewhere." }));
  await inMenu("Misc", "Folder settings");
  const dialog = within(await settings("Misc"));
  await waitFor(() => expect(dialog.getByLabelText("Notes for every chat in this folder")).toHaveValue("Written elsewhere."));
});

test("asking again for a reply in a folder names the folder too", async () => {
  await openApp();
  openFolder(/^Harborview/);
  await openChat("Baker merger");
  fireEvent.click(screen.getByRole("button", { name: /regenerate/i }));
  await waitFor(() => expect(chatServer.chatRequests).toHaveLength(1));
  expect(chatServer.chatRequests[0]).toMatchObject({ folder_id: "f" });
});

test("a reply that was still being written goes on with the folder after a reload", async () => {
  startChatServer([savedChat("chat-a", "Adams lease"), savedChat("chat-b", "Baker merger", {
    folder_id: "f",
    messages: [
      { id: "ask", role: "user", content: "Any news?", createdAt: "12:00 PM", status: "ok" },
      answered("wait", "", { status: "pending" }),
    ],
  })]);
  await openApp();
  await waitFor(() => expect(chatServer.chatRequests).toHaveLength(1));
  expect(chatServer.chatRequests[0]).toMatchObject({ folder_id: "f" });
});

test("words in the settings outlive the folder being deleted in another window", async () => {
  await openApp();
  await inMenu("Misc", "Folder settings");
  const dialog = within(await settings("Misc"));
  fireEvent.change(dialog.getByLabelText("Notes for every chat in this folder"), { target: { value: "Mine." } });
  kept.delete("fff");
  await act(async () => { fireEvent.click(dialog.getByRole("button", { name: "Save" })); });
  expect(await dialog.findByRole("alert")).toHaveTextContent("This folder was deleted in another window");
  expect(dialog.getByLabelText("Notes for every chat in this folder")).toHaveValue("Mine.");
});

test("opening the settings of a folder inside another names the outer one", async () => {
  await openApp();
  openFolder(/^Harborview/);
  await inMenu("Discovery", "Folder settings");
  const dialog = within(await settings("Discovery"));
  expect(dialog.getByText("Chats here also use what is set for Harborview, which this folder is inside.")).toBeInTheDocument();
});

test("deleting a folder says its notes go too, and a chat not yet sent leaves it", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
  await openApp();
  await inMenu("Harborview", "New chat in this folder");
  await inMenu("Harborview", "Delete folder");
  expect(confirm).toHaveBeenCalledWith(
    'Delete "Harborview" and its 1 subfolder? Their notes are deleted too and cannot be brought back. Their knowledge bases stay in the Library. Chats in them will stay in Recent.',
  );
  expect(line()).not.toBeNull();
  await inMenu("Harborview", "Delete folder");
  await waitFor(() => expect(line()).toBeNull());
  type("Can they assign?");
  pressEnter();
  await waitFor(() => expect(chatServer.chatRequests).toHaveLength(1));
  expect(chatServer.chatRequests[0].folder_id).toBeNull();
});
