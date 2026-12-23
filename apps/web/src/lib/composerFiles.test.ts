import { act, renderHook } from "@testing-library/react";
import type { DragEvent } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useFileDrop } from "./composerFiles";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const drag = (target = document.body) =>
  ({ target, preventDefault: vi.fn(), dataTransfer: { types: ["Files"], files: [], items: [] } }) as unknown as DragEvent;

test("a drag that ends without a word, as when it is cancelled, takes the drop state with it", () => {
  const { result } = renderHook(() => useFileDrop(vi.fn()));
  act(() => result.current.dropHandlers.onDragEnter(drag()));
  for (let held = 0; held < 10; held += 1) {
    act(() => { vi.advanceTimersByTime(400); });
    act(() => result.current.dropHandlers.onDragOver(drag()));
  }
  expect(result.current.dragging).toBe(true);
  act(() => { vi.advanceTimersByTime(1500); });
  expect(result.current.dragging).toBe(false);
  // Still held after all: the page was only too busy to say so.
  act(() => result.current.dropHandlers.onDragOver(drag()));
  expect(result.current.dragging).toBe(true);
});

test("nothing is left ticking once the files are dropped or the screen is gone", () => {
  const { result, unmount } = renderHook(() => useFileDrop(vi.fn()));
  act(() => result.current.dropHandlers.onDragEnter(drag()));
  act(() => result.current.dropHandlers.onDrop(drag()));
  expect(vi.getTimerCount()).toBe(0);
  act(() => result.current.dropHandlers.onDragEnter(drag()));
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

const lease = new File(["words"], "lease.txt");
const item = (over: object) => ({ kind: "file", getAsFile: () => lease, ...over });

test.each([
  ["files from a browser that lists only files", { files: [lease], items: [] }, false],
  ["a file beside words", { files: [], items: [item({}), { kind: "string" }] }, false],
  ["a file beside a folder, which cannot be read", { files: [], items: [item({ webkitGetAsEntry: () => ({ isDirectory: false }) }), item({ webkitGetAsEntry: () => ({ isDirectory: true }) })] }, true],
])("a drop hands over %s", (_name, data, hasFolder) => {
  const dropped = vi.fn();
  const { result } = renderHook(() => useFileDrop(dropped));
  act(() => result.current.dropHandlers.onDrop({ ...drag(), dataTransfer: { types: ["Files"], ...data } } as unknown as DragEvent));
  expect(dropped).toHaveBeenCalledExactlyOnceWith({ files: [lease], hasFolder });
});
