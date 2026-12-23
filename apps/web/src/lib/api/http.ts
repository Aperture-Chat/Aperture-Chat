import { recordApiFailure } from "../diagnostics";
import { refusedFields } from "./refusedFields";

export const apiBase = normalizeApiBase(import.meta.env.VITE_API_BASE_URL);
export const DEFAULT_CHAT_TIMEOUT_MS = normalizedPositiveNumber(import.meta.env.VITE_CHAT_TIMEOUT_MS, 75 * 60 * 1000);

function normalizeApiBase(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\/+$/, "") : "";
}

function normalizedPositiveNumber(value: unknown, fallback: number): number {
  const parsed = typeof value === "string" ? Number(value) : typeof value === "number" ? value : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}


// Signed session tokens are issued by the API on every login (local or SSO) and
// replace trust in the plain user-id header. The user-id header is still sent for
// backward compatibility with dev-mode APIs (APERTURE_DEV_HEADER_AUTH_ENABLED).
const SESSION_TOKEN_STORAGE_KEY = "aperture-session-token";
let sessionToken: string | null = null;
try {
  sessionToken = window.localStorage.getItem(SESSION_TOKEN_STORAGE_KEY);
} catch {
  sessionToken = null;
}

export function setSessionToken(token: string | null): void {
  sessionToken = token;
  try {
    if (token) {
      window.localStorage.setItem(SESSION_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(SESSION_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Private-browsing storage failures fall back to in-memory tokens.
  }
}

export function getSessionToken(): string | null {
  return sessionToken;
}

export function authHeaders(userId: string): Record<string, string> {
  const headers: Record<string, string> = { "x-aperture-user": userId };
  if (sessionToken) headers["x-aperture-session"] = sessionToken;
  return headers;
}

export class ChatRequestError extends Error {
  status?: number;
  code?: string;
  partialText?: string;
  /**
   * True when retrying or resuming the request could plausibly succeed —
   * network drops, premature stream ends, and provider failures the API
   * marked retryable. Deterministic failures (auth, validation, unknown
   * model) stay false so they surface immediately instead of looping.
   */
  resumable: boolean;
  constructor(message: string, status?: number, partialText?: string, resumable = false, code?: string) {
    super(message);
    this.name = "ChatRequestError";
    this.status = status;
    this.code = code;
    this.partialText = partialText;
    this.resumable = resumable;
  }
}

export type ApiMutationOptions = { signal?: AbortSignal };

type ApiRequestInit = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  headers?: Record<string, string>;
};

export async function apiRequest<ResponseBody>(
  userId: string,
  path: string,
  { method = "GET", body, signal, headers: requestHeaders }: ApiRequestInit = {},
): Promise<ResponseBody> {
  // Request-scoped context (for example the active platform-owner tenant)
  // may be added by a focused API helper, but it can never replace the real
  // signed-session headers owned by this module.
  const headers: Record<string, string> = {
    ...requestHeaders,
    ...authHeaders(userId),
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";

  let response: Response;
  try {
    response = await fetch(`${apiBase}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ChatRequestError("The request was cancelled before the API responded.");
    }
    throw new ChatRequestError("Could not reach the API. Check your connection and try again.");
  }

  if (!response.ok) {
    recordApiFailure(method, path, response.status);
    const { message, code } = await readApiErrorDetails(response);
    throw new ChatRequestError(message, response.status, undefined, false, code);
  }
  if (response.status === 204) return undefined as ResponseBody;
  return (await response.json()) as ResponseBody;
}

/** GET for binary bodies, which `apiRequest` cannot read: the session lives in
 * a header, so a file route cannot simply be a link. */
export async function apiBlobRequest(userId: string, path: string, options: ApiMutationOptions = {}): Promise<Blob> {
  return (await apiFileRequest(userId, path, options)).blob();
}

/** As `apiBlobRequest`, keeping the response for its headers. */
export async function apiFileRequest(
  userId: string,
  path: string,
  { signal }: ApiMutationOptions = {},
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${apiBase}${path}`, { headers: authHeaders(userId), signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ChatRequestError("The request was cancelled before the API responded.");
    }
    throw new ChatRequestError("Could not reach the API. Check your connection and try again.");
  }
  if (!response.ok) {
    recordApiFailure("GET", path, response.status);
    const { message, code } = await readApiErrorDetails(response);
    throw new ChatRequestError(message, response.status, undefined, false, code);
  }
  return response;
}

/** Why the server stopped answering a signed-in workspace. A `signed-out` is a
 * 401, which can also mean a wrong password: confirm it with `sessionHasEnded`. */
export type SessionTrouble = "signed-out" | "password-change";
let sessionTroubleListener: ((trouble: SessionTrouble) => void) | null = null;

/** One listener at a time: the signed-in workspace. Returns how to stop. */
export function onSessionTrouble(listener: (trouble: SessionTrouble) => void): () => void {
  sessionTroubleListener = listener;
  return () => {
    if (sessionTroubleListener === listener) sessionTroubleListener = null;
  };
}

/** Whether the server refuses the stored session itself. Offline is not an answer.
 * `/api/me` is the smallest route that needs a session; `/api/time` needs none. */
export async function sessionHasEnded(userId: string): Promise<boolean> {
  try {
    return (await fetch(`${apiBase}/api/me`, { headers: authHeaders(userId) })).status === 401;
  } catch {
    return false;
  }
}

const asksForOwnPassword = (detail: unknown) => isRecord(detail) && detail.code === "password_change_required";

/** What the server's `detail` says, or null when it says nothing. */
function detailWords(detail: unknown): string | null {
  if (typeof detail === "string") return detail;
  if (isRecord(detail) && typeof detail.message === "string") return detail.message;
  return refusedFields(detail) || (detail === undefined ? null : JSON.stringify(detail));
}

function parsedErrorDetail(payload: unknown): { message: string; code?: string } | null {
  const detail = isRecord(payload) ? payload.detail : undefined;
  const code = isRecord(detail) && typeof detail.code === "string" ? detail.code : undefined;
  if (asksForOwnPassword(detail)) sessionTroubleListener?.("password-change");
  const message = detailWords(detail);
  return message !== null ? { message, code } : null;
}

export async function readApiErrorDetails(response: Response): Promise<{ message: string; code?: string }> {
  if (response.status === 401) sessionTroubleListener?.("signed-out");
  const fallback = `Request failed with ${response.status}`;
  try {
    const parsed = parsedErrorDetail(await response.clone().json());
    if (parsed !== null) return parsed;
  } catch {
    // Fall through to the text body/fallback.
  }
  const text = await response.text().catch(() => "");
  return { message: text.trim() || fallback };
}

/** The words of a refusal. Every failed request passes through here, so this is
 * also where the workspace hears that its session may be over. */
export async function readApiError(response: Response): Promise<string> {
  return (await readApiErrorDetails(response)).message;
}

export function pathId(id: string) {
  return encodeURIComponent(id);
}

/**
 * Names the tenant a platform owner is working in (`X-Aperture-Tenant`).
 * Tenant users send none: their own tenant always wins on the server.
 */
export function tenantHeaders(tenantSlug: string | undefined): Record<string, string> | undefined {
  const slug = tenantSlug?.trim();
  return slug ? { "X-Aperture-Tenant": slug } : undefined;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
