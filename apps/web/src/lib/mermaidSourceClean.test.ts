import { describe, expect, test } from "vitest";
import { hostileDiagramCases } from "./__fixtures__/hostileDiagrams";
import { SAMPLES, sampleSource } from "./__fixtures__/mermaidTypeSamples";
import { safeStyleList, withoutSourceConfiguration } from "./mermaidSourceClean";

describe("nothing removed joins what was on either side", () => {
  test("removed node data becomes a space, so nested blocks never join up", () => {
    for (let depth = 1; depth <= 6; depth += 1) {
      const source = `flowchart LR\n  A${"@".repeat(depth + 1)}${"{bad}".repeat(depth)}{ img: "https://x/p.png" } --> B`;
      const cleaned = withoutSourceConfiguration(source);
      expect(cleaned, `depth ${depth}`).not.toMatch(/@\{[^}]*img/);
      expect(cleaned).toContain("--> B");
    }
  });

  test("a removed directive inside a word leaves the word broken", () => {
    expect(withoutSourceConfiguration("flowchart LR\n  A --> B\n  style A fill:u%%{x}%%rl(https://x)")).not.toMatch(/url\(/i);
  });

  test("a directive joined from removed parts is broken apart", () => {
    expect(withoutSourceConfiguration('%%@{bad}{init: {"htmlLabels": true}}%%\nflowchart LR\n  A --> B')).not.toMatch(/%\s*%\s*\{/);
  });

  test("cleaning again changes nothing", () => {
    for (const hostile of hostileDiagramCases(13)) {
      const once = withoutSourceConfiguration(hostile.source);
      expect(withoutSourceConfiguration(once), hostile.name).toBe(once);
    }
  });
});

describe("styling is rebuilt from what is known", () => {
  test("known properties with colours, numbers, lengths, and keywords stay", () => {
    expect(safeStyleList("fill:#f96,stroke:rgb(10, 20, 30),stroke-width:2px,stroke-dasharray: 5 5,color:white")).toBe(
      "fill:#f96,stroke:rgb(10, 20, 30),stroke-width:2px,stroke-dasharray:5 5,color:white",
    );
  });

  test.each([
    ["an address", "background-image:url(https://x)"],
    ["an escape", "fill:r\\65 d"],
    ["a function", "fill:var(--x)"],
    ["an unknown property", "position:fixed"],
    ["a quoted word", 'font-family:"Evil"'],
    ["a brace", "fill:red}body{color:red"],
  ])("%s goes", (_name, declaration) => {
    expect(safeStyleList(declaration)).toBe("");
  });

  test("every style statement, in any letter case, keeps only what is known", () => {
    const cleaned = withoutSourceConfiguration(
      "stateDiagram-v2\n  [*] --> A\n  CLASSDEF bad fill:red;}div{display:none\n  ClassDef ok fill:#fff,background-image:url(x)\n  style A,#page fill:red\n  LinkStyle 0 stroke:blue",
    );
    expect(cleaned).toContain("CLASSDEF bad fill:red");
    expect(cleaned).not.toContain("div{");
    expect(cleaned).toContain("ClassDef ok fill:#fff");
    expect(cleaned).not.toContain("url(");
    expect(cleaned).not.toContain("#page");
    expect(cleaned).toContain("LinkStyle 0 stroke:blue");
  });

  test("class marks keep a plain name", () => {
    expect(withoutSourceConfiguration("flowchart LR\n  A:::x}body{color:red} --> B")).not.toContain("}body{");
    expect(withoutSourceConfiguration("flowchart LR\n  A:::hot --> B")).toContain("A:::hot --> B");
  });

  test("C4 style calls keep plain values, over several lines too", () => {
    const cleaned = withoutSourceConfiguration('C4Context\n  Person(a, "A")\n  UpdateElementStyle(a,\n    $bgColor="url(https://x)", $fontColor="red")');
    expect(cleaned).not.toContain("url(");
    expect(cleaned).toContain('$fontColor="red"');
  });

  test("quadrant points keep known style keys", () => {
    const cleaned = withoutSourceConfiguration("quadrantChart\n  Point A: [0.3, 0.6] radius: 10, color: url(x), stroke-width: 2px");
    expect(cleaned).toContain("Point A: [0.3, 0.6] radius: 10, stroke-width: 2px");
  });
});

describe("node data is rebuilt from what is known", () => {
  test("listed keys with plain values stay", () => {
    expect(withoutSourceConfiguration('flowchart LR\n  A@{ shape: rounded, label: "Start" } --> B')).toContain('A@{ shape: rounded, label: "Start" } --> B');
  });

  test("a picture key, an icon shape, or a quoted brace drops the whole block", () => {
    for (const data of ['{ img: "x", label: "a" }', "{ shape: icon }", "{ label: 'x}', img: \"y\" }"]) {
      expect(withoutSourceConfiguration(`flowchart LR\n  A@${data} --> B`)).not.toMatch(/@\{/);
    }
  });
});

describe("ordinary diagrams are untouched", () => {
  test("one of every type comes through the same", () => {
    for (const sample of SAMPLES) {
      const source = sampleSource(sample);
      expect(withoutSourceConfiguration(source), sample.type).toBe(source);
    }
  });
});

describe("its own cost", () => {
  test("stays linear on long runs of what it looks for", () => {
    for (const unit of ["@{", "@{ a: 1 }", ";style a fill:red", "classDef a fill:red,", ":::x", "UpdateElementStyle(", "%%{", "a: [1] radius: 1,"]) {
      const source = `quadrantChart\n${unit.repeat(Math.ceil(60_000 / unit.length))}`;
      const started = performance.now();
      withoutSourceConfiguration(source);
      expect(performance.now() - started, unit).toBeLessThan(500);
    }
  });
});
