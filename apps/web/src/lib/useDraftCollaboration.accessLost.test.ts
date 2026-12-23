import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { DraftEventStreamOptions, DraftSharing } from "./api/draftCollab";

// Once the owner stops sharing a draft (or deletes it), this window may send
// nothing more toward it. Only the network edges are faked.
vi.mock("./api/draftCollab", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api/draftCollab")>();
  return {
    ...actual,
    getDraftSharing: vi.fn(),
    putDraftSharing: vi.fn(),
    getDraftLive: vi.fn(),
    putDraftLive: vi.fn(),
    saveDraftLiveVersion: vi.fn(),
    putDraftPresence: vi.fn(),
    followDraftEvents: vi.fn(),
  };
});

import * as api from "./api/draftCollab";
import { useDraftCollaboration } from "./useDraftCollaboration";

const DRAFT_ID = "shared-doc-1";
const SHARING: DraftSharing = {
  draft_id: DRAFT_ID,
  owner: { id: "user-bea", display_name: "Bea Lane", email: "bea@example.test" },
  role: "collaborator", can_manage: false, matter_bound: false, groups: [], people: [],
};
let stream: DraftEventStreamOptions | null;

beforeEach(() => {
  stream = null;
  vi.mocked(api.getDraftSharing).mockResolvedValue(SHARING);
  vi.mocked(api.getDraftLive).mockResolvedValue({
    live: {
      draft_id: DRAFT_ID, kind: "document", seq: 1, current_revision: 1, title: "Lease", content: "<p>Text</p>",
      content_sha256: "1", updated_at: "2026-11-03T12:00:00Z", updated_by_user_id: null, updated_by_client: null,
    },
    role: "collaborator",
    updated_by_name: null,
  });
  vi.mocked(api.putDraftPresence).mockResolvedValue(undefined as never);
  vi.mocked(api.saveDraftLiveVersion).mockResolvedValue({ document: { id: DRAFT_ID, current_revision: 2 } } as never);
  vi.mocked(api.putDraftSharing).mockResolvedValue(SHARING);
  vi.mocked(api.followDraftEvents).mockImplementation((_user, _draft, _client, options) => {
    stream = options;
    return new Promise<void>((resolve) => options.signal?.addEventListener("abort", () => resolve()));
  });
});

afterEach(() => vi.restoreAllMocks());

async function sharedDraft() {
  const adapter = {
    current: {
      showing: () => ({ id: DRAFT_ID, kind: "document" as const }),
      read: () => ({ title: "Lease", content: "<p>Text</p>" }),
      openedFrom: async () => ({ title: "Lease", content: "<p>Text</p>" }),
      normalize: (value: string) => value,
      apply: () => undefined,
    },
  };
  const hook = renderHook(() =>
    useDraftCollaboration({ userId: "user-admin", target: { id: DRAFT_ID, kind: "document" }, adapter }),
  );
  await waitFor(() => expect(hook.result.current.live).toBe(true));
  await waitFor(() => expect(stream).not.toBeNull());
  return hook;
}

test("while access holds, a version save and a sharing change are sent", async () => {
  const hook = await sharedDraft();

  await act(async () => { await hook.result.current.saveVersion(); });
  await act(async () => { await hook.result.current.updateSharing({ group_ids: [], user_ids: [] }); });

  expect(api.saveDraftLiveVersion).toHaveBeenCalledTimes(1);
  expect(api.putDraftSharing).toHaveBeenCalledTimes(1);
});

test.each([
  ["revoked", "This draft is no longer shared with you. You can still view the last copy here, but changes can no longer be saved."],
  ["deleted", "The owner deleted this shared draft. You can still view the last copy here, but changes can no longer be saved."],
] as const)("after access is %s, a version save and a sharing change are refused here and never sent", async (state, sentence) => {
  const hook = await sharedDraft();

  act(() => stream?.onEvent({ event: "access", data: { state } }));
  await waitFor(() => expect(hook.result.current.accessLost).toBe(state));

  expect(hook.result.current.live).toBe(false);
  await expect(hook.result.current.saveVersion()).rejects.toThrow(sentence);
  await expect(hook.result.current.updateSharing({ group_ids: [], user_ids: [] })).rejects.toThrow(sentence);
  expect(api.saveDraftLiveVersion).not.toHaveBeenCalled();
  expect(api.putDraftSharing).not.toHaveBeenCalled();
  expect(api.putDraftLive).not.toHaveBeenCalled();
});
