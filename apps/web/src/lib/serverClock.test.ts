import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { forgetServerClock, platformTimestamp } from "./serverClock";

const SERVER_ISO = "2026-07-03T02:30:00+00:00";
const SERVER_MS = Date.parse(SERVER_ISO);
let fetchMock: ReturnType<typeof vi.fn>;
let serverNow = SERVER_MS;

beforeEach(() => {
  forgetServerClock();
  vi.useFakeTimers({ toFake: ["Date"] });
  // The device clock runs 7 minutes ahead of the platform.
  vi.setSystemTime(SERVER_MS + 7 * 60_000);
  serverNow = SERVER_MS;
  fetchMock = vi.fn(async () =>
    Response.json({ iso: new Date(serverNow).toISOString().replace("Z", "+00:00"), unix: Math.floor(serverNow / 1000), timezone: "UTC" }),
  );
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function advance(ms: number) {
  serverNow += ms;
  vi.setSystemTime(Date.now() + ms);
}

test("the first timestamp is the platform's own answer", async () => {
  const first = await platformTimestamp("user-1");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(first).toMatchObject({ iso: "2026-07-03T02:30:00.000+00:00", unix: 1783045800, timezone: "UTC", source: "server" });
});

test("later timestamps stay on the platform's clock without asking it again", async () => {
  await platformTimestamp("user-1");
  advance(42_250);
  const later = await platformTimestamp("user-1");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(later.source).toBe("server");
  expect(later.timezone).toBe("UTC");
  // Server-anchored, not the device clock that runs 7 minutes ahead.
  expect(Math.abs(Date.parse(later.iso) - serverNow)).toBeLessThan(1000);
  expect(later.unix).toBe(Math.floor(serverNow / 1000));
  expect(later.iso).toBe("2026-07-03T02:30:42.250000+00:00");
});

test("an old reading is refreshed in the background while the send goes on", async () => {
  await platformTimestamp("user-1");
  advance(16 * 60_000);
  // The platform's clock moved 3 seconds against the device meanwhile.
  serverNow += 3000;
  let resolveFetch: () => void = () => {};
  fetchMock.mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        resolveFetch = () => resolve(Response.json({ iso: new Date(serverNow).toISOString(), unix: Math.floor(serverNow / 1000), timezone: "UTC" }));
      }),
  );
  const stale = await platformTimestamp("user-1");
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(Math.abs(Date.parse(stale.iso) - serverNow)).toBeLessThanOrEqual(3000);
  resolveFetch();
  await vi.waitFor(async () => {
    const refreshed = await platformTimestamp("user-1");
    expect(Math.abs(Date.parse(refreshed.iso) - serverNow)).toBeLessThan(1000);
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("without any reading, an unreachable platform falls back to the device clock and is asked again next time", async () => {
  fetchMock.mockRejectedValueOnce(new Error("offline"));
  const fallback = await platformTimestamp("user-1");
  expect(fallback.source).toBe("local-fallback");
  expect(fallback.timezone).toBe("local-fallback");
  const next = await platformTimestamp("user-1");
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(next.source).toBe("server");
});

test("a reading exactly 15 minutes old is still trusted; a refreshed one is refreshed again when it ages", async () => {
  await platformTimestamp("user-1");
  advance(15 * 60_000);
  await platformTimestamp("user-1");
  expect(fetchMock).toHaveBeenCalledTimes(1);

  advance(1);
  await platformTimestamp("user-1");
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await vi.waitFor(async () => {
    advance(15 * 60_000 + 1);
    await platformTimestamp("user-1");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

test("a platform answer without a readable iso is anchored by its unix seconds", async () => {
  fetchMock.mockImplementationOnce(async () =>
    Response.json({ iso: "not a date", unix: Math.floor(serverNow / 1000), timezone: "UTC" }),
  );
  await platformTimestamp("user-1");
  advance(5_000);
  const later = await platformTimestamp("user-1");
  expect(later.unix).toBe(Math.floor(serverNow / 1000));
  expect(Math.abs(Date.parse(later.iso) - serverNow)).toBeLessThan(1000);
});

test("the device-clock fallback carries the device's unix seconds", async () => {
  fetchMock.mockRejectedValueOnce(new Error("offline"));
  const fallback = await platformTimestamp("user-1");
  expect(fallback.unix).toBe(Math.floor(Date.now() / 1000));
  expect(fallback.iso).toBe(new Date(Date.now()).toISOString());
});
