import { afterEach, describe, expect, test, vi } from "vitest";
import { controls, edit, expectUnchanged, keyOf } from "./diagramOutline.testkit";

const GANTT = [
  "gantt",
  "    title Plan",
  "    dateFormat YYYY-MM-DD",
  "    Kickoff : 2026-01-01, 1d",
  "    section Build",
  "",
  "    Design : 2026-01-02, 5d",
  "    %% review later",
  "    Code : 2026-01-08, 10d",
  "    section Ship",
  "    Launch : milestone, 2026-02-01, 0d",
].join("\n");

describe("gantt", () => {
  test("each row offers the moves it can make", () => {
    expect(controls(GANTT)).toEqual([
      "Title: Plan",
      "Task: Kickoff | 2026-01-01, 1d [down remove add:item]",
      "Section: Build [down remove* add:item]",
      "  Task: Design | 2026-01-02, 5d [down remove add:item]",
      "  Task: Code | 2026-01-08, 10d [up down remove add:item]",
      "Section: Ship [up remove* add:item]",
      "  Task: Launch | milestone, 2026-02-01, 0d [up remove add:item]",
    ]);
  });

  test("a section moves down with everything under it, blank lines and notes included", () => {
    expect(edit(GANTT, { type: "move", key: keyOf(GANTT, "Build"), direction: 1 }).split("\n").slice(4)).toEqual([
      "    section Ship",
      "    Launch : milestone, 2026-02-01, 0d",
      "    section Build",
      "",
      "    Design : 2026-01-02, 5d",
      "    %% review later",
      "    Code : 2026-01-08, 10d",
    ]);
  });

  test("a task moves past blank lines and notes to the next task", () => {
    const down = edit(GANTT, { type: "move", key: keyOf(GANTT, "Design"), direction: 1 });
    expect(down.split("\n").slice(5, 9)).toEqual(["", "    %% review later", "    Code : 2026-01-08, 10d", "    Design : 2026-01-02, 5d"]);
  });

  test("a new task takes the dates of the task it follows", () => {
    const afterKickoff = edit(GANTT, { type: "add", kind: "item", key: keyOf(GANTT, "Kickoff") });
    expect(afterKickoff.split("\n")[4]).toBe("    New task : 2026-01-01, 1d");
    const fromSection = edit(GANTT, { type: "add", kind: "item", key: keyOf(GANTT, "Build") });
    expect(fromSection.split("\n").slice(8, 10)).toEqual(["    Code : 2026-01-08, 10d", "    New task : 2026-01-08, 10d"]);
    expect(edit(GANTT, { type: "add", kind: "item" }).split("\n").slice(-1)).toEqual(["    New task : milestone, 2026-02-01, 0d"]);
  });

  test("a new section comes with a first task", () => {
    expect(edit(GANTT, { type: "add", kind: "group" }).split("\n").slice(-3)).toEqual([
      "    Launch : milestone, 2026-02-01, 0d",
      "    section New section",
      "    New task : milestone, 2026-02-01, 0d",
    ]);
  });

  describe("with no task to copy", () => {
    afterEach(() => vi.useRealTimers());
    test("a new task starts today", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-03-04T12:00:00Z"));
      expect(edit("gantt\n    title Plan", { type: "add", kind: "item" })).toBe("gantt\n    title Plan\n    New task : 2026-03-04, 1d");
    });
  });

  test("removing a section heading keeps its tasks", () => {
    expect(edit(GANTT, { type: "remove", key: keyOf(GANTT, "Ship") }).split("\n").slice(-2)).toEqual([
      "    Code : 2026-01-08, 10d",
      "    Launch : milestone, 2026-02-01, 0d",
    ]);
  });

  test("edits that cannot apply change nothing", () => {
    const lines = GANTT.split("\n").length;
    expectUnchanged(GANTT, [
      { type: "move", key: keyOf(GANTT, "Kickoff"), direction: -1 },
      { type: "move", key: keyOf(GANTT, "Launch"), direction: 1 },
      { type: "move", key: keyOf(GANTT, "Build"), direction: -1 },
      { type: "move", key: keyOf(GANTT, "Ship"), direction: 1 },
      { type: "move", key: keyOf(GANTT, "Plan"), direction: 1 },
      { type: "remove", key: keyOf(GANTT, "Plan") },
      { type: "remove", key: "L0" },
      { type: "remove", key: `L${lines}` },
      { type: "remove", key: "bogus" },
      { type: "set", key: `L${lines}`, field: "name", value: "x" },
      { type: "set", key: keyOf(GANTT, "Kickoff"), field: "nope", value: "x" },
      { type: "move", key: "L99", direction: 1 },
    ]);
  });
});

describe("journey", () => {
  const JOURNEY = "journey\n  title Day\n  section Morning\n    Make tea: 5: Me\n    Commute: 2: Me, Cat";

  test("scores stay between 1 and 5 and every step keeps someone", () => {
    const key = keyOf(JOURNEY, "Commute");
    const score = (value: string) => edit(JOURNEY, { type: "set", key, field: "score", value }).split("\n")[4];
    expect([score("9"), score("0"), score("abc"), score("2.6")]).toEqual([
      "    Commute: 5: Me, Cat",
      "    Commute: 1: Me, Cat",
      "    Commute: 1: Me, Cat",
      "    Commute: 3: Me, Cat",
    ]);
    expect(edit(JOURNEY, { type: "set", key, field: "people", value: "" }).split("\n")[4]).toBe("    Commute: 2: Me");
  });

  test("new steps and sections", () => {
    expect(edit(JOURNEY, { type: "add", kind: "item", key: keyOf(JOURNEY, "Make tea") }).split("\n")[4]).toBe("    New step: 3: Me");
    expect(edit(JOURNEY, { type: "add", kind: "group" }).split("\n").slice(-2)).toEqual(["  section New section", "    New step: 3: Me"]);
  });
});

describe("pie", () => {
  const PIE = 'pie\n    title Mix\n    "A" : 1\n    "B" : 2\n';

  test("slices move below the title, never above it", () => {
    expect(controls(PIE)).toEqual(["Title: Mix", "Slice: A | 1 [down remove add:item]", "Slice: B | 2 [up remove add:item]"]);
  });

  test("a new slice goes after the last one, before trailing blank lines; a slice is removed", () => {
    expect(edit(PIE, { type: "add", kind: "item" })).toBe('pie\n    title Mix\n    "A" : 1\n    "B" : 2\n    "New slice" : 10\n');
    expect(edit(PIE, { type: "remove", key: keyOf(PIE, "A") })).toBe('pie\n    title Mix\n    "B" : 2\n');
  });
});

describe("quadrant", () => {
  const QUADRANT = 'quadrantChart\n    x-axis Low --> High\n    "P": [0.1, 0.2]\n    Q: [0.3, 0.4]';

  test("points stay below the axes; a point named without quotes is renamed in place", () => {
    expect(controls(QUADRANT)).toEqual([
      "Axis: Low | High",
      "Point: P | 0.1 | 0.2 [down remove add:item]",
      "Point: Q | 0.3 | 0.4 [up remove add:item]",
    ]);
    expect(edit(QUADRANT, { type: "set", key: keyOf(QUADRANT, "Q"), field: "name", value: "Quality" })).toContain("    Quality: [0.3, 0.4]");
    expect(edit(QUADRANT, { type: "add", kind: "item" }).split("\n").at(-1)).toBe("    New point: [0.5, 0.5]");
  });
});

describe("sequence", () => {
  const SEQUENCE = [
    "sequenceDiagram",
    "  title Payments",
    "  participant A",
    "  participant B as Bank",
    "  A->>B: Request",
    "  Note over A,B: Checks",
    "  loop Daily",
    "    B-->>A: Statement",
    "  end",
  ].join("\n");

  test("people and notes move; group labels are only renamed", () => {
    expect(controls(SEQUENCE)).toEqual([
      "Title: Payments",
      "Person: A [down remove]",
      "Person: Bank [up down remove]",
      "Message: Request [up down remove add:item]",
      "Note: Checks [up down remove]",
      "Group: Daily",
      "Message: Statement [up down remove add:item]",
    ]);
  });

  test("a person named only by id keeps that id", () => {
    const key = keyOf(SEQUENCE, "A");
    const named = (value: string) => edit(SEQUENCE, { type: "set", key, field: "name", value }).split("\n")[2];
    expect([named(""), named("A"), named("Alice: CFO")]).toEqual(["  participant A", "  participant A", "  participant A as Alice  CFO"]);
  });

  test("a new message runs between the people of the message it follows", () => {
    expect(edit(SEQUENCE, { type: "add", kind: "item", key: keyOf(SEQUENCE, "Request") }).split("\n")[5]).toBe("  A->>B: New message");
    expect(edit(SEQUENCE, { type: "add", kind: "item", key: keyOf(SEQUENCE, "Statement") }).split("\n")[8]).toBe("    B->>A: New message");
  });

  test("with no message to copy, a new message runs between the first two people", () => {
    const add = (source: string) => edit(source, { type: "add", kind: "item" }).split("\n").at(-1);
    expect(add("sequenceDiagram\n  participant X\n  actor Y")).toBe("    X->>Y: New message");
    expect(add("sequenceDiagram\n  participant X")).toBe("    X->>X: New message");
    expect(add("sequenceDiagram\n  title T")).toBe("    A->>B: New message");
  });
});

describe("block", () => {
  test("a new block takes an id no line uses; a block written without quotes is renamed in place", () => {
    const blocks = 'block-beta\n  columns 1\n  b1["One"]\n\n  x[Two]';
    expect(edit(blocks, { type: "add", kind: "item", key: keyOf(blocks, "Two") })).toBe(`${blocks}\n  b2["New block"]`);
    expect(edit(blocks, { type: "set", key: keyOf(blocks, "Two"), field: "text", value: "" })).toBe('block-beta\n  columns 1\n  b1["One"]\n\n  x[…]');
    expect(edit(blocks, { type: "set", key: keyOf(blocks, "One"), field: "text", value: "" })).toBe('block-beta\n  columns 1\n  b1["…"]\n\n  x[Two]');
  });
});

describe("line edges", () => {
  test("slices of a pie with no title are not under any heading", () => {
    expect(controls('pie\n  "A" : 1\n  "B" : 2')).toEqual(["Slice: A | 1 [down remove add:item]", "Slice: B | 2 [up remove add:item]"]);
  });

  test("a row name that is not a line changes nothing", () => {
    expectUnchanged(GANTT, [{ type: "set", key: "bogus", field: "text", value: "x" }]);
  });

  test("a new section goes before trailing blank lines", () => {
    expect(edit(`${GANTT}\n`, { type: "add", kind: "group" }).split("\n").slice(-3)).toEqual([
      "    section New section",
      "    New task : milestone, 2026-02-01, 0d",
      "",
    ]);
  });
});
