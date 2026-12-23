import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { renderMermaidSvg } from "../lib/mermaidRender";
import { DiagramEditorModal } from "./DiagramEditorModal";

vi.mock("../lib/mermaidRender", () => ({ renderMermaidSvg: vi.fn() }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(renderMermaidSvg).mockReset();
});
afterEach(() => vi.useRealTimers());

test("diagram edits cannot be saved until the exact current source passes preview validation", async () => {
  vi.mocked(renderMermaidSvg).mockResolvedValue("<svg></svg>");
  const onSave = vi.fn().mockResolvedValue(true);
  render(<DiagramEditorModal source={"flowchart LR\nA[Start] --> B[End]"} onSave={onSave} onClose={vi.fn()} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  fireEvent.click(screen.getByRole("button", { name: "Source" }));

  // A previous successful preview is not evidence that a new edit parses.
  fireEvent.change(screen.getByLabelText("Diagram source"), { target: { value: "broken diagram" } });
  const save = screen.getByRole("button", { name: "Save diagram" });
  expect(save).toBeDisabled();
  fireEvent.click(save);
  expect(onSave).not.toHaveBeenCalled();
  vi.mocked(renderMermaidSvg).mockResolvedValue(null);
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  expect(save).toBeDisabled();
  expect(screen.getByText(/Couldn't display the diagram/)).toBeInTheDocument();

  vi.mocked(renderMermaidSvg).mockResolvedValue("<svg></svg>");
  fireEvent.change(screen.getByLabelText("Diagram source"), { target: { value: "flowchart LR\nA --> C" } });
  expect(save).toBeDisabled();
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  expect(save).toBeEnabled();
  fireEvent.click(save);
  expect(onSave).toHaveBeenCalledWith("flowchart LR\nA --> C");
});

test("a stale diagram preview cannot validate a newer edit", async () => {
  let resolveFirst!: (svg: string | null) => void;
  vi.mocked(renderMermaidSvg).mockReturnValueOnce(new Promise((resolve) => { resolveFirst = resolve; }));
  render(<DiagramEditorModal source={"flowchart LR\nA --> B"} onSave={vi.fn()} onClose={vi.fn()} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  fireEvent.click(screen.getByRole("button", { name: "Source" }));
  fireEvent.change(screen.getByLabelText("Diagram source"), { target: { value: "broken diagram" } });
  await act(async () => resolveFirst("<svg></svg>"));
  expect(screen.getByRole("button", { name: "Save diagram" })).toBeDisabled();
});


test("diagram editor keeps keyboard focus inside and restores the entry button", () => {
  function EditorHarness() {
    const [open, setOpen] = useState(false);
    return <><button onClick={() => setOpen(true)}>Open diagram</button>{open && <DiagramEditorModal source="flowchart LR\nA --> B" onSave={vi.fn()} onClose={() => setOpen(false)} />}</>;
  }
  render(<EditorHarness />);
  const opener = screen.getByRole("button", { name: "Open diagram" });
  opener.focus();
  fireEvent.click(opener);
  const close = screen.getByRole("button", { name: "Close diagram editor" });
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
  expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "Edit diagram" })).not.toBeInTheDocument();
  expect(opener).toHaveFocus();
});

const TIMELINE = `timeline
    title Napoleon
    section Empire
      1810 : Marries Marie-Louise of Austria
      1811 : Birth of the King of Rome
    section Collapse
      1812 : Invasion of Russia`;

async function settlePreview() {
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
}

test("a timeline opens as a list of its sections, dates, and events that can be renamed and moved", async () => {
  vi.mocked(renderMermaidSvg).mockResolvedValue("<svg></svg>");
  const onSave = vi.fn().mockResolvedValue(true);
  render(<DiagramEditorModal source={TIMELINE} onSave={onSave} onClose={vi.fn()} />);
  await settlePreview();

  expect(screen.getByText(/Rename the title, sections, dates, and events/)).toBeInTheDocument();
  fireEvent.change(screen.getByDisplayValue("Birth of the King of Rome"), { target: { value: "King of Rome born" } });
  expect(screen.getByRole("button", { name: "Move up: 1810" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Move down: 1811" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove: Invasion of Russia" }));
  await settlePreview();

  fireEvent.click(screen.getByRole("button", { name: "Save diagram" }));
  const saved = onSave.mock.calls[0][0] as string;
  expect(saved).toContain("section Collapse\n      1811 : King of Rome born\n      1812");
  expect(saved).not.toContain("Invasion");
});

test("typing keeps the reader's own words while the diagram cleans them", async () => {
  vi.mocked(renderMermaidSvg).mockResolvedValue("<svg></svg>");
  render(<DiagramEditorModal source={TIMELINE} onSave={vi.fn()} onClose={vi.fn()} />);
  const field = screen.getByDisplayValue("Invasion of Russia");
  field.focus();
  fireEvent.change(field, { target: { value: "" } });
  expect(field).toHaveValue("");
  fireEvent.change(field, { target: { value: "Invasion: " } });
  expect(field).toHaveValue("Invasion: ");
  fireEvent.click(screen.getByRole("button", { name: "Source" }));
  expect((screen.getByLabelText("Diagram source") as HTMLTextAreaElement).value).toContain("1812 : Invasion —");
});

test("rows are added where the reader asks", async () => {
  vi.mocked(renderMermaidSvg).mockResolvedValue("<svg></svg>");
  render(<DiagramEditorModal source={TIMELINE} onSave={vi.fn()} onClose={vi.fn()} />);
  fireEvent.click(screen.getAllByRole("button", { name: "Add an event to this date" })[0]);
  expect(screen.getByDisplayValue("New event")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Add section" }));
  expect(screen.getByDisplayValue("New section")).toBeInTheDocument();
});

test("a diagram with no list form opens on its source", async () => {
  vi.mocked(renderMermaidSvg).mockResolvedValue("<svg></svg>");
  render(<DiagramEditorModal source={"erDiagram\n  CUSTOMER ||--o{ ORDER : places"} onSave={vi.fn()} onClose={vi.fn()} />);
  expect(screen.getByLabelText("Diagram source")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Source" })).not.toBeInTheDocument();
  expect(screen.getByText(/edited as text code/)).toBeInTheDocument();
});
