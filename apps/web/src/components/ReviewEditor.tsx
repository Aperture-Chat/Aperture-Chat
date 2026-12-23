import { AlertTriangle, ArrowDown, ArrowUp, LoaderCircle, Plus, Trash2, X } from "lucide-react";
import { useId, useState } from "react";
import type { ReviewAnswerFormat } from "../lib/api/review";
import {
  addQuestionSet,
  ANSWER_FORMATS,
  answersNeeded,
  blankQuestion,
  isBlankQuestion,
  MAX_REVIEW_LABEL_CHARS,
  MAX_REVIEW_NAME_CHARS,
  MAX_REVIEW_QUESTION_CHARS,
  MAX_REVIEW_QUESTIONS,
  QUESTION_SETS,
  questionHeading,
  reviewFormProblem,
  type QuestionDraft,
  type ReviewForm,
} from "../lib/review";
import type { BootstrapData, ModelConfig } from "../lib/types";
import { ReviewDocumentPicker } from "./ReviewDocumentPicker";
import { SelectControl } from "./SelectControl";

function QuestionRow({
  question,
  index,
  count,
  isNew,
  onChange,
  onMove,
  onRemove,
}: {
  question: QuestionDraft;
  index: number;
  count: number;
  /** Just added, so the writing starts here and not on the button. */
  isNew: boolean;
  onChange: (patch: Partial<QuestionDraft>) => void;
  onMove: (step: number) => void;
  onRemove: () => void;
}) {
  const number = index + 1;
  return (
    <li className="review-question">
      <span className="chain-editor-num" aria-hidden="true">{number}</span>
      <div className="review-question-fields">
        <textarea
          rows={2}
          autoFocus={isNew}
          value={question.question}
          maxLength={MAX_REVIEW_QUESTION_CHARS}
          aria-label={`Question ${number}`}
          placeholder="What do you want to know about each document?"
          onChange={(event) => onChange({ question: event.target.value })}
        />
        <div className="review-question-options">
          <input
            value={question.label}
            maxLength={MAX_REVIEW_LABEL_CHARS}
            aria-label={`Column heading for question ${number}`}
            placeholder={question.question.trim() ? questionHeading({ label: "", question: question.question }) : "Column heading (optional)"}
            onChange={(event) => onChange({ label: event.target.value })}
          />
          <SelectControl
            aria-label={`Answer format for question ${number}`}
            value={question.answer_format}
            onChange={(event) => onChange({ answer_format: event.target.value as ReviewAnswerFormat })}
          >
            {ANSWER_FORMATS.map((format) => <option key={format.value} value={format.value}>{format.label}</option>)}
          </SelectControl>
        </div>
      </div>
      <div className="chain-editor-actions">
        <button className="icon-button" type="button" aria-label={`Move question ${number} up`} disabled={index === 0} onClick={() => onMove(-1)}>
          <ArrowUp size={14} />
        </button>
        <button className="icon-button" type="button" aria-label={`Move question ${number} down`} disabled={index === count - 1} onClick={() => onMove(1)}>
          <ArrowDown size={14} />
        </button>
        <button className="icon-button" type="button" aria-label={`Remove question ${number}`} disabled={count === 1} onClick={onRemove}>
          <Trash2 size={14} />
        </button>
      </div>
    </li>
  );
}

function moved(questions: QuestionDraft[], index: number, step: number): QuestionDraft[] {
  const next = [...questions];
  const [question] = next.splice(index, 1);
  next.splice(index + step, 0, question);
  return next;
}

function QuestionList({ questions, onChange }: { questions: QuestionDraft[]; onChange: (next: QuestionDraft[]) => void }) {
  const [addedId, setAddedId] = useState<string | null>(null);
  const add = () => {
    const question = blankQuestion();
    setAddedId(question.id);
    onChange([...questions, question]);
  };
  return (
    <>
      <ol className="review-questions">
        {questions.map((question, index) => (
          <QuestionRow
            key={question.id}
            question={question}
            index={index}
            count={questions.length}
            isNew={question.id === addedId}
            onChange={(patch) => onChange(questions.map((item) => (item.id === question.id ? { ...item, ...patch } : item)))}
            onMove={(step) => onChange(moved(questions, index, step))}
            onRemove={() => onChange(questions.filter((item) => item.id !== question.id))}
          />
        ))}
      </ol>
      <div className="review-question-add">
        <button
          className="secondary-button compact-button"
          type="button"
          disabled={questions.length >= MAX_REVIEW_QUESTIONS}
          data-tooltip={`You can add up to ${MAX_REVIEW_QUESTIONS} questions per review`}
          onClick={add}
        >
          <Plus size={14} /> Add a question
        </button>
        <SelectControl
          aria-label="Add a ready-made set of questions"
          value=""
          onChange={(event) => {
            const set = QUESTION_SETS.find((item) => item.key === event.target.value);
            if (set) onChange(addQuestionSet(questions, set));
          }}
        >
          <option value="">Add ready-made questions…</option>
          {QUESTION_SETS.map((set) => <option key={set.key} value={set.key}>{`${set.name} (${set.questions.length})`}</option>)}
        </SelectControl>
      </div>
    </>
  );
}

function sizeSentence(form: ReviewForm): string {
  const documents = form.documents.length;
  const questions = form.questions.filter((question) => !isBlankQuestion(question)).length;
  const answers = answersNeeded(form);
  if (answers === 0) return "Choose documents and add questions to see the total number of answers.";
  return `${documents} ${documents === 1 ? "document" : "documents"} × ${questions} ${questions === 1 ? "question" : "questions"} = ${answers} ${answers === 1 ? "answer" : "answers"}`;
}

export type ReviewEditorAction = "save" | "run";

/** Writes a review: which documents, which questions, and who answers. */
function NameAndModel({ form, models, onChange }: { form: ReviewForm; models: ModelConfig[]; onChange: (patch: Partial<ReviewForm>) => void }) {
  const nameId = useId();
  const modelId = useId();
  const knownModel = models.some((model) => model.id === form.modelId);
  return (
    <div className="automation-editor-fields">
      <label className="automation-field" htmlFor={nameId}>
        Name
        <input id={nameId} value={form.name} maxLength={MAX_REVIEW_NAME_CHARS} placeholder="Supplier contracts" onChange={(event) => onChange({ name: event.target.value })} />
      </label>
      <label className="automation-field" htmlFor={modelId}>
        Model
        <SelectControl id={modelId} value={form.modelId} onChange={(event) => onChange({ modelId: event.target.value })}>
          {!knownModel && <option value={form.modelId}>{form.modelId ? "The saved model is no longer available" : "Choose a model"}</option>}
          {models.map((model) => <option key={model.id} value={model.id}>{model.name}</option>)}
        </SelectControl>
      </label>
    </div>
  );
}

function EditorButtons({
  editing,
  pending,
  onCancel,
  onSubmit,
}: {
  editing: boolean;
  pending: ReviewEditorAction | null;
  onCancel: () => void;
  onSubmit: (action: ReviewEditorAction) => void;
}) {
  const waiting = pending !== null;
  return (
    <>
      <button className="secondary-button" type="button" disabled={waiting} onClick={onCancel}>Cancel</button>
      <button className="secondary-button" type="button" disabled={waiting} onClick={() => onSubmit("save")}>
        {pending === "save" ? "Saving…" : "Save for later"}
      </button>
      <button className="primary-button" type="button" disabled={waiting} onClick={() => onSubmit("run")}>
        {pending === "run" && <LoaderCircle className="is-spinning" size={15} />} {editing ? "Save and run" : "Start review"}
      </button>
    </>
  );
}

export function ReviewEditor({
  data,
  models,
  initial,
  editing,
  pending,
  error,
  onSubmit,
  onCancel,
  onDataChange,
}: {
  data: BootstrapData;
  models: ModelConfig[];
  initial: ReviewForm;
  editing: boolean;
  pending: ReviewEditorAction | null;
  error: string | null;
  onSubmit: (form: ReviewForm, action: ReviewEditorAction) => void;
  onCancel: () => void;
  onDataChange: (update: (current: BootstrapData) => BootstrapData) => void;
}) {
  const [form, setForm] = useState(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const change = (patch: Partial<ReviewForm>) => {
    setProblem(null);
    setForm((current) => ({ ...current, ...patch }));
  };
  const submit = (action: ReviewEditorAction) => {
    const wrong = reviewFormProblem(form);
    setProblem(wrong);
    if (!wrong) onSubmit(form, action);
  };
  const cancel = () => {
    if (form === initial || window.confirm("Close without saving your changes to this review?")) onCancel();
  };
  const title = editing ? "Edit review" : "New review";
  const shownProblem = problem ?? error;

  return (
    <section className="automation-editor review-editor" aria-label={title}>
      <div className="automation-editor-head">
        <h2>{title}</h2>
        <button className="icon-button" type="button" aria-label="Close editor" onClick={cancel}><X size={16} /></button>
      </div>

      <div className="automation-editor-section">
        <header>
          <strong>Documents</strong>
          <p>Each document becomes a row. You can include documents from multiple knowledge bases.</p>
        </header>
        <ReviewDocumentPicker
          data={data}
          chosen={form.documents}
          onChange={(update) => {
            setProblem(null);
            setForm((current) => ({ ...current, documents: update(current.documents) }));
          }}
          onDataChange={onDataChange}
        />
      </div>

      <div className="automation-editor-section">
        <header>
          <strong>Questions</strong>
          <p>Each question becomes a column and is asked for every document.</p>
        </header>
        <div className="automation-editor-fields">
          <QuestionList questions={form.questions} onChange={(questions) => change({ questions })} />
        </div>
      </div>

      <div className="automation-editor-section">
        <header>
          <strong>Name and model</strong>
          <p>The model reads each document individually and answers using only that file.</p>
        </header>
        <NameAndModel form={form} models={models} onChange={change} />
      </div>

      {shownProblem && (
        <div className="ws-notice is-warning review-editor-problem" role="alert">
          <AlertTriangle size={16} />
          <span>{shownProblem}</span>
        </div>
      )}
      <div className="automation-editor-foot">
        <span className="review-size">{sizeSentence(form)}</span>
        <span className="ws-spacer" />
        <EditorButtons editing={editing} pending={pending} onCancel={cancel} onSubmit={submit} />
      </div>
    </section>
  );
}
