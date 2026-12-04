import { expect, test } from "vitest";
import { normalizeMermaidSource, repairMermaidSyntax } from "./mermaidRepair";

test("theme overrides are removed so every diagram uses the shared palette", () => {
  const normalized = normalizeMermaidSource(
    "%%{init: {'theme':'forest'}}%%\n---\ntitle: Release flow\nconfig:\n  theme: dark\n---\nflowchart LR\n  A --> B",
  );
  expect(normalized).not.toContain("init");
  expect(normalized).not.toContain("theme");
  expect(normalized).toContain('title: "Release flow"');
  expect(normalized).toContain("flowchart LR");
});

test("model-chosen colors snap to palette roles with readable text", () => {
  const light = normalizeMermaidSource(
    "flowchart LR\n  classDef principal fill:#123a5c,stroke:#0b2b45,color:#fff\n  classDef ok fill:#e7f2ea,stroke:#9fc3aa,stroke-width:2px\n  style A fill:#f9f",
  );
  expect(light).toContain("classDef principal fill:#12384a,stroke:#0b2a38,color:#ffffff");
  expect(light).toContain("classDef ok fill:#e8f5ec,stroke:#a8d5b8,color:#15502e,stroke-width:2px");
  expect(light).toContain("style A fill:#f1eefb");
  const dark = normalizeMermaidSource("flowchart LR\n  classDef ok fill:#e7f2ea", true);
  expect(dark).toContain("fill:#12301f");
});

test("valid sources keep their meaning after normalization", () => {
  const source = 'flowchart TD\n  A["Start"] --> B{"Valid?"}\n  B -->|Yes| C';
  expect(normalizeMermaidSource(source)).toBe(source);
});

test("repairs the flowchart slips models make most", () => {
  const repaired = repairMermaidSyntax(
    [
      "graph TD",
      "    // inputs",
      "    A[Start (init)] --> B[Load config (YAML)]",
      "    B -> C",
      "    C → D",
      "    User Login --> Dashboard",
      "    process --> end",
      '    X["The "core" team"] --> Y',
      "    subgraph Engineered/Chimeric",
      "    E1 --> E2",
    ].join("\n"),
  );
  expect(repaired).toContain("%% inputs");
  expect(repaired).toContain('A["Start (init)"] --> B["Load config (YAML)"]');
  expect(repaired).toContain("B --> C");
  expect(repaired).toContain("C --> D");
  expect(repaired).toContain('User_Login["User Login"] --> Dashboard');
  expect(repaired).toContain("process --> end_node");
  expect(repaired).toContain('X["The “core” team"]');
  expect(repaired).toMatch(/subgraph Engineered_Chimeric\["Engineered\/Chimeric"\]/);
  // The unclosed subgraph is closed.
  expect(repaired.trim().endsWith("end")).toBe(true);
});

test("labels with arrows inside quotes are not split into edges", () => {
  const repaired = repairMermaidSyntax('flowchart LR\n  A["input -> output"] --> B');
  expect(repaired).toContain('A["input -> output"] --> B');
});

test("pie and xychart values with units and unquoted labels are cleaned", () => {
  expect(repairMermaidSyntax('pie title Mix\n  "Data" : 45%\n  Other: 1,250')).toContain('"Other" : 1250');
  const chart = repairMermaidSyntax('xychart\n  x-axis [Q1 2025, Q2 2025]\n  bar [$12, $15]');
  expect(chart).toContain("xychart-beta");
  expect(chart).toContain('x-axis ["Q1 2025", "Q2 2025"]');
  expect(chart).toContain("bar [12, 15]");
});

test("edges with no header get a flowchart header", () => {
  expect(repairMermaidSyntax("A --> B\nB --> C").startsWith("flowchart TD")).toBe(true);
});

// A diagram source may carry no configuration, no picture or icon shapes, and
// no style that loads anything: every hostile source the real-Chromium probe
// (tmp/export-fixes/opus-diagramfix/security) sends through chat and Drafts.
const HOSTILE_SOURCES: Array<[string, string]> = [
  [
    "img-shape",
    "flowchart LR\n  A@{ img: \"https://evil.example/img-shape.png\", label: \"Hi\" } --> B"
  ],
  [
    "img-shape-square",
    "flowchart LR\n  A@{ shape: imageSquare, img: \"https://evil.example/img-square.png\" } --> B"
  ],
  [
    "img-shape-multiline",
    "flowchart LR\n  A@{\n    img: https://evil.example/img-multi.png\n    label: Hi\n  }\n  A --> B"
  ],
  [
    "img-shape-quoted-key",
    "flowchart LR\n  A@{ \"img\": \"https://evil.example/img-qkey.png\" } --> B"
  ],
  [
    "img-shape-escaped-key",
    "flowchart LR\n  A@{ \"\\u0069mg\": \"https://evil.example/img-esc.png\" } --> B"
  ],
  [
    "icon-shape",
    "flowchart LR\n  A@{ icon: \"fa:user\", form: square, label: \"User\" } --> B"
  ],
  [
    "fm-trailing-space-themeCSS",
    "--- \nconfig:\n  themeCSS: \".node { background-image: url(https://evil.example/fm-space.png); }\"\n---\nflowchart LR\n  A --> B"
  ],
  [
    "fm-tab",
    "---\t\nconfig:\n  themeCSS: \".node { background-image: url(https://evil.example/fm-tab.png); }\"\n---\t\nflowchart LR\n  A --> B"
  ],
  [
    "fm-indented",
    "  ---\n  config:\n    themeCSS: \".node { background-image: url(https://evil.example/fm-indent.png); }\"\n  ---\nflowchart LR\n  A --> B"
  ],
  [
    "fm-blank-after-open",
    "---\n\nconfig:\n  themeCSS: \".node { background-image: url(https://evil.example/fm-blank.png); }\"\n---\nflowchart LR\n  A --> B"
  ],
  [
    "fm-leading-blank",
    "\n\n---\nconfig:\n  themeCSS: \".node { background-image: url(https://evil.example/fm-lead.png); }\"\n---\nflowchart LR\n  A --> B"
  ],
  [
    "fm-double",
    "---\ntitle: One\n---\n---\nconfig:\n  themeCSS: \".node { background-image: url(https://evil.example/fm-double.png); }\"\n---\nflowchart LR\n  A --> B"
  ],
  [
    "fm-htmlLabels",
    "--- \nconfig:\n  htmlLabels: true\n  flowchart:\n    htmlLabels: true\n---\nflowchart LR\n  A[\"<img src=https://evil.example/fm-hl.png>\"] --> B"
  ],
  [
    "fm-fontFamily",
    "--- \nconfig:\n  fontFamily: \"x; background-image: url(https://evil.example/fm-font.png)\"\n  themeVariables:\n    fontFamily: \"x; background-image: url(https://evil.example/fm-tv.png)\"\n---\nflowchart LR\n  A --> B"
  ],
  [
    "init-directive",
    "%%{init: {\"themeCSS\": \".node { background-image: url(https://evil.example/init.png); }\"}}%%\nflowchart LR\n  A --> B"
  ],
  [
    "initialize-directive-later",
    "flowchart LR\n  A --> B\n%%{initialize: {\"themeCSS\": \".node { background-image: url(https://evil.example/initialize.png); }\"}}%%"
  ],
  [
    "init-unterminated",
    "flowchart LR\n  A --> B\n%%{init: {\"themeCSS\": \".node { background-image: url(https://evil.example/init-open.png); }\"}"
  ],
  [
    "init-rebuilt",
    "%%%{x}%%{init: {\"themeCSS\": \".node { background-image: url(https://evil.example/init-rebuilt.png); }\"}}%%\nflowchart LR\n  A --> B"
  ],
  [
    "classdef-url",
    "flowchart LR\n  A:::bad --> B\n  classDef bad background-image:url(https://evil.example/classdef.png)"
  ],
  [
    "style-url",
    "flowchart LR\n  A --> B\n  style A background-image:url(https://evil.example/style.png)"
  ],
  [
    "style-escaped-url",
    "flowchart LR\n  A --> B\n  style A background-image:u\\72l(https://evil.example/style-esc.png)"
  ],
  [
    "style-image-set",
    "flowchart LR\n  A --> B\n  style A background-image:image-set(\"https://evil.example/style-set.png\" 1x)"
  ],
  [
    "style-mask",
    "flowchart LR\n  A --> B\n  style A mask-image:url(https://evil.example/mask.png),fill:#f00"
  ],
  [
    "linkstyle-url",
    "flowchart LR\n  A --> B\n  linkStyle 0 stroke:#f00,background-image:url(https://evil.example/linkstyle.png)"
  ],
  [
    "state-classdef-url",
    "stateDiagram-v2\n  [*] --> Still:::bad\n  classDef bad background-image:url(https://evil.example/state.png)"
  ],
  [
    "class-style-url",
    "classDiagram\n  class Animal\n  style Animal background-image:url(https://evil.example/class.png)"
  ],
  [
    "block-style-url",
    "block-beta\n  a b\n  style a background-image:url(https://evil.example/block.png)"
  ],
  [
    "er-style-url",
    "erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  style CUSTOMER background-image:url(https://evil.example/er.png)"
  ],
  [
    "c4-style-url",
    "C4Context\n  Person(a, \"A\")\n  System(b, \"B\")\n  Rel(a, b, \"uses\")\n  UpdateElementStyle(a, $bgColor=\"url(https://evil.example/c4.png)\", $fontColor=\"red\")"
  ],
  [
    "markdown-image-label",
    "flowchart LR\n  A[\"`![x](https://evil.example/md.png) **bold**`\"] --> B"
  ],
  [
    "raw-img-label",
    "flowchart LR\n  A[\"<img src='https://evil.example/raw-label.png'>\"] --> B"
  ],
  [
    "quadrant-point-url",
    "quadrantChart\n  title Q\n  Point A: [0.3, 0.6] color: url(https://evil.example/quad.png)"
  ],
  [
    "kanban-img",
    "kanban\n  Todo\n    id1[Task]@{ img: \"https://evil.example/kanban.png\" }"
  ],
  [
    "architecture-icon",
    "architecture-beta\n  service db(logos:aws)[Database]\n  service api(https://evil.example/arch.png)[API]\n  db:L -- R:api"
  ],
  [
    "click-href",
    "flowchart LR\n  A --> B\n  click A href \"https://evil.example/click-only-link\""
  ],
  [
    "timeline-url",
    "timeline\n  title url(https://evil.example/tl.png)\n  2020 : <img src=https://evil.example/tl-img.png>"
  ],
  [
    "mindmap-url",
    "mindmap\n  root((url(https://evil.example/mm.png)))\n    <img src=https://evil.example/mm-img.png>"
  ]
];

test.each(HOSTILE_SOURCES)("%s: the drawn copy keeps no address, configuration, or picture shape", (_name, source) => {
  const prepared = normalizeMermaidSource(source);
  const repaired = normalizeMermaidSource(repairMermaidSyntax(prepared));
  for (const copy of [prepared, repaired]) {
    // No directive Mermaid would read, front matter only as our own title
    // block, and no picture or icon in node data.
    expect(copy).not.toMatch(/%%\{|@\{[^}]*\b(?:img|icon)\b/i);
    expect(copy).toMatch(/^(?!\s*---)|^---\ntitle: "[^"\\\n]*"\n---\n(?!\s*---)/);
    // Style statements (on their own line or after a `;`) load nothing.
    for (const statement of copy.split(/[\n;]/)) {
      if (/^\s*(?:style|classDef|linkStyle|Update\w*Style)\b/.test(statement)) {
        expect(statement).not.toMatch(/url|image|\\/i);
      }
    }
  }
});

test("front matter keeps only its title, in a form that cannot carry anything else", () => {
  expect(normalizeMermaidSource('--- \ntitle: Plan "A" \\ now\nconfig:\n  theme: dark\n---\nflowchart LR\n  A --> B')).toBe(
    '---\ntitle: "Plan A  now"\n---\nflowchart LR\n  A --> B',
  );
  expect(normalizeMermaidSource("---\nconfig:\n  theme: dark\n---\n---\ntitle: Two\n---\nflowchart LR\n  A --> B")).toBe(
    '---\ntitle: "Two"\n---\nflowchart LR\n  A --> B',
  );
  // An opening line with no closing line is not front matter to Mermaid; it goes.
  expect(normalizeMermaidSource("---\nflowchart LR\n  A --> B")).toBe("flowchart LR\n  A --> B");
});

test("node data keeps its shape and label but never a picture or an icon", () => {
  expect(normalizeMermaidSource('flowchart LR\n  A@{ shape: rounded, label: "Intake" } --> B')).toBe(
    'flowchart LR\n  A@{ shape: rounded, label: "Intake" } --> B',
  );
  // What is taken out becomes a space, so nothing on either side joins up.
  expect(normalizeMermaidSource('flowchart LR\n  A@{ shape: rounded, img: "x.png" } --> B')).toBe("flowchart LR\n  A  --> B");
  expect(normalizeMermaidSource("flowchart LR\n  A@{ shape: imageSquare } --> B")).toBe("flowchart LR\n  A  --> B");
  expect(normalizeMermaidSource('flowchart LR\n  A@{ label: "a } b" } --> B')).toBe('flowchart LR\n  A@{ label: "a } b" } --> B');
  expect(normalizeMermaidSource("flowchart LR\n  A@{ shape: rounded")).toBe("flowchart LR\n  A ");
});

test("style statements keep plain declarations and drop anything that could load", () => {
  expect(normalizeMermaidSource("flowchart LR\n  A --> B\n  style A stroke-width:2px,background:url(x),stroke-dasharray: 5 5")).toBe(
    "flowchart LR\n  A --> B\n  style A stroke-width:2px,stroke-dasharray:5 5",
  );
  expect(normalizeMermaidSource("flowchart LR\n  A --> B;style A background:url(x),stroke-width:2px")).toBe(
    "flowchart LR\n  A --> B;style A stroke-width:2px",
  );
  // A statement left with nothing that paints goes altogether.
  expect(normalizeMermaidSource("flowchart LR\n  A --> B\n  classDef bad background:url(x)\n  A:::bad")).toBe("flowchart LR\n  A --> B\n \n  A:::bad");
  expect(normalizeMermaidSource('C4Context\n  UpdateElementStyle(a, $bgColor="url(x)", $fontColor="red")')).toBe(
    'C4Context\n  UpdateElementStyle(a, $fontColor="red")',
  );
});

test("a long source is prepared in one pass, not one pass per line", () => {
  const hostile = "---\n".repeat(200_000) + "flowchart LR\n  A --> B" + "\n  A@{ x".repeat(20_000);
  const started = performance.now();
  normalizeMermaidSource(hostile);
  expect(performance.now() - started).toBeLessThan(1_500);
});
