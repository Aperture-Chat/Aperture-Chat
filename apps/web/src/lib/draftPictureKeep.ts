import type { DraftServerSaveState } from "./draftSaveStatus";
import { isRevisionStandIn } from "./revisionAssets";
import { isCompletePicture, pictureDimensions, pictureFormat } from "./pictureBytes";

/**
 * Keeps a document's pictures with the draft.
 *
 * The account copy of a draft holds a picture only as PNG or JPEG data
 * (the server's sanitizer drops every other address), so a picture that
 * arrives by address (a chat reply's generated picture behind a signed link
 * that expires, a picture on another site, a blob: or webp picture) is read
 * once and stored in the draft as bounded data, the way decks, pasted
 * pictures, and the web picture search already store theirs.
 */

/** Long-edge sizes tried in turn; the first is the editor's picture size. */
export const KEPT_PICTURE_EDGES_PX = [1400, 1024, 800, 640] as const;
/** Largest single picture, as for pasted pictures and slide pictures. */
export const MAX_KEPT_PICTURE_CHARS = 900_000;
/** The whole document, text and pictures, stays under this so it fits the
 * browser's own copy (about 5 MB shared by every cached draft) and stays far
 * below the server's 8 MB draft limit. */
export const DOCUMENT_PICTURE_BUDGET_CHARS = 3_000_000;
/** A picture that could not be kept is left alone this long before the next
 * try, so typing never sets off a stream of reads. */
export const PICTURE_RETRY_AFTER_MS = 60_000;
/** Pictures read and redrawn at the same time; the rest wait their turn. */
export const KEPT_PICTURES_AT_ONCE = 4;

/** The picture's bytes as a data URL, or null when it cannot be read. */
export type PictureReader = (src: string) => Promise<string | null>;
/** The picture redrawn as a JPEG data URL no larger than `maxEdgePx` on its
 * long edge, or null when the browser cannot draw it. */
export type PictureEncoder = (src: string, maxEdgePx: number) => Promise<string | null>;
export type PictureKeepDeps = { read: PictureReader; encode: PictureEncoder };

export type PictureKeep = { kind: "kept"; dataUrl: string } | { kind: "unread" } | { kind: "too-large" };

// The account copy's rule for `img src`, as the server applies it
// (services/api/app/models/matters.py `_safe_attribute_value` and
// `_safe_url`). The server is Python: it trims with str.strip() and refuses
// any str.isspace() character, a set that is not JavaScript's \s (U+0085 is
// space there, U+FEFF is not). The shared table in
// __fixtures__/accountPictureAddresses.json runs through both.
const SERVER_SPACE = "\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const SERVER_SPACE_CHARACTER = new RegExp(`[${SERVER_SPACE}]`);
const SPACE_OR_CONTROL = new RegExp(`[${SERVER_SPACE}\\x00-\\x1f]`);
const KEPT_PREFIXES = ["data:image/png;base64,", "data:image/jpeg;base64,"];

/** `value` trimmed the way Python's str.strip() trims (a pattern for the
 * trailing spaces read them again from every space: its cost grew with the
 * square of a run of spaces). */
function serverTrim(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && SERVER_SPACE_CHARACTER.test(value[start]!)) start += 1;
  while (end > start && SERVER_SPACE_CHARACTER.test(value[end - 1]!)) end -= 1;
  return value.slice(start, end);
}

/** Any other attribute's value as the server reads it: NUL characters
 * removed (before the HTML is parsed), then trimmed the way Python's
 * str.strip() trims. */
export function serverAttributeValue(value: string): string {
  return serverTrim(value.replace(/\0/g, ""));
}

/** The address as the server reads it: NUL characters removed (before the
 * HTML is parsed), then trimmed. */
function serverAddress(src: string): string {
  return serverTrim(src.replace(/\0/g, ""));
}

/** The address as the server reads it, or null when it refuses it outright
 * (empty, or holding a space or a control character). */
function readableAddress(value: string): string | null {
  const address = serverAddress(value);
  return !address || SPACE_OR_CONTROL.test(address) ? null : address;
}

/** True when the account copy keeps this `img src` (the server's verdict). */
export function accountKeepsPictureAddress(src: string): boolean {
  const lowered = readableAddress(src)?.toLowerCase() ?? "";
  return KEPT_PREFIXES.some((prefix) => lowered.startsWith(prefix));
}

/** True when the account copy keeps this `a href` (the server's verdict): a
 * place in the document, or a web or e-mail address. The shared table's
 * `linkKept` column runs through both. */
export function accountKeepsLinkAddress(href: string): boolean {
  return /^(?:#|(?:https?|mailto):)/i.test(readableAddress(href) ?? "");
}

/** A document's HTML parsed where nothing loads (no picture is fetched). */
function inertHolder(html: string): HTMLElement {
  const holder = document.implementation.createHTMLDocument("").createElement("div");
  holder.innerHTML = html;
  return holder;
}

/** True for an address that names no picture to read: a place in the page
 * (`#...`) or a revision's stand-in. */
function namesNoPicture(src: string): boolean {
  const value = serverAddress(src);
  return !value || value.startsWith("#") || isRevisionStandIn(value);
}

/** Every picture address the account copy would lose, with how many times it
 * appears in the document. */
export function loosePictureCounts(html: string): Map<string, number> {
  const counts = new Map<string, number>();
  if (!/<img\b/i.test(html) || typeof document === "undefined") return counts;
  inertHolder(html).querySelectorAll("img[src]").forEach((image) => {
    const src = image.getAttribute("src") || "";
    if (!namesNoPicture(src) && !accountKeepsPictureAddress(src)) counts.set(src, (counts.get(src) || 0) + 1);
  });
  return counts;
}

/** Every picture address in the document the account copy would lose, once each. */
export function loosePictureAddresses(html: string): string[] {
  return [...loosePictureCounts(html).keys()];
}

function allowanceFor(html: string, counts: ReadonlyMap<string, number>): number {
  let occurrences = 0;
  let looseChars = 0;
  counts.forEach((count, src) => {
    occurrences += count;
    looseChars += src.length * count;
  });
  if (!occurrences) return 0;
  const room = DOCUMENT_PICTURE_BUDGET_CHARS - (html.length - looseChars);
  return Math.max(0, Math.min(MAX_KEPT_PICTURE_CHARS, Math.floor(room / occurrences)));
}

/** Characters each loose picture may take: an even share, per place a
 * picture appears, of what the document's budget leaves once its text and
 * held pictures are counted. */
export function pictureAllowance(html: string): number {
  return allowanceFor(html, loosePictureCounts(html));
}

const DATA_PICTURE = /^data:image\/(png|jpeg);base64,/i;
const STORABLE_DATA_PICTURE = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]*={0,2}$/i;

function base64Bytes(base64: string): Uint8Array | null {
  try {
    return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

/** A PNG or JPEG read as data, its line breaks taken out, or null. */
function compactDataPicture(read: string) {
  const match = DATA_PICTURE.exec(read);
  if (!match) return null;
  const format = match[1].toLowerCase() as "png" | "jpeg";
  const dataUrl = `data:image/${format};base64,${read.slice(match[0].length).replace(/\s+/g, "")}`;
  return STORABLE_DATA_PICTURE.test(dataUrl) ? { format, dataUrl } : null;
}

/** The data kept byte for byte, or null when the picture must be redrawn:
 * only a complete PNG or JPEG whose label is what its bytes are, whose size
 * its header gives, no larger than the editor's picture size, and within the
 * allowance (a PNG keeps its transparency). */
function keptAsRead(read: string, allowance: number): string | null {
  const picture = compactDataPicture(read);
  if (!picture || picture.dataUrl.length > allowance) return null;
  const bytes = base64Bytes(picture.dataUrl.slice(picture.dataUrl.indexOf(",") + 1));
  if (!bytes || pictureFormat(bytes) !== picture.format || !isCompletePicture(bytes, picture.format)) return null;
  const size = pictureDimensions(bytes, picture.format);
  return size && Math.max(size.width, size.height) <= KEPT_PICTURE_EDGES_PX[0] ? picture.dataUrl : null;
}

const UNREAD: PictureKeep = { kind: "unread" };
const TOO_LARGE: PictureKeep = { kind: "too-large" };

/** The picture redrawn as JPEG, stepping down in size until it fits. */
async function redrawWithin(read: string, allowance: number, encode: PictureEncoder): Promise<PictureKeep> {
  for (const edge of KEPT_PICTURE_EDGES_PX) {
    const encoded = await encode(read, edge).catch(() => null);
    if (!encoded || !STORABLE_DATA_PICTURE.test(encoded)) return UNREAD;
    if (encoded.length <= allowance) return { kind: "kept", dataUrl: encoded };
  }
  return TOO_LARGE;
}

/** One picture as data the draft can keep, within `allowance` characters. */
export async function keepPicture(src: string, allowance: number, deps: PictureKeepDeps): Promise<PictureKeep> {
  if (allowance <= 0) return TOO_LARGE;
  const read = await deps.read(src).catch(() => null);
  if (!read) return UNREAD;
  const asRead = keptAsRead(read, allowance);
  return asRead ? { kind: "kept", dataUrl: asRead } : redrawWithin(read, allowance, deps.encode);
}

export type PicturePass = {
  /** Address -> data the draft keeps instead. */
  kept: Map<string, string>;
  /** Addresses too large for the room the document has. */
  tooLarge: string[];
};

type KeeperEntry = { result: Promise<PictureKeep>; settled?: PictureKeep; at: number; allowance: number };

/** Whether what an address became still serves a document with this allowance. */
function entryServes(entry: KeeperEntry, allowance: number, now: number): boolean {
  const settled = entry.settled;
  if (!settled) return true;
  if (settled.kind === "kept") return settled.dataUrl.length <= allowance;
  if (settled.kind === "too-large" && allowance > entry.allowance) return false;
  return now - entry.at < PICTURE_RETRY_AFTER_MS;
}

/** Runs at most `limit` tasks at once; a finished task hands its place on. */
function createLimiter(limit: number) {
  let running = 0;
  const waiting: Array<() => void> = [];
  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (running < limit) running += 1;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running -= 1;
    }
  };
}

/**
 * Remembers what each address became for one person's one draft, so a
 * picture is read once, a kept picture is reused while it still fits, and one
 * that could not be kept waits `PICTURE_RETRY_AFTER_MS` (or until the draft
 * has more room) before it is tried again. Make one per person and draft.
 */
export function createPictureKeeper({ now = () => Date.now() }: { now?: () => number } = {}) {
  const entries = new Map<string, KeeperEntry>();
  const reportedTooLarge = new Set<string>();
  const limit = createLimiter(KEPT_PICTURES_AT_ONCE);

  function entryFor(src: string, allowance: number, deps: PictureKeepDeps): KeeperEntry {
    const existing = entries.get(src);
    if (existing && entryServes(existing, allowance, now())) return existing;
    const entry: KeeperEntry = { result: limit(() => keepPicture(src, allowance, deps)), at: now(), allowance };
    void entry.result.then((settled) => {
      entry.settled = settled;
      entry.at = now();
    });
    entries.set(src, entry);
    return entry;
  }

  /** Drops what was made for addresses the document no longer holds. */
  function forgetOthers(counts: ReadonlyMap<string, number>) {
    entries.forEach((entry, src) => {
      if (entry.settled && !counts.has(src)) entries.delete(src);
    });
  }

  /** Keeps every loose picture in `html`. `onKept` hears about each picture
   * as soon as it is kept, so one slow picture holds up no other; the
   * returned pass has them all. */
  async function keepAll(
    html: string,
    deps: PictureKeepDeps,
    onKept?: (src: string, dataUrl: string) => void,
  ): Promise<PicturePass> {
    const counts = loosePictureCounts(html);
    const allowance = allowanceFor(html, counts);
    forgetOthers(counts);
    const pass: PicturePass = { kept: new Map(), tooLarge: [] };
    await Promise.all(
      [...counts.keys()].map(async (src) => {
        const result = await entryFor(src, allowance, deps).result;
        if (result.kind === "too-large") pass.tooLarge.push(src);
        if (result.kind !== "kept") return;
        pass.kept.set(src, result.dataUrl);
        onKept?.(src, result.dataUrl);
      }),
    );
    return pass;
  }

  /** How many of these too-large pictures the person has not been told
   * about; they count as told from now on. */
  function takeUnreported(tooLarge: readonly string[]): number {
    const unreported = tooLarge.filter((src) => !reportedTooLarge.has(src));
    unreported.forEach((src) => reportedTooLarge.add(src));
    return unreported.length;
  }

  return { keepAll, takeUnreported, size: () => entries.size };
}

export type PictureKeeper = ReturnType<typeof createPictureKeeper>;

/** Puts the kept data in place of each address, on the same elements, so
 * the caret, a selection, and an open AI edit's range stay where they are.
 * A picture that would take the document past `budget` characters is left as
 * it is. Returns how many pictures changed. */
export function swapKeptPictures(
  root: Element,
  kept: ReadonlyMap<string, string>,
  budget = DOCUMENT_PICTURE_BUDGET_CHARS,
): number {
  let size = root.innerHTML.length;
  let swapped = 0;
  root.querySelectorAll("img[src]").forEach((image) => {
    const src = image.getAttribute("src") || "";
    const data = kept.get(src);
    if (!data || size + data.length - src.length > budget) return;
    image.setAttribute("src", data);
    size += data.length - src.length;
    swapped += 1;
  });
  return swapped;
}

/** An earlier copy of the page (an undo or redo step) with the kept data in
 * place of each address, so stepping back never brings an address back. */
export function swapKeptPicturesInHtml(html: string, kept: ReadonlyMap<string, string>): string {
  if (!/<img\b/i.test(html)) return html;
  const holder = inertHolder(html);
  return swapKeptPictures(holder, kept, Number.POSITIVE_INFINITY) ? holder.innerHTML : html;
}

export type PictureSaveState = {
  /** The latest saved version is on screen (not one from Document history). */
  latestVersion: boolean;
  unsavedEdits: boolean;
  /** A shared draft that saves itself through live co-editing. */
  live: boolean;
  accessLost: boolean;
  /** Whether the draft is shared is known (always, for a draft not yet saved). */
  sharingKnown: boolean;
  saveState: DraftServerSaveState["kind"];
};

export type PictureSaveBlocker = "history" | "unsaved" | "live" | "access-lost" | "sharing-unknown" | "save-state";

const SAVE_STATES_THAT_BLOCK = new Set<DraftServerSaveState["kind"]>(["conflict", "local-only", "not-stored"]);

/** Why the picture pass must not save the draft now, or null when it may:
 * only the latest saved state of a private draft this person can still
 * write, with nothing else unsaved and no save problem waiting on them. */
export function pictureSaveBlocker(state: PictureSaveState): PictureSaveBlocker | null {
  if (!state.latestVersion) return "history";
  if (state.accessLost) return "access-lost";
  if (!state.sharingKnown) return "sharing-unknown";
  if (state.live) return "live";
  if (state.unsavedEdits) return "unsaved";
  return SAVE_STATES_THAT_BLOCK.has(state.saveState) ? "save-state" : null;
}

/** What the person is told when the draft has no room left for pictures. */
export function picturesNotStoredText(count: number): string {
  const pictures = count === 1 ? "1 picture" : `${count} pictures`;
  return `This draft is full, so ${pictures} could not be stored with it. ${
    count === 1 ? "It shows here but may" : "They show here but may"
  } be missing when the draft is opened elsewhere.`;
}
