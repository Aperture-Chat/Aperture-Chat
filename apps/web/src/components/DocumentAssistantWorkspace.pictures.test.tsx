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

  test("the field starts from the highlighted text, and the picture lands after it", async () => {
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
    expect(html.indexOf("harbor light")).toBeLessThan(html.indexOf("<figure"));
    expect(html.indexOf("<figure")).toBeLessThan(html.indexOf("is described below"));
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
      within(screen.getByRole("listbox", { name: "Insert block" })).getAllByRole("option").map((option) => option.textContent),
    ).toEqual(["Image from the web"]);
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
      within(form).getByText("Web is off, so no photo can be searched for. Turn on Web to search Wikimedia Commons."),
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
      within(form).getByText("Web is off, so no photo is searched for. An illustration is drawn from these words instead."),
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
        "No picture of lighthouse was added. Web is off, so no photos were searched for. Turn on Web to search Wikimedia Commons. No image model is turned on to draw an illustration instead.",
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
    expect(reply).toHaveTextContent("The picture search was refused, so nothing was searched. Web search is turned off for this workspace.");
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
      within(form).getByText("Web search is turned off for this model by your workspace, so no photo can be searched for."),
    ).toBeInTheDocument();
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    ask("Add a picture of a lighthouse");

    const rail = screen.getByRole("region", { name: "Draft assistant activity" });
    const reply = await within(rail).findByText(/No picture of lighthouse was added\./);
    expect(reply).toHaveTextContent(
      "Web search is turned off for this model by your workspace, so no photos were searched for.",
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
      "The picture search was refused, so nothing was searched. Web is off. Nothing was searched.",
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
      "Web is off, so no photos were searched for. Turn on Web to search Wikimedia Commons.",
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
    // Each search carried the model's description and the Web switch, nothing else.
    expect(api.pictureSearches()[0]).toMatchObject({ query: "A lighthouse on a rocky shore", web_enabled: true });
  });
});
