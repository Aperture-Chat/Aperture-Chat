import { CHAT_FEEDBACK_STORAGE_KEY, loadChatFeedback } from "./chatFeedback";
import { folderStorageKey } from "./chatFolders";
import { chatsStorageKey } from "./chatStore";
import { clearComposerDrafts, forgetOtherPeople } from "./composerDrafts";
import { SCOPED_DRAFT_CACHE_KEY_PREFIX, type DraftCacheScope } from "./draftServerSync";
import type { ChatThread } from "./types";
import { summarizeUnsyncedWork } from "../components/UnsyncedWorkBadge";

/**
 * What this browser keeps of a person's work, and taking it away again.
 *
 * Chats, drafts, and folders are copied here so they open at once and survive
 * a lost connection. The account has them, so the copies go when the person
 * signs out, and when someone else signs in. Settings (theme, default model,
 * panel sizes) hold nobody's words and stay.
 */

const CHATS_PREFIX = chatsStorageKey("");
const FOLDERS_PREFIX = folderStorageKey("");
const DRAFTS_PREFIX = `${SCOPED_DRAFT_CACHE_KEY_PREFIX}:`;
const SEARCHES_PREFIX = "aperture-palette-recent:";
/** One report being written in this tab, and by whom. */
const REPORT_DRAFT_KEY = "aperture.issue-report-draft";
const TAB_PERSON_KEY = "aperture-tab-person";

/** Whose content a stored entry is; null for a setting. */
function ownerOf(key: string): string | null {
  for (const prefix of [CHATS_PREFIX, FOLDERS_PREFIX]) {
    if (key.startsWith(prefix)) return key.slice(prefix.length);
  }
  if (key.startsWith(SEARCHES_PREFIX)) return decodeURIComponent(key.slice(SEARCHES_PREFIX.length));
  // The person comes last, after the organization.
  if (key.startsWith(DRAFTS_PREFIX)) return decodeURIComponent(key.split(":").at(-1) ?? "");
  return null;
}

function forget(isForgotten: (userId: string) => boolean) {
  try {
    for (const storage of [window.localStorage, window.sessionStorage]) {
      const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index) ?? "");
      for (const key of keys) {
        const owner = ownerOf(key);
        if (owner !== null && isForgotten(owner)) storage.removeItem(key);
      }
    }
    // A rating is kept so its reply still shows it; the words around it go.
    const ratings = loadChatFeedback();
    if (ratings.some((rating) => isForgotten(rating.user_id))) {
      const kept = ratings.map((rating) =>
        isForgotten(rating.user_id) ? { ...rating, thread_title: "Rated reply", message_preview: "Rated reply" } : rating,
      );
      window.localStorage.setItem(CHAT_FEEDBACK_STORAGE_KEY, JSON.stringify(kept));
    }
  } catch {
    // Storage that cannot be read holds nothing to take away.
  }
}

/** Takes a person's work off this browser. Call it when they sign out. */
export function forgetAccountContent(userId: string) {
  forget((owner) => owner === userId);
  clearComposerDrafts(userId);
  forgetReport();
}

function forgetReport() {
  try {
    window.sessionStorage.removeItem(REPORT_DRAFT_KEY);
  } catch {
    // Nothing is stored where nothing can be read.
  }
}

/** Takes everyone else's work off this browser. Call it when someone signs in. */
export function forgetOtherAccounts(userId: string) {
  forget((owner) => owner !== userId);
  forgetOtherPeople(userId);
  try {
    const last = window.sessionStorage.getItem(TAB_PERSON_KEY);
    if (last !== null && last !== userId) forgetReport();
    window.sessionStorage.setItem(TAB_PERSON_KEY, userId);
  } catch {
    // Nothing is stored where nothing can be read.
  }
}

/** The work that exists only in this browser, in words; null when there is none. */
export function unsentWork(threads: ChatThread[], scope: DraftCacheScope): string | null {
  const { threads: chats, drafts } = summarizeUnsyncedWork({ threads }, scope);
  const parts = [counted(chats.length, "chat"), counted(drafts.length, "draft")].filter((part) => part !== null);
  return parts.length > 0 ? parts.join(" and ") : null;
}

function counted(count: number, name: string): string | null {
  if (count === 0) return null;
  return `${count} ${name}${count === 1 ? "" : "s"}`;
}
