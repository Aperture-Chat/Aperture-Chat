import { describe, expect, it } from "vitest";
import { copyKeys, goTo, openEditor, pasteText, press } from "./editorHarness";

const MONEY = { format: "$#,##0.00" };
const FEES = { cells: { A1: { v: 1200, s: MONEY }, A2: { v: 300, s: MONEY }, B1: { f: "A1*2", s: MONEY }, B2: { f: "A2*2", s: MONEY } } };

describe("SpreadsheetEditor copy and paste of formatted cells", () => {
  it("pastes a formula as a formula, though the cell shows a formatted amount", async () => {
    const editor = openEditor(FEES);
    goTo("B1:B2");
    const text = await copyKeys("c");
    expect(text).toBe("$2,400.00\r\n$600.00");
    goTo("C1");
    // The browser hands the text back with its own line endings.
    pasteText("$2,400.00\n$600.00\n");
    expect(editor.typed("C1", "C2")).toEqual(["=B1*2", "=B2*2"]);
    expect(editor.sheet().cells.C1.s).toEqual(MONEY);
  });

  it("moves what was cut instead of leaving it behind", async () => {
    const editor = openEditor(FEES);
    goTo("B1:B2");
    const text = await copyKeys("x");
    goTo("D4");
    pasteText(text);
    expect(editor.typed("B1", "B2", "D4", "D5")).toEqual([null, null, "=A1*2", "=A2*2"]);
    press("z", { metaKey: true });
    expect(editor.typed("B1", "B2", "D4", "D5")).toEqual(["=A1*2", "=A2*2", null, null]);
  });

  it("pastes text copied somewhere else after a copy here", async () => {
    const editor = openEditor(FEES);
    goTo("B1");
    await copyKeys("c");
    goTo("C1");
    pasteText("$2,500.00");
    expect(editor.typed("C1")).toEqual([2500]);
  });
});

describe("AutoSum and names", () => {
  it("does not overwrite the filled cell under the selection", () => {
    const editor = openEditor({ cells: { A1: { v: 1 }, A2: { v: 2 }, A3: { v: "Reviewed by Dunn" } } });
    goTo("A1:A2");
    press("=", { altKey: true });
    expect(editor.typed("A3", "A4")).toEqual(["Reviewed by Dunn", "=SUM(A1:A2)"]);
    expect(editor.notices.at(-1)).toMatch(/A4/);
  });

  it("names a range on a sheet whose own name needs quotes", () => {
    const editor = openEditor({ name: "Fees-2026", cells: { A1: { v: 1 } } });
    goTo("A1:A2");
    goTo("Retainers");
    expect(editor.latest.names).toEqual([{ name: "Retainers", ref: "'Fees-2026'!$A$1:$A$2" }]);
  });
});
