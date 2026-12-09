import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "vitest";
import { avatarTurn } from "./components/UserAvatar";

// Vitest empties `.css?raw` imports, so the real rules come from disk.
const css = readFileSync(resolve(process.cwd(), "src", "workspace-refresh.css"), "utf8");

function irisRule(): string {
  const start = css.indexOf(".avatar-initials::before {");
  expect(start, "the iris rule").toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("\n}", start));
}

/** The drawing is one brand setting, so a rebranded build swaps a single value. */
function irisDrawing(): string {
  const match = /--avatar-pattern:\s*url\("data:image\/svg\+xml,([^"]+)"\);/.exec(css);
  expect(match, "the avatar pattern setting").not.toBeNull();
  return decodeURIComponent(match![1]);
}

test("the iris sits behind the initials and turns by the angle the avatar sets", () => {
  const rule = irisRule();
  expect(rule).toContain("background-image: var(--avatar-pattern)");
  expect(rule).toContain("transform: rotate(var(--avatar-turn, 0deg))");
  expect(rule).toContain("z-index: -1");
  expect(rule).toContain("pointer-events: none");
});

test("the iris only shades with white and black, so it follows any workspace accent", () => {
  const paints = [...irisDrawing().matchAll(/\b(?:fill|stroke|stop-color)='([^']+)'/g)].map((match) => match[1]);
  expect(paints.length).toBeGreaterThan(0);
  for (const paint of paints) {
    expect(paint).toMatch(/^(white|none|url\(#b\d\))$/);
  }
});

test("the iris has as many blades as the turn assumes: one full repeat is never exceeded", () => {
  const blades = irisDrawing().match(/fill='url\(#b\d\)'/g) ?? [];
  expect(blades).toHaveLength(5);
  const repeat = 360 / blades.length;
  for (const name of ["Jane Smith", "Josh Lee", "Maria Ortiz", "Sam Okafor", "Priya Natarajan", "Li Wei", "Ada"]) {
    expect(avatarTurn(name)).toBeLessThan(repeat);
  }
});
