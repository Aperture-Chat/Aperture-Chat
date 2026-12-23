import {
  apiBase,
  apiBlobRequest,
  apiFileRequest,
  authHeaders,
  apiRequest,
  isRecord,
  readApiError,
  pathId,
  ChatRequestError,
  type ApiMutationOptions,
} from "./http";
import type {
  ChatCitation,
  KnowledgeChunkLocation,
  KnowledgeDocument,
  KnowledgeDocumentNotice,
  KnowledgeDocumentProperty,
  KnowledgeDocumentSegment,
  KnowledgeDocumentTarget,
  KnowledgeDocumentView,
  KnowledgeDocumentViewMode,
  KnowledgeFolderFileResult,
  KnowledgeFolderManifest,
  KnowledgeIndexStatus,
  KnowledgeSyncResult,
} from "../types";

export function listKnowledgeDocuments(
  userId: string,
  configId: string,
  options: ApiMutationOptions = {},
): Promise<KnowledgeDocument[]> {
  return apiRequest<KnowledgeDocument[]>(userId, `/api/knowledge/${pathId(configId)}/documents`, {
    signal: options.signal,
  });
}

export function syncKnowledgeBase(
  userId: string,
  configId: string,
  options: ApiMutationOptions = {},
): Promise<KnowledgeSyncResult> {
  return apiRequest<KnowledgeSyncResult>(userId, `/api/knowledge/${pathId(configId)}/sync`, {
    method: "POST",
    body: { force: true },
    signal: options.signal,
  });
}

export function deleteKnowledgeDocument(
  userId: string,
  configId: string,
  documentId: string,
  options: ApiMutationOptions = {},
): Promise<KnowledgeSyncResult> {
  return apiRequest<KnowledgeSyncResult>(userId, `/api/knowledge/${pathId(configId)}/documents/${pathId(documentId)}`, {
    method: "DELETE",
    signal: options.signal,
  });
}

export type KnowledgeDocumentAccessMode = "metadata" | "restricted" | "open";

/**
 * Set one document's ethical wall: follow its metadata, restrict it to
 * groups, or (administrators only) open a wall its metadata set.
 */
export function setKnowledgeDocumentAccess(
  userId: string,
  configId: string,
  documentId: string,
  payload: { mode: KnowledgeDocumentAccessMode; group_ids?: string[] },
  options: ApiMutationOptions = {},
): Promise<KnowledgeSyncResult> {
  return apiRequest<KnowledgeSyncResult>(
    userId,
    `/api/knowledge/${pathId(configId)}/documents/${pathId(documentId)}/access`,
    { method: "PUT", body: payload, signal: options.signal },
  );
}

export async function uploadKnowledgeDocuments(
  userId: string,
  configId: string,
  files: File[],
  options: ApiMutationOptions = {},
): Promise<KnowledgeSyncResult> {
  const form = new FormData();
  files.forEach((file) => form.append("files", file));
  let response: Response;
  try {
    response = await fetch(`${apiBase}/api/knowledge/${pathId(configId)}/documents`, {
      method: "POST",
      headers: authHeaders(userId),
      body: form,
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ChatRequestError("The upload was canceled before it finished.");
    }
    throw new ChatRequestError("Couldn't upload your files. Check your connection and try again.");
  }
  if (!response.ok) {
    throw new ChatRequestError(await readApiError(response), response.status);
  }
  return (await response.json()) as KnowledgeSyncResult;
}

export type KnowledgeWebSourcePayload = {
  /** Empty lets the server name the source after the page or site title. */
  name: string;
  url: string;
  /** Pasted text is indexed instead of fetching the page; crawl options are ignored. */
  text?: string | null;
  /** 0 reads only this page; 1-3 also read same-site pages it links to. */
  crawl_depth?: number;
  max_pages?: number;
  /** Look for fresh pages on this site when a question needs them. */
  live_lookup?: boolean;
};

export function addKnowledgeWebSource(
  userId: string,
  configId: string,
  payload: KnowledgeWebSourcePayload,
  options: ApiMutationOptions = {},
): Promise<KnowledgeSyncResult> {
  return addKnowledgeSource(userId, configId, "web-sources", payload, options);
}

/** Both linked-source kinds are fetched and indexed by one POST that returns the sync result. */
function addKnowledgeSource(
  userId: string,
  configId: string,
  kind: "web-sources" | "api-sources",
  payload: KnowledgeWebSourcePayload | KnowledgeApiSourcePayload,
  options: ApiMutationOptions,
): Promise<KnowledgeSyncResult> {
  return apiRequest<KnowledgeSyncResult>(userId, `/api/knowledge/${pathId(configId)}/${kind}`, {
    method: "POST",
    body: payload,
    signal: options.signal,
  });
}

export type KnowledgeApiSourcePayload = {
  name: string;
  base_url: string;
  /** Appended to base_url, e.g. "/v1/matters?status=open". */
  path?: string | null;
  method?: "GET" | "POST";
  /** "Name: value" lines sent with every request. Never put secrets here. */
  headers?: string | null;
  body?: string | null;
  auth_type: "none" | "api-key" | "bearer-token" | "oauth-client";
  secret_value?: string | null;
  credential_name?: string | null;
  credential_location?: "header" | "query";
  client_id?: string | null;
  authorization_url?: string | null;
  token_url?: string | null;
  scopes?: string[];
  audience?: string | null;
};

export function addKnowledgeApiSource(
  userId: string,
  configId: string,
  payload: KnowledgeApiSourcePayload,
  options: ApiMutationOptions = {},
): Promise<KnowledgeSyncResult> {
  return addKnowledgeSource(userId, configId, "api-sources", payload, options);
}

export type KnowledgeLimits = {
  upload_max_mb: number;
  max_extracted_chars: number;
  ocr_enabled: boolean;
  ocr_max_pages: number;
  semantic_search: "on" | "off" | string;
  /** The model that reads handwriting and images in this workspace, if any. */
  vision_ocr?: { available: boolean; model_name: string | null; max_pages: number };
  /** Server-side prefix of the OAuth callback; append /{id}/oauth/callback. */
  oauth_callback_base?: string;
};

export function getKnowledgeLimits(userId: string, options: ApiMutationOptions = {}): Promise<KnowledgeLimits> {
  return apiRequest<KnowledgeLimits>(userId, "/api/knowledge/limits", { signal: options.signal });
}

type KnowledgeSearchHit = {
  id: string;
  knowledge_config_id: string;
  document_id: string;
  source_name: string;
  source_type: string;
  source_uri: string;
  text: string;
  page_start?: number | null;
  page_end?: number | null;
  locator?: string | null;
};

/** The passages one knowledge base answers a question with, best first. Each is
 * shaped like the citation it would become, so it names its place and opens the
 * same way. Four is what an assistant is given in chat. */
export async function searchKnowledge(
  userId: string,
  configId: string,
  question: string,
  options: ApiMutationOptions = {},
): Promise<ChatCitation[]> {
  const { hits } = await apiRequest<{ hits: KnowledgeSearchHit[] }>(userId, "/api/knowledge/search", {
    method: "POST",
    body: { query: question, knowledge_config_ids: [configId], limit: 4 },
    signal: options.signal,
  });
  // No reply picked out a sentence, so the whole passage is what to mark.
  return hits.map(({ text, ...hit }) => ({ ...hit, chunk_id: hit.id, snippet: text, passage: text }));
}

/** Semantic-index coverage; pending chunks are still being embedded. */
export function getKnowledgeIndexStatus(
  userId: string,
  configId: string,
  options: ApiMutationOptions = {},
): Promise<KnowledgeIndexStatus> {
  return apiRequest<KnowledgeIndexStatus>(userId, `/api/knowledge/${pathId(configId)}/index-status`, {
    signal: options.signal,
  });
}

/** Server-signed provider sign-in URL for a knowledge base's OAuth API source. */
export function getKnowledgeOAuthAuthorizeUrl(
  userId: string,
  configId: string,
  options: ApiMutationOptions = {},
): Promise<{ authorize_url: string; state: string }> {
  return apiRequest<{ authorize_url: string; state: string }>(
    userId,
    `/api/knowledge/${pathId(configId)}/oauth/authorize-url`,
    { signal: options.signal },
  );
}

type UploadOptions = { signal?: AbortSignal; onUploadProgress?: (fraction: number) => void };

/** Upload one file to a knowledge base, with byte-level progress. */
export function uploadKnowledgeFile(
  userId: string,
  configId: string,
  file: File,
  options: UploadOptions = {},
): Promise<KnowledgeSyncResult> {
  const form = new FormData();
  form.append("files", file);
  return sendKnowledgeUpload<KnowledgeSyncResult>(userId, `/api/knowledge/${pathId(configId)}/documents`, form, options);
}

/**
 * Send one file of a folder with its folder path ("Matter 12/Pleadings/brief.pdf").
 * The server adds it, updates the document already at that path, or reports it unchanged.
 */
export function uploadKnowledgeFolderFile(
  userId: string,
  configId: string,
  file: File,
  path: string,
  options: UploadOptions = {},
): Promise<KnowledgeFolderFileResult> {
  const form = new FormData();
  form.append("file", file);
  form.append("path", path);
  form.append("modified", String(Math.max(0, Math.trunc(file.lastModified || 0))));
  return sendKnowledgeUpload<KnowledgeFolderFileResult>(
    userId,
    `/api/knowledge/${pathId(configId)}/folder-files`,
    form,
    options,
  );
}

/** Each folder uploaded to a knowledge base, with the files the server holds for it. */
export async function listKnowledgeFolders(
  userId: string,
  configId: string,
  options: ApiMutationOptions = {},
): Promise<KnowledgeFolderManifest[]> {
  const body = await apiRequest<{ folders: KnowledgeFolderManifest[] }>(
    userId,
    `/api/knowledge/${pathId(configId)}/folders`,
    { signal: options.signal },
  );
  return body.folders;
}

/**
 * POST a multipart upload with byte-level progress. fetch() cannot report
 * upload progress, so this uses XMLHttpRequest; the request and error
 * handling otherwise match the other knowledge calls.
 */
function sendKnowledgeUpload<T>(userId: string, path: string, form: FormData, options: UploadOptions): Promise<T> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new ChatRequestError("Upload cancelled."));
      return;
    }
    const request = new XMLHttpRequest();
    request.open("POST", `${apiBase}${path}`);
    Object.entries(authHeaders(userId)).forEach(([name, value]) => request.setRequestHeader(name, value));
    request.responseType = "text";
    reportUploadProgress(request, options.onUploadProgress);
    request.onload = () => settleUpload(request, resolve, reject);
    request.onerror = () =>
      reject(new ChatRequestError("Could not upload the file. Check your connection and try again."));
    request.onabort = () => reject(new ChatRequestError("Upload cancelled."));
    options.signal?.addEventListener("abort", () => request.abort());
    request.send(form);
  });
}

function reportUploadProgress(request: XMLHttpRequest, onProgress: UploadOptions["onUploadProgress"]): void {
  if (!onProgress) return;
  request.upload.onprogress = (event) => {
    if (event.lengthComputable && event.total > 0) onProgress(Math.min(1, event.loaded / event.total));
  };
  request.upload.onload = () => onProgress(1);
}

function settleUpload<T>(request: XMLHttpRequest, resolve: (value: T) => void, reject: (error: Error) => void): void {
  if (request.status < 200 || request.status >= 300) {
    reject(new ChatRequestError(xhrErrorDetail(request), request.status));
    return;
  }
  try {
    resolve(JSON.parse(request.responseText) as T);
  } catch {
    reject(new ChatRequestError("The upload finished, but Aperture received an unexpected response. Refresh to check whether your file was added.", request.status));
  }
}

function xhrErrorDetail(request: XMLHttpRequest): string {
  const fallback = request.status === 413
    ? "This file is too large to upload."
    : `Couldn't upload this file (error ${request.status}). Please try again.`;
  try {
    const payload = JSON.parse(request.responseText) as { detail?: unknown };
    if (typeof payload.detail === "string") return payload.detail;
    if (payload.detail !== undefined) return JSON.stringify(payload.detail);
  } catch {
    // Non-JSON error bodies (proxy pages) fall back to the status text.
  }
  return fallback;
}

export function knowledgeApiSourceOAuthCallbackUrl(configId: string): string {
  const path = `/api/knowledge/${pathId(configId)}/oauth/callback`;
  // Providers need an absolute redirect address; with a same-origin API the
  // page origin is the API origin.
  if (apiBase) return `${apiBase}${path}`;
  return typeof window === "undefined" ? path : `${window.location.origin}${path}`;
}

// ---------------------------------------------------------- document viewing

const VIEW_MODES: readonly string[] = ["pdf", "image", "text"] satisfies KnowledgeDocumentViewMode[];
const VIEW_NOTICES: readonly string[] = [
  "original_missing",
  "conversion_unavailable",
  "conversion_failed",
  "privacy_restricted",
] satisfies KnowledgeDocumentNotice[];

function documentPath(configId: string, documentId: string) {
  return `/api/knowledge/${pathId(configId)}/documents/${pathId(documentId)}`;
}

/** Which document, wherever it is stored. Routes are built from these ids and
 * never taken from a server or citation URL, so nothing stored can steer an
 * authenticated request. */
export type DocumentAddress = { configId: string; documentId: string } | { attachmentId: string };

function addressPath(address: DocumentAddress) {
  return "attachmentId" in address
    ? `/api/chat/attachments/${pathId(address.attachmentId)}`
    : documentPath(address.configId, address.documentId);
}

export function viewAddress(
  view: Pick<KnowledgeDocumentView, "attachment_id" | "knowledge_config_id" | "document_id">,
): DocumentAddress {
  return view.attachment_id
    ? { attachmentId: view.attachment_id }
    : { configId: view.knowledge_config_id, documentId: view.document_id };
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function pageOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : null;
}

function parseTarget(raw: unknown): KnowledgeDocumentTarget | null {
  if (!isRecord(raw)) return null;
  const page = pageOrNull(raw.page);
  return {
    page,
    page_end: pageOrNull(raw.page_end) ?? page,
    locator: textOrNull(raw.locator),
    excerpt: textOrNull(raw.excerpt) ?? "",
    chunk_id: textOrNull(raw.chunk_id),
    exact: raw.exact === true,
  };
}

function parseProperties(raw: unknown): KnowledgeDocumentProperty[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).flatMap((item) => {
    const label = textOrNull(item.label);
    const value = textOrNull(item.value);
    return label && value ? [{ label, value }] : [];
  });
}

function parseSegments(raw: unknown): KnowledgeDocumentSegment[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).map((segment, index) => ({
    id: textOrNull(segment.id) ?? `segment-${index}`,
    page: pageOrNull(segment.page),
    locator: textOrNull(segment.locator),
    text: typeof segment.text === "string" ? segment.text : "",
  }));
}

/** Checks the view where it enters, so the viewer can trust its shape. */
export function parseKnowledgeDocumentView(raw: unknown): KnowledgeDocumentView {
  if (!isRecord(raw) || !VIEW_MODES.includes(String(raw.mode))) {
    throw new ChatRequestError("Couldn't open this document. Please try again.");
  }
  return {
    document_id: String(raw.document_id ?? ""),
    knowledge_config_id: String(raw.knowledge_config_id ?? ""),
    attachment_id: textOrNull(raw.attachment_id),
    name: textOrNull(raw.name) ?? "Document",
    content_type: textOrNull(raw.content_type) ?? "",
    mode: raw.mode as KnowledgeDocumentViewMode,
    file_url: textOrNull(raw.file_url),
    original_available: raw.original_available === true,
    page_count: pageOrNull(raw.page_count),
    target: parseTarget(raw.target),
    segments: parseSegments(raw.segments),
    notice: VIEW_NOTICES.includes(String(raw.notice)) ? (raw.notice as KnowledgeDocumentNotice) : null,
    properties: parseProperties(raw.properties),
    passage_count: pageOrNull(raw.passage_count),
  };
}

/** What the viewer shows for a document, aimed at `chunkId` when given. */
export async function getKnowledgeDocumentView(
  userId: string,
  address: DocumentAddress,
  options: ApiMutationOptions & { chunkId?: string | null } = {},
): Promise<KnowledgeDocumentView> {
  const query = options.chunkId ? `?chunk_id=${encodeURIComponent(options.chunkId)}` : "";
  const raw = await apiRequest<unknown>(userId, `${addressPath(address)}/view${query}`, {
    signal: options.signal,
  });
  return parseKnowledgeDocumentView(raw);
}

/** The bytes the viewer renders. */
export function loadKnowledgeDocumentBytes(
  userId: string,
  address: DocumentAddress,
  options: ApiMutationOptions = {},
): Promise<Blob> {
  return apiBlobRequest(userId, `${addressPath(address)}/view/file`, options);
}

/** The file name a download response carries, or null. */
export function contentDispositionName(header: string | null): string | null {
  if (!header) return null;
  const encoded = /filename\*=(?:UTF-8|utf-8)''([^;]+)/.exec(header)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded.trim());
    } catch {
      // A malformed name falls through to the plain form.
    }
  }
  return /filename="?([^";]+)"?/.exec(header)?.[1]?.trim() ?? null;
}

export type OriginalFile = { blob: Blob; filename: string | null };

/** The stored upload, with the name the server gave it. */
export async function loadKnowledgeDocumentOriginal(
  userId: string,
  address: DocumentAddress,
  options: ApiMutationOptions = {},
): Promise<OriginalFile> {
  const response = await apiFileRequest(userId, `${addressPath(address)}/original`, options);
  return { blob: await response.blob(), filename: contentDispositionName(response.headers.get("Content-Disposition")) };
}

/** Finds the document behind a chunk, for citations saved before they carried
 * document ids. 404 when it is gone or out of this person's reach. */
export function locateKnowledgeChunk(
  userId: string,
  chunkId: string,
  options: ApiMutationOptions = {},
): Promise<KnowledgeChunkLocation> {
  return apiRequest<KnowledgeChunkLocation>(userId, `/api/knowledge/chunks/${pathId(chunkId)}/location`, {
    signal: options.signal,
  });
}
