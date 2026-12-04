import { afterEach, describe, expect, test, vi } from "vitest";
import type { DraftPdfJob } from "./api/draftPdfExport";
import { parseDraftPdfJob } from "./api/draftPdfExport";
import { ChatRequestError } from "./api/http";
import { CANVAS_PNG, browserPictures, leaveBrowser } from "./__fixtures__/browserPictures";
import { LETTER_PAGE_SETUP, pageSetupMarkerHtml } from "./documentPageSetup";
import {
  buildDraftPdfSource,
  collectDocumentStyleText,
  describePdfProgress,
  describePdfResult,
  exportReceiptDetail,
  packDraftPdfSource,
  runDraftPdfExport,
  type DraftPdfExportApi,
  type DraftPdfProgress,
} from "./draftPdfExport";

/** A tiny real PNG and the start of a real JPEG: the export judges a
 * picture by its bytes, so fixtures carry real ones. */
const REAL_PNG = CANVAS_PNG;
const REAL_JPEG = "data:image/jpeg;base64,/9j/2Q==";

const SAVED_VERSION_HTML =
  '<section class="document-page"><span class="document-page-label">Page 1</span>' +
  "<h1>Harbor Lease</h1><p>The tenant pays rent monthly.</p>" +
  '<p><img src="https://images.example.test/seal.png" alt="Seal"></p>' +
  `<p><img src="${REAL_PNG}" alt="Inline"></p></section>`;

function job(overrides: Partial<DraftPdfJob> = {}): DraftPdfJob {
  return {
    id: "pdf-1",
    status: "queued",
    queue_position: null,
    page_count: null,
    size_bytes: null,
    bookmark_count: null,
    conformance: null,
    error: null,
    ...overrides,
  };
}

function fakeApi(statuses: DraftPdfJob[], pdf = new Blob(["%PDF-1.7"], { type: "application/pdf" })) {
  const sequence = [...statuses];
  const api: DraftPdfExportApi = {
    start: vi.fn(async () => sequence.shift()!),
    get: vi.fn(async () => sequence.shift()!),
    download: vi.fn(async (_id, { onProgress }) => {
      onProgress?.(4, 8);
      onProgress?.(8, 8);
      return pdf;
    }),
    discard: vi.fn(async () => undefined),
  };
  return api;
}

const noWait = () => Promise.resolve();

describe("buildDraftPdfSource", () => {
  test("sends the print surface with every picture embedded", async () => {
    const imageDataUrl = vi.fn(async () => REAL_JPEG);

    const { source, warnings } = await buildDraftPdfSource({
      title: "Harbor Lease",
      contentHtml: SAVED_VERSION_HTML,
      lang: "en-US",
      styleText: ".draft-print-root { color: black; }",
      imageDataUrl,
    });

    expect(warnings).toEqual([]);
    expect(source.title).toBe("Harbor Lease");
    expect(source.lang).toBe("en-US");
    expect(source.css).toContain(".draft-print-root { color: black; }");
    expect(source.body_html).toContain('id="aperture-draft-print-root"');
    expect(source.body_html).toContain("The tenant pays rent monthly.");
    expect(source.body_html).toContain(`src="${REAL_JPEG}"`);
    expect(source.body_html).not.toContain("images.example.test");
    expect(source.body_html).not.toContain("aria-hidden");
    expect(source.body_html).not.toContain("Page 1");
    expect(imageDataUrl).toHaveBeenCalledTimes(1);
  });

  test("a picture that cannot be embedded is left out and reported", async () => {
    const { source, warnings } = await buildDraftPdfSource({
      title: "Harbor Lease",
      contentHtml: SAVED_VERSION_HTML,
      lang: "en-US",
      styleText: "",
      imageDataUrl: async () => null,
    });

    expect(source.body_html).not.toContain("images.example.test");
    expect(source.body_html).toContain(REAL_PNG);
    expect(warnings).toEqual(["1 picture could not be read, so it was left out of the PDF."]);
  });

  test("a picture the print step cannot keep by address (blob:) is read and embedded, not dropped", async () => {
    const blobAddress = `blob:${window.location.origin}/0b6f8a52-1d5e-4f43-9b0e-6f2d1c1e7a11`;
    const imageDataUrl = vi.fn(async () => "data:image/jpeg;base64,/9j/2Q==");

    const { source, warnings } = await buildDraftPdfSource({
      title: "Harbor Lease",
      contentHtml: `<h1>Harbor Lease</h1><figure class="document-media-block"><img src="${blobAddress}" alt="Pasted"></figure>`,
      lang: "en-US",
      styleText: "",
      imageDataUrl,
    });

    expect(imageDataUrl).toHaveBeenCalledWith(blobAddress);
    expect(source.body_html).toContain('src="data:image/jpeg;base64,/9j/2Q=="');
    expect(warnings).toEqual([]);
  });

  test("every picture the PDF cannot hold is counted, including one that lost its address", async () => {
    const { source, warnings } = await buildDraftPdfSource({
      title: "Harbor Lease",
      contentHtml:
        "<h1>Harbor Lease</h1>" +
        '<figure class="document-image-figure"><img alt="Stripped"><figcaption>Stripped.</figcaption></figure>' +
        '<p><img src="/api/chat/generated-images/a.jpg?token=v1.old" alt="Expired"></p>' +
        '<p><img src="data:image/svg+xml;base64,PHN2Zy8+" alt="Drawing"></p>',
      lang: "en-US",
      styleText: "",
      imageDataUrl: async () => null,
    });

    expect(source.body_html).not.toContain("<img");
    expect(warnings).toEqual(["3 pictures could not be read, so they were left out of the PDF."]);
  });

  test("a source-layout document sends its paper size with the styles", async () => {
    const marker =
      '<div class="document-page-setup" style="width: 612pt; height: 1008pt; padding-top: 72pt; padding-right: 90pt; padding-bottom: 72pt; padding-left: 90pt; margin-top: 36pt; margin-bottom: 30pt; font-family: Calibri; font-size: 16px; line-height: 1.2; color: #000000"></div>';

    const { source } = await buildDraftPdfSource({
      title: "Lease",
      contentHtml: `${marker}<section class="document-page"><p>Legal size.</p></section>`,
      lang: "en-US",
      styleText: "p { margin: 0; }",
      imageDataUrl: async () => null,
    });

    expect(source.css).toContain("p { margin: 0; }");
    expect(source.css).toContain("size: 612pt 1008pt");
  });

  test("PNG or JPEG data that is not really a picture is left out and reported, not kept", async () => {
    const { source, warnings } = await buildDraftPdfSource({
      title: "Corrupt",
      contentHtml:
        "<h1>Corrupt</h1>" +
        '<p><img src="data:image/png;base64,A" alt="Bad base64"></p>' +
        '<p><img src="data:image/jpeg;base64,NOTAJPEG" alt="Not a JPEG"></p>' +
        `<p><img src="data:image/png;base64,${btoa("NOT_A_PNG_AT_ALL")}" alt="Text"></p>`,
      lang: "en-US",
      styleText: "",
      imageDataUrl: async () => null,
    });
    expect(source.body_html).not.toContain("<img");
    expect(warnings).toEqual(["3 pictures could not be read, so they were left out of the PDF."]);
  });

  describe("in the browser", () => {
    afterEach(() => leaveBrowser());

    test("a picture the browser cannot redraw (a canvas past its size limit) is reported, not silently dropped", async () => {
      browserPictures({ width: 300, height: 200 }, () => "data:,");
      const { source, warnings } = await buildDraftPdfSource({
        title: "Drawing",
        contentHtml: `<h1>Drawing</h1><p><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="gif"></p>`,
        lang: "en-US",
        styleText: "",
        imageDataUrl: async () => null,
      });
      expect(source.body_html).not.toContain("<img");
      expect(warnings).toEqual(["1 picture could not be read, so it was left out of the PDF."]);
    });

    test("a very tall drawing is redrawn within the size limit and kept", async () => {
      const seen = browserPictures({ width: 1400, height: 70_000 }, ({ height }) => (height > 32_767 ? "data:," : CANVAS_PNG));
      const tall = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="70000"/>')}`;
      const { source, warnings } = await buildDraftPdfSource({
        title: "Tall",
        contentHtml: `<h1>Tall</h1><p><img src="${tall}" alt="tall"></p>`,
        lang: "en-US",
        styleText: "",
        imageDataUrl: async () => null,
      });
      expect(warnings).toEqual([]);
      expect(source.body_html).toContain(CANVAS_PNG);
      expect(seen.canvases.every((canvas) => canvas.width <= 1400 && canvas.height <= 1400)).toBe(true);
    });
  });

  test("a picture in an imported document's running header is embedded too", async () => {
    const marker = pageSetupMarkerHtml({
      ...LETTER_PAGE_SETUP,
      headerHtml: '<p><img src="/api/chat/generated-images/header-logo.jpg?token=v1.ok" alt="Header logo"></p>',
    });
    const imageDataUrl = vi.fn(async () => REAL_JPEG);
    const { source, warnings } = await buildDraftPdfSource({
      title: "Letterhead",
      contentHtml: `${marker}<p>Body text</p>`,
      lang: "en-US",
      styleText: "",
      imageDataUrl,
    });
    expect(imageDataUrl).toHaveBeenCalledWith("/api/chat/generated-images/header-logo.jpg?token=v1.ok");
    expect(source.body_html).toContain(REAL_JPEG);
    expect(warnings).toEqual([]);
  });

  test("canceling stops waiting for pictures that are still being read", async () => {
    const controller = new AbortController();
    const pending = buildDraftPdfSource({
      title: "Slow",
      contentHtml: '<h1>Slow</h1><p><img src="/api/chat/generated-images/slow.jpg?token=v1.x" alt="Slow"></p>',
      lang: "en-US",
      styleText: "",
      imageDataUrl: () => new Promise<string | null>(() => undefined),
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });

  test("an empty saved version is refused before anything is sent", async () => {
    await expect(
      buildDraftPdfSource({
        title: "Empty",
        contentHtml: "<p> </p>",
        lang: "en-US",
        styleText: "",
        imageDataUrl: async () => null,
      }),
    ).rejects.toThrow("This saved version has no content to put in a PDF yet.");
  });
});

describe("runDraftPdfExport", () => {
  test("waits for the server's PDF, reports each stage, and frees the server copy", async () => {
    const pdf = new Blob(["%PDF-1.7"], { type: "application/pdf" });
    const api = fakeApi([
      job({ status: "queued", queue_position: 2 }),
      job({ status: "rendering" }),
      job({ status: "finishing" }),
      job({ status: "ready", page_count: 2889, size_bytes: 8, bookmark_count: 48, conformance: "PDF/A-2b" }),
    ], pdf);
    const progress: DraftPdfProgress[] = [];

    const result = await runDraftPdfExport({
      api,
      source: new Blob(["{}"]),
      onProgress: (step) => progress.push(step),
      wait: noWait,
    });

    expect(result.pageCount).toBe(2889);
    expect(result.conformance).toBe("PDF/A-2b");
    expect(result.bookmarkCount).toBe(48);
    expect(result.blob).toBe(pdf);
    expect(progress.map((step) => step.stage)).toEqual([
      "uploading",
      "queued",
      "rendering",
      "finishing",
      "downloading",
      "downloading",
    ]);
    expect(progress[1]).toEqual({ stage: "queued", ahead: 2 });
    expect(progress[5]).toEqual({ stage: "downloading", received: 8, total: 8 });
    expect(api.discard).toHaveBeenCalledWith("pdf-1");
  });

  test("a failed render surfaces the server's reason", async () => {
    const api = fakeApi([job({ status: "rendering" }), job({ status: "failed", error: "The renderer ran out of memory." })]);

    await expect(runDraftPdfExport({ api, source: new Blob(["{}"]), wait: noWait })).rejects.toThrow(
      "The renderer ran out of memory.",
    );
    expect(api.download).not.toHaveBeenCalled();
    expect(api.discard).toHaveBeenCalledWith("pdf-1");
  });

  test("canceling stops polling and cancels the server job", async () => {
    const controller = new AbortController();
    const api = fakeApi([job({ status: "rendering" }), job({ status: "rendering" })]);
    const wait = vi.fn(async () => {
      controller.abort();
      throw new DOMException("Canceled", "AbortError");
    });

    await expect(
      runDraftPdfExport({ api, source: new Blob(["{}"]), signal: controller.signal, wait }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(api.download).not.toHaveBeenCalled();
    expect(api.discard).toHaveBeenCalledWith("pdf-1");
  });
});

describe("progress and receipt text", () => {
  test("names the stage a large export is in", () => {
    expect(describePdfProgress({ stage: "queued", ahead: 0 }).detail).toBe("Starting next.");
    expect(describePdfProgress({ stage: "queued", ahead: 2 }).detail).toBe("2 exports are ahead of this one.");
    expect(describePdfProgress({ stage: "rendering" }).title).toBe("Laying out pages");
    expect(describePdfProgress({ stage: "downloading", received: 5_242_880, total: 26_214_400 }).detail).toBe(
      "5.2 of 26.2 MB",
    );
  });

  test("the receipt states pages, conformance, and bookmarks", () => {
    expect(describePdfResult({ pageCount: 2889, conformance: "PDF/A-2b", bookmarkCount: 48 })).toBe(
      "2,889 pages · PDF/A-2b archival · 48 bookmarks",
    );
    expect(describePdfResult({ pageCount: 1, conformance: "PDF/A-2b", bookmarkCount: 0 })).toBe(
      "1 page · PDF/A-2b archival",
    );
  });
});

describe("parseDraftPdfJob", () => {
  test("accepts the server's job shape and rejects anything else", () => {
    expect(parseDraftPdfJob({ ...job(), status: "ready", page_count: 3 }).page_count).toBe(3);
    expect(() => parseDraftPdfJob({ ...job(), status: "exploded" })).toThrow();
    expect(() => parseDraftPdfJob(null)).toThrow();
  });
});

test("collects same-origin rules and skips sheets the page cannot read", () => {
  const readable = { cssRules: [{ cssText: "h1 { color: red; }" }, { cssText: "p { margin: 0; }" }] };
  const crossOrigin = {
    get cssRules(): never {
      throw new DOMException("Blocked", "SecurityError");
    },
  };
  const doc = { styleSheets: [readable, crossOrigin] } as unknown as Document;

  expect(collectDocumentStyleText(doc)).toBe("h1 { color: red; }\np { margin: 0; }");
});

describe("following a job in real time", () => {
  test("learns of a finished job as soon as the server answers, without waiting between questions", async () => {
    const queued = job({ status: "queued", queue_position: 2 });
    const api = fakeApi([queued, job({ status: "ready", page_count: 3 })]);
    const wait = vi.fn(noWait);

    const result = await runDraftPdfExport({ api, source: new Blob(["{}"]), wait });

    expect(result.pageCount).toBe(3);
    expect(wait).not.toHaveBeenCalled();
    // The server is told what the page last saw, so it can hold the answer
    // until there is news.
    expect(api.get).toHaveBeenCalledWith("pdf-1", undefined, queued);
  });

  test("asks again after a growing pause only when an answer brought no news", async () => {
    vi.useFakeTimers();
    try {
      const api = fakeApi([
        job({ status: "rendering" }),
        job({ status: "rendering" }),
        job({ status: "rendering" }),
        job({ status: "finishing" }),
        job({ status: "ready", page_count: null, bookmark_count: null, conformance: null }),
      ]);
      const running = runDraftPdfExport({ api, source: new Blob(["{}"]) });

      await vi.advanceTimersByTimeAsync(0);
      expect(api.get).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(399);
      expect(api.get).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(api.get).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(599);
      expect(api.get).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      // News again: the next question goes at once.
      expect(api.get).toHaveBeenCalledTimes(4);
      const result = await running;

      // A ready job without counts still yields a usable result.
      expect(result.pageCount).toBe(0);
      expect(result.bookmarkCount).toBe(0);
      expect(result.conformance).toBe("PDF");
    } finally {
      vi.useRealTimers();
    }
  });

  test("a new place in line is news", async () => {
    const api = fakeApi([
      job({ status: "queued", queue_position: 2 }),
      job({ status: "queued", queue_position: 1 }),
      job({ status: "ready" }),
    ]);
    const progress: DraftPdfProgress[] = [];
    const wait = vi.fn(noWait);

    await runDraftPdfExport({ api, source: new Blob(["{}"]), wait, onProgress: (step) => progress.push(step) });

    expect(wait).not.toHaveBeenCalled();
    expect(progress.filter((step) => step.stage === "queued")).toEqual([
      { stage: "queued", ahead: 2 },
      { stage: "queued", ahead: 1 },
    ]);
  });

  test("canceling while the server holds the answer stops right away", async () => {
    const controller = new AbortController();
    const api = fakeApi([job({ status: "rendering" })]);
    // As the app's API client does, the canceled request fails with its own
    // message rather than an AbortError.
    api.get = vi.fn(
      (_id: string, signal?: AbortSignal) =>
        new Promise<DraftPdfJob>((_resolve, reject) =>
          signal?.addEventListener("abort", () =>
            reject(new Error("The request was cancelled before the API responded.")),
          ),
        ),
    );
    const running = runDraftPdfExport({ api, source: new Blob(["{}"]), signal: controller.signal });
    const outcome = expect(running).rejects.toMatchObject({ name: "AbortError" });

    await Promise.resolve();
    controller.abort();
    await outcome;
    expect(api.download).not.toHaveBeenCalled();
    expect(api.discard).toHaveBeenCalledWith("pdf-1");
  });

  test("download progress reaches the page a few times a second, not once per network chunk", async () => {
    vi.useFakeTimers();
    try {
      const api = fakeApi([job({ status: "ready" })]);
      api.download = vi.fn(async (_id: string, { onProgress }) => {
        for (let received = 1; received <= 40; received += 1) {
          onProgress?.(received * 100_000, 4_000_000);
          await vi.advanceTimersByTimeAsync(20);
        }
        return new Blob(["%PDF-1.7"]);
      });
      const progress: DraftPdfProgress[] = [];

      await runDraftPdfExport({ api, source: new Blob(["{}"]), onProgress: (step) => progress.push(step) });

      const downloads = progress.filter((step) => step.stage === "downloading");
      // 40 chunks over 800 ms: the first, one every 250 ms, and the last.
      expect(downloads).toEqual([
        { stage: "downloading", received: 100_000, total: 4_000_000 },
        { stage: "downloading", received: 1_400_000, total: 4_000_000 },
        { stage: "downloading", received: 2_700_000, total: 4_000_000 },
        { stage: "downloading", received: 4_000_000, total: 4_000_000 },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  test("an export canceled before it is followed never asks about it", async () => {
    const controller = new AbortController();
    controller.abort();
    const api = fakeApi([job({ status: "rendering" })]);

    await expect(
      runDraftPdfExport({ api, source: new Blob(["{}"]), signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(api.get).not.toHaveBeenCalled();
  });
});

test("the source is gzip-compressed JSON when the browser can compress", async () => {
  const source = { title: "Lease", lang: "en", body_html: "<p>x</p>", css: "" };

  const packed = await packDraftPdfSource(source);

  expect(packed.type).toBe("application/gzip");
  const bytes = new Uint8Array(
    await new Promise<ArrayBuffer>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.readAsArrayBuffer(packed);
    }),
  );
  expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]);
  const text = await new Response(new Response(bytes).body!.pipeThrough(new DecompressionStream("gzip"))).text();
  expect(JSON.parse(text)).toEqual(source);
});

test("export notes follow the receipt's details, set apart the same way", () => {
  expect(
    exportReceiptDetail("3 pages · PDF/A-2b archival", ["1 picture could not be read, so it was left out of the PDF."]),
  ).toBe("3 pages · PDF/A-2b archival · 1 picture could not be read, so it was left out of the PDF.");
  expect(exportReceiptDetail(undefined, ["2 pictures could not be read, so they were left out of the Word file."])).toBe(
    "2 pictures could not be read, so they were left out of the Word file.",
  );
  expect(exportReceiptDetail("1 page · PDF/A-2b archival", [])).toBe("1 page · PDF/A-2b archival");
});

test("singular counts read naturally", () => {
  expect(describePdfProgress({ stage: "queued", ahead: 1 }).detail).toBe("1 export is ahead of this one.");
  expect(describePdfResult({ pageCount: 3, conformance: "PDF/A-2b", bookmarkCount: 1 })).toBe(
    "3 pages · PDF/A-2b archival · 1 bookmark",
  );
});

describe("a held question that does not come back", () => {
  // As the app's API client reports them: a dropped connection has no
  // status; a proxy's gateway errors carry theirs. Both are marked worth
  // asking again by the export's API module.
  const dropped = () => new ChatRequestError("Could not reach the API. Check your connection and try again.", undefined, undefined, true);
  const gateway = (status: number) => new ChatRequestError("Bad gateway", status, undefined, true);
  const refused = (status: number) => new ChatRequestError("PDF export not found.", status);

  function failingThen(failures: Error[], then: DraftPdfJob[]) {
    const api = fakeApi([job({ status: "rendering" }), ...then]);
    const answers = api.get;
    const pending = [...failures];
    api.get = vi.fn(async (...args: Parameters<DraftPdfExportApi["get"]>) => {
      const failure = pending.shift();
      if (failure) throw failure;
      return answers(...args);
    });
    return api;
  }

  test("a dropped connection or a gateway error is asked again after a short pause, and the export goes on", async () => {
    const api = failingThen([dropped(), gateway(502), gateway(504)], [job({ status: "ready", page_count: 4 })]);
    const wait = vi.fn(noWait);

    const result = await runDraftPdfExport({ api, source: new Blob(["{}"]), wait });

    expect(result.pageCount).toBe(4);
    expect(api.get).toHaveBeenCalledTimes(4);
    // Each pause is longer than the one before.
    const pauses = wait.mock.calls.map(([ms]) => ms as number);
    expect(pauses).toHaveLength(3);
    expect(pauses[1]).toBeGreaterThan(pauses[0]);
    expect(pauses[2]).toBeGreaterThan(pauses[1]);
    expect(api.discard).toHaveBeenCalledTimes(1);
  });

  test("after a few tries in a row it stops and says why", async () => {
    const api = failingThen([gateway(503), gateway(503), gateway(503), gateway(503), gateway(503)], []);

    await expect(runDraftPdfExport({ api, source: new Blob(["{}"]), wait: noWait })).rejects.toThrow("Bad gateway");
    expect(api.get).toHaveBeenCalledTimes(4);
    expect(api.download).not.toHaveBeenCalled();
    expect(api.discard).toHaveBeenCalledWith("pdf-1");
  });

  test("a refusal from the API is not asked again", async () => {
    for (const status of [401, 403, 404, 422]) {
      const api = failingThen([refused(status)], [job({ status: "ready" })]);
      const wait = vi.fn(noWait);

      await expect(runDraftPdfExport({ api, source: new Blob(["{}"]), wait })).rejects.toMatchObject({ status });
      expect(api.get).toHaveBeenCalledTimes(1);
      expect(wait).not.toHaveBeenCalled();
    }
  });

  test("Cancel during the pause before asking again stops at once", async () => {
    const controller = new AbortController();
    const api = failingThen([dropped()], [job({ status: "ready" })]);
    const wait = vi.fn(async () => {
      controller.abort();
      throw new DOMException("Canceled", "AbortError");
    });

    await expect(
      runDraftPdfExport({ api, source: new Blob(["{}"]), signal: controller.signal, wait }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.discard).toHaveBeenCalledWith("pdf-1");
  });

  test("Cancel that breaks the held question is a cancel, never asked again", async () => {
    const controller = new AbortController();
    const api = failingThen([], []);
    api.get = vi.fn(async () => {
      controller.abort();
      throw dropped();
    });
    const wait = vi.fn(noWait);

    await expect(
      runDraftPdfExport({ api, source: new Blob(["{}"]), signal: controller.signal, wait }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
  });
});
