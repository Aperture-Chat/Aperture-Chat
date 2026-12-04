import { describe, expect, test } from "vitest";
import reviewerCases from "./__fixtures__/reviewerDiagramCases.json";
import { hostileDiagramCases } from "./__fixtures__/hostileDiagrams";
import { SAMPLES, sampleSource } from "./__fixtures__/mermaidTypeSamples";
import { mermaidSourceAllowed } from "./mermaidGate";
import { withoutSourceConfiguration } from "./mermaidSourceClean";
import { convertDotToMermaid, convertPlantUmlToMermaid } from "./textDiagrams";

/** Reviewer cases that load nothing (a link, a class list, a plain word that
 * looks like an address); the drawing's cleaning handles their links. */
const HARMLESS = new Set([
  "gantt-click", "md-link-label", "sankey-url", "xychart-url", "arch-url-icon", "mindmap-icon", "radar-url",
  "treemap-url", "css-state-classdef-div", "css-flow-classDef-comma-body", "css-flow-style-comma-div",
  "css-flow-classDef-fontface", "css-class-classDef-comma", "click-href-self", "click-href-default",
  "seq-link-inspect", "puml-include-and-link", "puml-seq-inject-link",
  // The Graphviz converter writes these as plain boxes and arrows already.
  "dot-rejoin-img", "dot-style-injection", "dot-href-font", "dot-html-img-label",
]);

type ReviewerCase = { lang: string; name: string; source: string };

/** The Mermaid a reviewer case becomes, with no cleaning at all. */
function asMermaid({ lang, source }: ReviewerCase): string | null {
  if (lang === "mermaid") return source;
  if (lang === "dot") return convertDotToMermaid(source)?.source ?? null;
  if (lang === "plantuml") return convertPlantUmlToMermaid(source)?.source ?? null;
  return null;
}

describe("the check alone, with the cleaning switched off", () => {
  test("refuses every reviewer case that would load or reach outside the drawing", () => {
    const passed = (reviewerCases as ReviewerCase[])
      .filter((reviewerCase) => !HARMLESS.has(reviewerCase.name))
      .map((reviewerCase) => ({ name: reviewerCase.name, mermaid: asMermaid(reviewerCase) }))
      .filter(({ mermaid }) => mermaid !== null && mermaidSourceAllowed(mermaid));
    expect(passed.map(({ name }) => name)).toEqual([]);
  });

  test("refuses every generated hostile source that loads, in every type, spelling, and depth", () => {
    const cases = hostileDiagramCases(7).filter((hostile) => hostile.kind === "loads");
    expect(cases.length).toBeGreaterThan(5_000);
    const passed = cases.filter((hostile) => mermaidSourceAllowed(hostile.source)).map((hostile) => hostile.name);
    expect(passed).toEqual([]);
  });
});

describe("the check after the cleaning", () => {
  test("what the cleaning keeps of a hostile source is either refused or loads nothing", () => {
    for (const hostile of hostileDiagramCases(11)) {
      const cleaned = withoutSourceConfiguration(hostile.source);
      if (!mermaidSourceAllowed(cleaned)) continue;
      expect(cleaned, hostile.name).not.toMatch(/url\s*\(|<[a-z]|%%\{|@\{[^}]*\bimg\b/i);
    }
  });
});

describe("ordinary diagrams pass", () => {
  test("one of every type Mermaid draws", () => {
    const refused = SAMPLES.filter((sample) => !mermaidSourceAllowed(withoutSourceConfiguration(sampleSource(sample))));
    expect(refused.map((sample) => sample.type)).toEqual([]);
  });

  test("line breaks, class annotations, colours, titles, and node data with listed keys", () => {
    for (const source of [
      'flowchart LR\n  A["One<br>Two<br/>Three"] --> B',
      "classDiagram\n  class Shape {\n    <<interface>>\n    +area() double\n  }",
      "flowchart LR\n  A --> B\n  classDef hot fill:#f96,stroke:rgb(10, 20, 30),stroke-width:2px\n  class A hot\n  style B fill:hsl(200, 50%, 50%)",
      '---\ntitle: "Our plan"\n---\nflowchart LR\n  A --> B',
      'flowchart LR\n  A@{ shape: rounded, label: "Start: 9am" } --> B',
      "sequenceDiagram\n  A->>B: x < y and y > z",
      "flowchart LR\n  A[\\Parallel/] --> B[/Other\\]",
    ]) {
      expect(mermaidSourceAllowed(source), source).toBe(true);
    }
  });
});

describe("each rule", () => {
  test.each([
    ["a directive", "%%{init: {}}%%\nflowchart LR\n A-->B"],
    ["a spaced directive", "% %\t{wrap}%%\nflowchart LR\n A-->B"],
    ["front matter", "---\nconfig:\n  htmlLabels: true\n---\nflowchart LR\n A-->B"],
    ["front matter after our title", '---\ntitle: "x"\n---\n---\nconfig: {}\n---\nflowchart LR\n A-->B'],
    ["an address in a style", "flowchart LR\n A-->B\n style A fill:URL ( x )"],
    ["a spelled-out address", "flowchart LR\n A-->B\n style A fill:url&#40;x&#41;"],
    ["a code inside a code", "flowchart LR\n A-->B\n style A fill:url&amp;#40;x)"],
    ["Mermaid's own code", "flowchart LR\n A-->B\n style A fill:url#40;x#41;"],
    ["image-set", "flowchart LR\n A-->B\n style A fill:image-set(x 1x)"],
    ["an import", "flowchart LR\n A-->B\n %% @import x"],
    ["a tag", 'flowchart LR\n A["<b>x</b>"]-->B'],
    ["a spelled-out tag", 'flowchart LR\n A["&lt;img src=x&gt;"]-->B'],
    ["a backslash in a style line", "flowchart LR\n A-->B\n style A fill:r\\65 d"],
    ["a brace in a style statement", "stateDiagram-v2\n A-->B\n classdef x fill:red;}div{color:red"],
    ["a selector in a class name", "flowchart LR\n A-->B\n classDef x,#page display:none"],
    ["a property that reaches out", "flowchart LR\n A-->B\n classDef x position:fixed"],
    ["an unlisted node data key", 'flowchart LR\n A@{ img: "x" }-->B'],
    ["an icon shape", "flowchart LR\n A@{ shape: icon }-->B"],
    ["node data that never closes", 'flowchart LR\n A@{ label: "x" -->B'],
    ["node data that is not key: value", "flowchart LR\n A@{bad}-->B"],
    ["blocks that would join up", 'flowchart LR\n A@@{x: 1}{ img: "y" }-->B'],
    ["a script address", 'flowchart LR\n A-->B\n click A "javascript:alert(1)"'],
  ])("%s is refused", (_name, source) => {
    expect(mermaidSourceAllowed(source)).toBe(false);
  });

  test("an empty source is refused", () => {
    expect(mermaidSourceAllowed("  \n ")).toBe(false);
  });
});

describe("its own cost", () => {
  test("stays linear on long runs of what it looks for", () => {
    for (const unit of ["@", "@{", "@{ a: 1 }", "{", "%", "% ", "<<", "update", "---\n", "\\", ";style a ", ":::", "&#"]) {
      const source = `flowchart LR\n${unit.repeat(Math.ceil(60_000 / unit.length))}`;
      const started = performance.now();
      mermaidSourceAllowed(source);
      expect(performance.now() - started, unit).toBeLessThan(250);
    }
  });
});
