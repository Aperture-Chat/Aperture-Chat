import { act, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import { DOCUMENT_PICTURE_BUDGET_CHARS } from "../lib/draftPictureKeep";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";
import { forgetDiagramPictures } from "../lib/documentDiagrams";

// A picture stays with its draft. The account copy keeps a picture only as
// PNG or JPEG data, so a picture that arrives by address (a chat reply's
// generated picture behind a link that expires, a picture on another site, a
// blob: or webp picture) is read once and kept in the draft as data. These
// tests use the workspace the way a person does and read what was saved.

const SCOPED_DRAFT_CACHE_KEY = "aperture-drafts-cache-v2:tenant-example:user-admin";
const GENERATED = "/api/chat/generated-images/0123456789abcdef0123456789abcdef.jpg?token=v1.signed";
const OTHER_SITE = "https://pictures.example.test/harbor.jpg";

/** A JPEG header saying width x height; enough to be read, sized, and kept. */
function jpegBytes(width: number, height: number) {
  return new Uint8Array([
    0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff,
    0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9,
  ]);
}
const JPEG = jpegBytes(1024, 768);

/** A JPEG whose header says width x height, padded to about `bytes` long. */
function largeJpegBytes(width: number, height: number, bytes: number) {
  const header = jpegBytes(width, height);
  const padding: number[] = [];
  for (let left = bytes; left > 0; left -= 65_000) {
    const size = Math.min(left, 65_000);
    padding.push(0xff, 0xe1, ((size + 2) >> 8) & 0xff, (size + 2) & 0xff, ...new Array<number>(size).fill(0x41));
  }
  return new Uint8Array([0xff, 0xd8, ...padding, ...header.slice(2)]);
}
const JPEG_DATA = `data:image/jpeg;base64,${btoa(String.fromCharCode(...JPEG))}`;

type Sent = { url: string; method: string; body: Record<string, unknown> | null; user: string | null };

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}

function serverDraft(id: string, title: string, content: string, revision: number) {
  const now = "2026-12-01T12:00:00Z";
  return {
    document: { id, tenant_id: "tenant-example", owner_user_id: "user-admin", matter_id: null, title, current_revision: revision, created_at: now, updated_at: now },
    revision: { draft_id: id, tenant_id: "tenant-example", owner_user_id: "user-admin", revision, title, content, content_sha256: "0".repeat(64), sanitizer_version: "sanitized-html-v1", created_at: now },
  };
}

function privateSharing(id: string) {
  return {
    draft_id: id,
    owner: { id: "user-admin", display_name: "Alex Morgan", email: "alex@example.test" },
    role: "owner",
    can_manage: true,
    matter_bound: false,
    groups: [],
    people: [],
  };
}

type ApiOptions = {
  /** The answer to a whole-document AI request (the model's markdown). */
  complete?: () => Promise<string>;
  /** The answer to "is this draft shared?"; private by default. */
  sharing?: (id: string) => Response | Promise<Response>;
  /** The answer to a version save; the server's normal answer by default. */
  put?: (id: string, body: Record<string, unknown> | null) => Response | null;
};

/** Stands in for the API: pictures by address answer with `picture`, and
 * drafts are created and updated. Every request is kept. */
function install(
  picture: (url: string) => Response | Promise<Response> = () => new Response(JPEG, { headers: { "Content-Type": "image/jpeg" } }),
  options: ApiOptions = {},
) {
  const sent: Sent[] = [];
  const fetchMock = globalThis.fetch as unknown as { mockImplementation: (implementation: typeof fetch) => void };
  fetchMock.mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    const user = new Headers(init?.headers).get("x-aperture-user");
    sent.push({ url, method, body, user });
    if (url.includes("/api/chat/generated-images/") || url.includes("/api/assets/image-proxy") || url.startsWith("blob:")) {
      return picture(url);
    }
    if (url.endsWith("/api/chat/complete") && options.complete) {
      const content = await options.complete();
      return json({ choices: [{ message: { role: "assistant", content } }], citations: [] });
    }
    const sharing = url.match(/\/api\/drafts\/([^/?]+)\/sharing$/);
    if (sharing && method === "GET") return options.sharing ? options.sharing(sharing[1]) : json(privateSharing(sharing[1]));
    const draft = url.match(/\/api\/drafts(?:\/([^/?]+))?$/);
    if (draft && method === "POST") return json(serverDraft("draft-1", String(body?.title), String(body?.content), 1), 201);
    if (draft?.[1] && method === "PUT") {
      const refused = options.put?.(draft[1], body);
      if (refused) return refused;
      return json(serverDraft(draft[1], String(body?.title), String(body?.content), Number(body?.expected_revision) + 1));
    }
    return json({ error: "offline" }, 503);
  });
  return {
    pictureReads: () => sent.filter((request) => /generated-images|image-proxy|^blob:/.test(request.url)),
    saves: () => sent.filter((request) => /\/api\/drafts(\/[^/?]+)?$/.test(request.url) && request.method !== "GET"),
    lastSavedContent: () => String(sent.filter((request) => request.body && "content" in request.body).at(-1)?.body?.content ?? ""),
    asked: (path: string) => sent.filter((request) => request.url.endsWith(path)),
  };
}

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
};

const jpegResponse = () => new Response(JPEG, { headers: { "Content-Type": "image/jpeg" } });

/** The browser's picture drawing, which jsdom does not have: every picture
 * is `width` x `height`, and a redrawn JPEG takes `charsPerPx` characters
 * for each pixel of its width (so smaller sizes really are smaller). */
function drawPictures(width: number, height: number, charsPerPx: number) {
  class LoadingImage {
    naturalWidth = width;
    naturalHeight = height;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) {
      window.setTimeout(() => this.onload?.(), 0);
    }
  }
  vi.stubGlobal("Image", LoadingImage);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillStyle: "",
    fillRect() {},
    drawImage() {},
  } as unknown as RenderingContext);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (this: HTMLCanvasElement) {
    return `data:image/jpeg;base64,${"A".repeat(this.width * charsPerPx)}`;
  });
}

// Pictures are read and redrawn one after another: on a busy machine that
// takes longer than the usual second.
configure({ asyncUtilTimeout: 10_000 });

beforeEach(() => {
  forgetDiagramPictures();
  window.localStorage.clear();
  window.localStorage.setItem("aperture-ask-when-unclear-user-admin", "off");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function documentBody() {
  return screen.getByRole("textbox", { name: "Document body" });
}

function pictureSources() {
  return Array.from(documentBody().querySelectorAll("img"), (image) => image.getAttribute("src"));
}

function transferReply(markdown: string) {
  return render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{ id: "reply-1", title: "Harbor memo", sourceLabel: "transferred chat", createdAt: "7:11 PM", content: markdown }}
    />,
  );
}

function typeInto(text: string) {
  const editor = documentBody();
  editor.querySelector("p")?.append(text);
  fireEvent.input(editor);
}

const pause = (ms: number) => act(() => new Promise((resolve) => window.setTimeout(resolve, ms)));

test("a chat reply's generated picture is kept in the draft, and the account copy carries it", async () => {
  const api = install();
  transferReply(`# Harbor memo\n\nThe light at dawn.\n\n![Harbor light](${GENERATED})`);

  await waitFor(() => expect(pictureSources()).toEqual([JPEG_DATA]));
  await waitFor(() => expect(api.lastSavedContent()).toContain(`src="${JPEG_DATA}"`));
  expect(api.lastSavedContent()).not.toContain("generated-images");
  // Read once, directly with the person's session; never through the proxy.
  expect(api.pictureReads()).toHaveLength(1);
  expect(api.pictureReads()[0].url).not.toContain("image-proxy");
  await waitFor(() => expect(screen.getByRole("status", { name: "Save status" })).toHaveTextContent("Saved"));
});

test("a picture on another site is read through the signed-in image proxy and kept", async () => {
  const api = install();
  transferReply(`# Harbor memo\n\nThe light at dawn.\n\n![Harbor light](${OTHER_SITE})`);

  await waitFor(() => expect(pictureSources()).toEqual([JPEG_DATA]));
  expect(api.pictureReads().map((request) => request.url)).toEqual([
    expect.stringContaining(`/api/assets/image-proxy?url=${encodeURIComponent(OTHER_SITE)}`),
  ]);
  await waitFor(() => expect(api.lastSavedContent()).toContain(`src="${JPEG_DATA}"`));
});

test("blob: and webp pictures put into the page are kept as JPEG, and Save version stores them", async () => {
  const redrawn = "data:image/jpeg;base64,UkVEUkFXTg==";
  // The browser's picture drawing, which jsdom does not have.
  class LoadingImage {
    naturalWidth = 300;
    naturalHeight = 200;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) {
      window.setTimeout(() => this.onload?.(), 0);
    }
  }
  vi.stubGlobal("Image", LoadingImage);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillStyle: "",
    fillRect() {},
    drawImage() {},
  } as unknown as RenderingContext);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(redrawn);
  const api = install();
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  const editor = documentBody();
  editor.innerHTML =
    '<p>Exhibits.</p><figure><img src="blob:http://localhost:3000/5f0c" alt="Pasted"></figure>' +
    '<figure><img src="data:image/webp;base64,UklGRhYAAABXRUJQVlA4IAoAAAAQAAAAAAA=" alt="Webp"></figure>';
  fireEvent.input(editor);

  await waitFor(() => expect(pictureSources()).toEqual([JPEG_DATA, redrawn]));
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(api.lastSavedContent()).toContain(`src="${redrawn}"`));
  expect(api.lastSavedContent()).toContain(`src="${JPEG_DATA}"`);
  expect(api.lastSavedContent()).not.toMatch(/blob:|image\/webp/);
});

test("a picture that cannot be read is left exactly as it is, and tried again next time", async () => {
  const api = install(() => json({ detail: "Forbidden" }, 403));
  const markdown = `# Harbor memo\n\nThe light at dawn.\n\n![Harbor light](${GENERATED})`;
  const first = transferReply(markdown);
  await waitFor(() => expect(api.pictureReads()).toHaveLength(1));
  await pause(50);
  expect(pictureSources()).toEqual([GENERATED]);
  // Typing does not set off another read.
  typeInto(" More.");
  await pause(600);
  expect(api.pictureReads()).toHaveLength(1);
  expect(pictureSources()).toEqual([GENERATED]);

  first.unmount();
  transferReply(markdown);
  await waitFor(() => expect(api.pictureReads()).toHaveLength(2));
});

test("the pass reads each picture once, leaves held pictures alone, and does not run again on typing", async () => {
  const api = install();
  transferReply(`# Harbor memo\n\nThe light at dawn.\n\n![Harbor light](${GENERATED})`);
  await waitFor(() => expect(pictureSources()).toEqual([JPEG_DATA]));
  await waitFor(() => expect(api.saves()).toHaveLength(2));

  typeInto(" One.");
  await pause(100);
  typeInto(" Two.");
  await pause(600);
  expect(api.pictureReads()).toHaveLength(1);
  // Typing is the person's own unsaved edit: the pass saves nothing more.
  expect(api.saves()).toHaveLength(2);
});

test("a draft reopened from this device with a live picture address heals its account copy", async () => {
  window.localStorage.setItem(
    SCOPED_DRAFT_CACHE_KEY,
    JSON.stringify([
      {
        id: "server-draft-7",
        title: "Lighthouse brief",
        summary: "Saved earlier",
        sourceLabel: "Account draft",
        content: `<p>Lighthouse brief.</p><figure class="document-image-figure"><img src="${GENERATED}" alt="Lighthouse"></figure>`,
        updatedAt: "2026-12-01T10:00:00Z",
        status: "complete",
        serverId: "draft-7",
        serverRevision: 2,
        serverContentStale: false,
      },
    ]),
  );
  const api = install();
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Lighthouse brief/ }));

  // The pass waits 400 ms for the page to settle and the save 500 ms more,
  // so the heal lands about a second after the restore: past waitFor's own
  // one-second default.
  await waitFor(() => expect(api.saves().map((save) => [save.method, save.url])).toEqual([
    ["PUT", expect.stringContaining("/api/drafts/draft-7")],
  ]), { timeout: 5000 });
  expect(api.saves()[0].body).toMatchObject({ expected_revision: 2, content: expect.stringContaining(`src="${JPEG_DATA}"`) });
});

test("a document near its size limit still saves, and the person is told a picture could not be stored", async () => {
  const api = install();
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  // Text and held pictures already fill the document's picture budget.
  const held = `data:image/jpeg;base64,${"A".repeat(DOCUMENT_PICTURE_BUDGET_CHARS)}`;
  const editor = documentBody();
  editor.innerHTML = `<p>Exhibits.</p><figure><img src="${held}" alt="Held"></figure><figure><img src="${GENERATED}" alt="Harbor"></figure>`;
  fireEvent.input(editor);

  expect(
    await screen.findAllByText(/This draft is full, so 1 picture could not be stored with it/),
  ).not.toHaveLength(0);
  expect(pictureSources()).toEqual([held, GENERATED]);
  expect(api.pictureReads()).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(within(screen.getByRole("status", { name: "Save status" })).getByText("Saved")).toBeTruthy());
  expect(api.lastSavedContent()).toContain(`src="${GENERATED}"`);
});

const HARBOR = `# Harbor memo\n\nThe light at dawn.\n\n![Harbor light](${GENERATED})`;

function saveStatus() {
  return screen.getByRole("status", { name: "Save status" });
}

test("looking at an older version in Document history never saves it over the newer one", async () => {
  let readable = false;
  const api = install(() => (readable ? jpegResponse() : json({ detail: "Forbidden" }, 403)));
  transferReply(HARBOR);
  await waitFor(() => expect(api.pictureReads()).toHaveLength(1));
  await waitFor(() => expect(api.saves()).toHaveLength(1));
  await pause(50);
  // The person takes the picture out and saves a second version.
  documentBody().querySelector("img")?.closest("figure, p")?.remove();
  fireEvent.input(documentBody());
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(api.saves()).toHaveLength(2));
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));

  // Later the picture can be read, and the person looks at Version 1.
  readable = true;
  const realNow = Date.now.bind(Date);
  vi.spyOn(Date, "now").mockImplementation(() => realNow() + 5 * 60_000);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  fireEvent.click(screen.getByRole("button", { name: /Version 1/ }));
  expect(pictureSources()).toEqual([GENERATED]);
  await pause(1500);
  expect(api.saves()).toHaveLength(2);
});

test("thirty copies of one photo are stored within the draft's limit, and the draft saves", async () => {
  drawPictures(1536, 1024, 150);
  const photo = largeJpegBytes(1536, 1024, 390_000);
  const api = install(() => new Response(photo, { headers: { "Content-Type": "image/jpeg" } }));
  const copies = Array.from({ length: 30 }, (_, index) => `![Harbor ${index + 1}](${GENERATED})`).join("\n\n");
  transferReply(`# Harbor memo\n\nThe light at dawn.\n\n${copies}`);

  await waitFor(() => expect(pictureSources().every((src) => src?.startsWith("data:image/jpeg"))).toBe(true), { timeout: 4000 });
  expect(pictureSources()).toHaveLength(30);
  await waitFor(() => expect(api.lastSavedContent()).toContain("data:image/jpeg"));
  expect(api.lastSavedContent().length).toBeLessThanOrEqual(DOCUMENT_PICTURE_BUDGET_CHARS);
  expect(api.pictureReads()).toHaveLength(1);
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));
});

test("a whole-document AI revision started while pictures are read is applied; the pictures are stored after it", async () => {
  const picture = deferred<Response>();
  const answer = deferred<void>();
  const api = install(() => picture.promise, {
    complete: async () => {
      await answer.promise;
      // The model sees the picture as a protected placeholder and keeps it.
      return "# Harbor memo\n\nRevised: the light at dawn.\n\n![Harbor light](/api/drafts/preserved-assets/image-1)";
    },
  });
  transferReply(HARBOR);
  await waitFor(() => expect(api.pictureReads()).toHaveLength(1));

  fireEvent.change(screen.getByLabelText("Ask the document assistant"), { target: { value: "Tighten the wording." } });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));
  await waitFor(() => expect(api.asked("/api/chat/complete")).toHaveLength(1));
  // The picture arrives while the assistant is still working.
  picture.resolve(jpegResponse());
  await pause(700);
  expect(pictureSources()).toEqual([GENERATED]);
  answer.resolve();

  await waitFor(() => expect(documentBody()).toHaveTextContent("Revised: the light at dawn."));
  expect(screen.queryByText(/changed while the assistant was working/)).toBeNull();
  await waitFor(() => expect(pictureSources()).toEqual([JPEG_DATA]));
  await waitFor(() => expect(api.lastSavedContent()).toContain(`src="${JPEG_DATA}"`));
  expect(api.pictureReads()).toHaveLength(1);
});

test("Undo of typing done before the pictures were stored keeps the stored pictures and reads nothing again", async () => {
  const picture = deferred<Response>();
  const api = install(() => picture.promise);
  transferReply(HARBOR);
  await waitFor(() => expect(api.pictureReads()).toHaveLength(1));
  typeInto(" Typed while pictures were read.");
  await pause(50);
  picture.resolve(jpegResponse());
  await waitFor(() => expect(pictureSources()).toEqual([JPEG_DATA]));

  fireEvent.click(screen.getByRole("button", { name: "Undo document edit" }));
  expect(documentBody()).not.toHaveTextContent("Typed while pictures were read.");
  expect(pictureSources()).toEqual([JPEG_DATA]);
  await pause(600);
  expect(api.pictureReads()).toHaveLength(1);
});

test("a picture read for one person is never handed to the next person signed in", async () => {
  const first = deferred<Response>();
  const api = install((url) => (api.pictureReads().length === 1 ? first.promise : jpegResponse()));
  const draft = { id: "reply-1", title: "Harbor memo", sourceLabel: "transferred chat", createdAt: "7:11 PM", content: HARBOR };
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" actorUserId="user-alex" initialDraft={draft} />);
  await waitFor(() => expect(api.pictureReads()).toHaveLength(1));
  expect(api.pictureReads()[0].user).toBe("user-alex");

  view.rerender(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" actorUserId="user-bea" initialDraft={draft} />);
  first.resolve(jpegResponse());
  await pause(700);
  if (pictureSources().includes(GENERATED) || pictureSources().includes(JPEG_DATA)) {
    await waitFor(() => expect(api.pictureReads().map((read) => read.user)).toContain("user-bea"));
  }
});

test("a shared draft reopened before its sharing is known is not saved privately", async () => {
  const sharing = deferred<Response>();
  const api = install(undefined, { sharing: () => sharing.promise });
  restoreCachedDraft(`<p>Lighthouse brief.</p><figure class="document-image-figure"><img src="${GENERATED}" alt="Lighthouse"></figure>`);
  await waitFor(() => expect(pictureSources()).toEqual([JPEG_DATA]));
  await pause(1200);
  expect(api.saves()).toHaveLength(0);

  // Once the draft is known to be private, its account copy is saved.
  sharing.resolve(json(privateSharing("draft-7")));
  await waitFor(() => expect(api.saves().map((save) => save.method)).toEqual(["PUT"]));
  expect(api.lastSavedContent()).toContain(`src="${JPEG_DATA}"`);
});

test("after a refused save, pictures stored later do not send another doomed save", async () => {
  const slow = deferred<Response>();
  const api = install((url) => (url.includes("second") ? slow.promise : jpegResponse()), {
    put: () => json({ detail: "This draft changed in another window." }, 409),
  });
  const second = GENERATED.replace("0123456789abcdef0123456789abcdef", "second0123456789abcdef0123456789");
  restoreCachedDraft(
    `<p>Lighthouse brief.</p><figure><img src="${GENERATED}" alt="One"></figure><figure><img src="${second}" alt="Two"></figure>`,
  );
  await waitFor(() => expect(api.saves()).toHaveLength(1), { timeout: 3000 });
  await waitFor(() => expect(saveStatus()).not.toHaveTextContent(/^Saving/));
  slow.resolve(jpegResponse());
  await waitFor(() => expect(pictureSources()).toEqual([JPEG_DATA, JPEG_DATA]));
  await pause(1200);
  expect(api.saves()).toHaveLength(1);
});

function restoreCachedDraft(content: string) {
  window.localStorage.setItem(
    SCOPED_DRAFT_CACHE_KEY,
    JSON.stringify([
      {
        id: "server-draft-7",
        title: "Lighthouse brief",
        summary: "Saved earlier",
        sourceLabel: "Account draft",
        content,
        updatedAt: "2026-12-01T10:00:00Z",
        status: "complete",
        serverId: "draft-7",
        serverRevision: 2,
        serverContentStale: false,
      },
    ]),
  );
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  return screen.findByRole("button", { name: /Restore Lighthouse brief/ }).then((button) => fireEvent.click(button));
}

test("a picture that never answers holds up no other: the rest are stored and saved", async () => {
  const stalled = GENERATED.replace("0123456789abcdef0123456789abcdef", "stalled0123456789abcdef012345678");
  const api = install((url) => (url.includes("stalled") ? new Promise<Response>(() => {}) : jpegResponse()));
  transferReply(`# Harbor memo\n\nThe light at dawn.\n\n![Stalled](${stalled})\n\n![Harbor light](${GENERATED})`);

  await waitFor(() => expect(pictureSources()).toEqual([stalled, JPEG_DATA]));
  await waitFor(() => expect(api.lastSavedContent()).toContain(`src="${JPEG_DATA}"`), { timeout: 3000 });
});

test("a pasted picture named only in srcset is pasted, kept as data, and saved", async () => {
  const api = install();
  transferReply("# Harbor memo\n\nPaste after this.");
  await waitFor(() => expect(api.saves().length).toBeGreaterThan(0));
  const textNode = documentBody().querySelector("p")!.firstChild as Text;
  const caret = document.createRange();
  caret.setStart(textNode, textNode.data.length);
  caret.collapse(true);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(caret);
  const html =
    '<picture><source type="image/webp" srcset="https://pictures.example.test/harbor-800.webp 800w">' +
    '<img alt="Harbor" srcset="https://pictures.example.test/harbor-800.jpg 800w, https://pictures.example.test/harbor-2400.jpg 2400w"></picture>';
  fireEvent.paste(documentBody(), {
    clipboardData: { getData: (type: string) => (type === "text/html" ? html : ""), files: [] },
  });

  await waitFor(() => expect(pictureSources()).toEqual([JPEG_DATA]));
  expect(api.pictureReads().map((request) => request.url)).toEqual([
    expect.stringContaining(`/api/assets/image-proxy?url=${encodeURIComponent("https://pictures.example.test/harbor-800.jpg")}`),
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(api.lastSavedContent()).toContain(`src="${JPEG_DATA}"`));
});
