import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "vitest";

// Vitest empties `.css?raw` imports, so the real rules come from disk.
const source = (name: string) => readFileSync(resolve(process.cwd(), "src", name), "utf8");
const sheet = () => source("chat-speakers.css");

/** Every `selector { body }` pair in the sheet, at any nesting depth. */
function rules(css: string): { selector: string; body: string }[] {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    selector: match[1].trim(),
    body: match[2],
  }));
}

function declared(css: string, selector: string, property: string): string {
  const values = rules(css)
    .filter((rule) => rule.selector === selector)
    .map((rule) => new RegExp(`(?:^|[\\s;])${property}:\\s*([^;]+);`).exec(rule.body)?.[1].trim())
    .filter(Boolean);
  expect(values, `${selector} sets ${property}`).not.toHaveLength(0);
  return values[0] as string;
}

test("the app loads the speaker styles, and the phone layer still has the last word", () => {
  const imports = source("main.tsx");
  const speakers = imports.indexOf('import "./chat-speakers.css";');
  expect(speakers).toBeGreaterThanOrEqual(0);
  expect(speakers).toBeLessThan(imports.indexOf('import "./mobile.css";'));
});

test("the reader's line is a neutral gray and the reply's line is the workspace accent: no third hue", () => {
  const reply = declared(sheet(), ".message-list", "--speaker-line-agent");
  const reader = declared(sheet(), ".message-list", "--speaker-line-you");
  expect(reply).toContain("var(--speaker-accent)");
  expect(reader).toContain("var(--muted)");
  expect(reader).not.toContain("--speaker-accent");
  // Every colour in the sheet is a platform token, black, or white.
  const literals = sheet().replace(/\/\*[\s\S]*?\*\//g, "").match(/#[0-9a-f]{3,8}\b|oklch\(/gi) ?? [];
  expect(literals.filter((value) => !/^#(000|fff)$/i.test(value))).toEqual([]);
});

test("each line leaves in its own speaker's tone and arrives in the next speaker's", () => {
  expect(declared(sheet(), ".message-list > .user-message", "--stream-tone")).toBe("var(--speaker-line-you)");
  expect(declared(sheet(), ".message-list > .assistant-message", "--stream-tone")).toBe("var(--speaker-line-agent)");
  expect(declared(sheet(), ".message-list > .message:has(+ .user-message)", "--stream-next")).toBe("var(--speaker-line-you)");
  expect(declared(sheet(), ".message-list > .message:has(+ .assistant-message)", "--stream-next")).toBe(
    "var(--speaker-line-agent)",
  );
});

test("the reader's turns are set to the right of the replies, and the line is a hairline", () => {
  expect(declared(sheet(), ".message-list > .user-message", "margin-left")).toBe("var(--speaker-indent)");
  expect(parseFloat(declared(sheet(), ".message-list", "--speaker-indent"))).toBeGreaterThanOrEqual(20);
  expect(parseFloat(declared(sheet(), ".message-list", "--speaker-line"))).toBeLessThanOrEqual(1.5);
});

test("a stream is drawn only from a turn that has another turn after it", () => {
  const drawn = rules(sheet()).filter((rule) => /::(before|after)/.test(rule.selector));
  expect(drawn.length).toBeGreaterThan(0);
  for (const rule of drawn) {
    for (const selector of rule.selector.split(",")) {
      expect(selector, "a stream needs a following turn").toMatch(/:has\(\+ \.(message|assistant-message|user-message)\b/);
    }
  }
});

test("the user's turn is carved into the page: an edge, a sunken floor, and an inner shadow", () => {
  const well = ".message-list > .user-message > .message-body";
  expect(declared(sheet(), well, "border")).toContain("var(--speaker-well-edge)");
  expect(declared(sheet(), well, "background")).toBe("var(--speaker-well)");
  expect(declared(sheet(), well, "box-shadow")).toBe("var(--speaker-well-shadow)");
  expect(declared(sheet(), ".message-list", "--speaker-well-shadow")).toContain("inset");
});

test("the stream only moves for readers who have not asked for reduced motion", () => {
  const css = sheet().replace(/\/\*[\s\S]*?\*\//g, "");
  const guard = css.indexOf("@media (prefers-reduced-motion: no-preference)");
  expect(guard).toBeGreaterThanOrEqual(0);
  const firstMotion = css.search(/animation(-name)?:|@keyframes/);
  expect(firstMotion).toBeGreaterThan(guard);
});
