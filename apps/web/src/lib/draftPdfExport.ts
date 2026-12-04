/**
 * PDF export for the Drafts workspace.
 *
 * The browser builds the same print surface Print uses (lib/draftPrint.ts),
 * embeds its pictures, and sends it with the page's styles to the API. The
 * server lays the pages out in a sandboxed, offline Chromium with its own
 * static copies of the app's typefaces and finishes the file as PDF/A-2b
 * (embedded fonts, archival metadata, bookmarks from the headings, tagged
 * structure). Building on the server keeps a
 * thousand-page document from straining the browser, and the export runs as
 * a job the page follows, so no single request has to outlast the build:
 * each question tells the server what the page last saw, and the server
 * answers as soon as the job moves on.
 */

import {
  discardDraftPdfExport,
  downloadDraftPdfExport,
  getDraftPdfExport,
  startDraftPdfExport,
  type DraftPdfJob,
  type DraftPdfSource,
} from "./api/draftPdfExport";
import { ChatRequestError } from "./api/http";
import { exportPictureDataUrl, picturesLeftOutWarning } from "./docxExport";
import { buildDraftPrintSurface } from "./draftPrint";

/** The stage a PDF export is in, as the export panel shows it. */
export type DraftPdfProgress =
  | { stage: "preparing" }
  | { stage: "uploading" }
  | { stage: "queued"; ahead: number }
  | { stage: "rendering" }
  | { stage: "finishing" }
  | { stage: "downloading"; received: number; total: number | null };

export type DraftPdfResult = {
  blob: Blob;
  pageCount: number;
  bookmarkCount: number;
  conformance: string;
};

export type DraftPdfExportApi = {
  start(source: Blob, signal?: AbortSignal): Promise<DraftPdfJob>;
  /** With `seen`, the server holds the answer until the job differs from it. */
  get(jobId: string, signal?: AbortSignal, seen?: DraftPdfJob): Promise<DraftPdfJob>;
  download(
    jobId: string,
    options: { signal?: AbortSignal; onProgress?: (received: number, total: number | null) => void },
  ): Promise<Blob>;
  discard(jobId: string): Promise<void>;
};

export function draftPdfExportApi(userId: string): DraftPdfExportApi {
  return {
    start: (source, signal) => startDraftPdfExport(userId, source, signal),
    get: (jobId, signal, seen) => getDraftPdfExport(userId, jobId, signal, seen),
    download: (jobId, options) => downloadDraftPdfExport(userId, jobId, options),
    discard: (jobId) => discardDraftPdfExport(userId, jobId),
  };
}

/** Every rule the page can read: the same styles the browser's Print applies.
 * Cross-origin sheets (the web-font stylesheet) are skipped; the server
 * supplies static copies of those faces. */
export function collectDocumentStyleText(doc: Document): string {
  const parts: string[] = [];
  for (const sheet of Array.from(doc.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of Array.from(rules)) parts.push(rule.cssText);
  }
  return parts.join("\n");
}

/** Resolves with `work`, or rejects with an AbortError as soon as the
 * export is canceled. A picture read others may share (the editor keeps the
 * same reads) is left to finish within its own time limit. */
function untilCanceled<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  const canceled = () => new DOMException("The PDF export was canceled.", "AbortError");
  if (signal.aborted) return Promise.reject(canceled());
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(canceled());
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/** Puts each picture's bytes (PNG or JPEG) in place of its address before
 * the print step sees the page, since that step keeps only addresses it
 * trusts. A picture that cannot be read, or has no address, is removed and
 * counted. */
async function embedPictures(
  contentHtml: string,
  imageDataUrl: (src: string) => Promise<string | null>,
  doc: Document,
  signal?: AbortSignal,
) {
  const template = doc.createElement("template");
  template.innerHTML = contentHtml;
  const images = Array.from(template.content.querySelectorAll("img"));
  const reads = new Map<string, Promise<string | null>>();
  const read = (src: string) => {
    if (!reads.has(src)) reads.set(src, exportPictureDataUrl(src, imageDataUrl));
    return reads.get(src)!;
  };
  const embedded = await untilCanceled(
    Promise.all(images.map((image) => read(image.getAttribute("src")?.trim() ?? ""))),
    signal,
  );
  let leftOut = 0;
  images.forEach((image, index) => {
    const dataUrl = embedded[index];
    if (dataUrl) {
      image.setAttribute("src", dataUrl);
      image.removeAttribute("srcset");
    } else {
      image.remove();
      leftOut += 1;
    }
  });
  return { html: template.innerHTML, leftOut };
}

/** The saved version as the server's renderer receives it. Throws when the
 * version has nothing to put in a PDF. */
export async function buildDraftPdfSource({
  title,
  contentHtml,
  lang,
  styleText,
  imageDataUrl,
  doc = document,
  signal,
}: {
  title: string;
  contentHtml: string;
  lang: string;
  styleText: string;
  imageDataUrl: (src: string) => Promise<string | null>;
  doc?: Document;
  /** Canceling the export stops the wait for pictures still being read. */
  signal?: AbortSignal;
}): Promise<{ source: DraftPdfSource; warnings: string[] }> {
  const pictures = await embedPictures(contentHtml, imageDataUrl, doc, signal);
  const surface = buildDraftPrintSurface({ title, contentHtml: pictures.html }, doc);
  if (!surface) throw new Error("This saved version has no content to put in a PDF yet.");
  const warnings = picturesLeftOutWarning(pictures.leftOut, "PDF");
  return {
    source: {
      title: title.replace(/\s+/g, " ").trim() || "Draft",
      lang,
      body_html: surface.root.outerHTML,
      css: [styleText, surface.pageCss].filter(Boolean).join("\n"),
    },
    warnings,
  };
}

/** JSON, gzip-compressed where the browser can: a thousand-page document's
 * markup shrinks several-fold before it is uploaded. */
export async function packDraftPdfSource(source: DraftPdfSource): Promise<Blob> {
  const json = JSON.stringify(source);
  const body = typeof CompressionStream === "undefined" ? null : new Response(json).body;
  if (!body) return new Blob([json], { type: "application/json" });
  const gzipped = body.pipeThrough(new CompressionStream("gzip"));
  return new Blob([await new Response(gzipped).arrayBuffer()], { type: "application/gzip" });
}

const FIRST_POLL_MS = 400;
const MAX_POLL_MS = 2_000;
// A question lost on the way (a dropped connection, a proxy restarting) is
// asked again after 1, 2, then 4 seconds before the export gives up.
const FOLLOW_TRIES = 4;
const RETRY_FIRST_MS = 1_000;
const DOWNLOAD_PROGRESS_MS = 250;

function abortError() {
  return new DOMException("The PDF export was canceled.", "AbortError");
}

function waitFor(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function progressFor(job: DraftPdfJob): DraftPdfProgress {
  if (job.status === "queued") return { stage: "queued", ahead: job.queue_position ?? 0 };
  return job.status === "finishing" ? { stage: "finishing" } : { stage: "rendering" };
}

type Follow = {
  signal?: AbortSignal;
  onProgress: (progress: DraftPdfProgress) => void;
  wait: (ms: number, signal?: AbortSignal) => Promise<void>;
};

function sameStage(a: DraftPdfJob, b: DraftPdfJob) {
  return a.status === b.status && a.queue_position === b.queue_position;
}

/** Throws when the job can go no further: it failed, or it was canceled. */
function stopIfOver(job: DraftPdfJob, signal?: AbortSignal) {
  if (job.status === "failed") throw new Error(job.error || "The PDF could not be built. Try again.");
  if (job.status === "canceled" || signal?.aborted) throw abortError();
}

/** Whether asking again can help; the export's API module marks these. */
function worthAskingAgain(error: unknown) {
  return error instanceof ChatRequestError && error.resumable;
}

/** Asks for the job's next state, again after a growing pause when the
 * question was lost on the way. A held question is the usual place a Cancel
 * lands, and it ends as a cancel, whatever the request reports. */
async function nextState(api: DraftPdfExportApi, job: DraftPdfJob, { signal, wait }: Follow) {
  for (let tries = 1; ; tries += 1) {
    try {
      return await api.get(job.id, signal, job);
    } catch (error) {
      if (signal?.aborted) throw abortError();
      if (tries >= FOLLOW_TRIES || !worthAskingAgain(error)) throw error;
    }
    await wait(RETRY_FIRST_MS * 2 ** (tries - 1), signal);
  }
}

/** Follows the job until it is ready; a failed or canceled job throws. The
 * server holds each answer until there is news, so the next question goes at
 * once. An answer with no news (the server's wait ran out) is followed by a
 * growing pause. */
async function followUntilReady(api: DraftPdfExportApi, first: DraftPdfJob, follow: Follow) {
  const { signal, onProgress, wait } = follow;
  let job = first;
  let delay = FIRST_POLL_MS;
  while (job.status !== "ready") {
    stopIfOver(job, signal);
    onProgress(progressFor(job));
    const next = await nextState(api, job, follow);
    if (sameStage(next, job)) {
      await wait(delay, signal);
      delay = Math.min(MAX_POLL_MS, Math.round(delay * 1.5));
    } else {
      delay = FIRST_POLL_MS;
    }
    job = next;
  }
  return job;
}

/** Every progress update redraws the export panel's page, so byte counts are
 * passed on at most every DOWNLOAD_PROGRESS_MS, plus the first and the last. */
function pacedDownloadProgress(onProgress: (progress: DraftPdfProgress) => void) {
  let reportedAt = -Infinity;
  return (received: number, total: number | null) => {
    const now = Date.now();
    if (now - reportedAt < DOWNLOAD_PROGRESS_MS && received !== total) return;
    reportedAt = now;
    onProgress({ stage: "downloading", received, total });
  };
}

function pdfResult(job: DraftPdfJob, blob: Blob): DraftPdfResult {
  return {
    blob,
    pageCount: job.page_count ?? 0,
    bookmarkCount: job.bookmark_count ?? 0,
    conformance: job.conformance ?? "PDF",
  };
}

/** Queues the PDF on the server, follows it to the end, and downloads it. The
 * server copy is canceled or freed however this ends. */
export async function runDraftPdfExport({
  api,
  source,
  signal,
  onProgress = () => undefined,
  wait = waitFor,
}: {
  api: DraftPdfExportApi;
  source: Blob;
  signal?: AbortSignal;
  onProgress?: (progress: DraftPdfProgress) => void;
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
}): Promise<DraftPdfResult> {
  onProgress({ stage: "uploading" });
  const queued = await api.start(source, signal);
  try {
    const ready = await followUntilReady(api, queued, { signal, onProgress, wait });
    const blob = await api.download(ready.id, {
      signal,
      onProgress: pacedDownloadProgress(onProgress),
    });
    return pdfResult(ready, blob);
  } finally {
    void api.discard(queued.id);
  }
}

function megabytes(bytes: number) {
  return (bytes / 1_000_000).toFixed(1);
}

function queueDetail(ahead: number) {
  if (ahead <= 0) return "Starting next.";
  return ahead === 1 ? "1 export is ahead of this one." : `${ahead} exports are ahead of this one.`;
}

/** Headline and detail for the export panel's progress row. */
export function describePdfProgress(progress: DraftPdfProgress): { title: string; detail: string } {
  switch (progress.stage) {
    case "preparing":
      return { title: "Preparing pages", detail: "Embedding the saved version's pictures." };
    case "uploading":
      return { title: "Sending the saved version", detail: "The PDF is built on the server." };
    case "queued":
      return { title: "Waiting for the PDF renderer", detail: queueDetail(progress.ahead) };
    case "rendering":
      return { title: "Laying out pages", detail: "Long documents can take a minute or two." };
    case "finishing":
      return { title: "Adding archival details", detail: "PDF/A metadata, bookmarks, and fast web view." };
    case "downloading":
      return {
        title: "Downloading the PDF",
        detail:
          progress.total === null
            ? `${megabytes(progress.received)} MB`
            : `${megabytes(progress.received)} of ${megabytes(progress.total)} MB`,
      };
  }
}

/** One line for the export receipt: "2,889 pages · PDF/A-2b archival · 48 bookmarks". */
/** The export receipt's line: the file's details, then any notes about
 * what could not be put in it, set apart the same way. */
export function exportReceiptDetail(detail: string | undefined, notes: readonly string[]): string {
  return [detail, ...notes].filter(Boolean).join(" · ");
}

export function describePdfResult({
  pageCount,
  conformance,
  bookmarkCount,
}: Pick<DraftPdfResult, "pageCount" | "conformance" | "bookmarkCount">): string {
  const parts = [
    `${pageCount.toLocaleString("en-US")} ${pageCount === 1 ? "page" : "pages"}`,
    `${conformance} archival`,
  ];
  if (bookmarkCount > 0) parts.push(`${bookmarkCount} ${bookmarkCount === 1 ? "bookmark" : "bookmarks"}`);
  return parts.join(" · ");
}
