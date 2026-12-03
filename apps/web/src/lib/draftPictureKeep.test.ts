import { describe, expect, test, vi } from "vitest";
import accountPictureAddresses from "./__fixtures__/accountPictureAddresses.json";
import { mergeDraftHtml } from "./draftMerge";
import { REVISION_ASSET_PREFIX } from "./revisionAssets";

/** A place in the page, or a revision's stand-in: nothing to read. */
const namesNoPicture = (src: string) => /^[#]/.test(src.trim()) || src.trim().toLowerCase().startsWith(REVISION_ASSET_PREFIX);
import {
  DOCUMENT_PICTURE_BUDGET_CHARS,
  KEPT_PICTURES_AT_ONCE,
  KEPT_PICTURE_EDGES_PX,
  MAX_KEPT_PICTURE_CHARS,
  PICTURE_RETRY_AFTER_MS,
  accountKeepsPictureAddress,
  createPictureKeeper,
  keepPicture,
  loosePictureAddresses,
  pictureAllowance,
  pictureSaveBlocker,
  picturesNotStoredText,
  serverAttributeValue,
  swapKeptPictures,
  swapKeptPicturesInHtml,
  type PictureSaveState,
} from "./draftPictureKeep";

/** A JPEG whose header says width x height, padded (inside an APP1 segment)
 * so its data URL is about `chars` long. Enough for the size and dimension
 * checks; nothing here draws it. */
function jpegDataUrl(width: number, height: number, chars = 400) {
  const padding = Math.max(0, Math.floor((chars * 3) / 4) - 40);
  const bytes = [0xff, 0xd8];
  for (let left = padding; left > 0; left -= 65000) {
    const size = Math.min(left, 65000);
    bytes.push(0xff, 0xe1, ((size + 2) >> 8) & 0xff, (size + 2) & 0xff, ...new Array<number>(size).fill(0x41));
  }
  bytes.push(0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03);
  bytes.push(0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:image/jpeg;base64,${btoa(binary)}`;
}

/** A PNG with its header for width x height and its closing IEND chunk. */
function pngDataUrl(width: number, height: number, { complete = true } = {}) {
  const bytes = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52];
  bytes.push(...[width, height].flatMap((value) => [0, 0, value >> 8, value & 0xff]), 8, 6, 0, 0, 0, 0, 0, 0, 0);
  if (complete) bytes.push(0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82);
  return `data:image/png;base64,${btoa(String.fromCharCode(...bytes))}`;
}

/** Base64 of raw bytes, as a data URL with the given label. */
function dataUrlOf(label: string, bytes: number[]) {
  return `data:image/${label};base64,${btoa(String.fromCharCode(...bytes))}`;
}

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
};

const WEBP = "data:image/webp;base64,UklGRhYAAABXRUJQVlA4IAoAAAAQAAAAAAA=";
const GENERATED = "/api/chat/generated-images/0123456789abcdef0123456789abcdef.jpg?token=v1.signed";

function doc(...sources: string[]) {
  return `<p>Synthetic memo.</p>${sources.map((src) => `<figure><img src="${src}" alt="x"></figure>`).join("")}`;
}

describe("loosePictureAddresses", () => {
  test("lists every picture the account copy would lose, once each", () => {
    const html = doc(
      GENERATED,
      "https://example.test/a.png",
      "blob:http://localhost/1234",
      WEBP,
      "data:image/jpg;base64,AAAA",
      GENERATED,
    );
    expect(loosePictureAddresses(html)).toEqual([
      GENERATED,
      "https://example.test/a.png",
      "blob:http://localhost/1234",
      WEBP,
      "data:image/jpg;base64,AAAA",
    ]);
  });

  test("leaves pictures the draft already holds, placeholders, and empty addresses alone", () => {
    const html = `${doc(jpegDataUrl(10, 10), pngDataUrl(4, 4), "/api/drafts/preserved-assets/image-1")}<img alt="none">`;
    expect(loosePictureAddresses(html)).toEqual([]);
  });
});

describe("pictureAllowance", () => {
  test("one picture may take the full single-picture size", () => {
    expect(pictureAllowance(doc(GENERATED))).toBe(MAX_KEPT_PICTURE_CHARS);
  });

  test("six pictures in a short memo each have room for a 1400 px photo", () => {
    const sources = Array.from({ length: 6 }, (_, index) => `${GENERATED}&n=${index}`);
    expect(pictureAllowance(doc(...sources))).toBeGreaterThan(450_000);
  });

  test("twenty pictures share the document's budget", () => {
    const sources = Array.from({ length: 20 }, (_, index) => `https://example.test/${index}.jpg`);
    const html = doc(...sources);
    const text = html.length - sources.reduce((total, src) => total + src.length, 0);
    expect(pictureAllowance(html)).toBe(Math.floor((DOCUMENT_PICTURE_BUDGET_CHARS - text) / 20));
  });

  test("a picture used many times is counted every time it appears", () => {
    const html = doc(...new Array<string>(30).fill(GENERATED));
    const text = html.length - 30 * GENERATED.length;
    expect(pictureAllowance(html)).toBe(Math.floor((DOCUMENT_PICTURE_BUDGET_CHARS - text) / 30));
  });

  test("a document already near its limit leaves no room", () => {
    const held = jpegDataUrl(100, 100, DOCUMENT_PICTURE_BUDGET_CHARS);
    expect(pictureAllowance(doc(held, GENERATED))).toBe(0);
  });
});

describe("keepPicture", () => {
  test("a generated picture already small enough is kept byte for byte", async () => {
    const bytes = jpegDataUrl(1024, 1024, 200_000);
    const read = vi.fn(async () => bytes);
    const encode = vi.fn(async () => null);
    await expect(keepPicture(GENERATED, MAX_KEPT_PICTURE_CHARS, { read, encode })).resolves.toEqual({
      kind: "kept",
      dataUrl: bytes,
    });
    expect(read).toHaveBeenCalledWith(GENERATED);
    expect(encode).not.toHaveBeenCalled();
  });

  test("a small transparent PNG stays PNG", async () => {
    const bytes = pngDataUrl(64, 64);
    const encode = vi.fn(async () => null);
    await expect(keepPicture("blob:http://localhost/1", 10_000, { read: async () => bytes, encode })).resolves.toEqual({
      kind: "kept",
      dataUrl: bytes,
    });
    expect(encode).not.toHaveBeenCalled();
  });

  test("a webp picture is redrawn as JPEG at the editor's picture size", async () => {
    const jpeg = jpegDataUrl(1400, 900, 300_000);
    const encode = vi.fn(async () => jpeg);
    await expect(keepPicture("https://example.test/a.webp", MAX_KEPT_PICTURE_CHARS, { read: async () => WEBP, encode }))
      .resolves.toEqual({ kind: "kept", dataUrl: jpeg });
    expect(encode).toHaveBeenCalledWith(WEBP, 1400);
  });

  test("a large photo is redrawn smaller even when its bytes would fit", async () => {
    const photo = jpegDataUrl(4000, 3000, 500_000);
    const smaller = jpegDataUrl(1400, 1050, 250_000);
    const encode = vi.fn(async () => smaller);
    await expect(keepPicture(GENERATED, MAX_KEPT_PICTURE_CHARS, { read: async () => photo, encode })).resolves.toEqual({
      kind: "kept",
      dataUrl: smaller,
    });
  });

  test("steps the picture down until it fits the room the document has", async () => {
    const sizes: Record<number, number> = { 1400: 400_000, 1024: 220_000, 800: 140_000, 640: 90_000 };
    const encode = vi.fn(async (_src: string, edge: number) => jpegDataUrl(edge, edge, sizes[edge]));
    const result = await keepPicture(GENERATED, 150_000, { read: async () => WEBP, encode });
    expect(result.kind).toBe("kept");
    expect(result.kind === "kept" && result.dataUrl.length).toBeLessThanOrEqual(150_000);
    expect(encode.mock.calls.map((call) => call[1])).toEqual([1400, 1024, 800]);
  });

  test("says so when even the smallest size does not fit", async () => {
    const encode = vi.fn(async (_src: string, edge: number) => jpegDataUrl(edge, edge, 90_000));
    await expect(keepPicture(GENERATED, 10_000, { read: async () => WEBP, encode })).resolves.toEqual({
      kind: "too-large",
    });
  });

  test("a picture that cannot be read or drawn is reported unread", async () => {
    const encode = vi.fn(async () => null);
    await expect(keepPicture(GENERATED, MAX_KEPT_PICTURE_CHARS, { read: async () => null, encode })).resolves.toEqual({
      kind: "unread",
    });
    expect(encode).not.toHaveBeenCalled();
    await expect(keepPicture(GENERATED, MAX_KEPT_PICTURE_CHARS, { read: async () => WEBP, encode })).resolves.toEqual({
      kind: "unread",
    });
    await expect(
      keepPicture(GENERATED, MAX_KEPT_PICTURE_CHARS, { read: () => Promise.reject(new Error("down")), encode }),
    ).resolves.toEqual({ kind: "unread" });
  });
});

describe("createPictureKeeper", () => {
  test("reads each picture once and reuses what it kept", async () => {
    const bytes = jpegDataUrl(800, 600, 50_000);
    const read = vi.fn(async () => bytes);
    const keeper = createPictureKeeper({ now: () => 0 });
    const first = await keeper.keepAll(doc(GENERATED), { read, encode: async () => null });
    const second = await keeper.keepAll(doc(GENERATED, GENERATED), { read, encode: async () => null });
    expect(first.kept.get(GENERATED)).toBe(bytes);
    expect(second.kept.get(GENERATED)).toBe(bytes);
    expect(read).toHaveBeenCalledTimes(1);
  });

  test("a picture that failed is left alone for a while, then tried again", async () => {
    let clock = 0;
    const read = vi.fn(async (): Promise<string | null> => null);
    const keeper = createPictureKeeper({ now: () => clock });
    const deps = { read, encode: async () => null };
    expect((await keeper.keepAll(doc(GENERATED), deps)).kept.size).toBe(0);
    clock = 30_000;
    await keeper.keepAll(doc(GENERATED), deps);
    expect(read).toHaveBeenCalledTimes(1);
    clock = 61_000;
    read.mockResolvedValueOnce(jpegDataUrl(400, 300, 20_000));
    expect((await keeper.keepAll(doc(GENERATED), deps)).kept.has(GENERATED)).toBe(true);
    expect(read).toHaveBeenCalledTimes(2);
  });

  test("tells about a picture with no room only once", async () => {
    const held = jpegDataUrl(100, 100, DOCUMENT_PICTURE_BUDGET_CHARS);
    const keeper = createPictureKeeper({ now: () => 0 });
    const deps = { read: async () => jpegDataUrl(800, 600, 50_000), encode: async () => null };
    expect(keeper.takeUnreported((await keeper.keepAll(doc(held, GENERATED), deps)).tooLarge)).toBe(1);
    expect(keeper.takeUnreported((await keeper.keepAll(doc(held, GENERATED), deps)).tooLarge)).toBe(0);
  });

  test("nothing already in the draft is read", async () => {
    const read = vi.fn(async () => null);
    const result = await createPictureKeeper().keepAll(doc(jpegDataUrl(10, 10)), { read, encode: async () => null });
    expect(read).not.toHaveBeenCalled();
    expect(result.kept.size).toBe(0);
  });
});

describe("swapKeptPictures", () => {
  test("changes only the addresses it kept, on the same elements", () => {
    const root = document.createElement("div");
    root.innerHTML = doc(GENERATED, "https://example.test/down.jpg");
    const [kept, failed] = Array.from(root.querySelectorAll("img"));
    const bytes = jpegDataUrl(10, 10);
    expect(swapKeptPictures(root, new Map([[GENERATED, bytes]]))).toBe(1);
    expect(root.querySelectorAll("img")[0]).toBe(kept);
    expect(kept.getAttribute("src")).toBe(bytes);
    expect(kept.getAttribute("alt")).toBe("x");
    expect(failed.getAttribute("src")).toBe("https://example.test/down.jpg");
    expect(swapKeptPictures(root, new Map([[GENERATED, bytes]]))).toBe(0);
  });
});

test("the person is told plainly when pictures could not be stored", () => {
  expect(picturesNotStoredText(1)).toBe(
    "This draft is full, so 1 picture could not be stored with it. It shows here but may be missing when the draft is opened elsewhere.",
  );
  expect(picturesNotStoredText(3)).toMatch(/^This draft is full, so 3 pictures could not .* They show here but may be missing/);
});

describe("the account copy's rule for picture addresses", () => {
  // The same table runs through the server's sanitizer in
  // services/api/tests/test_draft_picture_address_rule.py.
  test.each(accountPictureAddresses.map((row) => [JSON.stringify(row.address), row.address, row.kept] as const))(
    "%s kept by the account copy: matches the server",
    (_label, address, kept) => {
      expect(accountKeepsPictureAddress(address)).toBe(kept);
    },
  );

  test("only an address the account copy drops, and that names a picture, is read", () => {
    // A browser's HTML parser turns NUL into U+FFFD, so an address holding
    // NUL never reaches the page's own HTML; those rows are the server's alone.
    const rows = accountPictureAddresses.filter((row) => row.address.trim() !== "" && !row.address.includes("\0"));
    const html = rows.map((row, index) => `<figure id="f${index}"><img alt="x"></figure>`).join("");
    const root = document.createElement("div");
    root.innerHTML = html;
    root.querySelectorAll("img").forEach((image, index) => image.setAttribute("src", rows[index].address));
    // The page reads its own HTML back, as the browser parses it (a CR LF
    // inside an address becomes LF, which is still a line break).
    const parsed = document.createElement("div");
    parsed.innerHTML = root.innerHTML;
    const seen = Array.from(parsed.querySelectorAll("img"), (image) => image.getAttribute("src") ?? "");
    const loose = loosePictureAddresses(root.innerHTML);
    rows.forEach((row, index) =>
      expect(loose.includes(seen[index]), JSON.stringify(row.address)).toBe(!row.kept && !namesNoPicture(seen[index])),
    );
  });

  test("a picture tag in capitals is found, and an in-page #anchor is not read", () => {
    expect(loosePictureAddresses(`<P>Memo.</P><IMG SRC="${GENERATED}" ALT="x">`)).toEqual([GENERATED]);
    expect(loosePictureAddresses('<p>Memo.</p><img src="#figure-1" alt="x">')).toEqual([]);
  });
});

describe("what is kept byte for byte", () => {
  const jpegEnd = [0xff, 0xd9];
  const sof = (width: number, height: number) => [0xff, 0xc0, 0, 0x11, 8, height >> 8, height & 0xff, width >> 8, width & 0xff, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];

  async function keptAsRead(read: string) {
    const redrawn = jpegDataUrl(320, 200, 2_000);
    const encode = vi.fn(async () => redrawn);
    const result = await keepPicture(GENERATED, MAX_KEPT_PICTURE_CHARS, { read: async () => read, encode });
    return { result, redrawn: encode.mock.calls.length > 0 };
  }

  test("bytes that only start like a JPEG are redrawn, not stored as they are", async () => {
    const fake = dataUrlOf("jpeg", [0xff, 0xd8, 0xff, ...Array.from("<script>alert(1)</script>", (c) => c.charCodeAt(0))]);
    expect((await keptAsRead(fake)).redrawn).toBe(true);
  });

  test("a JPEG labelled as a PNG is redrawn, so the stored label matches the bytes", async () => {
    const jpeg = jpegDataUrl(300, 200, 2_000);
    const relabelled = jpeg.replace("data:image/jpeg", "data:image/png");
    const { result, redrawn } = await keptAsRead(relabelled);
    expect(redrawn).toBe(true);
    expect(result.kind === "kept" && result.dataUrl.startsWith("data:image/jpeg;base64,")).toBe(true);
  });

  test("a JPEG whose size cannot be read is redrawn (it may be far larger than the editor's size)", async () => {
    expect((await keptAsRead(dataUrlOf("jpeg", [0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, ...jpegEnd]))).redrawn).toBe(true);
  });

  test("a cut-off PNG or JPEG is redrawn", async () => {
    expect((await keptAsRead(pngDataUrl(64, 64, { complete: false }))).redrawn).toBe(true);
    expect((await keptAsRead(dataUrlOf("jpeg", [0xff, 0xd8, ...sof(300, 200)]))).redrawn).toBe(true);
  });

  test("a complete PNG or JPEG of a readable size is kept as it is", async () => {
    const png = pngDataUrl(64, 64);
    expect(await keptAsRead(png)).toEqual({ result: { kind: "kept", dataUrl: png }, redrawn: false });
    const jpeg = dataUrlOf("jpeg", [0xff, 0xd8, ...sof(300, 200), ...jpegEnd]);
    expect(await keptAsRead(jpeg)).toEqual({ result: { kind: "kept", dataUrl: jpeg }, redrawn: false });
  });

  test("a PNG whose data is wrapped over lines is kept as the same bytes, without the line breaks", async () => {
    const png = pngDataUrl(64, 64);
    const [head, body] = png.split(",");
    const wrapped = `${head},${body.slice(0, 20)}\n${body.slice(20, 40)}\r\n ${body.slice(40)}`;
    expect(await keptAsRead(wrapped)).toEqual({ result: { kind: "kept", dataUrl: png }, redrawn: false });
  });

  test("data cut off part way through a character is redrawn, not stored", async () => {
    const { result, redrawn } = await keptAsRead("data:image/jpeg;base64,AAAAA");
    expect(redrawn).toBe(true);
    expect(result.kind).toBe("kept");
  });

  test("a picture exactly the editor's size on its long edge is kept as it is; one pixel more is redrawn", async () => {
    const [editorEdge] = KEPT_PICTURE_EDGES_PX;
    const atSize = jpegDataUrl(editorEdge, 900, 2_000);
    expect(await keptAsRead(atSize)).toEqual({ result: { kind: "kept", dataUrl: atSize }, redrawn: false });
    expect((await keptAsRead(jpegDataUrl(900, editorEdge + 1, 2_000))).redrawn).toBe(true);
  });

  test("a redrawing the account copy would drop is not kept", async () => {
    const encode = vi.fn(async () => "data:image/jpeg;base64,AAAA\nAAAA");
    await expect(keepPicture(GENERATED, MAX_KEPT_PICTURE_CHARS, { read: async () => WEBP, encode })).resolves.toEqual({
      kind: "unread",
    });
  });
});

describe("the keeper within the document's budget", () => {
  test("thirty copies of one photo stay inside the document's budget", async () => {
    const html = doc(...new Array<string>(30).fill(GENERATED));
    const sizes: Record<number, number> = { 1400: 400_000, 1024: 220_000, 800: 140_000, 640: 90_000 };
    const encode = vi.fn(async (_src: string, edge: number) => jpegDataUrl(edge, edge * 0.75, sizes[edge]));
    const pass = await createPictureKeeper({ now: () => 0 }).keepAll(html, {
      read: async () => jpegDataUrl(1536, 1024, 520_000),
      encode,
    });
    const root = document.createElement("div");
    root.innerHTML = html;
    expect(swapKeptPictures(root, pass.kept)).toBe(30);
    expect(root.innerHTML.length).toBeLessThanOrEqual(DOCUMENT_PICTURE_BUDGET_CHARS);
  });

  test("the total is checked before swapping, so a document is never pushed past its budget", () => {
    const root = document.createElement("div");
    root.innerHTML = doc(GENERATED, "https://example.test/b.jpg");
    const big = jpegDataUrl(10, 10, Math.floor(DOCUMENT_PICTURE_BUDGET_CHARS * 0.6));
    const swapped = swapKeptPictures(root, new Map([[GENERATED, big], ["https://example.test/b.jpg", big]]));
    expect(swapped).toBe(1);
    expect(root.innerHTML.length).toBeLessThanOrEqual(DOCUMENT_PICTURE_BUDGET_CHARS);
  });

  test("a kept picture larger than the room the document now has is made again, smaller", async () => {
    const keeper = createPictureKeeper({ now: () => 0 });
    const encode = vi.fn(async (_src: string, edge: number) => jpegDataUrl(edge, edge, edge * 100));
    const deps = { read: async () => WEBP, encode };
    const roomy = await keeper.keepAll(doc(GENERATED), deps);
    expect(roomy.kept.get(GENERATED)?.length).toBeGreaterThan(130_000);
    const held = jpegDataUrl(10, 10, DOCUMENT_PICTURE_BUDGET_CHARS - 100_000);
    const tight = await keeper.keepAll(doc(held, GENERATED), deps);
    const allowance = pictureAllowance(doc(held, GENERATED));
    expect(tight.kept.get(GENERATED)?.length).toBeLessThanOrEqual(allowance);
  });

  test("a picture that had no room is tried again at once when room is made", async () => {
    const keeper = createPictureKeeper({ now: () => 0 });
    const read = vi.fn(async () => jpegDataUrl(800, 600, 50_000));
    const held = jpegDataUrl(100, 100, DOCUMENT_PICTURE_BUDGET_CHARS);
    expect((await keeper.keepAll(doc(held, GENERATED), { read, encode: async () => null })).tooLarge).toEqual([GENERATED]);
    const roomy = await keeper.keepAll(doc(GENERATED), { read, encode: async () => null });
    expect(roomy.kept.has(GENERATED)).toBe(true);
  });

  test("forgets what it made for addresses no longer in the document", async () => {
    const keeper = createPictureKeeper({ now: () => 0 });
    const deps = { read: async () => jpegDataUrl(800, 600, 5_000), encode: async () => null };
    await keeper.keepAll(doc(GENERATED, "https://example.test/b.jpg"), deps);
    expect(keeper.size()).toBe(2);
    await keeper.keepAll(doc("https://example.test/b.jpg"), deps);
    expect(keeper.size()).toBe(1);
  });
});

describe("the keeper with many or slow pictures", () => {
  test(`reads at most ${KEPT_PICTURES_AT_ONCE} pictures at a time`, async () => {
    const sources = Array.from({ length: 12 }, (_, index) => `https://example.test/${index}.jpg`);
    const queue: Array<ReturnType<typeof deferred<string | null>>> = [];
    let reading = 0;
    let most = 0;
    const read = vi.fn(() => {
      reading += 1;
      most = Math.max(most, reading);
      const pending = deferred<string | null>();
      queue.push(pending);
      return pending.promise.finally(() => (reading -= 1));
    });
    const pass = createPictureKeeper({ now: () => 0 }).keepAll(doc(...sources), { read, encode: async () => null });
    for (let round = 0; round < 12; round += 1) {
      await vi.waitFor(() => expect(queue.length).toBeGreaterThan(0));
      queue.shift()?.resolve(jpegDataUrl(100, 100, 2_000));
    }
    expect((await pass).kept.size).toBe(12);
    expect(read).toHaveBeenCalledTimes(12);
    expect(most).toBe(KEPT_PICTURES_AT_ONCE);
  });

  test("each picture is handed over as soon as it is kept; a stalled one holds up nothing", async () => {
    const stalled = deferred<string | null>();
    const read = vi.fn(async (src: string) => (src === GENERATED ? stalled.promise : jpegDataUrl(100, 100, 2_000)));
    const settled: string[] = [];
    const sources = [GENERATED, "https://example.test/a.jpg", "https://example.test/b.jpg"];
    const pass = createPictureKeeper({ now: () => 0 }).keepAll(doc(...sources), { read, encode: async () => null }, (src) => {
      settled.push(src);
    });
    await vi.waitFor(() => expect(settled).toEqual(["https://example.test/a.jpg", "https://example.test/b.jpg"]));
    stalled.resolve(null);
    expect((await pass).kept.size).toBe(2);
  });
});

describe("undo and redo keep the stored pictures", () => {
  test("an earlier copy of the page gets the kept data in place of the address", () => {
    const bytes = jpegDataUrl(10, 10);
    const address = `${GENERATED}&size=large`;
    const root = document.createElement("div");
    root.innerHTML = `<p>Before typing.</p><figure><img src="x" alt="Harbor"></figure>`;
    root.querySelector("img")?.setAttribute("src", address);
    const earlier = root.innerHTML;
    const swapped = swapKeptPicturesInHtml(earlier, new Map([[address, bytes]]));
    expect(swapped).toBe(earlier.replace(/src="[^"]*"/, `src="${bytes}"`));
    expect(swapKeptPicturesInHtml("<p>No pictures.</p>", new Map([[address, bytes]]))).toBe("<p>No pictures.</p>");
  });
});

describe("when the pass may save the draft", () => {
  const clean: PictureSaveState = {
    latestVersion: true,
    unsavedEdits: false,
    live: false,
    accessLost: false,
    sharingKnown: true,
    saveState: "saved",
  };

  test("a clean, private draft on its latest version is saved", () => {
    expect(pictureSaveBlocker(clean)).toBeNull();
    expect(pictureSaveBlocker({ ...clean, saveState: "idle" })).toBeNull();
  });

  test.each([
    ["an older version is on screen", { latestVersion: false }, "history"],
    ["the person has unsaved edits", { unsavedEdits: true }, "unsaved"],
    ["the draft is shared live (it saves itself)", { live: true }, "live"],
    ["access to the shared draft was lost", { accessLost: true }, "access-lost"],
    ["the sharing state has not loaded", { sharingKnown: false }, "sharing-unknown"],
    ["the draft is in conflict", { saveState: "conflict" }, "save-state"],
    ["the draft is kept only on this device", { saveState: "local-only" }, "save-state"],
    ["the browser could not store the draft", { saveState: "not-stored" }, "save-state"],
  ] as const)("nothing is saved when %s", (_label, change, reason) => {
    expect(pictureSaveBlocker({ ...clean, ...change })).toBe(reason);
  });
});

describe("two editors of a shared draft keeping the same picture", () => {
  test("their copies merge to one picture, never two", () => {
    const base = '<p>Memo.</p><figure><img alt="Harbor"></figure>';
    const mine = `<p>Memo.</p><figure><img src="${jpegDataUrl(10, 10, 400)}" alt="Harbor"></figure>`;
    const theirs = `<p>Memo.</p><figure><img src="${jpegDataUrl(10, 10, 800)}" alt="Harbor"></figure>`;
    const merged = mergeDraftHtml(base, mine, theirs).value;
    expect(merged.match(/<img/g)).toHaveLength(1);
    expect(merged).toBe(mine);
  });
});

/** A memo holding one loose picture whose allowance is exactly `chars`
 * (its text takes the rest of the document's budget). */
function docAllowing(chars: number) {
  const shell = `${doc(GENERATED)}<p></p>`;
  const text = "x".repeat(DOCUMENT_PICTURE_BUDGET_CHARS - chars - (shell.length - GENERATED.length));
  return `${doc(GENERATED)}<p>${text}</p>`;
}

describe("the room each picture has", () => {
  test("a document with no picture to keep has no allowance to share", () => {
    expect(pictureAllowance(doc())).toBe(0);
    expect(pictureAllowance(doc(jpegDataUrl(10, 10)))).toBe(0);
  });

  test("one loose picture in a well-filled document gets exactly what the budget leaves", () => {
    const html = doc(jpegDataUrl(10, 10, 2_500_000), GENERATED);
    expect(pictureAllowance(html)).toBe(DOCUMENT_PICTURE_BUDGET_CHARS - (html.length - GENERATED.length));
    expect(pictureAllowance(docAllowing(12_345))).toBe(12_345);
  });

  test("where there is no page to read the document in, no picture is counted", () => {
    vi.stubGlobal("document", undefined);
    try {
      expect(loosePictureAddresses(doc(GENERATED))).toEqual([]);
      expect(pictureAllowance(doc(GENERATED))).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("keeping a picture at the edge of its allowance", () => {
  test("a picture that exactly fills its allowance is kept as it is", async () => {
    const png = pngDataUrl(64, 64);
    const encode = vi.fn(async () => null);
    await expect(keepPicture(GENERATED, png.length, { read: async () => png, encode })).resolves.toEqual({
      kind: "kept",
      dataUrl: png,
    });
    expect(encode).not.toHaveBeenCalled();
  });

  test("a redrawing that exactly fills the allowance is kept at the first size", async () => {
    const redrawn = jpegDataUrl(1400, 900, 5_000);
    const encode = vi.fn(async () => redrawn);
    await expect(keepPicture(GENERATED, redrawn.length, { read: async () => WEBP, encode })).resolves.toEqual({
      kind: "kept",
      dataUrl: redrawn,
    });
    expect(encode).toHaveBeenCalledTimes(1);
  });

  test("with any room at all the picture is read and tried; with none it is not read", async () => {
    const read = vi.fn(async () => null);
    await expect(keepPicture(GENERATED, 1, { read, encode: async () => null })).resolves.toEqual({ kind: "unread" });
    expect(read).toHaveBeenCalledTimes(1);
    await expect(keepPicture(GENERATED, 0, { read, encode: async () => null })).resolves.toEqual({ kind: "too-large" });
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe("what the keeper remembers between passes", () => {
  test("a picture still being read is not read again by a second pass", async () => {
    const pending = deferred<string | null>();
    const read = vi.fn(() => pending.promise);
    const keeper = createPictureKeeper({ now: () => 0 });
    const deps = { read, encode: async () => null };
    const first = keeper.keepAll(doc(GENERATED), deps);
    const second = keeper.keepAll(doc(GENERATED), deps);
    const bytes = jpegDataUrl(400, 300, 2_000);
    pending.resolve(bytes);
    expect((await first).kept.get(GENERATED)).toBe(bytes);
    expect((await second).kept.get(GENERATED)).toBe(bytes);
    expect(read).toHaveBeenCalledTimes(1);
  });

  test("a kept picture that exactly fits the room the document now has is reused", async () => {
    const bytes = jpegDataUrl(800, 600, 50_000);
    const read = vi.fn(async () => bytes);
    const keeper = createPictureKeeper({ now: () => 0 });
    await keeper.keepAll(doc(GENERATED), { read, encode: async () => null });
    const tight = await keeper.keepAll(docAllowing(bytes.length), { read, encode: async () => null });
    expect(tight.kept.get(GENERATED)).toBe(bytes);
    expect(read).toHaveBeenCalledTimes(1);
  });

  test("a picture too large for the room is not read again while the room stays the same", async () => {
    const read = vi.fn(async () => WEBP);
    const encode = async (_src: string, edge: number) => jpegDataUrl(edge, edge, 90_000);
    const keeper = createPictureKeeper({ now: () => 0 });
    const html = docAllowing(10_000);
    expect((await keeper.keepAll(html, { read, encode })).tooLarge).toEqual([GENERATED]);
    expect((await keeper.keepAll(html, { read, encode })).tooLarge).toEqual([GENERATED]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  test("a picture that could not be read waits its turn even when the document gains room", async () => {
    const read = vi.fn(async (): Promise<string | null> => null);
    const keeper = createPictureKeeper({ now: () => 0 });
    await keeper.keepAll(docAllowing(400_000), { read, encode: async () => null });
    await keeper.keepAll(doc(GENERATED), { read, encode: async () => null });
    expect(read).toHaveBeenCalledTimes(1);
  });

  test("a picture that failed is tried again exactly when its wait is over, at any hour", async () => {
    const start = 5_000_000;
    let clock = start;
    const read = vi.fn(async (): Promise<string | null> => null);
    const keeper = createPictureKeeper({ now: () => clock });
    const deps = { read, encode: async () => null };
    await keeper.keepAll(doc(GENERATED), deps);
    clock = start + PICTURE_RETRY_AFTER_MS - 1;
    await keeper.keepAll(doc(GENERATED), deps);
    expect(read).toHaveBeenCalledTimes(1);
    clock = start + PICTURE_RETRY_AFTER_MS;
    await keeper.keepAll(doc(GENERATED), deps);
    expect(read).toHaveBeenCalledTimes(2);
  });

  test("after a pass that used every reading place, a new picture is still read", async () => {
    const keeper = createPictureKeeper({ now: () => 0 });
    const deps = { read: async () => jpegDataUrl(100, 100, 2_000), encode: async () => null };
    const first = Array.from({ length: KEPT_PICTURES_AT_ONCE }, (_, index) => `https://example.test/${index}.jpg`);
    expect((await keeper.keepAll(doc(...first), deps)).kept.size).toBe(KEPT_PICTURES_AT_ONCE);
    expect((await keeper.keepAll(doc("https://example.test/later.jpg"), deps)).kept.size).toBe(1);
  });
});

test("pictures that together fill the budget to the last character are all put in", () => {
  const other = "https://example.test/b.jpg";
  const root = document.createElement("div");
  root.innerHTML = doc(GENERATED, other);
  const budget = root.innerHTML.length + 1_000;
  const dataFor = (src: string) => `data:image/jpeg;base64,${"A".repeat(src.length + 500 - 23)}`;
  const kept = new Map([GENERATED, other].map((src) => [src, dataFor(src)] as const));
  expect(swapKeptPictures(root, kept, budget)).toBe(2);
  expect(root.innerHTML.length).toBe(budget);
});

test("a value with long runs of spaces is read at once (the trim pattern grew with the square of a run)", () => {
  const value = `${" ".repeat(500_000)}x${" ".repeat(500_000)}y${"　".repeat(500_000)}`;
  const started = performance.now();
  expect(serverAttributeValue(value)).toBe(`x${" ".repeat(500_000)}y`);
  expect(performance.now() - started).toBeLessThan(1_000);
});
