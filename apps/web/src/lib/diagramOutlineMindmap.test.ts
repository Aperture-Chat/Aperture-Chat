import { describe, expect, test } from "vitest";
import { controls, edit, expectUnchanged, keyOf } from "./diagramOutline.testkit";
import { parseMindmap, type MindmapNode } from "./diagramMindmap";

/** Written by hand with four-space indents; any edit rewrites it with two. */
const MAP = ["mindmap", "    root((R))", "        A", "            a1", "            a2", "        B", "            b1"].join("\n");

function branches(source: string): string[] {
  const visit = (node: MindmapNode): string => (node.children.length ? `${node.text}(${node.children.map(visit).join(" ")})` : node.text);
  return parseMindmap(source)!.children.map(visit);
}

describe("mind map", () => {
  test("each row offers the moves it can make", () => {
    expect(controls(MAP)).toEqual([
      "Central idea: R [add:idea]",
      "  Idea: A [down remove* add:idea]",
      "    Idea: a1 [down remove add:idea]",
      "    Idea: a2 [up down remove add:idea]",
      "  Idea: B [up remove* add:idea]",
      "    Idea: b1 [up remove add:idea]",
    ]);
  });

  test("an edit writes the map back as a tidy outline, quoting words that would read as shapes", () => {
    const next = edit(
      MAP,
      { type: "set", key: "r", field: "text", value: "Root (main)" },
      { type: "set", key: keyOf(MAP, "a1"), field: "text", value: "f(x)" },
      { type: "set", key: keyOf(MAP, "a2"), field: "text", value: "x:::y" },
    );
    expect(next).toBe(["mindmap", '  root(("Root (main)"))', "    A", '      "f(x)"', '      "x:::y"', "    B", "      b1"].join("\n"));
  });

  test("ideas cross into the neighbouring branch at either end of their own", () => {
    expect(branches(edit(MAP, { type: "move", key: keyOf(MAP, "a2"), direction: 1 }))).toEqual(["A(a1)", "B(a2 b1)"]);
    expect(branches(edit(MAP, { type: "move", key: keyOf(MAP, "b1"), direction: -1 }))).toEqual(["A(a1 a2 b1)", "B"]);
  });

  test("edits that cannot apply change nothing", () => {
    expectUnchanged(MAP, [
      { type: "move", key: "r", direction: 1 },
      { type: "move", key: keyOf(MAP, "A"), direction: -1 },
      { type: "move", key: keyOf(MAP, "B"), direction: 1 },
      { type: "move", key: keyOf(MAP, "a1"), direction: -1 },
      { type: "move", key: keyOf(MAP, "b1"), direction: 1 },
      { type: "move", key: "r.9", direction: 1 },
      { type: "move", key: "bogus", direction: 1 },
      { type: "remove", key: "r" },
      { type: "remove", key: "r.9" },
      { type: "remove", key: "bogus" },
      { type: "set", key: "r.0.9", field: "text", value: "x" },
      { type: "set", key: "bogus", field: "text", value: "x" },
      { type: "add", kind: "idea", key: "r.9" },
      { type: "add", kind: "idea", key: "bogus" },
    ]);
  });
});

describe("mind map depth", () => {
  const DEEP = "mindmap\n  root((R))\n    A\n      a1\n        x\n      a2\n        y\n    B";

  test("an idea three levels down crosses only into its parent's neighbour", () => {
    expect(controls(DEEP).slice(2, 6)).toEqual([
      "    Idea: a1 [down remove* add:idea]",
      "      Idea: x [down remove add:idea]",
      "    Idea: a2 [up down remove* add:idea]",
      "      Idea: y [up remove add:idea]",
    ]);
    expect(branches(edit(DEEP, { type: "move", key: keyOf(DEEP, "x"), direction: 1 }))).toEqual(["A(a1 a2(x y))", "B"]);
    expect(branches(edit(DEEP, { type: "move", key: keyOf(DEEP, "y"), direction: -1 }))).toEqual(["A(a1(x y) a2)", "B"]);
  });

  test("removing the second idea of a branch leaves the first", () => {
    expect(branches(edit(DEEP, { type: "remove", key: keyOf(DEEP, "a2") }))).toEqual(["A(a1(x))", "B"]);
    expectUnchanged(DEEP, [{ type: "set", key: "r.9.0", field: "text", value: "x" }]);
  });
});
