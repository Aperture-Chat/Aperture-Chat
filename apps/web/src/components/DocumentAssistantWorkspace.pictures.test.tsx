import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, test } from "vitest";
import { sampleData } from "../data/sampleData";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";

// Pictures in Drafts. A photo search sends words outside the deployment, so
// these tests pin which words may go (only what the person typed or confirmed,
// never a title or a slide's text), that every search goes through the API's
// picture route with the Web switch stated, and that the browser itself never
// contacts Wikipedia or Wikimedia.

const TITLE = "Acme v. Initech Settlement";
const PICTURE_ROUTE = "/api/assets/licensed-pictures";

const PHOTO = {
  data_url: "data:image/jpeg;base64,TElHSFRIT1VTRQ==",
  alt: "Lighthouse on a rocky shore",
  credit: "Jane Doe · CC BY-SA 4.0 · Wikimedia Commons",
  license: "CC BY-SA 4.0",
  artist: "Jane Doe",
  source_url: "https://commons.wikimedia.org/wiki/File:Lighthouse.jpg",
};

type Sent = { url: string; method: string; body: Record<string, unknown> | null };

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}

/** Stands in for the API. Every request is kept, so a test can say what left
 * the browser and where it went. */
function install(
  pictures: (body: Record<string, unknown>) => Promise<Response> | Response = () => json({ pictures: [PHOTO] }),
  reply = "# Draft\n\nSynthetic.",
) {
  const sent: Sent[] = [];
  const fetchMock = globalThis.fetch as unknown as { mockImplementation: (implementation: typeof fetch) => void };
  fetchMock.mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const text = typeof init?.body === "string" ? init.body : null;
    const body = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    sent.push({ url, method: init?.method ?? "GET", body });
    if (url.endsWith(PICTURE_ROUTE)) return pictures(body ?? {});
    if (url.endsWith("/api/chat/complete")) {
      return json({ choices: [{ message: { role: "assistant", content: reply } }], citations: [] });
    }
    return json({ error: "offline" }, 503);
  });
  return {
    sent,
    pictureSearches: () => sent.filter((request) => request.url.endsWith(PICTURE_ROUTE)).map((request) => request.body),
    /** Requests the browser made straight to Wikipedia or Wikimedia. */
    outsideHosts: () => sent.filter((request) => /wikipedia\.org|wikimedia\.org/i.test(new URL(request.url, "http://app.test").host)),
    everythingSent: () => JSON.stringify(sent),
  };
}

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("aperture-ask-when-unclear-user-admin", "off");
  window.getSelection()?.removeAllRanges();
});

function documentBody() {
  return screen.getByRole("textbox", { name: "Document body" });
}

function renderTitledDocument(data = sampleData) {
  render(<DocumentAssistantWorkspace data={data} brandName="Aperture Chat" />);
  fireEvent.change(screen.getByLabelText("Document title"), { target: { value: TITLE } });
  const editor = documentBody();
  editor.innerHTML = "<p>The harbor light is described below.</p><p>Second paragraph.</p>";
  fireEvent.input(editor);
  return editor;
}

function openWebImageForm() {
  fireEvent.click(screen.getByRole("button", { name: "Insert content" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Web image" }));
  return screen.getByRole("dialog", { name: "Web image" });
}

function subjectField(form: HTMLElement) {
  return within(form).getByLabelText("What the picture should show") as HTMLInputElement;
}

function turnWebOff() {
  fireEvent.click(screen.getByRole("button", { name: "Disable web search" }));
}

function selectText(text: string) {
  const walker = document.createTreeWalker(documentBody(), NodeFilter.SHOW_TEXT);
  let node = walker.nextNode() as Text | null;
  while (node && !node.data.includes(text)) node = walker.nextNode() as Text | null;
  if (!node) throw new Error(`No text "${text}" in the editor`);
  const range = document.createRange();
  range.setStart(node, node.data.indexOf(text));
  range.setEnd(node, node.data.indexOf(text) + text.length);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(range);
}

function ask(request: string) {
  fireEvent.change(screen.getByLabelText("Ask the document assistant"), { target: { value: request } });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));
}

/** The sample workspace with an image model the signed-in person may use. */
function dataWithImageModel() {
  const base = sampleData.models.find((model) => model.id === "openrouter-openai-gpt-4o-mini")!;
  return {
    ...sampleData,
    models: [
      ...sampleData.models,
      {
        ...base,
        id: "picture-model",
        name: "Picture model",
        group_ids: ["group-litigation"],
        tenant_restricted: true,
        capabilities: { output_modalities: ["image"] },
      },
    ],
  };
}

describe("Insert › Web image asks what the picture should show", () => {
  test("choosing it opens a form, sends nothing, and starts empty", () => {
    const api = install();
    renderTitledDocument();

    const form = openWebImageForm();

    expect(subjectField(form)).toHaveValue("");
    expect(subjectField(form)).toHaveAttribute("maxlength", "120");
    expect(within(form).getByText("Only these words are searched on Wikimedia Commons.")).toBeInTheDocument();
    expect(api.pictureSearches()).toEqual([]);
    expect(api.outsideHosts()).toEqual([]);
  });

  test("only the typed words are searched, and the title goes nowhere", async () => {
    const api = install();
    renderTitledDocument();
    const form = openWebImageForm();

    fireEvent.change(subjectField(form), { target: { value: "  Lighthouse   at dawn " } });
    fireEvent.click(within(form).getByRole("button", { name: "Find picture" }));

    await waitFor(() => expect(documentBody().querySelector("figure.document-picture img")).not.toBeNull());
    expect(api.pictureSearches()).toEqual([
      { query: "Lighthouse at dawn", subject: null, limit: 3, web_enabled: true },
    ]);
    expect(api.everythingSent()).not.toContain("Acme");
    expect(api.everythingSent()).not.toContain("Initech");
    expect(api.outsideHosts()).toEqual([]);
    expect(screen.queryByRole("dialog", { name: "Web image" })).not.toBeInTheDocument();
    expect(screen.getByText("Found and inserted a freely licensed photo of Lighthouse at dawn.")).toBeInTheDocument();
    expect(documentBody().querySelector("figure.document-picture figcaption")?.textContent).toContain(PHOTO.credit);
  });

  test("the field starts from the highlighted text, and the picture lands after its paragraph", async () => {
    install();
    renderTitledDocument();
    selectText("harbor light");

    const form = openWebImageForm();
    expect(subjectField(form)).toHaveValue("harbor light");
    // The caret moves into the form; the place in the document is remembered.
    window.getSelection()?.removeAllRanges();
    fireEvent.click(within(form).getByRole("button", { name: "Find picture" }));

    await waitFor(() => expect(documentBody().querySelector("figure.document-picture")).not.toBeNull());
    const html = documentBody().innerHTML;
    // The sentence stays whole.
    expect(html.indexOf("harbor light is described below.")).toBeLessThan(html.indexOf("<figure"));
    expect(html.indexOf("<figure")).toBeLessThan(html.indexOf("Second paragraph."));
  });

  test("the picture lands after the caret's paragraph even when the page redraws its words while the form is open", async () => {
    install();
    const editor = renderTitledDocument();
    const second = editor.querySelectorAll("p")[1].firstChild as Text;
    const caret = document.createRange();
    caret.setStart(second, "Second".length);
    editor.insertAdjacentHTML("beforeend", "<p>Third paragraph.</p>");
    caret.collapse(true);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(caret);

    const form = openWebImageForm();
    fireEvent.change(subjectField(form), { target: { value: "A lighthouse at dawn" } });
    // In a browser, typing in the form redraws the page: the same words, in new nodes.
    window.getSelection()?.removeAllRanges();
    editor.innerHTML = editor.innerHTML;
    fireEvent.click(within(form).getByRole("button", { name: "Find picture" }));

    await waitFor(() => expect(documentBody().querySelector("figure.document-picture")).not.toBeNull());
    const html = documentBody().innerHTML;
    expect(html.indexOf("The harbor light is described below.")).toBeLessThan(html.indexOf("<figure"));
    expect(html.indexOf("Second paragraph.")).toBeLessThan(html.indexOf("<figure"));
    expect(html.indexOf("<figure")).toBeLessThan(html.indexOf("Third paragraph."));
  });

  test("a place that is gone by the time the picture arrives falls back to the editor's own position", async () => {
    install();
    const editor = renderTitledDocument();
    selectText("harbor light");
    const form = openWebImageForm();
    // The paragraph the caret was in is rewritten while the form is open.
    window.getSelection()?.removeAllRanges();
    editor.innerHTML = "<p>Entirely new text.</p>";
    fireEvent.input(editor);
    fireEvent.click(within(form).getByRole("button", { name: "Find picture" }));

    await waitFor(() => expect(documentBody().querySelector("figure.document-picture")).not.toBeNull());
    expect(documentBody().textContent).toContain("Entirely new text.");
  });

  test("a long highlight is cut to what the field holds", () => {
    install();
    const editor = renderTitledDocument();
    editor.innerHTML = `<p>${"harbor ".repeat(40)}</p>`;
    fireEvent.input(editor);
    selectText("harbor ".repeat(40).trim());

    expect(subjectField(openWebImageForm()).value.length).toBeLessThanOrEqual(120);
  });

  test("the /image command opens the same form and sends nothing", () => {
    const api = install();
    render(
      <DocumentAssistantWorkspace
        data={sampleData}
        brandName="Aperture Chat"
        initialDraft={{
          id: "slash-image",
          title: TITLE,
          sourceLabel: "transferred chat",
          createdAt: "9:40 AM",
          content: `# ${TITLE}\n\nMetrics follow.\n\n/`,
        }}
      />,
    );
    const slashNode = Array.from(documentBody().querySelectorAll("p")).find((node) => node.textContent === "/")!
      .firstChild as Text;
    const typeCommand = (text: string) => {
      slashNode.data = text;
      const caret = document.createRange();
      caret.setStart(slashNode, text.length);
      caret.collapse(true);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(caret);
      fireEvent.input(documentBody(), { inputType: "insertText", data: text.slice(-1) });
    };
    typeCommand("/");
    typeCommand("/image");
    expect(
      within(screen.getByRole("listbox", { name: "Insert item" })).getAllByRole("option").map((option) => option.textContent),
    ).toEqual(["Image from the web", "Picture from a file"]);
    fireEvent.keyDown(documentBody(), { key: "Enter" });

    const form = screen.getByRole("dialog", { name: "Web image" });
    expect(subjectField(form)).toHaveValue("");
    expect(api.pictureSearches()).toEqual([]);
  });

  test("one letter cannot be sent, two can, and a disabled form ignores Enter", () => {
    const api = install();
    renderTitledDocument();
    const form = openWebImageForm();
    const submit = within(form).getByRole("button", { name: "Find picture" });

    expect(submit).toBeDisabled();
    fireEvent.change(subjectField(form), { target: { value: " O " } });
    expect(submit).toBeDisabled();
    fireEvent.submit(form);
    expect(api.pictureSearches()).toEqual([]);
    fireEvent.change(subjectField(form), { target: { value: "Oz" } });
    expect(submit).toBeEnabled();
  });

  test("while it searches, the form is busy and says so", async () => {
    let answer: (response: Response) => void = () => undefined;
    install(() => new Promise<Response>((resolve) => { answer = resolve; }));
    renderTitledDocument();
    const form = openWebImageForm();
    fireEvent.change(subjectField(form), { target: { value: "Lighthouse" } });
    fireEvent.click(within(form).getByRole("button", { name: "Find picture" }));

    await waitFor(() => expect(form).toHaveAttribute("aria-busy", "true"));
    expect(subjectField(form)).toBeDisabled();
    expect(within(form).getByRole("button", { name: "Searching…" })).toBeDisabled();

    await act(async () => answer(json({ pictures: [PHOTO] })));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Web image" })).not.toBeInTheDocument());
  });

  test("cancelling a running search places nothing when the picture arrives late", async () => {
    let answer: (response: Response) => void = () => undefined;
    const api = install(() => new Promise<Response>((resolve) => { answer = resolve; }));
    renderTitledDocument();
    const form = openWebImageForm();
    fireEvent.change(subjectField(form), { target: { value: "Lighthouse" } });
    fireEvent.click(within(form).getByRole("button", { name: "Find picture" }));
    await waitFor(() => expect(api.pictureSearches()).toHaveLength(1));
    const before = documentBody().innerHTML;

    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    // A newer form opened afterwards is not disturbed by the late answer.
    const newer = openWebImageForm();
    fireEvent.change(subjectField(newer), { target: { value: "Harbor seals" } });
    await act(async () => answer(json({ pictures: [PHOTO] })));

    expect(documentBody().innerHTML).toBe(before);
    expect(screen.queryByText(/Found and inserted/)).not.toBeInTheDocument();
    expect(subjectField(screen.getByRole("dialog", { name: "Web image" }))).toHaveValue("Harbor seals");
    expect(within(screen.getByRole("dialog", { name: "Web image" })).queryByRole("alert")).not.toBeInTheDocument();
  });

  test("Escape, the close button, and the link editor each close it without searching", () => {
    const api = install();
    renderTitledDocument();

    fireEvent.keyDown(subjectField(openWebImageForm()), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Web image" })).not.toBeInTheDocument();

    fireEvent.click(within(openWebImageForm()).getByRole("button", { name: "Close web image" }));
    expect(screen.queryByRole("dialog", { name: "Web image" })).not.toBeInTheDocument();

    openWebImageForm();
    fireEvent.click(screen.getByRole("button", { name: "Insert content" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Link" }));
    expect(screen.getByRole("dialog", { name: "Link editor" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Web image" })).not.toBeInTheDocument();

    openWebImageForm();
    expect(screen.queryByRole("dialog", { name: "Link editor" })).not.toBeInTheDocument();
    expect(api.pictureSearches()).toEqual([]);
  });

  test("when nothing can be placed the form stays open with the reason, and the rail says it too", async () => {
    install(() => json({ pictures: [] }));
    renderTitledDocument();
    const form = openWebImageForm();
    fireEvent.change(subjectField(form), { target: { value: "Lighthouse" } });
    fireEvent.click(within(form).getByRole("button", { name: "Find picture" }));

    const reason =
      "No picture of Lighthouse was added. No freely licensed photo was found. No image model is turned on to draw an illustration instead.";
    expect(await within(form).findByRole("alert")).toHaveTextContent(reason);
    expect(screen.getByRole("dialog", { name: "Web image" })).toBe(form);
    expect(subjectField(form)).toBeEnabled();
    const rail = screen.getByRole("region", { name: "Draft assistant activity" });
    expect(within(rail).getByText(reason)).toBeInTheDocument();
    expect(documentBody().querySelector("figure")).toBeNull();
  });

  test("with Web off and no image model, the form says why and cannot be sent", () => {
    const api = install();
    renderTitledDocument();
    turnWebOff();
    const form = openWebImageForm();
    fireEvent.change(subjectField(form), { target: { value: "Lighthouse" } });

    expect(
      within(form).getByText("Web search is off, so web photos can't be searched. Turn on Web to search Wikimedia Commons."),
    ).toBeInTheDocument();
    expect(within(form).getByRole("button", { name: "Find picture" })).toBeDisabled();
    fireEvent.submit(form);
    expect(api.pictureSearches()).toEqual([]);
  });

  test("with Web off and an image model, an illustration is drawn from the words and no photo is searched", async () => {
    const api = install();
    renderTitledDocument(dataWithImageModel());
    turnWebOff();
    const form = openWebImageForm();

    expect(
      within(form).getByText("Web search is off, so no web photos will be searched. An AI illustration will be created from your description instead."),
    ).toBeInTheDocument();
    fireEvent.change(subjectField(form), { target: { value: "Lighthouse" } });
    fireEvent.click(within(form).getByRole("button", { name: "Find picture" }));

    await within(form).findByRole("alert");
    expect(api.pictureSearches()).toEqual([]);
    expect(api.everythingSent()).not.toContain("Acme");
  });
});

describe("a typed picture request", () => {
  test.each(["Add a picture.", "Add a picture here", "insert an image into this document"])(
    "%s asks what to show instead of searching for the title",
    async (request) => {
      const api = install();
      renderTitledDocument();

      ask(request);

      const rail = screen.getByRole("region", { name: "Draft assistant activity" });
      expect(await within(rail).findByText(/What should the picture show\?/)).toBeInTheDocument();
      expect(within(rail).getByText(/choose Insert, then Web image/)).toBeInTheDocument();
      expect(api.pictureSearches()).toEqual([]);
      expect(api.everythingSent()).not.toContain("Acme");
      expect(api.outsideHosts()).toEqual([]);
    },
  );

  test.each([
    ["Add a picture of Oz", "Oz"],
    ["Add a picture of the Golden Gate Bridge", "Golden Gate Bridge"],
  ])("%s searches for its own subject only", async (request, subject) => {
    const api = install();
    renderTitledDocument();

    ask(request);

    await waitFor(() => expect(documentBody().querySelector("figure.document-picture")).not.toBeNull());
    expect(api.pictureSearches()).toEqual([{ query: subject, subject: null, limit: 3, web_enabled: true }]);
    expect(api.everythingSent()).not.toContain("Acme");
    expect(api.outsideHosts()).toEqual([]);
  });

  test("with Web off, nothing is searched and the reply says Web can be turned on", async () => {
    const api = install();
    renderTitledDocument();
    turnWebOff();

    ask("Add a picture of a lighthouse");

    const rail = screen.getByRole("region", { name: "Draft assistant activity" });
    expect(
      await within(rail).findByText(
        "No picture of lighthouse was added. Web search is off, so no photos were searched. Turn on Web to search Wikimedia Commons. No image model is turned on to draw an illustration instead.",
      ),
    ).toBeInTheDocument();
    expect(api.pictureSearches()).toEqual([]);
  });

  test("a refusal is called a refusal, with the server's reason", async () => {
    install(() => json({ detail: "Web search is turned off for this workspace. An admin can enable the Web Search connector under Admin → Connections." }, 400));
    renderTitledDocument();

    ask("Add a picture of a lighthouse");

    const rail = screen.getByRole("region", { name: "Draft assistant activity" });
    const reply = await within(rail).findByText(/No picture of lighthouse was added\./);
    expect(reply).toHaveTextContent("The picture search wasn't allowed, so nothing was searched. Web search is turned off for this workspace.");
    expect(reply.textContent).not.toMatch(/could not be reached/i);
  });

  test.each([
    ["the server answers 502", () => json({ detail: "Wikimedia Commons could not be reached." }, 502)],
    ["the request never reaches the API", () => { throw new TypeError("Failed to fetch"); }],
  ])("when %s the search could not be completed, and that is not called a refusal", async (_name, respond) => {
    install(respond as () => Response);
    renderTitledDocument();

    ask("Add a picture of a lighthouse");

    const rail = screen.getByRole("region", { name: "Draft assistant activity" });
    const reply = await within(rail).findByText(/No picture of lighthouse was added\./);
    expect(reply).toHaveTextContent("Wikimedia Commons could not be reached for every picture.");
    expect(reply.textContent).not.toMatch(/refused/i);
  });
});

/** The sample workspace with the Web Search connector switched off, so the
 * person has no Web switch to turn on. */
function dataWithWebSearchOffForWorkspace() {
  return {
    ...sampleData,
    connectors: sampleData.connectors.map((connector) =>
      connector.id === "web" ? { ...connector, tenant_enabled: false } : connector,
    ),
  };
}

describe("when the workspace has web search off", () => {
  test("no picture notice tells the person to turn on Web", async () => {
    const api = install();
    renderTitledDocument(dataWithWebSearchOffForWorkspace());

    const form = openWebImageForm();
    expect(
      within(form).getByText("Web search isn't enabled for this model in your workspace, so web photos can't be searched."),
    ).toBeInTheDocument();
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    ask("Add a picture of a lighthouse");

    const rail = screen.getByRole("region", { name: "Draft assistant activity" });
    const reply = await within(rail).findByText(/No picture of lighthouse was added\./);
    expect(reply).toHaveTextContent(
      "Web search isn't enabled for this model in your workspace, so no photos were searched.",
    );
    expect(document.body.textContent).not.toMatch(/turn on web/i);
    expect(api.pictureSearches()).toEqual([]);
  });
});

describe("the pictures of a newly written draft", () => {
  const THREE_SPOTS = [
    "# Lighthouses",
    "Lighthouses guide ships.",
    "[[Picture: A lighthouse on a rocky shore]]",
    "They are tall.",
    "[[Picture: A lighthouse keeper at work]]",
    "They are bright.",
    "[[Picture: A lighthouse lens up close]]",
  ].join("\n\n");

  function writeDraft() {
    ask("Write a short report about lighthouses with pictures");
  }

  test("a refusal on the first spot ends the searching, and the reply says it was refused", async () => {
    const api = install(() => json({ detail: "Web is off. Nothing was searched." }, 400), THREE_SPOTS);
    render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);

    writeDraft();

    const rail = screen.getByRole("region", { name: "Draft assistant activity" });
    const reply = await within(rail).findByText(/No pictures could be added/);
    expect(reply).toHaveTextContent(
      "The picture search wasn't allowed, so nothing was searched. Web is off. Nothing was searched.",
    );
    expect(reply.textContent).not.toMatch(/could not be reached/i);
    expect(api.pictureSearches()).toHaveLength(1);
    expect(api.outsideHosts()).toEqual([]);
  });

  test("with Web off nothing is searched, and the visible reply says the pictures were left out and why", async () => {
    const api = install(undefined, THREE_SPOTS);
    render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
    turnWebOff();

    writeDraft();

    const rail = screen.getByRole("region", { name: "Draft assistant activity" });
    const reply = await within(rail).findByText(/No pictures could be added/);
    expect(reply).toHaveTextContent(
      "Web search is off, so no photos were searched. Turn on Web to search Wikimedia Commons.",
    );
    expect(api.pictureSearches()).toEqual([]);
  });

  test("an unreachable search for one spot does not stop the next, and the reply says Commons was not reached", async () => {
    let call = 0;
    const api = install(() => {
      call += 1;
      return call === 1 ? json({ detail: "Wikimedia Commons could not be reached." }, 502) : json({ pictures: [{ ...PHOTO, source_url: `${PHOTO.source_url}?${call}` }] });
    }, THREE_SPOTS);
    render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);

    writeDraft();

    const rail = screen.getByRole("region", { name: "Draft assistant activity" });
    const reply = await within(rail).findByText(/Added 2 freely licensed photos\./);
    expect(reply).toHaveTextContent("Wikimedia Commons could not be reached for every picture.");
    expect(reply.textContent).not.toMatch(/refused/i);
    expect(api.pictureSearches()).toHaveLength(3);
    // Each search carried the model's description and the Web switch, nothing else:
    // not the words the request was about, which also name the draft.
    expect(api.pictureSearches()[0]).toEqual({
      query: "A lighthouse on a rocky shore",
      subject: null,
      limit: 3,
      web_enabled: true,
    });
    expect(api.pictureSearches().map((search) => (search as { subject: unknown }).subject)).toEqual([null, null, null]);
  });
});

/* ---------------------------------- decks ---------------------------------- */

const HARBOR_PHOTO = {
  ...PHOTO,
  data_url: "data:image/jpeg;base64,SEFSQk9S",
  alt: "Boston Harbor",
  credit: "Sam Roe · Public domain · Wikimedia Commons",
  source_url: "https://commons.wikimedia.org/wiki/File:Boston_Harbor.jpg",
};

function deckReply(slides: unknown[]) {
  return ["```json", JSON.stringify({ schema: "aperture-deck-v1", title: "Initech Damages Review", slides }), "```"].join("\n");
}

/** Three slides: a cover, a picture slide that describes the photo it wants,
 * and a closing slide. The slide's own words name a client. */
const DESCRIBED_DECK = deckReply([
  { id: "v1", notes: "", layout: "title", title: "Initech Damages Review", subtitle: "Privileged and confidential" },
  {
    id: "v2",
    notes: "",
    layout: "image-caption",
    title: "Initech exposure",
    image: { src: "", alt: "Boston skyline at dusk" },
    caption: "Acme's downtown offices",
  },
  { id: "v3", notes: "", layout: "closing", title: "Next steps", body: "Approve the Initech budget" },
]);

function switchToDeckMode() {
  fireEvent.click(screen.getByRole("button", { name: "Deck" }));
}

function renderDeck(data = sampleData) {
  render(<DocumentAssistantWorkspace data={data} brandName="Aperture Chat" />);
  fireEvent.change(screen.getByLabelText("Document title"), { target: { value: TITLE } });
  switchToDeckMode();
}

function askDeck(request: string) {
  fireEvent.change(screen.getByPlaceholderText("Ask the deck assistant what to build"), { target: { value: request } });
  fireEvent.submit(screen.getByRole("textbox", { name: "Ask the deck assistant" }).closest("form")!);
}

/** A deck with an Image + caption slide whose words name a client, and its
 * picture blade open. */
function openPictureBlade() {
  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Image + caption" }));
  const slideTitle = screen.getByRole("textbox", { name: "Image + caption slide title" });
  slideTitle.textContent = "Initech exposure";
  fireEvent.input(slideTitle);
  fireEvent.blur(slideTitle);
  fireEvent.click(screen.getByRole("button", { name: "Add image" }));
  return screen.getByRole("dialog", { name: "Slide picture" });
}

function descriptionField(blade: HTMLElement) {
  return within(blade).getByRole("textbox", { name: "Picture description" }) as HTMLInputElement;
}

function findWebImages(blade: HTMLElement) {
  return within(blade).getByRole("button", { name: "Find web images" });
}

function speakerNotes() {
  const toggle = screen.getByRole("button", { name: /Speaker notes/ });
  if (!screen.queryByRole("textbox", { name: "Speaker notes" })) fireEvent.click(toggle);
  return screen.getByRole("textbox", { name: "Speaker notes" }) as HTMLTextAreaElement;
}

async function searchFor(blade: HTMLElement, words: string) {
  fireEvent.change(descriptionField(blade), { target: { value: words } });
  fireEvent.click(findWebImages(blade));
  return within(blade).findByRole("group", { name: "Web image results" });
}

describe("the deck picture panel", () => {
  test("the description never starts from the slide's words or the draft's title", () => {
    const api = install();
    renderDeck();

    const blade = openPictureBlade();

    expect(descriptionField(blade)).toHaveValue("");
    expect(findWebImages(blade)).toBeDisabled();
    expect(findWebImages(blade)).toHaveAttribute(
      "data-tooltip",
      "Search Wikimedia Commons for freely licensed photos (requires Web search to be turned on)",
    );
    expect(api.pictureSearches()).toEqual([]);
  });

  test("one letter cannot be searched, two can", () => {
    install();
    renderDeck();
    const blade = openPictureBlade();

    fireEvent.change(descriptionField(blade), { target: { value: " h " } });
    expect(findWebImages(blade)).toBeDisabled();
    fireEvent.keyDown(descriptionField(blade), { key: "Enter" });
    fireEvent.change(descriptionField(blade), { target: { value: "Oz" } });
    expect(findWebImages(blade)).toBeEnabled();
  });

  test("a search goes through the picture route with only the description, and the browser contacts no outside host", async () => {
    const api = install(() => json({ pictures: [PHOTO, HARBOR_PHOTO] }));
    renderDeck();
    const blade = openPictureBlade();

    const results = await searchFor(blade, "  harbor   at dawn ");

    expect(api.pictureSearches()).toEqual([{ query: "harbor at dawn", subject: null, limit: 4, web_enabled: true }]);
    expect(api.outsideHosts()).toEqual([]);
    expect(api.everythingSent()).not.toMatch(/Acme|Initech/);
    // The server's photos, inline, each named by its short title with its credit as the tooltip.
    const choices = within(results).getAllByRole("button");
    expect(choices.map((choice) => choice.getAttribute("aria-label"))).toEqual([
      "Use Lighthouse on a rocky shore",
      "Use Boston Harbor",
    ]);
    expect(choices[1]).toHaveAttribute("data-tooltip", "Sam Roe · Public domain · Wikimedia Commons");
    expect(within(choices[1]).getByRole("presentation", { hidden: true })).toHaveAttribute("src", HARBOR_PHOTO.data_url);
  });

  test("the chosen photo is stored inline with the description as alt text and its credit in the notes", async () => {
    install(() => json({ pictures: [PHOTO, HARBOR_PHOTO] }));
    renderDeck();
    const blade = openPictureBlade();
    const results = await searchFor(blade, "harbor at dawn");

    fireEvent.click(within(results).getByRole("button", { name: "Use Boston Harbor" }));

    expect(screen.getAllByAltText("harbor at dawn").some((image) => image.getAttribute("src") === HARBOR_PHOTO.data_url)).toBe(true);
    expect(within(blade).getByRole("textbox", { name: "Picture alt text" })).toHaveValue("harbor at dawn");
    expect(screen.getAllByText("Photo placed. Its credit is in the slide's notes.").length).toBeGreaterThan(0);
    expect(speakerNotes().value).toBe(
      "Photo credit (Slide picture): Sam Roe · Public domain · Wikimedia Commons · https://commons.wikimedia.org/wiki/File:Boston_Harbor.jpg",
    );
    // The suggested caption is the photo's short title only, and is not the credit.
    expect(screen.getByRole("textbox", { name: "Image + caption slide caption" })).toHaveTextContent(/^Boston Harbor$/);

    // Another photo for the same block replaces the line.
    fireEvent.click(within(results).getByRole("button", { name: "Use Lighthouse on a rocky shore" }));
    expect(speakerNotes().value).toBe(`Photo credit (Slide picture): ${PHOTO.credit} · ${PHOTO.source_url}`);

    // Removing the picture takes its credit away.
    fireEvent.click(within(blade).getByRole("button", { name: "Remove picture" }));
    expect(speakerNotes().value).toBe("");
  });

  test("a photo whose credit would not fit the notes is not placed, and the panel says why", async () => {
    install(() => json({ pictures: [HARBOR_PHOTO] }));
    renderDeck();
    const blade = openPictureBlade();
    fireEvent.change(speakerNotes(), { target: { value: "n".repeat(19_990) } });
    const results = await searchFor(blade, "harbor at dawn");

    fireEvent.click(within(results).getByRole("button", { name: "Use Boston Harbor" }));

    const reason = "The photo was not placed because its credit would not fit in the slide's notes. Shorten the notes, then try again.";
    expect(within(blade).getByRole("alert")).toHaveTextContent(reason);
    expect(within(blade).getByRole("alert")).toHaveClass("deck-blade-error");
    expect(screen.queryByAltText("harbor at dawn")).not.toBeInTheDocument();
    expect(speakerNotes().value).toBe("n".repeat(19_990));
  });

  test("with Web off nothing is sent and the panel says why", () => {
    const api = install();
    renderDeck();
    fireEvent.click(screen.getByRole("button", { name: "Disable web search" }));
    const blade = openPictureBlade();
    fireEvent.change(descriptionField(blade), { target: { value: "harbor at dawn" } });

    fireEvent.click(findWebImages(blade));

    expect(within(blade).getByRole("alert")).toHaveTextContent(
      "Web search is off, so no photos were searched. Turn on Web to search Wikimedia Commons.",
    );
    expect(api.pictureSearches()).toEqual([]);
  });

  test("with web search off for the workspace the panel does not say to turn on Web", () => {
    const api = install();
    renderDeck(dataWithWebSearchOffForWorkspace());
    const blade = openPictureBlade();
    fireEvent.change(descriptionField(blade), { target: { value: "harbor at dawn" } });

    fireEvent.click(findWebImages(blade));

    expect(within(blade).getByRole("alert")).toHaveTextContent(
      "Web search isn't enabled for this model in your workspace, so no photos were searched.",
    );
    expect(within(blade).getByRole("alert").textContent).not.toMatch(/turn on web/i);
    expect(api.pictureSearches()).toEqual([]);
  });

  test("a refusal says nothing was searched and gives the server's reason", async () => {
    install(() => json({ detail: "Web search is turned off for this workspace." }, 400));
    renderDeck();
    const blade = openPictureBlade();
    fireEvent.change(descriptionField(blade), { target: { value: "harbor at dawn" } });
    fireEvent.click(findWebImages(blade));

    const alert = await within(blade).findByRole("alert");
    expect(alert).toHaveTextContent(
      "The picture search wasn't allowed, so nothing was searched. Web search is turned off for this workspace.",
    );
    expect(alert.textContent).not.toMatch(/could not be (completed|reached)/i);
  });

  test.each([
    ["the server answers 502", () => json({ detail: "Wikimedia Commons could not be reached." }, 502), "Wikimedia Commons could not be reached."],
    ["the request never reaches the API", () => { throw new TypeError("Failed to fetch"); }, "Could not reach the API. Check your connection and try again."],
  ])("when %s the search could not be completed, and that is not worded as a refusal", async (_name, respond, cause) => {
    install(respond as () => Response);
    renderDeck();
    const blade = openPictureBlade();
    fireEvent.change(descriptionField(blade), { target: { value: "harbor at dawn" } });
    fireEvent.click(findWebImages(blade));

    const alert = await within(blade).findByRole("alert");
    expect(alert).toHaveTextContent(`Couldn't complete the picture search. ${cause}`);
    expect(alert.textContent).not.toMatch(/refused/i);
  });

  test("no photos found says so and suggests other words", async () => {
    install(() => json({ pictures: [] }));
    renderDeck();
    const blade = openPictureBlade();
    fireEvent.change(descriptionField(blade), { target: { value: "harbor at dawn" } });
    fireEvent.click(findWebImages(blade));

    expect(await within(blade).findByRole("alert")).toHaveTextContent(
      "No freely licensed photos were found for “harbor at dawn”. Try other words.",
    );
  });
});

describe("what the picture panel starts from", () => {
  async function draftDescribedDeck() {
    askDeck("Create a three slide deck about the Initech exposure with photos");
    await screen.findByText("Slide 1 of 3");
    fireEvent.click(screen.getByRole("button", { name: /^Slide 2/ }));
  }

  test("an empty picture block that describes the photo it wants offers that description", async () => {
    install(undefined, DESCRIBED_DECK);
    renderDeck();
    fireEvent.click(screen.getByRole("button", { name: "Disable web search" }));
    await draftDescribedDeck();

    fireEvent.click(await screen.findByRole("button", { name: "Add image" }));

    expect(descriptionField(screen.getByRole("dialog", { name: "Slide picture" }))).toHaveValue("Boston skyline at dusk");
  });

  test("a block that already holds a picture starts empty, not from that picture's alt text", async () => {
    install(() => json({ pictures: [HARBOR_PHOTO] }), DESCRIBED_DECK);
    renderDeck();
    await draftDescribedDeck();

    fireEvent.click(await screen.findByRole("button", { name: "Replace image" }));

    expect(descriptionField(screen.getByRole("dialog", { name: "Slide picture" }))).toHaveValue("");
  });
});

describe("a deck request that asks for pictures", () => {
  test("fills each described picture through the picture route, credits it in the notes, and says how many", async () => {
    const api = install(() => json({ pictures: [HARBOR_PHOTO] }), DESCRIBED_DECK);
    renderDeck();

    askDeck("Create a three slide deck about the Initech exposure with photos");

    await waitFor(() => expect(document.querySelector(`img[src="${HARBOR_PHOTO.data_url}"]`)).toBeTruthy());
    expect(api.pictureSearches()).toEqual([{ query: "Boston skyline at dusk", subject: null, limit: 3, web_enabled: true }]);
    expect(api.outsideHosts()).toEqual([]);
    // No slide text and no title is ever a picture-search word.
    expect(JSON.stringify(api.pictureSearches())).not.toMatch(/Acme|Initech|Privileged|budget/);
    const rail = screen.getByRole("region", { name: "Draft assistant activity" });
    expect(
      await within(rail).findByText(
        "Filled 1 of 1 described slide picture with freely licensed photos from Wikimedia Commons. Each photo's credit is in its slide's notes.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Slide 2/ }));
    await waitFor(() =>
      expect(speakerNotes().value).toBe(`Photo credit (Slide picture): ${HARBOR_PHOTO.credit} · ${HARBOR_PHOTO.source_url}`),
    );
  });

  test("with Web off nothing is searched, and the reply says the placeholders stay empty and why", async () => {
    const api = install(undefined, DESCRIBED_DECK);
    renderDeck();
    fireEvent.click(screen.getByRole("button", { name: "Disable web search" }));

    askDeck("Create a three slide deck about the Initech exposure with photos");

    const rail = screen.getByRole("region", { name: "Draft assistant activity" });
    expect(
      await within(rail).findByText(
        "Web search is off, so no photos were searched. Turn on Web to search Wikimedia Commons. The 1 described slide picture keeps its empty placeholder.",
      ),
    ).toBeInTheDocument();
    expect(api.pictureSearches()).toEqual([]);
    expect(api.outsideHosts()).toEqual([]);
  });

  test("backgrounds are never searched for on the web: with no image model the reply says why none were added", async () => {
    const api = install(() => json({ pictures: [HARBOR_PHOTO] }), DESCRIBED_DECK);
    renderDeck();

    askDeck("Create a three slide deck about the Initech exposure with backgrounds");

    const rail = screen.getByRole("region", { name: "Draft assistant activity" });
    expect(
      await within(rail).findByText(
        "No AI pictures or slide backgrounds were added. No image model is available to your groups. In the Admin console, open Model Access and share one with your group. If none is listed there, ask your service team to turn one on. You can still upload a picture or a background yourself.",
      ),
    ).toBeInTheDocument();
    expect(api.outsideHosts()).toEqual([]);
    expect(api.sent.some((request) => request.url.includes("/api/assets/image-proxy"))).toBe(false);
    expect(JSON.stringify(api.pictureSearches())).not.toMatch(/Acme|Initech|Privileged|budget|Next steps/);
    expect(
      Array.from(document.querySelectorAll<HTMLElement>("[style]")).some((element) => element.style.backgroundImage.includes("data:image")),
    ).toBe(false);
  });

  test("with nothing able to make pictures, no artwork step is claimed and the deck is simply ready", async () => {
    install(undefined, DESCRIBED_DECK);
    renderDeck();
    fireEvent.click(screen.getByRole("button", { name: "Disable web search" }));

    askDeck("Create a three slide deck about the Initech exposure with photos");

    expect(await screen.findByText("3 slides drafted and ready to edit.")).toBeInTheDocument();
    expect(screen.queryByText(/adding slide artwork/i)).not.toBeInTheDocument();
  });

  test("with Web on, the deck says artwork is being added while the photos are searched", async () => {
    let answer: (response: Response) => void = () => undefined;
    install(() => new Promise<Response>((resolve) => { answer = resolve; }), DESCRIBED_DECK);
    renderDeck();

    askDeck("Create a three slide deck about the Initech exposure with photos");

    expect(await screen.findByText('Finding a freely licensed photo for "Boston skyline at dusk"…')).toBeInTheDocument();
    expect(screen.queryByText("3 slides drafted and ready to edit.")).not.toBeInTheDocument();
    await act(async () => answer(json({ pictures: [] })));
    const rail = screen.getByRole("region", { name: "Draft assistant activity" });
    expect(
      await within(rail).findByText(
        "No freely licensed photos on Wikimedia Commons matched the 1 described slide picture. Its placeholder stays empty.",
      ),
    ).toBeInTheDocument();
  });
});
