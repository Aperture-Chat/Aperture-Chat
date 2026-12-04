import { expect, test } from "vitest";
import { deckPictureFit, losslessPictureWithin, wholePictureBox } from "./deckPictureFit";

test("charts, diagrams, and other lossless pictures are shown whole; photos fill their box", () => {
  expect(deckPictureFit("data:image/png;base64,iVBORw0KGgo=")).toBe("whole");
  expect(deckPictureFit("DATA:IMAGE/PNG;base64,iVBORw0KGgo=")).toBe("whole");
  expect(deckPictureFit("data:image/gif;base64,R0lGODlh")).toBe("whole");
  expect(deckPictureFit("https://example.org/charts/revenue.png?size=large")).toBe("whole");
  expect(deckPictureFit("data:image/jpeg;base64,/9j/4AAQ")).toBe("fill");
  expect(deckPictureFit("data:image/webp;base64,UklGR")).toBe("fill");
  expect(deckPictureFit("https://example.org/photos/harbor.jpg")).toBe("fill");
  // Only the address's path names a format; a query or another scheme does not.
  expect(deckPictureFit("https://example.org/photo?name=chart.png")).toBe("fill");
  expect(deckPictureFit("http://example.org/chart.png")).toBe("fill");
  expect(deckPictureFit("")).toBe("fill");
});

test("a whole picture is as large as its box allows, at its own shape, centred", () => {
  // A wide chart in a squarer box: full width, centred top to bottom.
  expect(wholePictureBox({ x: 100, y: 50, w: 400, h: 300 }, 320, 100)).toEqual({ x: 100, y: 137.5, w: 400, h: 125 });
  // A tall diagram in a wide box: full height, centred side to side.
  expect(wholePictureBox({ x: 0, y: 0, w: 600, h: 200 }, 100, 200)).toEqual({ x: 250, y: 0, w: 100, h: 200 });
  // A small picture grows to the box, the way the editor shows it.
  expect(wholePictureBox({ x: 0, y: 0, w: 400, h: 200 }, 40, 20)).toEqual({ x: 0, y: 0, w: 400, h: 200 });
});

test("a screenshot or diagram from this device stays lossless while it fits; a photo or a huge PNG does not", async () => {
  const asked: string[] = [];
  // A PNG redraw that is small at 1280 px and below, the way line art compresses.
  const redraw = async (src: string, edge: number, type: string) => {
    asked.push(`${type}@${edge}`);
    return `data:${type};base64,${"A".repeat(edge > 1280 ? 2000 : 500)}`;
  };
  const kept = await losslessPictureWithin("data:image/png;base64,iVBOR", [1600, 1280, 1024], redraw, 1000);
  expect(kept).toBe(`data:image/png;base64,${"A".repeat(500)}`);
  expect(deckPictureFit(kept!)).toBe("whole");
  expect(asked).toEqual(["image/png@1600", "image/png@1280"]);

  // A photo is never redrawn as PNG.
  asked.length = 0;
  expect(await losslessPictureWithin("data:image/jpeg;base64,/9j/", [1600], redraw, 1000)).toBeNull();
  expect(asked).toEqual([]);

  // A PNG that is too large at every size is a photo: the caller makes it a JPEG.
  expect(await losslessPictureWithin("data:image/png;base64,iVBOR", [1600], redraw, 1000)).toBeNull();
  // A picture the browser cannot draw is not kept here either.
  expect(await losslessPictureWithin("data:image/gif;base64,R0lG", [1600], async () => null, 1000)).toBeNull();
});
