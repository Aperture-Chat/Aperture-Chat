import { createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";

// A person's own picture goes into a document from a file: chosen from the
// Insert menu or the "/" menu, or dropped on the page. It is kept inside the
// document, where the person was writing, and nothing is sent anywhere for it.

const PNG = "data:image/png;base64,REFXTg==";

/** The browser's picture drawing, which jsdom does not have. */
function drawPictures(readable: boolean) {
  class LoadingImage {
    naturalWidth = 640;
    naturalHeight = 480;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) {
      window.setTimeout(() => (readable ? this.onload : this.onerror)?.(), 0);
    }
  }
  vi.stubGlobal("Image", LoadingImage);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ fillStyle: "", fillRect() {}, drawImage() {} } as unknown as RenderingContext);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(PNG);
}

const page = () => screen.getByRole("textbox", { name: "Document body" });
const picker = () => screen.getByLabelText("Choose a picture for the document");
const file = (name: string, type: string, size = 8) => new File([new Uint8Array(size)], name, { type });
const order = () => Array.from(page().querySelectorAll("p, figure"), (node) => (node.tagName === "FIGURE" ? "picture" : node.textContent)).filter(Boolean);

function open() {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  const editor = page();
  editor.innerHTML = "<p>First paragraph.</p><p>Second paragraph.</p>";
  fireEvent.input(editor);
}

/** Puts the caret at the end of the first paragraph. */
function writeAfterFirst() {
  const text = page().querySelector("p")!.firstChild as Text;
  const caret = document.createRange();
  caret.setStart(text, text.length);
  caret.collapse(true);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(caret);
}

beforeEach(() => {
  window.localStorage.clear();
  window.getSelection()?.removeAllRanges();
  drawPictures(true);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("Insert, then Picture from a file, puts the picture where the person was writing", async () => {
  open();
  writeAfterFirst();
  fireEvent.click(screen.getByRole("button", { name: "Insert content" }));
  const opened = vi.spyOn(picker() as HTMLInputElement, "click");
  fireEvent.click(screen.getByRole("menuitem", { name: "Picture from a file" }));
  expect(opened).toHaveBeenCalledTimes(1);
  // The file window takes the caret away.
  window.getSelection()?.removeAllRanges();
  fireEvent.change(picker(), { target: { files: [file("Site plan.png", "image/png")] } });

  await waitFor(() => expect(order()).toEqual(["First paragraph.", "picture", "Second paragraph."]));
  const image = page().querySelector("figure img")!;
  expect(image).toHaveAttribute("src", PNG);
  expect(image).toHaveAttribute("alt", "Site plan");
  fireEvent.click(screen.getByRole("button", { name: "Undo document edit" }));
  expect(page().querySelector("figure")).toBeNull();
});

test("a picture dropped on the page goes in, instead of replacing the app with the file", async () => {
  open();
  const drop = createEvent.drop(page(), { dataTransfer: { files: [file("Harbor.jpg", "image/jpeg")], types: ["Files"] } });
  fireEvent(page(), drop);
  expect(drop.defaultPrevented).toBe(true);
  await waitFor(() => expect(page().querySelector("figure img")).toHaveAttribute("alt", "Harbor"));
});

test("dropped words are left to the browser", () => {
  open();
  const drop = createEvent.drop(page(), { dataTransfer: { files: [], types: ["text/plain"] } });
  fireEvent(page(), drop);
  expect(drop.defaultPrevented).toBe(false);
});

test.each([
  ["a file that is no picture", file("Lease.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"), /Lease\.docx is not a picture this page can show\. Pictures can be PNG, JPEG, WebP, or GIF\./],
  ["a picture that cannot be opened", file("Broken.png", "image/png", 700_000), /Broken\.png could not be opened, or is too large\. Try a smaller picture\./],
])("%s is refused in words and the page stays as it was", async (_what, chosen, words) => {
  drawPictures(false);
  open();
  fireEvent.drop(page(), { dataTransfer: { files: [chosen], types: ["Files"] } });
  expect(await screen.findByText(words, { selector: ".draft-notice p" })).toBeVisible();
  expect(page().querySelector("figure")).toBeNull();
});
