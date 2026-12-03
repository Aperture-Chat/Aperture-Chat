import { expect, test } from "vitest";
import { isCompletePicture, pictureDimensions, pictureFormat } from "./pictureBytes";

const bytes = (...values: number[]) => new Uint8Array(values);
const ascii = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));
/** A PNG signature and IHDR chunk for the given size. */
function pngHeader(width: number, height: number) {
  const be = (value: number) => [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
  return bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...be(width), ...be(height), 8, 2, 0, 0, 0);
}

test("a picture is named by its own bytes, not by its label", () => {
  expect(pictureFormat(pngHeader(10, 10))).toBe("png");
  expect(pictureFormat(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 16))).toBe("jpeg");
  expect(pictureFormat(ascii("GIF89a\x01\x00\x01\x00"))).toBe("gif");
  expect(pictureFormat(ascii("RIFF\x10\x00\x00\x00WEBPVP8L"))).toBe("webp");
});

test("text, markup, a bare PNG signature, and a PNG of no size are not pictures", () => {
  expect(pictureFormat(ascii("NOT_A_PNG_AT_ALL"))).toBeNull();
  expect(pictureFormat(ascii("<html>Not a JPEG</html>"))).toBeNull();
  expect(pictureFormat(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBeNull();
  expect(pictureFormat(pngHeader(0, 0))).toBeNull();
  expect(pictureFormat(pngHeader(640, 0))).toBeNull();
  expect(pictureFormat(bytes(0xff, 0xd8))).toBeNull();
  expect(pictureFormat(new Uint8Array())).toBeNull();
});

const IEND = [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
/** A JPEG start, a frame header for width x height, and its end marker. */
function jpeg(width: number, height: number, { end = true, frame = true } = {}) {
  const sof = [0xff, 0xc0, 0, 0x11, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  const app0 = [0xff, 0xe0, 0, 4, 0, 0];
  return bytes(0xff, 0xd8, ...app0, ...(frame ? sof : []), ...(end ? [0xff, 0xd9] : []));
}

test("a picture's size is read from its own header, or not at all", () => {
  expect(pictureDimensions(pngHeader(640, 480), "png")).toEqual({ width: 640, height: 480 });
  expect(pictureDimensions(jpeg(1400, 933), "jpeg")).toEqual({ width: 1400, height: 933 });
  expect(pictureDimensions(jpeg(1400, 933, { frame: false }), "jpeg")).toBeNull();
  expect(pictureDimensions(bytes(0xff, 0xd8, 0xff, 0x3c, 0x73, 0x63, 0x72, 0x69, 0x70, 0x74, 0x3e), "jpeg")).toBeNull();
});

test("a PNG or JPEG is complete only when it ends as the format says", () => {
  expect(isCompletePicture(bytes(...pngHeader(4, 4), ...IEND), "png")).toBe(true);
  expect(isCompletePicture(pngHeader(4, 4), "png")).toBe(false);
  expect(isCompletePicture(jpeg(4, 4), "jpeg")).toBe(true);
  expect(isCompletePicture(jpeg(4, 4, { end: false }), "jpeg")).toBe(false);
});

/** A PNG header with one byte changed, as damaged or mislabelled data. */
function pngWith(width: number, height: number, at: number, ...values: number[]) {
  const header = pngHeader(width, height);
  header.set(values, at);
  return header;
}

test("a PNG is named only with its whole signature, an IHDR chunk, and a size in both directions", () => {
  expect(pictureFormat(pngWith(10, 10, 0, 0x88))).toBeNull();
  expect(pictureFormat(pngWith(10, 10, 12, ...Array.from("IDAT", (char) => char.charCodeAt(0))))).toBeNull();
  expect(pictureFormat(pngHeader(0, 480))).toBeNull();
  expect(pictureFormat(pngHeader(1, 1))).toBe("png");
});

test("the first 24 bytes of a PNG are enough to name it; fewer are not", () => {
  expect(pictureFormat(pngHeader(640, 480).slice(0, 24))).toBe("png");
  expect(pictureFormat(pngHeader(640, 480).slice(0, 23))).toBeNull();
});

test("a GIF of either version is a GIF, and a RIFF file that is not WEBP is not a picture", () => {
  expect(pictureFormat(ascii("GIF87a\x01\x00\x01\x00"))).toBe("gif");
  expect(pictureFormat(ascii("RIFF\x10\x00\x00\x00WAVEfmt "))).toBeNull();
});

test("a PNG's size is read from a whole header only, and only when both sides have one", () => {
  expect(pictureDimensions(pngHeader(1, 1), "png")).toEqual({ width: 1, height: 1 });
  expect(pictureDimensions(pngHeader(640, 480).slice(0, 24), "png")).toEqual({ width: 640, height: 480 });
  expect(pictureDimensions(pngHeader(640, 480).slice(0, 23), "png")).toBeNull();
  expect(pictureDimensions(pngHeader(0, 480), "png")).toBeNull();
  expect(pictureDimensions(pngHeader(640, 0), "png")).toBeNull();
  expect(pictureDimensions(pngWith(640, 480, 0, 0x88), "png")).toBeNull();
  expect(pictureDimensions(pngWith(640, 480, 1, 0x51), "png")).toBeNull();
});

/** A JPEG made of its start marker and the given marker segments. */
const jpegOf = (...segments: number[][]) => bytes(0xff, 0xd8, ...segments.flat());
const segment = (marker: number, data: number[]) => [0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 255, ...data];
/** A frame header (SOF) for width x height with three components. */
const frame = (width: number, height: number, marker = 0xc0) =>
  segment(marker, [8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
const END = [0xff, 0xd9];
const JFIF = segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const QUANT_TABLE = segment(0xdb, new Array<number>(65).fill(1));
const HUFFMAN_TABLE = segment(0xc4, new Array<number>(29).fill(1));

test("a JPEG's size comes from its frame header, not from the JFIF, table, or other segments before it", () => {
  expect(pictureDimensions(jpegOf(JFIF, QUANT_TABLE, HUFFMAN_TABLE, frame(1400, 933), END), "jpeg")).toEqual({
    width: 1400,
    height: 933,
  });
});

test("every kind of JPEG frame header gives the size, up to the last one (lossless, arithmetic)", () => {
  expect(pictureDimensions(jpegOf(JFIF, frame(800, 600, 0xc2), END), "jpeg")).toEqual({ width: 800, height: 600 });
  expect(pictureDimensions(jpegOf(JFIF, frame(800, 600, 0xcf), END), "jpeg")).toEqual({ width: 800, height: 600 });
});

test("a JPEG frame of no width or no height has no size", () => {
  expect(pictureDimensions(jpegOf(frame(1, 1), END), "jpeg")).toEqual({ width: 1, height: 1 });
  expect(pictureDimensions(jpegOf(frame(0, 933), END), "jpeg")).toBeNull();
  expect(pictureDimensions(jpegOf(frame(1400, 0), END), "jpeg")).toBeNull();
});

test("stray bytes, a doubled start marker, and an empty segment before the frame are stepped over", () => {
  const size = { width: 640, height: 480 };
  expect(pictureDimensions(jpegOf([0, 0], frame(640, 480), END), "jpeg")).toEqual(size);
  expect(pictureDimensions(jpegOf([0xff, 0xd8], frame(640, 480), END), "jpeg")).toEqual(size);
  expect(pictureDimensions(jpegOf(segment(0xe0, []), frame(640, 480), END), "jpeg")).toEqual(size);
});

test("a segment's own data is skipped whole, even where it holds bytes that look like a marker", () => {
  const exif = segment(0xe1, [...Array.from("Exif", (char) => char.charCodeAt(0)), 0, 0, 0xff, 0xe1, 0xff, 0xff]);
  expect(pictureDimensions(jpegOf(exif, frame(640, 480), END), "jpeg")).toEqual({ width: 640, height: 480 });
});

test("a broken segment length or a frame header cut short gives no size", () => {
  expect(pictureDimensions(jpegOf([0xff, 0xe0, 0, 0], frame(640, 480), END), "jpeg")).toBeNull();
  expect(pictureDimensions(jpegOf([0xff, 0xe0, 0, 1], frame(640, 480), END), "jpeg")).toBeNull();
  expect(pictureDimensions(jpegOf(frame(640, 480).slice(0, -1)), "jpeg")).toBeNull();
});

test("a frame header just long enough to hold the size gives it, even as the last bytes of the file", () => {
  const shortest = [0xff, 0xc0, 0, 7, 8, 300 >> 8, 300 & 255, 400 >> 8, 400 & 255];
  expect(pictureDimensions(jpegOf(shortest, END), "jpeg")).toEqual({ width: 400, height: 300 });
  expect(pictureDimensions(jpegOf(JFIF, frame(1400, 933)), "jpeg")).toEqual({ width: 1400, height: 933 });
  expect(pictureDimensions(jpegOf([0xff, 0xc0, 0, 6, 8, 1, 0x2c, 1, 0x90, 0], END), "jpeg")).toBeNull();
});

test("a file shorter than the format's end marker is not complete", () => {
  expect(isCompletePicture(bytes(0xd9), "jpeg")).toBe(false);
  expect(isCompletePicture(new Uint8Array(), "png")).toBe(false);
});
