import { expect, test } from "vitest";
import { boxesOverlap, placeArrowLabel, type ArrowLabel, type LabelArea, type PlacementBox } from "./diagramLabelPlacement";

const AREA: LabelArea = { width: 640, margin: 30, top: 20 };

function box(x: number, y: number, width = 60, height = 14): PlacementBox {
  return { x, y, width, height };
}

function asLabel(item: PlacementBox): ArrowLabel {
  return { centerX: item.x + item.width / 2, top: item.y, width: item.width, height: item.height };
}

/** Places a label given as its drawn rectangle; returns the rectangle it ends up in. */
function placeLabel(natural: PlacementBox, labels: PlacementBox[], cards: PlacementBox[], area: LabelArea): PlacementBox {
  const placed = placeArrowLabel(asLabel(natural), labels.map(asLabel), cards, area);
  return { x: placed.centerX - placed.width / 2, y: placed.top, width: placed.width, height: placed.height };
}

test("boxes overlap only when they share an area; touching edges do not count", () => {
  expect(boxesOverlap(box(0, 0), box(59, 13))).toBe(true);
  expect(boxesOverlap(box(59, 13), box(0, 0))).toBe(true);
  expect(boxesOverlap(box(0, 0), box(60, 0))).toBe(false);
  expect(boxesOverlap(box(60, 0), box(0, 0))).toBe(false);
  expect(boxesOverlap(box(0, 0), box(0, 14))).toBe(false);
  expect(boxesOverlap(box(0, 14), box(0, 0))).toBe(false);
});

test("a margin counts boxes that are nearly touching as overlapping", () => {
  expect(boxesOverlap(box(0, 0), box(61, 0), 2)).toBe(true);
  expect(boxesOverlap(box(61, 0), box(0, 0), 2)).toBe(true);
  expect(boxesOverlap(box(0, 0), box(62, 0), 2)).toBe(false);
  expect(boxesOverlap(box(0, 0), box(0, 15), 2)).toBe(true);
  expect(boxesOverlap(box(0, 15), box(0, 0), 2)).toBe(true);
  expect(boxesOverlap(box(0, 0), box(0, 16), 2)).toBe(false);
});

test("a label that touches nothing stays exactly where it is", () => {
  const natural = box(200, 100);
  // The label itself comes back, anchored where it was.
  const label: ArrowLabel = { centerX: 230.25, top: 100, width: 60.5, height: 14 };
  expect(placeArrowLabel(label, [], [], AREA)).toEqual(label);
  expect(placeLabel(natural, [box(200, 120)], [box(100, 140, 300, 80)], AREA)).toEqual(natural);
  // Clear by exactly the placing margin on every side.
  expect(placeLabel(natural, [box(200, 116), box(262, 100), box(138, 100), box(200, 84)], [], AREA)).toEqual(natural);
});

test("a label on an earlier label first steps one line straight down", () => {
  expect(placeLabel(box(200, 100), [box(200, 100)], [], AREA)).toEqual(box(200, 116));
  // Nearly touching counts: one pixel short of the margin still moves.
  expect(placeLabel(box(200, 100), [box(200, 115)], [], AREA)).toEqual(box(200, 84));
});

test("when below is taken the label steps up, then further down, then further up", () => {
  const natural = box(200, 100);
  const below = box(200, 116);
  const above = box(200, 84);
  expect(placeLabel(natural, [natural, below], [], AREA)).toEqual(above);
  expect(placeLabel(natural, [natural, below, above], [], AREA)).toEqual(box(200, 132));
  expect(placeLabel(natural, [natural, below, above, box(200, 132)], [], AREA)).toEqual(box(200, 68));
  // The furthest step is three lines; a block that leaves only that spot free.
  expect(placeLabel(natural, [box(200, 52, 60, 94)], [], AREA)).toEqual(box(200, 148));
  expect(placeLabel(natural, [box(200, 70, 60, 110)], [], AREA)).toEqual(box(200, 52));
});

test("with the whole column taken the label moves diagonally, then sideways", () => {
  const natural = box(200, 100);
  // A tall earlier block leaves no free spot straight up or down.
  const column = box(200, 40, 60, 140);
  expect(placeLabel(natural, [column], [], AREA)).toEqual(box(264, 116));
  // Wider on the right: the label goes left instead.
  const wide = box(200, 40, 70, 140);
  expect(placeLabel(natural, [wide], [], AREA)).toEqual(box(136, 116));
  // Partly beside the label: the shorter sideways step is enough.
  expect(placeLabel(natural, [box(230, 40, 60, 140)], [], AREA)).toEqual(box(232 - 64, 116));
  expect(placeLabel(natural, [box(170, 40, 60, 140)], [], AREA)).toEqual(box(232, 116));
  // Only the row the label is on is free.
  const blocks = [box(100, 30, 260, 68), natural, box(100, 116, 260, 68)];
  expect(placeLabel(natural, blocks, [], AREA)).toEqual(box(264, 100));
});

test("a moved label stays inside the chart's side margins and below its top", () => {
  const natural = box(540, 30, 60, 14);
  const column = box(540, 20, 60, 100);
  // Right is outside the margin, so the label goes left.
  expect(placeLabel(natural, [column], [], AREA)).toEqual(box(476, 46));
  const left = box(34, 30, 60, 14);
  expect(placeLabel(left, [box(34, 20, 60, 100)], [], AREA)).toEqual(box(98, 46));
  // Up would cross the top bound, so the label keeps going down.
  expect(placeLabel(box(200, 30), [box(200, 30), box(200, 46)], [], AREA)).toEqual(box(200, 62));
  // A spot exactly on the bounds is allowed.
  expect(placeLabel(box(200, 36), [box(200, 36), box(200, 52)], [], AREA)).toEqual(box(200, 20));
  expect(placeLabel(box(486, 100), [box(486, 40, 60, 140)], [], AREA)).toEqual(box(550, 116));
  expect(placeLabel(box(487, 100), [box(487, 40, 60, 140)], [], AREA)).toEqual(box(423, 116));
  expect(placeLabel(box(94, 100), [box(94, 40, 60, 140)], [box(158, 40, 60, 200)], AREA)).toEqual(box(30, 116));
  expect(placeLabel(box(93, 100), [box(93, 40, 60, 140)], [box(157, 40, 60, 200)], AREA)).toEqual(box(157, 116));
});

test("a label on a card moves to a spot clear of cards and labels", () => {
  const natural = box(200, 100);
  const card = box(100, 104, 300, 80);
  expect(placeLabel(natural, [], [card], AREA)).toEqual(box(200, 84));
  // The first spot off the labels is on a card: keep looking for one off both.
  expect(placeLabel(natural, [natural], [box(100, 118, 300, 80)], AREA)).toEqual(box(200, 84));
});

test("when every spot touches a card the label only avoids earlier labels", () => {
  const natural = box(200, 100);
  const wall = box(0, 0, 640, 400);
  expect(placeLabel(natural, [], [wall], AREA)).toEqual(natural);
  expect(placeLabel(natural, [natural], [wall], AREA)).toEqual(box(200, 116));
});

test("when no spot is free of earlier labels the label keeps its natural position", () => {
  const natural = box(200, 100);
  expect(placeLabel(natural, [box(0, 0, 640, 400)], [], AREA)).toEqual(natural);
});

test("a label that starts outside the margins is still placed", () => {
  const natural = box(10, 100);
  expect(placeLabel(natural, [], [], AREA)).toEqual(natural);
  expect(placeLabel(natural, [natural], [], AREA)).toEqual(box(42, 116));
});
