import { useCallback, useEffect, useRef } from "react";
import { useConfirmDialog } from "../components/ConfirmDialog";
import { forgetAccountContent, forgetOtherAccounts, unsentWork } from "./accountStorage";
import { chatsStorageKey, type ChatStore } from "./chatStore";

/** How long signing out waits for the account to take what was not sent. */
const LAST_SEND_LIMIT_MS = 4_000;

type SignOutOptions = {
  /** Who is signed in on this page. */
  userId: string | null;
  /** True once the server has said who that is. */
  confirmed: boolean;
  tenantId: string;
  chat: Pick<ChatStore, "currentThreads" | "retryUnsyncedThreads" | "forgetChats">;
  /** Ends the session on this page. `notice` is shown on the sign-in screen. */
  endSession: (notice: string | null) => void;
  onNotice: (text: string | null) => void;
};

/**
 * Signing out, and what stays on the computer afterwards: nothing of the
 * person's work. What never reached the account is sent first; if it cannot
 * be, they are told and choose.
 */
export function useSignOut(options: SignOutOptions) {
  const { userId, confirmed } = options;
  const latest = useRef(options);
  latest.current = options;
  const leaving = useRef<string | null>(null);
  const { ask, confirmDialog } = useConfirmDialog();

  const unsent = useCallback(() => {
    const { userId: person, tenantId, chat } = latest.current;
    return person ? unsentWork(chat.currentThreads(), { tenantId, userId: person }) : null;
  }, []);

  const leave = useCallback(() => {
    leaving.current = latest.current.userId;
    latest.current.endSession(null);
  }, []);

  /** Ends the session at once, for a session that is already over. Work that
   * was never sent waits here for the same person. */
  const signOut = useCallback(() => {
    const left = unsent();
    if (!left) return leave();
    latest.current.endSession(`Not sent to your account yet: ${left}. Sign in again on this computer to send it.`);
  }, [leave, unsent]);

  /** The person asked to sign out. */
  const requestSignOut = useCallback(async () => {
    const send = () =>
      Promise.race([
        latest.current.chat.retryUnsyncedThreads(),
        new Promise((resolve) => window.setTimeout(resolve, LAST_SEND_LIMIT_MS)),
      ]);
    if (unsent()) {
      latest.current.onNotice("Sending what has not been sent yet, then signing you out.");
      await send();
      latest.current.onNotice(null);
    }
    const left = unsent();
    if (!left) return leave();
    ask({
      title: "Sign out before everything is sent?",
      children: (
        <>
          <p>Not sent to your account yet: {left}.</p>
          <p>Signing out takes your work off this computer. What was not sent would be lost for good.</p>
        </>
      ),
      alternative: {
        label: "Try sending again",
        busyLabel: "Sending…",
        onSelect: async () => {
          await send();
          const still = unsent();
          if (still) throw new Error(`It still could not be sent: ${still}. Check your connection, then try again.`);
          leave();
        },
      },
      confirmLabel: "Sign out anyway",
      busyLabel: "Signing out…",
      onConfirm: leave,
    });
  }, [ask, leave, unsent]);

  // After the workspace has closed, so nothing it writes on the way out stays.
  useEffect(() => {
    if (userId || !leaving.current) return;
    latest.current.chat.forgetChats();
    forgetAccountContent(leaving.current);
    leaving.current = null;
  }, [userId]);

  // Only once the server says who this is: an address or an expired session
  // must not clear anyone's work.
  useEffect(() => {
    if (userId && confirmed) forgetOtherAccounts(userId);
  }, [confirmed, userId]);

  // Only signing out takes a person's chats off this browser: another tab did.
  useEffect(() => {
    if (!userId) return;
    const follow = (event: StorageEvent) => {
      if (event.key === chatsStorageKey(userId) && event.newValue === null) signOut();
    };
    window.addEventListener("storage", follow);
    return () => window.removeEventListener("storage", follow);
  }, [signOut, userId]);

  return { signOut, requestSignOut, signOutQuestion: confirmDialog };
}
