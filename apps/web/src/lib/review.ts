import type { BootstrapData, ChatCitation, KnowledgeBase, ModelConfig, Role } from "./types";
import type {
  ReviewAnswerFormat,
  ReviewCell,
  ReviewCitation,
  ReviewColumn,
  ReviewDetail,
  ReviewFields,
  ReviewListItem,
  ReviewProgress,
  ReviewTable,
} from "./api/review";
import { approvedWorkspaceModels, isAgentProfile, isImageGenerationModel } from "./modelAccess";
import { parseMarkerBracket } from "./citationTargets";

/** Server limits (services/api/app/models/review.py). */
export const MAX_REVIEW_DOCUMENTS = 40;
export const MAX_REVIEW_QUESTIONS = 20;
export const MAX_REVIEW_ANSWERS = 200;
export const MAX_REVIEW_NAME_CHARS = 160;
export const MAX_REVIEW_QUESTION_CHARS = 2_000;
export const MAX_REVIEW_LABEL_CHARS = 120;

export const ANSWER_FORMATS: ReadonlyArray<{ value: ReviewAnswerFormat; label: string }> = [
  { value: "text", label: "Short answer" },
  { value: "yes_no", label: "Yes or no" },
  { value: "date", label: "Date" },
  { value: "amount", label: "Amount" },
];

// ------------------------------------------------------------ question sets

type SetQuestion = readonly [label: string, question: string, format?: ReviewAnswerFormat];
export type QuestionSet = { key: string; name: string; summary: string; questions: readonly SetQuestion[] };

export const QUESTION_SETS: readonly QuestionSet[] = [
  {
    key: "contracts",
    name: "Contracts",
    summary: "Parties, key dates, renewal, termination, and liability",
    questions: [
      ["Parties", "Who are the parties to this agreement?"],
      ["Start date", "When does the agreement take effect?", "date"],
      ["End date", "When does the agreement end or expire?", "date"],
      ["Auto-renewal", "Does the agreement renew automatically? If so, how much notice stops it?", "yes_no"],
      ["Early termination", "How can each side end the agreement early, and with how much notice?"],
      ["Liability limit", "Is there a limit on liability, and how much is it?", "amount"],
      ["Governing law", "Which state or country's law governs the agreement?"],
    ],
  },
  {
    key: "invoices",
    name: "Invoices",
    summary: "Vendor, amount due, due date, and description",
    questions: [
      ["From", "Who sent this invoice?"],
      ["Invoice number", "What is the invoice number?"],
      ["Total due", "What is the total amount due?", "amount"],
      ["Due date", "When is payment due?", "date"],
      ["Description", "What goods or services does the invoice cover?"],
    ],
  },
  {
    key: "resumes",
    name: "Résumés",
    summary: "Experience, skills, education, and follow-up questions",
    questions: [
      ["Name", "What is the candidate's name?"],
      ["Latest role", "What is the candidate's most recent job, and since when?"],
      ["Years of experience", "How many years of relevant work experience does the candidate have?"],
      ["Key skills", "What are the candidate's main skills?"],
      ["Education", "What degrees or certifications does the candidate hold?"],
      ["Follow-up questions", "What gaps or unclear points would you ask the candidate about?"],
    ],
  },
  {
    key: "research",
    name: "Research and reports",
    summary: "Research question, methodology, findings, and limitations",
    questions: [
      ["Main question", "What question does this document set out to answer?"],
      ["Method", "What method or data does it use?"],
      ["Main findings", "What are the main findings?"],
      ["Limitations", "What limits or cautions does it state?"],
      ["Recommendations", "What does it recommend?"],
    ],
  },
  {
    key: "policies",
    name: "Policies",
    summary: "Who it covers, what it requires, and when it was reviewed",
    questions: [
      ["Covers", "Who does this policy apply to?"],
      ["Requires", "What does the policy require people to do?"],
      ["Restrictions", "What does the policy forbid?"],
      ["Owner", "Who is responsible for the policy?"],
      ["Last reviewed", "When was the policy last reviewed or updated?", "date"],
    ],
  },
];

// ------------------------------------------------------------ the form

export type QuestionDraft = ReviewColumn;
export type ReviewForm = {
  name: string;
  modelId: string;
  /** Chosen documents in row order, each with the knowledge base it is in. */
  documents: Array<{ id: string; name: string; configId: string }>;
  questions: QuestionDraft[];
};

let questionCount = 0;

/** A question's id only has to be new to its table. */
function newQuestionId(): string {
  questionCount += 1;
  const unique = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${questionCount}`;
  return `question-${unique}`;
}

export function blankQuestion(): QuestionDraft {
  return { id: newQuestionId(), label: "", question: "", answer_format: "text" };
}

export function questionsFromSet(set: QuestionSet): QuestionDraft[] {
  return set.questions.map(([label, question, answer_format = "text"]) => ({
    id: newQuestionId(),
    label,
    question,
    answer_format,
  }));
}

export function isBlankQuestion(question: QuestionDraft): boolean {
  return !question.question.trim() && !question.label.trim();
}

/** Adds a set after what is already written, dropping only empty rows. */
export function addQuestionSet(questions: QuestionDraft[], set: QuestionSet): QuestionDraft[] {
  return [...questions.filter((question) => !isBlankQuestion(question)), ...questionsFromSet(set)];
}

const HEADING_WORDS = 6;

/** The column heading: the one given, or the start of the question. */
export function questionHeading(question: Pick<QuestionDraft, "label" | "question">): string {
  const label = question.label.trim();
  if (label) return label;
  const words = question.question.trim().replace(/[?.!]+$/, "").split(/\s+/);
  const start = words.slice(0, HEADING_WORDS).join(" ");
  return (words.length > HEADING_WORDS ? `${start}…` : start).slice(0, MAX_REVIEW_LABEL_CHARS);
}

export function emptyReviewForm(modelId: string, set?: QuestionSet): ReviewForm {
  return {
    name: set ? `${set.name} review` : "",
    modelId,
    documents: [],
    questions: set ? questionsFromSet(set) : [blankQuestion()],
  };
}

/** What the server names a document the reader may no longer open. */
export const UNAVAILABLE_DOCUMENT = "Document no longer available";

export function reviewFormFrom(detail: ReviewDetail): ReviewForm {
  return {
    name: detail.matrix.name,
    modelId: detail.matrix.model_id,
    documents: detail.documents.map((document) => ({
      id: document.id,
      name: document.name ?? UNAVAILABLE_DOCUMENT,
      configId: document.knowledge_config_id ?? "",
    })),
    questions: detail.matrix.columns.map((column) => ({ ...column })),
  };
}

function askedQuestions(form: ReviewForm): QuestionDraft[] {
  return form.questions.filter((question) => !isBlankQuestion(question));
}

export function answersNeeded(form: ReviewForm): number {
  return form.documents.length * askedQuestions(form).length;
}

/** The first thing to put right before the table can be saved, or null. */
export function reviewFormProblem(form: ReviewForm): string | null {
  const questions = askedQuestions(form);
  const checks: Array<[boolean, string]> = [
    [form.documents.length === 0, "Choose at least one document."],
    [
      form.documents.length > MAX_REVIEW_DOCUMENTS,
      `A review can include up to ${MAX_REVIEW_DOCUMENTS} documents. Remove ${form.documents.length - MAX_REVIEW_DOCUMENTS} to continue.`,
    ],
    [questions.length === 0, "Write at least one question."],
    [
      questions.length > MAX_REVIEW_QUESTIONS,
      `A review can include up to ${MAX_REVIEW_QUESTIONS} questions. Remove ${questions.length - MAX_REVIEW_QUESTIONS} to continue.`,
    ],
    [questions.some((question) => !question.question.trim()), "One column heading is missing a question. Enter a question or remove the row."],
    [
      answersNeeded(form) > MAX_REVIEW_ANSWERS,
      `A review can generate up to ${MAX_REVIEW_ANSWERS} answers, and this setup needs ${answersNeeded(form)}. Select fewer documents or questions.`,
    ],
    [!form.name.trim(), "Give the review a name."],
    [!form.modelId, "Choose a model."],
  ];
  return checks.find(([wrong]) => wrong)?.[1] ?? null;
}

/** What to send. `keptConfigIds` are the bases a saved table already reads:
 * its unavailable documents do not say which one they were in. */
export function reviewFieldsFrom(form: ReviewForm, keptConfigIds: readonly string[] = []): ReviewFields {
  const unplaced = form.documents.some((document) => !document.configId);
  const configIds = form.documents.map((document) => document.configId).filter(Boolean);
  return {
    name: form.name.trim(),
    knowledge_config_ids: [...new Set([...configIds, ...(unplaced ? keptConfigIds : [])])],
    document_ids: form.documents.map((document) => document.id),
    columns: askedQuestions(form).map((question) => ({
      ...question,
      label: questionHeading(question),
      question: question.question.trim(),
    })),
    model_id: form.modelId,
  };
}

// ------------------------------------------------------------ who can use what

function isAdministrator(role: Role): boolean {
  return role === "PLATFORM_OWNER" || role === "TENANT_ADMIN";
}

/** The server's rule: administrators always, others through any group. */
export function canUseReviews(data: Pick<BootstrapData, "me" | "groups">): boolean {
  if (isAdministrator(data.me.role)) return true;
  return data.groups.some(
    (group) => data.me.group_ids.includes(group.id) && group.permissions.knowledge_access !== false,
  );
}

/** Models that can read and answer: not pictures, and not agents, whose own
 * instructions and knowledge would change what a cell means. */
export function reviewModels(data: BootstrapData): ModelConfig[] {
  return approvedWorkspaceModels(data).filter((model) => !isImageGenerationModel(model) && !isAgentProfile(model));
}

/** Whether this person may add files to the base. */
export function canAddFilesTo(data: BootstrapData, base: KnowledgeBase): boolean {
  if (isAdministrator(data.me.role)) return true;
  return base.owner_user_id === data.me.id && Boolean(data.authoringState?.knowledge_enabled);
}

// ------------------------------------------------------------ reading a table

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

export function reviewSize(table: Pick<ReviewTable, "document_ids" | "columns">): string {
  return `${plural(table.document_ids.length, "document")} · ${plural(table.columns.length, "question")}`;
}

/** Cells that hold an answer, "it is not in the document" included. */
export function answeredCount(progress: ReviewProgress): number {
  return progress.answered + progress.not_found;
}

export type ReviewState = { label: string; tone: "ok" | "warn" | "danger" | "muted" };

/** Where a table stands, in words. */
export function reviewState({ status, progress }: Pick<ReviewListItem, "status" | "progress">): ReviewState {
  const done = answeredCount(progress);
  if (status === "running") return { label: `In progress: ${done} of ${progress.total} answered`, tone: "ok" };
  if (progress.failed > 0) return { label: `${plural(progress.failed, "question")} couldn't be answered`, tone: "danger" };
  if (progress.waiting === 0) return { label: "Finished", tone: "ok" };
  if (done === 0) return { label: status === "interrupted" ? "Stopped before completing any answers" : "Not started", tone: "muted" };
  return { label: `${done} of ${progress.total} answered`, tone: "warn" };
}

export function progressSentence(progress: ReviewProgress): string {
  const parts = [`${progress.answered.toLocaleString()} answered`];
  if (progress.not_found) parts.push(`${progress.not_found.toLocaleString()} not found`);
  if (progress.failed) parts.push(`${progress.failed.toLocaleString()} failed`);
  if (progress.waiting) parts.push(`${progress.waiting.toLocaleString()} remaining`);
  return parts.join(" · ");
}

/** What the main button does to a table that is not running; null when every
 * question has its answer. */
export function startLabel({ total, waiting, failed }: ReviewProgress): string | null {
  if (waiting + failed === 0) return null;
  if (waiting === total) return "Start review";
  return waiting === 0 ? `Retry ${failed.toLocaleString()} failed` : `Answer remaining ${(waiting + failed).toLocaleString()}`;
}

/** Why answers could not be given, the most common reason first. */
export function failureReasons(cells: readonly ReviewCell[]): Array<{ reason: string; count: number }> {
  const counts = new Map<string, number>();
  for (const cell of cells) {
    if (cell.status !== "failed") continue;
    const reason = cell.error || "No details were provided.";
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  return [...counts].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);
}

/** The answer without its [K1] markers, for the table itself. */
export function plainAnswer(answer: string): string {
  return answer
    .replace(/\s*\[[^\]\n]{1,40}\]/g, (bracket) => (parseMarkerBracket(bracket.trim()).length ? "" : bracket))
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .trim();
}

export type CellView = { text: string; tone: "answer" | "quiet" | "problem" | "working" };

/** What a cell shows in the table. */
const CELL_VIEWS: Record<Exclude<ReviewCell["status"], "complete"> | "not_found", CellView> = {
  running: { text: "Reading…", tone: "working" },
  failed: { text: "Could not answer", tone: "problem" },
  pending: { text: "Waiting", tone: "working" },
  interrupted: { text: "Not answered yet", tone: "quiet" },
  not_found: { text: "Not in this document", tone: "quiet" },
};

export function cellView(cell: ReviewCell | undefined, tableRunning: boolean): CellView {
  // Without a run under way, nothing is coming for a question that waits.
  if (!cell || (cell.status === "pending" && !tableRunning)) return CELL_VIEWS.interrupted;
  if (cell.status !== "complete") return CELL_VIEWS[cell.status];
  return cell.not_found ? CELL_VIEWS.not_found : { text: plainAnswer(cell.answer ?? ""), tone: "answer" };
}

export function cellKey(documentId: string, columnId: string): string {
  return `${documentId}\u0000${columnId}`;
}

export function cellsByPlace(cells: readonly ReviewCell[]): Map<string, ReviewCell> {
  return new Map(cells.map((cell) => [cellKey(cell.document_id, cell.column_id), cell]));
}

/** A review citation in the shape chat's markers and viewer open. */
export function reviewChatCitation(citation: ReviewCitation): ChatCitation {
  return {
    ...citation,
    id: `${citation.chunk_id}-${citation.k_index}`,
    source_type: "knowledge",
    snippet: "",
  };
}

/** A file name from the table's own name, safe on every system. */
export function reviewFileName(name: string, format: string): string {
  const stem = name.replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80).trim();
  return `${stem || "Review"}.${format}`;
}
