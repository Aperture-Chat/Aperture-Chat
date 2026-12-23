import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { importXlsxWorkbook } from "../lib/sheet/xlsxImport";
import type { ExportProgress, ExportRows } from "../lib/exportRows";
import type { ExportColumn } from "../lib/tabularExport";
import { DataExportControl } from "./DataExportControl";

const excelFailure = vi.hoisted(() => ({ active: false }));

vi.mock("../lib/tabularExcel", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/tabularExcel")>();
  return {
    ...actual,
    buildExportXlsx: (request: Parameters<typeof actual.buildExportXlsx>[0]) => {
      if (excelFailure.active) throw new Error("writer failed");
      return actual.buildExportXlsx(request);
    },
  };
});

type Row = { id: string; at: string; note: string };

const ROWS: Row[] = [
  { id: "new", at: "2026-07-01T12:00:00Z", note: "kept" },
  { id: "old", at: "2026-06-01T12:00:00Z", note: "dropped" },
];
const COLUMNS: Array<ExportColumn<Row>> = [
  { header: "id", value: (row) => row.id },
  { header: "at", kind: "datetime", value: (row) => row.at },
  { header: "note", value: (row) => row.note },
];

let downloads: Array<{ blob: Blob; filename: string }>;
let pending: Blob[];

beforeEach(() => {
  downloads = [];
  pending = [];
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn((blob: Blob) => {
      pending.push(blob);
      return "blob:export";
    }),
  });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function record(this: HTMLAnchorElement) {
    downloads.push({ blob: pending[pending.length - 1], filename: this.download });
  });
});

afterEach(() => {
  excelFailure.active = false;
  vi.restoreAllMocks();
});

function renderControl(rows: Row[] = ROWS) {
  render(
    <DataExportControl
      label="runtime analytics"
      filenameBase="aperture-runtime"
      items={rows}
      getTimestamp={(row) => row.at}
      columns={COLUMNS}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Export runtime analytics" }));
}

async function blobBytes(blob: Blob) {
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

async function blobText(blob: Blob) {
  return new TextDecoder().decode(await blobBytes(blob));
}

test("Excel is the first choice and downloads a real workbook", async () => {
  renderControl();
  expect(screen.getByRole("radio", { name: "Excel workbook" })).toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "Download 2 rows" }));
  await waitFor(() => expect(downloads).toHaveLength(1));
  expect(downloads[0].filename).toBe("aperture-runtime-all-dates.xlsx");
  const { workbook } = await importXlsxWorkbook(await blobBytes(downloads[0].blob));
  expect(workbook.sheets[0].name).toBe("Runtime analytics");
  expect(workbook.sheets[0].cells.A2?.v).toBe("new");
  expect(workbook.sheets[0].tables?.[0]?.ref).toBe("A1:C3");
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});

test("CSV stays available for anyone who wants it", async () => {
  renderControl();
  fireEvent.click(screen.getByRole("radio", { name: "CSV file" }));
  fireEvent.click(screen.getByRole("button", { name: "Download 2 rows" }));
  await waitFor(() => expect(downloads).toHaveLength(1));
  expect(downloads[0].filename).toBe("aperture-runtime-all-dates.csv");
  expect(await blobText(downloads[0].blob)).toContain("id,at,note");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("a workbook that cannot be built says so and offers CSV, and nothing downloads", async () => {
  excelFailure.active = true;
  renderControl();
  fireEvent.click(screen.getByRole("button", { name: "Download 2 rows" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not create the Excel file. Try again, or choose CSV instead.");
  expect(downloads).toHaveLength(0);
  expect(screen.getByRole("button", { name: "Download 2 rows" })).toBeEnabled();
});

test("a good download clears an earlier failure message", async () => {
  excelFailure.active = true;
  renderControl();
  fireEvent.click(screen.getByRole("button", { name: "Download 2 rows" }));
  await screen.findByRole("alert");
  excelFailure.active = false;
  fireEvent.click(screen.getByRole("radio", { name: "CSV file" }));
  fireEvent.click(screen.getByRole("button", { name: "Download 2 rows" }));
  await waitFor(() => expect(downloads).toHaveLength(1));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("no rows means nothing to download", () => {
  renderControl();
  fireEvent.change(screen.getByLabelText("runtime analytics start date"), { target: { value: "2030-01-01" } });
  expect(screen.getByRole("button", { name: "Download 0 rows" })).toBeDisabled();
});

test("the button stays pressed-out while the workbook is being built", async () => {
  renderControl();
  const download = screen.getByRole("button", { name: "Download 2 rows" });
  fireEvent.click(download);
  expect(download).toBeDisabled();
  await waitFor(() => expect(downloads).toHaveLength(1));
});

test("dates narrow the rows, the count, and the file name", async () => {
  renderControl();
  fireEvent.change(screen.getByLabelText("runtime analytics start date"), { target: { value: "2026-06-15" } });
  expect(screen.getByText("1 of 2 rows selected")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: "CSV file" }));
  fireEvent.click(screen.getByRole("button", { name: "Download 1 row" }));
  await waitFor(() => expect(downloads).toHaveLength(1));
  expect(downloads[0].filename).toBe("aperture-runtime-from_2026-06-15.csv");
  const csv = await blobText(downloads[0].blob);
  expect(csv).toContain("kept");
  expect(csv).not.toContain("dropped");
});

test("All dates clears a narrowed range", () => {
  renderControl();
  fireEvent.change(screen.getByLabelText("runtime analytics start date"), { target: { value: "2026-06-15" } });
  fireEvent.click(screen.getByRole("button", { name: "All dates" }));
  expect(screen.getByText("2 of 2 rows selected")).toBeInTheDocument();
});

test("a shortened Excel cell is said out loud and the panel stays open", async () => {
  renderControl([{ id: "long", at: "2026-07-01T12:00:00Z", note: "x".repeat(40_000) }]);
  fireEvent.click(screen.getByRole("button", { name: "Download 1 row" }));
  await waitFor(() => expect(downloads).toHaveLength(1));
  expect(await screen.findByRole("status")).toHaveTextContent(/32,767-character limit/);
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Download 1 row" })).toBeEnabled();
});

/** Opens the control over a list the server may hold more of than the screen. */
function renderLoading(loadRows: (progress: ExportProgress) => Promise<ExportRows<Row>>) {
  render(
    <DataExportControl
      label="audit trail"
      filenameBase="aperture-audit"
      items={ROWS.slice(0, 1)}
      loadRows={loadRows}
      getTimestamp={(row) => row.at}
      columns={COLUMNS}
    />,
  );
  const opener = screen.getByRole("button", { name: "Export audit trail" });
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

test("an export asks for every row, not only those on screen, and says it is doing so", async () => {
  let answer = (_rows: ExportRows<Row>) => {};
  renderLoading(() => new Promise((resolve) => { answer = resolve; }));
  expect(screen.getByRole("status")).toHaveTextContent(/Loading records/);
  // Not "Download 0 rows": nobody knows yet how many there are.
  expect(screen.getByRole("button", { name: "Download" })).toBeDisabled();
  await act(async () => answer({ rows: ROWS, stoppedAt: null }));
  fireEvent.click(screen.getByRole("radio", { name: "CSV file" }));
  fireEvent.click(screen.getByRole("button", { name: "Download 2 rows" }));
  await waitFor(() => expect(downloads).toHaveLength(1));
  expect(downloads[0].filename).toBe("aperture-audit-all-dates.csv");
  const lines = (await blobText(downloads[0].blob)).split("\r\n");
  expect(lines).toHaveLength(3);
});

test("where the server stops, the button, the file name, and the file all say so", async () => {
  renderLoading(async () => ({ rows: ROWS, stoppedAt: ROWS[1].at }));
  fireEvent.click(screen.getByRole("radio", { name: "CSV file" }));
  fireEvent.click(await screen.findByRole("button", { name: "Download newest 2 rows only" }));
  await waitFor(() => expect(downloads).toHaveLength(1));
  expect(downloads[0].filename).toBe("aperture-audit-newest-2-only.csv");
  const lines = (await blobText(downloads[0].blob)).split("\r\n");
  expect(lines[1]).toMatch(/Newest 2 rows only/);
  expect(lines).toHaveLength(4);
});

test("the Excel file carries the same warning", async () => {
  renderLoading(async () => ({ rows: ROWS, stoppedAt: ROWS[1].at }));
  fireEvent.click(await screen.findByRole("button", { name: "Download newest 2 rows only" }));
  await waitFor(() => expect(downloads).toHaveLength(1));
  const { workbook } = await importXlsxWorkbook(await blobBytes(downloads[0].blob));
  expect(String(workbook.sheets[0].cells.A2?.v)).toMatch(/Newest 2 rows only/);
  expect(workbook.sheets[0].cells.A3?.v).toBe("new");
});

test("dates the server did reach are complete, and are not called partial", async () => {
  renderLoading(async () => ({ rows: ROWS, stoppedAt: ROWS[1].at }));
  await screen.findByRole("button", { name: "Download newest 2 rows only" });
  fireEvent.change(screen.getByLabelText("audit trail start date"), { target: { value: "2026-06-15" } });
  expect(screen.getByRole("button", { name: "Download 1 row" })).toBeEnabled();
  fireEvent.change(screen.getByLabelText("audit trail start date"), { target: { value: "2026-05-01" } });
  expect(screen.getByRole("button", { name: "Download newest 2 rows only" })).toBeEnabled();
});

test("a list that could not be loaded is never exported short; it can be tried again", async () => {
  const loadRows = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ rows: ROWS, stoppedAt: null });
  renderLoading(loadRows);
  expect(await screen.findByRole("alert")).toHaveTextContent(/Could not load/);
  expect(screen.getByRole("button", { name: /^Download/ })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("button", { name: "Download 2 rows" })).toBeEnabled();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("Escape closes the panel and returns to its button", async () => {
  const opener = renderLoading(async () => ({ rows: ROWS, stoppedAt: null }));
  await screen.findByRole("button", { name: "Download 2 rows" });
  expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(opener).toHaveFocus();
});

test("a long list counts up as it arrives, and can be stopped with what has arrived", async () => {
  let progress: ExportProgress = {};
  renderLoading((given) => {
    progress = given;
    return new Promise((resolve) => {
      given.signal?.addEventListener("abort", () => resolve({ rows: ROWS, stoppedAt: ROWS[1].at, why: "stopped" }));
    });
  });
  expect(screen.queryByRole("button", { name: "Stop loading" })).not.toBeInTheDocument();
  act(() => progress.onCount?.(12_000));
  expect(screen.getByRole("status")).toHaveTextContent("12,000");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Stop loading" })); });
  expect(screen.getByRole("button", { name: "Download newest 2 rows only" })).toBeEnabled();
  expect(screen.getByRole("dialog")).toHaveTextContent(/You stopped/);
  // Focus was on a button that is gone; it stays in the panel.
  expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
});

test("when the rest could not be loaded, the panel says so and offers to try again", async () => {
  const loadRows = vi
    .fn()
    .mockResolvedValueOnce({ rows: ROWS.slice(0, 1), stoppedAt: ROWS[0].at, why: "failed" })
    .mockResolvedValue({ rows: ROWS, stoppedAt: null });
  renderLoading(loadRows);
  expect(await screen.findByRole("button", { name: "Download newest 1 row only" })).toBeEnabled();
  expect(screen.getByRole("alert")).toHaveTextContent(/Could not load the remaining records/);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("button", { name: "Download 2 rows" })).toBeEnabled();
});

test("closing the panel stops the loading", () => {
  let signal: AbortSignal | undefined;
  renderLoading((given) => { signal = given.signal; return new Promise(() => {}); });
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(signal?.aborted).toBe(true);
});

test.each([
  ["down when there is room below its button", 100, false],
  ["up from a button near the bottom of the window", window.innerHeight - 60, true],
])("the panel opens %s", (_words, top, up) => {
  vi.spyOn(HTMLButtonElement.prototype, "getBoundingClientRect").mockReturnValue({ top, bottom: top + 34 } as DOMRect);
  renderControl();
  expect(screen.getByRole("dialog").classList.contains("is-up")).toBe(up);
});

test("a single row can be downloaded, and a part file with one date set carries both facts in its name", async () => {
  renderLoading(async () => ({ rows: ROWS.slice(0, 1), stoppedAt: ROWS[0].at, why: "failed" }));
  expect(await screen.findByRole("button", { name: "Download newest 1 row only" })).toBeEnabled();
  fireEvent.change(screen.getByLabelText(/start date/), { target: { value: "2026-05-01" } });
  fireEvent.click(screen.getByRole("radio", { name: "CSV file" }));
  fireEvent.click(screen.getByRole("button", { name: "Download newest 1 row only" }));
  await waitFor(() => expect(downloads).toHaveLength(1));
  expect(downloads[0].filename).toMatch(/2026-05-01.*newest-1-only\.csv$/);
});
