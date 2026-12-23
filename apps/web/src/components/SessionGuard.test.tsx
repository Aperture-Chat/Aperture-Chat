import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { apiRequest, setSessionToken } from "../lib/api/http";
import { SessionGuard } from "./SessionGuard";

/** The server's answer to each path; anything not named answers 200. */
function serverAnswers(answers: Record<string, { status: number; detail?: unknown }>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const path = new URL(String(input), "http://localhost").pathname;
    const answer = answers[path] ?? { status: 200, detail: "ok" };
    return new Response(JSON.stringify({ detail: answer.detail ?? "Sign in." }), { status: answer.status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const checks = (fetchMock: ReturnType<typeof serverAnswers>) =>
  fetchMock.mock.calls.filter(([input]) => String(input).endsWith("/api/me")).length;

/** One request made from somewhere in the workspace. */
async function request(path: string, times = 1) {
  let failure: Error | undefined;
  const once = () => apiRequest("user-jane", path).catch((error: Error) => { failure = error; });
  await act(async () => { await Promise.all(Array.from({ length: times }, once)); });
  return failure;
}

afterEach(() => {
  setSessionToken(null);
  vi.unstubAllGlobals();
});

test("an ended session asks the person to sign in again, once, whatever they were doing", async () => {
  const fetchMock = serverAnswers({ "/api/library": { status: 401 }, "/api/me": { status: 401 } });
  const onSignIn = vi.fn();
  render(<SessionGuard userId="user-jane" onSignIn={onSignIn} />);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  await request("/api/library", 2);
  const dialog = await screen.findByRole("dialog", { name: "Please sign in again" });
  await request("/api/library");
  expect(screen.getAllByRole("dialog")).toEqual([dialog]);
  expect(checks(fetchMock)).toBe(1);

  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect(onSignIn).toHaveBeenCalledOnce();
});

test("the only way on is to sign in: Escape leaves the message in place", async () => {
  serverAnswers({ "/api/library": { status: 401 }, "/api/me": { status: 401 } });
  render(<SessionGuard userId="user-jane" onSignIn={vi.fn()} />);
  await request("/api/library");
  await screen.findByRole("dialog");
  expect(screen.getByRole("button", { name: "Sign in" })).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});

test("a wrong current password is not mistaken for an ended session", async () => {
  const fetchMock = serverAnswers({ "/api/auth/password": { status: 401, detail: "Current password is incorrect." } });
  render(<SessionGuard userId="user-jane" onSignIn={vi.fn()} />);
  expect((await request("/api/auth/password"))?.message).toBe("Current password is incorrect.");
  await waitFor(() => expect(checks(fetchMock)).toBe(1));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("losing the connection is not mistaken for an ended session, and a later 401 is checked afresh", async () => {
  const fetchMock = serverAnswers({ "/api/library": { status: 401 }, "/api/me": { status: 401 } });
  const answer = fetchMock.getMockImplementation()!;
  let offline = true;
  fetchMock.mockImplementation(async (input, init) => {
    if (offline && String(input).endsWith("/api/me")) throw new TypeError("offline");
    return answer(input, init);
  });
  render(<SessionGuard userId="user-jane" onSignIn={vi.fn()} />);
  await request("/api/library");
  await waitFor(() => expect(checks(fetchMock)).toBe(1));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  offline = false;
  await request("/api/library");
  expect(await screen.findByRole("dialog", { name: "Please sign in again" })).toBeInTheDocument();
});

test("a temporary password still in force leads to choosing a new one, not to an ended session", async () => {
  const fetchMock = serverAnswers({
    "/api/library": {
      status: 403,
      detail: { code: "password_change_required", message: "Choose your own password to continue. You are signed in with a temporary one." },
    },
  });
  const onSignIn = vi.fn();
  render(<SessionGuard userId="user-jane" onSignIn={onSignIn} />);
  expect((await request("/api/library"))?.message).toBe(
    "Choose your own password to continue. You are signed in with a temporary one.",
  );
  expect(await screen.findByRole("dialog", { name: "Choose your own password" })).toBeInTheDocument();
  expect(checks(fetchMock)).toBe(0);
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect(onSignIn).toHaveBeenCalledOnce();
});

test("an ordinary refusal says nothing about the session", async () => {
  const fetchMock = serverAnswers({
    "/api/admin/users": { status: 403, detail: "Administrator access is required." },
    "/api/library": { status: 409, detail: { code: "conflict", missing: ["a"] } },
  });
  render(<SessionGuard userId="user-jane" onSignIn={vi.fn()} />);
  expect((await request("/api/admin/users"))?.message).toBe("Administrator access is required.");
  expect((await request("/api/library"))?.message).toBe('{"code":"conflict","missing":["a"]}');
  expect(checks(fetchMock)).toBe(0);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("nothing is watched once the workspace is gone", async () => {
  const fetchMock = serverAnswers({ "/api/library": { status: 401 }, "/api/me": { status: 401 } });
  render(<SessionGuard userId="user-jane" onSignIn={vi.fn()} />).unmount();
  await request("/api/library");
  expect(checks(fetchMock)).toBe(0);
});

test("it steps aside for the question about unsaved edits, and asks again if they stay", async () => {
  serverAnswers({ "/api/library": { status: 401 }, "/api/me": { status: 401 } });
  // Sign-in waits for an answer about a draft; here the person keeps editing.
  render(<SessionGuard userId="user-jane" onSignIn={vi.fn()} />);
  await request("/api/library");
  fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  await request("/api/library");
  expect(await screen.findByRole("dialog", { name: "Please sign in again" })).toBeInTheDocument();
});
