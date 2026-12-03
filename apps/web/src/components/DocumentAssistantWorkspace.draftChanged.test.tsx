import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { sampleData } from "../data/sampleData";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";

// A new draft replaces the document it started from, and only that one. When
// the document changed while the assistant wrote, the person is told that,
// not that the request failed.

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("aperture-ask-when-unclear-user-admin", "off");
});

test("a new draft refused because the document changed says so", async () => {
  let answer!: () => void;
  const answered = new Promise<void>((resolve) => (answer = resolve));
  let asked = 0;
  const fetchMock = globalThis.fetch as unknown as { mockImplementation: (implementation: typeof fetch) => void };
  fetchMock.mockImplementation(async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith("/api/chat/complete")) {
      asked += 1;
      await answered;
      return json({ choices: [{ message: { role: "assistant", content: "# Fresh memo\n\nThe tide tables." } }], citations: [] });
    }
    return json({ error: "offline" }, 503);
  });
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{ id: "reply-1", title: "Harbor memo", sourceLabel: "transferred chat", createdAt: "7:11 PM", content: "# Harbor memo\n\nThe light at dawn." }}
    />,
  );
  fireEvent.change(screen.getByLabelText("Ask the document assistant"), { target: { value: "Write a fresh memo about the tide tables." } });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));
  await waitFor(() => expect(asked).toBe(1));

  // A co-editor's change arrives while the assistant writes.
  const body = screen.getByRole("textbox", { name: "Document body" });
  body.querySelector("p")?.append(" A change made meanwhile.");
  fireEvent.input(body);
  await act(async () => answer());

  await waitFor(() =>
    expect(screen.getAllByText(/The document changed while the assistant was working, so the new draft was not substituted\./).length).toBeGreaterThan(0),
  );
  expect(screen.queryByText(/request failed before a draft was returned/)).toBeNull();
  // The document the person had is still there.
  expect(screen.getByRole("textbox", { name: "Document body" })).toHaveTextContent("The light at dawn.");
});

test("a new draft that fails leaves the document the person had on the page", async () => {
  const fetchMock = globalThis.fetch as unknown as { mockImplementation: (implementation: typeof fetch) => void };
  fetchMock.mockImplementation(async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    return url.endsWith("/api/chat/complete") ? json({ error: "The model is not available." }, 500) : json({ error: "offline" }, 503);
  });
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{ id: "reply-1", title: "Harbor memo", sourceLabel: "transferred chat", createdAt: "7:11 PM", content: "# Harbor memo\n\nThe light at dawn." }}
    />,
  );
  fireEvent.change(screen.getByLabelText("Ask the document assistant"), { target: { value: "Write a fresh memo about the tide tables." } });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

  await waitFor(() => expect(screen.getAllByText(/could not complete/).length).toBeGreaterThan(0));
  expect(screen.getByRole("textbox", { name: "Document body" })).toHaveTextContent("The light at dawn.");
  expect(screen.queryByText(/Draft run needs attention/)).toBeNull();
});
