import { expect, test } from "vitest";
import { measureDiagramText } from "./diagramText";
import {
  computeStewardDiagramLayout,
  parseStewardDiagram,
  type StewardDiagramLayout,
  type StewardDiagramModel,
} from "./stewardDiagram";

type Box = { x: number; y: number; width: number; height: number };

function model(source: object): StewardDiagramModel {
  const parsed = parseStewardDiagram(JSON.stringify(source));
  if (!parsed) throw new Error("fixture did not parse");
  return parsed;
}

function chart(source: object): StewardDiagramLayout {
  return computeStewardDiagramLayout(model(source), false);
}

/** An arrow label's rectangle as drawn: its widest line, centred on x. */
function labelBoxes(layout: StewardDiagramLayout): Array<Box & { edgeIndex: number; lines: string[] }> {
  return layout.texts
    .filter((el) => el.edgeIndex !== undefined)
    .map((el) => {
      const width = Math.max(...el.block.lines.map((line) => measureDiagramText(line, el.block.size)));
      const height = el.block.lines.length * el.block.lineHeight;
      return { x: el.x - width / 2, y: el.y, width, height, edgeIndex: el.edgeIndex!, lines: el.block.lines };
    });
}

function overlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function expectLabelsApart(layout: StewardDiagramLayout) {
  const labels = labelBoxes(layout);
  labels.forEach((label, index) =>
    labels.slice(index + 1).forEach((other) => {
      expect(overlap(label, other), `labels ${label.lines.join(" ")} / ${other.lines.join(" ")}`).toBe(false);
    }),
  );
}

function expectLabelsOffCards(layout: StewardDiagramLayout) {
  for (const label of labelBoxes(layout)) {
    for (const card of layout.cardBoxes) {
      expect(overlap(label, card), `label ${label.lines.join(" ")} on card ${card.id}`).toBe(false);
    }
  }
}

function card(id: string, extra: object = {}) {
  return { id, title: id.toUpperCase(), ...extra };
}

function pathOf(layout: StewardDiagramLayout, edgeIndex: number) {
  const path = layout.paths.find((el) => el.edgeIndex === edgeIndex);
  if (!path) throw new Error(`no path for arrow ${edgeIndex}`);
  return path;
}

function gapBetweenRows(layout: StewardDiagramLayout): number {
  const top = layout.cardBoxes.filter((box) => box.rowIndex === 0);
  const next = layout.cardBoxes.filter((box) => box.rowIndex === 1);
  return Math.min(...next.map((box) => box.y)) - Math.max(...top.map((box) => box.y + box.height));
}

const TWO_BY_TWO = [[card("a"), card("b")], [card("c"), card("d")]];

test("two labelled arrows between neighbours, one each way, run on separate lines with separate labels", () => {
  const layout = chart({
    rows: [[card("a"), card("b")]],
    edges: [
      { from: "a", to: "b", label: "sends draft" },
      { from: "b", to: "a", label: "returns comments" },
    ],
  });
  const [out, back] = [pathOf(layout, 0), pathOf(layout, 1)];
  // More than an arrowhead's height apart, centred on the header's middle.
  expect(back.ends!.from[1] - out.ends!.from[1]).toBeGreaterThan(10);
  const header = layout.cardBoxes[0]!.y + layout.cardBoxes[0]!.headerHeight / 2;
  expect((out.ends!.from[1] + back.ends!.from[1]) / 2).toBeCloseTo(header, 6);
  const [a, b] = layout.cardBoxes;
  expect(out.ends).toEqual({ from: [a!.x + a!.width, header - 7], to: [b!.x - 4, header - 7] });
  expect(back.ends).toEqual({ from: [b!.x, header + 7], to: [a!.x + a!.width + 4, header + 7] });
  expectLabelsApart(layout);
  expectLabelsOffCards(layout);
  const [upper, lower] = labelBoxes(layout);
  // The upper line's label sits above it, the lower line's label below it.
  expect(upper!.y + upper!.height).toBe(header - 7 - 2);
  expect(lower!.y).toBe(header + 7 + 3);
});

test("a single arrow between neighbours stays on the header's middle with its label above", () => {
  const layout = chart({ rows: [[card("a"), card("b")]], edges: [{ from: "a", to: "b", label: "hands off" }] });
  const box = layout.cardBoxes[0]!;
  const lineY = box.y + box.headerHeight / 2;
  expect(pathOf(layout, 0).ends!.from).toEqual([box.x + box.width, lineY]);
  expect(labelBoxes(layout)[0]!.y).toBe(lineY - 16);
});

test("three arrows between the same neighbours keep every line inside the header", () => {
  const layout = chart({
    rows: [[card("a"), card("b")]],
    edges: [
      { from: "a", to: "b", label: "one" },
      { from: "b", to: "a", label: "two" },
      { from: "a", to: "b", kind: "contingent", label: "three" },
    ],
  });
  const box = layout.cardBoxes[0]!;
  const ys = [0, 1, 2].map((index) => pathOf(layout, index).ends!.from[1]);
  // Tightened from the usual 14 so the outer lines stay 6 inside the header.
  const middle = box.y + box.headerHeight / 2;
  expect(box.headerHeight).toBe(38);
  expect(ys).toEqual([middle - 13, middle, middle + 13]);
  expectLabelsApart(layout);

  const four = chart({
    rows: [[card("a"), card("b")]],
    edges: ["one", "two", "three", "four"].map((label) => ({ from: "a", to: "b", label })),
  });
  const fourYs = [0, 1, 2, 3].map((index) => pathOf(four, index).ends!.from[1]);
  expect(fourYs[0]!).toBeCloseTo(middle - 13, 6);
  expect(fourYs[3]!).toBeCloseTo(middle + 13, 6);
  expect(fourYs[1]! - fourYs[0]!).toBeCloseTo(26 / 3, 6);
});

test("four labelled arrows through one row gap keep their labels apart and off the cards", () => {
  const layout = chart({
    rows: [
      [card("a"), card("b"), card("c")],
      [card("d"), card("e"), card("f")],
    ],
    edges: [
      { from: "a", to: "e", label: "assigns matter" },
      { from: "b", to: "d", label: "requests conflict check" },
      { from: "b", to: "f", label: "sends engagement letter" },
      { from: "c", to: "e", label: "confirms retainer" },
    ],
  });
  expect(labelBoxes(layout)).toHaveLength(4);
  expectLabelsApart(layout);
  expectLabelsOffCards(layout);
});

test("two labelled arrows between dragged cards keep their labels apart and off the cards", () => {
  const layout = chart({
    rows: [[card("a", { position: { x: 40, y: 120 } }), card("b", { position: { x: 360, y: 120 } })]],
    edges: [
      { from: "a", to: "b", label: "refers the matter" },
      { from: "b", to: "a", label: "reports back" },
    ],
  });
  expect(labelBoxes(layout)).toHaveLength(2);
  expectLabelsApart(layout);
  expectLabelsOffCards(layout);
  // Dragged cards keep their routes: both arrows still use the header's middle.
  expect(pathOf(layout, 0).ends!.from[1]).toBe(pathOf(layout, 1).ends!.from[1]);
});

test("labels that share a spot step down, then up as far as the heading allows, then further down", () => {
  const layout = chart({
    rows: [[card("a", { position: { x: 0, y: 0 } }), card("b", { position: { x: 3000, y: 0 } })]],
    edges: [
      { from: "a", to: "b", label: "one" },
      { from: "b", to: "a", label: "two" },
      { from: "a", to: "b", label: "three" },
      { from: "b", to: "a", label: "four" },
    ],
  });
  const natural = layout.contentTop + layout.cardBoxes[0]!.headerHeight / 2 - 16;
  // The third label may rise 13 above the first row and no further, so the
  // fourth goes below the second.
  expect(labelBoxes(layout).map((label) => label.y)).toEqual([natural, natural + 16, layout.contentTop - 13, natural + 32]);
  expectLabelsApart(layout);
  expectLabelsOffCards(layout);
});

test("a label pushed below the last row makes the chart taller instead of being cut off", () => {
  const source = {
    rows: [[card("a"), card("b"), card("c"), card("d")]],
    edges: [
      { from: "a", to: "d", label: "escalates" },
      { from: "d", to: "a", label: "sends the signed engagement letter back for filing" },
    ],
    legend: [{ kind: "primary", label: "Hand-off" }],
    footnote: "Synthetic example.",
  };
  const layout = chart(source);
  const labels = labelBoxes(layout);
  expect(labels).toHaveLength(2);
  expectLabelsApart(layout);
  for (const label of labels) expect(label.y + label.height).toBeLessThanOrEqual(layout.height);
  // Legend and footnote start below every arrow label.
  const lowestLabel = Math.max(...labels.map((label) => label.y + label.height));
  const closing = layout.texts.filter((el) => el.edgeIndex === undefined && !el.cardId);
  expect(closing.length).toBeGreaterThan(0);
  for (const el of closing) expect(el.y).toBeGreaterThanOrEqual(lowestLabel);
  // Without the arrows the chart is shorter: the growth is the label's doing.
  expect(layout.height).toBeGreaterThan(chart({ ...source, edges: [] }).height);
});

test("a chart whose labels stay above the cards' clearance keeps its height", () => {
  const rows = [[card("a"), card("b"), card("c")]];
  const plain = chart({ rows, edges: [] });
  const labelled = chart({ rows, edges: [{ from: "a", to: "c", label: "skips" }] });
  expect(labelled.height).toBe(plain.height);
});

test("arrows that run under the last row stay inside the chart", () => {
  const layout = chart({
    rows: [[card("a"), card("b"), card("c"), card("d")]],
    edges: [
      { from: "a", to: "c" },
      { from: "b", to: "d" },
      { from: "a", to: "d" },
    ],
  });
  const lowestRun = Math.max(...[0, 1, 2].map((index) => pathOf(layout, index).handle!.y));
  // The lowest run keeps the room under it that a single run has.
  const single = chart({ rows: [[card("a"), card("b"), card("c"), card("d")]], edges: [{ from: "a", to: "c" }] });
  expect(layout.height - lowestRun).toBe(single.height - pathOf(single, 0).handle!.y);
  expect(layout.height).toBe(single.height + 20);
});

test("a bend moves an arrow that runs under its row", () => {
  const rows = [[card("a"), card("b"), card("c")]];
  const plain = chart({ rows, edges: [{ from: "a", to: "c" }] });
  const bent = chart({ rows, edges: [{ from: "a", to: "c", bend: 12 }] });
  expect(pathOf(bent, 0).handle!.y).toBe(pathOf(plain, 0).handle!.y + 12);
});

test("two arrows between stacked cards, one each way, run on separate lines with separate labels", () => {
  const layout = chart({
    rows: [[card("a")], [card("b")]],
    edges: [
      { from: "a", to: "b", label: "delegates" },
      { from: "b", to: "a", label: "reports" },
    ],
  });
  const [down, up] = [pathOf(layout, 0), pathOf(layout, 1)];
  const centre = layout.cardBoxes[0]!.x + layout.cardBoxes[0]!.width / 2;
  expect(down.ends!.from[0]).toBe(down.ends!.to[0]);
  expect(up.ends!.from[0]).toBe(up.ends!.to[0]);
  expect(Math.abs(up.ends!.from[0] - down.ends!.from[0])).toBeGreaterThan(20);
  expect((up.ends!.from[0] + down.ends!.from[0]) / 2).toBeCloseTo(centre, 6);
  expectLabelsApart(layout);
  expectLabelsOffCards(layout);
  // Each label is centred on its own line.
  const labels = layout.texts.filter((el) => el.edgeIndex !== undefined);
  expect(labels.map((el) => el.x)).toEqual([down.ends!.from[0], up.ends!.from[0]]);
  expect(labels.map((el) => el.x)).toEqual([centre - 24, centre + 24]);
  // The first label sits above its run height, the second below its own.
  const rowBottom = layout.cardBoxes[0]!.y + layout.cardBoxes[0]!.height;
  expect(labels.map((el) => el.y - rowBottom)).toEqual([16 - 13, 26 + 3]);
});

test("many arrows between stacked or diagonal cards stay inside narrow cards", () => {
  const source = model({
    rows: TWO_BY_TWO,
    edges: [
      { from: "a", to: "c", label: "one" },
      { from: "c", to: "a", label: "two" },
      { from: "a", to: "c", label: "three" },
      { from: "b", to: "c" },
      { from: "c", to: "b" },
      { from: "b", to: "c", kind: "contingent" },
      { from: "c", to: "b", kind: "contingent" },
      { from: "b", to: "c", kind: "inactive" },
      { from: "c", to: "b", kind: "inactive" },
    ],
  });
  const layout = computeStewardDiagramLayout(source, false, 320);
  const a = layout.cardBoxes.find((box) => box.id === "a")!;
  const b = layout.cardBoxes.find((box) => box.id === "b")!;
  expect(a.width).toBe(119);
  // Three lines down the column: tightened from 48 so the outer two sit 20
  // inside the card's sides.
  expect([0, 1, 2].map((index) => pathOf(layout, index).ends!.from[0])).toEqual([a.x + 20, a.x + a.width / 2, a.x + a.width - 20]);
  // Six stems on one card: tightened from 16 the same way.
  const stems = [3, 4, 5, 6, 7, 8].map((index) => {
    const ends = pathOf(layout, index).ends!;
    return index % 2 === 1 ? ends.from[0] : ends.to[0];
  });
  expect(Math.min(...stems)).toBeCloseTo(b.x + 20, 6);
  expect(Math.max(...stems)).toBeCloseTo(b.x + b.width - 20, 6);
});

test("a single arrow between stacked cards stays on the cards' centre", () => {
  const layout = chart({ rows: [[card("a")], [card("b")]], edges: [{ from: "a", to: "b", label: "delegates" }] });
  const box = layout.cardBoxes[0]!;
  expect(pathOf(layout, 0).ends!.from).toEqual([box.x + box.width / 2, box.y + box.height]);
  const label = layout.texts.find((el) => el.edgeIndex === 0)!;
  expect(label.x).toBe(box.x + box.width / 2);
  expect(label.y).toBe(box.y + box.height + 16 - 13);
});

test("opposite arrows between cards in different rows and columns use separate stems", () => {
  const layout = chart({
    rows: TWO_BY_TWO,
    edges: [
      { from: "a", to: "d", label: "approve" },
      { from: "d", to: "a", label: "send back" },
    ],
  });
  const [approve, sendBack] = [pathOf(layout, 0), pathOf(layout, 1)];
  expect(Math.abs(approve.ends!.from[0] - sendBack.ends!.to[0])).toBeGreaterThan(8);
  expect(Math.abs(approve.ends!.to[0] - sendBack.ends!.from[0])).toBeGreaterThan(8);
  const a = layout.cardBoxes.find((box) => box.id === "a")!;
  expect((approve.ends!.from[0] + sendBack.ends!.to[0]) / 2).toBeCloseTo(a.x + a.width / 2, 6);
  // The stems are nested so the two elbows never cross: the upper run takes
  // the stem nearer the other card's side.
  expect(approve.handle!.y).toBeLessThan(sendBack.handle!.y);
  expect(approve.ends!.from[0]).toBeGreaterThan(sendBack.ends!.to[0]);
  expect(approve.ends!.to[0]).toBeGreaterThan(sendBack.ends!.from[0]);
  expectLabelsApart(layout);
  expectLabelsOffCards(layout);
});

test("opposite arrows toward a card on the left nest their stems the other way", () => {
  const layout = chart({
    rows: TWO_BY_TWO,
    edges: [
      { from: "b", to: "c", label: "approve" },
      { from: "c", to: "b", label: "send back" },
    ],
  });
  const [approve, sendBack] = [pathOf(layout, 0), pathOf(layout, 1)];
  expect(approve.ends!.from[0]).toBeLessThan(sendBack.ends!.to[0]);
  expect(approve.ends!.to[0]).toBeLessThan(sendBack.ends!.from[0]);
});

test("a single arrow between rows still leaves and enters at the cards' centres", () => {
  const layout = chart({ rows: TWO_BY_TWO, edges: [{ from: "a", to: "d", label: "approve" }] });
  const a = layout.cardBoxes.find((box) => box.id === "a")!;
  const d = layout.cardBoxes.find((box) => box.id === "d")!;
  expect(pathOf(layout, 0).ends).toEqual({ from: [a.x + a.width / 2, a.y + a.height], to: [d.x + d.width / 2, d.y - 4] });
});

test("a row gap with three or more labelled arrows is taller", () => {
  const edges = [
    { from: "a", to: "d", label: "first" },
    { from: "b", to: "c", label: "second" },
    { from: "a", to: "c", label: "third" },
    { from: "b", to: "d", label: "fourth" },
  ];
  const two = chart({ rows: TWO_BY_TWO, edges: edges.slice(0, 2) });
  const twoPlusPlain = chart({ rows: TWO_BY_TWO, edges: [...edges.slice(0, 2), { from: "a", to: "c" }] });
  const three = chart({ rows: TWO_BY_TWO, edges: edges.slice(0, 3) });
  const four = chart({ rows: TWO_BY_TWO, edges });
  expect(gapBetweenRows(two)).toBe(64);
  // Only labelled arrows make a gap grow.
  expect(gapBetweenRows(twoPlusPlain)).toBe(64);
  expect(gapBetweenRows(three)).toBe(82);
  expect(gapBetweenRows(four)).toBe(100);
  expectLabelsApart(four);
  expectLabelsOffCards(four);
  // A gap with no arrows stays tight.
  expect(gapBetweenRows(chart({ rows: TWO_BY_TWO, edges: [] }))).toBe(26);

  // Two labelled arrows keep the tight stagger they always had, however
  // many unlabelled arrows share the gap.
  const twoBottom = Math.max(...two.cardBoxes.filter((box) => box.rowIndex === 0).map((box) => box.y + box.height));
  expect([0, 1].map((index) => pathOf(two, index).handle!.y - twoBottom)).toEqual([16, 26]);
  const busy = chart({
    rows: TWO_BY_TWO,
    edges: [...edges.slice(0, 2), { from: "d", to: "a" }, { from: "c", to: "b" }, { from: "a", to: "d", kind: "contingent" }],
  });
  expect([0, 1, 2, 3, 4].map((index) => pathOf(busy, index).handle!.y - twoBottom)).toEqual([16, 26, 36, 46, 22]);
});

test("in a taller row gap the runs spread evenly from top to bottom in the order of the arrows", () => {
  const layout = chart({
    rows: [
      [card("a"), card("b"), card("c")],
      [card("d"), card("e"), card("f")],
    ],
    edges: [
      { from: "a", to: "e", label: "first" },
      { from: "b", to: "d", label: "second" },
      { from: "f", to: "b" },
      { from: "c", to: "e", label: "third" },
      { from: "c", to: "d", label: "fourth" },
    ],
  });
  expect(gapBetweenRows(layout)).toBe(100);
  const rowBottom = Math.max(...layout.cardBoxes.filter((box) => box.rowIndex === 0).map((box) => box.y + box.height));
  expect([0, 1, 2, 3, 4].map((index) => pathOf(layout, index).handle!.y - rowBottom)).toEqual([18, 34, 50, 66, 82]);
  expectLabelsApart(layout);
  expectLabelsOffCards(layout);
  // A person's bend still moves a run from where the spread put it.
  const bent = model({
    rows: [
      [card("a"), card("b"), card("c")],
      [card("d"), card("e"), card("f")],
    ],
    edges: [
      { from: "a", to: "e", label: "first" },
      { from: "b", to: "d", label: "second", bend: 7 },
      { from: "c", to: "e", label: "third" },
    ],
  });
  const bentLayout = computeStewardDiagramLayout(bent, false);
  expect([0, 1, 2].map((index) => pathOf(bentLayout, index).handle!.y - rowBottom)).toEqual([18, 41 + 7, 64]);
});

test("arrows under a row count toward the gap below it", () => {
  const rows = [[card("a"), card("b"), card("c")], [card("d")]];
  const two = chart({
    rows,
    edges: [
      { from: "a", to: "c", label: "skips" },
      { from: "b", to: "d", label: "files" },
    ],
  });
  const three = chart({
    rows,
    edges: [
      { from: "a", to: "c", label: "skips" },
      { from: "b", to: "d", label: "files" },
      { from: "c", to: "a", label: "returns" },
    ],
  });
  expect(gapBetweenRows(two)).toBe(64);
  expect(gapBetweenRows(three)).toBeGreaterThan(64);
});

test("arrows of dragged cards do not make a row gap taller", () => {
  const edges = [
    { from: "a", to: "d", label: "first" },
    { from: "b", to: "c", label: "second" },
    { from: "a", to: "c", label: "third" },
  ];
  const dragged = chart({ rows: [[card("a", { position: { x: 40, y: 400 } }), card("b")], [card("c"), card("d")]], edges });
  const rowBottom = Math.max(...dragged.cardBoxes.filter((box) => box.id === "b").map((box) => box.y + box.height));
  const nextTop = Math.min(...dragged.cardBoxes.filter((box) => box.rowIndex === 1).map((box) => box.y));
  expect(nextTop - rowBottom).toBe(64);
});

test("an arrow naming a missing card draws nothing and does not open up the row gap", () => {
  const base: StewardDiagramModel = model({ rows: [[card("a")], [card("b")]], edges: [] });
  const withGhost: StewardDiagramModel = { ...base, edges: [{ from: "a", to: "ghost", label: "nowhere" }] };
  const layout = computeStewardDiagramLayout(withGhost, false);
  expect(layout.paths).toHaveLength(0);
  expect(labelBoxes(layout)).toHaveLength(0);
  expect(gapBetweenRows(layout)).toBe(26);
  expect(layout.height).toBe(computeStewardDiagramLayout(base, false).height);
  // The same when the arrow starts at the missing card.
  const fromGhost = computeStewardDiagramLayout({ ...base, edges: [{ from: "ghost", to: "b", label: "nowhere" }] }, false);
  expect(fromGhost.paths).toHaveLength(0);
  expect(gapBetweenRows(fromGhost)).toBe(26);
});

test("an arrow naming a missing card does not widen its row's gutter", () => {
  const base = model({ rows: [[card("a"), card("b")]], edges: [] });
  const withGhost: StewardDiagramModel = { ...base, edges: [{ from: "a", to: "ghost", label: "a long label going nowhere" }] };
  expect(computeStewardDiagramLayout(withGhost, false).cardBoxes).toEqual(computeStewardDiagramLayout(base, false).cardBoxes);
});

test("an arrow naming a missing card does not push a real pair apart", () => {
  const base = model({ rows: [[card("a"), card("b")]], edges: [{ from: "a", to: "b", label: "hands off" }] });
  const withGhost: StewardDiagramModel = {
    ...base,
    edges: [{ from: "b", to: "ghost" }, { from: "ghost", to: "a" }, ...base.edges],
  };
  const real = pathOf(computeStewardDiagramLayout(withGhost, false), 2);
  expect(real.ends).toEqual(pathOf(computeStewardDiagramLayout(base, false), 0).ends);
});

test("a long label between neighbouring cards wraps inside the gutter", () => {
  const layout = chart({
    rows: [[card("a"), card("b")]],
    edges: [{ from: "a", to: "b", label: "returns the signed engagement letter promptly" }],
  });
  const [label] = labelBoxes(layout);
  expect(label!.lines).toEqual(["returns the signed", "engagement letter", "promptly"]);
  expectLabelsOffCards(layout);
  const [a, b] = layout.cardBoxes;
  expect(b!.x - (a!.x + a!.width)).toBe(150);
  expect(label!.x).toBeGreaterThanOrEqual(a!.x + a!.width + 4);
  expect(label!.x + label!.width).toBeLessThanOrEqual(b!.x - 4);
});

test("a two-line label between neighbours sits wholly above its arrow", () => {
  const layout = chart({
    rows: [[card("a"), card("b")]],
    edges: [{ from: "a", to: "b", label: "returns the signed letter promptly" }],
  });
  const [label] = labelBoxes(layout);
  expect(label!.lines).toHaveLength(2);
  const lineY = pathOf(layout, 0).ends!.from[1];
  expect(label!.y + label!.height).toBe(lineY - 2);
  expectLabelsOffCards(layout);
});

test("a one-word label that fits its gutter stays on one line", () => {
  const layout = chart({ rows: [[card("a"), card("b")]], edges: [{ from: "a", to: "b", label: "submitted" }] });
  expect(labelBoxes(layout)[0]!.lines).toEqual(["submitted"]);
  // The widest label a gutter grows for still fits it on one line.
  const widest = chart({ rows: [[card("a"), card("b")]], edges: [{ from: "a", to: "b", label: "signed engagement ltr" }] });
  expect(labelBoxes(widest)[0]!.lines).toEqual(["signed engagement ltr"]);
});

test("a label too tall to sit above its arrow hangs below it instead of rising into the heading", () => {
  const layout = chart({
    title: "Intake",
    rows: [[card("a", { bullets: ["One", "Two", "Three", "Four"] }), card("b")]],
    edges: [
      {
        from: "a",
        to: "b",
        label: "returns the signed engagement letter and the conflict waiver to the responsible attorney promptly",
      },
    ],
  });
  const [label] = labelBoxes(layout);
  expect(label!.lines.length).toBeGreaterThanOrEqual(4);
  expect(label!.y).toBe(pathOf(layout, 0).ends!.from[1] + 3);
  expectLabelsOffCards(layout);
});

test("labels on arrows between rows keep the general width", () => {
  const layout = chart({
    rows: [[card("a")], [card("b")]],
    edges: [{ from: "a", to: "b", label: "returns the signed engagement letter promptly" }],
  });
  expect(labelBoxes(layout)[0]!.lines).toEqual(["returns the signed engagement letter", "promptly"]);
});

test("layout does not depend on anything but the model", () => {
  const source = {
    rows: TWO_BY_TWO,
    edges: [
      { from: "a", to: "d", label: "approve" },
      { from: "d", to: "a", label: "send back" },
      { from: "a", to: "b", label: "copies" },
      { from: "b", to: "a", label: "acknowledges" },
    ],
  };
  expect(chart(source)).toEqual(chart(source));
});
