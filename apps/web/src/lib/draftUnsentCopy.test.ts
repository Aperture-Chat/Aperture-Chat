import { expect, test } from "vitest";
import { asItsDraftsCopy, unsentCopyOf } from "./draftUnsentCopy";

const draft = { id: "draft-1", current_revision: 3 };
const waiting = { id: "own", title: "Lease", content: "<p>Typed.</p>", updatedAt: "2026-12-01T12:00:00Z", status: "complete", serverId: "draft-1", serverRevision: 3, serverSavePending: true };
const kept = { id: "copy", title: "Lease (unsaved copy)", content: "<p>Typed later.</p>", updatedAt: "2026-12-01T12:05:00Z", status: "complete", serverId: null, typedInto: { serverId: "draft-1", serverRevision: 3, title: "Lease" } };

test("the newest unsent words for the version the account still has are the ones to open", () => {
  expect(unsentCopyOf([waiting], draft)).toBe(waiting);
  expect(unsentCopyOf<typeof waiting | typeof kept>([waiting, kept], draft)).toBe(kept);
  expect(unsentCopyOf<typeof waiting | typeof kept>([kept, waiting], draft)).toBe(kept);
});

test.each([
  ["the account has moved on", { ...waiting, serverRevision: 2 }],
  ["the version it was typed into is not known", { ...waiting, serverRevision: null }],
  ["the account has these words", { ...waiting, serverSavePending: false }],
  ["it is of another draft", { ...waiting, serverId: "draft-2" }],
  ["it was archived", { ...waiting, archived: true }],
  ["the assistant is still writing it", { ...waiting, status: "running" }],
  ["it holds no words", { ...waiting, content: "" }],
  ["a kept copy is of an older version", { ...kept, typedInto: { ...kept.typedInto, serverRevision: 2 } }],
  ["a kept copy is of no account draft", { ...kept, typedInto: undefined }],
])("nothing is opened in the account's place when %s", (_, copy) => {
  expect(unsentCopyOf([copy], draft)).toBeNull();
});

test("a copy kept while leaving becomes the draft's own again, under its name and not yet saved", () => {
  expect(asItsDraftsCopy(kept)).toMatchObject({ id: "copy", title: "Lease", content: "<p>Typed later.</p>", serverId: "draft-1", serverRevision: 3, serverSavePending: true, typedInto: undefined });
});
