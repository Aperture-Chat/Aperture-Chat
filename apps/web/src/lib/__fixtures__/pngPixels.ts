import { inflateSync } from "node:zlib";

/** A PNG (8-bit RGB or RGBA, not interlaced) decoded to its pixels, so a
 * test can look at what a picture shows. */
export function decodePng(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  let channels = 3;
  const data: Uint8Array[] = [];
  for (let at = 8; at < bytes.length; ) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.slice(at + 4, at + 8));
    const body = bytes.slice(at + 8, at + 8 + length);
    if (type === "IHDR") {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      if (body[8] !== 8 || body[12] !== 0) throw new Error("Only 8-bit, non-interlaced PNG is decoded here.");
      channels = body[9] === 6 ? 4 : body[9] === 2 ? 3 : 0;
      if (!channels) throw new Error("Only RGB or RGBA PNG is decoded here.");
    }
    if (type === "IDAT") data.push(body);
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const pixels = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x += 1) {
      const value = raw[y * (stride + 1) + 1 + x];
      const left = x >= channels ? pixels[y * stride + x - channels] : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const upLeft = y > 0 && x >= channels ? pixels[(y - 1) * stride + x - channels] : 0;
      const paeth = () => {
        const p = left + up - upLeft;
        const [a, b, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - upLeft)];
        return a <= b && a <= c ? left : b <= c ? up : upLeft;
      };
      const predictor = [0, left, up, (left + up) >> 1, paeth()][filter];
      pixels[y * stride + x] = (value + predictor) & 255;
    }
  }
  const pixel = (x: number, y: number) => Array.from(pixels.slice(y * stride + x * channels, y * stride + x * channels + 3));
  return { width, height, pixel };
}

type Decoded = ReturnType<typeof decodePng>;

/** True for the chart's teal bar colour (the editor's #0b95a0 to #0d6471). */
export function isBarColour([red, green, blue]: number[]) {
  return green - red > 50 && blue - red > 50;
}

/** Each bar of a chart picture, left to right: where it is across, and how
 * tall it stands, in the picture's pixels. Bars are found along a line just
 * above the chart's floor. */
export function chartBars(picture: Decoded) {
  let floor = picture.height - 1;
  const anyBarOn = (y: number) => Array.from({ length: picture.width }, (_, x) => x).some((x) => isBarColour(picture.pixel(x, y)));
  while (floor > 0 && !anyBarOn(floor)) floor -= 1;
  const bars: Array<{ left: number; right: number; height: number }> = [];
  for (let x = 0; x < picture.width; x += 1) {
    if (!isBarColour(picture.pixel(x, floor))) continue;
    const last = bars.at(-1);
    if (last && last.right === x - 1) last.right = x;
    else bars.push({ left: x, right: x, height: 0 });
  }
  bars.forEach((bar) => {
    const middle = Math.round((bar.left + bar.right) / 2);
    let top = floor;
    while (top > 0 && isBarColour(picture.pixel(middle, top - 1))) top -= 1;
    bar.height = floor - top + 1;
  });
  return bars;
}
