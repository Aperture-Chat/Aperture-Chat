import { afterEach, expect, test, vi } from "vitest";
import { getDraftPdfExport, type DraftPdfJob } from "./draftPdfExport";
import { ChatRequestError } from "./http";

afterEach(() => {
  vi.unstubAllGlobals();
});

function seen(overrides: Partial<DraftPdfJob> = {}): DraftPdfJob {
  return {
    id: "pdf-1",
    status: "rendering",
    queue_position: null,
    page_count: null,
    size_bytes: null,
    bookmark_count: null,
    conformance: null,
    error: null,
    ...overrides,
  };
}

function answering(response: () => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => response());
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const jobJson = (status: string) =>
  new Response(JSON.stringify({ id: "pdf-1", status }), { status: 200, headers: { "Content-Type": "application/json" } });

function askedFor(fetchMock: ReturnType<typeof answering>) {
  return new URL(String(fetchMock.mock.calls[0][0]), "http://app.test");
}

test("without what the page last saw it asks for the job as it is now", async () => {
  const fetchMock = answering(() => jobJson("rendering"));

  await getDraftPdfExport("user-test", "pdf-1");

  const url = askedFor(fetchMock);
  expect(url.pathname).toBe("/api/drafts/pdf-exports/pdf-1");
  expect(url.search).toBe("");
});

test("it tells the server the status the page last saw, so the answer waits for news", async () => {
  const fetchMock = answering(() => jobJson("finishing"));

  const job = await getDraftPdfExport("user-test", "pdf-1", undefined, seen({ status: "rendering" }));

  expect(job.status).toBe("finishing");
  expect(Object.fromEntries(askedFor(fetchMock).searchParams)).toEqual({ after: "rendering" });
});

test("while queued it also tells the server how many exports were ahead", async () => {
  const fetchMock = answering(() => jobJson("queued"));

  await getDraftPdfExport("user-test", "pdf/1", undefined, seen({ status: "queued", queue_position: 2 }));

  const url = askedFor(fetchMock);
  expect(url.pathname).toBe("/api/drafts/pdf-exports/pdf%2F1");
  expect(Object.fromEntries(url.searchParams)).toEqual({ after: "queued", ahead: "2" });
});

test("a dropped connection or a proxy's 502, 503, or 504 is marked worth asking again", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => {
    throw new TypeError("Failed to fetch");
  }));
  await expect(getDraftPdfExport("user-test", "pdf-1", undefined, seen())).rejects.toMatchObject({ resumable: true });

  for (const status of [502, 503, 504]) {
    answering(() => new Response("Bad gateway", { status }));
    await expect(getDraftPdfExport("user-test", "pdf-1", undefined, seen())).rejects.toMatchObject({
      status,
      resumable: true,
    });
  }
});

test("a refusal from the API itself is final", async () => {
  for (const status of [401, 403, 404, 422, 500]) {
    answering(() => new Response(JSON.stringify({ detail: "PDF export not found." }), { status }));
    const error = await getDraftPdfExport("user-test", "pdf-1", undefined, seen()).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ChatRequestError);
    expect(error).toMatchObject({ status, resumable: false });
  }
});

test("a canceled question is not marked worth asking again", async () => {
  const controller = new AbortController();
  vi.stubGlobal("fetch", vi.fn(async () => {
    controller.abort();
    throw new DOMException("Aborted", "AbortError");
  }));

  await expect(getDraftPdfExport("user-test", "pdf-1", controller.signal, seen())).rejects.toMatchObject({
    resumable: false,
  });
});
