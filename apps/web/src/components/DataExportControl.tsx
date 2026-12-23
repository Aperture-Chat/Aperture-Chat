import { Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { triggerBlobDownload } from "../lib/clipboard";
import { mayMissRows, type ExportProgress, type ExportRows } from "../lib/exportRows";
import { csvBlob, exportRangeLabel, type ExportColumn, type ExportFormat } from "../lib/tabularExport";
import { XLSX_MIME_TYPE } from "../lib/sheet/xlsxMime";
import { opensUp } from "../lib/opensUp";
import { useModalFocus } from "../lib/useModalFocus";
import { RailSwitch, type RailSwitchOption } from "./RailSwitch";
import { timestampInDateRange } from "./SectionScopeFilter";
import "./data-export.css";

/** Room the panel needs with every message it can show. */
const PANEL_HEIGHT = 390;

const FORMAT_OPTIONS: Array<RailSwitchOption<ExportFormat>> = [
  { value: "xlsx", label: "Excel workbook" },
  { value: "csv", label: "CSV file" },
];

function sentenceCase(label: string) {
  return label.charAt(0).toUpperCase() + label.slice(1);
}

async function excelFile<T>(label: string, rows: T[], columns: Array<ExportColumn<T>>) {
  // The workbook writer is large and only an Excel download needs it.
  const { buildExportXlsx } = await import("../lib/tabularExcel");
  const { bytes, warnings } = buildExportXlsx({ sheetName: sentenceCase(label), rows, columns });
  return { blob: new Blob([bytes.slice().buffer], { type: XLSX_MIME_TYPE }), warnings };
}

/** Puts a warning in the file itself, above the first record, where nobody can miss it. */
function withPartialNote<T>(rows: T[], columns: Array<ExportColumn<T>>, note: string) {
  return {
    rows: [null, ...rows],
    columns: columns.map((column, index): ExportColumn<T | null> => ({
      ...column,
      value: (row) => (row === null ? (index === 0 ? note : null) : column.value(row)),
    })),
  };
}

type Loaded<T> = ExportRows<T> | "loading" | "failed";
type LoadRows<T> = (progress: ExportProgress) => Promise<ExportRows<T>>;

/** Every row the server will give, asked for each time the panel opens. */
function useExportRows<T>(open: boolean, items: T[], loadRows?: LoadRows<T>) {
  const [loaded, setLoaded] = useState<Loaded<T>>("loading");
  const [count, setCount] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const stopRef = useRef(() => {});
  const loadRef = useRef(loadRows);
  loadRef.current = loadRows;
  useEffect(() => {
    if (!open || !loadRef.current) return;
    let active = true;
    const stop = new AbortController();
    stopRef.current = () => stop.abort();
    setLoaded("loading");
    setCount(0);
    const onCount = (rows: number) => { if (active) setCount(rows); };
    loadRef.current({ onCount, signal: stop.signal }).then(
      (rows) => { if (active) setLoaded(rows); },
      () => { if (active) setLoaded("failed"); },
    );
    return () => {
      active = false;
      stop.abort();
    };
  }, [open, attempt]);
  const answer: Loaded<T> = loadRows ? loaded : { rows: items, stoppedAt: null };
  return { answer, count, stop: () => stopRef.current(), retry: () => setAttempt((tries) => tries + 1) };
}

/** Why the file will not hold every row, before anyone downloads it. */
function PartialExport({ why, onRetry }: { why: ExportRows<unknown>["why"]; onRetry: () => void }) {
  if (!why) {
    return (
      <p className="data-export-message">
        Only the newest records can be exported at once. Older ones are not in this file.
      </p>
    );
  }
  return (
    <p className="data-export-message" role={why === "failed" ? "alert" : "status"}>
      {why === "failed" ? "Could not load the remaining records." : "You stopped loading before all rows arrived."} Older records are
      not included in this file.{" "}
      <button className="link-button" type="button" onClick={onRetry}>
        {why === "failed" ? "Try again" : "Load all rows"}
      </button>
    </p>
  );
}

/** What a download would hold just now: its rows, its name, and its button. */
function exportChoice<T>(
  answer: Loaded<T>,
  getTimestamp: (item: T) => string,
  { fromDate, throughDate, filenameBase, format }: Record<"fromDate" | "throughDate" | "filenameBase", string> & { format: ExportFormat },
) {
  const { rows: available, stoppedAt, why }: ExportRows<T> =
    typeof answer === "object" ? answer : { rows: [], stoppedAt: null };
  const partial = mayMissRows(stoppedAt, fromDate);
  const rows = available.filter((item) => timestampInDateRange(getTimestamp(item), fromDate, throughDate));
  const counted = `${rows.length.toLocaleString()} ${rows.length === 1 ? "row" : "rows"}`;
  const range = exportRangeLabel(fromDate, throughDate);
  const extent = partial ? `${fromDate || throughDate ? `${range}-` : ""}newest-${rows.length}-only` : range;
  return {
    rows,
    partial,
    why,
    selected: `${rows.length.toLocaleString()} of ${available.length.toLocaleString()} rows selected`,
    note: `Newest ${counted} only. Older records are not in this file.`,
    buttonLabel: answer === "loading" ? "Download" : partial ? `Download newest ${counted} only` : `Download ${counted}`,
    filename: `${filenameBase}-${extent}.${format}`,
  };
}

/** How the gathering of rows stands, under the panel's title. */
function ExportStatus({ answer, count, selected }: { answer: Loaded<unknown>; count: number; selected: string }) {
  if (answer === "failed") return null;
  if (answer !== "loading") return <small>{selected}</small>;
  return <small role="status">Loading records…{count > 0 && ` ${count.toLocaleString()} so far.`}</small>;
}

function ExportFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <p className="data-export-message" role="alert">
      Could not load the full list, so nothing was exported.{" "}
      <button className="link-button" type="button" onClick={onRetry}>Try again</button>
    </p>
  );
}

function DownloadMessages({ problem, notice }: { problem: string | null; notice: string | null }) {
  return (
    <>
      {problem && <p className="data-export-message" role="alert">{problem}</p>}
      {notice && <p className="data-export-message" role="status">{notice}</p>}
    </>
  );
}

/** Builds the file in the chosen type and hands it over. */
function useDownload({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function download<T>(label: string, choice: ReturnType<typeof exportChoice<T>>, columns: Array<ExportColumn<T>>, format: ExportFormat) {
    setBusy(true);
    setProblem(null);
    setNotice(null);
    const file = choice.partial
      ? withPartialNote(choice.rows, columns, choice.note)
      : { rows: choice.rows as Array<T | null>, columns: columns as Array<ExportColumn<T | null>> };
    try {
      const { blob, warnings } =
        format === "csv"
          ? { blob: csvBlob(file.rows, file.columns), warnings: [] }
          : await excelFile(label, file.rows, file.columns);
      triggerBlobDownload(blob, choice.filename);
      if (warnings.length > 0) setNotice(`${warnings.join(" ")} The CSV file keeps the full text.`);
      else onDone();
    } catch {
      setProblem("Could not create the Excel file. Try again, or choose CSV instead.");
    } finally {
      setBusy(false);
    }
  }

  return { busy, problem, notice, download };
}

/** Export button for a list of records: pick dates and a file type, then download. */
export function DataExportControl<T>({
  label,
  filenameBase,
  items,
  loadRows,
  getTimestamp,
  columns,
}: {
  /** Names the records in lower case, such as "audit trail". */
  label: string;
  filenameBase: string;
  /** The rows on screen. They are the export when there is no `loadRows`. */
  items: T[];
  /** Asks the server for all the rows, under the same filters as the screen. */
  loadRows?: LoadRows<T>;
  getTimestamp: (item: T) => string;
  columns: Array<ExportColumn<T>>;
}) {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const [format, setFormat] = useState<ExportFormat>("xlsx");
  const [fromDate, setFromDate] = useState("");
  const [throughDate, setThroughDate] = useState("");
  const { busy, problem, notice, download } = useDownload({ onDone: () => setOpen(false) });
  const panelRef = useRef<HTMLDivElement>(null);
  useModalFocus(panelRef, open, () => setOpen(false));
  const { answer, count, stop, retry } = useExportRows(open, items, loadRows);
  // The button just pressed goes away; the panel keeps the keyboard.
  const inPanel = (action: () => void) => () => {
    panelRef.current?.focus();
    action();
  };
  const choice = exportChoice(answer, getTimestamp, { fromDate, throughDate, filenameBase, format });

  return (
    <div className="data-export-control">
      <button
        className="secondary-button compact"
        type="button"
        aria-label={`Export ${label}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-tooltip={`Choose dates and a file type, then download ${label}`}
        onClick={(event) => {
          setUp(opensUp(event.currentTarget, PANEL_HEIGHT));
          setOpen((value) => !value);
        }}
      >
        <Download size={14} /> Export
      </button>
      {open && (
        <div ref={panelRef} tabIndex={-1} className={`data-export-popover ${up ? "is-up" : ""}`} role="dialog" aria-label={`Export ${label}`}>
          <div>
            <strong>Export {label}</strong>
            <ExportStatus answer={answer} count={count} selected={choice.selected} />
          </div>
          <RailSwitch options={FORMAT_OPTIONS} value={format} onChange={setFormat} ariaLabel="File type" block />
          <label>
            From
            <input
              type="date"
              aria-label={`${label} start date`}
              value={fromDate}
              onChange={(event) => setFromDate(event.target.value)}
            />
          </label>
          <label>
            Through
            <input
              type="date"
              aria-label={`${label} end date`}
              value={throughDate}
              onChange={(event) => setThroughDate(event.target.value)}
            />
          </label>
          {answer === "loading" && count > 0 && (
            <button className="secondary-button compact" type="button" onClick={inPanel(stop)}>Stop loading</button>
          )}
          {choice.partial && <PartialExport why={choice.why} onRetry={inPanel(retry)} />}
          {answer === "failed" && <ExportFailed onRetry={inPanel(retry)} />}
          <DownloadMessages problem={problem} notice={notice} />
          <div className="data-export-actions">
            <button
              className="secondary-button compact"
              type="button"
              onClick={() => {
                setFromDate("");
                setThroughDate("");
              }}
            >
              All dates
            </button>
            <button
              className="primary-button compact"
              type="button"
              disabled={busy || choice.rows.length === 0}
              onClick={() => void download(label, choice, columns, format)}
            >
              {choice.buttonLabel}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
