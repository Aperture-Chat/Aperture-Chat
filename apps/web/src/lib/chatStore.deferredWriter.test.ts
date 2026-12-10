import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createDeferredWriter } from "./chatStore";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

test("later keeps only the newest snapshot and writes it once the interval passes", () => {
  const write = vi.fn();
  const writer = createDeferredWriter<string>(write, 2000);
  writer.later("a");
  vi.advanceTimersByTime(1000);
  writer.later("b");
  writer.later("c");
  vi.advanceTimersByTime(999);
  expect(write).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(write.mock.calls).toEqual([["c"]]);

  // The next burst starts a fresh window.
  writer.later("d");
  vi.advanceTimersByTime(1999);
  expect(write).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  expect(write.mock.calls).toEqual([["c"], ["d"]]);
});

test("now writes at once and drops whatever was waiting", () => {
  const write = vi.fn();
  const writer = createDeferredWriter<string>(write, 2000);
  writer.later("streamed");
  writer.now("finished");
  expect(write.mock.calls).toEqual([["finished"]]);
  vi.advanceTimersByTime(5000);
  writer.flush();
  expect(write.mock.calls).toEqual([["finished"]]);
});

test("flush writes a waiting snapshot at once, and nothing when none waits", () => {
  const write = vi.fn();
  const writer = createDeferredWriter<string | null>(write, 2000);
  writer.flush();
  expect(write).not.toHaveBeenCalled();
  writer.later(null);
  vi.advanceTimersByTime(1000);
  writer.flush();
  expect(write.mock.calls).toEqual([[null]]);

  // After a flush, a new snapshot waits a whole interval again.
  writer.later("next");
  vi.advanceTimersByTime(1999);
  expect(write).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  expect(write).toHaveBeenLastCalledWith("next");
});
