import { vi } from "vitest";

/** A tiny real PNG (4 x 3), as a browser canvas would hand back. */
export const CANVAS_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEklEQVR4nGP4z8DAwMDAwMDAAAANAAH/Kd3wAAAAAElFTkSuQmCC";

export type BrowserPictures = {
  /** Every address the page asked the browser to load as a picture. */
  loads: string[];
  /** Every canvas the export read back, at the size it was drawn. */
  canvases: Array<{ width: number; height: number; type: string; filled: boolean }>;
};

/**
 * Runs the export code as it runs in a real browser (out of test mode), with
 * a picture element that loads any `data:` address at the given natural size
 * and fails any other, and a canvas that records what it was asked to give
 * back. `readBack` plays the browser's `toDataURL`: Chromium answers `data:,`
 * for a canvas beyond its size limit.
 */
export function browserPictures(
  natural: { width: number; height: number },
  readBack: (canvas: { width: number; height: number }) => string = () => CANVAS_PNG,
): BrowserPictures {
  const seen: BrowserPictures = { loads: [], canvases: [] };
  vi.stubEnv("MODE", "production");
  vi.stubEnv("VITEST", "false");
  vi.stubEnv("NODE_ENV", "production");
  class FakeImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    crossOrigin = "";
    naturalWidth = natural.width;
    naturalHeight = natural.height;
    set src(value: string) {
      seen.loads.push(value);
      queueMicrotask(() => (value.startsWith("data:") ? this.onload?.() : this.onerror?.()));
    }
  }
  vi.stubGlobal("Image", FakeImage);
  const filled = new WeakSet<HTMLCanvasElement>();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    const canvas = this;
    return {
      fillStyle: "",
      fillRect: () => filled.add(canvas),
      drawImage: () => undefined,
    } as unknown as CanvasRenderingContext2D;
  } as unknown as HTMLCanvasElement["getContext"]);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (
    this: HTMLCanvasElement,
    type?: string,
  ) {
    seen.canvases.push({ width: this.width, height: this.height, type: type ?? "image/png", filled: filled.has(this) });
    return readBack({ width: this.width, height: this.height });
  });
  return seen;
}

/** Puts the test runtime back after `browserPictures`. */
export function leaveBrowser() {
  // Set back one by one: the test setup stubs other variables that must stay.
  vi.stubEnv("MODE", "test");
  vi.stubEnv("VITEST", "true");
  vi.stubEnv("NODE_ENV", "test");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
}
