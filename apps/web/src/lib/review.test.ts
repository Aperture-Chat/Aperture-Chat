import { describe, expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import type { ReviewCell, ReviewDetail, ReviewProgress } from "./api/review";
import type { Role } from "./types";
import {
  addQuestionSet,
  answersNeeded,
  blankQuestion,
  canAddFilesTo,
  canUseReviews,
  cellView,
  emptyReviewForm,
  failureReasons,
  plainAnswer,
  progressSentence,
  QUESTION_SETS,
  questionHeading,
  reviewChatCitation,
  reviewFieldsFrom,
  reviewFileName,
  reviewFormFrom,
  reviewFormProblem,
  reviewModels,
  reviewSize,
  reviewState,
  startLabel,
  type ReviewForm,
} from "./review";

const progress = (values: Partial<ReviewProgress> = {}): ReviewProgress => ({
  total: 6, answered: 0, not_found: 0, failed: 0, waiting: 0, ...values,
});

function form(values: Partial<ReviewForm> = {}): ReviewForm {
  return {
    name: "Leases",
    modelId: "model-1",
    documents: [{ id: "doc-1", name: "Lease.pdf", configId: "base-1" }],
    questions: [{ id: "q1", label: "Rent", question: "What is the rent?", answer_format: "amount" }],
    ...values,
  };
}

const many = <T,>(count: number, make: (index: number) => T) => Array.from({ length: count }, (_, index) => make(index));
const documents = (count: number) => many(count, (index) => ({ id: `doc-${index}`, name: `${index}.pdf`, configId: "base-1" }));
const questions = (count: number) =>
  many(count, (index) => ({ id: `q${index}`, label: "", question: `Question ${index}?`, answer_format: "text" as const }));

function cell(values: Partial<ReviewCell>): ReviewCell {
  return {
    id: "cell-1", document_id: "doc-1", column_id: "q1", status: "complete", answer: null, citations: [],
    error: null, not_found: false, model_id: null, coverage: null, completed_at: null, ...values,
  };
}

describe("writing a review", () => {
  test("a heading comes from the question when none is given", () => {
    expect(questionHeading({ label: " Rent ", question: "What is the rent?" })).toBe("Rent");
    expect(questionHeading({ label: "", question: "Who signed it?" })).toBe("Who signed it");
    expect(questionHeading({ label: "", question: "When does the first term end?" })).toBe("When does the first term end");
    expect(questionHeading({ label: "", question: "How much notice does the tenant have to give?" })).toBe(
      "How much notice does the tenant…",
    );
    expect(questionHeading({ label: "", question: "x".repeat(500) }).length).toBeLessThanOrEqual(120);
  });

  test.each([undefined, {}])("each question has its own id on a page opened without https (crypto: %o)", (crypto) => {
    vi.stubGlobal("crypto", crypto);
    vi.spyOn(Date, "now").mockReturnValue(1);
    const ids = [blankQuestion().id, blankQuestion().id, blankQuestion().id];
    expect(new Set(ids).size).toBe(3);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test("adding a set keeps what was written and drops only empty rows", () => {
    const written = { id: "mine", label: "", question: "My own question?", answer_format: "text" as const };
    const added = addQuestionSet([blankQuestion(), written], QUESTION_SETS[0]);
    expect(added[0]).toBe(written);
    expect(added).toHaveLength(1 + QUESTION_SETS[0].questions.length);
    expect(new Set(added.map((question) => question.id)).size).toBe(added.length);
  });

  test("every ready-made set fits the server's limits", () => {
    for (const set of QUESTION_SETS) {
      const started = emptyReviewForm("model-1", set);
      expect(reviewFormProblem({ ...started, documents: documents(1) })).toBeNull();
      expect(started.questions.every((question) => question.label.length <= 120)).toBe(true);
    }
  });

  test.each<[string, Partial<ReviewForm>, string | null]>([
    ["complete", {}, null],
    ["no documents", { documents: [] }, "Choose at least one document."],
    ["too many documents", { documents: documents(43) }, "A review can include up to 40 documents. Remove 3 to continue."],
    ["no questions", { questions: [blankQuestion()] }, "Write at least one question."],
    ["too many questions", { questions: questions(21) }, "A review can include up to 20 questions. Remove 1 to continue."],
    ["a heading alone", { questions: [{ ...blankQuestion(), label: "Rent" }] }, "One column heading is missing a question. Enter a question or remove the row."],
    [
      "too many answers",
      { documents: documents(21), questions: questions(10) },
      "A review can generate up to 200 answers, and this setup needs 210. Select fewer documents or questions.",
    ],
    ["the most answers", { documents: documents(20), questions: questions(10) }, null],
    ["the most documents", { documents: documents(40), questions: questions(5) }, null],
    ["the most questions", { documents: documents(10), questions: questions(20) }, null],
    ["no name", { name: "  " }, "Give the review a name."],
    ["no model", { modelId: "" }, "Choose a model."],
  ])("says what is wrong first: %s", (_name, values, expected) => {
    expect(reviewFormProblem(form(values))).toBe(expected);
  });

  test("empty rows are neither counted nor sent", () => {
    const draft = form({ name: " Leases ", questions: [...form().questions, blankQuestion()] });
    expect(answersNeeded(draft)).toBe(1);
    expect(reviewFieldsFrom(draft)).toEqual({
      name: "Leases",
      knowledge_config_ids: ["base-1"],
      document_ids: ["doc-1"],
      columns: [{ id: "q1", label: "Rent", question: "What is the rent?", answer_format: "amount" }],
      model_id: "model-1",
    });
  });

  test("a saved table keeps its bases while one of its documents cannot be placed", () => {
    const detail: ReviewDetail = {
      matrix: {
        id: "review-1", tenant_id: "t", owner_user_id: "u", name: "Leases", knowledge_config_ids: ["base-1", "base-2"],
        document_ids: ["doc-1", "doc-gone"], columns: form().questions, model_id: "model-1", status: "complete",
        matter_id: null, created_at: "", updated_at: "", started_at: null, completed_at: null,
      },
      documents: [
        { id: "doc-1", available: true, name: "Lease.pdf", knowledge_config_id: "base-1" },
        { id: "doc-gone", available: false, name: null, knowledge_config_id: null },
      ],
      cells: [],
      progress: progress(),
    };
    const edited = reviewFormFrom(detail);
    expect(edited.documents[1].name).toBe("Document no longer available");
    expect(reviewFieldsFrom(edited, detail.matrix.knowledge_config_ids).knowledge_config_ids).toEqual(["base-1", "base-2"]);
    const without = { ...edited, documents: edited.documents.slice(0, 1) };
    expect(reviewFieldsFrom(without, detail.matrix.knowledge_config_ids).knowledge_config_ids).toEqual(["base-1"]);
  });
});

describe("who can use what", () => {
  const jane = { ...sampleData.me, role: "USER" as const, group_ids: ["g1"] };
  const group = (permissions: Record<string, boolean>) => ({ ...sampleData.groups[0], id: "g1", permissions });

  test("follows the server's knowledge permission", () => {
    expect(canUseReviews({ me: jane, groups: [group({})] })).toBe(true);
    expect(canUseReviews({ me: jane, groups: [group({ knowledge_access: false })] })).toBe(false);
    expect(canUseReviews({ me: jane, groups: [] })).toBe(false);
    expect(canUseReviews({ me: { ...jane, role: "TENANT_ADMIN" }, groups: [] })).toBe(true);
    expect(canUseReviews({ me: { ...jane, role: "PLATFORM_OWNER" }, groups: [] })).toBe(true);
    for (const role of ["AUDITOR", "TEMP_USER", "POWER_USER", "AGENT_APPROVER"] as const) {
      expect(canUseReviews({ me: { ...jane, role }, groups: [group({ knowledge_access: false })] })).toBe(false);
    }
  });

  test("offers neither picture models nor agents", () => {
    const provider = sampleData.providers.find((item) => item.connected)!;
    const model = {
      ...sampleData.models[0], id: "reads", provider_id: provider.id, platform_enabled: true, is_custom: false,
    };
    const data = {
      ...sampleData,
      me: { ...sampleData.me, role: "PLATFORM_OWNER" as const },
      models: [
        model,
        { ...model, id: "agent", agentic_companion: true },
        { ...model, id: "picture", capabilities: { output_modalities: ["image"] } },
        { ...model, id: "off", platform_enabled: false },
      ],
    } as typeof sampleData;
    expect(reviewModels(data).map((item) => item.id)).toEqual(["reads"]);
  });

  test("files can be added by administrators and by the base's own author", () => {
    const base = { ...sampleData.knowledgeBases[0], owner_user_id: "user-jane" };
    const as = (role: Role, id: string, knowledge_enabled: boolean) => ({
      ...sampleData,
      me: { ...sampleData.me, role, id },
      authoringState: { knowledge_enabled, tools_enabled: false },
    });
    expect(canAddFilesTo(as("TENANT_ADMIN", "x", false), base)).toBe(true);
    expect(canAddFilesTo(as("USER", "user-jane", true), base)).toBe(true);
    expect(canAddFilesTo(as("USER", "user-jane", false), base)).toBe(false);
    expect(canAddFilesTo(as("USER", "user-other", true), base)).toBe(false);
    expect(canAddFilesTo(as("AUDITOR", "user-other", true), base)).toBe(false);
  });
});

describe("reading a review", () => {
  test.each([
    ["running", progress({ answered: 2, not_found: 1, waiting: 3 }), "In progress: 3 of 6 answered", "ok"],
    ["complete", progress({ answered: 6 }), "Finished", "ok"],
    ["complete", progress({ answered: 5, failed: 1 }), "1 question couldn't be answered", "danger"],
    ["draft", progress({ waiting: 6 }), "Not started", "muted"],
    ["interrupted", progress({ waiting: 6 }), "Stopped before completing any answers", "muted"],
    ["interrupted", progress({ answered: 2, waiting: 4 }), "2 of 6 answered", "warn"],
  ] as const)("a %s table says where it stands", (status, counts, label, tone) => {
    expect(reviewState({ status, progress: counts })).toEqual({ label, tone });
  });

  test("the progress line names only what there is", () => {
    expect(progressSentence(progress({ answered: 6 }))).toBe("6 answered");
    expect(progressSentence(progress({ answered: 2, not_found: 1, failed: 1, waiting: 2 }))).toBe(
      "2 answered · 1 not found · 1 failed · 2 remaining",
    );
    expect(reviewSize({ document_ids: ["a"], columns: form().questions.concat(form().questions) })).toBe("1 document · 2 questions");
  });

  test.each([
    [progress({ waiting: 6 }), "Start review"],
    [progress({ answered: 2, waiting: 3, failed: 1 }), "Answer remaining 4"],
    [progress({ waiting: 5, failed: 1 }), "Answer remaining 6"],
    [progress({ waiting: 3, failed: 3 }), "Answer remaining 6"],
    [progress({ answered: 4, not_found: 1, failed: 1 }), "Retry 1 failed"],
    [progress({ failed: 6 }), "Retry 6 failed"],
    [progress({ answered: 6 }), null],
  ])("the main button says what it will do", (counts, label) => {
    expect(startLabel(counts)).toBe(label);
  });

  test("failures are explained once each, the most common first", () => {
    const failed = (error: string | null) => cell({ status: "failed", error });
    expect(failureReasons([cell({ answer: "Fine" }), failed("B"), failed("A"), failed("A"), failed(null)])).toEqual([
      { reason: "A", count: 2 },
      { reason: "B", count: 1 },
      { reason: "No details were provided.", count: 1 },
    ]);
    expect(failureReasons([cell({ answer: "Fine" })])).toEqual([]);
  });

  test("the table shows the answer without its source markers", () => {
    expect(plainAnswer("**Yes.** It renews yearly [K1], unless stopped [K2, K3].")).toBe("Yes. It renews yearly, unless stopped.");
    expect(plainAnswer("See clause [9.1] and [Exhibit A] [K1]")).toBe("See clause [9.1] and [Exhibit A]");
  });

  test.each([
    [cell({ answer: "$4,000 [K1]" }), false, { text: "$4,000", tone: "answer" }],
    [cell({ answer: "Not determinable", not_found: true }), false, { text: "Not in this document", tone: "quiet" }],
    [cell({ status: "failed" }), false, { text: "Could not answer", tone: "problem" }],
    [cell({ status: "running" }), true, { text: "Reading…", tone: "working" }],
    [cell({ status: "pending" }), true, { text: "Waiting", tone: "working" }],
    [cell({ status: "pending" }), false, { text: "Not answered yet", tone: "quiet" }],
    [cell({ status: "interrupted" }), false, { text: "Not answered yet", tone: "quiet" }],
    [undefined, true, { text: "Not answered yet", tone: "quiet" }],
  ] as const)("a cell says what it holds", (value, running, expected) => {
    expect(cellView(value, running)).toEqual(expected);
  });

  test("a citation opens the same document viewer as chat", () => {
    const citation = reviewChatCitation({
      k_index: 2, knowledge_config_id: "base-1", document_id: "doc-1", chunk_id: "chunk-9", source_name: "Lease.pdf",
      source_uri: "upload://lease", page_start: 4, page_end: 4, locator: null,
    });
    expect(citation).toMatchObject({ id: "chunk-9-2", k_index: 2, source_type: "knowledge", page_start: 4 });
  });

  test("a download is named after the review", () => {
    expect(reviewFileName('Q1/Q2: "Leases"', "xlsx")).toBe("Q1 Q2 Leases.xlsx");
    expect(reviewFileName("///", "csv")).toBe("Review.csv");
  });
});
