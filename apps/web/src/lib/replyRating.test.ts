import { expect, test } from "vitest";
import { SENT_TO_MODEL_KEY } from "./chatStore";
import { RATING_KEY_SEPARATOR, ratedMessageId, ratingTargetFor } from "./replyRating";
import type { ChatMessage } from "./types";

/*
 * The server reads the same key by the same rule (app/core/reply_rating.py and
 * tests/test_reply_rating_key.py), so the cases here and there are the same.
 */

function version(id: string, content: string, extra: Record<string, unknown> = {}) {
  return { id, label: `Version of ${id}`, content, status: "ok", ...extra };
}

function reply(metadata: Record<string, unknown> = {}, id = "msg-1"): ChatMessage {
  return { id, role: "assistant", content: "Shown text.", createdAt: "10:00 AM", status: "ok", metadata };
}

function twoVersions(position: unknown = 0, id = "msg-1"): ChatMessage {
  return reply(
    {
      responseVersions: [
        version("msg-1", "First answer.", { metadata: { [SENT_TO_MODEL_KEY]: "model-first" } }),
        version("version-2", "Second answer.", { metadata: { [SENT_TO_MODEL_KEY]: "model-second" } }),
      ],
      activeResponseVersionIndex: position,
    },
    id,
  );
}

test("the separator cannot occur in a generated id", () => {
  expect(RATING_KEY_SEPARATOR).toHaveLength(1);
  expect("abcdefghijklmnopqrstuvwxyz0123456789-").not.toContain(RATING_KEY_SEPARATOR);
});

test("the model entry has the name the server reads", () => {
  expect(SENT_TO_MODEL_KEY).toBe("sentToModelId");
});

test.each<[unknown, string, string]>([
  [0, "msg-1", "model-first"],
  [1, "msg-1@version-2", "model-second"],
  [7, "msg-1@version-2", "model-second"],
  [-3, "msg-1", "model-first"],
  [true, "msg-1", "model-first"],
  [false, "msg-1", "model-first"],
  ["1", "msg-1", "model-first"],
  [1.5, "msg-1", "model-first"],
  [null, "msg-1", "model-first"],
  [undefined, "msg-1", "model-first"],
])("the version shown at position %s is keyed %s", (position, key, modelId) => {
  expect(ratingTargetFor(twoVersions(position))).toEqual({ key, modelId });
});

test.each<Record<string, unknown>>([{}, { responseVersions: [] }, { responseVersions: "not a list" }])(
  "a reply never regenerated is keyed by its message id whatever position is recorded (%o)",
  (metadata) => {
    for (const position of [0, 1, 5, "2"]) {
      expect(ratingTargetFor(reply({ ...metadata, activeResponseVersionIndex: position })).key).toBe("msg-1");
    }
  },
);

test("only well-formed entries count as versions", () => {
  const message = reply({
    responseVersions: [
      version("msg-1", "First answer."),
      "not a record",
      { id: "version-unlabelled", content: "No label." },
      version("version-3", "Third answer."),
    ],
    activeResponseVersionIndex: 1,
  });

  expect(ratingTargetFor(message).key).toBe("msg-1@version-3");
});

test("a branched copy is keyed by its own message id", () => {
  // A branch copies the reply, versions and all, under a new message id.
  const source = ratingTargetFor(twoVersions(1));
  const copy = ratingTargetFor(twoVersions(1, "msg-copy"));

  expect(copy.key).toBe("msg-copy@version-2");
  expect(copy.key).not.toBe(source.key);
  expect(ratingTargetFor(twoVersions(0, "msg-copy")).key).toBe("msg-copy");
});

test.each([undefined, null, "text", ["a", "list"]])(
  "a version whose metadata is %o claims no model",
  (metadata) => {
    const message = reply({
      responseVersions: [version("msg-1", "First."), version("version-2", "Second.", { metadata })],
      activeResponseVersionIndex: 1,
    });

    expect(ratingTargetFor(message)).toEqual({ key: "msg-1@version-2", modelId: null });
  },
);

test.each([42, "", "   ", { id: "gpt-4o" }])("a model entry of %o is not a model id", (claimed) => {
  expect(ratingTargetFor(reply({ [SENT_TO_MODEL_KEY]: claimed })).modelId).toBeNull();
});

test("a reply without versions claims the model its own metadata records", () => {
  expect(ratingTargetFor(reply({ [SENT_TO_MODEL_KEY]: "model-only" }))).toEqual({ key: "msg-1", modelId: "model-only" });
  expect(ratingTargetFor(reply())).toEqual({ key: "msg-1", modelId: null });
});

test("a later version with a blank id falls back to the message id and claims no model", () => {
  const message = reply({
    responseVersions: [
      version("msg-1", "First.", { metadata: { [SENT_TO_MODEL_KEY]: "model-first" } }),
      version("  ", "Blank id.", { metadata: { [SENT_TO_MODEL_KEY]: "model-blank" } }),
    ],
    activeResponseVersionIndex: 1,
  });

  expect(ratingTargetFor(message)).toEqual({ key: "msg-1", modelId: null });
});

test("a prompt has no versions: its key is its own id and it names no model", () => {
  const prompt: ChatMessage = {
    id: "msg-question",
    role: "user",
    content: "A question.",
    createdAt: "9:59 AM",
    status: "ok",
    metadata: { [SENT_TO_MODEL_KEY]: "model-first", responseVersions: [version("a", "x"), version("b", "y")], activeResponseVersionIndex: 1 },
  };

  expect(ratingTargetFor(prompt)).toEqual({ key: "msg-question", modelId: null });
});

test("the reply a rating key belongs to is the key itself for a first version", () => {
  expect(ratedMessageId("msg-reply-2")).toBe("msg-reply-2");
});

test("the reply a rating key belongs to drops the version from a later version's key", () => {
  expect(ratedMessageId(`msg-reply-2${RATING_KEY_SEPARATOR}version-b`)).toBe("msg-reply-2");
});
