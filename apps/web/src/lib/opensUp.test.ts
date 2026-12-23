import { expect, test, vi } from "vitest";
import { opensUp } from "./opensUp";

const button = (top: number) => {
  const element = document.createElement("button");
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({ top, bottom: top + 30 } as DOMRect);
  return element;
};

test.each([
  ["room below", 100, 200, false],
  ["exactly enough room below", 768 - 230, 200, false],
  ["one pixel short below, room above", 768 - 229, 200, true],
  ["no room either way, so the page can scroll to it", 400, 500, false],
])("%s", (_words, top, height, up) => {
  expect(window.innerHeight).toBe(768);
  expect(opensUp(button(top), height)).toBe(up);
});
