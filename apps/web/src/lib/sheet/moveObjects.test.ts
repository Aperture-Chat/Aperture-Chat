import { describe, expect, it } from "vitest";
import { parseRangeRef } from "./address";
import { copyBlock, pasteBlock } from "./clipboard";
import { type Sheet, type Workbook, parseWorkbook } from "./sheetModel";
import { setCellInput } from "./sheetOps";

const range = (ref: string) => parseRangeRef(ref)!;

function fees(): Workbook {
  const parsed = parseWorkbook({
    names: [{ name: "Fees", ref: "Data!$B$1:$B$3" }, { name: "Elsewhere", ref: "Data!$A$1:$B$3" }],
    sheets: [
      {
        id: "d",
        name: "Data",
        cells: { A1: { v: "Client" }, B1: { v: "Fee" }, A2: { v: "Abbott" }, B2: { v: 100 }, A3: { v: "Baker" }, B3: { v: 250 }, B4: { v: "Note" }, H1: { v: "Old" } },
        merges: ["B4:C4", "H1:I1"],
        charts: [{ id: "c1", type: "column", source: "B1:B3", seriesBy: "columns", legend: "none", at: "B2", w: 320, h: 200 }],
        conditional: [{ id: "r1", ref: "B2:B3", type: "formula", formula: "B2>200", style: { bold: true } }],
        validations: [{ id: "v1", ref: "B2:B3", kind: "decimal", op: "gte", value: "0" }],
      },
      { id: "o", name: "Other sheet", cells: { A1: { f: "SUM(Data!B2:B3)" } }, pivots: [{ id: "p1", name: "Pivot1", source: "Data!B1:B3", at: "D1", rows: ["Fee"], columns: [], values: [], filters: [] }] },
    ],
  });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.workbook;
}

function cut(workbook: Workbook, from: string, sheetId: string, to: string): Workbook {
  return pasteBlock(workbook, sheetId, range(to), copyBlock(workbook.sheets[0], range(from), true)).workbook;
}

describe("cutting and pasting cells takes along what is built on them", () => {
  it("on the same sheet: names, chart and pivot sources, merges, and rules", () => {
    const moved = cut(fees(), "B1:C4", "d", "E1");
    const data = moved.sheets[0];
    expect(moved.names).toEqual([{ name: "Fees", ref: "Data!E1:E3" }, { name: "Elsewhere", ref: "Data!A1:B3" }]);
    expect(data.charts).toMatchObject([{ source: "E1:E3", at: "B2" }]);
    expect(data.merges).toEqual(["E4:F4", "H1:I1"]);
    expect(data.conditional).toMatchObject([{ ref: "E2:E3", formula: "E2>200" }]);
    expect(data.validations).toMatchObject([{ ref: "E2:E3" }]);
    expect(moved.sheets[1].cells.A1).toEqual({ f: "SUM(Data!E2:E3)" });
    expect(moved.sheets[1].pivots).toMatchObject([{ source: "Data!E1:E3", at: "D1" }]);
  });

  it("onto another sheet, where references gain that sheet's name", () => {
    const moved = cut(fees(), "B1:C4", "o", "B10");
    const [data, other] = moved.sheets as [Sheet, Sheet];
    expect(moved.names![0]).toEqual({ name: "Fees", ref: "'Other sheet'!B10:B12" });
    expect(data.charts).toMatchObject([{ source: "'Other sheet'!B10:B12" }]);
    expect(data.merges).toEqual(["H1:I1"]);
    expect([data.conditional, data.validations]).toEqual([undefined, undefined]);
    expect(other.merges).toEqual(["B13:C13"]);
    expect(other.conditional).toMatchObject([{ ref: "B11:B12", formula: "B11>200" }]);
    expect(other.validations).toMatchObject([{ ref: "B11:B12" }]);
    expect(other.pivots).toMatchObject([{ source: "B10:B12" }]);
  });

  it("splits merged cells it lands on, so nothing pasted is out of sight", () => {
    const moved = cut(fees(), "A1:B1", "d", "H1").sheets[0];
    expect(moved.merges).toEqual(["B4:C4"]);
    expect([moved.cells.H1, moved.cells.I1]).toEqual([{ v: "Client" }, { v: "Fee" }]);
  });

  it("moves a whole table with its filter, and leaves it when only part of it moves", () => {
    const parsed = parseWorkbook({ sheets: [{ id: "d", name: "Data", cells: { A1: { v: "Client" }, A2: { v: "Abbott" }, B1: { v: "Fee" }, B2: { v: 1 } }, tables: [{ id: "t", name: "T", ref: "A1:B2" }], filter: { ref: "A1:B2", criteria: { B: { values: ["1"] } } } }] });
    if (!parsed.ok) throw new Error(parsed.error);
    const whole = cut(parsed.workbook, "A1:B2", "d", "D5").sheets[0];
    expect([whole.tables![0].ref, whole.filter]).toEqual(["D5:E6", { ref: "D5:E6", criteria: { E: { values: ["1"] } } }]);
    const part = cut(parsed.workbook, "B1:B2", "d", "D5").sheets[0];
    expect([part.tables![0].ref, part.filter!.ref]).toEqual(["A1:B2", "A1:B2"]);
  });

  it("moves a block one step over onto its own old place", () => {
    const moved = cut(fees(), "B1:C4", "d", "C1").sheets[0];
    expect([moved.merges, moved.conditional![0].ref]).toEqual([["C4:D4", "H1:I1"], "C2:C3"]);
  });

  it("leaves a table where it was when it would land on another one", () => {
    const table = (id: string, ref: string) => ({ id, name: id.toUpperCase(), ref });
    const cells = { A1: { v: "Client" }, A2: { v: "Abbott" }, D1: { v: "Vendor" }, D2: { v: "Yak" } };
    const parsed = parseWorkbook({ sheets: [{ id: "d", name: "Data", cells, tables: [table("t", "A1:B2"), table("u", "D1:E2")] }, { id: "o", name: "Other", cells: {}, tables: [table("w", "A1:B2")] }] });
    if (!parsed.ok) throw new Error(parsed.error);
    const refs = (workbook: Workbook) => workbook.sheets.map((sheet) => sheet.tables?.map((item) => item.ref));
    expect(refs(cut(parsed.workbook, "A1:B2", "d", "D2"))).toEqual([["A1:B2", "D1:E2"], ["A1:B2"]]);
    expect(refs(cut(parsed.workbook, "A1:B2", "o", "B2"))).toEqual([["A1:B2", "D1:E2"], ["A1:B2"]]);
    expect(refs(cut(parsed.workbook, "A1:E2", "d", "B1"))).toEqual([["B1:C2", "E1:F2"], ["A1:B2"]]);
    expect(refs(cut(parsed.workbook, "A1:B2", "o", "D1"))).toEqual([["D1:E2"], ["A1:B2", "D1:E2"]]);
  });

  it("gives what arrives on another sheet an id of its own there, and leaves other sheets' filters alone", () => {
    const rule = { id: "r1", ref: "A2:A3", type: "bar", color: "#087d8b" };
    const filter = { ref: "A1:A3", criteria: { A: { values: ["x"] } } };
    const cells = { A1: { v: "Head" }, A2: { v: "x" } };
    const parsed = parseWorkbook({ sheets: [{ id: "d", name: "Data", cells, conditional: [rule], filter }, { id: "o", name: "Other", cells: {}, conditional: [{ ...rule, ref: "H1:H2" }] }, { id: "e", name: "Else", cells, filter }] });
    if (!parsed.ok) throw new Error(parsed.error);
    const [data, other, third] = cut(parsed.workbook, "A1:A3", "o", "C1").sheets;
    expect(other.conditional!.map((item) => [item.id, item.ref])).toEqual([["r1", "H1:H2"], [expect.not.stringMatching(/^r1$/), "C2:C3"]]);
    expect([data.filter, other.filter!.ref, third.filter]).toEqual([undefined, "C1:C3", filter]);
  });

  it("moves what the cells hold now, when they changed after the cut", () => {
    const workbook = fees();
    const block = copyBlock(workbook.sheets[0], range("B2"), true);
    const edited = setCellInput(workbook, "d", 1, 1, "175");
    expect(pasteBlock(edited, "d", range("E2"), block).workbook.sheets[0].cells).toMatchObject({ E2: { v: 175 } });
  });
});
