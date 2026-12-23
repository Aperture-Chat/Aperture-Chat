import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { sampleData } from "../data/sampleData";
import { browserPictures, leaveBrowser } from "../lib/__fixtures__/browserPictures";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";

// A paste from Word: lists arrive as lists, and a picture that could not
// come along is said on screen instead of vanishing.

beforeEach(() => {
  window.localStorage.clear();
  const fetchMock = globalThis.fetch as unknown as { mockImplementation: (implementation: typeof fetch) => void };
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ error: "offline" }), { status: 503 }));
});

afterEach(leaveBrowser);

const body = () => screen.getByRole("textbox", { name: "Document body" });

function pasteAfterText(html: string, files: File[] = []) {
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{ id: "word-paste", title: "Notes", sourceLabel: "transferred chat", createdAt: "9:50 AM", content: "# Notes\n\nPaste after this." }}
    />,
  );
  const text = body().querySelector("p")!.firstChild as Text;
  const caret = document.createRange();
  caret.setStart(text, text.data.length);
  caret.collapse(true);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(caret);
  fireEvent.paste(body(), { clipboardData: { getData: (type: string) => (type === "text/html" ? html : ""), files } });
}

const item = (marker: string, level: number, text: string) =>
  `<p class=MsoListParagraph style='mso-list:l0 level${level} lfo1'><![if !supportLists]><span style='mso-list:Ignore'>${marker}<span>&nbsp;&nbsp;</span></span><![endif]>${text}</p>`;
const picture = `<p class=MsoNormal><![if !vml]><img width=300 height=200 src="file:///C:/Temp/clip_image001.png"><![endif]></p>`;

test("a list copied from Word is a list in the draft", () => {
  pasteAfterText(item("1.", 1, "Scope") + item("a.", 2, "Lease review") + item("2.", 1, "Fees"));
  const items = [...body().querySelectorAll("ol > li")].map((entry) => entry.firstChild?.textContent);
  expect(items).toEqual(["Scope", "Lease review", "Fees"]);
  expect(body().querySelectorAll("ol ol > li")).toHaveLength(1);
});

test("a picture that did not come with the words is said on screen until it is closed", () => {
  pasteAfterText(`<p class=MsoNormal>The site plan.</p>${picture}`);
  expect(body()).toHaveTextContent("The site plan.");
  const said = screen.getByText(/1 picture did not come with them/, { selector: ".draft-notice p" });
  expect(said).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Close this message" }));
  expect(said).not.toBeInTheDocument();
});

test("a picture copied by itself from Word is pasted from the picture beside its HTML", async () => {
  browserPictures({ width: 40, height: 30 });
  const png = new File([Uint8Array.from([137, 80, 78, 71])], "image.png", { type: "image/png" });
  pasteAfterText(picture, [png]);
  await waitFor(() => expect(body().querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/png/));
  expect(screen.queryByText(/could not be pasted/, { selector: ".draft-notice p" })).toBeNull();
});
