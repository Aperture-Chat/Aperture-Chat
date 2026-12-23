/** The rules every Drafts picture search follows.
 *
 * A photo search sends words outside the deployment (to Wikimedia Commons,
 * through the API). So one place decides which words may go, whether a search
 * may run at all, and what the person is told when it did not: Web was off,
 * the workspace has web search off, the server refused, or the search was
 * sent and failed. Those four are never worded alike.
 */

import { cleanDraftSubject } from "./draftSubject";

/** The server's limits on the words of one search. */
export const PICTURE_DESCRIPTION_LIMIT = 300;
export const PICTURE_SUBJECT_LIMIT = 120;
/** Fewer letters than this name nothing worth searching for. */
export const PICTURE_WORDS_MINIMUM = 2;

/** Words as the server accepts them: whitespace folded, ends trimmed, and a
 * long run cut at a whole word so it is searched rather than rejected. */
export function pictureWords(text: string, limit: number): string {
  const folded = text.replace(/\s+/g, " ").trim();
  if (folded.length <= limit) return folded;
  const lastSpace = folded.slice(0, limit + 1).lastIndexOf(" ");
  return folded.slice(0, lastSpace > 0 ? lastSpace : limit);
}

/** True when the words name something to search for. */
export function hasPictureWords(text: string): boolean {
  return pictureWords(text, PICTURE_DESCRIPTION_LIMIT).length >= PICTURE_WORDS_MINIMUM;
}

/* ------------------------- a typed picture request ------------------------- */

// Words that point at the draft or a place in it, or that only pad a request.
// A "subject" made of nothing else names no thing to picture.
const POINTING_WORDS = new Set(
  (
    "a an the this that these those it its here there my our your " +
    "document doc draft page paper section paragraph text file " +
    "above below top bottom start beginning middle end current same next previous " +
    "in into on onto at to of for about with from inside near under over after before and or " +
    "please now thanks something anything one some any picture image photo graphic visual"
  ).split(" "),
);

/** What a typed picture request asks to see, taken only from its own words
 * (what follows "of / about / for / showing", or the picture noun). Null when
 * the request names nothing: there is no falling back to the draft's title. */
export function pictureRequestSubject(request: string): string | null {
  const cleaned = request.replace(/\s+/g, " ").trim().replace(/[.?!]+$/, "");
  const match =
    cleaned.match(/\b(?:of|about|for|showing)\s+(?:an?\s+|the\s+)?(.+)$/i) ??
    cleaned.match(/\b(?:image|picture|photo|graphic|visual|chart)\s+(?:of|about|for)?\s*(.+)$/i);
  const subject = pictureWords(cleanDraftSubject(match?.[1] ?? ""), PICTURE_DESCRIPTION_LIMIT);
  if (subject.length < PICTURE_WORDS_MINIMUM) return null;
  const words = subject.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
  return words.every((word) => POINTING_WORDS.has(word)) ? null : subject;
}

/** Asked when a typed request names no subject; nothing is searched. */
export const PICTURE_SUBJECT_QUESTION =
  "What should the picture show? Tell me in a few words. For example: “Add a picture of a lighthouse at dawn.” " +
  "You can also choose Insert, then Web image.";

/* ------------------------------ one search ------------------------------ */

/** The person's Web switch for a request: on, off (they can turn it on), or
 * unavailable (the workspace has it off for this model; they cannot). */
export type PictureWeb = "on" | "off" | "unavailable";

/** What one request has learned about its photo searches so far. */
export type PictureSearch = {
  web: PictureWeb;
  /** A search was sent, or attempted, and could not be completed. */
  unreachable: boolean;
  /** The server's reason for refusing; after it, nothing more is searched. */
  refusal: string | null;
};

export function startPictureSearch(webEnabled: boolean, webAvailable: boolean): PictureSearch {
  const web: PictureWeb = !webAvailable ? "unavailable" : webEnabled ? "on" : "off";
  return { web, unreachable: false, refusal: null };
}

export function photoSearchAllowed(search: PictureSearch): boolean {
  return search.web === "on" && search.refusal === null;
}

export type PictureSearchFailure = { refused: boolean; reason: string };

function fullStop(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** A 4xx answer is the server refusing: nothing was searched. Anything else
 * (5xx, a dropped connection, no status) is a search that did not finish. */
export function pictureSearchFailure(error: unknown): PictureSearchFailure {
  const status = (error as { status?: unknown } | null)?.status;
  const message = error instanceof Error ? error.message.trim() : "";
  return {
    refused: typeof status === "number" && status >= 400 && status <= 499,
    reason: message || "The picture service didn't respond.",
  };
}

/** Records a failed search on the request, and returns what it was. */
export function notePictureSearchFailure(search: PictureSearch, error: unknown): PictureSearchFailure {
  const failure = pictureSearchFailure(error);
  if (failure.refused) search.refusal = fullStop(failure.reason);
  else search.unreachable = true;
  return failure;
}

/* ------------------------------- the words ------------------------------- */

const WEB_OFF = "Web search is off, so no photos were searched. Turn on Web to search Wikimedia Commons.";
const WEB_UNAVAILABLE =
  "Web search isn't enabled for this model in your workspace, so no photos were searched.";

/** Why nothing was searched, when Web was not on; empty when it was. */
export function pictureWebReason(web: PictureWeb): string {
  if (web === "on") return "";
  return web === "off" ? WEB_OFF : WEB_UNAVAILABLE;
}

export function pictureSearchFailureMessage(failure: PictureSearchFailure): string {
  return failure.refused
    ? `The picture search wasn't allowed, so nothing was searched. ${fullStop(failure.reason)}`
    : `Couldn't complete the picture search. ${fullStop(failure.reason)}`;
}

/** One sentence about the searches of a finished request, or empty when
 * every search went out and came back. */
export function pictureSearchNote(search: PictureSearch): string {
  if (search.web !== "on") return pictureWebReason(search.web);
  if (search.refusal) return pictureSearchFailureMessage({ refused: true, reason: search.refusal });
  return search.unreachable ? "Wikimedia Commons could not be reached for every picture." : "";
}

/** Why a requested picture was not placed: the subject, the true reason, and
 * whether an illustration was possible. */
export function pictureNotPlacedMessage(subject: string, search: PictureSearch, canIllustrate: boolean): string {
  const searched = pictureSearchNote(search) || "No freely licensed photo was found.";
  const illustration = canIllustrate
    ? "An illustration could not be made either."
    : "No image model is turned on to draw an illustration instead.";
  return `No picture of ${subject} was added. ${searched} ${illustration}`;
}

/* --------------------------- the Web image form --------------------------- */

/** Shown under the form's field, before anything is sent. */
export function pictureFormHelp(web: PictureWeb, canIllustrate: boolean): string {
  if (web === "on") return "Only these words are searched on Wikimedia Commons.";
  const why = web === "off" ? "Web search is off" : "Web search isn't enabled for this model in your workspace";
  if (canIllustrate) return `${why}, so no web photos will be searched. An AI illustration will be created from your description instead.`;
  return `${why}, so web photos can't be searched.${web === "off" ? " Turn on Web to search Wikimedia Commons." : ""}`;
}

export function pictureFormCanSubmit(form: {
  words: string;
  web: PictureWeb;
  canIllustrate: boolean;
  busy: boolean;
}): boolean {
  return !form.busy && hasPictureWords(form.words) && (form.web === "on" || form.canIllustrate);
}
