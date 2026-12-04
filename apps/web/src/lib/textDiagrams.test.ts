import { DiagramTooLarge } from "./diagramLimits";
import { expect, test } from "vitest";
import {
  convertDotToMermaid,
  convertPlantUmlToMermaid,
  convertTextDiagram,
  looksLikeBoxArt,
} from "./textDiagrams";

test("arrow-chain notes become a flowchart and keep their prose as notes", () => {
  const converted = convertTextDiagram(
    [
      "Simplified passive decay-heat removal idea:",
      "",
      " Reactor core → Reactor vessel → Heat exchanger/wall → Air or water tank → Environment",
      "",
      "No powered pump is required in the most basic passive cooling mode.",
    ].join("\n"),
  );
  expect(converted?.source).toContain("title: Simplified passive decay-heat removal idea");
  expect(converted?.source).toMatch(/^---[\s\S]*flowchart LR/);
  expect(converted?.source).toContain('"Reactor core"');
  expect(converted?.source).toContain('"Environment"');
  expect(converted?.notes).toEqual(["No powered pump is required in the most basic passive cooling mode."]);
});

test("headed chains become stacked groups, and a loop closes on its first step", () => {
  const converted = convertTextDiagram(
    [
      "Traditional loop-type PWR:",
      "Reactor vessel → Large pipe → Steam generator → Large pipe → Pump → Reactor vessel",
      "",
      "Integral SMR:",
      "[Core + steam generators + pressurizer + internal circulation] inside one vessel",
    ].join("\n"),
  )!;
  expect(converted.source).toContain("flowchart TD");
  expect(converted.source).toContain('subgraph s1["Traditional loop-type PWR"]');
  expect(converted.source).toContain('subgraph s2["Integral SMR"]');
  expect(converted.source).toContain("s1 ~~~ s2");
  // "Large pipe" twice is two pipes; "Reactor vessel" at both ends is one node.
  const vessel = /(n\d+)\["Reactor vessel"\]/.exec(converted.source)?.[1];
  expect(converted.source).toContain(`--> ${vessel}["Reactor vessel"]`);
  const pipes = new Set([...converted.source.matchAll(/(n\d+)\["Large pipe"\]/g)].map((match) => match[1]));
  expect(pipes.size).toBe(2);
});

test("numbered layer lists stack as blocks and step lists flow", () => {
  const layers = convertTextDiagram("Layer 3: Vessel\nLayer 2: Cladding\nLayer 1: Fuel kernel")!;
  expect(layers.source).toContain("block-beta");
  expect(layers.source).toContain('"Layer 3 — Vessel"');
  expect(layers.source).toContain("style l3 fill:#12384a");
  const steps = convertTextDiagram("Step 1: Collect\nStep 2: Verify\nStep 3: Approve")!;
  expect(steps.source).toContain("flowchart LR");
  expect(steps.source).toContain("s2 --> s3");
});

test("box-drawing art becomes nodes joined by the drawn arrows", () => {
  const art = [
    "┌──────────┐      ┌──────────┐",
    "│  Client  │ ───▶ │   API    │",
    "└──────────┘      └──────────┘",
  ].join("\n");
  expect(looksLikeBoxArt(art)).toBe(true);
  const converted = convertTextDiagram(art)!;
  expect(converted.source).toContain('b1["Client"]');
  expect(converted.source).toContain('b2["API"]');
  expect(converted.source).toContain("b1 --> b2");

  const plus = [
    "+--------+     +---------+",
    "| Intake | --> | Triage  |",
    "+--------+     +---------+",
    "                    |",
    "                    v",
    "               +---------+",
    "               | Resolve |",
    "               +---------+",
  ].join("\n");
  const flow = convertTextDiagram(plus)!;
  expect(flow.source).toContain("b1 --> b2");
  expect(flow.source).toContain("b2 --> b3");
});

test("code, logs, and plain prose are never converted", () => {
  expect(convertTextDiagram("fn main() {\n    let x = obj->value;\n}")).toBeNull();
  expect(
    convertTextDiagram(
      "2026-10-05 12:01:22 INFO request -> /api/chat (200)\n2026-10-05 12:01:23 INFO request -> /api/drafts (201)",
    ),
  ).toBeNull();
  expect(convertTextDiagram("Outer layer\nMiddle layer\nInner core")).toBeNull();
  expect(convertTextDiagram("Revenue grew → fast")).toBeNull();
});

test("Graphviz DOT converts to a Mermaid flowchart with labels, styles, and direction", () => {
  const converted = convertDotToMermaid(
    'digraph G {\n  rankdir=LR;\n  intake [label="Intake"];\n  review [label="Legal review", shape=diamond];\n  intake -> review [label="submit"];\n  review -> reject [style=dashed];\n}',
  )!;
  expect(converted.source).toContain("flowchart LR");
  expect(converted.source).toContain('n1["Intake"]');
  expect(converted.source).toContain('n2{"Legal review"}');
  expect(converted.source).toContain('n1 -->|"submit"| n2');
  expect(converted.source).toContain("n2 -.-> n3");
});

test("PlantUML sequences convert to Mermaid sequence diagrams", () => {
  const converted = convertPlantUmlToMermaid(
    "@startuml\nactor User\nUser -> API: login\nAPI --> User: token\n@enduml",
  )!;
  expect(converted.source).toContain("sequenceDiagram");
  expect(converted.source).toContain("actor User");
  expect(converted.source).toContain("User->>API: login");
  expect(converted.source).toContain("API-->>User: token");
});

test("a Graphviz label holding brackets keeps its whole text, and nothing else becomes a box", () => {
  const converted = convertDotToMermaid('digraph { x [label="foo [bar]"]; x -> y [label="see [1]"] }')!;
  expect(converted.source).toContain('n1["foo [bar]"]');
  expect(converted.source).toContain('n1 -->|"see [1]"| n2');
  expect(converted.source).not.toContain("[label");
});

test("a Graphviz graph statement with several settings keeps each of them", () => {
  const converted = convertDotToMermaid('digraph { graph [rankdir=LR label="Overview"]; a -> b }')!;
  expect(converted.source).toMatch(/^---\ntitle: Overview\n---\nflowchart LR\n/);
});

test("a quoted Graphviz name in an arrow is one box, spaces and all", () => {
  const converted = convertDotToMermaid('digraph { "Front desk" -> "Back office" }')!;
  expect(converted.source).toContain('n1["Front desk"]');
  expect(converted.source).toContain('n2["Back office"]');
  expect(converted.source).toContain("n1 --> n2");
});

test("a Graphviz group beside an arrow draws an arrow from each of its names", () => {
  const converted = convertDotToMermaid('digraph { { a "b c" } -> d; e -> { f g } }')!;
  for (const arrow of ["n1 --> n2", "n3 --> n2", "n4 --> n5", "n4 --> n6"]) expect(converted.source).toContain(arrow);
  expect(converted.source).toContain('n3["b c"]');
});

test("a Graphviz HTML label shows its words, nested tags and all", () => {
  const converted = convertDotToMermaid("digraph { a [label=<<b>Bold</b> text>] }")!;
  expect(converted.source).toContain('n1["Bold text"]');
});

test("a Graphviz shape named after something every object has is no shape", () => {
  for (const shape of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
    expect(convertDotToMermaid(`digraph { a [shape=${shape}] }`)!.source).toContain('n1["a"]');
  }
});

test("Graphviz reading stays linear on long runs of what it looks for", () => {
  const units = ["/*", "graph ", "a [", 'a [k="', "a [k=<", "subgraph ", "a -> ", "{ ", "aaaa", "  "];
  for (const unit of units) {
    const text = `digraph {\n${unit.repeat(Math.ceil(200_000 / unit.length))}\n}`;
    const started = performance.now();
    try {
      convertDotToMermaid(text);
    } catch {
      // Past its bound a diagram is refused; only the time matters here.
    }
    expect(performance.now() - started, JSON.stringify(unit)).toBeLessThan(1_000);
  }
});

test("PlantUML reading stays linear on long lines of what it looks for", () => {
  const units = ["a ", "a.", "a -", "a ..", '"a', "participant a ", "participant a as b ", "note left of a ", "note over a,", "if (a", "  #a "];
  for (const unit of units) {
    const line = unit.repeat(Math.ceil(100_000 / unit.length));
    for (const text of [`@startuml\n${line}\nA -> B\n@enduml`, `@startuml\nparticipant ${line}\nA -> B\n@enduml`, `@startuml\nstart\n${line}\n@enduml`]) {
      const started = performance.now();
      try {
        convertPlantUmlToMermaid(text);
      } catch {
        // Past its bound a diagram is refused; only the time matters here.
      }
      expect(performance.now() - started, JSON.stringify(unit)).toBeLessThan(1_000);
    }
  }
});

test("a PlantUML arrow padded with spaces is read at once (the old pattern took 87 s at 1.2 KB)", () => {
  const gap = " ".repeat(20_000);
  for (const line of [`a${gap}->${gap}b${gap}!`, `a${gap}->${gap}b${gap}`, `"a${gap}"${gap}..>${gap}"b${gap}:`]) {
    const started = performance.now();
    convertPlantUmlToMermaid(`@startuml\n${line}\nA -> B\n@enduml`);
    expect(performance.now() - started).toBeLessThan(1_000);
  }
});

test("PlantUML spaces and quotes are read as before", () => {
  const convert = (line: string) => convertPlantUmlToMermaid(`@startuml\n${line}\nA -> B : x\n@enduml`)?.source.split("\n").slice(1, -1);
  expect(convert("Alice -\\\\ Bob : hi")).toEqual(["  Alice->>Bob: hi"]);
  expect(convert("stop->>  :of")).toEqual(["  participant P as ", "  stop->>P: of"]);
  expect(convert('actor "   #blue')).toEqual(["  actor _ as  "]);
  expect(convert("note right  : text")).toEqual(["  participant P as ", "  Note right of P: text"]);
  expect(convert("participant Long Name as L #red")).toEqual(["  participant L as Long Name"]);
});

/** A text drawing of `rows` by `columns` boxes, each with a word inside. */
function boxGrid(rows: number, columns: number): string {
  const edge = `+${"----+".repeat(columns)}`;
  const middle = (row: number) => `|${Array.from({ length: columns }, (_, column) => ` ${String.fromCharCode(97 + ((row + column) % 26))}${column % 10} |`).join("")}`;
  return [edge, ...Array.from({ length: rows }, (_, row) => [middle(row), edge]).flat()].join("\n");
}

test("a text drawing with more boxes than the bound is too large, and is found out at once", () => {
  expect(() => convertTextDiagram(boxGrid(30, 20))).toThrow(DiagramTooLarge);
  const huge = boxGrid(900, 30);
  expect(huge.length).toBeGreaterThan(200_000);
  const started = performance.now();
  expect(() => convertTextDiagram(huge)).toThrow(DiagramTooLarge);
  expect(performance.now() - started).toBeLessThan(1_000);
});

test("a text drawing at the bound is still drawn, in time", () => {
  const started = performance.now();
  const converted = convertTextDiagram(boxGrid(20, 25));
  expect(performance.now() - started).toBeLessThan(2_000);
  expect(converted?.source.split("\n").filter((line) => /^\s+b\d+\[/.test(line))).toHaveLength(500);
});

test("Graphviz statements full of quotes or node groups are split in one pass", () => {
  for (const unit of ['a [k="', "a {b} ", 'x -> "y\\" '] ) {
    const text = `digraph {\n${unit.repeat(Math.floor(249_000 / unit.length))}\n}`;
    const started = performance.now();
    try {
      convertDotToMermaid(text);
    } catch {
      // Past its bound a diagram is refused; only the time matters here.
    }
    expect(performance.now() - started, JSON.stringify(unit)).toBeLessThan(250);
  }
});

/** `count` boxes side by side, each `height` rows tall, or stacked one
 * under another, each `width` wide, with a word in each. */
function boxRow(count: number, height: number): string {
  const edge = "+---+".repeat(count);
  const word = Array.from({ length: count }, (_, index) => `|${String(index % 1000).padStart(3, "0")}|`).join("");
  const side = "|   |".repeat(count);
  return [edge, word, ...Array.from({ length: height - 3 }, () => side), edge].join("\n");
}

function boxStack(count: number, width: number): string {
  const edge = `+${"-".repeat(width - 2)}+`;
  return Array.from({ length: count }, (_, index) => [edge, `|${String(index).padEnd(width - 2)}|`, edge].join("\n")).join("\n");
}

test("arrows between many tall or stacked boxes are looked for in time", () => {
  for (const text of [boxRow(490, 100), boxStack(490, 160)]) {
    expect(text.length).toBeLessThan(250_000);
    const started = performance.now();
    convertTextDiagram(text);
    // About 0.2 s each alone (the old search took 111 s); room for a busy machine.
    expect(performance.now() - started).toBeLessThan(3_000);
  }
});
