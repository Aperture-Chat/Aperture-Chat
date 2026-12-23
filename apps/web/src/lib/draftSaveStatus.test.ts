import { expect, test } from "vitest";
import {
  draftAccessLostMessage,
  draftSaveStatus,
  type DraftLiveSaveState,
  type DraftServerSaveState,
} from "./draftSaveStatus";

test("an account copy that is behind keeps its warning and action while the user keeps editing", () => {
  expect(draftSaveStatus(true, { kind: "local-only", message: "Server save failed (offline)." })).toEqual({
    tone: "local-only",
    label: "Local only",
    detail: "Server save failed (offline).",
    action: { kind: "retry" },
  });
  expect(draftSaveStatus(true, { kind: "not-stored", message: "Browser storage is full." })).toMatchObject({
    tone: "not-stored",
    label: "Not saved",
    action: { kind: "retry" },
  });
  expect(draftSaveStatus(true, { kind: "conflict", serverId: "draft-7", message: "Changed elsewhere." })).toMatchObject({
    tone: "conflict",
    label: "Draft changed elsewhere",
    action: { kind: "reload", serverId: "draft-7" },
  });
});

test("unsaved edits read Editing even while an earlier version is still saving", () => {
  expect(draftSaveStatus(true, { kind: "saving" })).toMatchObject({ tone: "editing", label: "Editing", action: null });
  expect(draftSaveStatus(false, { kind: "saving" })).toMatchObject({ tone: "saving", label: "Saving…", action: null });
});

test("Saved names the account revision only when the server confirmed one", () => {
  expect(draftSaveStatus(false, { kind: "saved", revision: 4 })).toEqual({
    tone: "saved",
    label: "Saved",
    detail: "Saved to your account (revision 4).",
    action: null,
  });
  expect(draftSaveStatus(false, { kind: "idle" })).toMatchObject({ label: "Saved", detail: "Current version is saved." });
});

test("a shared draft reports its autosave, not the version it last saved", () => {
  expect(draftSaveStatus(true, { kind: "idle" }, { kind: "saving" })).toMatchObject({ tone: "saving", label: "Saving…" });
  expect(draftSaveStatus(true, { kind: "idle" }, { kind: "synced", seq: 4 })).toEqual({
    tone: "saved",
    label: "Saved",
    detail: "Every change is saved to your account for everyone sharing this draft. Save a version to mark a point you can go back to.",
    action: null,
  });
  expect(draftSaveStatus(false, { kind: "idle" }, { kind: "offline", message: "Could not reach the API.", retryInMs: 4000 })).toEqual({
    tone: "local-only",
    label: "Not saved yet",
    detail: "Could not reach the API. Your changes are kept here and will retry in 4 seconds.",
    action: { kind: "retry-live" },
  });
});

test("a version save that failed still outranks a shared draft's autosave", () => {
  expect(draftSaveStatus(false, { kind: "local-only", message: "Version save failed." }, { kind: "synced", seq: 2 })).toMatchObject({
    tone: "local-only",
    label: "Local only",
  });
});

test("a shared draft the server refused to save says why and offers Retry", () => {
  const message = "This draft is too large to save.";
  expect(draftSaveStatus(true, { kind: "idle" }, { kind: "refused", message })).toEqual({
    tone: "not-stored",
    label: "Not saved",
    detail: `${message} Your changes are kept in this window.`,
    action: { kind: "retry-live" },
  });
});

const SERVER_STATES: DraftServerSaveState[] = [
  { kind: "idle" },
  { kind: "saving" },
  { kind: "saved", revision: 3 },
  { kind: "local-only", message: "Kept on this device." },
  { kind: "not-stored", message: "Browser storage is full." },
  { kind: "conflict", serverId: "draft-7", message: "Changed elsewhere." },
];
const LIVE_STATES: Array<DraftLiveSaveState | null> = [
  null,
  { kind: "synced", seq: 2 },
  { kind: "saving" },
  { kind: "offline", message: "Offline.", retryInMs: 4000 },
  { kind: "refused", message: "Refused." },
];

test("lost access outranks every other state: Not saved, with the reason, and nothing to retry", () => {
  for (const cause of ["revoked", "deleted"] as const) {
    for (const server of SERVER_STATES) {
      for (const live of LIVE_STATES) {
        for (const unsaved of [true, false]) {
          expect(draftSaveStatus(unsaved, server, live, cause)).toEqual({
            tone: "not-stored",
            label: "Not saved",
            detail: draftAccessLostMessage(cause),
            action: null,
          });
        }
      }
    }
  }
});

test("with access intact every state reads as it did", () => {
  for (const server of SERVER_STATES) {
    for (const live of LIVE_STATES) {
      for (const unsaved of [true, false]) {
        expect(draftSaveStatus(unsaved, server, live, null)).toEqual(draftSaveStatus(unsaved, server, live));
      }
    }
  }
});

test("each cause of lost access has its own sentence", () => {
  expect(draftAccessLostMessage("deleted")).toBe(
    "The owner deleted this shared draft. You can still view the last copy here, but changes can no longer be saved.",
  );
  expect(draftAccessLostMessage("revoked")).toBe(
    "This draft is no longer shared with you. You can still view the last copy here, but changes can no longer be saved.",
  );
});
