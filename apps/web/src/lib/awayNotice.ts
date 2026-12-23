import { useEffect, useRef } from "react";
import type { ChatThread } from "./types";

/**
 * Tells someone who has turned to other work that an answer they are waiting
 * for has come: a count in the browser tab, and an alert if they asked for
 * them. The words never say which chat, since an alert can show on a locked
 * screen and a chat's name can be confidential.
 */

const COUNT = /^\(\d+\) /;
const settingKey = (userId: string) => `aperture-reply-alerts:${userId}`;

let waiting = 0;

const isLooking = () => !document.hidden && document.hasFocus();

function showCount() {
  const title = document.title.replace(COUNT, "");
  document.title = waiting ? `(${waiting}) ${title}` : title;
}

function welcomeBack() {
  if (!isLooking()) return;
  waiting = 0;
  showCount();
  window.removeEventListener("focus", welcomeBack);
  document.removeEventListener("visibilitychange", welcomeBack);
}

export type ReplyAlertState = "on" | "off" | "blocked" | "unavailable";

/** Whether this browser shows this person alerts, and if not, why. */
export function replyAlertState(userId: string): ReplyAlertState {
  // Android browsers have the name but only a background worker may use it.
  if (typeof Notification === "undefined" || /Android/i.test(navigator.userAgent)) return "unavailable";
  if (Notification.permission === "denied") return "blocked";
  return Notification.permission === "granted" && isWanted(userId) ? "on" : "off";
}

function isWanted(userId: string): boolean {
  try {
    return window.localStorage.getItem(settingKey(userId)) === "on";
  } catch {
    return false;
  }
}

/** Turns alerts on or off. Turning them on is what makes the browser ask. */
export async function setReplyAlerts(userId: string, on: boolean): Promise<ReplyAlertState> {
  if (on && replyAlertState(userId) === "off") await Notification.requestPermission();
  try {
    window.localStorage.setItem(settingKey(userId), on ? "on" : "off");
  } catch {
    // Without storage the choice cannot be kept, and the state says so.
  }
  return replyAlertState(userId);
}

export function tellIfAway(userId: string, words: string, onOpen: () => void) {
  if (isLooking()) return;
  waiting += 1;
  showCount();
  window.addEventListener("focus", welcomeBack);
  document.addEventListener("visibilitychange", welcomeBack);
  if (replyAlertState(userId) !== "on") return;
  try {
    const alert = new Notification(words, { icon: document.querySelector<HTMLLinkElement>('link[rel~="icon"]')?.href });
    alert.onclick = () => {
      window.focus();
      onOpen();
      alert.close();
    };
  } catch {
    // The count in the tab has said it already.
  }
}

/** The reply being written, which is always the last message. This runs on
 * every word that arrives, so it does not read the whole chat. */
function beingWritten(thread: ChatThread): string | undefined {
  const last = thread.messages.at(-1);
  return last?.role === "assistant" && last.status === "pending" ? last.id : undefined;
}

/** The chats whose reply was being written before and is not any more. */
export function finishedReplies(before: readonly ChatThread[], after: readonly ChatThread[]): string[] {
  const now = new Map(after.map((thread) => [thread.id, thread]));
  return before
    .filter((thread) => {
      const reply = beingWritten(thread);
      const current = reply && now.get(thread.id);
      return current && current.messages.some((message) => message.id === reply && message.status !== "pending");
    })
    .map((thread) => thread.id);
}

export function useReplyNotices(threads: readonly ChatThread[], userId: string | null, onOpenChat: (chatId: string) => void) {
  const before = useRef(threads);
  const open = useRef(onOpenChat);
  open.current = onOpenChat;
  useEffect(() => {
    const finished = finishedReplies(before.current, threads);
    before.current = threads;
    if (userId) finished.forEach((chatId) => tellIfAway(userId, "Your answer is ready.", () => open.current(chatId)));
  }, [threads, userId]);
}
