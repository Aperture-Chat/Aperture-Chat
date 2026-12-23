import { expect, test, vi } from "vitest";
import { loadEveryRow, mayMissRows, recordQuery, type RecordPage } from "./exportRows";

type Row = { id: string; at: string | null };
const at = (row: Row) => row.at;

/** Rows one minute apart, newest first; microseconds as the server sends them. */
const history = (count: number, person = "a", startMinute = 59): Row[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `${person}-${index}`,
    at: `2026-07-01T${String(12 - Math.floor((59 - startMinute + index) / 60)).padStart(2, "0")}:${String(59 - ((59 - startMinute + index) % 60)).padStart(2, "0")}:00.123456+00:00`,
  }));

/** A record route: rows older than the one named, newest first. */
const server = (all: Row[]) =>
  vi.fn(async ({ limit, before, beforeId }: RecordPage) => {
    const from = beforeId ? all.findIndex((row) => row.id === beforeId) + 1 : 0;
    if (beforeId && all[from - 1].at !== null) expect(before).toBe(all[from - 1].at);
    return all.slice(from, from + limit);
  });

test("every page is fetched, and the last row of one asks for the next", async () => {
  const all = history(7);
  const request = server(all);
  const counts: number[] = [];
  const loaded = await loadEveryRow({ limit: 3, at, requests: [request] }, { onCount: (count) => counts.push(count) });
  expect(loaded).toEqual({ rows: all, stoppedAt: null });
  expect(request.mock.calls.map(([page]) => page.beforeId)).toEqual([undefined, "a-2", "a-5"]);
  // A first page asked for without a date can be short although more exists.
  expect(request.mock.calls[0][0].before).toBe("2999-01-01T00:00:00Z");
  expect(counts).toEqual([3, 6, 7]);
});

test("a history that ends exactly at a full page is complete", async () => {
  expect(await loadEveryRow({ limit: 3, at, requests: [server(history(6))] })).toEqual({ rows: history(6), stoppedAt: null });
});

test("undated rows come last and are still walked through", async () => {
  const all = [...history(1), { id: "old-1", at: null }, { id: "old-2", at: null }, { id: "old-3", at: null }];
  const request = server(all);
  expect((await loadEveryRow({ limit: 2, at, requests: [request] })).rows).toEqual(all);
  expect(request.mock.calls[1][0]).toMatchObject({ before: "0001-01-01T00:00:00Z", beforeId: "old-1" });
});

test("pages older than the section's own start date are not fetched", async () => {
  const all: Row[] = ["2026-07-03", "2026-07-02", "2026-07-01", "2026-06-30"].map((day) => ({ id: day, at: `${day}T12:00:00Z` }));
  const request = server(all);
  const loaded = await loadEveryRow({ limit: 1, at, requests: [request], since: "2026-07-02" });
  expect(loaded.stoppedAt).toBeNull();
  expect(request).toHaveBeenCalledTimes(3);
});

test("a page that fails part way leaves the newest rows and says that is all they are", async () => {
  const all = history(5);
  const working = server(all);
  const request = async (page: RecordPage) => {
    if (page.beforeId) throw new Error("offline");
    return working(page);
  };
  expect(await loadEveryRow({ limit: 2, at, requests: [request] })).toEqual({
    rows: all.slice(0, 2), stoppedAt: all[1].at, why: "failed",
  });
});

test("a first page that fails is a failure, never an empty file", async () => {
  await expect(loadEveryRow({ limit: 2, at, requests: [async () => { throw new Error("offline"); }] })).rejects.toThrow("offline");
  await expect(loadEveryRow({ limit: 2, at, requests: [async () => undefined] })).rejects.toThrow();
});

test("stopping keeps what has arrived and does not call it complete", async () => {
  const all = history(9);
  const stop = new AbortController();
  const loaded = await loadEveryRow(
    { limit: 2, at, requests: [server(all)] },
    { signal: stop.signal, onCount: (count) => { if (count === 4) stop.abort(); } },
  );
  expect(loaded).toEqual({ rows: all.slice(0, 4), stoppedAt: all[3].at, why: "stopped" });
});

test("a server that sends the same page again is not asked forever, or counted twice", async () => {
  const request = vi.fn(async () => history(2));
  expect(await loadEveryRow({ limit: 2, at, requests: [request] })).toMatchObject({ rows: history(2), stoppedAt: history(2)[1].at });
  expect(request).toHaveBeenCalledTimes(2);
});

test("several people are joined newest first", async () => {
  const loaded = await loadEveryRow({ limit: 2, at, requests: [server(history(3, "a", 10)), server(history(3, "b", 9))] });
  expect(loaded.rows.map((row) => row.id)).toEqual(["a-0", "a-1", "b-0", "a-2", "b-1", "b-2"]);
  expect(loaded.stoppedAt).toBeNull();
});

test("when one person's rows stop short, older rows of the others are left out too", async () => {
  // Otherwise "newest 3 only" would hide that the middle of the list has holes.
  const short = async (page: RecordPage) => {
    if (page.beforeId) throw new Error("offline");
    return history(4, "a", 10).slice(0, 2);
  };
  const loaded = await loadEveryRow({ limit: 2, at, requests: [short, server(history(4, "b", 10))] });
  expect(loaded.rows.map((row) => row.id)).toEqual(["a-0", "b-0", "a-1", "b-1"]);
  expect(loaded.stoppedAt).toBe(history(2, "a", 10)[1].at);
});

test("the time zone of a row's time survives the address", () => {
  const query = recordQuery({ limit: 5, before: "2026-07-01T12:00:00.123456+00:00", beforeId: "a/1" }, new URLSearchParams({ user_id: "u" }));
  expect(new URLSearchParams(query)).toEqual(
    new URLSearchParams([["user_id", "u"], ["limit", "5"], ["before", "2026-07-01T12:00:00.123456+00:00"], ["before_id", "a/1"]]),
  );
  expect(query).toContain("%2B00");
  expect(recordQuery({})).toBe("");
});

test("one row is still worth having when the next page fails", async () => {
  const all = history(2);
  const request = async (page: RecordPage) => {
    if (page.beforeId) throw new Error("offline");
    return all.slice(0, page.limit);
  };
  expect(await loadEveryRow({ limit: 1, at, requests: [request] })).toMatchObject({ rows: [all[0]], why: "failed" });
});

test("a row at the very start of the first day wanted does not end the search: others may share its time", async () => {
  const midnight = new Date("2026-07-02T00:00:00").toISOString();
  const all: Row[] = [{ id: "a", at: midnight }, { id: "b", at: midnight }];
  expect((await loadEveryRow({ limit: 1, at, requests: [server(all)], since: "2026-07-02" })).rows).toEqual(all);
});

test("a single list keeps the server's own order, also for a time that cannot be read", async () => {
  const all: Row[] = [{ id: "odd", at: "9:04 AM" }, ...history(1)];
  expect((await loadEveryRow({ limit: 5, at, requests: [server(all)] })).rows).toEqual(all);
});

test("a file may miss rows from the moment it stopped at, and none after it", () => {
  const stopped = new Date("2026-07-02T00:00:00").toISOString();
  expect(mayMissRows(stopped, "2026-07-02")).toBe(true);
  expect(mayMissRows(stopped, "2026-07-03")).toBe(false);
  expect(mayMissRows(stopped, "")).toBe(true);
  expect(mayMissRows(null, "")).toBe(false);
});
