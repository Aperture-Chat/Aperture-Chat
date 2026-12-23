/* The rows of an export, fetched page after page when someone exports: the
 * lists on screen hold only the newest page. An export that could not reach
 * the end says how far it got, so that a file never passes for complete. */

/** The most each route sends in one page (`limit` on the routes in services/api). */
export const EXPORT_LIMITS = {
  auditEvents: 1000,
  promptActivity: 500,
  usageRecords: 2000,
  chatFeedback: 1000,
  alertDeliveries: 500,
} as const;

/** Which rows of a list to send: the newest `limit`, or the newest ones that
 * come after the row named by `before` (its time, as the server sent it) and
 * `beforeId`. */
export type RecordPage = { limit: number; before?: string; beforeId?: string; signal?: AbortSignal };

/** A console's list. It answers with nothing when it is not connected. */
export type RecordList<T> = (page: RecordPage) => Promise<T[] | void> | T[] | void;

export type ExportRows<T> = {
  rows: T[];
  /** Null when this is every row. Otherwise rows older than this may be missing. */
  stoppedAt: string | null;
  why?: "failed" | "stopped";
};

export type ExportProgress = { onCount?: (rows: number) => void; signal?: AbortSignal };

export type RecordSource<T> = {
  limit: number;
  /** The time the server orders this list by, untouched. Null on old rows without one. */
  at: (row: T) => string | null | undefined;
  /** One call for a list, or one per person where the route answers for one. */
  requests: Array<RecordList<T>>;
  /** A day (YYYY-MM-DD) before which rows are not wanted. */
  since?: string;
};

// With a date on it, a first page is short only when there is nothing older.
const AFTER_EVERYTHING = "2999-01-01T00:00:00Z";
// Rows without a time are listed last, and are paged through by id.
const BEFORE_EVERYTHING = "0001-01-01T00:00:00Z";

const time = (iso: string | null | undefined) => Date.parse(iso ?? "") || 0;
const startOf = (day: string | undefined) => (day ? Date.parse(`${day}T00:00:00`) : -Infinity);

export async function loadEveryRow<T extends { id: string }>(
  source: RecordSource<T>,
  { onCount, signal }: ExportProgress = {},
): Promise<ExportRows<T>> {
  let count = 0;
  const onRows = (rows: number) => {
    count += rows;
    onCount?.(count);
  };
  const lists = await Promise.all(source.requests.map((request) => walk(request, source, onRows, signal)));
  return lists.length === 1 ? lists[0] : joinLists(lists, source.at);
}

async function walk<T extends { id: string }>(
  request: RecordList<T>,
  source: RecordSource<T>,
  onRows: (rows: number) => void,
  signal?: AbortSignal,
): Promise<ExportRows<T>> {
  const rows: T[] = [];
  let page: RecordPage | null = { limit: source.limit, before: AFTER_EVERYTHING, signal };
  while (page) {
    const { beforeId }: RecordPage = page;
    const answer: T[] | "stopped" | "failed" = await fetchPage(request, page).catch((error: unknown) =>
      whyItEnded(error, rows.length > 0, signal),
    );
    if (typeof answer === "string") return cutShort(rows, page, answer);
    // The row this page was to come after is in it: this server does not page.
    if (answer.some((row) => row.id === beforeId)) return cutShort(rows, page);
    rows.push(...answer);
    onRows(answer.length);
    page = pageAfter(answer, source, signal);
  }
  return { rows, stoppedAt: null };
}

/** The rows that did arrive are still worth having. With none, it is an error. */
function whyItEnded(error: unknown, someArrived: boolean, signal?: AbortSignal): "stopped" | "failed" {
  if (signal?.aborted) return "stopped";
  if (!someArrived) throw error;
  return "failed";
}

/** Null at the end of the list, or past the first day wanted. */
function pageAfter<T extends { id: string }>(
  answer: T[],
  { limit, at, since }: RecordSource<T>,
  signal?: AbortSignal,
): RecordPage | null {
  const last = answer.at(-1);
  if (!last || answer.length < limit || time(at(last)) < startOf(since)) return null;
  return { limit, before: at(last) ?? BEFORE_EVERYTHING, beforeId: last.id, signal };
}

async function fetchPage<T>(request: RecordList<T>, page: RecordPage): Promise<T[]> {
  page.signal?.throwIfAborted();
  const answer = await request(page);
  if (!answer) throw new Error("This list is not connected.");
  return answer;
}

const cutShort = <T>(rows: T[], page: RecordPage, why?: ExportRows<T>["why"]): ExportRows<T> => ({
  rows,
  stoppedAt: page.before ?? AFTER_EVERYTHING,
  ...(why && { why }),
});

/** One list, newest first. It ends where the first of them stopped short: older
 * rows of the others would hide that some are missing in between. */
function joinLists<T>(lists: ExportRows<T>[], at: RecordSource<T>["at"]): ExportRows<T> {
  const short = lists
    .filter((list) => list.stoppedAt !== null)
    .reduce<ExportRows<T> | null>((least, list) => (least && time(least.stoppedAt) >= time(list.stoppedAt) ? least : list), null);
  const rows = lists
    .flatMap((list) => list.rows)
    .filter((row) => !short || time(at(row)) >= time(short.stoppedAt))
    .sort((left, right) => time(at(right)) - time(at(left)));
  return { rows, stoppedAt: short?.stoppedAt ?? null, ...(short?.why && { why: short.why }) };
}

/** Whether rows from `fromDate` on (or from the start) may be missing. */
export function mayMissRows(stoppedAt: string | null, fromDate: string): boolean {
  return stoppedAt !== null && startOf(fromDate) <= time(stoppedAt);
}

/** The end of a record list's address. URLSearchParams keeps the "+" of a time
 * zone, which would turn into a space in an address put together by hand. */
export function recordQuery({ limit, before, beforeId }: Partial<RecordPage>, params = new URLSearchParams()): string {
  if (limit) params.set("limit", String(limit));
  if (before) params.set("before", before);
  if (beforeId) params.set("before_id", beforeId);
  const query = params.toString();
  return query && `?${query}`;
}
