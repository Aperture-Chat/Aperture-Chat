import type { ChatMessage } from "./types";

/* A regenerated reply keeps every version it has had, in its metadata, and
 * shows one of them. These read and write that record. */

/** The metadata entry, on a reply or on one of its versions, naming the model
 * that reply was sent to. The server reads the same entry when a version is
 * rated, so the name must match app/core/reply_rating.py. */
export const SENT_TO_MODEL_KEY = "sentToModelId";

export type ChatResponseVersion = {
  id: string;
  label: string;
  content: string;
  status?: ChatMessage["status"];
  citations?: ChatMessage["citations"];
  attachments?: ChatMessage["attachments"];
  usage?: ChatMessage["usage"];
  memoryUsed?: ChatMessage["memoryUsed"];
  memorySaved?: ChatMessage["memorySaved"];
  createdAt?: string;
  createdAtIso?: string | null;
  executedAt?: string | null;
  completedAt?: string | null;
  durationMs?: number | null;
  activityTrace?: ChatMessage["activityTrace"];
  startedAtMs?: number;
  metadata?: Record<string, unknown>;
};

export function versionFromMessage(message: ChatMessage, index: number): ChatResponseVersion {
  return {
    id: typeof message.metadata?.activeResponseVersionId === "string"
      ? message.metadata.activeResponseVersionId
      : message.id || `version-${index + 1}`,
    label: `Version ${index + 1}`,
    content: message.content,
    status: message.status,
    citations: message.citations ?? [],
    attachments: message.attachments ?? [],
    usage: message.usage ?? null,
    memoryUsed: message.memoryUsed,
    memorySaved: message.memorySaved,
    createdAt: message.createdAt,
    createdAtIso: message.createdAtIso ?? null,
    executedAt: message.executedAt ?? null,
    completedAt: message.completedAt ?? null,
    durationMs: message.durationMs ?? null,
    activityTrace: message.activityTrace ?? [],
    metadata: message.metadata ?? {},
  };
}

function isChatResponseVersion(value: unknown): value is ChatResponseVersion {
  if (!value || typeof value !== "object") return false;
  const version = value as ChatResponseVersion;
  return typeof version.id === "string" && typeof version.label === "string" && typeof version.content === "string";
}

export function responseVersionsForMessage(message: ChatMessage): ChatResponseVersion[] {
  if (message.role !== "assistant") return [];
  const rawVersions = message.metadata?.responseVersions;
  if (Array.isArray(rawVersions)) {
    const versions = rawVersions.filter(isChatResponseVersion);
    if (versions.length > 0) return versions;
  }
  return [versionFromMessage(message, 0)];
}

export function activeResponseVersionIndex(message: ChatMessage): number {
  const versions = responseVersionsForMessage(message);
  if (versions.length === 0) return 0;
  const rawIndex = message.metadata?.activeResponseVersionIndex;
  if (typeof rawIndex !== "number" || !Number.isInteger(rawIndex)) return 0;
  return Math.min(Math.max(rawIndex, 0), versions.length - 1);
}

export function withResponseVersions(message: ChatMessage, versions: ChatResponseVersion[], activeIndex: number): ChatMessage {
  const boundedIndex = Math.min(Math.max(activeIndex, 0), Math.max(versions.length - 1, 0));
  const active = versions[boundedIndex] ?? versionFromMessage(message, 0);
  // The failure notice belongs to the active version: a failed attempt keeps
  // its note when selected, and a successful sibling never inherits one.
  const activeFailureNotice = active.metadata?.failureNotice;
  return {
    ...message,
    content: active.content,
    status: active.status ?? message.status,
    citations: active.citations ?? [],
    // Versions saved before attachments were captured have no attachments
    // field; those keep the message's own attachments rather than clearing.
    attachments: active.attachments ?? message.attachments,
    usage: active.usage ?? null,
    // Memory notes belong to the version whose run produced them: a version
    // with none shows none, never the message's or an earlier version's.
    memoryUsed: active.memoryUsed,
    memorySaved: active.memorySaved,
    createdAt: active.createdAt ?? message.createdAt,
    createdAtIso: active.createdAtIso ?? message.createdAtIso,
    executedAt: active.executedAt ?? message.executedAt,
    completedAt: active.completedAt ?? message.completedAt,
    durationMs: active.durationMs ?? message.durationMs,
    activityTrace: active.activityTrace ?? [],
    startedAtMs: active.startedAtMs ?? message.startedAtMs,
    metadata: {
      ...(message.metadata ?? {}),
      ...(typeof activeFailureNotice === "string"
        ? { failureNotice: activeFailureNotice }
        : { failureNotice: undefined }),
      responseVersions: versions,
      activeResponseVersionIndex: boundedIndex,
      activeResponseVersionId: active.id,
    },
  };
}

export function messageWithActiveResponseVersion(message: ChatMessage): ChatMessage {
  if (message.role !== "assistant") return message;
  return withResponseVersions(message, responseVersionsForMessage(message), activeResponseVersionIndex(message));
}

export function hasResponseVersions(message: ChatMessage): boolean {
  const rawVersions = message.metadata?.responseVersions;
  return Array.isArray(rawVersions) && rawVersions.length > 0;
}

/** The run generating a reply: the shown version's for a regenerated
 * message, else the message's own. */
export function pendingRunId(message: ChatMessage): string | null {
  return replyRunId(responseVersionsForMessage(message)[activeResponseVersionIndex(message)]);
}

function replyRunId(reply: { metadata?: Record<string, unknown> | null }): string | null {
  const runId = reply.metadata?.runId;
  return typeof runId === "string" && runId ? runId : null;
}

/** Whether a stored copy of the message has run `runId` finished, ok or not. */
export function finishedRun(message: ChatMessage, runId: string): boolean {
  return responseVersionsForMessage(message).some((reply) => replyRunId(reply) === runId && reply.status !== "pending");
}
