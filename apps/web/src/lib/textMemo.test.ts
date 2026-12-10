import { expect, test, vi } from "vitest";
import { memoizeByText, memoizeByTextPair } from "./textMemo";

test("the same text is answered once and shares the answer", () => {
  const compute = vi.fn((text: string) => ({ words: text.split(" ") }));
  const words = memoizeByText(compute, { maxEntries: 4, maxChars: 1000 });
  const first = words("one two");
  expect(words("one two")).toBe(first);
  expect(compute).toHaveBeenCalledTimes(1);
  expect(words("three")).toEqual({ words: ["three"] });
  expect(compute).toHaveBeenCalledTimes(2);
});

test("a remembered null or undefined answer is not computed again", () => {
  const compute = vi.fn((): null => null);
  const nothing = memoizeByText(compute, { maxEntries: 4, maxChars: 1000 });
  expect(nothing("a")).toBeNull();
  expect(nothing("a")).toBeNull();
  expect(compute).toHaveBeenCalledTimes(1);
});

test("the least recently used answer goes first when the entry limit is reached", () => {
  const compute = vi.fn((text: string) => [text]);
  const cached = memoizeByText(compute, { maxEntries: 2, maxChars: 1000 });
  cached("a");
  cached("b");
  cached("a"); // a is now the most recent
  cached("c"); // evicts b
  compute.mockClear();
  cached("a");
  cached("c");
  expect(compute).not.toHaveBeenCalled();
  cached("b");
  expect(compute).toHaveBeenCalledTimes(1);
});

test("answers are kept only while their texts fit the character budget", () => {
  const compute = vi.fn((text: string) => [text.length]);
  const cached = memoizeByText(compute, { maxEntries: 10, maxChars: 10 });
  cached("aaaa");
  cached("bbbb");
  cached("cccc"); // 12 characters: aaaa goes
  compute.mockClear();
  cached("bbbb");
  cached("cccc");
  expect(compute).not.toHaveBeenCalled();
  cached("aaaa"); // computed again; bbbb, now the oldest, goes
  expect(compute).toHaveBeenCalledTimes(1);
  // A text past the whole budget is answered every time and never kept,
  // and does not push out what is kept.
  const long = "x".repeat(11);
  cached(long);
  cached(long);
  expect(compute).toHaveBeenCalledTimes(3);
  compute.mockClear();
  cached("cccc");
  cached("aaaa");
  expect(compute).not.toHaveBeenCalled();
});

test("a shared answer cannot be changed by one of its readers", () => {
  const blocks = memoizeByText((text: string) => [{ lines: [text] }], { maxEntries: 4, maxChars: 1000 });
  const answer = blocks("hello");
  expect(() => answer.push({ lines: [] })).toThrow(TypeError);
  expect(() => answer[0]!.lines.push("changed")).toThrow(TypeError);
  expect(blocks("hello")).toEqual([{ lines: ["hello"] }]);
});

test("a pair of texts is remembered as a pair, however its texts split", () => {
  const compute = vi.fn((language: string, body: string) => `${language}|${body}`);
  const fence = memoizeByTextPair(compute, { maxEntries: 8, maxChars: 1000 });
  expect(fence("ab", "c")).toBe("ab|c");
  expect(fence("a", "bc")).toBe("a|bc");
  expect(fence("", "2:abc")).toBe("|2:abc");
  expect(fence("12:", "x")).toBe("12:|x");
  expect(fence("ab", "c")).toBe("ab|c");
  expect(compute).toHaveBeenCalledTimes(4);
});

test("texts that exactly fill the budget, or the entry limit, are all kept", () => {
  const compute = vi.fn((text: string) => [text]);
  const cached = memoizeByText(compute, { maxEntries: 2, maxChars: 8 });
  cached("aaaa");
  cached("bbbb");
  compute.mockClear();
  cached("aaaa");
  cached("bbbb");
  expect(compute).not.toHaveBeenCalled();

  const whole = memoizeByText(compute, { maxEntries: 2, maxChars: 8 });
  whole("x".repeat(8));
  whole("x".repeat(8));
  expect(compute).toHaveBeenCalledTimes(1);
});

test("functions inside a shared answer are left as they are", () => {
  const handler = () => "ran";
  const kept = memoizeByText(() => ({ handler, list: [1] }), { maxEntries: 4, maxChars: 1000 });
  const answer = kept("a");
  expect(Object.isFrozen(answer.list)).toBe(true);
  expect(Object.isFrozen(handler)).toBe(false);
});
