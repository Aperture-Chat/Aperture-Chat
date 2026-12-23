import { AlertTriangle, ChevronRight, ListChecks, LoaderCircle, Plus, Search, Table2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createReview, listReviews, runReview, type ReviewListItem } from "../lib/api/review";
import { preferredModel } from "../lib/modelAccess";
import {
  canUseReviews,
  emptyReviewForm,
  QUESTION_SETS,
  reviewFieldsFrom,
  reviewModels,
  reviewSize,
  reviewState,
  type QuestionSet,
  type ReviewForm,
} from "../lib/review";
import type { BootstrapData, ModelConfig } from "../lib/types";
import { startVisibleInterval } from "../lib/visibleInterval";
import { ReviewEditor, type ReviewEditorAction } from "./ReviewEditor";
import { ReviewTableView } from "./ReviewTableView";
import "../review.css";

const LIST_POLL_MS = 4_000;

const errorText = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong. Please try again.");

function changedOn(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function useReviews(userId: string) {
  const [reviews, setReviews] = useState<ReviewListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setReviews(await listReviews(userId));
      setError(null);
    } catch (reason) {
      setError(errorText(reason));
    }
  }, [userId]);
  useEffect(() => void load(), [load]);
  const running = reviews?.some((review) => review.status === "running") ?? false;
  useEffect(() => (running ? startVisibleInterval(() => void load(), LIST_POLL_MS) : undefined), [running, load]);
  return { reviews, error, load };
}

function ReviewRow({ review, onOpen }: { review: ReviewListItem; onOpen: () => void }) {
  const state = reviewState(review);
  return (
    <li>
      <button className="review-row" type="button" onClick={onOpen}>
        <span className="ws-card-icon" aria-hidden="true"><Table2 size={18} /></span>
        <span className="review-row-text">
          <strong>{review.name}</strong>
          <small>{reviewSize(review)} · Updated {changedOn(review.updated_at)}</small>
        </span>
        <span className={`ws-badge is-${state.tone}`}>{state.label}</span>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
    </li>
  );
}

function FirstReview({ disabled, onCreate }: { disabled: boolean; onCreate: (set?: QuestionSet) => void }) {
  return (
    <div className="ws-empty">
      <span className="ws-empty-icon"><Table2 size={24} /></span>
      <h2>Review multiple documents at once</h2>
      <p>
        Choose your documents, write your questions once, and get a table with answers from every file — each linked to its
        source page. Start with a ready-made question set or write your own.
      </p>
      <div className="ws-empty-actions">
        <button className="primary-button compact-button" type="button" disabled={disabled} onClick={() => onCreate()}>
          <Plus size={16} /> New review
        </button>
      </div>
      {!disabled && (
        <div className="ws-starters" role="group" aria-label="Ready-made questions">
          {QUESTION_SETS.map((set) => (
            <button key={set.key} className="ws-starter" type="button" onClick={() => onCreate(set)}>
              <span className="ws-starter-icon"><ListChecks size={16} /></span>
              <span>
                <strong>{set.name}</strong>
                <small>{set.summary}</small>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ReviewList({
  reviews,
  disabled,
  onCreate,
  onOpen,
}: {
  reviews: ReviewListItem[];
  disabled: boolean;
  onCreate: () => void;
  onOpen: (reviewId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const wanted = query.trim().toLowerCase();
  const shown = reviews.filter((review) => review.name.toLowerCase().includes(wanted));
  return (
    <>
      <div className="ws-toolbar">
        <label className="ws-search">
          <Search size={15} aria-hidden="true" />
          <input type="search" value={query} placeholder="Search reviews" aria-label="Search reviews" onChange={(event) => setQuery(event.target.value)} />
        </label>
        <div className="ws-toolbar-actions">
          <button className="primary-button compact-button" type="button" disabled={disabled} onClick={onCreate}>
            <Plus size={16} /> New review
          </button>
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="ws-no-results">No reviews match your search.</p>
      ) : (
        <ul className="review-rows" aria-label="Your reviews">
          {shown.map((review) => <ReviewRow key={review.id} review={review} onOpen={() => onOpen(review.id)} />)}
        </ul>
      )}
    </>
  );
}

function Notice({ children }: { children: string }) {
  return (
    <div className="ws-notice is-warning" role="status">
      <AlertTriangle size={16} />
      <span>{children}</span>
    </div>
  );
}

type AllReviewsProps = {
  data: BootstrapData;
  models: ModelConfig[];
  /** `startProblem` says why a review that was just saved did not start. */
  onOpenReview: (reviewId: string, startProblem?: string | null) => void;
  onDataChange: (update: (current: BootstrapData) => BootstrapData) => void;
};

function NewReview({ data, models, initial, onOpenReview, onDataChange, onCancel }: AllReviewsProps & { initial: ReviewForm; onCancel: () => void }) {
  const userId = data.me.id;
  const [pending, setPending] = useState<ReviewEditorAction | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async (form: ReviewForm, action: ReviewEditorAction) => {
    setPending(action);
    setProblem(null);
    try {
      const created = await createReview(userId, reviewFieldsFrom(form));
      // The review is saved either way. If it cannot start, its own page says
      // why and offers to start it again.
      const startProblem = action === "run" ? await runReview(userId, created.id, "all").then(() => null, errorText) : null;
      onOpenReview(created.id, startProblem);
    } catch (reason) {
      setProblem(errorText(reason));
      setPending(null);
    }
  };
  return (
    <ReviewEditor
      data={data}
      models={models}
      initial={initial}
      editing={false}
      pending={pending}
      error={problem}
      onSubmit={(form, action) => void submit(form, action)}
      onCancel={onCancel}
      onDataChange={onDataChange}
    />
  );
}

function SavedReviews({
  userId,
  disabled,
  onCreate,
  onOpen,
}: {
  userId: string;
  disabled: boolean;
  onCreate: (set?: QuestionSet) => void;
  onOpen: (reviewId: string) => void;
}) {
  const { reviews, error, load } = useReviews(userId);
  return (
    <>
      {error && (
        <div className="ws-notice is-danger" role="alert">
          <AlertTriangle size={16} />
          <span>{error}</span>
          <button className="link-button" type="button" onClick={() => void load()}>Try again</button>
        </div>
      )}
      {!reviews && !error && (
        <p className="review-pick-note" role="status"><LoaderCircle className="is-spinning" size={15} /> Loading your reviews…</p>
      )}
      {reviews?.length === 0 && <FirstReview disabled={disabled} onCreate={onCreate} />}
      {reviews && reviews.length > 0 && <ReviewList reviews={reviews} disabled={disabled} onCreate={() => onCreate()} onOpen={onOpen} />}
    </>
  );
}

function AllReviews(props: AllReviewsProps) {
  const { data, models, onOpenReview } = props;
  const [form, setForm] = useState<ReviewForm | null>(null);
  const noModels = models.length === 0;
  if (form) return <NewReview {...props} initial={form} onCancel={() => setForm(null)} />;
  return (
    <>
      <header className="console-header">
        <div>
          <h1>Review</h1>
          <p>Ask the same questions across multiple documents at once. Every answer shows where in the document it was found.</p>
        </div>
      </header>
      {noModels && <Notice>No model is available to you yet. Ask your administrator to share one with your group.</Notice>}
      <SavedReviews
        userId={data.me.id}
        disabled={noModels}
        onCreate={(set) => setForm(emptyReviewForm(preferredModel(models)?.id ?? "", set))}
        onOpen={onOpenReview}
      />
    </>
  );
}

/** Review: the same questions asked of many documents, as a table. */
export function ReviewConsole({
  data,
  reviewId,
  onOpenReview,
  onDataChange,
}: {
  data: BootstrapData;
  reviewId?: string;
  /** Null returns to the list. */
  onOpenReview: (reviewId: string | null) => void;
  onDataChange: (update: (current: BootstrapData) => BootstrapData) => void;
}) {
  const models = useMemo(() => reviewModels(data), [data]);
  const [startProblem, setStartProblem] = useState<{ reviewId: string; message: string } | null>(null);
  const shared = {
    data,
    models,
    onDataChange,
    onOpenReview: (nextId: string | null, problem: string | null = null) => {
      setStartProblem(nextId && problem ? { reviewId: nextId, message: problem } : null);
      onOpenReview(nextId);
    },
  };
  return (
    <div className="console-page feature-console-page review-page">
      {!canUseReviews(data) ? (
        <Notice>Your group doesn't have access to Knowledge yet, which is needed for reviews. Ask your administrator to enable it.</Notice>
      ) : reviewId ? (
        <ReviewTableView
          key={reviewId}
          {...shared}
          reviewId={reviewId}
          startProblem={startProblem?.reviewId === reviewId ? startProblem.message : null}
        />
      ) : (
        <AllReviews {...shared} />
      )}
    </div>
  );
}
