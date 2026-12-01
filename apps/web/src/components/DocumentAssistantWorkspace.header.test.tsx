import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { sampleData } from "../data/sampleData";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";

// The version label is the first thing to shorten when the editor pane is
// narrow, so its full text must always be there to read.

beforeEach(() => {
  window.localStorage.clear();
});

function versionLabel() {
  const label = document.querySelector<HTMLElement>(".document-version-label")!;
  return { tooltip: label.getAttribute("data-tooltip"), text: label.querySelector(".document-version-text")!.textContent };
}

test("the version label carries its full text as a tooltip, edits suffix included", async () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);

  const saved = versionLabel();
  expect(saved.text).toMatch(/^Version/);
  expect(saved.tooltip).toBe(saved.text);

  const editor = screen.getByRole("textbox", { name: "Document body" });
  editor.innerHTML = "<p>A new paragraph that has not been saved.</p>";
  fireEvent.input(editor);

  await waitFor(() => expect(versionLabel().text).toMatch(/ \+ unsaved edits$/));
  expect(versionLabel().tooltip).toBe(versionLabel().text);
});
