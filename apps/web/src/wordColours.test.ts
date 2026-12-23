import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// Colours that are used for words (a status, a warning, a delete button) have
// to be readable on every surface they are drawn on, in both themes. Dark mode
// once kept light mode's green, orange, red and blue, which are too dim there.

const sheet = (name: string) => readFileSync(`${process.cwd()}/src/${name}`, "utf8");

/** The plain #rrggbb tokens of one theme, the later sheet over the earlier. */
function tokens(theme: ":root" | ".theme-dark"): Record<string, string> {
  const found: Record<string, string> = {};
  for (const css of [sheet("styles.css"), sheet("workspace-refresh.css")]) {
    for (const block of css.matchAll(new RegExp(`^${theme.replace(".", "\\.")} \\{([^}]*)\\}`, "gm"))) {
      for (const [, name, value] of block[1].matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/gi)) found[name] = value;
    }
  }
  return found;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(one: string, other: string): number {
  const [light, dark] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

const WORDS = ["green", "red", "muted", "faint", "text", "text-strong", "warning-text"];
const light = tokens(":root");
const dark = { ...light, ...tokens(".theme-dark") };

test.each(WORDS.concat("orange", "blue", "amber"))("--%s can be read as words on every dark surface", (name) => {
  for (const surface of ["bg", "surface", "surface-soft", "surface-sunken", "rail"]) {
    expect(contrast(dark[name], dark[surface]), `--${name} on --${surface}`).toBeGreaterThanOrEqual(4.5);
  }
});

test.each(WORDS)("--%s can be read as words on light mode's page and cards", (name) => {
  for (const surface of ["bg", "surface"]) {
    expect(contrast(light[name], light[surface]), `--${name} on --${surface}`).toBeGreaterThanOrEqual(4.5);
  }
});
