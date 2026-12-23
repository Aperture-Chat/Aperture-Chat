/**
 * Review tables API client (services/api/app/routes/review.py): the same
 * questions asked of many documents, one cited answer in each cell.
 *
 * A table belongs to the person who made it. The server leaves out every
 * document they may no longer open, along with its answers.
 */

import { apiBlobRequest, apiRequest, pathId, type ApiMutationOptions } from "./http";

export type ReviewAnswerFormat = "text" | "yes_no" | "date" | "amount";
export type ReviewStatus = "draft" | "running" | "complete" | "interrupted";
export type ReviewCellStatus = "pending" | "running" | "complete" | "failed" | "interrupted";

export type ReviewColumn = {
  id: string;
  label: string;
  question: string;
  answer_format: ReviewAnswerFormat;
};

export type ReviewTable = {
  id: string;
  tenant_id: string;
  owner_user_id: string;
  name: string;
  knowledge_config_ids: string[];
  document_ids: string[];
  columns: ReviewColumn[];
  model_id: string;
  status: ReviewStatus;
  matter_id: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  completed_at: string | null;
};

/** How far a table has come, over the documents its reader may see. */
export type ReviewProgress = {
  total: number;
  answered: number;
  not_found: number;
  failed: number;
  waiting: number;
};

export type ReviewListItem = ReviewTable & { progress: ReviewProgress };

/** One row. A document that is gone, or that the reader may no longer open,
 * keeps its place without its name. */
export type ReviewDocument = {
  id: string;
  available: boolean;
  name: string | null;
  knowledge_config_id: string | null;
};

export type ReviewCitation = {
  k_index: number;
  knowledge_config_id: string;
  document_id: string;
  chunk_id: string;
  source_name: string;
  source_uri: string;
  page_start: number | null;
  page_end: number | null;
  locator: string | null;
};

export type ReviewCell = {
  id: string;
  document_id: string;
  column_id: string;
  status: ReviewCellStatus;
  answer: string | null;
  citations: ReviewCitation[];
  error: string | null;
  /** The document was read and does not hold the answer. */
  not_found: boolean;
  model_id: string | null;
  /** Whether the model read the whole document or only its closest passages. */
  coverage: "whole" | "passages" | null;
  completed_at: string | null;
};

export type ReviewDetail = {
  matrix: ReviewTable;
  documents: ReviewDocument[];
  cells: ReviewCell[];
  progress: ReviewProgress;
};

/** What a person decides about a table. */
export type ReviewFields = Pick<
  ReviewTable,
  "name" | "knowledge_config_ids" | "document_ids" | "columns" | "model_id"
>;

export type ReviewRunScope = "all" | "missing";
export type ReviewExportFormat = "xlsx" | "csv";

function reviewPath(reviewId: string, rest = "") {
  return `/api/review/matrices/${pathId(reviewId)}${rest}`;
}

export function listReviews(userId: string, options: ApiMutationOptions = {}): Promise<ReviewListItem[]> {
  return apiRequest<ReviewListItem[]>(userId, "/api/review/matrices", { signal: options.signal });
}

export function getReview(userId: string, reviewId: string, options: ApiMutationOptions = {}): Promise<ReviewDetail> {
  return apiRequest<ReviewDetail>(userId, reviewPath(reviewId), { signal: options.signal });
}

export function createReview(userId: string, fields: ReviewFields): Promise<ReviewTable> {
  return apiRequest<ReviewTable>(userId, "/api/review/matrices", { method: "POST", body: fields });
}

export function updateReview(userId: string, reviewId: string, fields: Partial<ReviewFields>): Promise<ReviewTable> {
  return apiRequest<ReviewTable>(userId, reviewPath(reviewId), { method: "PATCH", body: fields });
}

export function deleteReview(userId: string, reviewId: string): Promise<void> {
  return apiRequest<void>(userId, reviewPath(reviewId), { method: "DELETE" });
}

/** Starts answering. `missing` keeps every answer already given. */
export function runReview(userId: string, reviewId: string, scope: ReviewRunScope): Promise<void> {
  return apiRequest<void>(userId, reviewPath(reviewId, "/run"), { method: "POST", body: { scope } });
}

export function stopReview(userId: string, reviewId: string): Promise<ReviewTable> {
  return apiRequest<ReviewTable>(userId, reviewPath(reviewId, "/stop"), { method: "POST" });
}

export function askReviewCellAgain(userId: string, reviewId: string, cellId: string): Promise<void> {
  return apiRequest<void>(userId, reviewPath(reviewId, `/cells/${pathId(cellId)}/rerun`), { method: "POST" });
}

export function loadReviewExport(userId: string, reviewId: string, format: ReviewExportFormat): Promise<Blob> {
  return apiBlobRequest(userId, reviewPath(reviewId, `/export.${format}`));
}
