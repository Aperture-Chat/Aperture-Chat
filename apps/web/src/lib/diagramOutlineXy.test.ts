import { describe, expect, test } from "vitest";
import { diagramOutline } from "./diagramOutline";
import { controls, edit, expectUnchanged } from "./diagramOutline.testkit";

/** Written by hand without quotes or spaces; any edit rewrites the lists. */
const CHART = 'xychart-beta\n    title "Sales"\n    x-axis [Q1,Q2,Q3]\n    bar [1,2,3]\n    bar [4,5,6]\n    line [7,8]';

const lineOf = (source: string, start: string) => source.split("\n").find((line) => line.trim().startsWith(start));

describe("bar and line charts", () => {
  test("each column shows its value in every series", () => {
    expect(controls(CHART)).toEqual([
      "Title: Sales",
      "Column: Q1 | 1 | 4 | 7 [down remove add:column]",
      "Column: Q2 | 2 | 5 | 8 [up down remove add:column]",
      "Column: Q3 | 3 | 6 |  [up remove add:column]",
    ]);
    expect(diagramOutline(CHART)!.rows[1].fields).toEqual([
      { name: "name", label: "Column", value: "Q1" },
      { name: "series-0", label: "Bar 1", value: "1", numeric: true },
      { name: "series-1", label: "Bar 2", value: "4", numeric: true },
      { name: "series-2", label: "Line", value: "7", numeric: true },
    ]);
  });

  test("a chart with one column keeps it; a chart with no columns has only its title", () => {
    expect(controls("xychart-beta\n  x-axis [Only]\n  bar [1]")).toEqual(["Column: Only | 1 [add:column]"]);
    const titled = 'xychart-beta\n  title "X"\n  bar [1, 2]';
    expect(controls(titled)).toEqual(["Title: X"]);
    expectUnchanged(titled, [{ type: "add", kind: "column" }]);
  });

  test("columns are added after a column or at the end, removed, and retitled", () => {
    const atEnd = edit(CHART, { type: "add", kind: "column" });
    expect([lineOf(atEnd, "x-axis"), lineOf(atEnd, "bar")]).toEqual(['    x-axis ["Q1", "Q2", "Q3", "New"]', "    bar [1, 2, 3, 0]"]);
    const afterFirst = edit(CHART, { type: "add", kind: "column", key: "c0" });
    expect([lineOf(afterFirst, "x-axis"), lineOf(afterFirst, "bar")]).toEqual(['    x-axis ["Q1", "New", "Q2", "Q3"]', "    bar [1, 0, 2, 3]"]);
    const removed = edit(CHART, { type: "remove", key: "c1" });
    expect([lineOf(removed, "x-axis"), lineOf(removed, "line")]).toEqual(['    x-axis ["Q1", "Q3"]', "    line [7]"]);
    expect(lineOf(edit(CHART, { type: "set", key: "title", field: "text", value: 'Say "hi"' }), "title")).toBe("    title \"Say 'hi'\"");
  });

  test("edits that cannot apply change nothing", () => {
    expectUnchanged(CHART, [
      { type: "move", key: "c0", direction: -1 },
      { type: "move", key: "c2", direction: 1 },
      { type: "move", key: "c9", direction: 1 },
      { type: "move", key: "bogus", direction: 1 },
      { type: "remove", key: "c9" },
      { type: "set", key: "c3", field: "name", value: "x" },
      { type: "set", key: "c0", field: "series-9", value: "1" },
      { type: "set", key: "bogus", field: "name", value: "x" },
    ]);
    expectUnchanged("xychart-beta\n  x-axis [Only]\n  bar [1]", [{ type: "remove", key: "c0" }]);
    expectUnchanged("xychart-beta\n  x-axis [A]\n  bar [1]", [{ type: "set", key: "title", field: "text", value: "x" }]);
  });
});

test("a column one past the end is not there; a two-column chart can lose one", () => {
  expectUnchanged(CHART, [{ type: "remove", key: "c3" }]);
  expect(edit("xychart-beta\n  x-axis [A, B]\n  bar [1, 2]", { type: "remove", key: "c0" })).toBe('xychart-beta\n  x-axis ["B"]\n  bar [2]');
});
