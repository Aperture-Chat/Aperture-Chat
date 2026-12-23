import { useCallback, useEffect, useRef, useState } from "react";
import { ChatRequestError, deleteChatFolder, listChatFolders, saveChatFolder, type ChatFolder } from "./api";
import type { FolderChanges } from "./folderSettings";

/**
 * A person's chat folders: the account's, the same in every browser.
 *
 * This browser keeps a copy, so the list is there at once and offline, and
 * remembers what the account has not confirmed yet. Folders made before they
 * belonged to the account were kept only here; they are brought over once, and
 * one that the account already has by the same name in the same place is used
 * instead of making a second.
 */
export type FolderState = {
  folders: ChatFolder[];
  /** Folders made here that the account has not confirmed. */
  unsent: string[];
  /** Folders deleted here that the account may still have. */
  removed: string[];
  /** Kept only in this browser until now: brought over without duplicates. */
  legacy: boolean;
  /** Folders of this browser that turned out to be ones the account already
   * had: a chat filed in the first belongs in the second. */
  joined: Record<string, string>;
};

const NO_FOLDERS: FolderState = { folders: [], unsent: [], removed: [], legacy: false, joined: {} };
const CHECK_IN_INTERVAL_MS = 15_000;

export function folderStorageKey(userId: string) {
  return `aperture-chat-folders-${userId}`;
}

function isFolder(value: unknown): value is ChatFolder {
  const folder = value as ChatFolder | null;
  return (
    typeof folder?.id === "string" &&
    typeof folder.name === "string" &&
    typeof folder.created_at === "string" &&
    (folder.parent_id == null || typeof folder.parent_id === "string") &&
    hasReadableSettings(folder)
  );
}

/** Both are missing from a folder this browser stored before there were any. */
function hasReadableSettings({ instructions, knowledge_config_ids: ids }: ChatFolder): boolean {
  return ["undefined", "string"].includes(typeof instructions) && (ids === undefined || isStrings(ids));
}

function isStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

export function loadFolderState(userId: string): FolderState {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(folderStorageKey(userId)) ?? "null");
    if (Array.isArray(parsed)) return fromBeforeTheAccount(parsed);
    return isFolderState(parsed) ? { ...NO_FOLDERS, ...parsed } : NO_FOLDERS;
  } catch {
    return NO_FOLDERS;
  }
}

/** The plain list this browser kept when it was the only place folders were. */
function fromBeforeTheAccount(folders: unknown[]): FolderState {
  if (!folders.every(isFolder)) return NO_FOLDERS;
  return { ...NO_FOLDERS, folders, unsent: folders.map((folder) => folder.id), legacy: folders.length > 0 };
}

function isFolderState(value: unknown): value is FolderState {
  const state = value as FolderState | null;
  return Array.isArray(state?.folders) && state.folders.every(isFolder) && isStrings(state.unsent) && isStrings(state.removed);
}

function storeFolderState(userId: string, state: FolderState) {
  try {
    window.localStorage.setItem(folderStorageKey(userId), JSON.stringify(state));
  } catch {
    // The account holds the folders; this copy only makes them quicker to show.
  }
}

/** Each folder after the one it is inside, as the account needs them. */
function parentsFirst(folders: ChatFolder[]): ChatFolder[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const placed = new Set<string>();
  const place = (folder: ChatFolder): ChatFolder[] => {
    if (placed.has(folder.id)) return [];
    placed.add(folder.id);
    const parent = folder.parent_id ? byId.get(folder.parent_id) : undefined;
    return [...(parent ? place(parent) : []), folder];
  };
  return folders.flatMap(place);
}

const byAge = (a: ChatFolder, b: ChatFolder) => a.created_at.localeCompare(b.created_at);
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export type FolderSync = {
  /** The account's folders, with the ones brought over. */
  account: ChatFolder[];
  /** Folders the account now has, by the id they had here. */
  sent: Map<string, string>;
  /** Deleted folders the account no longer has. */
  gone: string[];
};

/** Sends what is waiting to the account and reads back what it has. Fails as
 * a whole only when the list cannot be read; anything else waits its turn. */
export async function syncFolders(userId: string, state: FolderState): Promise<FolderSync> {
  let account = await listChatFolders(userId);
  const gone: string[] = [];
  for (const id of state.removed) {
    if (await isRemoved(userId, id, account)) gone.push(id);
  }
  account = account.filter((folder) => !gone.includes(folder.id));
  const sent = new Map<string, string>();
  const waiting = parentsFirst(state.folders).filter((folder) => state.unsent.includes(folder.id));
  for (const folder of waiting) {
    const placed = { ...folder, parent_id: parentOnAccount(folder, sent, account) };
    const twin = state.legacy ? twinOf(placed, account) : undefined;
    const saved = twin ?? (await saveChatFolder(userId, placed).catch(() => null));
    if (!saved) continue;
    sent.set(folder.id, saved.id);
    account = [...account.filter((item) => item.id !== saved.id), saved];
  }
  return { account: account.sort(byAge), sent, gone };
}

/** The id its parent has on the account. A parent the account does not have
 * leaves the folder at the top. */
function parentOnAccount(folder: ChatFolder, sent: Map<string, string>, account: ChatFolder[]): string | null {
  const parentId = sent.get(folder.parent_id ?? "") ?? folder.parent_id;
  return account.some((item) => item.id === parentId) ? (parentId ?? null) : null;
}

/** The account's folder of the same name in the same place. */
function twinOf(folder: ChatFolder, account: ChatFolder[]): ChatFolder | undefined {
  return account.find((item) => sameName(item.name, folder.name) && (item.parent_id ?? null) === (folder.parent_id ?? null));
}

async function isRemoved(userId: string, id: string, account: ChatFolder[]): Promise<boolean> {
  if (!account.some((folder) => folder.id === id)) return true;
  try {
    await deleteChatFolder(userId, id);
    return true;
  } catch (error) {
    return error instanceof ChatRequestError && error.status === 404;
  }
}

/** What the browser holds after a sync, with what was changed here meanwhile. */
export function afterSync(current: FolderState, { account, sent, gone }: FolderSync): FolderState {
  const removed = current.removed.filter((id) => !gone.includes(id));
  const unsent = current.unsent.filter((id) => !sent.has(id));
  const accountIds = new Set(account.map((folder) => folder.id));
  const waiting = current.folders
    .filter((folder) => unsent.includes(folder.id) && !accountIds.has(folder.id))
    .map((folder) => ({ ...folder, parent_id: folder.parent_id ? (sent.get(folder.parent_id) ?? folder.parent_id) : null }));
  return {
    folders: [...account.filter((folder) => !removed.includes(folder.id)), ...waiting].sort(byAge),
    unsent,
    removed,
    legacy: current.legacy && unsent.length > 0,
    joined: { ...current.joined, ...Object.fromEntries([...sent].filter(([id, accountId]) => id !== accountId)) },
  };
}

const DELETED_ELSEWHERE = "This folder was deleted in another window, so nothing was saved. Copy your words if you need them.";
const CHANGED_ELSEWHERE =
  "The notes of this folder were changed in another window while this one was open. Copy your words, close this window without saving, and open it again.";

export type FolderEdit = {
  changes: FolderChanges;
  /** The notes as they were when the person began to change them. */
  notesBefore?: string;
};

/** Puts a person's changes on the folder as the account has it now. Refuses
 * when that would bring back a deleted folder, or write over notes the person
 * has not seen. */
function withEdit(folder: ChatFolder | undefined, { changes, notesBefore }: FolderEdit): ChatFolder {
  if (!folder) throw new Error(DELETED_ELSEWHERE);
  if (changes.instructions !== undefined && (notesBefore ?? "") !== (folder.instructions ?? "")) throw new Error(CHANGED_ELSEWHERE);
  return { ...folder, ...changes };
}

/** The person's folders, kept with their account. */
export function useChatFolders(userId: string) {
  const [state, setState] = useState<FolderState>(() => loadFolderState(userId));
  const stateRef = useRef(state);
  const running = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  const lastSync = useRef(0);

  const update = useCallback((next: FolderState) => {
    stateRef.current = next;
    storeFolderState(userId, next);
    setState(next);
  }, [userId]);

  const sync = useCallback((): Promise<void> => {
    again.current = running.current !== null;
    running.current ??= (async () => {
      do {
        again.current = false;
        lastSync.current = Date.now();
        try {
          const outcome = await syncFolders(userId, stateRef.current);
          update(afterSync(stateRef.current, outcome));
        } catch {
          // No answer: the browser's copy stays, and the next look tries again.
        }
      } while (again.current);
      running.current = null;
    })();
    return running.current;
  }, [update, userId]);

  useEffect(() => {
    void sync();
    const whenLookedAt = () => {
      if (document.visibilityState === "visible" && Date.now() - lastSync.current > CHECK_IN_INTERVAL_MS) void sync();
    };
    const whenOnline = () => void sync();
    window.addEventListener("focus", whenLookedAt);
    window.addEventListener("online", whenOnline);
    return () => {
      window.removeEventListener("focus", whenLookedAt);
      window.removeEventListener("online", whenOnline);
    };
  }, [sync]);

  const addFolder = useCallback((folder: ChatFolder) => {
    const current = stateRef.current;
    update({ ...current, folders: [...current.folders, folder], unsent: [...current.unsent, folder.id] });
    void sync();
  }, [sync, update]);

  const removeFolders = useCallback((ids: ReadonlySet<string>) => {
    const current = stateRef.current;
    update({
      ...current,
      folders: current.folders.filter((folder) => !ids.has(folder.id)),
      unsent: current.unsent.filter((id) => !ids.has(id)),
      removed: [...new Set([...current.removed, ...ids])],
    });
    void sync();
  }, [sync, update]);

  /** Saves the settings of a folder, or throws what stopped it, in words. */
  const saveFolder = useCallback(async (id: string, edit: FolderEdit): Promise<ChatFolder> => {
    // What waits goes first: this folder may not be on the account yet.
    await sync();
    const accountId = stateRef.current.joined[id] ?? id;
    const edited = withEdit(stateRef.current.folders.find((folder) => folder.id === accountId), edit);
    const saved = await saveChatFolder(userId, edited);
    const current = stateRef.current;
    update({ ...current, folders: current.folders.map((folder) => (folder.id === saved.id ? saved : folder)) });
    // A list the account sent just before this save still has the old notes.
    void sync();
    return saved;
  }, [sync, update, userId]);

  return { folders: state.folders, joined: state.joined, addFolder, removeFolders, saveFolder, refresh: sync };
}
