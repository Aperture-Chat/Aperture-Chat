import { expect, test } from "vitest";
import { listButtonPosition } from "./SheetGrid";

const cell = { x: 200, y: 48, w: 96, h: 24 };

test("the list button sits just outside the cell's right edge, centred on its height", () => {
  expect(listButtonPosition(cell, 400)).toEqual({ left: 298, top: 50 });
  // A taller (merged) cell keeps the button centred on the whole area.
  expect(listButtonPosition({ ...cell, h: 72 }, 400)).toEqual({ left: 298, top: 74 });
});

test("with no room on the right inside the visible pane it sits just inside the cell's right edge", () => {
  // The pane ends 10 past the cell: the button would be cut off outside it.
  expect(listButtonPosition(cell, 306)).toEqual({ left: 274, top: 50 });
  // Room for exactly the button: it stays outside.
  expect(listButtonPosition(cell, 318)).toEqual({ left: 298, top: 50 });
  expect(listButtonPosition(cell, 317)).toEqual({ left: 274, top: 50 });
});
