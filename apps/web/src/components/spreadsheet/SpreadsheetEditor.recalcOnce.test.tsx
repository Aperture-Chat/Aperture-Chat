import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { computeWorkbook } from "../../lib/sheet/recalc";
import { blankWorkbook, type Workbook } from "../../lib/sheet/sheetModel";
import { SpreadsheetEditor } from "./SpreadsheetEditor";

vi.mock("../../lib/sheet/recalc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/sheet/recalc")>();
  return { ...actual, computeWorkbook: vi.fn(actual.computeWorkbook) };
});

const recalcs = vi.mocked(computeWorkbook);

function Harness({ initial, onState }: { initial: Workbook; onState: (workbook: Workbook) => void }) {
  const [workbook, setWorkbook] = useState(initial);
  return (
    <SpreadsheetEditor
      workbook={workbook}
      historyKey="recalc-once"
      title="Recalc workbook"
      onChange={(next) => {
        setWorkbook(next);
        onState(next);
      }}
      mobileExpanded={false}
      onToggleMobile={() => undefined}
      ai={{ available: false, reason: "No model", ask: async () => "" }}
    />
  );
}

function typeIntoActiveCell(text: string) {
  fireEvent.keyDown(screen.getByRole("grid"), { key: text[0] });
  const editor = screen.getByLabelText(/^Edit [A-Z]+\d+$/);
  fireEvent.change(editor, { target: { value: text, selectionStart: text.length } });
  fireEvent.keyDown(editor, { key: "Enter" });
}

function cellText(address: string) {
  return document.querySelector(`.sheet-pane.is-main [data-cell='${address}'] .sheet-cell-text`)?.textContent ?? null;
}

beforeEach(() => {
  recalcs.mockClear();
});

test("committing a formula calculates the workbook once and shows its result", () => {
  let latest: Workbook | null = null;
  render(<Harness initial={blankWorkbook()} onState={(workbook) => { latest = workbook; }} />);
  typeIntoActiveCell("12");
  recalcs.mockClear();
  typeIntoActiveCell("=A1*2");
  expect(latest!.sheets[0].cells.A2).toEqual({ f: "A1*2" });
  expect(cellText("A2")).toBe("24");
  // Before: once to check the formula, once more to draw it.
  expect(recalcs).toHaveBeenCalledTimes(1);
});

test("a formula that takes its first cell's number format is calculated before and after the format, not three times", () => {
  const initial = blankWorkbook();
  initial.sheets[0].cells.A1 = { v: 12, s: { format: "$#,##0.00" } };
  let latest: Workbook | null = null;
  render(<Harness initial={initial} onState={(workbook) => { latest = workbook; }} />);
  fireEvent.keyDown(screen.getByRole("grid"), { key: "ArrowDown" });
  recalcs.mockClear();
  typeIntoActiveCell("=A1*2");
  expect(latest!.sheets[0].cells.A2).toEqual({ f: "A1*2", s: { format: "$#,##0.00" } });
  expect(cellText("A2")).toBe("$24.00");
  // Before: once to read the value, once to check the formula, once to draw.
  expect(recalcs).toHaveBeenCalledTimes(2);
});

test("a formula that cannot be read is still reported when it is committed", () => {
  render(<Harness initial={blankWorkbook()} onState={() => undefined} />);
  typeIntoActiveCell("=SUM(A1");
  expect(screen.getByText(/The formula could not be read/)).toBeInTheDocument();
});
