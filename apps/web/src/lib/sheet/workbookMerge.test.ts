import { describe, expect, it } from "vitest";
import { mergeDraftContent } from "../draftMerge";
import { parseRangeRef } from "./address";
import { computeWorkbook } from "./recalc";
import { type Workbook, parseWorkbook, serializeWorkbook } from "./sheetModel";
import { addSheet, clearRange, deleteCols, deleteRows, insertCols, insertRows, renameSheet, setCellInput, sortRange, updateSheet } from "./sheetOps";
import { isWorkbook } from "./workbookMerge";

type Inputs = Record<string, string | number>;

function book(cells: Inputs, extra: Record<string, unknown> = {}, names?: { name: string; ref: string }[]): Workbook {
  const parsed = parseWorkbook({
    sheets: [{
      id: "s1",
      name: "Fees",
      cells: Object.fromEntries(Object.entries(cells).map(([address, input]) => [address, typeof input === "string" && input.startsWith("=") ? { f: input.slice(1) } : { v: input }])),
      ...extra,
    }],
    names,
  });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.workbook;
}

/** What both people end up with: the merge as the live session saves it. */
function merge(base: Workbook, mine: Workbook, theirs: Workbook): Workbook {
  const merged = mergeDraftContent("spreadsheet", serializeWorkbook(base), serializeWorkbook(mine), serializeWorkbook(theirs));
  const parsed = parseWorkbook(merged.value);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.workbook;
}

function grid(workbook: Workbook, sheet = 0): Record<string, string | number | boolean> {
  return Object.fromEntries(Object.entries(workbook.sheets[sheet].cells).map(([address, cell]) => [address, cell.f !== undefined ? `=${cell.f}` : cell.v!]));
}

/** Types into "B5" the way the editor does. */
function type(workbook: Workbook, address: string, input: string, sheetId = "s1"): Workbook {
  const at = parseRangeRef(address)!;
  return setCellInput(workbook, sheetId, at.r1, at.c1, input);
}

/** The merge with either person saving last. */
function bothWays(base: Workbook, one: Workbook, other: Workbook): Workbook[] {
  return [merge(base, one, other), merge(base, other, one)];
}

const CLIENTS: Inputs = {
  A1: "Client", B1: "Balance",
  A2: "Abbott", B2: 100,
  A3: "Baker", B3: 200,
  A4: "Cole", B4: 300,
  A5: "Dunn", B5: 400,
  A6: "Total", B6: "=SUM(B2:B5)",
};

describe("isWorkbook", () => {
  it("takes only something with whole sheets for a workbook", () => {
    const sheet = { id: "s1", name: "Fees", cells: {} };
    expect(isWorkbook({ sheets: [sheet] })).toBe(true);
    const broken = [null, 5, {}, { sheets: "x" }, { sheets: [null] }, { sheets: [{ ...sheet, id: 1 }] }, { sheets: [{ ...sheet, name: undefined }] }, { sheets: [sheet, { ...sheet, cells: null }] }, { sheets: [{ ...sheet, cells: "x" }] }];
    expect(broken.map(isWorkbook)).toEqual(broken.map(() => false));
  });
});

describe("two people on one sheet, one of them inserting or deleting", () => {
  it("lands an edit on the row it was typed in when a colleague inserts a row above it", () => {
    const base = book(CLIENTS);
    for (const merged of bothWays(base, insertRows(base, "s1", 2), type(base, "B5", "444"))) {
      expect(grid(merged)).toEqual({
        A1: "Client", B1: "Balance", A2: "Abbott", B2: 100, A4: "Baker", B4: 200, A5: "Cole", B5: 300, A6: "Dunn", B6: 444, A7: "Total", B7: "=SUM(B2:B6)",
      });
    }
  });

  it("lands an edit on its own row when a colleague deletes a row above it", () => {
    const base = book(CLIENTS);
    for (const merged of bothWays(base, deleteRows(base, "s1", 1), type(base, "B5", "444"))) {
      expect(grid(merged)).toEqual({
        A1: "Client", B1: "Balance", A2: "Baker", B2: 200, A3: "Cole", B3: 300, A4: "Dunn", B4: 444, A5: "Total", B5: "=SUM(B2:B4)",
      });
    }
  });

  it("follows inserted and deleted columns", () => {
    const base = book({ A1: "Client", B1: "Rate", C1: "Hours", D1: "Fee", A2: "Cole", B2: 300, C2: 2, D2: "=B2*C2", A3: "Dunn", B3: 400, C3: 3, D3: "=B3*C3" });
    for (const merged of bothWays(base, insertCols(base, "s1", 1), type(base, "C3", "5"))) {
      expect(grid(merged)).toMatchObject({ C1: "Rate", D1: "Hours", D2: 2, D3: 5, E3: "=C3*D3" });
      expect(merged.sheets[0].cells.B3).toBeUndefined();
    }
    for (const merged of bothWays(base, deleteCols(base, "s1", 0), type(base, "C3", "5"))) {
      expect(grid(merged)).toEqual({ A1: "Rate", B1: "Hours", C1: "Fee", A2: 300, B2: 2, C2: "=A2*B2", A3: 400, B3: 5, C3: "=A3*B3" });
    }
  });

  it("keeps rows both people inserted, at the same spot or at different ones", () => {
    const base = book(CLIENTS);
    const one = type(type(insertRows(base, "s1", 2), "A3", "Archer"), "B3", "150");
    const other = type(type(insertRows(base, "s1", 4), "A5", "Crane"), "B5", "350");
    for (const merged of bothWays(base, one, other)) {
      expect(Object.values(grid(merged))).toEqual(expect.arrayContaining(["Archer", 150, "Crane", 350, "Dunn", 400]));
      expect(grid(merged)).toMatchObject({ A3: "Archer", B3: 150, A5: "Cole", A6: "Crane", B6: 350, A7: "Dunn", B8: "=SUM(B2:B7)" });
    }
    const alsoThere = type(type(insertRows(base, "s1", 2), "A3", "Ames"), "B3", "170");
    const same = merge(base, one, alsoThere);
    expect(grid(same)).toMatchObject({ A3: "Ames", B3: 170, A4: "Archer", B4: 150, A5: "Baker", B5: 200, B8: "=SUM(B2:B7)" });
  });

  it("adds a row once when my earlier save already reached the shared copy", () => {
    const base = book(CLIENTS);
    const saved = type(type(insertRows(base, "s1", 2), "A3", "Archer"), "B3", "150");
    expect(grid(merge(base, type(saved, "B6", "444"), saved))).toEqual(grid(type(saved, "B6", "444")));
  });

  it("keeps a row one person deleted while the other was changing it", () => {
    const base = book(CLIENTS);
    for (const merged of bothWays(base, deleteRows(base, "s1", 4), type(base, "B5", "444"))) {
      expect(grid(merged)).toEqual({ ...CLIENTS, B5: 444 });
    }
  });

  it("lets a deleted row go when the other person was working elsewhere", () => {
    const base = book(CLIENTS);
    for (const merged of bothWays(base, deleteRows(base, "s1", 4), type(type(base, "C1", "Matter"), "C5", "M-4"))) {
      expect(Object.values(grid(merged))).not.toContain("Dunn");
      expect(grid(merged)).toMatchObject({ A5: "Total", B5: "=SUM(B2:B4)" });
    }
  });

  it("keeps both new lines when two people add one at the bottom of a list", () => {
    const base = book({ A1: "Client", B1: "Balance", A2: "Abbott", B2: 100 });
    const one = type(type(base, "A3", "Reed"), "B3", "50");
    const other = type(type(base, "A3", "Fox"), "B3", "70");
    expect(grid(merge(base, one, other))).toEqual({ A1: "Client", B1: "Balance", A2: "Abbott", B2: 100, A3: "Fox", B3: 70, A4: "Reed", B4: 50 });
    expect(grid(merge(base, type(base, "A3", "Reed"), type(base, "B3", "70")))).toMatchObject({ A3: "Reed", B3: 70 });
  });

  it("moves everything else that names cells: merges, tables, charts, names, rules, sizes, and filters", () => {
    const objects = {
      merges: ["A8:B8"],
      rows: { "5": { h: 40 } },
      cols: { B: { w: 180 } },
      tables: [{ id: "Balances", name: "Balances", ref: "A1:B5", accent: 1, tone: "medium", banded: true, totals: false, filterButtons: true }],
      charts: [{ id: "chart-1", type: "column", source: "A1:B5", at: "E10", w: 400, h: 300, seriesBy: "columns", legend: "bottom" }],
      conditional: [{ id: "rule-1", ref: "B2:B5", type: "formula", formula: "B2>$B$5", style: { bold: true } }],
      validations: [{ id: "list-1", ref: "C2:C5", kind: "list", source: "A2:A5", strict: true }],
      filter: { ref: "A1:B5", criteria: { B: { values: ["400"] } } },
    };
    const base = book({ ...CLIENTS, A8: "Notes" }, objects, [{ name: "Open", ref: "Fees!B2:B5" }]);
    const edited = type(base, "B5", "444");
    for (const structured of [insertRows(base, "s1", 2), insertCols(base, "s1", 0), deleteRows(base, "s1", 2), deleteCols(insertCols(base, "s1", 3), "s1", 3)]) {
      const expected = structured === base ? edited : applied(structured, base);
      for (const merged of bothWays(base, structured, edited)) expect(serializeWorkbook(merged)).toBe(serializeWorkbook(expected));
    }

    /** The structure change, then the same edit made where the row now is. */
    function applied(structured: Workbook, from: Workbook): Workbook {
      const at = Object.entries(structured.sheets[0].cells).find(([, cell]) => cell.v === 400)![0];
      return from === structured ? edited : type(structured, at, "444");
    }
  });

  it("re-points formulas on other sheets, in new cells and old", () => {
    const { workbook: two, sheetId } = addSheet(book(CLIENTS), "Summary");
    const base = type(two, "A1", "=Fees!B5", sheetId);
    const other = type(type(base, "A2", "=Fees!B4*2", sheetId), "D5", "=B5+1");
    for (const merged of bothWays(base, insertRows(base, "s1", 2), other)) {
      expect(grid(merged, 1)).toEqual({ A1: "=Fees!B6", A2: "=Fees!B5*2" });
      expect(grid(merged)).toMatchObject({ D6: "=B6+1" });
    }
  });

  it("keeps an edit with its client when a colleague sorts the list", () => {
    const base = book({ A1: "Client", B1: "Balance", C1: "State", A2: "Dunn", B2: 400, C2: "Open", A3: "Abbott", B3: 100, C3: "Open", A4: "Cole", B4: 300, C4: "Open" });
    const engine = computeWorkbook(base);
    const sorted = sortRange(base, "s1", parseRangeRef("A1:C4")!, [{ col: 0, desc: false }], (row, col) => engine.value("s1", row, col), true);
    const edited = type(type(base, "B2", "444"), "C4", "Closed");
    for (const merged of bothWays(base, sorted, edited)) {
      expect(grid(merged)).toMatchObject({ A2: "Abbott", B2: 100, C2: "Open", A3: "Cole", B3: 300, C3: "Closed", A4: "Dunn", B4: 444, C4: "Open" });
    }
  });

  it("loses nothing when one person sorts the list and the other adds a row to it", () => {
    const base = book(CLIENTS);
    const sorted = sortRange(base, "s1", parseRangeRef("A1:B5")!, [{ col: 1, desc: true }], (row, col) => base.sheets[0].cells[`${"AB"[col]}${row + 1}`]?.v ?? null, true);
    const added = type(type(insertRows(base, "s1", 2), "A3", "Bell"), "B3", "50");
    for (const merged of bothWays(base, sorted, added)) {
      const { cells } = merged.sheets[0];
      const clients = Object.entries(cells).filter(([address]) => address.startsWith("A")).map(([address, cell]) => [cell.v, cells[address.replace("A", "B")]?.v ?? cells[address.replace("A", "B")]?.f]);
      expect(Object.fromEntries(clients.filter(([name]) => name !== "Total"))).toEqual({ Client: "Balance", Abbott: 100, Bell: 50, Baker: 200, Cole: 300, Dunn: 400 });
      expect(clients).toHaveLength(7);
    }
  });

  it("does not add a chart twice when my earlier save already reached the shared copy", () => {
    const base = book(CLIENTS);
    const chart = { id: "chart-1", type: "column" as const, source: "A1:B5", seriesBy: "columns" as const, legend: "none" as const, at: "D2", w: 320, h: 200 };
    const mine = updateSheet(base, "s1", (sheet) => ({ ...sheet, charts: [chart] }));
    const merged = merge(base, type(mine, "B2", "150"), type(mine, "B5", "444"));
    expect(merged.sheets[0].charts).toEqual([chart]);
    expect(grid(merged)).toMatchObject({ B2: 150, B5: 444 });
  });

  it("does not take ordinary typing for an inserted or deleted row", () => {
    const base = book({ A1: 5, A2: 7, A3: 9 });
    const retyped = type(type(base, "A1", "7"), "A2", "9");
    for (const merged of bothWays(base, retyped, type(base, "B3", "note"))) expect(grid(merged)).toEqual({ A1: 7, A2: 9, A3: 9, B3: "note" });
    const cleared = clearRange(base, "s1", parseRangeRef("A3")!);
    for (const merged of bothWays(base, cleared, type(base, "A5", "11"))) expect(grid(merged)).toEqual({ A1: 5, A2: 7, A5: 11 });
  });

  it("keeps formulas right when one person renames the sheet the other refers to", () => {
    const { workbook: base, sheetId } = addSheet(book(CLIENTS), "Summary");
    const renamed = renameSheet(base, "s1", "Client fees").workbook;
    for (const merged of bothWays(base, renamed, type(base, "A1", "=Fees!B5", sheetId))) {
      expect(merged.sheets[0].name).toBe("Client fees");
      expect(grid(merged, 1)).toEqual({ A1: "='Client fees'!B5" });
    }
  });

  it("keeps two sheets apart when two people add one at the same moment", () => {
    const base = book(CLIENTS);
    const one = addSheet(base);
    const other = addSheet(base);
    const merged = merge(base, type(one.workbook, "A1", "Trust ledger", one.sheetId), type(other.workbook, "A1", "Costs", other.sheetId));
    expect(merged.sheets.map((sheet) => [sheet.name, sheet.cells.A1?.v])).toEqual([["Fees", "Client"], ["Sheet2", "Costs"], ["Sheet2 (2)", "Trust ledger"]]);
  });

  it("keeps both charts and both tables two people add at the same moment", () => {
    const base = book({ ...CLIENTS, E1: "x", E2: 1, H1: "y", H2: 2 });
    const chart = (source: string) => ({ id: "chart-1", type: "column" as const, source, at: "E10", w: 400, h: 300, seriesBy: "columns" as const, legend: "bottom" as const });
    const table = (ref: string) => ({ id: "Table1", name: "Table1", ref, accent: 1 as const, tone: "medium" as const, banded: true, totals: false, filterButtons: true });
    const add = (source: string) => updateSheet(base, "s1", (sheet) => ({ ...sheet, charts: [chart(source)], tables: [table(source)] }));
    const mine = type(add("H1:H2"), "J1", "=SUM(Table1[y])");
    const merged = merge(base, mine, add("E1:E2"));
    expect(merged.sheets[0].charts!.map((item) => item.source).sort()).toEqual(["E1:E2", "H1:H2"]);
    expect(merged.sheets[0].tables!.map((item) => [item.name, item.ref])).toEqual([["Table1", "E1:E2"], ["Table2", "H1:H2"]]);
    expect(merged.sheets[0].cells.J1.f).toBe("SUM(Table2[y])");
  });
});

describe("shared-sheet merges, checked on many random edits", () => {
  function random(seed: number) {
    let state = seed >>> 0;
    return (limit: number) => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return Math.floor((state / 2 ** 32) * limit);
    };
  }

  /** Every cell holds its own unmistakable text, so any lost or moved one shows. */
  function ledger(rows: number, cols: number): Workbook {
    const cells: Inputs = {};
    for (let row = 0; row < rows; row += 1) for (let col = 0; col < cols; col += 1) cells[`${"ABCDEF"[col]}${row + 1}`] = `r${row}c${col}`;
    return book(cells);
  }

  type Edits = { workbook: Workbook; typed: Map<string, string>; removed: Set<string> };

  /** A few inserts, deletes, and overtyped cells; `typed` maps the old text to the new. */
  function edit(base: Workbook, next: (limit: number) => number, label: string, structures: number): Edits {
    let workbook = base;
    const typed = new Map<string, string>();
    const removed = new Set<string>();
    for (let step = 0; step < structures; step += 1) {
      const at = next(6);
      const before = new Set(Object.values(grid(workbook)) as string[]);
      const kind = next(4);
      if (kind === 0) workbook = insertRows(workbook, "s1", at, 1 + next(2));
      else if (kind === 1) workbook = deleteRows(workbook, "s1", at);
      else if (kind === 2) workbook = insertCols(workbook, "s1", next(4));
      else workbook = deleteCols(workbook, "s1", next(4));
      const after = new Set(Object.values(grid(workbook)) as string[]);
      for (const text of before) if (!after.has(text)) removed.add(text);
    }
    for (let step = 0; step < 3; step += 1) {
      const filled = Object.entries(grid(workbook)).filter(([, value]) => /^r\d+c\d+$/.test(String(value)));
      if (!filled.length) break;
      const [address, value] = filled[next(filled.length)];
      const text = `${label}${step}`;
      typed.set(String(value), text);
      workbook = type(workbook, address, text);
    }
    return { workbook, typed, removed };
  }

  const texts = (workbook: Workbook) => Object.values(grid(workbook)).map(String).sort();

  it("never loses a cell neither person deleted, keeps every edit, and comes out the same whoever saves last", () => {
    for (let seed = 1; seed <= 250; seed += 1) {
      const next = random(seed * 7919);
      const base = ledger(8, 5);
      const one = edit(base, next, "one", 1 + next(2));
      const other = edit(base, next, "two", next(2));
      const [merged, reversed] = bothWays(base, one.workbook, other.workbook);
      const context = `seed ${seed}`;
      for (const result of [merged, reversed]) {
        const present = new Set(texts(result));
        for (const original of texts(base)) {
          if (one.removed.has(original) || other.removed.has(original)) continue;
          const expected = one.typed.get(original) ?? other.typed.get(original) ?? original;
          const either = [one.typed.get(original), other.typed.get(original)].filter(Boolean);
          expect(either.length ? either.some((text) => present.has(text!)) : present.has(expected), `${context}: ${original}`).toBe(true);
        }
        for (const [original, text] of [...one.typed, ...other.typed]) {
          if (one.typed.has(original) && other.typed.has(original)) continue;
          expect(present.has(text), `${context}: ${text}`).toBe(true);
        }
        expect(texts(result).length, `${context}: nothing twice`).toBe(present.size);
      }
      const clash = [...one.typed.keys()].some((key) => other.typed.has(key));
      if (!clash) expect(grid(reversed), context).toEqual(grid(merged));
    }
  });

  it("keeps each client's cells together on one row", () => {
    for (let seed = 1; seed <= 100; seed += 1) {
      const next = random(seed * 104729);
      const base = ledger(8, 3);
      const mine = next(2) ? insertRows(base, "s1", next(8), 1 + next(3)) : deleteRows(base, "s1", next(8));
      const theirs = next(2) ? insertRows(base, "s1", next(8)) : deleteRows(base, "s1", next(8));
      for (const merged of bothWays(base, mine, theirs)) {
        for (const [address, value] of Object.entries(grid(merged))) {
          const row = address.slice(1);
          expect(String(merged.sheets[0].cells[`A${row}`]?.v), `seed ${seed}`).toBe(String(value).replace(/c\d$/, "c0"));
        }
      }
    }
  });
});
