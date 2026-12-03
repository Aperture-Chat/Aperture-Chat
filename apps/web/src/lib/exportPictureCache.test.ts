import { expect, test, vi } from "vitest";
import { createExportPictureCache } from "./exportPictureCache";

const PNG = "data:image/png;base64,iVBORw0KGgo=";

test("a picture read by address is read once and shared", async () => {
  const read = vi.fn(async () => PNG);
  const cache = createExportPictureCache(read);
  const src = "/api/chat/generated-images/a.jpg?token=v1.x";

  expect(await Promise.all([cache.read(src), cache.read(src), cache.read(` ${src} `)])).toEqual([PNG, PNG, PNG]);
  expect(read).toHaveBeenCalledTimes(1);
  expect(cache.size()).toBe(1);
});

test("a picture already held as data is handed back as it is and never kept", async () => {
  const read = vi.fn(async (src: string) => src);
  const cache = createExportPictureCache(read);
  const webp = `data:image/webp;base64,${"A".repeat(400_000)}`;

  expect(await cache.read(webp)).toBe(webp);
  expect(cache.size()).toBe(0);
});

test("a read that failed is tried again next time", async () => {
  const read = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(PNG);
  const cache = createExportPictureCache(read);
  const src = "https://images.example.test/a.png";

  expect(await cache.read(src)).toBeNull();
  expect(cache.size()).toBe(0);
  expect(await cache.read(src)).toBe(PNG);
  expect(read).toHaveBeenCalledTimes(2);
});
