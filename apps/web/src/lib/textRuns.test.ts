import { expect, test } from "vitest";
import { longestRun, replaceSpans, valueAfterHead, withoutLeading, withoutRuns, withoutTrailing } from "./textRuns";

test("trims only the given characters, from the ends asked for", () => {
  expect(withoutTrailing("a;; \n\n", "\n")).toBe("a;; ");
  expect(withoutTrailing(";;", ";")).toBe("");
  expect(withoutLeading("__a_b__", "_")).toBe("a_b__");
  expect(withoutRuns("__a_b__", "_")).toBe("a_b");
  expect(withoutRuns("", "_")).toBe("");
});

test("reads a value after a head, or from the next line that holds anything", () => {
  expect(valueAfterHead("flowchart\n  title:  Plan  ", /^\s*title\s*:/)).toBe("Plan  ");
  expect(valueAfterHead("title:\n\n   Next one", /^\s*title\s*:/)).toBe("Next one");
  expect(valueAfterHead("title:", /^\s*title\s*:/)).toBeUndefined();
  expect(valueAfterHead("x\ny", /^\s*title\s*:/)).toBeUndefined();
});

test("finds the longest run", () => {
  expect(longestRun("a``b```c`", "`")).toBe(3);
  expect(longestRun("none", "`")).toBe(0);
});

test("each helper stays linear on a long run", () => {
  const run = `${"\n".repeat(1_000_000)}x${" ".repeat(1_000_000)}`;
  const started = performance.now();
  withoutTrailing(run, " \n");
  withoutLeading(run, "\n");
  valueAfterHead(run, /^\s*title\s*:/);
  longestRun(run, "\n");
  expect(performance.now() - started).toBeLessThan(1_000);
});

function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

test("spans match what the lazy expression matched, on thousands of strings", () => {
  const random = seeded(3);
  const pieces = ["$", "$$", "\\", "\\[", "\\]", "\\(", "\\)", "x", " ", "<!--", "-->", "-", ">", "\n"];
  const kinds = [
    { open: "$$", close: "$$", least: 1 },
    { open: "\\[", close: "\\]", least: 1 },
    { open: "\\(", close: "\\)", least: 1 },
  ];
  const comment = [{ open: "<!--", close: "-->", least: 0 }];
  for (let n = 0; n < 5_000; n += 1) {
    const text = Array.from({ length: Math.floor(random() * 14) }, () => pieces[Math.floor(random() * pieces.length)]!).join("");
    const expected = text.replace(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)/g, (_m, a?: string, b?: string, c?: string) =>
      a !== undefined ? `[0:${a}]` : b !== undefined ? `[1:${b}]` : `[2:${c}]`,
    );
    expect(replaceSpans(text, kinds, (kind, inner) => `[${kind}:${inner}]`), JSON.stringify(text)).toBe(expected);
    expect(replaceSpans(text, comment, () => " "), JSON.stringify(text)).toBe(text.replace(/<!--[\s\S]*?-->/g, " "));
  }
});

test("spans stay linear on openers that never close", () => {
  const started = performance.now();
  replaceSpans("\\[x$$".repeat(200_000), [{ open: "$$", close: "$$", least: 1 }, { open: "\\[", close: "\\]", least: 1 }], () => "");
  replaceSpans("<!--".repeat(200_000), [{ open: "<!--", close: "-->", least: 0 }], () => "");
  expect(performance.now() - started).toBeLessThan(1_000);
});
