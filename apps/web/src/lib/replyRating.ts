import { SENT_TO_MODEL_KEY, activeResponseVersionIndex, responseVersionsForMessage } from "./chatStore";
import type { ChatMessage } from "./types";

/*
 * Which reply version a rating belongs to. A rating is kept under a key that
 * names one reply version in one chat; it travels in the rating's existing
 * message_id field. The first version of a reply, and a reply that was never
 * regenerated, is keyed by the message's own id, so earlier ratings still name
 * their reply. A later version is keyed by the message id and the version id
 * joined by the separator. A branch copies a reply under a new message id, so
 * every key of the copy differs from every key of its source.
 *
 * The server reads the same key by the same rule (app/core/reply_rating.py).
 */

/** Generated ids are lower-case letters, digits, and hyphens, so a key holding
 * this character can never be mistaken for a plain message id. */
export const RATING_KEY_SEPARATOR = "@";

export type RatingTarget = {
  /** The key the rating of the version on screen is kept under. */
  key: string;
  /** The model that version was sent to, when it was recorded. */
  modelId: string | null;
};

/** The rating key and model of the version of `message` that is on screen. */
export function ratingTargetFor(message: ChatMessage): RatingTarget {
  // A prompt has no versions.
  if (message.role !== "assistant") return { key: message.id, modelId: null };
  const place = activeResponseVersionIndex(message);
  const shown = responseVersionsForMessage(message)[place];
  if (place === 0) return { key: message.id, modelId: sentToModel(shown.metadata) };
  const versionId = shown.id.trim();
  // Nothing tells a version without an id apart, so it falls back to the message.
  if (!versionId) return { key: message.id, modelId: null };
  return { key: `${message.id}${RATING_KEY_SEPARATOR}${versionId}`, modelId: sentToModel(shown.metadata) };
}

/** The id of the reply a rating key belongs to, whichever version was rated. */
export function ratedMessageId(key: string): string {
  return key.split(RATING_KEY_SEPARATOR, 1)[0];
}

function sentToModel(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== "object") return null;
  const claimed = (metadata as Record<string, unknown>)[SENT_TO_MODEL_KEY];
  return typeof claimed === "string" && claimed.trim() ? claimed.trim() : null;
}
