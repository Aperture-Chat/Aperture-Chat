import { act, renderHook } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import { useDarkTheme } from "./useDarkTheme";

afterEach(() => {
  document.documentElement.classList.remove("theme-dark");
  vi.unstubAllGlobals();
});

test("every listener follows the theme through one shared observer, gone when nobody listens", async () => {
  let observers = 0;
  let connected = 0;
  const RealObserver = window.MutationObserver;
  class CountingObserver extends RealObserver {
    constructor(callback: MutationCallback) {
      super(callback);
      observers += 1;
    }
    observe(target: Node, options?: MutationObserverInit) {
      connected += 1;
      super.observe(target, options);
    }
    disconnect() {
      connected -= 1;
      super.disconnect();
    }
  }
  vi.stubGlobal("MutationObserver", CountingObserver);

  const first = renderHook(() => useDarkTheme());
  const second = renderHook(() => useDarkTheme());
  const third = renderHook(() => useDarkTheme());
  expect(first.result.current).toBe(false);
  expect(observers).toBe(1);
  expect(connected).toBe(1);

  await act(async () => {
    document.documentElement.classList.add("theme-dark");
  });
  expect([first, second, third].map((view) => view.result.current)).toEqual([true, true, true]);

  await act(async () => {
    document.documentElement.classList.remove("theme-dark");
  });
  expect(second.result.current).toBe(false);

  first.unmount();
  second.unmount();
  expect(connected).toBe(1);
  third.unmount();
  expect(connected).toBe(0);
});

function ThemeProbe() {
  return <span>{useDarkTheme() ? "dark" : "light"}</span>;
}

test("a page drawn on the server starts light", () => {
  document.documentElement.classList.add("theme-dark");
  expect(renderToString(<ThemeProbe />)).toContain("light");
});

test("without MutationObserver the theme is still read, and leaving does not fail", () => {
  vi.stubGlobal("MutationObserver", undefined);
  document.documentElement.classList.add("theme-dark");
  const view = renderHook(() => useDarkTheme());
  expect(view.result.current).toBe(true);
  expect(() => view.unmount()).not.toThrow();
});
