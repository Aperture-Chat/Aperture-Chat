import { beforeEach, expect, test, vi } from "vitest";
import mermaid from "mermaid";
import { diagramPalette } from "./diagramTheme";
import { isSelfContainedSvg, polishMermaidSvg, renderMermaidSvgResult } from "./mermaidRender";

vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    parse: vi.fn().mockResolvedValue(true),
    render: vi.fn(),
    mermaidAPI: { getSiteConfig: () => ({ themeCSS: "", fontFamily: "", htmlLabels: false, layout: "dagre", secure: [] }) },
  },
}));

beforeEach(() => {
  vi.mocked(mermaid.render).mockReset();
});

test("a rejected source is repaired and rendered by Mermaid before any fallback", async () => {
  vi.mocked(mermaid.render).mockImplementation(async (_id: string, source: string) => {
    if (source.includes("(init)]")) throw new Error("Parse error on line 2");
    return { svg: '<svg viewBox="0 0 10 10" aria-roledescription="flowchart-v2"><g></g></svg>' } as never;
  });
  const result = await renderMermaidSvgResult("graph TD\n  A[Start (init)] --> B", false);
  expect(result.fallback).toBeFalsy();
  expect(result.svg).toContain("flowchart-v2");
  const sources = vi.mocked(mermaid.render).mock.calls.map((call) => call[1]);
  expect(sources[1]).toContain('A["Start (init)"]');
});

test("when repair cannot help, the figure falls back to Aperture's drawing", async () => {
  vi.mocked(mermaid.render).mockRejectedValue(new Error("boom"));
  const result = await renderMermaidSvgResult("flowchart LR\n  A[Start] --> B[Finish]", false);
  expect(result.fallback).toBe(true);
  expect(result.svg).toContain("Start");
  expect(result.svg).toContain("Finish");
});

test("timelines and mind maps use Aperture's renderers without Mermaid", async () => {
  const timeline = await renderMermaidSvgResult("timeline\n  title Launch\n  2025 : Beta\n  2026 : GA", false);
  expect(timeline.svg).toContain("Launch");
  const mindmap = await renderMermaidSvgResult("mindmap\n  root((Plan))\n    Guilds (Esnaf)", false);
  expect(mindmap.svg).toContain("Guilds (Esnaf)");
  expect(mermaid.render).not.toHaveBeenCalled();
});

test("bar charts get slim rounded bars anchored on zero, gridlines, and line markers", () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" aria-roledescription="xychart">
    <g class="main"><g class="plot">
      <g class="bar-plot-0"><rect x="100" y="60" width="40" height="190" fill="#0b8fa0"/><rect x="200" y="200" width="40" height="50" fill="#0b8fa0"/></g>
      <g class="line-plot-1"><path d="M 120,120 L 220,140" stroke="#eb6834" fill="none"/></g>
    </g>
    <g class="bottom-axis"><g class="axis-line"><path d="M 60,250 L 380,250" stroke="#b9c7cd"/></g></g>
    <g class="left-axis"><g class="axisl-line"><path d="M 60,20 L 60,250" stroke="#b9c7cd"/></g>
      <g class="label"><text transform="translate(55, 60)">40</text><text transform="translate(55, 150)">0</text><text transform="translate(55, 250)">-20</text></g>
      <g class="ticks"><path d="M 55,60 L 60,60"/></g></g>
    </g></svg>`;
  const polished = polishMermaidSvg(svg, diagramPalette(false));
  expect(polished).not.toMatch(/<rect x="100"/);
  // Positive bar rises from the zero line (y=150) to its value (y=60)…
  expect(polished).toMatch(/d="M106\.4,150V64Q/);
  // …and the negative bar (top at y=200, below zero) hangs from zero.
  expect(polished).toMatch(/d="M206\.4,150H233\.6V196Q/);
  expect(polished).toContain("aperture-gridlines");
  expect(polished).toContain("aperture-zero-line");
  expect(polished.match(/<circle/g)).toHaveLength(2);
});

test("HTML labels are replaced with SVG text so rasterization never taints", () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><g><foreignObject x="10" y="10" width="120" height="30"><div xmlns="http://www.w3.org/1999/xhtml">Create account</div></foreignObject></g></svg>`;
  const polished = polishMermaidSvg(svg, diagramPalette(false));
  expect(polished).not.toContain("foreignObject");
  expect(polished).toContain("Create account");
});

test("no configuration key can be set by a source: Mermaid's secure list holds every one", async () => {
  vi.mocked(mermaid.render).mockResolvedValue({ svg: '<svg viewBox="0 0 10 10"><g></g></svg>' } as never);
  await renderMermaidSvgResult("flowchart LR\n  A --> B", true);
  const config = vi.mocked(mermaid.initialize).mock.calls.at(-1)?.[0] as Record<string, unknown> & { secure: string[] };
  for (const key of [...Object.keys(config), "themeCSS", "fontFamily", "htmlLabels", "layout", "securityLevel", "maxTextSize", "maxEdges"]) {
    expect(config.secure).toContain(key);
  }
});

test("a repaired copy is held to the same source rule as the first", async () => {
  vi.mocked(mermaid.render).mockImplementation(async (_id: string, source: string) => {
    if (source.includes("(x)]")) throw new Error("Parse error on line 2");
    return { svg: '<svg viewBox="0 0 10 10"><g></g></svg>' } as never;
  });
  await renderMermaidSvgResult('graph TD\n  A[Go (x)] --> B@{ img: "https://evil.example/a.png" }\n%%{init: {"themeCSS": "x"}}%%', false);
  const sources = vi.mocked(mermaid.render).mock.calls.map((call) => call[1]);
  expect(sources).toHaveLength(2);
  for (const source of sources) expect(source).not.toMatch(/evil\.example|%%\{/);
});

test("a drawing that would load anything is never put on the page", async () => {
  vi.mocked(mermaid.render).mockResolvedValue({
    svg: '<svg viewBox="0 0 10 10"><image href="https://evil.example/a.png"/><text>Start</text></svg>',
  } as never);
  const result = await renderMermaidSvgResult("flowchart LR\n  A[Start] --> B[Finish]", false);
  expect(result.svg).not.toContain("evil.example");
  expect(result.fallback).toBe(true);
});

test.each([
  ['<svg><image href="https://x.example/a.png"/></svg>', false],
  ['<svg><image xlink:href="//x.example/a.png"/></svg>', false],
  ['<svg><use href="other.svg#a"/></svg>', false],
  ['<svg><style>.a{background:url(https://x.example/a.png)}</style></svg>', false],
  ['<svg><style>.a{background:url( "x.png")}</style></svg>', false],
  ['<svg><style>@import "x.css";</style></svg>', false],
  ['<svg><style>.a{background:image-set("x.png" 1x)}</style></svg>', false],
  ['<svg><g style="mask:u\\72l(x.png)"></g></svg>', false],
  ['<svg><foreignObject><img src="x.png"></foreignObject></svg>', false],
  ['<svg><path marker-end="url(#arrow)" fill="url(&quot;#grad&quot;)"/><use href="#a"/><a href="https://example.com"><text>Link</text></a></svg>', true],
])("%s is self-contained: %s", (svg, expected) => {
  expect(isSelfContainedSvg(svg)).toBe(expected);
});

test("a mind map or timeline past the bound is neither drawn nor handed to Mermaid", async () => {
  const ideas = Array.from({ length: 600 }, (_, index) => `    Idea ${index}`).join("\n");
  const periods = Array.from({ length: 600 }, (_, index) => `  ${1400 + index} : Event ${index}`).join("\n");
  for (const source of [`mindmap\n  root((Topic))\n${ideas}`, `timeline\n${periods}`]) {
    const result = await renderMermaidSvgResult(source, false);
    expect(result.svg).toBeNull();
    expect(result.error).toBe("This diagram is too large to draw.");
  }
  expect(mermaid.render).not.toHaveBeenCalled();
});
