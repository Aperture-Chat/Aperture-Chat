import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { sampleData } from "../data/sampleData";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";
import { sampleChartHtml } from "../lib/documentChart";
import { forgetDiagramPictures } from "../lib/documentDiagrams";

// During an AI revision every picture and link goes to the model as a stand-in
// address under /api/drafts/preserved-assets/, and comes back as itself
// afterwards. No server route answers that address, so a stand-in left in
// the document is a broken picture that neither export can carry. These tests
// run a revision the way a person does and answer as a model might: keeping,
// copying, dropping, or making up stand-ins.

const PLACEHOLDER = "/api/drafts/preserved-assets/";

beforeEach(() => {
  forgetDiagramPictures();
  window.localStorage.clear();
  window.localStorage.setItem("aperture-ask-when-unclear-user-admin", "off");
  window.getSelection()?.removeAllRanges();
  const fetchMock = globalThis.fetch as unknown as { mockReset?: () => void };
  fetchMock.mockReset?.();
});

/** The model's answer to a whole-document revision, made from the document
 * it was sent (`sent`). Everything else the page asks for is offline. */
function answerRevisionsWith(reply: (sent: string) => string) {
  const fetchMock = globalThis.fetch as unknown as { mockImplementation: (implementation: typeof fetch) => void };
  fetchMock.mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith("/api/chat/complete")) {
      const payload = JSON.parse(String(init?.body ?? "{}")) as { messages: Array<{ content: string }> };
      const prompt = payload.messages[0]?.content ?? "";
      const sent = (prompt.split("\n\nCurrent document:\n")[1] ?? "").replace(/^## Page 1 — /m, "## ");
      return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: reply(sent) } }], citations: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ error: "offline" }), { status: 503, headers: { "Content-Type": "application/json" } });
  });
}

function openDraft(content: string) {
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{ id: "revision-pictures", title: "Harbor Memo", sourceLabel: "transferred chat", createdAt: "9:30 PM", content }}
    />,
  );
}

function askForRevision(request = "Remove the written page number from the heading only.") {
  const web = screen.queryByRole("button", { name: "Disable web search" });
  if (web) fireEvent.click(web);
  fireEvent.change(screen.getByLabelText("Ask the document assistant"), { target: { value: request } });
  fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));
}

function documentBody() {
  return screen.getByRole("textbox", { name: "Document body" });
}

function pictureAddresses() {
  return Array.from(documentBody().querySelectorAll("img")).map((image) => image.getAttribute("src") ?? "");
}

const HARBOR = "https://pictures.example.test/harbor.jpg";
const LIGHTHOUSE = "https://pictures.example.test/lighthouse.jpg";

const memo = `# Harbor Memo

![Harbor at dawn](${HARBOR} "Harbor at dawn")

## Page 1 — Findings

The harbor findings paragraph stays as written.`;

async function revisionApplied() {
  await waitFor(() => expect(screen.getByText(/Version 2 applied from provider revision/)).toBeInTheDocument());
}

test("a stand-in the model made up never stays in the document as a broken picture", async () => {
  answerRevisionsWith((sent) => `${sent}\n\n![Extra picture](${PLACEHOLDER}image-99 "Extra picture")`);
  openDraft(memo);
  askForRevision();
  await revisionApplied();

  expect(pictureAddresses()).toEqual([HARBOR]);
  expect(documentBody().innerHTML).not.toContain(PLACEHOLDER);
});

test("a link to a stand-in the model made up keeps its words and loses the dead address", async () => {
  answerRevisionsWith((sent) => `${sent}\n\nSee the [harbor plan](${PLACEHOLDER}link-42) for details.`);
  openDraft(memo);
  askForRevision();
  await revisionApplied();

  expect(documentBody().textContent).toContain("See the harbor plan for details.");
  expect(documentBody().innerHTML).not.toContain(PLACEHOLDER);
});

test("a stand-in the model copied comes back as the same picture in both places", async () => {
  answerRevisionsWith((sent) => {
    const picture = sent.match(/!\[[^\]]*\]\([^)]*\)/)?.[0] ?? "";
    return `${sent}\n\n${picture}`;
  });
  openDraft(memo);
  askForRevision();
  await revisionApplied();

  expect(pictureAddresses()).toEqual([HARBOR, HARBOR]);
});

test("a dropped picture is noticed even when a later stand-in starts with the same digits", async () => {
  // The harbor picture is stand-in image-1; the lighthouse is image-10.
  const links = Array.from({ length: 8 }, (_, index) => `[Source ${index + 1}](https://example.test/source-${index + 1})`);
  answerRevisionsWith((sent) => sent.replace(/!\[Harbor at dawn\]\([^)]*\)/, ""));
  openDraft(`# Harbor Memo

![Harbor at dawn](${HARBOR} "Harbor at dawn")

${links.join("\n\n")}

![Lighthouse](${LIGHTHOUSE} "Lighthouse")

## Page 1 — Findings

The harbor findings paragraph stays as written.`);
  askForRevision();

  await waitFor(() => expect(screen.getAllByText(/current document was left unchanged/i).length).toBeGreaterThan(0));
  expect(pictureAddresses()).toEqual([HARBOR, LIGHTHOUSE]);
  expect(screen.queryByText(/Version 2 applied from provider revision/)).not.toBeInTheDocument();
});

test("a picture inside a table cell comes back as the picture, not as text", async () => {
  answerRevisionsWith((sent) => sent);
  openDraft(`# Harbor Memo

| Place | Picture |
| --- | --- |
| Harbor | ![Harbor at dawn](${HARBOR}) |

## Page 1 — Findings

The harbor findings paragraph stays as written.`);
  expect(documentBody().querySelector(`td img[src="${HARBOR}"]`)).toBeInTheDocument();
  askForRevision();
  await revisionApplied();

  expect(documentBody().querySelector(`td img[src="${HARBOR}"]`)).toBeInTheDocument();
  expect(documentBody().textContent).not.toContain(PLACEHOLDER);
});

test("a picture in a sentence comes back in its sentence", async () => {
  answerRevisionsWith((sent) => sent);
  openDraft(`# Harbor Memo

The harbor ![Harbor at dawn](${HARBOR}) at first light.

## Page 1 — Findings

The harbor findings paragraph stays as written.`);
  askForRevision();
  await revisionApplied();

  expect(documentBody().querySelector(`p img[src="${HARBOR}"]`)).toBeInTheDocument();
  expect(documentBody().textContent).not.toContain(PLACEHOLDER);
});

test("a chart in the document comes back as the same chart after a revision", async () => {
  answerRevisionsWith((sent) => sent);
  openDraft(memo);
  const findings = Array.from(documentBody().querySelectorAll("p")).find((paragraph) =>
    paragraph.textContent?.includes("findings paragraph"),
  )!;
  const caret = document.createRange();
  caret.selectNodeContents(findings);
  caret.collapse(false);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(caret);
  fireEvent.click(screen.getByRole("button", { name: "Insert content" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Chart/ }));
  const inserted = documentBody().querySelector(".document-chart-block");
  expect(inserted).toBeInTheDocument();
  const before = inserted!.outerHTML;

  askForRevision();
  await revisionApplied();

  const chart = documentBody().querySelector(".document-chart-block");
  expect(chart?.querySelectorAll(".document-chart-bars span")).toHaveLength(5);
  expect(chart?.outerHTML).toBe(before);
  expect(documentBody().innerHTML).not.toContain(PLACEHOLDER);
});

const findings = `## Page 1 — Findings

The harbor findings paragraph stays as written.`;

test("a linked picture comes back as the same picture with the same link", async () => {
  answerRevisionsWith((sent) => sent);
  openDraft(`# Harbor Memo

[![Harbor at dawn](${HARBOR})](https://example.test/report)

${findings}`);
  expect(documentBody().querySelector(`a[href="https://example.test/report"] img[src="${HARBOR}"]`)).toBeInTheDocument();
  askForRevision();
  await revisionApplied();

  expect(documentBody().querySelector(`a[href="https://example.test/report"] img[src="${HARBOR}"]`)).toBeInTheDocument();
});

test("a chart in a list item or a table cell comes back as the chart", async () => {
  answerRevisionsWith((sent) => sent);
  openDraft(`# Harbor Memo

- Overview item

| Place | Chart |
| --- | --- |
| Harbor | here |

${findings}`);
  documentBody().querySelector("li")!.insertAdjacentHTML("beforeend", sampleChartHtml());
  documentBody().querySelectorAll("td")[1].innerHTML = sampleChartHtml();
  fireEvent.input(documentBody());
  askForRevision();
  await revisionApplied();

  expect(documentBody().querySelectorAll("li .document-chart-block .document-chart-bars > span")).toHaveLength(5);
  expect(documentBody().querySelectorAll("td .document-chart-block .document-chart-bars > span")).toHaveLength(5);
  expect(documentBody().textContent).not.toContain(PLACEHOLDER);
});

test("every picture of a figure with several comes back", async () => {
  answerRevisionsWith((sent) => sent);
  openDraft(`# Harbor Memo

![First](${HARBOR} "Two views")

${findings}`);
  documentBody().querySelector("figure img")!.insertAdjacentHTML("afterend", `<img src="${LIGHTHOUSE}" alt="Second">`);
  fireEvent.input(documentBody());
  expect(pictureAddresses()).toEqual([HARBOR, LIGHTHOUSE]);
  askForRevision();
  await revisionApplied();

  expect(pictureAddresses()).toEqual([HARBOR, LIGHTHOUSE]);
  expect(documentBody().textContent).toContain("Two views");
});

const chartMemo = `# Harbor Memo

${findings}`;

async function reviseChartWith(reply: (sent: string, chart: string) => string) {
  answerRevisionsWith((sent) => {
    const chart = sent.match(/!\[Inserted chart\]\([^)]*\)/)?.[0] ?? "";
    return reply(sent.replace(chart, ""), chart);
  });
  openDraft(chartMemo);
  documentBody().querySelector("p")!.insertAdjacentHTML("afterend", sampleChartHtml());
  fireEvent.input(documentBody());
  askForRevision();
  await revisionApplied();
}

test("a chart the model put inside a link comes back whole, as a block of its own", async () => {
  await reviseChartWith((sent, chart) => `${sent}\n\n[${chart}](https://example.test/source-1)`);

  const charts = documentBody().querySelectorAll(".document-chart-block");
  expect(charts).toHaveLength(1);
  expect(charts[0].querySelectorAll(".document-chart-bars > span")).toHaveLength(5);
  expect(charts[0].closest("a, p")).toBeNull();
});

test("a chart the model put inside a sentence comes back whole, after that paragraph", async () => {
  await reviseChartWith((sent, chart) => `${sent}\n\nBefore ${chart} after.`);

  const chart = documentBody().querySelector(".document-chart-block")!;
  expect(chart.querySelectorAll(".document-chart-bars > span")).toHaveLength(5);
  expect(chart.closest("p")).toBeNull();
  expect(chart.previousElementSibling?.textContent).toMatch(/Before\s+after\./);
});

test("a link the model gave a title still comes back as the link", async () => {
  answerRevisionsWith((sent) => sent.replace(/\[Source\]\(([^)\s]+)\)/, '[Source]($1 "Official Source")'));
  openDraft(`# Harbor Memo

See the [Source](https://example.test/source-1).

${findings}`);
  askForRevision();
  await revisionApplied();

  expect(documentBody().querySelector('a[href="https://example.test/source-1"]')?.textContent).toBe("Source");
  expect(documentBody().textContent).not.toContain(PLACEHOLDER);
});

test("a stand-in the model wrote in capitals or as raw HTML leaves no stray text behind", async () => {
  answerRevisionsWith(
    (sent) =>
      `${sent}\n\n![Invented](/API/Drafts/Preserved-Assets/image-99 "Invented")\n\nAlso <img src="${PLACEHOLDER}image-98"> here and [extra](${PLACEHOLDER}link-99 "Extra").`,
  );
  openDraft(memo);
  askForRevision();
  await revisionApplied();

  expect(pictureAddresses()).toEqual([HARBOR]);
  expect(documentBody().textContent?.toLowerCase()).not.toContain(PLACEHOLDER);
  expect(documentBody().textContent).not.toContain("Invented");
  expect(documentBody().textContent).toMatch(/Also\s+here and extra\./);
});

const plainMemo = `# Harbor Memo

## Page 1 — Findings

The harbor findings paragraph stays as written.`;

/** Puts `html` into the open document after its first paragraph, as typing would. */
function addToDocument(html: string) {
  documentBody().querySelector("p")!.insertAdjacentHTML("afterend", html);
  fireEvent.input(documentBody());
}

test("a linked picture in a frame keeps its link and its caption through a revision", async () => {
  answerRevisionsWith((sent) => sent);
  openDraft(plainMemo);
  addToDocument(
    `<figure class="document-image-figure"><a href="https://example.test/exhibit-1"><img src="${HARBOR}" alt="Harbor"></a><figcaption>Exhibit 1</figcaption></figure>`,
  );
  askForRevision();
  await revisionApplied();

  const link = documentBody().querySelector('figure a[href="https://example.test/exhibit-1"]');
  expect(link?.querySelector(`img[src="${HARBOR}"]`)).toBeTruthy();
  expect(documentBody().querySelector("figure figcaption")?.textContent).toBe("Exhibit 1");
  expect(documentBody().innerHTML).not.toContain(PLACEHOLDER);
});

test("a link holding a picture and bracketed words survives a revision", async () => {
  answerRevisionsWith((sent) => sent);
  openDraft(plainMemo);
  addToDocument(`<p><a href="https://example.test/ref-1"><img src="${HARBOR}" alt="Harbor"> [Ref 1]</a></p>`);
  askForRevision();
  await revisionApplied();

  const link = documentBody().querySelector('a[href="https://example.test/ref-1"]');
  expect(link?.querySelector(`img[src="${HARBOR}"]`)).toBeTruthy();
  expect(link?.textContent).toContain("Ref 1");
});

test("the model is sent, and gives back, nested lists with their numbers and tables with cells in their columns", async () => {
  let seen = "";
  answerRevisionsWith((sent) => (seen = sent));
  openDraft("# Harbor Memo\n\n## Page 1 — Findings\n\nIntro.");
  documentBody().innerHTML =
    "<h1>Harbor Memo</h1><h2>Page 1 — Findings</h2><ol><li>Scope</li><ul><li>Lease review</li></ul><li>Fees<ol><li>Partner</li><li>Associate</li></ol></li></ol>" +
    '<p>Between.</p><ol start="3"><li>Term</li></ol><table class="document-data-table"><tbody><tr><th>Who</th><th>Fee</th></tr><tr><td rowspan="2">Partner</td><td>$500</td></tr><tr><td><p>$550</p><p>rush</p></td></tr></tbody></table>';
  fireEvent.input(documentBody());
  askForRevision();
  await revisionApplied();

  expect(seen).toContain("1. Scope\n   - Lease review\n2. Fees\n   1. Partner\n   2. Associate\n\nBetween.\n\n3. Term");
  expect(seen).toContain("| Partner | $500 |\n|  | $550<br>rush |");
  const lists = Array.from(documentBody().querySelectorAll("ol"));
  expect(lists.map((list) => list.getAttribute("start"))).toEqual([null, null, "3"]);
  expect(documentBody().querySelector("ol > li > ol")?.textContent).toBe("PartnerAssociate");
});
