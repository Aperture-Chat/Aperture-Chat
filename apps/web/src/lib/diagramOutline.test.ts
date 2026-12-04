import { describe, expect, test } from "vitest";
import { applyOutlineEdit, diagramOutline, type DiagramOutline, type OutlineEdit } from "./diagramOutline";
import { parseDiagramModel } from "./diagramEdit";
import { parseMermaidTimeline } from "./mermaidTimeline";
import { parseMindmap, type MindmapNode } from "./diagramMindmap";

/** Applies edits in turn, reading row keys from the outline as a person sees it. */
function edit(source: string, ...edits: OutlineEdit[]): string {
  return edits.reduce((current, next) => applyOutlineEdit(current, next), source);
}

function rowsOf(outline: DiagramOutline | null) {
  return (outline?.rows ?? []).map((row) => `${"  ".repeat(row.depth)}${row.kind}: ${row.fields.map((field) => field.value).join(" | ")}`);
}

function keyOf(source: string, text: string): string {
  const row = diagramOutline(source)!.rows.find((candidate) => candidate.fields.some((field) => field.value === text));
  if (!row) throw new Error(`no row reads ${text}`);
  return row.key;
}

const NAPOLEON = `timeline
    title Napoleon Bonaparte - Empire, Fall, and Exile (1805-1840)
    section Empire
      1810 : Marries Marie-Louise of Austria
      1811 : Birth of the King of Rome
    section Collapse
      1812 : Invasion of Russia - retreat from Moscow
      1813 : Defeat at Leipzig
           : Saxon troops change sides
    section Death and Memory
      1821 : Dies at Longwood, Saint Helena, 5 May
      1840 : Remains returned to Les Invalides, Paris`;

function timelineEvents(source: string) {
  return parseMermaidTimeline(source)!.sections.map((section) => [
    section.name,
    section.periods.map((period) => `${period.period}: ${period.events.join(" / ")}`),
  ]);
}

describe("timeline", () => {
  test("every title, section, date, and event is a row", () => {
    expect(rowsOf(diagramOutline(NAPOLEON))).toEqual([
      "Title: Napoleon Bonaparte - Empire, Fall, and Exile (1805-1840)",
      "Section: Empire",
      "  Date: 1810",
      "    Event: Marries Marie-Louise of Austria",
      "  Date: 1811",
      "    Event: Birth of the King of Rome",
      "Section: Collapse",
      "  Date: 1812",
      "    Event: Invasion of Russia - retreat from Moscow",
      "  Date: 1813",
      "    Event: Defeat at Leipzig",
      "    Event: Saxon troops change sides",
      "Section: Death and Memory",
      "  Date: 1821",
      "    Event: Dies at Longwood, Saint Helena, 5 May",
      "  Date: 1840",
      "    Event: Remains returned to Les Invalides, Paris",
    ]);
  });

  test("renaming a section, a date, and an event shows in the drawn timeline", () => {
    const next = edit(
      NAPOLEON,
      { type: "set", key: keyOf(NAPOLEON, "Collapse"), field: "text", value: "Fall" },
      { type: "set", key: keyOf(NAPOLEON, "1811"), field: "text", value: "March 1811" },
      { type: "set", key: keyOf(NAPOLEON, "Defeat at Leipzig"), field: "text", value: "Battle of the Nations: defeat" },
    );
    const model = parseMermaidTimeline(next)!;
    expect(model.title).toBe("Napoleon Bonaparte - Empire, Fall, and Exile (1805-1840)");
    expect(model.sections.map((section) => section.name)).toEqual(["Empire", "Fall", "Death and Memory"]);
    expect(model.sections[0].periods[1].period).toBe("March 1811");
    // An event keeps its words even when they hold the separator Mermaid splits on.
    expect(model.sections[1].periods[1].events).toEqual(["Battle of the Nations — defeat", "Saxon troops change sides"]);
  });

  test("an event moves within its date, then on into the next date", () => {
    const saxon = keyOf(NAPOLEON, "Saxon troops change sides");
    const up = edit(NAPOLEON, { type: "move", key: saxon, direction: -1 });
    expect(timelineEvents(up)[1][1]).toEqual(["1812: Invasion of Russia - retreat from Moscow", "1813: Saxon troops change sides / Defeat at Leipzig"]);
    const across = edit(NAPOLEON, { type: "move", key: keyOf(NAPOLEON, "Invasion of Russia - retreat from Moscow"), direction: -1 });
    expect(timelineEvents(across)[0][1]).toEqual([
      "1810: Marries Marie-Louise of Austria",
      "1811: Birth of the King of Rome / Invasion of Russia - retreat from Moscow",
    ]);
    expect(timelineEvents(across)[1][1][0]).toBe("1812: ");
  });

  test("a date moves within its section and across into the next one", () => {
    const down = edit(NAPOLEON, { type: "move", key: keyOf(NAPOLEON, "1811"), direction: 1 });
    expect(timelineEvents(down)[0][1]).toEqual(["1810: Marries Marie-Louise of Austria"]);
    expect(timelineEvents(down)[1][1][0]).toBe("1811: Birth of the King of Rome");
    const outline = diagramOutline(NAPOLEON)!;
    const first = outline.rows.find((row) => row.fields[0].value === "1810")!;
    expect(first.canMoveUp).toBe(false);
    expect(first.canMoveDown).toBe(true);
  });

  test("a section moves with its dates", () => {
    const up = edit(NAPOLEON, { type: "move", key: keyOf(NAPOLEON, "Death and Memory"), direction: -1 });
    expect(timelineEvents(up).map(([name]) => name)).toEqual(["Empire", "Death and Memory", "Collapse"]);
    expect(timelineEvents(up)[1][1]).toEqual(["1821: Dies at Longwood, Saint Helena, 5 May", "1840: Remains returned to Les Invalides, Paris"]);
  });

  test("removing a section heading keeps its dates; removing a date takes its events", () => {
    const merged = edit(NAPOLEON, { type: "remove", key: keyOf(NAPOLEON, "Collapse") });
    expect(timelineEvents(merged).map(([name]) => name)).toEqual(["Empire", "Death and Memory"]);
    expect(timelineEvents(merged)[0][1]).toHaveLength(4);
    const fewer = edit(NAPOLEON, { type: "remove", key: keyOf(NAPOLEON, "1813") });
    expect(fewer).not.toContain("Saxon");
    expect(fewer).not.toContain("Leipzig");
  });

  test("dates, events, and sections can be added where they are wanted", () => {
    const withEvent = edit(NAPOLEON, { type: "add", kind: "event", key: keyOf(NAPOLEON, "1810") });
    expect(timelineEvents(withEvent)[0][1][0]).toBe("1810: Marries Marie-Louise of Austria / New event");
    const withDate = edit(NAPOLEON, { type: "add", kind: "period", key: keyOf(NAPOLEON, "Empire") });
    expect(timelineEvents(withDate)[0][1][2]).toBe("New date: New event");
    const withSection = edit(NAPOLEON, { type: "add", kind: "section" });
    expect(timelineEvents(withSection)[3]).toEqual(["New section", ["New date: New event"]]);
  });

  test("a timeline without sections is still a list of dates", () => {
    const plain = "timeline\n  title Rollout\n  2025 : Pilot\n       : Two teams\n  2026 : Launch";
    expect(rowsOf(diagramOutline(plain))).toEqual(["Title: Rollout", "Date: 2025", "  Event: Pilot", "  Event: Two teams", "Date: 2026", "  Event: Launch"]);
    const moved = edit(plain, { type: "move", key: keyOf(plain, "2026"), direction: -1 });
    expect(timelineEvents(moved)[0][1]).toEqual(["2026: Launch", "2025: Pilot / Two teams"]);
  });
});

const MINDMAP = `mindmap
  root((Ottoman Society))
    Religious Communities (Millets)
      Muslims
      Orthodox Christians
    Social Classes
      Ruling Class (Askeri)
      Subject Class (Reaya)`;

function outlineOf(node: MindmapNode, depth = 0): string[] {
  return [`${"  ".repeat(depth)}${node.text}`, ...node.children.flatMap((child) => outlineOf(child, depth + 1))];
}

describe("mind map", () => {
  test("ideas are rows under the central idea", () => {
    expect(rowsOf(diagramOutline(MINDMAP))).toEqual([
      "Central idea: Ottoman Society",
      "  Idea: Religious Communities (Millets)",
      "    Idea: Muslims",
      "    Idea: Orthodox Christians",
      "  Idea: Social Classes",
      "    Idea: Ruling Class (Askeri)",
      "    Idea: Subject Class (Reaya)",
    ]);
    const root = diagramOutline(MINDMAP)!.rows[0];
    expect([root.canMoveUp, root.canMoveDown, root.canRemove]).toEqual([false, false, false]);
  });

  test("an idea is renamed, moved among its neighbours, and moved into the next branch", () => {
    const renamed = edit(MINDMAP, { type: "set", key: keyOf(MINDMAP, "Muslims"), field: "text", value: "Muslim community" });
    expect(parseMindmap(renamed)!.children[0].children[0].text).toBe("Muslim community");
    expect(renamed).toContain("root((Ottoman Society))");
    const swapped = edit(MINDMAP, { type: "move", key: keyOf(MINDMAP, "Social Classes"), direction: -1 });
    expect(outlineOf(parseMindmap(swapped)!)[1]).toBe("  Social Classes");
    const across = edit(MINDMAP, { type: "move", key: keyOf(MINDMAP, "Orthodox Christians"), direction: 1 });
    expect(outlineOf(parseMindmap(across)!)).toEqual([
      "Ottoman Society",
      "  Religious Communities (Millets)",
      "    Muslims",
      "  Social Classes",
      "    Orthodox Christians",
      "    Ruling Class (Askeri)",
      "    Subject Class (Reaya)",
    ]);
  });

  test("ideas are added under an idea and removed with what is under them", () => {
    const added = edit(MINDMAP, { type: "add", kind: "idea", key: keyOf(MINDMAP, "Muslims") });
    expect(parseMindmap(added)!.children[0].children[0].children.map((node) => node.text)).toEqual(["New idea"]);
    const branch = edit(MINDMAP, { type: "add", kind: "idea" });
    expect(parseMindmap(branch)!.children.map((node) => node.text)).toEqual(["Religious Communities (Millets)", "Social Classes", "New idea"]);
    const removed = edit(MINDMAP, { type: "remove", key: keyOf(MINDMAP, "Social Classes") });
    expect(removed).not.toContain("Askeri");
  });

  test("a name that starts with a bracket keeps its brackets", () => {
    const next = edit(MINDMAP, { type: "set", key: keyOf(MINDMAP, "Muslims"), field: "text", value: "(approved) Muslims" });
    expect(parseMindmap(next)!.children[0].children[0].text).toBe("(approved) Muslims");
  });
});

describe("flowchart", () => {
  const FLOW = 'flowchart TB\n    A["Intake"] --> B["Review"]\n    A --> C["Archive"]';

  test("boxes are rows with a title and details", () => {
    expect(rowsOf(diagramOutline(FLOW))).toEqual(["Box: Intake | ", "Box: Review | ", "Box: Archive | "]);
  });

  test("a box is renamed, moved, joined to a new box, and removed", () => {
    const next = edit(
      FLOW,
      { type: "set", key: "C", field: "title", value: "Records" },
      { type: "move", key: "C", direction: -1 },
      { type: "add", kind: "box", key: "B" },
    );
    const nodes = parseDiagramModel(next).nodes;
    expect(nodes.map((node) => node.title)).toEqual(["Intake", "Records", "Review", "New box"]);
    expect(next).toMatch(/B --> BOX1/);
    expect(edit(next, { type: "remove", key: "BOX1" })).not.toContain("BOX1");
  });
});

describe("pie, gantt, journey, quadrant, sequence, and bar charts", () => {
  test("pie slices are renamed, resized, and reordered", () => {
    const pie = 'pie showData\n    title Revenue mix\n    "Data Center" : 193.7\n    "Gaming" : 16.0';
    expect(rowsOf(diagramOutline(pie))).toEqual(["Title: Revenue mix", "Slice: Data Center | 193.7", "Slice: Gaming | 16.0"]);
    const key = keyOf(pie, "Gaming");
    const next = edit(
      pie,
      { type: "set", key, field: "label", value: 'Gaming "consumer"' },
      { type: "set", key, field: "value", value: "20" },
      { type: "move", key, direction: -1 },
    );
    expect(next).toBe("pie showData\n    title Revenue mix\n    \"Gaming 'consumer'\" : 20\n    \"Data Center\" : 193.7");
  });

  test("gantt tasks move between sections and their dates can be changed", () => {
    const gantt = "gantt\n    title Plan\n    dateFormat YYYY\n    section Loss\n    Karlowitz : milestone, 1699, 1699\n    section Reform\n    Tanzimat : 1839, 1876";
    expect(rowsOf(diagramOutline(gantt))).toEqual(["Title: Plan", "Section: Loss", "  Task: Karlowitz | milestone, 1699, 1699", "Section: Reform", "  Task: Tanzimat | 1839, 1876"]);
    const up = edit(gantt, { type: "move", key: keyOf(gantt, "Tanzimat"), direction: -1 });
    expect(up.split("\n").slice(3)).toEqual(["    section Loss", "    Karlowitz : milestone, 1699, 1699", "    Tanzimat : 1839, 1876", "    section Reform"]);
    const first = diagramOutline(gantt)!.rows.find((row) => row.fields[0].value === "Karlowitz")!;
    expect(first.canMoveUp).toBe(false);
    const dated = edit(gantt, { type: "set", key: keyOf(gantt, "Tanzimat"), field: "when", value: "1839, 1880" });
    expect(dated).toContain("Tanzimat : 1839, 1880");
    const sections = edit(gantt, { type: "move", key: keyOf(gantt, "Reform"), direction: -1 });
    expect(sections.split("\n").slice(3)).toEqual(["    section Reform", "    Tanzimat : 1839, 1876", "    section Loss", "    Karlowitz : milestone, 1699, 1699"]);
  });

  test("journey steps keep their score and people", () => {
    const journey = "journey\n  title Day\n  section Morning\n    Make tea: 5: Me\n    Commute: 2: Me, Cat";
    const next = edit(journey, { type: "set", key: keyOf(journey, "Commute"), field: "score", value: "4" });
    expect(next).toContain("Commute: 4: Me, Cat");
  });

  test("quadrant points move by their position", () => {
    const quadrant = 'quadrantChart\n    title Risk\n    x-axis Low --> High\n    "Grammar checking": [0.15, 0.55]';
    const key = keyOf(quadrant, "Grammar checking");
    const next = edit(quadrant, { type: "set", key, field: "x", value: "0.4" }, { type: "set", key, field: "name", value: "Spelling" });
    expect(next).toContain('"Spelling": [0.4, 0.55]');
    expect(rowsOf(diagramOutline(quadrant))[1]).toBe("Axis: Low | High");
  });

  test("sequence people are renamed without breaking their messages, and messages move", () => {
    const sequence = "sequenceDiagram\n  participant A\n  participant B as Bank\n  A->>B: Request\n  loop Daily\n    B-->>A: Statement\n  end";
    expect(rowsOf(diagramOutline(sequence))).toEqual(["Person: A", "Person: Bank", "Message: Request", "Group: Daily", "Message: Statement"]);
    const next = edit(
      sequence,
      { type: "set", key: keyOf(sequence, "A"), field: "name", value: "Alice" },
      { type: "set", key: keyOf(sequence, "Bank"), field: "name", value: "First Bank" },
      { type: "move", key: keyOf(sequence, "Statement"), direction: -1 },
    );
    expect(next).toBe("sequenceDiagram\n  participant A as Alice\n  participant B as First Bank\n  A->>B: Request\n    B-->>A: Statement\n  loop Daily\n  end");
  });

  test("bar chart columns carry their values when moved", () => {
    const xy = 'xychart-beta\n    title "Revenue"\n    x-axis ["Q1", "Q2", "Q3"]\n    y-axis "$B" 0 --> 90\n    bar [46.7, 57.0, 68.1]\n    line [26.4, 31.9, 43.0]';
    expect(rowsOf(diagramOutline(xy))).toEqual(["Title: Revenue", "Column: Q1 | 46.7 | 26.4", "Column: Q2 | 57.0 | 31.9", "Column: Q3 | 68.1 | 43.0"]);
    const moved = edit(xy, { type: "move", key: keyOf(xy, "Q3"), direction: -1 });
    const next = edit(
      moved,
      { type: "set", key: keyOf(moved, "Q1"), field: "name", value: "First quarter" },
      { type: "set", key: keyOf(moved, "Q2"), field: "series-0", value: "60" },
    );
    expect(next).toBe('xychart-beta\n    title "Revenue"\n    x-axis ["First quarter", "Q3", "Q2"]\n    y-axis "$B" 0 --> 90\n    bar [46.7, 68.1, 60]\n    line [26.4, 43.0, 31.9]');
  });
});

test("a title written above the diagram is a row", () => {
  const source = "---\ntitle: Release flow\n---\nflowchart LR\n    A[Plan] --> B[Ship]";
  expect(rowsOf(diagramOutline(source))).toEqual(["Title: Release flow", "Box: Plan | ", "Box: Ship | "]);
  expect(edit(source, { type: "set", key: "front-title", field: "text", value: "Launch\nplan" })).toBe(
    "---\ntitle: Launch plan\n---\nflowchart LR\n    A[Plan] --> B[Ship]",
  );
});

test("quadrant labels keep only the words Mermaid can draw", () => {
  const quadrant = "quadrantChart\n    x-axis Low --> High\n    quadrant-1 Watch";
  const next = edit(quadrant, { type: "set", key: keyOf(quadrant, "Watch"), field: "text", value: "Watch: closely (now)" });
  expect(next).toContain("quadrant-1 Watch closely now");
});

test("block diagrams drawn from text layers are lists of blocks", () => {
  const blocks = 'block-beta\n  columns 1\n  l1["Layer 2 — Containment"]\n  l2["Layer 1 — Fuel"]\n  style l1 fill:#e4f3f5';
  expect(rowsOf(diagramOutline(blocks))).toEqual(["Block: Layer 2 — Containment", "Block: Layer 1 — Fuel"]);
  const moved = edit(blocks, { type: "move", key: keyOf(blocks, "Layer 1 — Fuel"), direction: -1 });
  expect(moved).toBe('block-beta\n  columns 1\n  l2["Layer 1 — Fuel"]\n  l1["Layer 2 — Containment"]\n  style l1 fill:#e4f3f5');
  expect(diagramOutline(moved)!.rows[1].canMoveDown).toBe(false);
  expect(edit(blocks, { type: "add", kind: "item", key: keyOf(blocks, "Layer 2 — Containment") })).toContain('l1["Layer 2 — Containment"]\n  b1["New block"]');
});

test("a diagram the outline cannot read has no outline", () => {
  expect(diagramOutline("erDiagram\n  CUSTOMER ||--o{ ORDER : places")).toBeNull();
  expect(diagramOutline("not a diagram")).toBeNull();
});

test("removing a block takes its style with it", () => {
  const blocks = 'block-beta\n  columns 1\n  l1["Top"]\n  l2["Bottom"]\n  style l1 fill:#e4f3f5\n  style l2 fill:#f4f8f9';
  expect(edit(blocks, { type: "remove", key: keyOf(blocks, "Top") })).toBe('block-beta\n  columns 1\n  l2["Bottom"]\n  style l2 fill:#f4f8f9');
});

describe("settings written above the diagram", () => {
  const SETTINGS: Record<string, string> = {
    timeline: "---\nconfig:\n  timeline:\n    disableMulticolor: true\n---\ntimeline\n  title T\n  2020 : A",
    mindmap: "---\nconfig:\n  mindmap:\n    padding: 10\n---\nmindmap\n  root((R))\n    A",
    pie: '---\nconfig:\n  pie:\n    textPosition: 0.5\n---\npie\n  "A" : 1',
    xy: "---\nconfig:\n  xyChart:\n    width: 900\n---\nxychart-beta\n  x-axis [A, B]\n  bar [1, 2]",
  };

  test.each(Object.keys(SETTINGS))("%s: the settings stay settings and a rename changes only the name", (name) => {
    const source = SETTINGS[name];
    const settings = source.split("\n").slice(0, 5).join("\n");
    const renamed = edit(source, { type: "set", key: keyOf(source, "A"), field: diagramOutline(source)!.rows.find((row) => row.fields[0].value === "A")!.fields[0].name, value: "Z" });
    expect(renamed.startsWith(`${settings}\n`)).toBe(true);
    expect(rowsOf(diagramOutline(renamed)).join("\n")).toContain("Z");
    expect(rowsOf(diagramOutline(renamed)).join("\n")).not.toMatch(/padding|config|---/);
  });

  test("settings that never close leave nothing to edit", () => {
    expect(diagramOutline("---\nconfig:\n  pie: {}\npie\n  \"A\" : 1")).toBeNull();
  });
});

test("a front matter title is renamed but never moved or removed, and keeps YAML-safe quotes", () => {
  const source = "---\ntitle: Flow\n---\nflowchart LR\n  A[x] --> B[y]";
  expect(diagramOutline(source)!.rows[0]).toMatchObject({ kind: "Title", canMoveUp: false, canMoveDown: false, canRemove: false });
  expect(edit(source, { type: "set", key: "front-title", field: "text", value: "Step: one" })).toContain('title: "Step: one"');
});

test("an edit to text that is not a diagram changes nothing", () => {
  expect(applyOutlineEdit("not a diagram", { type: "remove", key: "A" })).toBe("not a diagram");
});
