import { beforeEach, expect, test, vi } from "vitest";
import mermaid from "mermaid";
import { hostileDiagramCases } from "./__fixtures__/hostileDiagrams";
import { isSelfContainedSvg, renderMermaidSvgResult } from "./mermaidRender";

// The cleaning is switched off: every source reaches the separate check as
// it was written. Whatever the check lets through is what Mermaid would see.
vi.mock("./mermaidSourceClean", () => ({ withoutSourceConfiguration: (source: string) => source }));

vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(async () => ({ svg: '<svg id="aperture-diagram-1" viewBox="0 0 10 10"><g></g></svg>' })),
    mermaidAPI: { getSiteConfig: () => ({}) },
  },
}));

function hasEventAttribute(svg: string): boolean {
  const parsed = new DOMParser().parseFromString(svg, "text/html");
  return Array.from(parsed.body.querySelectorAll("*")).some((element) =>
    Array.from(element.attributes).some((attribute) => /^on/i.test(attribute.name)),
  );
}

beforeEach(() => {
  vi.mocked(mermaid.render).mockClear();
});

/** What would load, read the way a browser and Mermaid read codes (written
 * apart from the check, for the test). */
function loads(source: string): boolean {
  const spelled = source
    .replace(/&#x([0-9a-f]+);?/gi, (_m, hex: string) => String.fromCodePoint(parseInt(hex, 16) || 32))
    .replace(/[&#]#?(\d+);?/g, (_m, digits: string) => String.fromCodePoint(Number(digits) || 32))
    .replace(/[&#](lt|lpar);/gi, (_m, name: string) => (name.toLowerCase() === "lt" ? "<" : "("));
  return /url\s*\(|image(?:-set)?\s*\(|<[a-z]|%\s*%\s*\{|@\{[^}]*\bimg\b|@import|^\s*-{3}\s*$/im.test(spelled);
}

test("with the cleaning switched off, no hostile source that loads is ever handed to Mermaid", async () => {
  const cases = hostileDiagramCases(29).filter((hostile) => hostile.kind === "loads");
  expect(cases.length).toBeGreaterThan(1_000);
  const reached: string[] = [];
  for (const hostile of cases) {
    vi.mocked(mermaid.render).mockClear();
    const result = await renderMermaidSvgResult(hostile.source, false);
    // The repair pass and the palette may rewrite a source into something
    // harmless that Mermaid then sees; nothing that loads ever reaches it.
    for (const [, handed] of vi.mocked(mermaid.render).mock.calls) if (loads(handed)) reached.push(hostile.name);
    // Whatever is shown instead is Aperture's own drawing or the notice.
    // Its words are only text (escaped): it loads nothing and runs nothing.
    if (result.svg) expect(isSelfContainedSvg(result.svg) && !hasEventAttribute(result.svg), hostile.name).toBe(true);
  }
  expect(reached).toEqual([]);
}, 120_000);

test("an ordinary diagram still reaches Mermaid", async () => {
  await renderMermaidSvgResult("flowchart LR\n  A --> B", false);
  expect(mermaid.render).toHaveBeenCalledTimes(1);
});
