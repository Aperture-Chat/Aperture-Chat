import { describe, expect, test } from "vitest";
import { controls, edit, expectUnchanged, keyOf } from "./diagramOutline.testkit";
import { parseMermaidTimeline } from "./mermaidTimeline";

/** Written by hand: two-space indents, a date before any section, a date
 * with no events. Any edit rewrites it in the editor's own layout. */
const TIMELINE = [
  "timeline",
  "  title T",
  "  2019 : Pre",
  "  section A",
  "    2020 : a1",
  "         : a2",
  "    2021",
  "  section B",
  "    2022 : b1",
].join("\n");

/** Each section as `name: date (events) …`. */
function shape(source: string): string[] {
  return parseMermaidTimeline(source)!.sections.map(
    (section) => `${section.name ?? "-"}: ${section.periods.map((period) => `${period.period} (${period.events.join(", ")})`).join(" ")}`,
  );
}

describe("timeline rows", () => {
  test("each row offers the moves it can make", () => {
    expect(controls(TIMELINE)).toEqual([
      "Title: T",
      "Date: 2019 [down remove* add:event]",
      "  Event: Pre [down remove add:event]",
      "Section: A [down remove* add:period]",
      "  Date: 2020 [up down remove* add:event]",
      "    Event: a1 [up down remove add:event]",
      "    Event: a2 [up down remove add:event]",
      "  Date: 2021 [up down remove* add:event]",
      "Section: B [up remove* add:period]",
      "  Date: 2022 [up remove* add:event]",
      "    Event: b1 [up remove add:event]",
    ]);
  });

  test("an edit writes the timeline back in one tidy layout", () => {
    expect(edit(TIMELINE, { type: "set", key: "title", field: "text", value: "Timeline" })).toBe(
      [
        "timeline",
        "    title Timeline",
        "    2019 : Pre",
        "    section A",
        "      2020 : a1",
        "           : a2",
        "      2021",
        "    section B",
        "      2022 : b1",
      ].join("\n"),
    );
  });
});

describe("timeline moves", () => {
  test("events and dates cross into the neighbouring date or section", () => {
    expect(shape(edit(TIMELINE, { type: "move", key: keyOf(TIMELINE, "a2"), direction: 1 }))).toEqual([
      "-: 2019 (Pre)",
      "A: 2020 (a1) 2021 (a2)",
      "B: 2022 (b1)",
    ]);
    expect(shape(edit(TIMELINE, { type: "move", key: keyOf(TIMELINE, "a1"), direction: -1 }))).toEqual([
      "-: 2019 (Pre, a1)",
      "A: 2020 (a2) 2021 ()",
      "B: 2022 (b1)",
    ]);
    expect(shape(edit(TIMELINE, { type: "move", key: keyOf(TIMELINE, "2020"), direction: -1 }))).toEqual([
      "-: 2019 (Pre) 2020 (a1, a2)",
      "A: 2021 ()",
      "B: 2022 (b1)",
    ]);
  });

  test("moves past either end change nothing", () => {
    expectUnchanged(TIMELINE, [
      { type: "move", key: keyOf(TIMELINE, "Pre"), direction: -1 },
      { type: "move", key: keyOf(TIMELINE, "b1"), direction: 1 },
      { type: "move", key: keyOf(TIMELINE, "2019"), direction: -1 },
      { type: "move", key: keyOf(TIMELINE, "2022"), direction: 1 },
      { type: "move", key: keyOf(TIMELINE, "A"), direction: -1 },
      { type: "move", key: keyOf(TIMELINE, "B"), direction: 1 },
      { type: "move", key: "s0", direction: 1 },
      { type: "move", key: "s1.p0.e9", direction: 1 },
      { type: "move", key: "s9.p0.e0", direction: 1 },
      { type: "move", key: "s1.p9", direction: 1 },
      { type: "move", key: "s9.p0", direction: 1 },
      { type: "move", key: "s9", direction: -1 },
      { type: "move", key: "bogus", direction: 1 },
    ]);
  });
});

describe("timeline renames, adds, and removals", () => {
  test("names that are not rows change nothing", () => {
    expectUnchanged(TIMELINE, [
      { type: "set", key: "bogus", field: "text", value: "x" },
      { type: "set", key: "s0", field: "text", value: "x" },
      { type: "set", key: "s9", field: "text", value: "x" },
      { type: "set", key: "s9.p0", field: "text", value: "x" },
      { type: "set", key: "s1.p9", field: "text", value: "x" },
      { type: "set", key: "s1.p0.e2", field: "text", value: "x" },
      { type: "remove", key: "bogus" },
      { type: "remove", key: "s0" },
      { type: "remove", key: "s9" },
      { type: "remove", key: "s1.p9" },
      { type: "remove", key: "s1.p0.e2" },
      { type: "add", kind: "x" },
      { type: "add", kind: "period", key: "s9" },
      { type: "add", kind: "period", key: "bogus" },
      { type: "add", kind: "event", key: "s9.p0" },
      { type: "add", kind: "event", key: "s1" },
      { type: "add", kind: "event", key: "bogus" },
    ]);
  });

  test("dates and events are added after the row they come from, or at the end", () => {
    expect(shape(edit(TIMELINE, { type: "add", kind: "period", key: keyOf(TIMELINE, "2020") }))[1]).toBe(
      "A: 2020 (a1, a2) New date (New event) 2021 ()",
    );
    expect(shape(edit(TIMELINE, { type: "add", kind: "period" }))[2]).toBe("B: 2022 (b1) New date (New event)");
    expect(shape(edit(TIMELINE, { type: "add", kind: "event", key: keyOf(TIMELINE, "a1") }))[1]).toBe("A: 2020 (a1, New event, a2) 2021 ()");
    expect(shape(edit(TIMELINE, { type: "add", kind: "event" }))[2]).toBe("B: 2022 (b1, New event)");
  });

  test("removing an event, and removing the heading of the first section", () => {
    expect(shape(edit(TIMELINE, { type: "remove", key: keyOf(TIMELINE, "a1") }))[1]).toBe("A: 2020 (a2) 2021 ()");
    expect(shape(edit(TIMELINE, { type: "remove", key: keyOf(TIMELINE, "A") }))).toEqual([
      "-: 2019 (Pre) 2020 (a1, a2) 2021 ()",
      "B: 2022 (b1)",
    ]);
    const named = "timeline\n    section First\n      2020 : a";
    expect(shape(edit(named, { type: "remove", key: keyOf(named, "First") }))).toEqual(["-: 2020 (a)"]);
  });
});

describe("timeline edges", () => {
  const FIRST = "timeline\n  section S\n    2020 : a\n         : b\n    2021 : c\n  section T\n    2022 : d";

  test("rows of a first section that has a heading", () => {
    expect(controls(FIRST)).toEqual([
      "Title: ",
      "Section: S [down remove* add:period]",
      "  Date: 2020 [down remove* add:event]",
      "    Event: a [down remove add:event]",
      "    Event: b [up down remove add:event]",
      "  Date: 2021 [up down remove* add:event]",
      "    Event: c [up down remove add:event]",
      "Section: T [up remove* add:period]",
      "  Date: 2022 [up remove* add:event]",
      "    Event: d [up remove add:event]",
    ]);
  });

  test("rows that are not there change nothing", () => {
    expectUnchanged(TIMELINE, [
      { type: "move", key: "s1.p9.e0", direction: 1 },
      { type: "move", key: "s1.p0.e2", direction: 1 },
      { type: "move", key: "s1.p2", direction: 1 },
      { type: "remove", key: "s9.p0" },
    ]);
    expectUnchanged("timeline\n  title T", [{ type: "add", kind: "event" }]);
  });

  test("dates and events are added after the last of their kind", () => {
    expect(shape(edit(TIMELINE, { type: "add", kind: "period", key: keyOf(TIMELINE, "2021") }))[1]).toBe(
      "A: 2020 (a1, a2) 2021 () New date (New event)",
    );
    expect(shape(edit(TIMELINE, { type: "add", kind: "event", key: keyOf(TIMELINE, "a2") }))[1]).toBe("A: 2020 (a1, a2, New event) 2021 ()");
  });
});
