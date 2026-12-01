/** Where an arrow's label goes when its natural spot is taken.
 *
 * Labels are placed one at a time, in the order of the arrows. A label that
 * touches nothing stays put; otherwise it takes the first free spot from a
 * short, fixed list of nearby moves, so a chart always draws the same way.
 */

export type PlacementBox = { x: number; y: number; width: number; height: number };

/** An arrow label as drawn: its text block centred on `centerX`, top at `top`. */
export type ArrowLabel = { centerX: number; top: number; width: number; height: number };

/** The part of the chart a moved label may use: between the side margins
 * and below `top`. */
export type LabelArea = { width: number; margin: number; top: number };

/** Labels this close to something are treated as touching it. */
const CLEARANCE = 2;

/** One label line plus breathing room: a move of this size puts a label
 * fully above or below the line it was on. */
const LINE_STEPS = [16, -16, 32, -32, 48, -48];
const SIDE_STEPS = [32, -32, 64, -64];

/** Moves in the order they are tried: stay, straight down or up, then
 * diagonally, then sideways. */
const MOVES: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  ...LINE_STEPS.map((dy) => [0, dy] as const),
  ...SIDE_STEPS.flatMap((dx) => LINE_STEPS.map((dy) => [dx, dy] as const)),
  ...SIDE_STEPS.map((dx) => [dx, 0] as const),
];

/** Whether two boxes share an area. Touching edges do not count; `margin`
 * also counts boxes that come within that distance of each other. */
export function boxesOverlap(a: PlacementBox, b: PlacementBox, margin = 0): boolean {
  return (
    a.x < b.x + b.width + margin &&
    b.x < a.x + a.width + margin &&
    a.y < b.y + b.height + margin &&
    b.y < a.y + a.height + margin
  );
}

function labelBox(label: ArrowLabel): PlacementBox {
  return { x: label.centerX - label.width / 2, y: label.top, width: label.width, height: label.height };
}

function insideArea(box: PlacementBox, area: LabelArea): boolean {
  return box.x >= area.margin && box.x + box.width <= area.width - area.margin && box.y >= area.top;
}

function clearOf(others: PlacementBox[]) {
  return (box: PlacementBox) => !others.some((other) => boxesOverlap(box, other, CLEARANCE));
}

/** Where a label goes: where it naturally sits when that touches nothing,
 * else the first spot in reach that is clear of every earlier label and
 * every card, else one clear of the earlier labels, else where it was.
 * Earlier labels never move. */
export function placeArrowLabel(
  natural: ArrowLabel,
  earlier: ArrowLabel[],
  cards: PlacementBox[],
  area: LabelArea,
): ArrowLabel {
  const labels = earlier.map(labelBox);
  const spots = MOVES.map(([dx, dy]) => ({ ...natural, centerX: natural.centerX + dx, top: natural.top + dy })).filter(
    (spot, index) => index === 0 || insideArea(labelBox(spot), area),
  );
  const offLabels = spots.filter((spot) => clearOf(labels)(labelBox(spot)));
  return offLabels.find((spot) => clearOf(cards)(labelBox(spot))) ?? offLabels[0] ?? natural;
}
