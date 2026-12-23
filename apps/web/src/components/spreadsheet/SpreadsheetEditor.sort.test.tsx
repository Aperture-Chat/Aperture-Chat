import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { goTo, grid, openEditor } from "./editorHarness";

const LIST = { cells: { A1: { v: "Client" }, B1: { v: "Fee" }, A2: { v: "Cole" }, B2: { v: 300 }, A3: { v: "Acme" }, B3: { v: 100 }, A4: { v: "Beta" }, B4: { v: 200 }, A5: { v: "Total" }, B5: { f: "SUM(B2:B4)" } } };

function openSort() {
  fireEvent.contextMenu(grid(), { clientX: 100, clientY: 60 }); // a cell in row 2
  fireEvent.click(screen.getByRole("menuitem", { name: "Sort A → Z" }));
}
const sort = () => fireEvent.click(screen.getByRole("button", { name: "Sort" }));

describe("sorting part of a list", () => {
  it("sorts the whole list unless told otherwise, so each client keeps their fee", () => {
    const editor = openEditor(LIST);
    goTo("A2:A4");
    openSort();
    expect(screen.getByRole("radio", { name: "Sort the whole list" }).getAttribute("aria-checked")).toBe("true");
    expect((screen.getByRole("textbox", { name: "Range to sort" }) as HTMLInputElement).value).toBe("A1:B4");
    sort();
    expect(editor.typed("A1", "A2", "B2", "A3", "B3", "A4", "B4", "B5")).toEqual(["Client", "Acme", 100, "Beta", 200, "Cole", 300, "=SUM(B2:B4)"]);
  });

  it("sorts one column on its own when asked to", () => {
    const editor = openEditor(LIST);
    goTo("A2:A4");
    openSort();
    fireEvent.click(screen.getByRole("radio", { name: "Only this column" }));
    sort();
    expect(editor.typed("A1", "A2", "B2", "A3", "B3", "A4", "B4")).toEqual(["Client", "Acme", 300, "Beta", 100, "Cole", 200]);
  });

  it("does not ask when nothing would be separated", () => {
    const editor = openEditor(LIST);
    goTo("A2:B4");
    openSort();
    expect(screen.queryByRole("radio", { name: "Sort the whole list" })).toBeNull();
    sort();
    // The first selected row is a client, not the headings.
    expect(editor.typed("A1", "A2", "B2", "A4", "B4")).toEqual(["Client", "Acme", 100, "Cole", 300]);
  });
});
