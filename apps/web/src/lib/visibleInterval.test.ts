import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { startVisibleInterval } from "./visibleInterval";

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
});

afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
});

test("ticks on schedule while visible, pauses while hidden, and catches up at once on return", () => {
  const tick = vi.fn();
  const stop = startVisibleInterval(tick, 1000);
  vi.advanceTimersByTime(3000);
  expect(tick).toHaveBeenCalledTimes(3);

  setVisibility("hidden");
  vi.advanceTimersByTime(60_000);
  expect(tick).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(0);

  setVisibility("visible");
  expect(tick).toHaveBeenCalledTimes(4);
  vi.advanceTimersByTime(1000);
  expect(tick).toHaveBeenCalledTimes(5);

  // A repeated "visible" does not tick twice or start a second timer.
  setVisibility("visible");
  expect(tick).toHaveBeenCalledTimes(5);
  expect(vi.getTimerCount()).toBe(1);

  stop();
  setVisibility("hidden");
  setVisibility("visible");
  vi.advanceTimersByTime(5000);
  expect(tick).toHaveBeenCalledTimes(5);
  expect(vi.getTimerCount()).toBe(0);
});

test("started in a hidden tab, it waits for the tab to show and then ticks at once", () => {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
  const tick = vi.fn();
  const stop = startVisibleInterval(tick, 1000);
  vi.advanceTimersByTime(10_000);
  expect(tick).not.toHaveBeenCalled();
  setVisibility("visible");
  expect(tick).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1000);
  expect(tick).toHaveBeenCalledTimes(2);
  stop();
});
