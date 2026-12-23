import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as api from "./api";
import type { ChatFolder } from "./api";
import { folderStorageKey, loadFolderState, useChatFolders } from "./chatFolders";

const USER = "user-folders";
const KEY = folderStorageKey(USER);
const folder = (id: string, name: string, parent_id: string | null = null, minute = 0): ChatFolder => ({
  id,
  name,
  parent_id,
  created_at: `2026-06-29T00:0${minute}:00.000Z`,
});

/** The account's folders, as the API keeps them. */
function account(...folders: ChatFolder[]) {
  const kept = new Map(folders.map((item) => [item.id, item]));
  const state = { online: true };
  const answer = <T,>(value: () => T) => async () => {
    if (!state.online) throw new api.ChatRequestError("No connection.");
    return value();
  };
  vi.spyOn(api, "listChatFolders").mockImplementation(answer(() => [...kept.values()].reverse()));
  const save = vi.spyOn(api, "saveChatFolder").mockImplementation((_user, item) =>
    answer(() => {
      if (item.parent_id && !kept.has(item.parent_id)) throw new api.ChatRequestError("No such parent.", 404);
      kept.set(item.id, item);
      return item;
    })(),
  );
  const remove = vi.spyOn(api, "deleteChatFolder").mockImplementation((_user, id) =>
    answer(() => {
      if (!kept.delete(id)) throw new api.ChatRequestError("Gone.", 404);
      return { status: "deleted", id, cleared_thread_ids: [] };
    })(),
  );
  return { kept, state, save, remove };
}

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

async function open() {
  const view = renderHook(() => useChatFolders(USER));
  await settle();
  const shown = () => view.result.current.folders.map((item) => [item.name, item.parent_id ?? null]);
  return { shown, folders: () => view.result.current, close: () => view.unmount() };
}

/** Another browser: nothing this one stored is there. */
const otherBrowser = () => window.localStorage.removeItem(KEY);
const goOnline = async () => {
  act(() => { window.dispatchEvent(new Event("online")); });
  await settle();
};

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("folders are the account's", () => {
  test("coming back to the page looks again, but not every time it is touched", async () => {
    const server = account(folder("f1", "Clients"));
    const here = await open();
    const start = Date.now();
    const clock = vi.spyOn(Date, "now");
    server.kept.set("f2", folder("f2", "Made elsewhere", null, 1));
    const lookAfter = async (ms: number) => {
      clock.mockReturnValue(start + ms);
      act(() => { window.dispatchEvent(new Event("focus")); });
      await settle();
    };
    await lookAfter(10_000);
    expect(here.shown()).toHaveLength(1);
    await lookAfter(60_000);
    expect(here.shown()).toHaveLength(2);
  });

  test("a folder and the one inside it are there in another browser", async () => {
    account();
    const here = await open();
    act(() => here.folders().addFolder(folder("f1", "Clients", null, 1)));
    act(() => here.folders().addFolder(folder("f2", "Smith", "f1", 2)));
    await settle();
    here.close();
    otherBrowser();
    expect((await open()).shown()).toEqual([["Clients", null], ["Smith", "f1"]]);
  });

  test("folders deleted in one browser go in the other", async () => {
    const server = account(folder("f1", "Clients"), folder("f2", "Smith", "f1", 1), folder("f3", "Other", null, 2));
    const here = await open();
    act(() => here.folders().removeFolders(new Set(["f1", "f2"])));
    expect(here.shown()).toEqual([["Other", null]]);
    await settle();
    expect([...server.kept.keys()]).toEqual(["f3"]);
    server.kept.delete("f3");
    await goOnline();
    expect(here.shown()).toEqual([]);
  });

  test("what is made and deleted offline reaches the account later, across a reload", async () => {
    const server = account(folder("f1", "Clients"));
    const here = await open();
    server.state.online = false;
    act(() => here.folders().addFolder(folder("f2", "New", null, 2)));
    act(() => here.folders().removeFolders(new Set(["f1"])));
    await settle();
    expect(here.shown()).toEqual([["New", null]]);
    here.close();
    const reloaded = await open();
    expect(reloaded.shown()).toEqual([["New", null]]);
    server.state.online = true;
    await goOnline();
    expect([...server.kept.keys()]).toEqual(["f2"]);
    expect(reloaded.shown()).toEqual([["New", null]]);
    expect(loadFolderState(USER)).toMatchObject({ unsent: [], removed: [] });
  });
});

describe("a folder deleted here", () => {
  test.each([
    ["was already gone from the account", undefined, []],
    ["is deleted by someone else a moment earlier", 404, []],
    ["could not be deleted yet", 503, ["f1"]],
  ])("%s", async (_case, status, stillWaiting) => {
    const server = account(folder("f1", "Clients"));
    const here = await open();
    if (status) server.remove.mockRejectedValue(new api.ChatRequestError("Refused.", status));
    else server.kept.clear();
    act(() => here.folders().removeFolders(new Set(["f1"])));
    await settle();
    expect(here.shown()).toEqual([]);
    expect(loadFolderState(USER).removed).toEqual(stillWaiting);
    expect(server.remove).toHaveBeenCalledTimes(status ? 1 : 0);
  });
});

describe("folders that were only in this browser", () => {
  const legacy = (...folders: ChatFolder[]) => window.localStorage.setItem(KEY, JSON.stringify(folders));

  test("are brought over once, with the folders inside them", async () => {
    // Stored inside-out: the account needs the parent first.
    legacy(folder("f2", "Smith", "f1", 1), folder("f1", "Clients"));
    const server = account();
    const here = await open();
    expect(here.shown()).toEqual([["Clients", null], ["Smith", "f1"]]);
    expect([...server.kept.keys()]).toEqual(["f1", "f2"]);
    here.close();
    await open();
    expect(server.save).toHaveBeenCalledTimes(2);
  });

  test("a second browser's folder of the same name joins the first, and is remembered as it", async () => {
    const server = account(folder("a1", "Clients"), folder("a2", "Smith", "a1", 1));
    legacy(folder("b1", "clients "), folder("b2", "Smith", "b1", 1), folder("b3", "Smith", null, 2));
    const here = await open();
    expect(here.folders().joined).toEqual({ b1: "a1", b2: "a2" });
    expect(server.kept.size).toBe(3);
    expect(here.shown()).toEqual([["Clients", null], ["Smith", "a1"], ["Smith", null]]);
  });

  test("a single folder joins its twin too", async () => {
    const server = account(folder("a1", "Clients"));
    legacy(folder("b1", "Clients"));
    expect((await open()).shown()).toEqual([["Clients", null]]);
    expect(server.save).not.toHaveBeenCalled();
  });

  test("two folders given the same name on purpose stay two", async () => {
    const server = account(folder("f1", "Notes"));
    const here = await open();
    act(() => here.folders().addFolder(folder("f2", "Notes", null, 1)));
    await settle();
    expect(server.kept.size).toBe(2);
    expect(here.folders().joined).toEqual({});
  });

  test("a folder whose parent is gone, or that is inside itself, is kept at the top", async () => {
    legacy(folder("f1", "Lost", "nowhere"), folder("f2", "Loop", "f3", 1), folder("f3", "Back", "f2", 2));
    const server = account();
    const here = await open();
    expect(here.shown()).toHaveLength(3);
    expect(server.kept.get("f1")?.parent_id).toBeNull();
  });
});

const good = folder("f1", "A");
const damaged: unknown[] = [
  {},
  null,
  [null],
  [{ ...good, id: 4 }],
  [{ ...good, name: undefined }],
  [{ ...good, created_at: 5 }],
  [{ ...good, parent_id: 6 }],
  { folders: "f1", unsent: [], removed: [] },
  { folders: [good], unsent: 3, removed: [] },
  { folders: [good], unsent: [], removed: [7] },
];
test.each(["not json", ...damaged.map((value) => JSON.stringify(value))])(
  "an unreadable copy (%s) starts empty and takes the account's",
  async (stored) => {
    window.localStorage.setItem(KEY, stored);
    account(folder("f1", "Clients"));
    expect(loadFolderState(USER).folders).toEqual([]);
    expect((await open()).shown()).toEqual([["Clients", null]]);
  },
);

describe("the settings of a folder", () => {
  const notes = { instructions: "We act for Harborview.", knowledge_config_ids: ["k1"] };
  const saving = async (work: Promise<unknown>) => {
    let refusal = "";
    await act(async () => { await work.catch((error: Error) => { refusal = error.message; }); });
    await settle();
    return refusal;
  };

  test("are the account's, and stay in this browser across a reload", async () => {
    const server = account(folder("f1", "Clients"), folder("f2", "Harborview", "f1", 1));
    const here = await open();
    expect(await saving(here.folders().saveFolder("f2", { changes: { ...notes, name: "Harborview LLC" } }))).toBe("");
    expect(server.kept.get("f2")).toEqual({ ...folder("f2", "Harborview LLC", "f1", 1), ...notes });
    expect(here.folders().folders[1]).toMatchObject({ name: "Harborview LLC", ...notes });
    here.close();
    expect(loadFolderState(USER).folders[1]).toMatchObject(notes);
  });

  test("a refusal reaches the person, and nothing here changes", async () => {
    const server = account(folder("f1", "Clients"));
    const here = await open();
    server.state.online = false;
    expect(await saving(here.folders().saveFolder("f1", { changes: notes }))).toBe("No connection.");
    expect(here.folders().folders[0].instructions).toBeUndefined();
  });

  test("a folder made while offline reaches the account first, inside its parent", async () => {
    const server = account();
    const here = await open();
    server.state.online = false;
    act(() => here.folders().addFolder(folder("f1", "Clients", null, 1)));
    act(() => here.folders().addFolder(folder("f2", "Harborview", "f1", 2)));
    await settle();
    server.state.online = true;
    expect(await saving(here.folders().saveFolder("f2", { changes: notes }))).toBe("");
    expect(server.kept.get("f2")).toMatchObject({ ...notes, parent_id: "f1" });
    expect(loadFolderState(USER).unsent).toEqual([]);
  });

  test("notes changed in another window are never written over", async () => {
    const server = account({ ...folder("f1", "Clients"), instructions: "Old notes." });
    const here = await open();
    server.kept.set("f1", { ...folder("f1", "Clients"), instructions: "Newer notes." });
    const refusal = await saving(here.folders().saveFolder("f1", { changes: { instructions: "Mine." }, notesBefore: "Old notes." }));
    expect(refusal).toBe("The notes of this folder were changed in another window while this one was open. Copy your words, close this window without saving, and open it again.");
    expect(server.kept.get("f1")?.instructions).toBe("Newer notes.");
    expect(await saving(here.folders().saveFolder("f1", { changes: { name: "Our clients" } }))).toBe("");
    expect(server.kept.get("f1")).toMatchObject({ name: "Our clients", instructions: "Newer notes." });
  });

  test("a folder deleted in another window is not brought back", async () => {
    const server = account(folder("f1", "Clients"));
    const here = await open();
    server.kept.delete("f1");
    expect(await saving(here.folders().saveFolder("f1", { changes: notes }))).toBe(
      "This folder was deleted in another window, so nothing was saved. Copy your words if you need them.",
    );
    expect(server.kept.size).toBe(0);
  });

  test("a folder of this browser that joined the account's is saved under the account's", async () => {
    window.localStorage.setItem(KEY, JSON.stringify([folder("old", "clients")]));
    const server = account(folder("f1", "Clients"));
    const here = await open();
    expect(await saving(here.folders().saveFolder("old", { changes: notes }))).toBe("");
    expect([...server.kept.keys()]).toEqual(["f1"]);
    expect(server.kept.get("f1")).toMatchObject(notes);
  });

  test("a list read just before the save does not put the old notes back", async () => {
    const server = account(folder("f1", "Clients"));
    const here = await open();
    let release!: (folders: ChatFolder[]) => void;
    server.save.mockImplementationOnce(async (_user, item) => {
      vi.mocked(api.listChatFolders).mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
      window.dispatchEvent(new Event("online"));
      server.kept.set(item.id, item);
      return item;
    });
    await act(async () => {
      await here.folders().saveFolder("f1", { changes: notes });
      release([folder("f1", "Clients")]);
    });
    await settle();
    expect(here.folders().folders[0]).toMatchObject(notes);
  });

  test("a stored folder whose settings cannot be read is not used", async () => {
    window.localStorage.setItem(KEY, JSON.stringify([{ ...folder("f1", "Clients"), knowledge_config_ids: "k1" }]));
    expect(loadFolderState(USER).folders).toEqual([]);
    window.localStorage.setItem(KEY, JSON.stringify([{ ...folder("f1", "Clients"), instructions: 7 }]));
    expect(loadFolderState(USER).folders).toEqual([]);
    window.localStorage.setItem(KEY, JSON.stringify([{ ...folder("f1", "Clients"), ...notes }]));
    expect(loadFolderState(USER).folders).toHaveLength(1);
  });
});
