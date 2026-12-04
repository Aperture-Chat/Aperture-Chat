/**
 * Private draft persistence API client.
 *
 * Mirrors the durable backend contract in services/api/app/routes/matters.py
 * (drafts section) and services/api/app/models/matters.py. Drafts are private
 * to their owner and scoped to one tenant:
 *
 * - the server assigns every draft id (POST never accepts caller-chosen ids);
 *   a first save may carry the draft's own `create_key`, and the account
 *   answers that key again with the draft it already made;
 * - updates are compare-and-set via `expected_revision` and return 409 when
 *   the draft advanced elsewhere — callers must surface that honestly, never
 *   silently overwrite;
 * - omitting `matter_id` on update preserves the current matter binding, and
 *   an explicit `null` clears it (JSON.stringify drops undefined keys, which
 *   matches the backend's model_fields_set semantics);
 * - content is canonicalized server-side through the sanitized-html-v1
 *   allowlist and bounded at 2,000,000 UTF-8 bytes / 200 revisions.
 *
 * Platform owners must send `X-Aperture-Tenant` (the backend returns 400
 * without it); tenant-scoped users may omit it.
 */
import { apiRequest, pathId, ChatRequestError } from "./http";
import { DECK_SANITIZER_VERSION, MAX_DECK_CONTENT_BYTES } from "../deck/deckModel";
import { MAX_SHEET_CONTENT_BYTES, SHEET_SANITIZER_VERSION } from "../sheet/sheetModel";

/** Server-enforced limits (app/models/matters.py). */
export const MAX_DRAFT_TITLE_CHARS = 240;
// Same room as a deck: pictures are stored inside the document.
export const MAX_DRAFT_CONTENT_BYTES = MAX_DECK_CONTENT_BYTES;
export const MAX_DRAFT_REVISIONS = 200;
export const MAX_DRAFT_LIST_LIMIT = 200;
export const DRAFT_SANITIZER_VERSION = "sanitized-html-v1";
export { DECK_SANITIZER_VERSION, MAX_DECK_CONTENT_BYTES, MAX_SHEET_CONTENT_BYTES, SHEET_SANITIZER_VERSION };

/** A draft is sanitized HTML, canonical deck JSON, or canonical workbook
 * JSON; the kind is fixed at creation. */
export type DraftKind = "document" | "deck" | "spreadsheet";

export function maxDraftContentBytes(kind: DraftKind): number {
  if (kind === "spreadsheet") return MAX_SHEET_CONTENT_BYTES;
  return kind === "deck" ? MAX_DECK_CONTENT_BYTES : MAX_DRAFT_CONTENT_BYTES;
}

/** The characters the account (Python's `str.split()` and `str.strip()`)
 * treats as space, for a regular expression's character class. JavaScript's
 * `\s` also takes U+FEFF and misses U+001C to U+001F and U+0085. */
const ACCOUNT_SPACE = "\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const TITLE_SPACES = new RegExp(`[${ACCOUNT_SPACE}]+`, "g");
const LAST_WORD = new RegExp(`[${ACCOUNT_SPACE}]+[^${ACCOUNT_SPACE}]*$`);
const TRAILING_BREAK = new RegExp(`[${ACCOUNT_SPACE},;:.\\-–—]+$`);

/** The title as the account stores it: whitespace collapsed the way the
 * server normalizes it, and a title past MAX_DRAFT_TITLE_CHARS shortened at a
 * word boundary with an ellipsis, so a long title can never fail a save.
 * Returns "" for a blank title; callers supply their own fallback
 * (`accountDraftTitle`). */
export function draftTitleForAccount(title: string): string {
  const normalized = title.replace(/\u0000/g, "").replace(TITLE_SPACES, " ").replace(/^ | $/g, "");
  // Count code points, as the server does, and never split a surrogate pair.
  const characters = Array.from(normalized);
  if (characters.length <= MAX_DRAFT_TITLE_CHARS) return normalized;
  const cut = characters.slice(0, MAX_DRAFT_TITLE_CHARS - 1).join("");
  const atWord = cut.replace(LAST_WORD, "");
  return `${(atWord.length >= cut.length * 0.6 ? atWord : cut).replace(TRAILING_BREAK, "")}…`;
}

/** The title a save sends and the account keeps: one rule for every
 * comparison of titles (a blank one is "Untitled Draft"). */
export function accountDraftTitle(title: string): string {
  return draftTitleForAccount(title) || "Untitled Draft";
}

export type DraftDocument = {
  id: string;
  tenant_id: string;
  owner_user_id: string;
  /** Nullable matter binding; membership rules are enforced server-side. */
  matter_id: string | null;
  title: string;
  /** CAS token — send back as expected_revision on every update. */
  archived?: boolean;
  /** Absent on responses from servers that predate deck sync; treat as "document". */
  kind?: DraftKind;
  current_revision: number;
  created_at: string;
  updated_at: string;
};

export type DraftRevision = {
  draft_id: string;
  tenant_id: string;
  owner_user_id: string;
  revision: number;
  title: string;
  /** Canonical sanitized HTML — bounded, non-executable markup. */
  content: string;
  content_sha256: string;
  sanitizer_version: string;
  created_at: string;
};

export type DraftSnapshot = {
  document: DraftDocument;
  revision: DraftRevision;
};

export type DraftRevisionCapacity = {
  current_revision: number;
  max_revisions: number;
  remaining_revisions: number;
};

export type DraftCreatePayload = {
  title: string;
  content: string;
  matter_id?: string | null;
  /** Defaults to "document" server-side. */
  kind?: DraftKind;
  /** The draft's own random key (a lowercase UUID). The account makes one
   * draft per key, so sending this first save again never makes another. */
  create_key?: string;
};

/** A create's answer. `created` is false when the key's draft already
 * existed: nothing sent was written, and that draft comes back as it is now.
 * `same_as_first_revision` is true only when that draft is still at revision 1
 * and revision 1 is exactly what this request stores, by the account's own
 * cleaning. Servers that predate keys, and creates sent with no key, leave
 * both out; a missing answer means "not the same". */
export type DraftCreateResult = DraftSnapshot & { created?: boolean; same_as_first_revision?: boolean };

/**
 * CAS update. Omitting `matter_id` preserves the existing matter assignment;
 * sending an explicit `null` clears it. Never include the key unless the user
 * explicitly changed the assignment.
 */
export type DraftUpdatePayload = {
  expected_revision: number;
  title?: string;
  content?: string;
  matter_id?: string | null;
};

export type DraftRequestOptions = {
  signal?: AbortSignal;
  /**
   * Sets `X-Aperture-Tenant`. REQUIRED for platform owners (the backend
   * returns 400 without it); optional for tenant users, whose own tenant
   * scope always wins.
   */
  tenantSlug?: string;
};

export type DraftListOptions = DraftRequestOptions & {
  matterId?: string;
  kind?: DraftKind;
  limit?: number;
  offset?: number;
};

function draftHeaders(options: DraftRequestOptions): Record<string, string> | undefined {
  const slug = options.tenantSlug?.trim();
  return slug ? { "X-Aperture-Tenant": slug } : undefined;
}

/** True when a save was rejected because the draft advanced elsewhere (or the
 * revision cap was reached) — both surface as 409 and require user choice. */
export function isDraftConflictError(error: unknown): boolean {
  return error instanceof ChatRequestError && error.status === 409;
}

/** The draft is not on the account (deleted, possibly from another device). */
export function isDraftNotFoundError(error: unknown): boolean {
  return error instanceof ChatRequestError && error.status === 404;
}

/** Summary list only — content requires getDraft per id. */
export function listDrafts(
  userId: string,
  options: DraftListOptions = {},
): Promise<DraftDocument[]> {
  const query = new URLSearchParams();
  if (options.matterId) query.set("matter_id", options.matterId);
  if (options.kind) query.set("kind", options.kind);
  if (options.limit !== undefined) query.set("limit", String(options.limit));
  if (options.offset !== undefined) query.set("offset", String(options.offset));
  const encoded = query.toString();
  const suffix = encoded ? `?${encoded}` : "";
  return apiRequest<DraftDocument[]>(userId, `/api/drafts${suffix}`, {
    signal: options.signal,
    headers: draftHeaders(options),
  });
}

/** Bounded recoverable HTML for one draft (document + current revision). */
export function getDraft(
  userId: string,
  draftId: string,
  options: DraftRequestOptions = {},
): Promise<DraftSnapshot> {
  return apiRequest<DraftSnapshot>(userId, `/api/drafts/${pathId(draftId)}`, {
    signal: options.signal,
    headers: draftHeaders(options),
  });
}

/** The server assigns the draft id; callers must store the returned id. */
export function createDraft(
  userId: string,
  payload: DraftCreatePayload,
  options: DraftRequestOptions = {},
): Promise<DraftCreateResult> {
  return apiRequest<DraftCreateResult>(userId, "/api/drafts", {
    method: "POST",
    body: payload,
    signal: options.signal,
    headers: draftHeaders(options),
  });
}

/** Whether a save of this title and content would store exactly that
 * revision, by the account's own cleaning. Reads only; it needs what reading
 * that revision needs. Anything but a plain yes is "not the same". */
export async function draftRevisionMatches(
  userId: string,
  draftId: string,
  revision: number,
  offered: { title: string; content: string },
  options: DraftRequestOptions = {},
): Promise<boolean> {
  const answer = await apiRequest<{ same?: unknown }>(userId, `/api/drafts/${pathId(draftId)}/versions/${revision}/match`, {
    method: "POST",
    body: offered,
    signal: options.signal,
    headers: draftHeaders(options),
  });
  return answer.same === true;
}

export function updateDraft(
  userId: string,
  draftId: string,
  payload: DraftUpdatePayload,
  options: DraftRequestOptions = {},
): Promise<DraftSnapshot> {
  return apiRequest<DraftSnapshot>(userId, `/api/drafts/${pathId(draftId)}`, {
    method: "PUT",
    body: payload,
    signal: options.signal,
    headers: draftHeaders(options),
  });
}

export function getDraftCapacity(
  userId: string,
  draftId: string,
  options: DraftRequestOptions = {},
): Promise<DraftRevisionCapacity> {
  return apiRequest<DraftRevisionCapacity>(
    userId,
    `/api/drafts/${pathId(draftId)}/capacity`,
    { signal: options.signal, headers: draftHeaders(options) },
  );
}

export function archiveDraft(userId: string, draftId: string, revision: number, archived: boolean, options: DraftRequestOptions = {}) {
  return apiRequest<DraftDocument>(userId, `/api/drafts/${pathId(draftId)}/archive?expected_revision=${revision}&archived=${archived}`, {
    method: "PATCH", headers: draftHeaders(options), signal: options.signal,
  });
}

export function deleteDraft(userId: string, draftId: string, revision: number, options: DraftRequestOptions = {}) {
  return apiRequest<DraftDocument>(userId, `/api/drafts/${pathId(draftId)}?expected_revision=${revision}`, {
    method: "DELETE", headers: draftHeaders(options), signal: options.signal,
  });
}
