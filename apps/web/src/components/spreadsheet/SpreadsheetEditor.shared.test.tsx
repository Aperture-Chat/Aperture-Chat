import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { insertCols, insertRows, setCellInput } from "../../lib/sheet/sheetOps";
import { copyKeys, goTo, grid, nameBox, openEditor, pasteText } from "./editorHarness";
import type { SheetAiAsk } from "./SpreadsheetEditor";

const CLIENTS = { A1: { v: "Client" }, B1: { v: "Balance" }, A2: { v: "Abbott" }, B2: { v: 100 }, A3: { v: "Baker" }, B3: { v: 200 }, A4: { v: "Cole" }, B4: { v: 300 }, A5: { v: "Dunn" }, B5: { v: 400 } };
const openShared = (ask?: SheetAiAsk) => openEditor({ cells: CLIENTS }, ask);

describe("SpreadsheetEditor while a colleague edits the same sheet", () => {
  it("keeps what is being typed on its own row when a colleague inserts one above", () => {
    const shared = openShared();
    goTo("B5");
    fireEvent.keyDown(grid(), { key: "4" });
    fireEvent.change(screen.getByLabelText("Edit B5"), { target: { value: "444", selectionStart: 3 } });
    shared.colleague((workbook) => insertRows(workbook, "s", 2));
    const editor = screen.getByLabelText("Edit B6") as HTMLTextAreaElement;
    expect(editor.value).toBe("444");
    fireEvent.keyDown(editor, { key: "Enter" });
    expect(shared.latest.sheets[0].cells).toMatchObject({ A5: { v: "Cole" }, B5: { v: 300 }, A6: { v: "Dunn" }, B6: { v: 444 } });
  });

  it("re-points a half-written formula and the selection", () => {
    const shared = openShared();
    goTo("C5");
    fireEvent.keyDown(grid(), { key: "=" });
    fireEvent.change(screen.getByLabelText("Edit C5"), { target: { value: "=B5*2", selectionStart: 5 } });
    shared.colleague((workbook) => insertRows(workbook, "s", 1));
    expect((screen.getByLabelText("Edit C6") as HTMLTextAreaElement).value).toBe("=B6*2");
    fireEvent.keyDown(screen.getByLabelText("Edit C6"), { key: "Escape" });
    goTo("A3:B4");
    shared.colleague((workbook) => insertRows(workbook, "s", 1));
    expect(nameBox().value).toBe("A4:B5");
  });

  it("pastes a copied formula in step with a column or row a colleague inserted since", async () => {
    for (const insert of [insertCols, insertRows]) {
      const editor = openEditor({ cells: { A1: { v: 3 }, B1: { f: "A1*2" }, A2: { v: 5 } } });
      goTo("B1");
      const text = await copyKeys("c");
      editor.colleague((workbook) => insert(workbook, "s", 0));
      goTo(insert === insertCols ? "C2" : "B3");
      pasteText(text);
      expect(editor.typed("C2", "B3")).toEqual(insert === insertCols ? ["=B2*2", null] : [null, "=A3*2"]);
      cleanup();
    }
  });

  it("applies an AI proposal on top of what a colleague changed in the meantime", async () => {
    const reply = JSON.stringify({ message: "Done.", ops: [{ op: "set", range: "C2", values: [["Paid"]] }] });
    const shared = openShared(async () => reply);
    fireEvent.click(screen.getByRole("button", { name: "Ask AI about the selection" }));
    fireEvent.change(screen.getByLabelText("AI instruction"), { target: { value: "Mark Abbott paid" } });
    fireEvent.click(screen.getByRole("button", { name: "Run AI instruction" }));
    const accept = await screen.findByRole("button", { name: "Accept AI suggestion" });
    shared.colleague((workbook) => setCellInput(workbook, "s", 4, 1, "444"));
    fireEvent.click(accept);
    await waitFor(() => expect(shared.latest.sheets[0].cells.C2).toMatchObject({ v: "Paid" }));
    expect(shared.latest.sheets[0].cells.B5).toMatchObject({ v: 444 });
  });
});
