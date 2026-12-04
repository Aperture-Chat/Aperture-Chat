/** What a picture's own bytes say it is. A label (a data URL's type, a
 * server's Content-Type) can be wrong; the file's first bytes cannot. */
export type PictureFormat = "png" | "jpeg" | "gif" | "webp";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_START = [0xff, 0xd8, 0xff];

/** A place before or past the bytes reads undefined, which matches no byte. */
function startsWith(bytes: Uint8Array, prefix: readonly number[], at = 0) {
  return prefix.every((value, index) => bytes[at + index] === value);
}

function asciiAt(bytes: Uint8Array, at: number, text: string) {
  return startsWith(bytes, Array.from(text, (char) => char.charCodeAt(0)), at);
}

/** A real PNG: the signature, then an IHDR chunk with a width and height. */
function isPng(bytes: Uint8Array) {
  if (!startsWith(bytes, PNG_SIGNATURE) || !asciiAt(bytes, 12, "IHDR") || bytes.length < 24) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(16) > 0 && view.getUint32(20) > 0;
}

/** The picture format the bytes hold, or null when they are not a picture
 * this app can put in a file (text, markup, a truncated or empty header). */
export function pictureFormat(bytes: Uint8Array): PictureFormat | null {
  if (isPng(bytes)) return "png";
  if (startsWith(bytes, JPEG_START)) return "jpeg";
  if (asciiAt(bytes, 0, "GIF87a") || asciiAt(bytes, 0, "GIF89a")) return "gif";
  if (asciiAt(bytes, 0, "RIFF") && asciiAt(bytes, 8, "WEBP")) return "webp";
  return null;
}

export type PictureDimensions = { width: number; height: number };

function pngDimensions(bytes: Uint8Array): PictureDimensions | null {
  if (bytes.length < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

/** A start-of-frame marker (C0-CF, except DHT C4, JPG C8, and DAC CC). */
function isJpegFrameMarker(marker: number) {
  return marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
}

function frameSize(bytes: Uint8Array, offset: number): PictureDimensions | null {
  const height = (bytes[offset + 5] << 8) | bytes[offset + 6];
  const width = (bytes[offset + 7] << 8) | bytes[offset + 8];
  return width > 0 && height > 0 ? { width, height } : null;
}

/** One step through a JPEG's markers: the size when this segment is the
 * frame header, and where the next segment starts (null: the bytes end). */
function jpegStep(bytes: Uint8Array, offset: number): { size: PictureDimensions | null; next: number | null } {
  if (bytes[offset] !== 0xff) return { size: null, next: offset + 1 };
  const marker = bytes[offset + 1];
  if (marker === 0xd8 || marker === 0xd9) return { size: null, next: offset + 2 };
  const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
  if (length < 2 || offset + 2 + length > bytes.length) return { size: null, next: null };
  return { size: isJpegFrameMarker(marker) && length >= 7 ? frameSize(bytes, offset) : null, next: offset + 2 + length };
}

/** The size in a JPEG's frame header (walking its marker segments). */
function jpegDimensions(bytes: Uint8Array): PictureDimensions | null {
  let offset = 2;
  while (offset + 8 < bytes.length) {
    const step = jpegStep(bytes, offset);
    if (step.size || step.next === null) return step.size;
    offset = step.next;
  }
  return null;
}

/** The pixel size a PNG or JPEG's own header gives, or null when the header
 * holds none (a broken file, or bytes that only start like a picture). */
export function pictureDimensions(bytes: Uint8Array, format: "png" | "jpeg"): PictureDimensions | null {
  return format === "png" ? pngDimensions(bytes) : jpegDimensions(bytes);
}

const PNG_END = [0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
const JPEG_END = [0xff, 0xd9];

/** True when a PNG ends with its IEND chunk, or a JPEG with its end marker:
 * the file was not cut off. */
export function isCompletePicture(bytes: Uint8Array, format: "png" | "jpeg"): boolean {
  const end = format === "png" ? PNG_END : JPEG_END;
  return startsWith(bytes, end, bytes.length - end.length);
}
