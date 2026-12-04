/** What counts as a diagram's drawn picture.
 *
 * A diagram figure is drawn when it holds a real PNG or JPEG picture as data:
 * the only picture form the account copy keeps (the server's sanitizer drops
 * every other address). A browser past its canvas limit answers `data:,`, and
 * an empty or cut-off address shows nothing; neither is a picture.
 */

import { pictureFormat } from "./pictureBytes";

const PICTURE_DATA = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]{32,})/i;

/** The first bytes of a PNG or JPEG data URL (enough for its header), or null
 * when the address is not one. */
function pictureHead(src: string): { format: string; bytes: Uint8Array } | null {
  const match = PICTURE_DATA.exec(src.trim());
  if (!match) return null;
  try {
    const head = atob(match[2].slice(0, 44));
    return { format: match[1].toLowerCase(), bytes: Uint8Array.from(head, (char) => char.charCodeAt(0)) };
  } catch {
    return null;
  }
}

/** True when the address is a PNG or JPEG picture whose bytes say so. */
export function isPictureData(src: string | null | undefined): boolean {
  const head = src ? pictureHead(src) : null;
  return Boolean(head && pictureFormat(head.bytes) === head.format);
}

/** Pixel size of a PNG data URL, read from its IHDR header; null when the
 * data is not a PNG (a browser past its canvas limit answers `data:,`). */
export function pngDimensions(dataUrl: string): { width: number; height: number } | null {
  const head = pictureHead(dataUrl);
  if (!head || head.format !== "png" || pictureFormat(head.bytes) !== "png") return null;
  const view = new DataView(head.bytes.buffer);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}
