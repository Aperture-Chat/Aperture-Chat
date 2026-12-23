import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { finishedReplies, replyAlertState, setReplyAlerts, tellIfAway, useReplyNotices } from "./awayNotice";
import type { ChatThread } from "./types";

type Status = "pending" | "ok" | "error";
const chat = (id: string, status: Status, reply = "reply-1") =>
  ({ id, title: "Harborview v. Main Street", messages: [{ id: "ask", role: "user" }, { id: reply, role: "assistant", status }] }) as unknown as ChatThread;

const shown: { title: string; options?: NotificationOptions; onclick: (() => void) | null; close: () => void }[] = [];
class FakeNotification {
  static permission: NotificationPermission = "granted";
  static requestPermission = vi.fn(async () => FakeNotification.permission);
  onclick: (() => void) | null = null;
  close = vi.fn();
  constructor(public title: string, public options?: NotificationOptions) {
    shown.push(this);
  }
}

let away = true;
const comeBack = () => {
  away = false;
  act(() => void window.dispatchEvent(new Event("focus")));
};

beforeEach(() => {
  away = true;
  shown.length = 0;
  FakeNotification.permission = "granted";
  FakeNotification.requestPermission.mockClear();
  vi.stubGlobal("Notification", FakeNotification);
  vi.spyOn(document, "hasFocus").mockImplementation(() => !away);
  window.localStorage.clear();
  document.title = "Aperture Chat";
});
afterEach(() => {
  comeBack();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("a reply counts as finished when the one that was being written is no longer waiting", () => {
  expect(finishedReplies([chat("a", "pending"), chat("b", "ok")], [chat("a", "ok"), chat("b", "ok")])).toEqual(["a"]);
  expect(finishedReplies([chat("a", "pending")], [chat("a", "error")])).toEqual(["a"]);
  expect(finishedReplies([chat("a", "pending")], [chat("a", "pending")])).toEqual([]);
  // Deleted meanwhile, or opened for the first time: nobody is waiting for it.
  expect(finishedReplies([chat("a", "pending")], [])).toEqual([]);
  expect(finishedReplies([], [chat("a", "ok")])).toEqual([]);
  const empty = { ...chat("a", "ok"), messages: [] };
  expect(finishedReplies([empty], [empty])).toEqual([]);
});

test("the tab counts what finished while the person was elsewhere, and clears when they come back", () => {
  const { rerender } = renderHook(({ threads }) => useReplyNotices(threads, "user-jane", vi.fn()), {
    initialProps: { threads: [chat("a", "pending"), chat("b", "pending")] },
  });
  rerender({ threads: [chat("a", "ok"), chat("b", "pending")] });
  expect(document.title).toBe("(1) Aperture Chat");
  rerender({ threads: [chat("a", "ok"), chat("b", "ok")] });
  expect(document.title).toBe("(2) Aperture Chat");
  comeBack();
  expect(document.title).toBe("Aperture Chat");
});

test("nothing is said to someone who is looking at the page", async () => {
  await setReplyAlerts("user-jane", true);
  away = false;
  tellIfAway("user-jane", "Your answer is ready.", vi.fn());
  expect(document.title).toBe("Aperture Chat");
  expect(shown).toHaveLength(0);
});

test("an alert appears only for someone who turned them on, and never names the chat", async () => {
  const open = vi.fn();
  const { rerender } = renderHook(({ threads }) => useReplyNotices(threads, "user-jane", open), {
    initialProps: { threads: [chat("a", "pending")] },
  });
  rerender({ threads: [chat("a", "ok")] });
  expect(shown).toHaveLength(0);

  expect(await setReplyAlerts("user-jane", true)).toBe("on");
  rerender({ threads: [chat("a", "pending", "reply-2")] });
  rerender({ threads: [chat("a", "ok", "reply-2")] });
  expect(shown).toHaveLength(1);
  expect(shown[0].title).toBe("Your answer is ready.");
  expect(JSON.stringify(shown[0].options ?? {})).not.toContain("Harborview");

  vi.spyOn(window, "focus").mockImplementation(() => undefined);
  shown[0].onclick?.();
  expect(window.focus).toHaveBeenCalled();
  expect(open).toHaveBeenCalledWith("a");
  expect(shown[0].close).toHaveBeenCalled();
});

test("the switch asks the browser once it is turned on, and says when the browser refuses", async () => {
  FakeNotification.permission = "default";
  FakeNotification.requestPermission.mockImplementationOnce(async () => (FakeNotification.permission = "denied"));
  expect(replyAlertState("user-jane")).toBe("off");
  expect(FakeNotification.requestPermission).not.toHaveBeenCalled();
  expect(await setReplyAlerts("user-jane", true)).toBe("blocked");
  expect(replyAlertState("user-jane")).toBe("blocked");
});

test("closing the browser's question leaves alerts off, and each person has their own switch", async () => {
  FakeNotification.permission = "default";
  expect(await setReplyAlerts("user-jane", true)).toBe("off");
  FakeNotification.permission = "granted";
  expect(await setReplyAlerts("user-jane", true)).toBe("on");
  expect(replyAlertState("user-casey")).toBe("off");
  expect(await setReplyAlerts("user-jane", false)).toBe("off");
});

test("turning alerts off asks the browser nothing", async () => {
  FakeNotification.permission = "default";
  expect(await setReplyAlerts("user-jane", false)).toBe("off");
  expect(FakeNotification.requestPermission).not.toHaveBeenCalled();
});

test("where the browser keeps nothing for a site, alerts stay off", async () => {
  vi.spyOn(window, "localStorage", "get").mockImplementation(() => { throw new DOMException("Refused", "SecurityError"); });
  expect(await setReplyAlerts("user-jane", true)).toBe("off");
});

test("a browser without alerts offers none and still counts in the tab", () => {
  vi.stubGlobal("Notification", undefined);
  expect(replyAlertState("user-jane")).toBe("unavailable");
  tellIfAway("user-jane", "Your answer is ready.", vi.fn());
  expect(document.title).toBe("(1) Aperture Chat");
});

test("a browser that refuses to show an alert does not stop the page", async () => {
  await setReplyAlerts("user-jane", true);
  vi.stubGlobal("Notification", Object.assign(function Refuses() { throw new TypeError("Illegal constructor"); }, { permission: "granted" }));
  expect(() => tellIfAway("user-jane", "Your answer is ready.", vi.fn())).not.toThrow();
});
