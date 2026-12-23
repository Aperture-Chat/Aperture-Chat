import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { goTo, grid, nameBox, openEditor, press } from "./editorHarness";

const FEES = { cells: { A1: { v: 10 }, A2: { v: 20 } } };
const cellField = () => within(grid()).getByRole("textbox") as HTMLTextAreaElement;
const barField = () => screen.getByLabelText(/^Contents of/) as HTMLTextAreaElement;
const type = (field: HTMLTextAreaElement, text: string) => fireEvent.change(field, { target: { value: text, selectionStart: text.length } });
const names = () => screen.getByRole("listbox", { name: "Functions" });

describe("help while typing a formula", () => {
  it("shows the function names outside the grid and the formula bar, which cut off what they hold", () => {
    openEditor(FEES);
    goTo("B2");
    press("=");
    type(cellField(), "=SU");
    expect(grid().contains(names())).toBe(false);
    fireEvent.keyDown(cellField(), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.keyDown(cellField(), { key: "Escape" });
    fireEvent.focus(barField());
    type(barField(), "=SU");
    expect(barField().parentElement!.contains(names())).toBe(false);
  });

  it("fills in the name that is clicked and stays in the same cell", async () => {
    openEditor(FEES);
    goTo("B2");
    press("=");
    type(cellField(), "=SU");
    fireEvent.pointerDown(within(names()).getByRole("option", { name: /^SUMIF / }), { clientX: 60, clientY: 40 });
    expect(cellField().value).toBe("=SUMIF(");
    expect(nameBox().value).toBe("B2");
    expect((await screen.findByRole("note")).textContent).toMatch(/^SUMIF\(range/);
  });

  it("fills in the highlighted name with Tab without finishing the cell", () => {
    const editor = openEditor(FEES);
    goTo("B2");
    press("=");
    type(cellField(), "=SU");
    fireEvent.keyDown(cellField(), { key: "ArrowDown" });
    fireEvent.keyDown(cellField(), { key: "Tab" });
    expect(cellField().value).toBe("=SUMIF(");
    expect(nameBox().value).toBe("B2");
    expect(editor.typed("B2")).toEqual([null]);
  });

  it("goes on typing where the reference was put after a cell is clicked", async () => {
    openEditor(FEES);
    goTo("B1");
    press("=");
    type(cellField(), "=SUM()+1");
    cellField().setSelectionRange(5, 5);
    fireEvent.select(cellField());
    fireEvent.pointerDown(grid()); // A1: the test browser gives pointer events no position
    fireEvent.pointerUp(grid());
    await waitFor(() => expect(document.activeElement).toBe(cellField()));
    expect(cellField().value).toBe("=SUM(A1)+1");
    expect(cellField().selectionStart).toBe(7);
    expect(screen.getByRole("note").textContent).toMatch(/^SUM\(/);
  });
});
