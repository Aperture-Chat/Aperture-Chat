import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Sheet } from "../../lib/sheet/sheetModel";
import { goTo, grid, openEditor, pasteText, press } from "./editorHarness";

const table = (ref: string, patch = {}) => ({ id: "fees", name: "Fees", ref, accent: 1 as const, tone: "medium" as const, banded: true, totals: false, filterButtons: true, ...patch });
const FEES: Partial<Sheet> = {
  cells: { A1: { v: "Client" }, B1: { v: "Rate" }, A2: { v: "Avery" }, B2: { v: 300 }, A3: { v: "Brook" }, B3: { v: 200 }, D1: { f: "SUM(Fees[Rate])" }, A5: { v: "Reviewed" } },
  tables: [table("A1:B3")],
};

function openTablePanel() {
  fireEvent.contextMenu(grid(), { clientX: 100, clientY: 60 }); // a cell in row 2
  fireEvent.click(screen.getByRole("menuitem", { name: "Format as table…" }));
}

describe("tables in the editor", () => {
  it("renames a column in every formula with its heading, and undoes both at once", () => {
    const editor = openEditor(FEES);
    goTo("B1");
    pasteText("Hourly rate");
    expect(editor.typed("B1", "D1")).toEqual(["Hourly rate", "=SUM(Fees[Hourly rate])"]);
    press("z", { metaKey: true });
    expect(editor.typed("B1", "D1")).toEqual(["Rate", "=SUM(Fees[Rate])"]);
  });

  it("puts new headings above a list that has none, and keeps its first row", () => {
    const editor = openEditor({ cells: { A1: { v: "Avery" }, B1: { v: 300 }, A2: { v: "Brook" }, B2: { v: 200 } } });
    goTo("A1:B2");
    openTablePanel();
    const header = screen.getByRole("checkbox", { name: /header row/ }) as HTMLInputElement;
    if (header.checked) fireEvent.click(header);
    fireEvent.click(screen.getByRole("button", { name: "Create table" }));
    expect(editor.typed("A1", "B1", "A2", "B2", "A3")).toEqual(["Column1", "Column2", "Avery", 300, "Brook"]);
    expect(editor.sheet().tables).toMatchObject([{ ref: "A1:B3" }]);
  });

  it("adds a totals row without writing over what is under the table", () => {
    const editor = openEditor({ ...FEES, cells: { ...FEES.cells, A4: { v: "Prepared by Dunn" } } });
    goTo("A2");
    openTablePanel();
    fireEvent.click(screen.getByRole("checkbox", { name: "Totals row" }));
    expect(editor.typed("A4", "B4", "A5", "A6")).toEqual(["Total", "=SUBTOTAL(109,B2:B3)", "Prepared by Dunn", "Reviewed"]);
    expect(editor.sheet().tables).toMatchObject([{ ref: "A1:B4", totals: true }]);
  });

  it("follows a table's new name, and never points formulas at another table while it is typed", () => {
    const editor = openEditor({ ...FEES, cells: { ...FEES.cells, F1: { v: "Rate" }, F2: { v: 1 }, D2: { f: "SUM(Bill[Rate])" } }, tables: [table("A1:B3"), table("F1:F2", { id: "bill", name: "Bill" })] });
    goTo("A2");
    openTablePanel();
    const name = screen.getByRole("textbox", { name: /Table name/ });
    for (const value of ["Bil", "Bill", "Billing"]) fireEvent.change(name, { target: { value } });
    expect(editor.typed("D1", "D2")).toEqual(["=SUM(Billing[Rate])", "=SUM(Bill[Rate])"]);
    expect(editor.sheet().tables!.map((item) => item.name).sort()).toEqual(["Bill", "Billing"]);
  });
});
