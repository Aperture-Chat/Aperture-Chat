import { afterEach, beforeEach, expect, test } from "vitest";
import { forgetAccountContent, forgetOtherAccounts, unsentWork } from "./accountStorage";
import { loadChatFeedback } from "./chatFeedback";
import { changeComposer, composerSlot } from "./composerDrafts";
import type { ChatThread } from "./types";

/* What one person's words leave behind on a shared computer. */

const JANE = "user-jane";
const CASEY = "user-casey";

const rating = (userId: string) => ({
  id: `feedback-${userId}`,
  thread_id: "t",
  thread_title: `Matter of ${userId}`,
  message_id: `m-${userId}`,
  rating: "positive",
  message_preview: `Advice for ${userId}`,
  model_id: "model",
  user_id: userId,
  user_name: userId,
  created_at: "2026-01-01T00:00:00Z",
});

function writeEverythingFor(userId: string) {
  localStorage.setItem(`aperture-chats-v2-${userId}`, `[chats of ${userId}]`);
  localStorage.setItem(`aperture-chat-folders-${userId}`, `[folders of ${userId}]`);
  localStorage.setItem(`aperture-drafts-cache-v2:tenant-a:${encodeURIComponent(userId)}`, `[drafts of ${userId}]`);
  localStorage.setItem(`aperture-drafts-cache-v2:tenant-b:${encodeURIComponent(userId)}`, `[more drafts of ${userId}]`);
  sessionStorage.setItem(`aperture-palette-recent:${encodeURIComponent(userId)}`, `[searches of ${userId}]`);
  changeComposer(composerSlot(userId, "chat-1"), () => ({ text: `typed by ${userId}` }));
  window.dispatchEvent(new Event("pagehide"));
}

const everything = () =>
  [localStorage, sessionStorage]
    .flatMap((storage) => Array.from({ length: storage.length }, (_, index) => storage.key(index)!).map((key) => `${key}=${storage.getItem(key)}`))
    .join("\n");

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  // Jane is at work in this tab.
  forgetOtherAccounts(JANE);
  writeEverythingFor(JANE);
  writeEverythingFor(CASEY);
  localStorage.setItem("aperture-chat-feedback-v1", JSON.stringify([rating(JANE), rating(CASEY)]));
  sessionStorage.setItem("aperture.issue-report-draft", "a report being written");
  localStorage.setItem(`aperture-default-model-${JANE}`, "model-a");
  localStorage.setItem("aperture-sidebar-width", "240");
});

afterEach(() => {
  forgetAccountContent(JANE);
  forgetAccountContent(CASEY);
});

test("signing out leaves none of the person's words, and keeps their settings and everyone else's work", () => {
  forgetAccountContent(JANE);
  const left = everything();
  for (const words of ["of user-jane", "typed by user-jane", "Advice for user-jane", "a report being written"]) {
    expect(left).not.toContain(words);
  }
  expect(left).toContain("chats of user-casey");
  expect(left).toContain("typed by user-casey");
  expect(left).toContain("aperture-default-model-user-jane=model-a");
  expect(left).toContain("aperture-sidebar-width=240");
  // The rating itself stays, so the reply still shows it at the next sign-in.
  expect(loadChatFeedback().map((item) => [item.message_id, item.rating])).toEqual([
    ["m-user-jane", "positive"],
    ["m-user-casey", "positive"],
  ]);
});

test("someone else signing in finds nothing of the last person's, and all of their own", () => {
  forgetOtherAccounts(CASEY);
  const left = everything();
  for (const words of ["of user-jane", "typed by user-jane", "Advice for user-jane", "a report being written"]) {
    expect(left).not.toContain(words);
  }
  expect(left).toContain("chats of user-casey");
  expect(left).toContain("more drafts of user-casey");
  expect(left).toContain("Advice for user-casey");
});

test("the same person signing in again finds everything where it was", () => {
  forgetAccountContent(CASEY);
  writeEverythingFor(JANE);
  sessionStorage.setItem("aperture.issue-report-draft", "a report being written");
  const before = everything();
  forgetOtherAccounts(JANE);
  expect(everything()).toBe(before);
  expect(before).toContain("a report being written");
});

test("a name that contains another person's name is not taken for them", () => {
  localStorage.setItem("aperture-chats-v2-other-user-casey", "[chats of someone]");
  forgetAccountContent(CASEY);
  expect(localStorage.getItem("aperture-chats-v2-other-user-casey")).toBe("[chats of someone]");
});

test("work that exists only here is counted: chats, and drafts of the open organization", () => {
  const scope = { tenantId: "tenant-a", userId: JANE };
  const draft = { id: "d1", title: "Memo", content: "Unsent", updatedAt: "2026-01-01T00:00:00Z" };
  localStorage.setItem(`aperture-drafts-cache-v2:tenant-a:${JANE}`, JSON.stringify([draft]));
  const chat = { id: "c1", title: "Lease", syncPending: true, messages: [{ id: "q1", role: "user", content: "Hi" }] } as ChatThread;
  expect(unsentWork([chat, { ...chat, id: "c2", syncPending: false }], scope)).toBe("1 chat and 1 draft");
  expect(unsentWork([chat, { ...chat, id: "c2" }], { ...scope, tenantId: "tenant-z" })).toBe("2 chats");
  localStorage.removeItem(`aperture-drafts-cache-v2:tenant-a:${JANE}`);
  expect(unsentWork([], scope)).toBeNull();
});
