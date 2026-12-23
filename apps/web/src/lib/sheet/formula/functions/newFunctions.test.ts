import { describe, expect, it } from "vitest";
import { computeWorkbook } from "../../recalc";
import { prepareFormula } from "../../xlsx/formulaText";
import { calc, type CellInputs, recalculate, workbookOf } from "./testWorkbook";

const column = (letter: string, values: (string | number)[], from = 1): CellInputs => Object.fromEntries(values.map((value, index) => [`${letter}${from + index}`, value]));

describe("PERCENTRANK", () => {
  const inclusive = column("A", [13, 12, 11, 8, 4, 3, 2, 1, 1, 1]);
  const exclusive = column("A", [1, 2, 3, 6, 6, 6, 7, 8, 9]);

  it("gives Microsoft's documented results", () => {
    expect(["2", "4", "8", "5"].map((x) => calc(`=PERCENTRANK(A1:A10,${x})`, inclusive))).toEqual([0.333, 0.555, 0.666, 0.583]);
    expect(calc("=PERCENTRANK(A1:A10,5,5)", inclusive)).toBe(calc("=PERCENTRANK.INC(A1:A10,5,5)", inclusive));
    expect(["7", "5.43", "5.43,1"].map((x) => calc(`=PERCENTRANK.EXC(A1:A9,${x})`, exclusive))).toEqual([0.7, 0.381, 0.3]);
  });

  it("leaves the ends off the exclusive scale and refuses values outside the data", () => {
    expect([calc("=PERCENTRANK.EXC(A1:A9,1)", exclusive), calc("=PERCENTRANK.EXC(A1:A9,9)", exclusive)]).toEqual([0.1, 0.9]);
    expect([calc("=PERCENTRANK.EXC(A1:A9,10)", exclusive), calc("=PERCENTRANK.EXC(A1:A9,2,0)", exclusive)]).toEqual(["#N/A", "#NUM!"]);
  });
});

describe("TREND", () => {
  const costs = [133890, 135000, 135790, 137300, 138130, 139100, 139900, 141120, 141890, 143230, 144000, 145290];
  const cells = { ...column("A", costs.map((_, index) => index + 1)), ...column("B", costs), ...column("A", [13, 14, 15, 16, 17], 14) };
  const rounded = (result: unknown) => (result as number[][]).map((row) => row.map(Math.round));

  it("gives Microsoft's documented results", () => {
    expect(rounded(calc("=TREND(B1:B12,A1:A12)", cells)).flat().slice(0, 3)).toEqual([133953, 134972, 135990]);
    expect(rounded(calc("=TREND(B1:B12,A1:A12,A14:A18)", cells))).toEqual([[146172], [147190], [148208], [149226], [150244]]);
    expect(calc("=TREND(B1:B12,,13)", cells)).toBeCloseTo(146171.5152, 4);
    expect([calc("=TREND({3,5,7},,4)"), calc("=TREND({1,2;3,4},,5)")]).toEqual([9, 5]);
  });

  it("goes through zero when asked to", () => {
    expect(calc("=TREND({2;4;7},{1;2;3},4,FALSE)")).toBeCloseTo((4 * 31) / 14, 12);
  });

  it("fits several columns, or several rows, at once", () => {
    // y = 5 + 2a - 3b, exactly
    const plane = { ...column("A", [1, 2, 3, 4, 5]), ...column("B", [2, 1, 4, 3, 7]), ...column("C", [1, 6, -1, 4, -6]) };
    const down = calc("=TREND(C1:C5,A1:B5,{10,1;0,0})", plane) as number[][];
    expect(down.map((row) => Number(row[0].toFixed(9)))).toEqual([22, 5]);
    const across = calc("=TREND({1,6,-1,4,-6},{1,2,3,4,5;2,1,4,3,7},{10,0;1,0})") as number[][];
    expect(across.map((row) => row.map((item) => Number(item.toFixed(9))))).toEqual([[22, 5]]);
  });

  it("copes with a column that says nothing new, and refuses what does not fit", () => {
    expect(calc("=TREND({1;2;3},{1,2;2,4;3,6},{4,8})")).toBeCloseTo(4, 9);
    expect(calc("=TREND({1;2;3},{5;5;5},9)")).toBeCloseTo(2, 9);
    expect(calc("=TREND({1;2;3},{0.1,0.3;0.2,0.6;0.7,2.1},{0.2,0.6})")).toBeCloseTo(calc("=TREND({1;2;3},{0.1;0.2;0.7},0.2)") as number, 9);
    expect(calc("=TREND({1;2;3},{1;2},9)")).toBe("#REF!");
    expect(calc("=TREND({1,2,3},{1,2},9)")).toBe("#REF!");
    expect(calc("=TREND({1;2;3},{1,2;2,1;3,5},9)")).toBe("#REF!");
    expect(calc("=TREND(A1:A3,{1;2;3},9)", { A1: 1, A2: "x", A3: 3 })).toBe("#VALUE!");
  });
});

describe("AGGREGATE", () => {
  const cells = { ...column("A", ["=1/0", 72, 30, "=SQRT(-1)", 31, 96, 32, 81, 33, 53, 34]), ...column("B", [82, 65, 95, 63, 53, 71, 55, 83, 100, 91, 89]) };

  it("gives Microsoft's documented results", () => {
    expect(calc("=AGGREGATE(4,6,A1:A11)", cells)).toBe(96);
    expect(calc("=AGGREGATE(14,6,A1:A11,3)", cells)).toBe(72);
    expect(calc("=AGGREGATE(15,6,A1:A11)", cells)).toBe("#VALUE!");
    expect(calc("=AGGREGATE(12,6,A1:A11,B1:B11)", cells)).toBe(68);
    expect(calc("=AGGREGATE(9,4,A1:A11)", cells)).toBe("#DIV/0!");
  });

  it("skips the errors of a condition written into the list", () => {
    expect(calc('=AGGREGATE(15,6,A1:A4/(B1:B4="x"),1)', { ...column("A", [9, 7, 3, 5]), ...column("B", ["x", "x", "y", "x"]) })).toBe(5);
  });

  it("leaves nested subtotals out only when told to", () => {
    const nested = { A1: 10, A2: 20, A3: "=SUBTOTAL(9,A1:A2)", A4: 5 };
    expect(["0", "", "3", "4", "6"].map((option) => calc(`=AGGREGATE(9,${option},A1:A4)`, nested))).toEqual([35, 35, 35, 65, 65]);
  });

  it("leaves out hidden and filtered rows with options 1, 3, 5, and 7", () => {
    const workbook = workbookOf({ S: { A1: "Fee", A2: 1, A3: 2, A4: 4, ...Object.fromEntries([0, 1, 4, 5].map((option, index) => [`C${index + 1}`, `=AGGREGATE(9,${option},A2:A4)`])) } });
    workbook.sheets[0].rows = { "3": { hidden: true } };
    const values = () => { const engine = computeWorkbook(workbook); return [0, 1, 2, 3].map((row) => engine.value("sheet-1", row, 2)); };
    expect(values()).toEqual([7, 5, 7, 5]);
    workbook.sheets[0].rows = {};
    workbook.sheets[0].filter = { ref: "A1:A4", criteria: { A: { condition: { op: "gte", value: "2" } } } };
    expect(values()).toEqual([7, 6, 7, 6]);
  });

  it("refuses numbers it has no function or option for", () => {
    expect(["20,4", "0,4", "9,8", "9,-1"].map((start) => calc(`=AGGREGATE(${start},A1:A2)`, { A1: 1, A2: 2 }))).toEqual(Array(4).fill("#VALUE!"));
  });
});

describe("FORMULATEXT and ISFORMULA", () => {
  const cells = { A1: 5, A2: "=a1 * 2", A3: "text" };

  it("shows a cell's formula as it was typed", () => {
    expect(calc("=FORMULATEXT(A2)", cells)).toBe("=a1 * 2");
    expect(calc("=FORMULATEXT(A1)", cells)).toBe("#N/A");
    expect(calc("=ISFORMULA(A2)", cells)).toBe(true);
    expect(calc("=ISFORMULA(A1)", cells)).toBe(false);
    expect(calc("=ISFORMULA(5)", cells)).toBe("#VALUE!");
    expect(calc("=ISFORMULA(A1:A3)", cells)).toEqual([[false], [true], [false]]);
    expect(recalculate({ One: { A1: "=FORMULATEXT(Two!B2)" }, Two: { B2: "=1+1" } })("A1")).toBe("=1+1");
  });
});

it("writes the new functions to Excel under the names its files use", () => {
  const written = (name: string) => prepareFormula(`${name}(A1)`)?.text;
  expect(["AGGREGATE", "PERCENTRANK.EXC", "FORMULATEXT", "ISFORMULA", "PERCENTRANK", "TREND", "CONVERT"].map(written)).toEqual([
    "_xlfn.AGGREGATE(A1)", "_xlfn.PERCENTRANK.EXC(A1)", "_xlfn.FORMULATEXT(A1)", "_xlfn.ISFORMULA(A1)", "PERCENTRANK(A1)", "TREND(A1)", "CONVERT(A1)",
  ]);
});
