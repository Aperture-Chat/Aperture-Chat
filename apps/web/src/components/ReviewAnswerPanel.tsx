import { Check, ChevronLeft, ChevronRight, Copy, LoaderCircle, RotateCcw, X } from "lucide-react";
import { useMemo, useRef } from "react";
import type { ReviewCell, ReviewColumn, ReviewDocument } from "../lib/api/review";
import { citationLocationLabel, type DocumentRequest } from "../lib/citationTargets";
import { plainAnswer, reviewChatCitation, UNAVAILABLE_DOCUMENT } from "../lib/review";
import { useCopyFeedback } from "../lib/useCopyFeedback";
import { useModalFocus } from "../lib/useModalFocus";
import { CitationMarkerContext } from "./CitationMarker";
import { Markdown } from "./Markdown";
import { StableLabel } from "./Primitives";

function Sources({ cell, onOpenDocument }: { cell: ReviewCell; onOpenDocument: (request: DocumentRequest) => void }) {
  if (cell.citations.length === 0) return null;
  return (
    <section className="review-sources" aria-label="Where this comes from">
      <h3>Where this comes from</h3>
      <ul>
        {cell.citations.map((citation) => {
          const place = citationLocationLabel(reviewChatCitation(citation));
          return (
            <li key={`${citation.chunk_id}-${citation.k_index}`}>
              <button
                className="review-source"
                type="button"
                onClick={() =>
                  onOpenDocument({
                    kind: "document",
                    configId: citation.knowledge_config_id,
                    documentId: citation.document_id,
                    chunkId: citation.chunk_id,
                    pageHint: citation.page_start,
                  })
                }
              >
                <span className="review-source-mark">K{citation.k_index}</span>
                <span>{citation.source_name}{place ? `, ${place}` : ""}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const COVERAGE_NOTES = {
  whole: "The model read the whole document.",
  passages: "This is a long document, so the model read the opening and the most relevant passages rather than the entire file.",
} as const;

function CompleteAnswer({
  cell,
  modelName,
  onOpenDocument,
}: {
  cell: ReviewCell;
  modelName: string | null;
  onOpenDocument: (request: DocumentRequest) => void;
}) {
  const scope = useMemo(
    () => ({ citations: cell.citations.map(reviewChatCitation), onOpen: onOpenDocument }),
    [cell.citations, onOpenDocument],
  );
  return (
    <>
      {cell.not_found && <p className="review-answer-lead">The model found no answer to this in the document.</p>}
      <div className="review-answer">
        <CitationMarkerContext.Provider value={scope}>
          <Markdown content={cell.answer ?? ""} deferDiagrams />
        </CitationMarkerContext.Provider>
      </div>
      <Sources cell={cell} onOpenDocument={onOpenDocument} />
      <p className="review-answer-note">
        {cell.coverage && `${COVERAGE_NOTES[cell.coverage]} `}
        {modelName && `Answered by ${modelName}. `}
        AI can make mistakes, so check the source before you rely on an answer.
      </p>
    </>
  );
}

const NOT_ASKED = "This question has not been asked yet.";

function waitingWords(status: ReviewCell["status"], tableRunning: boolean): string | null {
  if (status === "running") return "Reading the document…";
  return tableRunning && status === "pending" ? "Waiting for its turn…" : null;
}

function AnswerBody(props: {
  cell: ReviewCell | undefined;
  running: boolean;
  modelName: string | null;
  onOpenDocument: (request: DocumentRequest) => void;
}) {
  const { cell, running } = props;
  if (!cell) return <p className="review-pick-note">{NOT_ASKED}</p>;
  if (cell.status === "complete") return <CompleteAnswer {...props} cell={cell} />;
  if (cell.status === "failed") {
    return (
      <div className="ws-notice is-danger" role="status">
        <span>{cell.error || "This question could not be answered."}</span>
      </div>
    );
  }
  const waiting = waitingWords(cell.status, running);
  if (!waiting) return <p className="review-pick-note">{cell.error || NOT_ASKED}</p>;
  return (
    <p className="review-pick-note" role="status">
      <LoaderCircle className="is-spinning" size={15} />
      {waiting}
    </p>
  );
}

const COPY_LABELS = { idle: "Copy answer", copied: "Copied", failed: "Could not copy" } as const;

function CopyAnswer({ answer }: { answer: string }) {
  const { status, copy } = useCopyFeedback();
  return (
    <button className="secondary-button compact-button" type="button" onClick={() => void copy(answer)}>
      {status === "copied" ? <Check size={14} /> : <Copy size={14} />}
      <StableLabel label={COPY_LABELS[status]} reserve={Object.values(COPY_LABELS)} />
    </button>
  );
}

export type ReviewPlace = { document: ReviewDocument; column: ReviewColumn };

/** One answer in full, with where it came from. */
export function ReviewAnswerPanel({
  place,
  cell,
  running,
  modelName,
  position,
  asking,
  problem,
  onStep,
  onAskAgain,
  onOpenDocument,
  onClose,
}: {
  place: ReviewPlace;
  cell: ReviewCell | undefined;
  running: boolean;
  modelName: string | null;
  position: { index: number; count: number };
  asking: boolean;
  problem: string | null;
  onStep: (step: number) => void;
  onAskAgain: (() => void) | null;
  onOpenDocument: (request: DocumentRequest) => void;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLElement | null>(null);
  useModalFocus(panelRef, true, onClose);
  const documentName = place.document.name ?? UNAVAILABLE_DOCUMENT;
  return (
    <div className="review-panel-layer">
      <button className="dv-backdrop" type="button" aria-label="Close answer" tabIndex={-1} onClick={onClose} />
      <section className="review-panel" ref={panelRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`${place.column.label}: ${documentName}`}>
        <header className="review-panel-head">
          <div>
            <h2>{place.column.label}</h2>
            <p>{documentName}</p>
          </div>
          <button className="icon-button" type="button" aria-label="Close" onClick={onClose}><X size={16} /></button>
        </header>
        <div className="review-panel-body">
          <p className="review-asked"><span>Question</span>{place.column.question}</p>
          <AnswerBody cell={cell} running={running} modelName={modelName} onOpenDocument={onOpenDocument} />
          {problem && <div className="ws-notice is-warning" role="alert"><span>{problem}</span></div>}
        </div>
        <footer className="review-panel-foot">
          {cell?.status === "complete" && <CopyAnswer answer={plainAnswer(cell.answer ?? "")} />}
          {onAskAgain && (
            <button className="secondary-button compact-button" type="button" disabled={asking} onClick={onAskAgain}>
              <RotateCcw size={14} /> Ask again
            </button>
          )}
          <span className="ws-spacer" />
          <button className="icon-button" type="button" aria-label="Previous answer" disabled={position.index === 0} onClick={() => onStep(-1)}>
            <ChevronLeft size={16} />
          </button>
          <span className="review-panel-place">{position.index + 1} of {position.count}</span>
          <button className="icon-button" type="button" aria-label="Next answer" disabled={position.index === position.count - 1} onClick={() => onStep(1)}>
            <ChevronRight size={16} />
          </button>
        </footer>
      </section>
    </div>
  );
}
