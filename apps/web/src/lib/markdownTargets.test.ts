import { expect, test } from "vitest";
import { replaceMarkdownTargets } from "./markdownTargets";

// The patterns the scanner replaced (they cost time in proportion to the
// square of a line's length): its matches must stay exactly theirs.

const ADDRESS = String.raw`(https?:\/\/[^)\s]+|\/api\/[^)\s]+)`;
const TITLE = String.raw`(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?`;
const ESCAPED = String.raw`(?:\s+(?:&quot;(?:(?!&quot;).)*&quot;|'[^']*'|\([^)]*\)))?`;
const picture = (title: string) => new RegExp(String.raw`!\[([^\]]*)\]\(` + ADDRESS + title + String.raw`\)`, "gi");
const link = (title: string) => new RegExp(String.raw`\[([^\]]+)\]\(` + ADDRESS + title + String.raw`\)`, "gi");

function rnd(seed: number) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
const P = ["!", "[", "]", "(", ")", "![", "](", "http://", "HTTPS://", "/api/", "/API/", "x", "a b", " ", "\t", "\n", " ", '"', "'", "&quot;", "&quot", "t", "  "];

test("the scanner finds exactly what the patterns found", () => {
  const r = rnd(1);
  const render = (label: string, url: string) => `<${label}|${url}>`;
  for (let i = 0; i < 20_000; i += 1) {
    let text = "";
    const n = Math.floor(r() * 16);
    for (let k = 0; k < n; k += 1) text += P[Math.floor(r() * P.length)]!;
    const q = JSON.stringify(text);
    for (const [kind, make] of [["picture", picture], ["link", link]] as const) {
      expect(replaceMarkdownTargets(text, kind, "plain", render), `${kind} plain ${q}`).toBe(text.replace(make(TITLE), (_m, a: string, u: string) => render(a, u)));
      expect(replaceMarkdownTargets(text, kind, "escaped", render), `${kind} escaped ${q}`).toBe(text.replace(make(ESCAPED), (_m, a: string, u: string) => render(a, u)));
    }
  }
}, 600_000);

test("long runs read at once", () => {
  for (const unit of ["![](HTTP://P", "[(", "[a](http://x", "[a](http://x \"", "[a](http://x &quot;", "](", "[a](http://x (", "![a](/api/b '"]) {
    const text = unit.repeat(Math.ceil(1_000_000 / unit.length));
    const started = performance.now();
    replaceMarkdownTargets(text, "picture", "escaped", () => "");
    replaceMarkdownTargets(text, "link", "plain", () => "");
    expect(performance.now() - started, unit).toBeLessThan(1_500);
  }
});
