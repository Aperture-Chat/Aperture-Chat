// One small valid source per diagram type that Mermaid 11.17.0 detects (the
// list read from node_modules/mermaid/dist/mermaid.core.mjs detectors:
// c4, flowchart, flowchart-v2, flowchart-elk, swimlane, er, gitGraph, gantt,
// info, pie, quadrantChart, xychart, requirement, sequence, class,
// classDiagram, state, stateDiagram, journey, timeline, mindmap, kanban,
// sankey, packet, radar, block, treeView, architecture, eventmodeling,
// ishikawa, venn, treemap, wardley, cynefin, railroad, railroadEbnf,
// railroadAbnf, railroadPeg). Each has a STYLE marker where styling lines go
// and a LABEL marker where a node label goes.
export type Sample = { type: string; source: string };

export const SAMPLES: Sample[] = [
  { type: "flowchart", source: "flowchart LR\n  A[LABEL] --> B(Second)\n  B --> C{Check}\nSTYLE" },
  { type: "graph", source: "graph TD\n  A[LABEL] --> B\nSTYLE" },
  { type: "flowchart-elk", source: "flowchart-elk TD\n  A[LABEL] --> B\nSTYLE" },
  { type: "sequence", source: "sequenceDiagram\n  participant A as LABEL\n  A->>B: hello\n  B-->>A: done\nSTYLE" },
  { type: "class", source: "classDiagram\n  class Animal {\n    +int age\n    +LABEL()\n  }\n  Animal <|-- Duck\nSTYLE" },
  { type: "class-v2", source: "classDiagram-v2\n  class Animal\n  Animal : LABEL\nSTYLE" },
  { type: "state", source: "stateDiagram\n  [*] --> Still\n  Still --> Moving : LABEL\nSTYLE" },
  { type: "state-v2", source: "stateDiagram-v2\n  [*] --> Still\n  Still --> Moving : LABEL\n  Moving --> [*]\nSTYLE" },
  { type: "er", source: "erDiagram\n  CUSTOMER ||--o{ ORDER : LABEL\nSTYLE" },
  { type: "journey", source: "journey\n  title LABEL\n  section Work\n    Make tea: 5: Me\nSTYLE" },
  { type: "gantt", source: "gantt\n  title LABEL\n  dateFormat YYYY-MM-DD\n  section S\n  Task1 :a1, 2024-01-01, 5d\nSTYLE" },
  { type: "pie", source: "pie title LABEL\n  \"Dogs\" : 40\n  \"Cats\" : 60\nSTYLE" },
  { type: "quadrant", source: "quadrantChart\n  title LABEL\n  x-axis Low --> High\n  y-axis Low --> High\n  Point A: [0.3, 0.6]\nSTYLE" },
  { type: "requirement", source: "requirementDiagram\n  requirement test_req {\n    id: 1\n    text: LABEL\n    risk: high\n    verifymethod: test\n  }\n  element test_entity {\n    type: simulation\n  }\n  test_entity - satisfies -> test_req\nSTYLE" },
  { type: "gitGraph", source: "gitGraph\n  commit id: \"LABEL\"\n  branch dev\n  commit\n  checkout main\n  merge dev\nSTYLE" },
  { type: "mindmap", source: "mindmap\n  root((LABEL))\n    One\n    Two\nSTYLE" },
  { type: "timeline", source: "timeline\n  title LABEL\n  2020 : One\n  2021 : Two\nSTYLE" },
  { type: "sankey", source: "sankey-beta\nA,B,10\nB,C,5\nSTYLE" },
  { type: "xychart", source: "xychart-beta\n  title \"LABEL\"\n  x-axis [a, b, c]\n  bar [1, 2, 3]\nSTYLE" },
  { type: "block", source: "block-beta\n  columns 2\n  a[\"LABEL\"] b\nSTYLE" },
  { type: "packet", source: "packet-beta\n  0-15: \"LABEL\"\n  16-31: \"Two\"\nSTYLE" },
  { type: "kanban", source: "kanban\n  Todo\n    id1[LABEL]\n  Done\n    id2[Two]\nSTYLE" },
  { type: "architecture", source: "architecture-beta\n  group api(cloud)[LABEL]\n  service db(database)[Database] in api\n  service server(server)[Server] in api\n  db:L -- R:server\nSTYLE" },
  { type: "radar", source: "radar-beta\n  title LABEL\n  axis a, b, c\n  curve one{1, 2, 3}\nSTYLE" },
  { type: "treemap", source: "treemap-beta\n\"LABEL\"\n  \"Leaf\": 10\n  \"Other\": 5\nSTYLE" },
  { type: "c4", source: "C4Context\n  title LABEL\n  Person(a, \"A\")\n  System(b, \"B\")\n  Rel(a, b, \"uses\")\nSTYLE" },
  { type: "info", source: "info\nSTYLE" },
  { type: "swimlane", source: "swimlane-beta\n  lane A\n    a[LABEL]\n  lane B\n    b[Two]\n  a --> b\nSTYLE" },
  { type: "treeView", source: "treeView-beta\n  LABEL\n    child\nSTYLE" },
  { type: "eventmodeling", source: "eventmodeling\n  tf 01 ui LABEL\n  tf 02 cmd Two\nSTYLE" },
  { type: "ishikawa", source: "ishikawa-beta\n  LABEL\n    Cause one\n    Cause two\nSTYLE" },
  { type: "venn", source: "venn-beta\n  set A[\"LABEL\"]\n  set B\n  union A,B\nSTYLE" },
  { type: "wardley", source: "wardley-beta\n  title LABEL\n  component One [0.5, 0.5]\nSTYLE" },
  { type: "cynefin", source: "cynefin-beta\n  clear: LABEL\nSTYLE" },
  { type: "railroad", source: "railroad-beta\n  rule = \"LABEL\" ;\nSTYLE" },
  { type: "railroad-ebnf", source: "railroad-ebnf-beta\n  rule = \"LABEL\" ;\nSTYLE" },
  { type: "railroad-abnf", source: "railroad-abnf-beta\n  rule = \"LABEL\"\nSTYLE" },
  { type: "railroad-peg", source: "railroad-peg-beta\n  rule <- \"LABEL\"\nSTYLE" },
];

export function sampleSource(sample: Sample, label = "Hello", style = ""): string {
  return sample.source.replace("LABEL", label).replace("STYLE", style);
}
