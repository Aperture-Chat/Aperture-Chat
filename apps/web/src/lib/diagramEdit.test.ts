import { expect, test } from "vitest";
import {
  addDiagramNode,
  canMoveDiagramNode,
  moveDiagramNode,
  parseDiagramModel,
  removeDiagramNode,
  updateDiagramNodeText,
} from "./diagramEdit";

const SAMPLE = `flowchart TB
  ALDEN["\`**ALDEN L. HARLAN**
  Settlor · Grantor\`"]:::principal
  RLT["\`**Alden Revocable Trust**
  2017 · Kansas law\`"]:::taxable
  CST["Credit Shelter Trust"]
  KIDS["Four children<br/>Quinn · Riley"]

  ALDEN ==> RLT
  RLT -. "if disclaimed" .-> CST
  CST --> KIDS

  classDef principal fill:#123a5c,stroke:#0b2b45,color:#ffffff
  classDef taxable fill:#eef4fa,stroke:#b9cbdc,color:#0c1a26
  style CST stroke-dasharray: 4
  class CST,KIDS taxable
`;

test("parseDiagramModel reads markdown-string, plain, and <br/> labels", () => {
  const model = parseDiagramModel(SAMPLE);
  expect(model.editable).toBe(true);
  expect(model.nodes.map((node) => node.id)).toEqual(["ALDEN", "RLT", "CST", "KIDS"]);
  expect(model.nodes[0]).toMatchObject({ title: "ALDEN L. HARLAN", detail: "Settlor · Grantor" });
  expect(model.nodes[2]).toMatchObject({ title: "Credit Shelter Trust", detail: "" });
  expect(model.nodes[3]).toMatchObject({ title: "Four children", detail: "Quinn · Riley" });
});

test("non-flowchart sources are not box-editable", () => {
  expect(parseDiagramModel("pie\n  \"A\": 10\n  \"B\": 20").editable).toBe(false);
  expect(parseDiagramModel("sequenceDiagram\n  A->>B: hi").editable).toBe(false);
});

test("updateDiagramNodeText rewrites one label and keeps class suffixes", () => {
  const next = updateDiagramNodeText(SAMPLE, "RLT", "Revocable Trust", "Amended 2026\nMissouri law");
  expect(next).toContain('RLT["`**Revocable Trust**\nAmended 2026\nMissouri law`"]:::taxable');
  expect(next).toContain("ALDEN L. HARLAN");
  expect(next).toContain("classDef principal");
  // A plain single-line edit stays a plain quoted label.
  const plain = updateDiagramNodeText(SAMPLE, "CST", "Shelter Trust", "");
  expect(plain).toContain('CST["Shelter Trust"]');
  expect(updateDiagramNodeText(SAMPLE, "NOPE", "x", "")).toBeNull();
});

test("updateDiagramNodeText sanitizes characters that would break the label", () => {
  const next = updateDiagramNodeText(SAMPLE, "CST", 'Say "hi" `now`', "");
  expect(next).toContain("CST[\"Say 'hi' 'now'\"]");
});

test("removeDiagramNode drops the node, its edges, styles, and class entries", () => {
  const next = removeDiagramNode(SAMPLE, "CST");
  expect(next).not.toContain("Credit Shelter Trust");
  expect(next).not.toContain("if disclaimed");
  expect(next).not.toContain("CST --> KIDS");
  expect(next).not.toContain("style CST");
  expect(next).toContain("class KIDS taxable");
  expect(next).toContain("ALDEN ==> RLT");
  const model = parseDiagramModel(next);
  expect(model.nodes.map((node) => node.id)).toEqual(["ALDEN", "RLT", "KIDS"]);
});

test("removeDiagramNode drops a class statement once it has no members left", () => {
  const next = removeDiagramNode(removeDiagramNode(SAMPLE, "CST"), "KIDS");
  expect(next).not.toContain("class KIDS");
  expect(next).not.toContain("class  taxable");
  expect(next).toContain("classDef taxable");
});

test("removeDiagramNode never matches ids inside label text", () => {
  const source = 'flowchart LR\n  A["CST is mentioned here"]\n  CST["Real box"]\n  A --> CST\n';
  const next = removeDiagramNode(source, "CST");
  expect(next).toContain('A["CST is mentioned here"]');
  expect(next).not.toContain("Real box");
  expect(next).not.toContain("A --> CST");
});

test("addDiagramNode appends a connected box with a fresh id", () => {
  const added = addDiagramNode(SAMPLE, "Trust Protector", "Marcus T. Field", "RLT");
  expect(added.id).toBe("BOX1");
  expect(added.source).toContain('BOX1["`**Trust Protector**\nMarcus T. Field`"]');
  expect(added.source).toContain("RLT --> BOX1");
  const again = addDiagramNode(added.source, "Second", "", undefined);
  expect(again.id).toBe("BOX2");
  expect(again.source).toContain('BOX2["Second"]');
  expect(parseDiagramModel(again.source).nodes.map((node) => node.id)).toContain("BOX2");
});

// Models usually name a box where it is first joined: `A["Label"] --> B["Label"]`.
const INLINE = `flowchart TB
    A["Peptide Therapeutics"] --> B["Amylin-class"]
    A --> C["GnRH-derived"]
    A --> D[Somatostatin mimics]
    F{Safe enough?} -->|Yes, with oversight| G[Human review] --> H(Deploy)
`;

test("boxes named inside arrows are editable boxes", () => {
  const model = parseDiagramModel(INLINE);
  expect(model.nodes.map((node) => [node.id, node.title])).toEqual([
    ["A", "Peptide Therapeutics"],
    ["B", "Amylin-class"],
    ["C", "GnRH-derived"],
    ["D", "Somatostatin mimics"],
    ["F", "Safe enough?"],
    ["G", "Human review"],
    ["H", "Deploy"],
  ]);
});

test("renaming a box named inside an arrow rewrites that label only", () => {
  const next = updateDiagramNodeText(INLINE, "G", "Clinician review", "")!;
  expect(next).toContain('F{Safe enough?} -->|Yes, with oversight| G["Clinician review"] --> H(Deploy)');
  expect(parseDiagramModel(next).nodes.find((node) => node.id === "H")?.title).toBe("Deploy");
});

test("removing a box keeps the names of the boxes it was joined to", () => {
  const next = removeDiagramNode(INLINE, "B");
  const titles = parseDiagramModel(next).nodes.map((node) => node.title);
  expect(titles).toEqual(["Peptide Therapeutics", "GnRH-derived", "Somatostatin mimics", "Safe enough?", "Human review", "Deploy"]);
  expect(next).not.toContain("Amylin");
  expect(next).not.toMatch(/-->\s*B\b/);
});

test("moving a box up puts it before the box above it, labels intact", () => {
  const up = moveDiagramNode(INLINE, "C", -1);
  expect(parseDiagramModel(up).nodes.map((node) => node.id)).toEqual(["A", "C", "B", "D", "F", "G", "H"]);
  expect(parseDiagramModel(up).nodes.find((node) => node.id === "C")?.title).toBe("GnRH-derived");
  const down = moveDiagramNode(INLINE, "B", 1);
  expect(parseDiagramModel(down).nodes.map((node) => node.id)).toEqual(["A", "C", "B", "D", "F", "G", "H"]);
});

test("a box only moves among the boxes of its own group", () => {
  const grouped = `flowchart LR
    subgraph P1["Phase 1"]
      A1["Bithynia"] --> A2["Anatolia"]
    end
    subgraph P2["Phase 2"]
      B1["Egypt"] --> B2["Hungary"]
    end
`;
  expect(moveDiagramNode(grouped, "B1", -1)).toBe(grouped);
  const moved = moveDiagramNode(grouped, "B2", -1);
  expect(parseDiagramModel(moved).nodes.map((node) => node.id)).toEqual(["A1", "A2", "B2", "B1"]);
  // The moved box is still inside its group.
  const inside = moved.slice(moved.indexOf("subgraph P2"), moved.lastIndexOf("end"));
  expect(inside).toContain('B2["Hungary"]');
  expect(canMoveDiagramNode(grouped, "B1", -1)).toBe(false);
  expect(canMoveDiagramNode(grouped, "A1", -1)).toBe(false);
  expect(canMoveDiagramNode(grouped, "A2", -1)).toBe(true);
});

test("a box named with a Mermaid keyword is never written out as that keyword", () => {
  const source = "flowchart TD\n    start --> process\n    process --> end";
  expect(parseDiagramModel(source).nodes.map((node) => node.id)).toEqual(["start", "process"]);
  expect(moveDiagramNode(source, "process", -1)).not.toMatch(/^\s*end\s*$/m);
});

test("front matter above the flowchart is not read as boxes", () => {
  const source = "---\ntitle: Release flow\nconfig:\n  theme: dark\n---\nflowchart LR\n    A[Plan] --> B[Build] --> C[Ship]";
  expect(parseDiagramModel(source).nodes.map((node) => node.title)).toEqual(["Plan", "Build", "Ship"]);
  expect(moveDiagramNode(source, "C", -1)).toMatch(/^---\ntitle: Release flow\nconfig:\n {2}theme: dark\n---\nflowchart LR\n/);
});

test("ids written with spaces are not guessed at as separate boxes", () => {
  const source = "flowchart TD\n    User Login --> Dashboard\n    Dashboard --> Account Settings";
  expect(parseDiagramModel(source).editable).toBe(false);
});

test("arrows and comments the drawing repairs read the same way in the list", () => {
  expect(parseDiagramModel("flowchart LR\n    Intake -> Review -> Decision").nodes.map((node) => node.id)).toEqual(["Intake", "Review", "Decision"]);
  expect(parseDiagramModel("graph LR\n    Idea → Prototype → Launch").nodes.map((node) => node.id)).toEqual(["Idea", "Prototype", "Launch"]);
  const commented = "flowchart LR\n    // inputs\n    A[Input] --> B[Process]\n    B --> C[Output] // final";
  expect(parseDiagramModel(commented).nodes.map((node) => node.title)).toEqual(["Input", "Process", "Output"]);
});

const titles = (source: string) => parseDiagramModel(source).nodes.map((node) => `${node.id}:${node.title}`);

test("boxes are read however the statement is spaced, joined, or labelled", () => {
  expect(titles("flowchart LR\nA[One] --> B[Two]")).toEqual(["A:One", "B:Two"]);
  expect(titles("flowchart LR\n  A&B --> C")).toEqual(["A:A", "B:B", "C:C"]);
  expect(titles("flowchart LR\n  A & B --> C")).toEqual(["A:A", "B:B", "C:C"]);
  expect(titles("flowchart LR\n  A -->|yes|B[Bee]")).toEqual(["A:A", "B:Bee"]);
  expect(titles("flowchart LR\n  A -- yes --> C[See]")).toEqual(["A:A", "C:See"]);
});

test("words inside a markdown label are never read as boxes, even with quotes in them", () => {
  const source = 'flowchart LR\n  A["`**Plan**\n  say "B --> C" now`"] --> D';
  expect(titles(source)).toEqual(["A:Plan", "D:D"]);
  expect(parseDiagramModel(source).nodes[0].detail).toBe('say "B --> C" now');
});

test("labels with only quotes or blank lines read as plain words", () => {
  expect(titles('flowchart LR\n  A[""] --> B["`x`"] --> C["<br/>Top<br/><br/>"]')).toEqual(["A:", "B:x", "C:Top"]);
});

test("settings written above the flowchart are never read as boxes; settings that never close stop the list", () => {
  expect(titles("---\nconfig:\n  flowchart:\n    curve: basis\n---\nflowchart LR\n  A[x] --> B[y]")).toEqual(["A:x", "B:y"]);
  expect(parseDiagramModel("---\ntitle: x\nflowchart LR\n  A --> B").editable).toBe(false);
});

test("a box named in two places is renamed in both; a box never named gets its name where it first appears", () => {
  expect(updateDiagramNodeText("flowchart LR\n  A[x] --> B\n  A[x] --> C", "A", "Longer name", "")).toBe(
    'flowchart LR\n  A["Longer name"] --> B\n  A["Longer name"] --> C',
  );
  expect(updateDiagramNodeText("flowchart LR\n  A --> B\n  B --> C", "B", "Bee", "")).toBe('flowchart LR\n  A --> B["Bee"]\n  B --> C');
});

test("removing a box keeps each other box once, named where it was named", () => {
  expect(removeDiagramNode("flowchart LR\n  A[a] --> B[b] --> C[c]\n  C --> D", "B")).toBe("flowchart LR\n  A[a]\n  C[c]\n  C --> D");
  expect(removeDiagramNode("flowchart LR\n  A[a] --> B[b] --> A", "B")).toBe("flowchart LR\n  A[a]");
  expect(removeDiagramNode("flowchart LR\n  A --> B[b]\n  A --> C", "B")).toBe("flowchart LR\n  A --> C");
  expect(removeDiagramNode("flowchart LR\n  A --> B\n  class A,B big\n  class C big", "A")).toBe("flowchart LR\n  B\n  class B big\n  class C big");
});

const GROUPED = 'flowchart TB\n  subgraph G[Group]\n    A["One"] --> B["Two"]\n  end\n  C["Three"]\n  G --> C';

test("a box moves only within its group, and a group is not a box", () => {
  expect(parseDiagramModel(GROUPED).nodes.map((node) => node.id)).toEqual(["A", "B", "C"]);
  expect([canMoveDiagramNode(GROUPED, "A", -1), canMoveDiagramNode(GROUPED, "A", 1)]).toEqual([false, true]);
  expect([canMoveDiagramNode(GROUPED, "B", -1), canMoveDiagramNode(GROUPED, "B", 1)]).toEqual([true, false]);
  expect([canMoveDiagramNode(GROUPED, "C", -1), canMoveDiagramNode(GROUPED, "C", 1)]).toEqual([false, false]);
  expect(canMoveDiagramNode(GROUPED, "Z", 1)).toBe(false);
  expect(canMoveDiagramNode('pie\n  "A" : 1', "A", 1)).toBe(false);
  expect(moveDiagramNode(GROUPED, "Z", 1)).toBe(GROUPED);
});

test("a second move rewrites the order the first move wrote", () => {
  const once = moveDiagramNode(GROUPED, "B", -1);
  expect(once).toBe('flowchart TB\n  subgraph G[Group]\n    B\n    A\n    A["One"] --> B["Two"]\n  end\n  C["Three"]\n  G --> C');
  expect(moveDiagramNode(once, "B", 1)).toBe('flowchart TB\n  subgraph G[Group]\n    A\n    B\n    A["One"] --> B["Two"]\n  end\n  C["Three"]\n  G --> C');
});

test("a box named on a line of its own is not taken for an order written by a move", () => {
  const source = 'flowchart TB\n  A["One"]\n  B["Two"]\n  A --> B';
  expect(moveDiagramNode(source, "B", -1)).toBe('flowchart TB\n  B\n  A\n  A["One"]\n  B["Two"]\n  A --> B');
});

test("a move leaves a box named alone in another group where it is", () => {
  const source = "flowchart TB\n  A --> B\n  subgraph S\n    C\n  end";
  expect(moveDiagramNode(source, "B", -1)).toBe("flowchart TB\n  B\n  A\n  A --> B\n  subgraph S\n    C\n  end");
});

test("a class list without the removed box is kept as written", () => {
  expect(removeDiagramNode("flowchart LR\n  A --> B --> C\n  class A, B big", "C")).toBe("flowchart LR\n  A --> B\n  class A, B big");
});

test("an empty markdown label is empty", () => {
  expect(titles('flowchart LR\n  C["``"] --> D')).toEqual(["C:", "D:D"]);
});

test("removing a box keeps the arrows between the other boxes of its chain", () => {
  const without = (line: string, id: string) => removeDiagramNode(`flowchart LR\n  ${line}`, id).split("\n").slice(1);
  expect(without("A --> B --> C", "C")).toEqual(["  A --> B"]);
  expect(without("A -->|yes| B --> C", "C")).toEqual(["  A -->|yes| B"]);
  expect(without("A & B --> C", "B")).toEqual(["  A --> C"]);
  expect(without("A & B --> C", "A")).toEqual(["  B --> C"]);
  expect(without("X --> B & A --> C", "B")).toEqual(["  X --> A --> C"]);
  expect(without("A --> B --> C", "B")).toEqual(["  A", "  C"]);
});

test("a quote inside a markdown label never ends the statement at a line break", () => {
  const source = 'flowchart LR\n  A["`it is 5" tall\nwide`"] --> B';
  expect(parseDiagramModel(source).nodes.map((node) => [node.id, node.title, node.detail])).toEqual([
    ["A", 'it is 5" tall', "wide"],
    ["B", "B", ""],
  ]);
});

test("a closing bracket inside a quoted label is part of the label", () => {
  expect(titles('flowchart LR\n  A["Step ] one"] --> B')).toEqual(["A:Step ] one", "B:B"]);
});

test("blank lines at the end of a label leave no details", () => {
  expect(parseDiagramModel('flowchart LR\n  C["<br/>Top<br/><br/>"]').nodes[0]).toMatchObject({ title: "Top", detail: "" });
});
