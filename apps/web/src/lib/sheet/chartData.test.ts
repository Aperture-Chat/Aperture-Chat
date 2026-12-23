import { describe, expect, it } from "vitest";
import { readChartData } from "./chartData";
import { WorkbookEngine } from "./recalc";
import { type Sheet, type SheetChart, parseWorkbook } from "./sheetModel";

/** Two clients' fees over two months. */
const FEES = {
  cells: { A1: { v: "Client" }, B1: { v: "May" }, C1: { v: "June" }, A2: { v: "Abbott" }, B2: { v: 100 }, C2: { v: 110 }, A3: { v: "Baker" }, B3: { v: 250 }, C3: { v: 260 }, A4: { v: "Abbott" }, B4: { v: 40 }, C4: { v: 44 } },
};

function plotted(sheet: Partial<Sheet> | Record<string, unknown>, chart: Partial<SheetChart> = {}) {
  const parsed = parseWorkbook({ sheets: [{ id: "s", name: "Fees", ...FEES, ...sheet }] });
  if (!parsed.ok) throw new Error(parsed.error);
  const { workbook } = parsed;
  const data = readChartData({ id: "c", type: "column", source: "A1:C4", at: "E1", w: 400, h: 300, ...chart } as SheetChart, workbook.sheets[0], workbook, new WorkbookEngine(workbook));
  return data && { categories: data.categories, series: data.series.map(({ name, values }) => [name, ...values]) };
}

describe("what a chart draws", () => {
  it("draws every row of its cells", () => {
    expect(plotted({})).toEqual({ categories: ["Abbott", "Baker", "Abbott"], series: [["May", 100, 250, 40], ["June", 110, 260, 44]] });
  });

  it("leaves out rows a filter hides, as Excel does with the exported file", () => {
    expect(plotted({ filter: { ref: "A1:C4", criteria: { A: { values: ["Abbott"] } } } })).toEqual({ categories: ["Abbott", "Abbott"], series: [["May", 100, 40], ["June", 110, 44]] });
    expect(plotted({ filter: { ref: "A1:C4", criteria: { A: { values: ["Abbott"] } } } }, { seriesBy: "rows" })?.series.map(([name]) => name)).toEqual(["Abbott", "Abbott"]);
  });

  it("leaves out rows and columns hidden by hand, but keeps the names in a hidden heading row or label column", () => {
    expect(plotted({ rows: { 3: { hidden: true } }, cols: { C: { hidden: true } } })).toEqual({ categories: ["Abbott", "Abbott"], series: [["May", 100, 40]] });
    expect(plotted({ rows: { 1: { hidden: true } }, cols: { A: { hidden: true } } })).toEqual({ categories: ["Abbott", "Baker", "Abbott"], series: [["May", 100, 250, 40], ["June", 110, 260, 44]] });
  });

  it("draws nothing when everything is hidden", () => {
    expect(plotted({ filter: { ref: "A1:C4", criteria: { A: { values: ["Nobody"] } } } }, { source: "B2:C4" })).toBeNull();
    expect(plotted({ filter: { ref: "A1:C4", criteria: { A: { values: ["Nobody"] } } } }, { source: "B2:C4", seriesBy: "rows" })).toBeNull();
  });
});
