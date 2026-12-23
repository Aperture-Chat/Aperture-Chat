import { describe, expect, it } from "vitest";
import { besideField, buildGeometry, nearestVisible, panesForRect, stepInRange, editorBox } from "./geometry";
import type { Sheet } from "./sheetModel";

/** Columns 100px and rows 24px wide, as the defaults are. */
function geometryWith(freeze?: { rows: number; cols: number }) {
  const sheet: Sheet = { id: "s", name: "S", cells: {}, freeze };
  return buildGeometry(sheet, { rows: 40, cols: 20 }, new Set(), 1);
}

describe("panesForRect", () => {
  it("puts everything in the main pane when nothing is frozen", () => {
    expect(panesForRect(geometryWith(), { x: 0, y: 0, w: 640, h: 320 })).toEqual(["main"]);
  });

  it("spreads a chart anchored in a frozen column across the freeze line, as Excel draws it", () => {
    const geometry = geometryWith({ rows: 1, cols: 1 });
    expect(panesForRect(geometry, { x: 2, y: 218, w: 640, h: 320 })).toEqual(["main", "left"]);
    expect(panesForRect(geometry, { x: 2, y: 2, w: 640, h: 320 })).toEqual(["main", "top", "left", "corner"]);
  });

  it("keeps a chart that fits inside one region in that region only", () => {
    const geometry = geometryWith({ rows: 1, cols: 1 });
    expect(panesForRect(geometry, { x: 2, y: 50, w: 90, h: 100 })).toEqual(["left"]);
    expect(panesForRect(geometry, { x: 300, y: 2, w: 200, h: 20 })).toEqual(["top"]);
    expect(panesForRect(geometry, { x: 300, y: 300, w: 200, h: 200 })).toEqual(["main"]);
  });

  it("treats a box that only touches the freeze line as on one side", () => {
    const geometry = geometryWith({ rows: 1, cols: 1 });
    expect(panesForRect(geometry, { x: 0, y: 100, w: 100, h: 50 })).toEqual(["left"]);
    expect(panesForRect(geometry, { x: 100, y: 100, w: 50, h: 50 })).toEqual(["main"]);
    expect(panesForRect(geometry, { x: 300, y: 0, w: 50, h: 24 })).toEqual(["top"]);
    expect(panesForRect(geometry, { x: 300, y: 24, w: 50, h: 24 })).toEqual(["main"]);
  });
});

describe("room to type in a cell", () => {
  const view = { w: 800, h: 500 };
  const main = { x: 46, y: 24, offsetX: -200, offsetY: -100 };

  it("starts at the cell and ends where the grid does, so long text wraps in view", () => {
    expect(editorBox(main, { x: 700, y: 148, w: 96, h: 24 }, view)).toEqual({ left: 546, top: 72, minWidth: 96, minHeight: 24, maxWidth: 254, maxHeight: 428, clipPath: "none" });
    expect(editorBox(main, { x: 940, y: 148, w: 96, h: 24 }, view).maxWidth).toBe(96);
  });

  it("grows upward from a cell near the bottom", () => {
    expect(editorBox(main, { x: 700, y: 524, w: 96, h: 24 }, view)).toMatchObject({ bottom: 28, maxHeight: 448 });
    expect(editorBox(main, { x: 700, y: 524, w: 96, h: 24 }, view)).not.toHaveProperty("top");
    // The grid got shorter while typing: the cell is below its edge, the editor is not.
    expect(editorBox(main, { x: 700, y: 574, w: 96, h: 24 }, view).bottom).toBe(0);
  });

  it("goes under the headings when its cell is scrolled away", () => {
    expect(editorBox(main, { x: 150, y: 90, w: 96, h: 24 }, view).clipPath).toBe("inset(10px -100vw -100vh 50px)");
  });
});

describe("a list beside the field being typed in", () => {
  const view = { w: 1000, h: 700 };
  const list = { w: 420, h: 280 };

  it("opens under the field, and moves left when it would run off the right edge", () => {
    expect(besideField({ left: 100, top: 40, bottom: 64 }, list, view)).toEqual({ left: 100, top: 70, maxHeight: 622 });
    expect(besideField({ left: 900, top: 40, bottom: 64 }, list, view).left).toBe(572);
    expect(besideField({ left: 200, top: 40, bottom: 64 }, { w: 380, h: 280 }, { w: 390, h: 700 }).left).toBe(8);
  });

  it("opens above a field near the bottom, right against it", () => {
    expect(besideField({ left: 100, top: 600, bottom: 624 }, list, view)).toEqual({ left: 100, top: 314, maxHeight: 586 });
    expect(besideField({ left: 100, top: 600, bottom: 624 }, { w: 200, h: 30 }, view).top).toBe(630);
  });

  it("takes the roomier side and shrinks to it when neither has room for all of it", () => {
    expect(besideField({ left: 0, top: 200, bottom: 224 }, list, { w: 400, h: 400 })).toEqual({ left: 8, top: 8, maxHeight: 186 });
    expect(besideField({ left: 0, top: 100, bottom: 124 }, list, { w: 400, h: 300 })).toEqual({ left: 8, top: 130, maxHeight: 162 });
  });
});

describe("moving around hidden rows and columns", () => {
  const hidden = { hiddenRows: new Set([2, 4]), hiddenCols: new Set([1]) };
  const range = { r1: 1, c1: 0, r2: 4, c2: 2 };

  it("walks a selection cell by cell, wrapping past what is hidden", () => {
    const walk = (row: number, col: number, direction: "down" | "up" | "right" | "left") => Object.values(stepInRange(hidden, range, { row, col }, direction));
    expect(walk(1, 0, "down")).toEqual([3, 0]);
    expect(walk(3, 0, "down")).toEqual([1, 2]);
    expect(walk(3, 2, "down")).toEqual([1, 0]);
    expect(walk(1, 0, "up")).toEqual([3, 2]);
    expect(walk(1, 0, "right")).toEqual([1, 2]);
    expect(walk(1, 2, "right")).toEqual([3, 0]);
    expect(walk(1, 0, "left")).toEqual([3, 2]);
  });

  it("lands on the nearest cell in view", () => {
    expect(nearestVisible(hidden, { row: 4, col: 0 })).toEqual({ row: 3, col: 0 });
    expect(nearestVisible(hidden, { row: 3, col: 1 })).toEqual({ row: 3, col: 0 });
    expect(nearestVisible({ hiddenRows: new Set([0]), hiddenCols: new Set() }, { row: 0, col: 5 })).toEqual({ row: 1, col: 5 });
  });
});
