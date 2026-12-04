import { expect, test } from "vitest";
import { headerIndex, isUp, leadingSpace, swap } from "./diagramOutlineTypes";

test("the header is the first statement past front matter, blank lines, and comments", () => {
  expect(headerIndex(["", "%% note", "pie"])).toBe(2);
  expect(headerIndex(["---", "---", "pie"])).toBe(2);
  expect(headerIndex(["---", "title: x", "---", "", "pie"])).toBe(4);
  expect(headerIndex(["---", "title: x", "pie"])).toBe(-1);
  expect(headerIndex(["", "%% only a note"])).toBe(-1);
});

test("swap trades two items only when both are in the list", () => {
  const list = ["a", "b", "c"];
  expect([swap(list, 0, 1), swap(list, 2, 1)]).toEqual([true, true]);
  expect(list).toEqual(["b", "c", "a"]);
  expect([swap(list, 0, -1), swap(list, -1, 0), swap(list, 2, 3), swap(list, 3, 2)]).toEqual([false, false, false, false]);
  expect(list).toEqual(["b", "c", "a"]);
});

test("moves up are -1; indents are the spaces and tabs a line starts with", () => {
  expect([isUp(-1), isUp(1)]).toEqual([true, false]);
  expect([leadingSpace("  \tA --> B "), leadingSpace("A"), leadingSpace("   ")]).toEqual(["  \t", "", "   "]);
});
