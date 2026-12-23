import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { copyKeys, goTo, grid, nameBox, openEditor, pasteText, press } from "./editorHarness";

/** Two clients' fees; the filter shows Abbott only, so Baker's rows 3 and 5 are out of sight. */
const FEES = {
  cells: { A1: { v: "Client" }, B1: { v: "Fee" }, A2: { v: "Abbott" }, B2: { v: 100 }, A3: { v: "Baker" }, B3: { v: 250 }, A4: { v: "Abbott" }, B4: { v: 40 }, A5: { v: "Baker" }, B5: { v: 7 }, A6: { v: "Abbott" }, B6: { v: 1 } },
  filter: { ref: "A1:B6", criteria: { A: { values: ["Abbott"] } } },
};
const status = () => screen.getByLabelText("Spreadsheet status").textContent;
const contextMenu = (name: RegExp | string) => {
  fireEvent.contextMenu(grid(), { clientX: 100, clientY: 60 }); // a cell in row 2
  fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name }));
};

describe("SpreadsheetEditor on a filtered list", () => {
  it("copies only the rows on screen", async () => {
    const editor = openEditor(FEES);
    goTo("A1:B6");
    expect(await copyKeys("c")).toBe("Client\tFee\r\nAbbott\t100\r\nAbbott\t40\r\nAbbott\t1");
    goTo("D10");
    pasteText("Client\tFee\r\nAbbott\t100\r\nAbbott\t40\r\nAbbott\t1");
    expect(editor.typed("D10", "D11", "D12", "D13", "D14", "E12")).toEqual(["Client", "Abbott", "Abbott", "Abbott", null, 40]);
  });

  it("has nothing to copy when every selected row is hidden", async () => {
    const editor = openEditor(FEES);
    goTo("A3:B3");
    expect(await copyKeys("c")).toBe("");
    expect(editor.notices.at(-1)).toMatch(/hides every row/i);
  });

  it("does not cut across hidden rows, and says what to do instead", async () => {
    const editor = openEditor(FEES);
    goTo("A2:B6");
    expect(await copyKeys("x")).toBe("");
    expect(editor.notices.at(-1)).toMatch(/Hidden rows sit within your selection.*Copy.*clear the filter/i);
    goTo("A2:B2");
    expect(await copyKeys("x")).toBe("Abbott\t100");
  });

  it("clears, formats, and fills only the rows on screen", () => {
    const editor = openEditor(FEES);
    goTo("B2:B6");
    press("b", { metaKey: true });
    expect(["B2", "B3", "B4", "B5"].map((at) => editor.sheet().cells[at].s?.bold ?? false)).toEqual([true, false, true, false]);
    press("d", { metaKey: true });
    expect(editor.typed("B2", "B3", "B4", "B5", "B6")).toEqual([100, 250, 100, 7, 100]);
    press("Delete");
    expect(editor.typed("B2", "B3", "B4", "B5", "B6")).toEqual([null, 250, null, 7, null]);
  });

  it("deletes only the rows on screen and says how many were kept", () => {
    const editor = openEditor(FEES);
    goTo("A2:B6");
    contextMenu(/Delete row/);
    expect(editor.typed("A1", "A2", "A3", "A4")).toEqual(["Client", "Baker", "Baker", null]);
    expect(editor.notices.at(-1)).toMatch(/Deleted 3 rows.*2 rows hidden by the filter were kept/);
  });

  it("totals only the rows on screen in the status bar", () => {
    openEditor(FEES);
    goTo("B2:B6");
    expect(status()).toContain("Sum 141");
    expect(status()).toContain("Count 3");
  });

  it("walks past hidden rows inside a selection", () => {
    openEditor(FEES);
    goTo("A2:B4");
    press("Enter");
    fireEvent.keyDown(grid(), { key: "x" });
    expect(screen.getByLabelText("Edit A4")).toBeTruthy();
    fireEvent.keyDown(screen.getByLabelText("Edit A4"), { key: "Escape" });
    press("Tab");
    press("Tab");
    fireEvent.keyDown(grid(), { key: "x" });
    expect(screen.getByLabelText("Edit A2")).toBeTruthy();
  });

  it("does not merge cells over hidden rows", () => {
    const editor = openEditor(FEES);
    goTo("A2:B4");
    fireEvent.click(screen.getByRole("button", { name: /Merge/ }));
    expect(editor.typed("A3", "B3")).toEqual(["Baker", 250]);
    expect(editor.notices.at(-1)).toMatch(/hidden by the filter/);
  });

  it("adds up only what is on screen with AutoSum, as Excel does", () => {
    const editor = openEditor(FEES);
    goTo("B2:B6");
    press("=", { altKey: true });
    expect(editor.typed("B7")).toEqual(["=SUBTOTAL(9,B2:B6)"]);
  });
});

describe("filter buttons on two tables in the same columns", () => {
  const table = (id: string, ref: string) => ({ id, name: `Table_${id}`, ref, filterButtons: true, banded: true });
  const STACKED = {
    cells: { A1: { v: "Client" }, B1: { v: "Fee" }, A2: { v: "Zed" }, B2: { v: 1 }, A3: { v: "Abbott" }, B3: { v: 2 }, A6: { v: "Matter" }, B6: { v: "Hours" }, A7: { v: "Will" }, B7: { v: 9 }, A8: { v: "Deed" }, B8: { v: 4 }, A9: { v: "Total" }, B9: { v: 13 } },
    tables: [table("top", "A1:B3"), { ...table("low", "A6:B9"), totals: true }],
  };
  const openFilter = (cell: string) => {
    fireEvent.click(grid().querySelector(`[data-cell='${cell}'] .sheet-filter-button`)!);
    return screen.getByRole("dialog", { name: /^Filter/ });
  };

  it("sorts the table whose button was pressed, and leaves its totals row at the bottom", () => {
    const editor = openEditor(STACKED);
    fireEvent.click(within(openFilter("A6")).getByRole("button", { name: /Sort A/ }));
    expect(editor.typed("A2", "A3")).toEqual(["Zed", "Abbott"]);
    expect(editor.typed("A7", "A8", "A9", "B7")).toEqual(["Deed", "Will", "Total", 4]);
  });

  it("filters that table, and says so when it takes over from the other one", () => {
    const editor = openEditor(STACKED);
    const pick = (cell: string, name: string) => {
      const menu = openFilter(cell);
      fireEvent.click(within(menu).getByRole("checkbox", { name: new RegExp(name) }));
      fireEvent.click(within(menu).getByRole("button", { name: "Apply" }));
    };
    pick("A6", "Will");
    expect(editor.sheet().filter).toEqual({ ref: "A6:B8", criteria: { A: { values: ["Deed"] } } });
    pick("A1", "Zed");
    expect(editor.sheet().filter).toEqual({ ref: "A1:B3", criteria: { A: { values: ["Abbott"] } } });
    expect(editor.notices.at(-1)).toMatch(/one list .* at a time.*A6:B8/i);
    expect(nameBox().value).toBe("A1");
  });
});
