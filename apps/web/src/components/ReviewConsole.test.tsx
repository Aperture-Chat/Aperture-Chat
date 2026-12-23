import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import type { ReviewCell, ReviewDetail, ReviewFields, ReviewListItem, ReviewTable } from "../lib/api/review";
import type { BootstrapData, KnowledgeDocument } from "../lib/types";
import { ReviewConsole } from "./ReviewConsole";

const api = vi.hoisted(() => ({
  listReviews: vi.fn(),
  getReview: vi.fn(),
  createReview: vi.fn(),
  updateReview: vi.fn(),
  deleteReview: vi.fn(),
  runReview: vi.fn(),
  stopReview: vi.fn(),
  askReviewCellAgain: vi.fn(),
  loadReviewExport: vi.fn(),
}));
const knowledge = vi.hoisted(() => ({ listKnowledgeDocuments: vi.fn(), uploadKnowledgeFile: vi.fn() }));
const downloads = vi.hoisted(() => ({ triggerBlobDownload: vi.fn(), copyCodeToClipboard: vi.fn() }));
const viewer = vi.hoisted(() => ({ openDocument: vi.fn() }));
vi.mock("../lib/api/review", () => api);
vi.mock("../lib/api/knowledge", () => knowledge);
vi.mock("../lib/clipboard", () => downloads);
vi.mock("./KnowledgeDocumentViewerHost", () => ({
  useKnowledgeDocumentViewer: () => ({ openDocument: viewer.openDocument, documentViewerLayer: null }),
}));

const provider = sampleData.providers.find((item) => item.connected)!;
const reader = {
  ...sampleData.models[0], id: "model-reader", name: "Reader", provider_id: provider.id, platform_enabled: true, is_custom: false,
};
const base = { ...sampleData.knowledgeBases[0], id: "base-1", name: "Leases", enabled: true, document_count: 3 };
const data = {
  ...sampleData,
  me: { ...sampleData.me, role: "PLATFORM_OWNER" },
  models: [reader],
  knowledgeBases: [base],
} as BootstrapData;

function file(id: string, name: string, chunk_count = 4): KnowledgeDocument {
  return {
    id, name, chunk_count, knowledge_config_id: "base-1", tenant_id: "t", source_uri: "", source_type: "upload",
    status: "indexed", acl_group_ids: [], updated_at: "2026-12-01T00:00:00Z", citation_required: true,
  };
}
const files = [file("doc-1", "Main Street.pdf"), file("doc-2", "Oak Avenue.pdf"), file("doc-3", "Photo.png", 0)];

const matrix: ReviewTable = {
  id: "review-1", tenant_id: "t", owner_user_id: "u", name: "Lease terms", knowledge_config_ids: ["base-1"],
  document_ids: ["doc-1", "doc-2"],
  columns: [
    { id: "rent", label: "Rent", question: "What is the rent?", answer_format: "amount" },
    { id: "renews", label: "Renews", question: "Does it renew?", answer_format: "yes_no" },
  ],
  model_id: "model-reader", status: "complete", matter_id: null, created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-02T00:00:00Z", started_at: null, completed_at: null,
};

function cell(document_id: string, column_id: string, values: Partial<ReviewCell> = {}): ReviewCell {
  return {
    id: `${document_id}-${column_id}`, document_id, column_id, status: "complete", answer: "An answer [K1]",
    citations: [], error: null, not_found: false, model_id: "model-reader", coverage: "whole", completed_at: null, ...values,
  };
}

const citation = {
  k_index: 1, knowledge_config_id: "base-1", document_id: "doc-1", chunk_id: "chunk-9", source_name: "Main Street.pdf",
  source_uri: "upload://1", page_start: 4, page_end: 4, locator: null,
};

function detail(values: Partial<ReviewDetail> = {}): ReviewDetail {
  return {
    matrix,
    documents: [
      { id: "doc-1", available: true, name: "Main Street.pdf", knowledge_config_id: "base-1" },
      { id: "doc-2", available: true, name: "Oak Avenue.pdf", knowledge_config_id: "base-1" },
    ],
    cells: [
      cell("doc-1", "rent", { answer: "$4,000 a month [K1]", citations: [citation] }),
      cell("doc-1", "renews", { answer: "Not determinable", not_found: true, coverage: "passages" }),
      cell("doc-2", "rent", { status: "failed", answer: null, error: "The model did not answer in time." }),
      cell("doc-2", "renews", { answer: "Yes, each year [K1]" }),
    ],
    progress: { total: 4, answered: 2, not_found: 1, failed: 1, waiting: 0 },
    ...values,
  };
}

const running = () =>
  detail({
    matrix: { ...matrix, status: "running" },
    cells: [cell("doc-1", "rent", { answer: "$4,000 [K1]" }), cell("doc-1", "renews", { status: "running", answer: null })],
    progress: { total: 4, answered: 1, not_found: 0, failed: 0, waiting: 3 },
  });

function show(reviewId?: string, values: Partial<BootstrapData> = {}) {
  const onOpenReview = vi.fn();
  const onDataChange = vi.fn();
  const utils = render(
    <ReviewConsole data={{ ...data, ...values }} reviewId={reviewId} onOpenReview={onOpenReview} onDataChange={onDataChange} />,
  );
  return { onOpenReview, onDataChange, ...utils };
}

beforeEach(() => {
  vi.resetAllMocks();
  api.listReviews.mockResolvedValue([]);
  api.getReview.mockResolvedValue(detail());
  api.createReview.mockImplementation(async (_user: string, fields: ReviewFields) => ({ ...matrix, ...fields, id: "review-new" }));
  api.runReview.mockResolvedValue(undefined);
  knowledge.listKnowledgeDocuments.mockResolvedValue(files);
});
afterEach(() => vi.useRealTimers());

describe("the list", () => {
  const item = (values: Partial<ReviewListItem>): ReviewListItem => ({
    ...matrix, progress: { total: 4, answered: 4, not_found: 0, failed: 0, waiting: 0 }, ...values,
  });

  test("shows each review with where it stands, and opens it", async () => {
    api.listReviews.mockResolvedValue([
      item({ id: "a", name: "Lease terms" }),
      item({ id: "b", name: "Invoices", status: "draft", progress: { total: 4, answered: 0, not_found: 0, failed: 0, waiting: 4 } }),
    ]);
    const { onOpenReview } = show();
    const rows = within(await screen.findByRole("list", { name: "Your reviews" })).getAllByRole("button");
    expect(rows[0]).toHaveTextContent("2 documents · 2 questions");
    expect(rows[0]).toHaveTextContent("Finished");
    expect(rows[1]).toHaveTextContent("Not started");

    fireEvent.change(screen.getByRole("searchbox", { name: "Search reviews" }), { target: { value: "inv" } });
    expect(screen.queryByText("Lease terms")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Invoices/ }));
    expect(onOpenReview).toHaveBeenCalledWith("b");
  });

  test("a failed load says so and can be tried again", async () => {
    api.listReviews.mockRejectedValueOnce(new Error("Could not reach the API."));
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach the API.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Review multiple documents at once")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("says in words why nothing can be started", async () => {
    const { unmount } = show(undefined, { models: [] });
    expect(await screen.findByText(/No model is available to you yet/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New review" })).toBeDisabled();
    unmount();
    api.listReviews.mockClear();
    show(undefined, { me: { ...sampleData.me, role: "USER", group_ids: [] } });
    expect(screen.getByText(/Your group doesn't have access to Knowledge/)).toBeInTheDocument();
    expect(api.listReviews).not.toHaveBeenCalled();
  });
});

describe("writing a review", () => {
  async function startBlank() {
    const shown = show();
    fireEvent.click(await screen.findByRole("button", { name: "New review" }));
    await screen.findByRole("checkbox", { name: /Main Street/ });
    return shown;
  }

  test("a ready-made set, two documents, and Start give a running table", async () => {
    const { onOpenReview } = show();
    fireEvent.click(await screen.findByRole("button", { name: /Contracts/ }));
    expect(screen.getByLabelText("Name")).toHaveValue("Contracts review");
    expect(await screen.findByRole("checkbox", { name: /Photo\.png/ })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Select all (2)" }));
    expect(screen.getByText("2 documents × 7 questions = 14 answers")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start review" }));

    await waitFor(() => expect(onOpenReview).toHaveBeenCalledWith("review-new"));
    const [, fields] = api.createReview.mock.calls[0];
    expect(fields).toMatchObject({
      name: "Contracts review", knowledge_config_ids: ["base-1"], document_ids: ["doc-1", "doc-2"], model_id: "model-reader",
    });
    expect(fields.columns).toHaveLength(7);
    expect(api.runReview).toHaveBeenCalledWith(data.me.id, "review-new", "all");
  });

  test("says what is missing and saves nothing until it is put right", async () => {
    const { onOpenReview } = await startBlank();
    fireEvent.click(screen.getByRole("button", { name: "Save for later" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Choose at least one document.");
    fireEvent.click(screen.getByRole("checkbox", { name: /Oak Avenue/ }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save for later" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Write at least one question.");
    expect(api.createReview).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Question 1"), { target: { value: "Who is the landlord?" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Landlords" } });
    fireEvent.click(screen.getByRole("button", { name: "Save for later" }));
    await waitFor(() => expect(onOpenReview).toHaveBeenCalledWith("review-new"));
    expect(api.createReview.mock.calls[0][1].columns[0]).toMatchObject({ label: "Who is the landlord", answer_format: "text" });
    expect(api.runReview).not.toHaveBeenCalled();
  });

  test("questions can be added, reordered, and removed", async () => {
    await startBlank();
    expect(screen.getByRole("button", { name: "Remove question 1" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Question 1"), { target: { value: "First?" } });
    fireEvent.click(screen.getByRole("button", { name: "Add a question" }));
    expect(screen.getByRole("textbox", { name: "Question 2" })).toHaveFocus();
    fireEvent.change(screen.getByLabelText("Question 2"), { target: { value: "Second?" } });
    fireEvent.click(screen.getByRole("button", { name: "Move question 2 up" }));
    expect(screen.getByLabelText("Question 1")).toHaveValue("Second?");
    expect(screen.getByLabelText("Question 2")).toHaveValue("First?");
    fireEvent.click(screen.getByRole("button", { name: "Remove question 1" }));
    expect(screen.getByLabelText("Question 1")).toHaveValue("First?");
    expect(screen.queryByLabelText("Question 2")).not.toBeInTheDocument();
  });

  test("a file added here is chosen as soon as it can be read", async () => {
    const { onDataChange } = await startBlank();
    const added = file("doc-9", "New lease.pdf");
    knowledge.uploadKnowledgeFile.mockResolvedValueOnce({ documents: [...files, added] });
    knowledge.listKnowledgeDocuments.mockResolvedValue([...files, added]);
    fireEvent.change(screen.getByLabelText("Files to add to this knowledge base"), {
      target: { files: [new File(["x"], "New lease.pdf"), new File(["x"], "program.exe")] },
    });
    await waitFor(() => expect(screen.getByRole("checkbox", { name: /New lease/ })).toBeChecked());
    expect(screen.getByRole("alert")).toHaveTextContent("program.exe: unsupported type");
    expect(knowledge.uploadKnowledgeFile).toHaveBeenCalledTimes(1);
    const update = onDataChange.mock.calls[0][0] as (current: BootstrapData) => BootstrapData;
    expect(update(data).knowledgeBases[0].document_count).toBe(4);
  });

  test("a review that is saved but cannot start says why on its own page", async () => {
    api.runReview.mockRejectedValue(new Error("Your group's monthly budget is used up."));
    const onOpenReview = vi.fn();
    const page = (reviewId?: string) => (
      <ReviewConsole data={data} reviewId={reviewId} onOpenReview={onOpenReview} onDataChange={vi.fn()} />
    );
    const { rerender } = render(page());
    fireEvent.click(await screen.findByRole("button", { name: /Invoices/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Select all (2)" }));
    fireEvent.click(screen.getByRole("button", { name: "Start review" }));
    await waitFor(() => expect(onOpenReview).toHaveBeenCalled());
    rerender(page("review-new"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your group's monthly budget is used up.");
  });
});

describe("one review", () => {
  test("shows every answer in its place, in words", async () => {
    show("review-1");
    const table = await screen.findByRole("table", { name: "Lease terms" });
    const rows = within(table).getAllByRole("row");
    expect(within(rows[0]).getAllByRole("columnheader").map((heading) => heading.textContent)).toEqual(["Document", "Rent", "Renews"]);
    expect(within(rows[1]).getByRole("button", { name: "Rent, Main Street.pdf: $4,000 a month" })).toBeInTheDocument();
    expect(within(rows[1]).getByRole("button", { name: "Renews, Main Street.pdf: Not in this document" })).toBeInTheDocument();
    expect(within(rows[2]).getByRole("button", { name: "Rent, Oak Avenue.pdf: Could not answer" })).toBeInTheDocument();
    expect(screen.getByText("2 answered · 1 not found · 1 failed")).toBeInTheDocument();
    expect(screen.getByText("1 question could not be answered.").parentElement).toHaveTextContent("The model did not answer in time.");
    fireEvent.click(screen.getByRole("button", { name: "Retry 1 failed" }));
    await waitFor(() => expect(api.runReview).toHaveBeenCalledWith(data.me.id, "review-1", "missing"));
  });

  test("an answer opens in full, and its source opens at the cited page", async () => {
    show("review-1");
    fireEvent.click(await screen.findByRole("button", { name: /^Rent, Main Street/ }));
    const panel = screen.getByRole("dialog", { name: "Rent: Main Street.pdf" });
    expect(panel).toHaveTextContent("What is the rent?");
    expect(panel).toHaveTextContent("The model read the whole document. Answered by Reader.");
    const opened = { kind: "document", configId: "base-1", documentId: "doc-1", chunkId: "chunk-9", pageHint: 4 };
    const sources = within(panel).getByRole("region", { name: "Where this comes from" });
    fireEvent.click(within(sources).getByRole("button", { name: /Main Street\.pdf, Page 4$/ }));
    expect(viewer.openDocument).toHaveBeenLastCalledWith(opened);
    fireEvent.click(within(panel).getByRole("button", { name: "Open source K1: Main Street.pdf, Page 4" }));
    expect(viewer.openDocument).toHaveBeenCalledTimes(2);
    expect(viewer.openDocument).toHaveBeenLastCalledWith(expect.objectContaining(opened));

    expect(within(panel).getByRole("button", { name: "Previous answer" })).toBeDisabled();
    fireEvent.click(within(panel).getByRole("button", { name: "Next answer" }));
    const next = screen.getByRole("dialog", { name: "Renews: Main Street.pdf" });
    expect(next).toHaveTextContent("The model found no answer to this in the document.");
    expect(next).toHaveTextContent("most relevant passages rather than the entire file");
    fireEvent.click(within(next).getByRole("button", { name: "Next answer" }));
    expect(screen.getByRole("dialog", { name: "Rent: Oak Avenue.pdf" })).toHaveTextContent("The model did not answer in time.");

    fireEvent.click(screen.getByRole("button", { name: "Ask again" }));
    await waitFor(() => expect(api.askReviewCellAgain).toHaveBeenCalledWith(data.me.id, "review-1", "doc-2-rent"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("fills in while it runs, says when it is done, and can be stopped", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.getReview.mockResolvedValue(running());
    show("review-1");
    expect(await screen.findByRole("button", { name: "Renews, Main Street.pdf: Reading…" })).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Answers given" })).toHaveAttribute("aria-valuenow", "1");
    expect(screen.getByRole("button", { name: "Edit" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(api.stopReview).toHaveBeenCalledWith(data.me.id, "review-1"));

    api.getReview.mockResolvedValue(detail());
    await act(() => vi.advanceTimersByTimeAsync(1_600));
    expect(await screen.findByText("Finished. 2 answered · 1 not found · 1 failed.")).toBeInTheDocument();
    const reads = api.getReview.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(api.getReview).toHaveBeenCalledTimes(reads);
  });

  test("a run that was stopped is not called finished", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.getReview.mockResolvedValue(running());
    show("review-1");
    await screen.findByRole("button", { name: "Stop" });
    api.getReview.mockResolvedValue(detail({ progress: { total: 4, answered: 1, not_found: 0, failed: 0, waiting: 3 } }));
    await act(() => vi.advanceTimersByTimeAsync(1_600));
    expect(await screen.findByText("Stopped. 1 answered · 3 remaining.")).toBeInTheDocument();
  });

  test("a slow connection is not asked again until it has answered", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.getReview.mockResolvedValueOnce(running());
    let answer: (value: ReviewDetail) => void = () => undefined;
    api.getReview.mockImplementation(() => new Promise<ReviewDetail>((resolve) => { answer = resolve; }));
    show("review-1");
    await screen.findByRole("progressbar");
    await act(() => vi.advanceTimersByTimeAsync(9_000));
    expect(api.getReview).toHaveBeenCalledTimes(2);
    await act(async () => answer(detail()));
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  test("a document that is gone keeps its row and says why it is empty", async () => {
    api.getReview.mockResolvedValue(
      detail({
        documents: [
          { id: "doc-1", available: false, name: null, knowledge_config_id: null },
          { id: "doc-2", available: true, name: "Oak Avenue.pdf", knowledge_config_id: "base-1" },
        ],
      }),
    );
    show("review-1");
    expect(await screen.findByRole("row", { name: /Document no longer available/ })).toHaveTextContent("was deleted or is no longer accessible");
  });

  test("edits keep the answers already given and ask only what is missing", async () => {
    api.updateReview.mockResolvedValue({ ...matrix, status: "draft" });
    show("review-1");
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add a question" }));
    fireEvent.change(screen.getByLabelText("Question 3"), { target: { value: "Who is the tenant?" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and run" }));
    await waitFor(() => expect(api.runReview).toHaveBeenCalledWith(data.me.id, "review-1", "missing"));
    const [, , fields] = api.updateReview.mock.calls[0];
    expect(fields.columns.map((column: { id: string }) => column.id).slice(0, 2)).toEqual(["rent", "renews"]);
    expect(await screen.findByRole("table", { name: "Lease terms" })).toBeInTheDocument();
  });

  test("downloads, copies, and deletes", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    api.loadReviewExport.mockResolvedValue(new Blob(["x"]));
    const { onOpenReview } = show("review-1");
    fireEvent.click(await screen.findByRole("button", { name: "Excel" }));
    await waitFor(() => expect(downloads.triggerBlobDownload).toHaveBeenCalledWith(expect.any(Blob), "Lease terms.xlsx"));

    const choose = async (name: string) => {
      const more = screen.getByRole("button", { name: "More actions for this review" });
      await waitFor(() => expect(screen.getByRole("button", { name: "Excel" })).toBeEnabled());
      fireEvent.click(more);
      fireEvent.click(screen.getByRole("menuitem", { name }));
    };
    await choose("Download as CSV");
    await waitFor(() => expect(api.loadReviewExport).toHaveBeenLastCalledWith(data.me.id, "review-1", "csv"));
    await choose("Ask everything again");
    await waitFor(() => expect(api.runReview).toHaveBeenCalledWith(data.me.id, "review-1", "all"));
    await choose("Make a copy");
    await waitFor(() => expect(onOpenReview).toHaveBeenCalledWith("review-new"));
    expect(api.createReview.mock.calls[0][1].name).toBe("Lease terms (copy)");

    confirm.mockReturnValueOnce(false);
    await choose("Delete");
    expect(api.deleteReview).not.toHaveBeenCalled();
    await choose("Delete");
    await waitFor(() => expect(onOpenReview).toHaveBeenLastCalledWith(null));
    confirm.mockRestore();
  });

  test("a review that cannot be read says why and leads back", async () => {
    api.getReview.mockRejectedValue(new Error("This review was not found."));
    const { onOpenReview } = show("review-1");
    expect(await screen.findByText("This review was not found.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "All reviews" }));
    expect(onOpenReview).toHaveBeenCalledWith(null);
  });

  test("clears a start error when another review opens directly", async () => {
    api.runReview.mockRejectedValue(new Error("Your group's monthly budget is used up."));
    const page = (reviewId?: string) => (
      <ReviewConsole data={data} reviewId={reviewId} onOpenReview={vi.fn()} onDataChange={vi.fn()} />
    );
    const { rerender } = render(page());
    fireEvent.click(await screen.findByRole("button", { name: /Invoices/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Select all (2)" }));
    fireEvent.click(screen.getByRole("button", { name: "Start review" }));
    await waitFor(() => expect(api.runReview).toHaveBeenCalled());
    rerender(page("review-new"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your group's monthly budget is used up.");

    rerender(page("review-1"));
    await screen.findByRole("table", { name: "Lease terms" });
    expect(screen.queryByText("Your group's monthly budget is used up.")).not.toBeInTheDocument();
  });

  test("keeps polling a running review while the tab is hidden and fires the answer alert when it finishes", async () => {
    vi.useFakeTimers();
    const originalVisibility = document.visibilityState;
    const originalTitle = document.title;
    try {
      // Clear any away-alert count left by earlier tests in this file.
      Object.defineProperty(document, "hidden", { configurable: true, value: false });
      vi.spyOn(document, "hasFocus").mockReturnValue(true);
      window.dispatchEvent(new Event("focus"));
      document.title = "Aperture Chat";

      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      vi.spyOn(document, "hasFocus").mockReturnValue(false);
      api.getReview
        .mockResolvedValueOnce(detail({ matrix: { ...matrix, status: "running" }, progress: { total: 2, answered: 0, not_found: 0, failed: 0, waiting: 2 } }))
        .mockResolvedValueOnce(detail({ matrix: { ...matrix, status: "complete" }, progress: { total: 2, answered: 2, not_found: 0, failed: 0, waiting: 0 } }));

      render(<ReviewConsole data={data} reviewId="review-1" onOpenReview={vi.fn()} onDataChange={vi.fn()} />);
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      await act(async () => {
        vi.advanceTimersByTime(6000);
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(api.getReview).toHaveBeenCalledTimes(2);
      expect(document.title).toBe("(1) Aperture Chat");
    } finally {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: originalVisibility });
      Object.defineProperty(document, "hidden", { configurable: true, value: false });
      vi.restoreAllMocks();
      window.dispatchEvent(new Event("focus"));
      Object.defineProperty(document, "hidden", { configurable: true, value: originalVisibility === "hidden" });
      document.title = originalTitle;
      vi.useRealTimers();
    }
  });

  test("does not preselect a disabled knowledge base when editing a saved review", async () => {
    const disabledBase = { ...base, id: "base-disabled", name: "Disabled", enabled: false };
    const withDisabled = { ...data, knowledgeBases: [disabledBase, base] } as BootstrapData;
    api.getReview.mockResolvedValue(
      detail({
        matrix: { ...matrix, knowledge_config_ids: ["base-disabled"], document_ids: ["doc-old"] },
        documents: [{ id: "doc-old", name: "Old.pdf", knowledge_config_id: "base-disabled", available: true }],
      }),
    );
    knowledge.listKnowledgeDocuments.mockResolvedValue(files);
    render(<ReviewConsole data={withDisabled} reviewId="review-1" onOpenReview={vi.fn()} onDataChange={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    await waitFor(() => expect(knowledge.listKnowledgeDocuments).toHaveBeenCalled());
    const calledIds = knowledge.listKnowledgeDocuments.mock.calls.map((call) => call[1]);
    expect(calledIds).not.toContain("base-disabled");
    expect(calledIds).toContain("base-1");
  });
});
