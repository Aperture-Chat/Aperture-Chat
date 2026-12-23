import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import type { DraftEventStreamOptions, DraftLiveEvent, DraftLiveResponse, DraftSharing } from "../lib/api/draftCollab";

// A collaborator's window after the owner stops sharing a draft, or deletes
// it. From then on nothing may be sent toward that draft, and the screen must
// say so where a sighted person looks. Only the network edges of draftCollab
// are faked; every write through them, and through fetch, is counted.
vi.mock("../lib/api/draftCollab", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api/draftCollab")>();
  return {
    ...actual,
    getDraftSharing: vi.fn(),
    putDraftSharing: vi.fn(),
    getDraftLive: vi.fn(),
    putDraftLive: vi.fn(),
    saveDraftLiveVersion: vi.fn(),
    putDraftPresence: vi.fn(),
    followDraftEvents: vi.fn(),
    listDraftVersions: vi.fn(),
  };
});

import * as collab from "../lib/api/draftCollab";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";

const DRAFT_ID = "shared-doc-1";
const CONTENT = "<p>Shared paragraph.</p>";
const REVOKED =
  "This draft is no longer shared with you. You can still view the last copy here, but changes can no longer be saved.";
const DELETED =
  "The owner deleted this shared draft. You can still view the last copy here, but changes can no longer be saved.";

function snapshot() {
  const now = "2026-11-03T12:00:00Z";
  return {
    document: {
      id: DRAFT_ID, tenant_id: "tenant-example", owner_user_id: "user-bea", matter_id: null,
      title: "Lease summary", current_revision: 1, created_at: now, updated_at: now, kind: "document",
    },
    revision: {
      draft_id: DRAFT_ID, tenant_id: "tenant-example", owner_user_id: "user-bea", revision: 1,
      title: "Lease summary", content: CONTENT, content_sha256: "0".repeat(64), sanitizer_version: "v1", created_at: now,
    },
  };
}

const json = (payload: unknown, status = 200) =>
  new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });

let stream: DraftEventStreamOptions | null;
let clientId = "";
let draftWrites: string[];

function liveResponse(): DraftLiveResponse {
  return {
    live: {
      draft_id: DRAFT_ID, kind: "document", seq: 1, current_revision: 1, title: "Lease summary",
      content: CONTENT, content_sha256: "1", updated_at: "2026-11-03T12:00:00Z",
      updated_by_user_id: null, updated_by_client: null,
    },
    role: "collaborator",
    updated_by_name: null,
  };
}

beforeEach(() => {
  window.localStorage.clear();
  stream = null;
  draftWrites = [];
  const sharing: DraftSharing = {
    draft_id: DRAFT_ID,
    owner: { id: "user-bea", display_name: "Bea Lane", email: "bea@example.test" },
    role: "collaborator", can_manage: false, matter_bound: false, groups: [],
    people: [{ id: "user-admin", display_name: "Alex Morgan", email: "alex@example.test" }],
  };
  vi.mocked(collab.getDraftSharing).mockResolvedValue(sharing);
  vi.mocked(collab.getDraftLive).mockImplementation(async () => liveResponse());
  vi.mocked(collab.listDraftVersions).mockResolvedValue([]);
  vi.mocked(collab.putDraftPresence).mockResolvedValue(undefined as never);
  vi.mocked(collab.putDraftLive).mockImplementation(async () => {
    draftWrites.push("live save");
    return { kind: "saved", response: liveResponse() };
  });
  vi.mocked(collab.saveDraftLiveVersion).mockImplementation(async () => {
    draftWrites.push("version save");
    return snapshot() as never;
  });
  vi.mocked(collab.putDraftSharing).mockImplementation(async () => {
    draftWrites.push("sharing change");
    return sharing;
  });
  vi.mocked(collab.followDraftEvents).mockImplementation((_user, _draft, id, options) => {
    clientId = id;
    stream = options;
    return new Promise<void>((resolve) => options.signal?.addEventListener("abort", () => resolve()));
  });
  (globalThis.fetch as unknown as { mockImplementation: (f: typeof fetch) => void }).mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    if (/\/api\/drafts/.test(url) && method !== "GET") draftWrites.push(`${method} ${new URL(url, "http://app.test").pathname}`);
    if (url.endsWith(`/api/drafts/${DRAFT_ID}`) && method === "GET") return json(snapshot());
    if (/\/api\/drafts(\?.*)?$/.test(url) && method === "GET") return json([]);
    return json({ error: "offline" }, 503);
  });
});

afterEach(() => vi.restoreAllMocks());

function deliver(event: DraftLiveEvent) {
  act(() => stream?.onEvent(event));
}

async function openSharedDraftAsCollaborator() {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialServerDraftId={DRAFT_ID} />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Shared with you" })).toBeInTheDocument());
  await waitFor(() => expect(stream).not.toBeNull());
  deliver({ event: "hello", data: { client_id: clientId, role: "collaborator", seq: 1, current_revision: 1, participants: [] } });
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Document body" })).toHaveTextContent("Shared paragraph."));
}

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1800)); });
}

test.each([
  ["revoked", REVOKED],
  ["deleted", DELETED],
] as const)("after access is %s the screen says Not saved, and Share no longer says the draft is shared", async (state, sentence) => {
  await openSharedDraftAsCollaborator();

  deliver({ event: "access", data: { state } });

  const status = await screen.findByRole("status", { name: "Save status" });
  await waitFor(() => expect(status).toHaveTextContent("Not saved"));
  expect(status).toHaveTextContent(sentence);
  expect(within(status).queryByRole("button", { name: /retry|reload/i })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Shared with you/ })).not.toBeInTheDocument();
  const share = screen.getByRole("button", { name: "No longer shared" });
  expect(share).toHaveAttribute("data-tooltip", sentence);
});

test("after access is lost, typing, Share, and Save version send nothing toward the draft", async () => {
  await openSharedDraftAsCollaborator();
  deliver({ event: "access", data: { state: "revoked" } });
  await screen.findByRole("button", { name: "No longer shared" });
  draftWrites = [];

  // The last copy stays, and can still be edited in this window.
  const editor = screen.getByRole("textbox", { name: "Document body" });
  editor.innerHTML = "<p>Shared paragraph.</p><p>Typed after access was lost.</p>";
  fireEvent.input(editor);
  await settle();

  fireEvent.click(screen.getByRole("button", { name: "No longer shared" }));
  const dialog = screen.getByRole("dialog", { name: /Share/ });
  expect(dialog).toHaveTextContent(REVOKED);
  expect(dialog.textContent).not.toMatch(/shared this draft with you/i);
  expect(within(dialog).queryByText(/can open and edit this draft\.$/i)).not.toBeInTheDocument();
  expect(within(dialog).queryByRole("button", { name: /Save sharing/ })).not.toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));

  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await settle();

  expect(draftWrites).toEqual([]);
  expect(screen.getByRole("textbox", { name: "Document body" })).toHaveTextContent("Typed after access was lost.");
  expect(screen.getByRole("status", { name: "Save status" })).toHaveTextContent("Not saved");
});

test("a collaborator who still has access sees no change", async () => {
  await openSharedDraftAsCollaborator();

  expect(screen.getByRole("button", { name: "Shared with you" })).toHaveAttribute(
    "data-tooltip",
    "Bea Lane shared this draft with you",
  );
  expect(screen.getByRole("status", { name: "Save status" })).not.toHaveTextContent("Not saved");
  fireEvent.click(screen.getByRole("button", { name: "Shared with you" }));
  expect(screen.getByRole("dialog", { name: /Share/ })).toHaveTextContent("Bea Lane shared this draft with you.");
});
