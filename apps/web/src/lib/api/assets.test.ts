import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { EXPORT_PICTURE_READ_TIMEOUT_MS, fetchExportImageDataUrl, findLicensedPictures } from "./assets";
import { apiBase } from "./http";

let bodies: Array<Record<string, unknown>>;

beforeEach(() => {
  bodies = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ pictures: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

test("every search says whether the person's Web switch was on", async () => {
  await findLicensedPictures("user-admin", { query: "Lighthouse at dawn", webEnabled: true });
  await findLicensedPictures("user-admin", { query: "Lighthouse at dawn", webEnabled: false });

  expect(bodies).toEqual([
    { query: "Lighthouse at dawn", subject: null, limit: 1, web_enabled: true },
    { query: "Lighthouse at dawn", subject: null, limit: 1, web_enabled: false },
  ]);
});

test("a long description is folded and cut at a whole word so it is searched, not rejected", async () => {
  const long = Array.from({ length: 67 }, (_, index) => `word${index}\n`).join("  ");
  expect(long.length).toBeGreaterThan(400);

  await findLicensedPictures("user-admin", {
    query: long,
    subject: `  ${"Ruth Bader Ginsburg ".repeat(8)}`,
    limit: 3,
    webEnabled: true,
  });

  const [{ query, subject, limit }] = bodies as Array<{ query: string; subject: string; limit: number }>;
  expect(query.length).toBeLessThanOrEqual(300);
  expect(query).toMatch(/^word0 word1 word2 /);
  expect(query).toMatch(/ word\d+$/);
  expect(long.replace(/\s+/g, " ").startsWith(`${query} `)).toBe(true);
  expect(subject.length).toBeLessThanOrEqual(120);
  expect(subject).toMatch(/^Ruth Bader Ginsburg .* Ginsburg$/);
  expect(limit).toBe(3);
});

test("a blank subject is sent as none", async () => {
  await findLicensedPictures("user-admin", { query: "Harbor", subject: "   ", webEnabled: true });
  expect(bodies[0].subject).toBeNull();
});

describe("reading a draft picture for export", () => {
  const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  let requests: Array<{ url: string; headers: Record<string, string> }>;

  beforeEach(() => {
    requests = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        requests.push({ url: String(input), headers: { ...(init?.headers as Record<string, string>) } });
        return new Response(JPEG_BYTES, { status: 200, headers: { "Content-Type": "image/jpeg" } });
      }),
    );
  });

  test("a picture on this site is read directly with the person's session, never through the image proxy", async () => {
    const src = "/api/chat/generated-images/0123456789abcdef0123456789abcdef.jpg?token=v1.signed";

    const dataUrl = await fetchExportImageDataUrl("user-jane", src);

    expect(dataUrl).toBe("data:image/jpeg;base64,/9j/2Q==");
    // The API may sit on its own address (the test setup gives it one); a
    // relative /api/ address belongs to it, not to the page.
    expect(apiBase).not.toBe(window.location.origin);
    expect(requests).toEqual([
      { url: `${apiBase}${src}`, headers: expect.objectContaining({ "x-aperture-user": "user-jane" }) },
    ]);
    expect(requests[0].url).not.toContain("image-proxy");
  });

  test("a relative address outside the API is the page's own", async () => {
    await fetchExportImageDataUrl("user-jane", "/assets/seal.png");
    expect(requests).toEqual([
      { url: `${window.location.origin}/assets/seal.png`, headers: expect.objectContaining({ "x-aperture-user": "user-jane" }) },
    ]);
  });

  test("the person's session goes only to the page and the API; every other address goes through the proxy", async () => {
    await fetchExportImageDataUrl("user-jane", "http://localhost:9999/internal.png");
    await fetchExportImageDataUrl("user-jane", "//evil.example/a.png");
    const trusted = [window.location.origin, new URL(apiBase).origin];
    expect(requests.map((request) => new URL(request.url).origin).every((origin) => trusted.includes(origin))).toBe(true);
    expect(requests.every((request) => request.url.startsWith(`${apiBase}/api/assets/image-proxy?url=`))).toBe(true);
  });

  test("an empty, blank, or in-page (#) address is no picture and is never fetched", async () => {
    for (const src of ["", "   ", "#section-1"]) {
      expect(await fetchExportImageDataUrl("user-jane", src)).toBeNull();
    }
    expect(requests).toEqual([]);
  });

  test("a picture held as data is recognised in any letter case", async () => {
    const held = "DATA:IMAGE/PNG;BASE64,iVBORw0KGgo=";
    expect(await fetchExportImageDataUrl("user-jane", held)).toBe(held);
    expect(requests).toEqual([]);
  });

  test("an answer labelled application/octet-stream is judged by its bytes", async () => {
    const png = Uint8Array.from(
      atob("iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEklEQVR4nGP4z8DAwMDAwMDAAAANAAH/Kd3wAAAAAElFTkSuQmCC"),
      (char) => char.charCodeAt(0),
    );
    vi.stubGlobal("fetch", vi.fn(async () => new Response(png, { headers: { "Content-Type": "application/octet-stream" } })));
    expect(await fetchExportImageDataUrl("user-jane", "/api/files/seal")).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);

    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>login</html>", { headers: { "Content-Type": "application/octet-stream" } })));
    expect(await fetchExportImageDataUrl("user-jane", "/api/files/page")).toBeNull();
  });

  test("a picture that never answers gives up after the time limit", async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal(
        "fetch",
        vi.fn(
          (_input: RequestInfo | URL, init?: RequestInit) =>
            new Promise<Response>((_resolve, reject) =>
              init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
            ),
        ),
      );
      const read = fetchExportImageDataUrl("user-jane", "/api/chat/generated-images/slow.jpg?token=v1.x");
      await vi.advanceTimersByTimeAsync(EXPORT_PICTURE_READ_TIMEOUT_MS);
      expect(await read).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  test("a full address on this site and a blob: address are read directly too", async () => {
    const blobUrl = `blob:${window.location.origin}/7d7f1c52-1a35-4c0a-9b55-1f5f0e1f2a10`;
    await fetchExportImageDataUrl("user-jane", `${window.location.origin}/api/chat/generated-images/a.png?token=v1.x`);
    await fetchExportImageDataUrl("user-jane", blobUrl);

    expect(requests.map((request) => request.url)).toEqual([
      `${window.location.origin}/api/chat/generated-images/a.png?token=v1.x`,
      blobUrl,
    ]);
  });

  test("a picture on another site goes through the signed-in image proxy", async () => {
    await fetchExportImageDataUrl("user-jane", "https://upload.wikimedia.org/photo.jpg");

    expect(requests).toEqual([
      {
        url: `${apiBase}/api/assets/image-proxy?url=https%3A%2F%2Fupload.wikimedia.org%2Fphoto.jpg`,
        headers: expect.objectContaining({ "x-aperture-user": "user-jane" }),
      },
    ]);
  });

  test("a picture already held in the draft is used as it is, with no request", async () => {
    const held = "data:image/png;base64,iVBORw0KGgo=";
    expect(await fetchExportImageDataUrl("user-jane", held)).toBe(held);
    expect(requests).toEqual([]);
  });

  test("an address that is not a picture, or a page that answers with an error, gives nothing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("expired", { status: 403 })));
    expect(await fetchExportImageDataUrl("user-jane", "/api/chat/generated-images/a.jpg?token=v1.old")).toBeNull();
    expect(await fetchExportImageDataUrl("user-jane", "javascript:alert(1)")).toBeNull();
    expect(await fetchExportImageDataUrl("user-jane", "")).toBeNull();
  });
});
