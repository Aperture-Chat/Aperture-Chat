import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { sampleData } from "../data/sampleData";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";

// Something that fails in Drafts is said on screen, where nothing covers it,
// with a reason that fits what happened.

beforeEach(() => {
  window.localStorage.clear();
  const fetchMock = globalThis.fetch as unknown as { mockImplementation: (implementation: typeof fetch) => void };
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ error: "offline" }), { status: 503 }));
});

const renderDraft = () =>
  render(
    <DocumentAssistantWorkspace
      data={sampleData}
      brandName="Aperture Chat"
      initialDraft={{ id: "problems", title: "Notes", sourceLabel: "transferred chat", createdAt: "9:50 AM", content: "# Notes\n\nThe body." }}
    />,
  );

const openFile = (name: string, content: string, type: string) =>
  fireEvent.change(screen.getByLabelText("Open a file in the editor"), { target: { files: [new File([content], name, { type })] } });

test("an export that fails closes the export panel, which would cover the message", async () => {
  renderDraft();
  fireEvent.click(screen.getByRole("button", { name: "Export" }));
  fireEvent.click(await screen.findByRole("button", { name: /^PDF document/ }));

  expect(await screen.findByText(/^Could not export notes\.pdf/, undefined, { timeout: 5000 })).toBeVisible();
  expect(screen.queryByRole("dialog", { name: "Export document" })).not.toBeInTheDocument();
});

test("a damaged Word file is called damaged, and another kind of file is told which kinds open", async () => {
  renderDraft();
  openFile("agreement.docx", "not a Word file", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/^Could not open agreement\.docx\. It may be damaged or empty\./));

  openFile("photo.heic", "x", "image/heic");
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/^Could not open photo\.heic\. Choose a \.docx/));
});
