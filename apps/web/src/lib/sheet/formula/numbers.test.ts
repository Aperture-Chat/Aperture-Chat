import { describe, expect, it } from "vitest";
import { computeWorkbook } from "../recalc";
import { selectionStats } from "../selectionStats";
import { sortRange } from "../sheetOps";
import { formatCellValue } from "../numberFormat";
import { calc, workbookOf } from "./functions/testWorkbook";
import { addNumbers, compareNumbers, total } from "./numbers";

/** A trust balance that comes to exactly zero in dollars and cents. */
const LEDGER = { L1: 10918.17, L2: 3159.78, L3: 3515.6, L4: 4242.79 };

describe("balances that come to zero", () => {
  it("is zero, not a trillionth of a cent, whichever way it is worked out", () => {
    expect(calc("=L1-L2-L3-L4", LEDGER)).toBe(0);
    expect(calc("=L1-SUM(L2:L4)", LEDGER)).toBe(0);
    expect(calc("=-L1+L2+L3+L4", LEDGER)).toBe(0);
    expect(calc("=SUM(L1,-L2,-L3,-L4)", LEDGER)).toBe(0);
    expect(calc("=SUMPRODUCT(L1:L4,{1;-1;-1;-1})", LEDGER)).toBe(0);
    expect(calc('=IF(L1-L2-L3-L4=0,"In balance","Out of balance")', LEDGER)).toBe("In balance");
    expect(calc('=IF(L1=SUM(L2:L4),"In balance","Out of balance")', LEDGER)).toBe("In balance");
  });

  it("adds the same in the status bar as in a formula", () => {
    const workbook = workbookOf({ Sheet1: { A1: 10918.17, A2: -3159.78, A3: -3515.6, A4: -4242.79 } });
    expect(selectionStats(computeWorkbook(workbook), "sheet-1", { r1: 0, c1: 0, r2: 3, c2: 0 }).sum).toBe(0);
  });

  it("never shows a minus sign on zero", () => {
    for (const formula of ["=-A1", "=A1*-5", "=A1/-2", "=-A1%", "=-(A1+A1)", "=ROUND(-0.1,0)", "=SUM(-A1)"]) {
      const value = calc(formula, { A1: 0 });
      expect([formula, Object.is(value, 0)]).toEqual([formula, true]);
    }
    expect(formatCellValue(-0, "$#,##0.00").text).toBe("$0.00");
  });
});

describe("comparing numbers", () => {
  it("treats numbers alike to 15 digits as equal everywhere", () => {
    const cells = { A1: "=0.1+0.2", A2: "=1.1*3", B1: "first", B2: "second" };
    expect(calc("=A1=0.3", cells)).toBe(true);
    expect(calc("=A1>0.3", cells)).toBe(false);
    expect(calc("=A1<=0.3", cells)).toBe(true);
    expect(calc("=10918.1+0.2=10918.3")).toBe(true);
    expect(calc("=0.0001+0.0002=0.0003")).toBe(true);
    expect(calc("=MATCH(0.3,A1:A2,0)", cells)).toBe(1);
    expect(calc("=VLOOKUP(3.3,A1:B2,2,FALSE)", cells)).toBe("second");
    expect(calc("=XLOOKUP(3.3,A1:A2,B1:B2)", cells)).toBe("second");
    expect(calc('=COUNTIF(A1:A2,0.3)&COUNTIF(A1:A2,"<=0.3")&COUNTIF(A1:A2,">0.3")', cells)).toBe("111");
    expect(calc("=COUNT(UNIQUE(A1:A3))", { A1: "=0.1+0.2", A2: 0.3, A3: 0.4 })).toBe(2);
  });

  it("keeps numbers that differ apart, however close", () => {
    expect(calc("=999999999999999-999999999999998")).toBe(1);
    expect(calc("=999999999999999=999999999999998")).toBe(false);
    expect(calc("=1.00000000000001-1")).toBeCloseTo(1e-14, 16);
    expect(calc("=1.00000000000001=1")).toBe(false);
    expect(calc("=1E-20-3E-20")).toBeCloseTo(-2e-20, 30);
    expect(calc("=1E-20=0")).toBe(false);
    expect(calc("=1000000+0.000001-1000000")).toBeCloseTo(0.000001, 9);
    expect(calc("=SUM(1000000,0.000001,-1000000)")).toBeCloseTo(0.000001, 12);
  });

  it("sorts equal amounts by the next key, not by their last bits", () => {
    const workbook = workbookOf({ Sheet1: { A1: "=0.1+0.2", B1: 2, A2: 0.3, B2: 1 } });
    const engine = computeWorkbook(workbook);
    const sorted = sortRange(workbook, "sheet-1", { r1: 0, c1: 0, r2: 1, c2: 1 }, [{ col: 0, desc: false }, { col: 1, desc: false }], (row, col) => engine.value("sheet-1", row, col));
    expect(sorted.sheets[0].cells.B1).toEqual({ v: 1 });
  });

  it("orders numbers the same way every time", () => {
    const numbers = [0.1 + 0.2, 0.3, 0.30000000000001, 0.29999999999999, 0, 1e-300, -1e-300, 1e300, 1.5, 1.5 + 2 ** -52];
    for (const a of numbers) for (const b of numbers) {
      expect(compareNumbers(a, b)).toBe(0 - compareNumbers(b, a) || 0);
      for (const c of numbers) if (compareNumbers(a, b) <= 0 && compareNumbers(b, c) <= 0) expect(compareNumbers(a, c)).toBeLessThanOrEqual(0);
    }
  });

  it("adds long columns without drifting, and carries overflow", () => {
    expect(total(Array.from({ length: 100_000 }, () => 0.1))).toBe(10_000);
    expect(total([1e308, 1e308])).toBe(Infinity);
    expect(total([])).toBe(0);
    expect(addNumbers(1e308, 1e308)).toBe(Infinity);
    expect(addNumbers(1.5e308, -1e308)).toBeCloseTo(5e307, -300);
    expect(calc("=SUM(1E+308,1E+308)")).toBe("#NUM!");
  });
});
