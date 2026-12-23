import { AlertTriangle, ArrowLeft, Copy, Download, FileText, LoaderCircle, PenLine, Play, RotateCcw, Square, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import {
  askReviewCellAgain,
  createReview,
  deleteReview,
  getReview,
  loadReviewExport,
  runReview,
  stopReview,
  updateReview,
  type ReviewCell,
  type ReviewColumn,
  type ReviewDetail,
  type ReviewDocument,
  type ReviewExportFormat,
} from "../lib/api/review";
import { tellIfAway } from "../lib/awayNotice";
import { triggerBlobDownload } from "../lib/clipboard";
import {
  answeredCount,
  cellKey,
  cellsByPlace,
  cellView,
  failureReasons,
  progressSentence,
  reviewFieldsFrom,
  reviewFileName,
  reviewFormFrom,
  reviewSize,
  startLabel,
  UNAVAILABLE_DOCUMENT,
  type ReviewForm,
} from "../lib/review";
import type { BootstrapData, ModelConfig } from "../lib/types";
import { OverflowMenu } from "./AgentWorkspaceConsole";
import { useKnowledgeDocumentViewer } from "./KnowledgeDocumentViewerHost";
import { ReviewAnswerPanel, type ReviewPlace } from "./ReviewAnswerPanel";
import { ReviewEditor, type ReviewEditorAction } from "./ReviewEditor";

/** How often a table that is being answered is read again. */
const WORKING_POLL_MS = 1_500;
/** Slower cadence in a background tab so Answer alerts still fire when a run ends. */
const HIDDEN_POLL_MS = 5_000;

const errorText = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong. Please try again.");

/** The table and its answers, read again while answers are still coming. */
function useReviewDetail(userId: string, reviewId: string) {
  const [detail, setDetail] = useState<ReviewDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const latest = useRef(0);
  const reading = useRef(false);
  const reload = useCallback(async () => {
    const turn = ++latest.current;
    reading.current = true;
    try {
      const next = await getReview(userId, reviewId);
      // A slow earlier answer never replaces a later one.
      if (turn !== latest.current) return;
      setDetail(next);
      setLoadError(null);
    } catch (error) {
      if (turn === latest.current) setLoadError(errorText(error));
    } finally {
      if (turn === latest.current) reading.current = false;
    }
  }, [userId, reviewId]);
  useEffect(() => {
    void reload();
    return () => {
      latest.current += 1;
    };
  }, [reload]);
  const running = detail?.matrix.status === "running";
  useEffect(() => {
    if (!running) return;
    let timer: number | undefined;
    const poll = () => {
      if (!reading.current) void reload();
    };
    const schedule = () => {
      window.clearInterval(timer);
      const delay = document.visibilityState === "hidden" ? HIDDEN_POLL_MS : WORKING_POLL_MS;
      timer = window.setInterval(poll, delay);
    };
    const onVisibility = () => {
      if (document.visibilityState !== "hidden") poll();
      schedule();
    };
    schedule();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [running, reload]);
  return { detail, loadError, reload };
}

/** Says once that a run being watched is over: to a screen reader, and to
 * someone who has turned to other work. */
function useFinishedAnnouncement(userId: string, detail: ReviewDetail): string {
  const [message, setMessage] = useState("");
  const wasRunning = useRef(false);
  useEffect(() => {
    const running = detail.matrix.status === "running";
    if (wasRunning.current && !running) {
      const stopped = detail.progress.waiting > 0;
      setMessage(`${stopped ? "Stopped" : "Finished"}. ${progressSentence(detail.progress)}.`);
      tellIfAway(userId, stopped ? "Your review has stopped." : "Your review is finished.", () => undefined);
    }
    if (running) setMessage("");
    wasRunning.current = running;
  }, [detail, userId]);
  return message;
}

function TableCell({
  column,
  documentName,
  cell,
  running,
  onOpen,
}: {
  column: ReviewColumn;
  documentName: string;
  cell: ReviewCell | undefined;
  running: boolean;
  onOpen: () => void;
}) {
  const view = cellView(cell, running);
  return (
    <td role="cell" data-heading={column.label}>
      <button
        type="button"
        className={`review-cell is-${view.tone}`}
        aria-label={`${column.label}, ${documentName}: ${view.text}`}
        data-tooltip="Open this answer"
        onClick={onOpen}
      >
        {view.tone === "working" && <LoaderCircle className={cell?.status === "running" ? "is-spinning" : undefined} size={13} aria-hidden="true" />}
        <span>{view.text}</span>
      </button>
    </td>
  );
}

function DocumentName({ document, onOpen }: { document: ReviewDocument; onOpen: () => void }) {
  if (!document.available) return <span className="review-document is-gone">{UNAVAILABLE_DOCUMENT}</span>;
  return (
    <button type="button" className="review-document" data-tooltip="Open this document" onClick={onOpen}>
      <FileText size={15} aria-hidden="true" />
      <span>{document.name}</span>
    </button>
  );
}

function AnswersTable({
  detail,
  onOpenCell,
  onOpenDocument,
}: {
  detail: ReviewDetail;
  onOpenCell: (place: ReviewPlace) => void;
  onOpenDocument: (document: ReviewDocument) => void;
}) {
  const cells = useMemo(() => cellsByPlace(detail.cells), [detail.cells]);
  const running = detail.matrix.status === "running";
  return (
    <div className="review-table-scroll">
      {/* The roles are written out because a phone lays the table out as
          blocks, and browsers then forget that it is a table. */}
      <table className="review-table" role="table" aria-label={detail.matrix.name}>
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" scope="col">Document</th>
            {detail.matrix.columns.map((column) => (
              <th key={column.id} role="columnheader" scope="col">
                <span data-tooltip={column.question}>{column.label}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {detail.documents.map((document) => (
            <tr key={document.id} role="row">
              <th role="rowheader" scope="row">
                <DocumentName document={document} onOpen={() => onOpenDocument(document)} />
              </th>
              {document.available ? (
                detail.matrix.columns.map((column) => (
                  <TableCell
                    key={column.id}
                    column={column}
                    documentName={document.name ?? ""}
                    cell={cells.get(cellKey(document.id, column.id))}
                    running={running}
                    onOpen={() => onOpenCell({ document, column })}
                  />
                ))
              ) : (
                <td role="cell" className="review-gone" colSpan={detail.matrix.columns.length}>
                  This document was deleted or is no longer accessible. Edit the review to remove it.
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Every answer the reader can open, across each row in turn. */
function placesOf(detail: ReviewDetail): ReviewPlace[] {
  return detail.documents
    .filter((document) => document.available)
    .flatMap((document) => detail.matrix.columns.map((column) => ({ document, column })));
}

const samePlace = (a: ReviewPlace, b: ReviewPlace) => a.document.id === b.document.id && a.column.id === b.column.id;

/** Above the table, so a reason shared by many cells is read once. */
function FailureNotice({ detail }: { detail: ReviewDetail }) {
  const reasons = failureReasons(detail.cells);
  if (reasons.length === 0) return null;
  return (
    <div className="ws-notice is-warning" role="status">
      <AlertTriangle size={16} />
      <span>
        {reasons.map(({ reason, count }) => (
          <span key={reason} className="review-failure">
            <strong>{count === 1 ? "1 question" : `${count.toLocaleString()} questions`} could not be answered.</strong> {reason}
          </span>
        ))}
      </span>
    </div>
  );
}

function ProgressLine({ detail }: { detail: ReviewDetail }) {
  const { progress, matrix } = detail;
  const done = answeredCount(progress) + progress.failed;
  return (
    <div className="review-progress">
      <span>{progressSentence(progress)}</span>
      {matrix.status === "running" && (
        <div
          className="review-progress-track"
          role="progressbar"
          aria-label="Answers given"
          aria-valuemin={0}
          aria-valuemax={progress.total}
          aria-valuenow={done}
        >
          <span style={{ width: `${progress.total ? (done / progress.total) * 100 : 0}%` }} />
        </div>
      )}
    </div>
  );
}

type Actions = {
  onStart: () => void;
  onStop: () => void;
  onAskAll: () => void;
  onExport: (format: ReviewExportFormat) => void;
  onEdit: () => void;
  onCopy: () => void;
  onDelete: () => void;
};

function TableActions({ detail, busy, ...actions }: Actions & { detail: ReviewDetail; busy: boolean }) {
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const running = detail.matrix.status === "running";
  const start = running ? null : startLabel(detail.progress);
  const hasAnswers = answeredCount(detail.progress) > 0;
  const choose = (action: () => void) => () => {
    setOpenMenu(null);
    action();
  };
  return (
    <div className="review-actions">
      {running && (
        <button className="secondary-button" type="button" disabled={busy} onClick={actions.onStop}><Square size={13} /> Stop</button>
      )}
      {start && (
        <button className="primary-button" type="button" disabled={busy} onClick={actions.onStart}><Play size={14} /> {start}</button>
      )}
      <button className="secondary-button" type="button" disabled={busy || !hasAnswers} onClick={() => actions.onExport("xlsx")}>
        <Download size={14} /> Excel
      </button>
      <button className="secondary-button" type="button" disabled={busy || running} onClick={actions.onEdit}><PenLine size={14} /> Edit</button>
      <OverflowMenu id="review" label="More actions for this review" openMenu={openMenu} setOpenMenu={setOpenMenu}>
        <button type="button" role="menuitem" disabled={!hasAnswers} onClick={choose(() => actions.onExport("csv"))}><Download size={15} /> Download as CSV</button>
        <button type="button" role="menuitem" disabled={running || !hasAnswers} onClick={choose(actions.onAskAll)}><RotateCcw size={15} /> Ask everything again</button>
        <button type="button" role="menuitem" onClick={choose(actions.onCopy)}><Copy size={15} /> Make a copy</button>
        <button type="button" role="menuitem" className="is-danger" disabled={running} onClick={choose(actions.onDelete)}><Trash2 size={15} /> Delete</button>
      </OverflowMenu>
    </div>
  );
}

function BackToReviews({ onBack }: { onBack: () => void }) {
  return <button className="agent-editor-back" type="button" onClick={onBack}><ArrowLeft size={15} /> All reviews</button>;
}

function ReviewUnavailable({ message, onBack, onRetry }: { message: string; onBack: () => void; onRetry: () => void }) {
  return (
    <>
      <BackToReviews onBack={onBack} />
      <div className="ws-empty">
        <span className="ws-empty-icon"><AlertTriangle size={24} /></span>
        <h2>Couldn't open this review</h2>
        <p>{message}</p>
        <div className="ws-empty-actions">
          <button className="secondary-button compact-button" type="button" onClick={onRetry}>Try again</button>
        </div>
      </div>
    </>
  );
}

/** What can be done to one review. Each runs once at a time, says what went
 * wrong, and then shows the table as the server now has it. */
function useReviewActions(userId: string, reviewId: string, reload: () => Promise<void>, startProblem: string | null) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(startProblem);
  const act = async (action: () => Promise<unknown>, { stays = true } = {}): Promise<boolean> => {
    setBusy(true);
    setProblem(null);
    try {
      await action();
      if (stays) await reload();
      return true;
    } catch (error) {
      setProblem(errorText(error));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const run = (scope: "all" | "missing") => act(() => runReview(userId, reviewId, scope));
  return {
    busy,
    problem,
    clearProblem: () => setProblem(null),
    act,
    run,
    stop: () => act(() => stopReview(userId, reviewId)),
    askAgain: (cellId: string) => act(() => askReviewCellAgain(userId, reviewId, cellId)),
    askAll: async () => {
      if (window.confirm("Ask every question again? This will replace your current answers.")) await run("all");
    },
    download: (name: string, format: ReviewExportFormat) =>
      act(async () => triggerBlobDownload(await loadReviewExport(userId, reviewId, format), reviewFileName(name, format))),
  };
}

type ReviewActions = ReturnType<typeof useReviewActions>;

async function copyOfReview(userId: string, detail: ReviewDetail): Promise<string> {
  const documents = detail.documents.filter((document) => document.available);
  const fields = reviewFieldsFrom(reviewFormFrom({ ...detail, documents }));
  return (await createReview(userId, { ...fields, name: `${fields.name.slice(0, 150)} (copy)` })).id;
}

function ProblemNotice({ message, onDismiss }: { message: string; onDismiss: (() => void) | null }) {
  return (
    <div className="ws-notice is-danger" role="alert">
      <AlertTriangle size={16} />
      <span>{message}</span>
      {onDismiss && <button className="icon-button" type="button" aria-label="Dismiss" onClick={onDismiss}><X size={14} /></button>}
    </div>
  );
}

/** The answer that is open, with the ones before and after it a step away. */
function OpenAnswer({
  data,
  detail,
  place,
  actions,
  onPlace,
  onOpenDocument,
}: {
  data: BootstrapData;
  detail: ReviewDetail;
  place: ReviewPlace;
  actions: ReviewActions;
  onPlace: (place: ReviewPlace | null) => void;
  onOpenDocument: ComponentProps<typeof ReviewAnswerPanel>["onOpenDocument"];
}) {
  const places = placesOf(detail);
  const index = places.findIndex((item) => samePlace(item, place));
  const open = places[index];
  const cell = cellsByPlace(detail.cells).get(cellKey(open.document.id, open.column.id));
  const running = detail.matrix.status === "running";
  return (
    <ReviewAnswerPanel
      place={open}
      cell={cell}
      running={running}
      modelName={data.models.find((model) => model.id === cell?.model_id)?.name ?? null}
      position={{ index, count: places.length }}
      asking={actions.busy}
      problem={actions.problem}
      onStep={(step) => {
        actions.clearProblem();
        onPlace(places[index + step] ?? open);
      }}
      onAskAgain={cell && !running ? () => void actions.askAgain(cell.id) : null}
      onOpenDocument={onOpenDocument}
      onClose={() => onPlace(null)}
    />
  );
}

type TableViewProps = {
  data: BootstrapData;
  models: ModelConfig[];
  reviewId: string;
  /** Why a review that was just saved did not start. */
  startProblem: string | null;
  onOpenReview: (reviewId: string | null) => void;
  onDataChange: (update: (current: BootstrapData) => BootstrapData) => void;
};

/** One review: its table, its answers, and everything done to them. */
export function ReviewTableView(props: TableViewProps) {
  const userId = props.data.me.id;
  const { detail, loadError, reload } = useReviewDetail(userId, props.reviewId);
  const actions = useReviewActions(userId, props.reviewId, reload, props.startProblem);
  const [editing, setEditing] = useState<ReviewForm | null>(null);

  if (!detail) {
    return loadError ? (
      <ReviewUnavailable message={loadError} onBack={() => props.onOpenReview(null)} onRetry={() => void reload()} />
    ) : (
      <p className="review-pick-note" role="status"><LoaderCircle className="is-spinning" size={15} /> Loading review…</p>
    );
  }
  const edit = (form: ReviewForm | null) => {
    actions.clearProblem();
    setEditing(form);
  };
  return editing ? (
    <EditReview {...props} detail={detail} initial={editing} actions={actions} reload={reload} onDone={() => edit(null)} />
  ) : (
    <ReviewTable {...props} detail={detail} loadError={loadError} actions={actions} onEdit={() => edit(reviewFormFrom(detail))} />
  );
}

function EditReview({
  data,
  models,
  reviewId,
  onDataChange,
  detail,
  initial,
  actions,
  reload,
  onDone,
}: TableViewProps & {
  detail: ReviewDetail;
  initial: ReviewForm;
  actions: ReviewActions;
  reload: () => Promise<void>;
  onDone: () => void;
}) {
  const [saving, setSaving] = useState<ReviewEditorAction | null>(null);
  const userId = data.me.id;
  const save = async (form: ReviewForm, action: ReviewEditorAction) => {
    setSaving(action);
    let runNext = false;
    const saved = await actions.act(async () => {
      const matrix = await updateReview(userId, reviewId, reviewFieldsFrom(form, detail.matrix.knowledge_config_ids));
      runNext = action === "run" && matrix.status !== "complete";
    });
    setSaving(null);
    if (!saved) return void reload();
    onDone();
    if (runNext) await actions.run("missing");
  };
  return (
    <ReviewEditor
      data={data}
      models={models}
      initial={initial}
      editing
      pending={saving}
      error={actions.problem}
      onSubmit={(form, action) => void save(form, action)}
      onCancel={onDone}
      onDataChange={onDataChange}
    />
  );
}

type TableProps = TableViewProps & { detail: ReviewDetail; actions: ReviewActions; onEdit: () => void };

function ReviewHead({ data, models, onOpenReview, detail, actions, onEdit }: TableProps) {
  const userId = data.me.id;
  const { matrix } = detail;
  const remove = async () => {
    if (!window.confirm(`Delete “${matrix.name}”? All answers in this review will be deleted. Your original documents will stay in the Library.`)) return;
    if (await actions.act(() => deleteReview(userId, matrix.id), { stays: false })) onOpenReview(null);
  };
  const copy = () => actions.act(async () => onOpenReview(await copyOfReview(userId, detail)), { stays: false });
  return (
    <div className="review-head">
      <BackToReviews onBack={() => onOpenReview(null)} />
      <div className="review-title">
        <h1>{matrix.name}</h1>
        <p>{reviewSize(matrix)} · {models.find((model) => model.id === matrix.model_id)?.name ?? "The saved model is no longer available"}</p>
      </div>
      <TableActions
        detail={detail}
        busy={actions.busy}
        onStart={() => void actions.run("missing")}
        onStop={() => void actions.stop()}
        onAskAll={() => void actions.askAll()}
        onExport={(format) => void actions.download(matrix.name, format)}
        onEdit={onEdit}
        onCopy={() => void copy()}
        onDelete={() => void remove()}
      />
    </div>
  );
}

function ReviewTable({ loadError, ...props }: TableProps & { loadError: string | null }) {
  const { data, detail, actions } = props;
  const announcement = useFinishedAnnouncement(data.me.id, detail);
  const [place, setPlace] = useState<ReviewPlace | null>(null);
  const { openDocument, documentViewerLayer } = useKnowledgeDocumentViewer(data.me.id);
  // A document taken away while its answer was open takes the answer with it.
  const open = place && placesOf(detail).some((item) => samePlace(item, place)) ? place : null;
  const problem = actions.problem ?? loadError;
  return (
    <>
      <ReviewHead {...props} />
      <ProgressLine detail={detail} />
      <div className="sr-status" role="status">{announcement}</div>
      {problem && !open && <ProblemNotice message={problem} onDismiss={actions.problem ? actions.clearProblem : null} />}
      <FailureNotice detail={detail} />
      <AnswersTable
        detail={detail}
        onOpenCell={(next) => {
          actions.clearProblem();
          setPlace(next);
        }}
        onOpenDocument={(document) =>
          openDocument({ kind: "document", configId: document.knowledge_config_id ?? "", documentId: document.id, chunkId: null })
        }
      />
      {open && (
        <OpenAnswer data={data} detail={detail} place={open} actions={actions} onPlace={setPlace} onOpenDocument={openDocument} />
      )}
      {documentViewerLayer}
    </>
  );
}
