/** How a slide shows its picture: whole, or filling its box.
 *
 * A picture that carries information (a chart, a diagram, a screenshot) must
 * be seen whole: cropping it cuts off bars, boxes, and labels. A photo fills
 * its box, cropped at the edges, as slides have always shown photos.
 *
 * The picture's own format tells them apart, so nothing extra is stored and
 * every deck, old or new, shows the same way in every tab. Pictures are
 * stored losslessly (PNG or GIF) when they are drawn: charts and diagrams are
 * PNG, and an uploaded or pasted picture stays PNG while it is small enough to
 * (line art compresses well; a photo does not). Photos are stored as JPEG:
 * AI pictures, photos found on the web, and photos from this device.
 *
 * The editor (CSS object-fit), the picture blade, and the .pptx writer all ask
 * this one rule, so the editor shows what the file will contain.
 */

import type { DeckBox } from "./deckGeometry";

export type DeckPictureFit = "whole" | "fill";

const LOSSLESS_DATA_PICTURE = /^data:image\/(png|gif)[;,]/i;
const LOSSLESS_PICTURE_PATH = /\.(png|gif)$/i;

/** Whether the picture at `src` is shown whole or fills its box. */
export function deckPictureFit(src: string): DeckPictureFit {
  return LOSSLESS_DATA_PICTURE.test(src) || LOSSLESS_PICTURE_PATH.test(webPicturePath(src)) ? "whole" : "fill";
}

function webPicturePath(src: string): string {
  if (!/^https:\/\//i.test(src)) return "";
  try {
    return new URL(src).pathname;
  } catch {
    return "";
  }
}

/** Where a whole picture of `width` x `height` sits in its box: as large as
 * fits, centred, at its own shape (CSS object-fit: contain). */
export function wholePictureBox(box: DeckBox, width: number, height: number): DeckBox {
  const scale = Math.min(box.w / Math.max(1, width), box.h / Math.max(1, height));
  const w = width * scale;
  const h = height * scale;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

/** The CSS that draws the picture at `src` the way the .pptx holds it. */
export function deckPictureObjectFit(src: string): "contain" | "cover" {
  return deckPictureFit(src) === "whole" ? "contain" : "cover";
}

/** Redraws a picture no larger than `maxEdge` on its long side, as PNG or JPEG;
 * null when it cannot be drawn. */
export type PictureRedraw = (src: string, maxEdge: number, type: "image/png" | "image/jpeg") => Promise<string | null>;

/** A lossless picture (a chart, a diagram, a screenshot) kept lossless: redrawn
 * as PNG at the first of `maxEdges` that fits `limit` characters. Null for a
 * JPEG or WebP, and for a PNG too large to keep at any of them (a photo saved
 * as PNG): the caller stores those as JPEG, and the slide fills its box. */
export async function losslessPictureWithin(
  src: string,
  maxEdges: number[],
  redraw: PictureRedraw,
  limit: number,
): Promise<string | null> {
  if (deckPictureFit(src) !== "whole") return null;
  for (const edge of maxEdges) {
    const png = await redraw(src, edge, "image/png");
    if (png && png.length <= limit) return png;
  }
  return null;
}
