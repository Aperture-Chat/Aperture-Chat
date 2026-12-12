import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import {
  cancelChatRun,
  ChatRequestError,
  deleteChatThread,
  isRecord,
  generateChatThreadTitle,
  listChatThreads,
  markChatThreadRead,
  matterTenantSlug,
  newChatRunId,
  renameChatThread,
  runAutomation,
  saveChatThread,
  sendChatStream,
  type ChatAssistantReply,
  type ChatRuntimeOptions,
  type ChatWireMessage,
} from "./api";
import type {
  Automation,
  BootstrapData,
  ChatActivityTraceStep,
  ChatAttachment,
  ChatMessage,
  ChatThread,
  ModelConfig,
} from "./types";
import { laterReadMarker, readableMessageId } from "./chatReadState";
import { writeMakingRoomFromDrafts } from "./draftServerSync";
import { useThreadMatterSync } from "./useThreadMatterSync";
import { parseStreamActivity, type ChatStreamActivity } from "./streamActivity";
import {
  advanceTrace,
  finishTrace,
  forReplay,
  pausedTrace,
  recordActivity,
  startTrace,
  type ReplyWait,
  type TraceStart,
} from "./workTrace";
import {
  answeredActivity,
  clarifyTurns,
  readClarification,
  respondToClarification,
  waitingClarification,
  type ClarifyQuestions,
  type ClarifyResponse,
} from "./clarify";
import { replaceCodeFence, replaceDiagramFence, replaceMarkdownTable, type MarkdownTable } from "./markdown";
import { preferredModel, usableModels } from "./modelAccess";
import { formatTimeLabel, platformTimestamp, type PlatformTimestamp } from "./serverClock";

const STORAGE_PREFIX = "aperture-chats-v2";
const DEFAULT_MODEL_PREFIX = "aperture-default-model";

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

function storageKey(persona: string) {
  return `${STORAGE_PREFIX}-${persona}`;
}

function defaultModelStorageKey(persona: string) {
  return `${DEFAULT_MODEL_PREFIX}-${persona}`;
}

function uid(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

function timestampDurationMs(start: PlatformTimestamp, end: PlatformTimestamp) {
  const startMs = Date.parse(start.iso);
  const endMs = Date.parse(end.iso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
  return Math.max(0, endMs - startMs);
}

function deriveTitle(content: string) {
  const clean = content.replace(/\s+/g, " ").trim();
  if (!clean) return "New chat";
  const words = clean.split(" ").slice(0, 7).join(" ");
  return words.length > 48 ? `${words.slice(0, 45).trimEnd()}…` : words;
}

function wordCount(content: string) {
  return content.trim().split(/\s+/).filter(Boolean).length;
}

function stripBranchPrefix(title: string) {
  return title.replace(/^(Branch:\s*)+/i, "").trim();
}

function normalizeBranchTitle(title: string) {
  if (!/^(Branch:\s*){2,}/i.test(title)) return title;
  return `Branch: ${stripBranchPrefix(title) || "New chat"}`;
}

function persistableRuntime(runtime?: ChatRuntimeOptions): ChatRuntimeOptions | undefined {
  if (!runtime) return undefined;
  const persisted: ChatRuntimeOptions = {};
  if (runtime.agentProfileId) persisted.agentProfileId = runtime.agentProfileId;
  if (runtime.modelOverride) persisted.modelOverride = runtime.modelOverride;
  if (runtime.knowledgeConfigIds?.length) persisted.knowledgeConfigIds = [...runtime.knowledgeConfigIds];
  if (runtime.toolConfigIds?.length) persisted.toolConfigIds = [...runtime.toolConfigIds];
  if (typeof runtime.webEnabled === "boolean") persisted.webEnabled = runtime.webEnabled;
  if (runtime.fetchUrls?.length) persisted.fetchUrls = [...runtime.fetchUrls];
  if (typeof runtime.agentEnabled === "boolean") persisted.agentEnabled = runtime.agentEnabled;
  if (typeof runtime.citationsEnabled === "boolean") persisted.citationsEnabled = runtime.citationsEnabled;
  if (typeof runtime.maxCompletionTokens === "number") persisted.maxCompletionTokens = runtime.maxCompletionTokens;
  if (runtime.reasoningEffort) persisted.reasoningEffort = runtime.reasoningEffort;
  // "answered" belongs to one continued reply, never to the next send.
  if (runtime.clarifyMode === "ask" || runtime.clarifyMode === "decide") persisted.clarifyMode = runtime.clarifyMode;
  if (runtime.workSteps) persisted.workSteps = true;
  return Object.keys(persisted).length > 0 ? persisted : undefined;
}

function runtimeFromMessage(message: ChatMessage | undefined): ChatRuntimeOptions | undefined {
  const value = message?.metadata?.chatRuntime;
  return value && typeof value === "object" ? (value as ChatRuntimeOptions) : undefined;
}

function versionFromMessage(message: ChatMessage, index: number): ChatResponseVersion {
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

function withResponseVersions(message: ChatMessage, versions: ChatResponseVersion[], activeIndex: number): ChatMessage {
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

function regenerationQualityMessage(sourceMessage: ChatMessage): ChatWireMessage | null {
  const activeMessage = messageWithActiveResponseVersion(sourceMessage);
  const words = wordCount(activeMessage.content);
  if (words === 0) return null;
  return {
    role: "system",
    content: [
      "Regeneration guidance: generate a fresh alternative answer for the same user request.",
      `The currently selected version is about ${words} words; treat it as the quality floor.`,
      "Match or exceed its specificity, coverage, citations, and actionable detail unless the original user request explicitly asked for brevity.",
      "Do not mention this regeneration guidance in the answer.",
    ].join(" "),
  };
}

export function targetModelForRequest(
  enabledModels: ModelConfig[],
  threadModelId: string,
  fallbackModel: string,
  runtime?: ChatRuntimeOptions,
) {
  const requestedModel = runtime?.modelOverride || threadModelId;
  const availableRequestedModel = enabledModels.find((item) => item.id === requestedModel);
  const availableThreadModel = enabledModels.find((item) => item.id === threadModelId);
  // Model selection is a user contract. Complexity affects the work trace and
  // continuation behavior, but must never silently substitute another model.
  return availableRequestedModel?.id ?? availableThreadModel?.id ?? fallbackModel;
}

function normalizeThread(thread: ChatThread): ChatThread {
  return {
    ...thread,
    title: normalizeBranchTitle(thread.title),
    messages: foldRegeneratedMessages(thread.messages).map(withServerSettledTrace),
  };
}

/* ------------------------------------------------------------------ */
/* Replies generated by server runs                                    */
/* ------------------------------------------------------------------ */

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
function finishedRun(message: ChatMessage, runId: string): boolean {
  return responseVersionsForMessage(message).some((reply) => replyRunId(reply) === runId && reply.status !== "pending");
}

/** Records which run now generates the reply in flight, for the next reload. */
function withPendingRunId(message: ChatMessage, runId: string): ChatMessage {
  return patchPendingReply(message, (reply) => ({ metadata: { ...reply.metadata, runId } }));
}

/** A page that comes back receives the run's reply so far in one piece,
 * activity included, replayed onto the trace it already had. */
function withReplayTrace(message: ChatMessage): ChatMessage {
  return patchPendingReply(message, (reply) => ({ activityTrace: forReplay(reply.activityTrace) }));
}

/** The wait for the first words as the run measured it, in milliseconds;
 * null when the record holds no such measurement. */
function measuredWait(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** What the server recorded when it finished a reply no page was watching:
 * the run's reported activity, how long the run waited for its first words
 * when it measured that, and the reply's metadata without that record. */
function serverSettlement(
  reply: PendingReply,
): { activities: ChatStreamActivity[]; waitedMs: number | null; metadata: Record<string, unknown> } | null {
  const { serverSettled, ...metadata } = { ...reply.metadata };
  if (!isRecord(serverSettled) || reply.status === "pending") return null;
  const raw: unknown[] = Array.isArray(serverSettled.activities) ? serverSettled.activities : [];
  const activities = raw
    .map(parseStreamActivity)
    .filter((activity): activity is ChatStreamActivity => activity !== null);
  return { activities, waitedMs: measuredWait(serverSettled.firstWordsMs), metadata };
}

/** Settles a reply the server finished as the page would have. The page saw
 * no first words, so the trace shows a wait only when the run measured one;
 * the run's whole duration is never that wait. */
function withSettledServerTrace<T extends PendingReply>(reply: T): T {
  const settlement = serverSettlement(reply);
  if (!settlement) return reply;
  const { activities, waitedMs, metadata } = settlement;
  const failureNotice = typeof metadata.failureNotice === "string" ? metadata.failureNotice : null;
  const replayed = activities.reduce(recordActivity, forReplay(reply.activityTrace));
  const activityTrace = settledTrace(
    { ...reply, activityTrace: replayed },
    {
      content: reply.content,
      status: reply.status === "ok" ? "ok" : "error",
      citations: reply.citations,
      failureNotice,
      paused: readClarification(metadata)?.state === "waiting",
    },
    { waitedMs },
  );
  return { ...reply, metadata, activityTrace };
}

function withServerSettledTrace(message: ChatMessage): ChatMessage {
  if (!hasResponseVersions(message)) return withSettledServerTrace(message);
  const versions = responseVersionsForMessage(message);
  const settled = versions.map(withSettledServerTrace);
  return settled.some((version, index) => version !== versions[index])
    ? withResponseVersions(message, settled, activeResponseVersionIndex(message))
    : message;
}

function foldRegeneratedMessages(messages: ChatMessage[]): ChatMessage[] {
  let changed = false;
  const indexById = new Map<string, number>();
  const folded: ChatMessage[] = [];
  for (const message of messages) {
    const regeneratedFromId = message.metadata?.regeneratedFromMessageId;
    if (message.role === "assistant" && typeof regeneratedFromId === "string" && indexById.has(regeneratedFromId)) {
      const targetIndex = indexById.get(regeneratedFromId)!;
      const target = folded[targetIndex];
      const versions = responseVersionsForMessage(target);
      folded[targetIndex] = withResponseVersions(
        target,
        [...versions, versionFromMessage(message, versions.length)],
        versions.length,
      );
      changed = true;
      continue;
    }
    indexById.set(message.id, folded.length);
    folded.push(message);
  }
  return changed ? folded : messages;
}

const STOPPED_RESPONSE_MESSAGE =
  "You stopped this response before it finished. Regenerate or resend the message to run it again.";

const STREAM_RENDER_INTERVAL_MS = 80;
const STREAM_PERSIST_INTERVAL_MS = 2500;

function createThrottledStreamUpdate(render: (fullText: string) => void) {
  let latest = "";
  let lastRenderedAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    lastRenderedAt = Date.now();
    render(latest);
  };

  return {
    push(fullText: string) {
      latest = fullText;
      const remaining = STREAM_RENDER_INTERVAL_MS - (Date.now() - lastRenderedAt);
      if (remaining <= 0) {
        flush();
      } else if (timer === undefined) {
        timer = setTimeout(flush, remaining);
      }
    },
    cancel() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}

function createThrottledPersist(save: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastSavedAt = 0;
  const flush = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    lastSavedAt = Date.now();
    save();
  };
  return {
    touch() {
      const remaining = STREAM_PERSIST_INTERVAL_MS - (Date.now() - lastSavedAt);
      if (remaining <= 0) {
        flush();
      } else if (timer === undefined) {
        timer = setTimeout(flush, remaining);
      }
    },
    cancel() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}

/** While a reply streams, the chat list reaches this browser's storage at
 * most this often; every other change is written at once. */
const STREAM_STORAGE_INTERVAL_MS = 2000;

/**
 * Writes snapshots of the chat list to storage. `now` writes at once (and
 * drops any snapshot waiting); `later` keeps the newest snapshot and writes
 * it within `intervalMs`; `flush` writes a waiting snapshot at once.
 */
export function createDeferredWriter<T>(write: (snapshot: T) => void, intervalMs: number) {
  let waiting: { snapshot: T } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stopTimer = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const flush = () => {
    stopTimer();
    const next = waiting;
    waiting = null;
    if (next) write(next.snapshot);
  };
  return {
    now(snapshot: T) {
      stopTimer();
      waiting = null;
      write(snapshot);
    },
    later(snapshot: T) {
      waiting = { snapshot };
      if (timer === undefined) timer = setTimeout(flush, intervalMs);
    },
    flush,
  };
}

type StoredChats = { persona: string; threads: ChatThread[] };

function writeStoredChats({ persona, threads }: StoredChats) {
  writeMakingRoomFromDrafts(storageKey(persona), JSON.stringify(threads), persona);
}

/** What a reply in flight and a response version have in common. */
type PendingReply = Omit<ChatResponseVersion, "id" | "label">;

/** Applies a patch to the reply still being written: the newest response
 * version of a regenerated message, or the message itself. */
function hasResponseVersions(message: ChatMessage): boolean {
  const rawVersions = message.metadata?.responseVersions;
  return Array.isArray(rawVersions) && rawVersions.length > 0;
}

function patchPendingReply(
  message: ChatMessage,
  patch: (reply: PendingReply) => Partial<PendingReply>,
): ChatMessage {
  if (hasResponseVersions(message)) {
    const versions = responseVersionsForMessage(message);
    return withResponseVersions(
      message,
      versions.map((version, index, currentVersions) =>
        index === currentVersions.length - 1 ? { ...version, ...patch(version) } : version,
      ),
      versions.length - 1,
    );
  }
  return { ...message, ...patch(message) };
}

/** The streamed text so far, folded into the reply's work trace. */
export function withStreamedPendingContent(message: ChatMessage, fullText: string, nowMs: number): ChatMessage {
  return patchPendingReply(message, (reply) => ({
    content: fullText,
    activityTrace: advanceTrace(reply.activityTrace ?? [], {
      content: fullText,
      startedAtMs: reply.startedAtMs ?? nowMs,
      nowMs,
      final: false,
    }),
  }));
}

/** Something the API reported doing for the reply in flight. */
export function withPendingActivity(message: ChatMessage, activity: ChatStreamActivity): ChatMessage {
  return patchPendingReply(message, (reply) => ({ activityTrace: recordActivity(reply.activityTrace ?? [], activity) }));
}

function mapThreadMessage(
  threads: ChatThread[],
  threadId: string,
  messageId: string,
  update: (message: ChatMessage) => ChatMessage,
): ChatThread[] {
  return threads.map((thread) =>
    thread.id !== threadId
      ? thread
      : { ...thread, messages: thread.messages.map((message) => (message.id === messageId ? update(message) : message)) },
  );
}

/** The freshest copy of a message: async completions start from the thread
 * they captured, but the live trace kept growing in state since then. */
function latestMessageIn(threads: ChatThread[], threadId: string, message: ChatMessage): ChatMessage {
  return threads.find((thread) => thread.id === threadId)?.messages.find((item) => item.id === message.id) ?? message;
}

function streamedFailureContent(
  error: unknown,
  stopped: boolean,
  streamedText: string,
): { content: string; notice: string | null } {
  const partial =
    error instanceof ChatRequestError && error.partialText !== undefined
      ? error.partialText
      : streamedText;
  const notice = stopped
    ? STOPPED_RESPONSE_MESSAGE
    : error instanceof ChatRequestError
      ? actionableRequestMessage(error)
      : "Something went wrong reaching the model. Please try again.";
  // With a real partial, the streamed text stays the message body and the
  // notice travels in metadata so the UI renders the reply as a reply with
  // a compact failure note — not one giant error block.
  return partial ? { content: partial, notice } : { content: notice, notice: null };
}

/** Server refusals that name a required next step the user cannot guess. */
function actionableRequestMessage(error: ChatRequestError): string {
  if (error.status === 403 && error.message.includes("MCP tool approval required")) {
    return (
      `${error.message} Send the message again and choose Approve when the ` +
      "confirmation appears. If the tool was enabled for this workspace while " +
      "this tab was open, reload the page first so it picks up the change."
    );
  }
  return error.message;
}

/**
 * A reply still pending after a reload: its server run may still be going
 * (the store follows it again by run id), or it is continued from the
 * partial text when the server no longer has that run.
 */
export function resumablePendingAssistant(thread: ChatThread): ChatMessage | null {
  for (let index = thread.messages.length - 1; index >= 0; index -= 1) {
    const message = thread.messages[index];
    const active = messageWithActiveResponseVersion(message);
    if (active.role === "assistant" && active.status === "pending") return message;
  }
  return null;
}

function isThreadArray(value: unknown): value is ChatThread[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        item &&
        typeof item === "object" &&
        typeof (item as ChatThread).id === "string" &&
        Array.isArray((item as ChatThread).messages),
    )
  );
}

function loadThreads(persona: string): ChatThread[] {
  try {
    const raw = window.localStorage.getItem(storageKey(persona));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (isThreadArray(parsed) && parsed.length > 0) {
        return parsed
          .filter((thread) => !thread.owner_user_id || thread.owner_user_id === persona)
          .map((thread) => normalizeThread(thread));
      }
    }
  } catch {
    // Corrupt or unavailable storage starts from an empty history.
  }
  // No demo seeding: Pinned/Recent start empty and only fill from real chats.
  return [];
}

function loadDefaultModelId(persona: string, enabledModels: ModelConfig[]): string | null {
  try {
    const saved = window.localStorage.getItem(defaultModelStorageKey(persona));
    if (saved && enabledModels.some((model) => model.id === saved)) {
      return saved;
    }
    // A saved id that is not usable RIGHT NOW is kept, never deleted: the
    // usable-model list is transient (bootstrap still loading, "view as"
    // role previews, a provider briefly disabled), and the starred default
    // must survive every one of those. It simply does not apply until its
    // model is usable again; starring another model overwrites it.
  } catch {
    // Default model preference is a convenience; fall back to the first usable model.
  }
  return null;
}

/** A blank, unsent "New chat" placeholder (filtered out of the sidebar lists). */
export function isBlankNewChat(thread: ChatThread): boolean {
  return thread.messages.length === 0 && thread.title === "New chat";
}

function createBlankThread(data: BootstrapData, modelId: string): ChatThread {
  // Bootstrap can include other visible workspace groups. A saved personal
  // chat must use the actor's membership, even for tenant administrators.
  const group = data.me.role === "PLATFORM_OWNER"
    ? data.groups[0]
    : data.groups.find((item) => data.me.group_ids.includes(item.id));
  return {
    id: uid("local"),
    tenant_id: data.currentTenant?.id ?? "tenant-example",
    owner_user_id: data.me.id,
    title: "New chat",
    model_id: modelId,
    group_id: group?.id ?? "",
    pinned: false,
    archived: false,
    folder_id: null,
    used_agent: false,
    updated_at: "Just now",
    messages: [],
  };
}

function traceStart(
  data: BootstrapData,
  modelId: string,
  attachments: ChatAttachment[],
  runtime?: ChatRuntimeOptions,
): TraceStart {
  const selected = runtime ?? {};
  return {
    modelLabel: data.models.find((model) => model.id === modelId)?.name ?? modelId,
    knowledge: (selected.knowledgeConfigIds ?? []).length,
    tools: (selected.toolConfigIds ?? []).length,
    web: selected.webEnabled === true,
    attachments: attachments.length,
  };
}

/**
 * Default landing: a fresh blank "New chat" is the active conversation, while the
 * seeded demo threads stay in the list (and remain clickable). An existing blank
 * chat is reused so reloads never accumulate duplicate placeholders.
 */
function withBlankChat(
  threads: ChatThread[],
  data: BootstrapData,
  fallbackModel: string,
): { threads: ChatThread[]; activeId: string } {
  const existingBlank = threads.find(isBlankNewChat);
  if (existingBlank) {
    // Hydration must keep a usable choice already made in the unsent chat.
    // Defaults apply to new chats or a selection that is no longer available.
    const selectedModelUsable = usableModels(data).some((model) => model.id === existingBlank.model_id);
    if (fallbackModel && !selectedModelUsable) {
      const updatedBlank = { ...existingBlank, model_id: fallbackModel };
      return {
        threads: threads.map((thread) => (thread.id === existingBlank.id ? updatedBlank : thread)),
        activeId: existingBlank.id,
      };
    }
    return { threads, activeId: existingBlank.id };
  }
  const blank = createBlankThread(data, fallbackModel);
  return { threads: [blank, ...threads], activeId: blank.id };
}

function mergeServerThreads(
  localThreads: ChatThread[],
  serverThreads: ChatThread[],
  persona: string,
): ChatThread[] {
  const ownedServerThreads = serverThreads.filter(
    (thread) => !thread.owner_user_id || thread.owner_user_id === persona,
  );
  const serverIds = new Set(ownedServerThreads.map((thread) => thread.id));
  const localOnly = localThreads.filter(
    (thread) =>
      (!thread.owner_user_id || thread.owner_user_id === persona) &&
      !serverIds.has(thread.id),
  );
  return [...ownedServerThreads, ...localOnly].map(normalizeThread);
}

/**
 * Accepts a server snapshot of a thread while keeping what only this browser
 * knows so far: an in-flight pending reply, and a read position that is
 * further along than the one the server returned.
 */
export function preservePendingTraceState(current: ChatThread, saved: ChatThread): ChatThread {
  const readPosition = laterReadMarker(
    saved.messages.map((message) => message.id),
    saved.last_read_message_id,
    current.last_read_message_id,
  );
  // Every server copy enters through here: a reply the server finished
  // arrives settled, never carrying the server's record into a later save.
  const settled = { ...saved, messages: saved.messages.map(withServerSettledTrace) };
  const base =
    readPosition === (saved.last_read_message_id ?? null) ? settled : { ...settled, last_read_message_id: readPosition };
  const pendingById = new Map(
    current.messages
      .filter((message) => messageWithActiveResponseVersion(message).status === "pending")
      .map((message) => [message.id, message]),
  );
  if (pendingById.size === 0) return base;

  return {
    ...base,
    messages: base.messages.map((message) => {
      const pending = pendingById.get(message.id);
      if (!pending) return message;
      // A server copy that finished this reply's run (the server itself, or
      // another tab) wins over a stale local pending bubble, so a finished
      // answer is never reopened as in-flight. A copy finished by an older
      // run never replaces a newer attempt still running here.
      const runId = pendingRunId(pending);
      const finished = runId ? finishedRun(message, runId) : messageWithActiveResponseVersion(message).status === "ok";
      return finished ? message : pending;
    }),
  };
}

function wireHistoryForPendingResume(thread: ChatThread, pendingMessage: ChatMessage): ChatWireMessage[] {
  const versions = responseVersionsForMessage(pendingMessage);
  const activeIndex = activeResponseVersionIndex(pendingMessage);
  const activeVersion = versions[activeIndex];
  const regeneratedFromUserId = activeVersion?.metadata?.regeneratedFromUserMessageId;
  if (typeof regeneratedFromUserId === "string") {
    const priorUserIndex = thread.messages.findIndex((message) => message.id === regeneratedFromUserId);
    if (priorUserIndex >= 0) {
      const priorVersion =
        versions.find((version, index) => index !== activeIndex && version.status === "ok") ?? versions[0];
      const qualitySource: ChatMessage = {
        ...pendingMessage,
        content: priorVersion?.content ?? "",
        status: "ok",
      };
      return [
        regenerationQualityMessage(qualitySource),
        ...wireMessagesFrom(thread.messages.slice(0, priorUserIndex + 1)),
      ].filter((message): message is ChatWireMessage => Boolean(message));
    }
  }
  return wireMessagesFrom(thread.messages);
}

type ReplyOutcome = {
  content: string;
  status: "ok" | "error";
  citations?: ChatMessage["citations"];
  usage?: ChatMessage["usage"];
  memoryUsed?: number;
  memorySaved?: ChatMessage["memorySaved"];
  completed: PlatformTimestamp;
  executedAt?: string | null;
  durationMs: number | null;
  failureNotice?: string | null;
  /** The reply paused to ask these: it waits on the user's answers. */
  questions?: ClarifyQuestions;
};

/** How a reply the model delivered settles: finished, or paused on questions. */
function deliveredOutcome(
  reply: ChatAssistantReply,
  timing: Pick<ReplyOutcome, "completed" | "executedAt" | "durationMs">,
): ReplyOutcome {
  return {
    content: reply.content,
    status: "ok",
    citations: reply.citations,
    usage: reply.usage ?? null,
    memoryUsed: reply.memoryUsed,
    memorySaved: reply.memorySaved,
    questions: reply.questions,
    ...timing,
  };
}

/** Settles the reply in flight (the newest version of a regenerated message,
 * or the message itself) with how it ended. */
function finalizeAssistantMessage(message: ChatMessage, patch: ReplyOutcome): ChatMessage {
  const nowMs = Date.now();
  const status = { clockSource: patch.completed.source, failureNotice: patch.failureNotice || undefined };
  const paused = patch.questions ? { clarify: waitingClarification(patch.questions, patch.completed.iso) } : {};
  return patchPendingReply(message, (reply) => {
    const citations = patch.citations ?? reply.citations;
    return {
      content: patch.content,
      status: patch.status,
      citations,
      usage: patch.usage ?? null,
      memoryUsed: patch.memoryUsed,
      memorySaved: patch.memorySaved,
      createdAt: patch.completed.label,
      createdAtIso: patch.completed.iso,
      executedAt: patch.executedAt ?? reply.executedAt,
      completedAt: patch.completed.iso,
      durationMs: patch.durationMs,
      activityTrace: settledTrace(
        reply,
        { ...patch, citations, failureNotice: status.failureNotice, paused: Boolean(patch.questions) },
        { startedAtMs: reply.startedAtMs ?? nowMs, nowMs },
      ),
      metadata: { ...(reply.metadata ?? {}), ...status, ...paused },
    };
  });
}

/** A finished reply's trace settles with checks on the reply; a failure keeps
 * its steps, settling them only over real streamed text (which is what a
 * failure notice marks). */
function settledTrace(
  reply: PendingReply,
  outcome: Pick<ReplyOutcome, "content" | "status" | "citations" | "failureNotice"> & { paused?: boolean },
  wait: ReplyWait,
): ChatActivityTraceStep[] {
  const trace = reply.activityTrace ?? [];
  if (outcome.paused) return pausedTrace(trace);
  if (outcome.status === "ok") {
    return finishTrace(trace, { content: outcome.content, citations: outcome.citations ?? [], ...wait });
  }
  if (!outcome.failureNotice) return trace;
  return advanceTrace(trace, { content: outcome.content, ...wait, final: true });
}

function wireMessagesFrom(messages: ChatMessage[]): ChatWireMessage[] {
  return messages
    .map((message) => messageWithActiveResponseVersion(message))
    .filter((message) => message.status !== "pending")
    // A failed turn without a failureNotice holds only the error or
    // stop/interruption text, never model output; replaying it as assistant
    // history would feed the provider a reply the model never gave. Partials
    // (failureNotice set) stay: their content is real streamed model text.
    .filter(
      (message) =>
        message.role !== "assistant" ||
        message.status !== "error" ||
        typeof message.metadata?.failureNotice === "string",
    )
    .flatMap(wireTurnsOf);
}

/** One message as conversation turns. A reply that paused to ask is the
 * assistant asking; once answered, the answers and then the reply follow. */
function wireTurnsOf(message: ChatMessage): ChatWireMessage[] {
  const clarification = message.role === "assistant" ? readClarification(message.metadata) : null;
  const asked = clarification ? clarifyTurns(clarification) : [];
  return clarification?.state === "waiting" ? asked : [...asked, wireMessageOf(message)];
}

function wireMessageOf(message: ChatMessage): ChatWireMessage {
  return {
    role: message.role,
    content: message.attachments?.length
      ? `${message.content}${message.content ? "\n\n" : ""}[Attached files: ${message.attachments
          .map((file) => file.name)
          .join(", ")}]`
      : message.content,
  };
}

/** The paused reply running again with the user's response, under a new run.
 * Null unless the reply shown is the newest one and it is still waiting. The
 * time spent waiting moves the reply's start forward, so it is never counted
 * as work. */
function answeredMessage(message: ChatMessage, response: ClarifyResponse, nowMs: number, runId: string): ChatMessage | null {
  if (activeResponseVersionIndex(message) !== responseVersionsForMessage(message).length - 1) return null;
  const waiting = readClarification(messageWithActiveResponseVersion(message).metadata);
  if (waiting?.state !== "waiting") return null;
  const { next, pausedForMs } = respondToClarification(waiting, response, nowMs);
  return patchPendingReply(message, (reply) => {
    const { failureNotice: _settledNotice, ...metadata } = reply.metadata ?? {};
    return {
      status: "pending",
      content: "",
      startedAtMs: (reply.startedAtMs ?? nowMs) + pausedForMs,
      activityTrace: recordActivity(reply.activityTrace ?? [], answeredActivity(next)),
      metadata: { ...metadata, clarify: next, runId },
    };
  });
}

/** Most recent uploads carried into follow-up requests, per kind, so the model
 * can still see an image and the server can search a document when a later turn
 * asks about one. Bounded to keep the request payload small; the server skips
 * ids whose uploads no longer exist. */
const MAX_CONTEXT_ATTACHMENTS = 6;

function isImageFile(attachment: ChatAttachment) {
  const mimeType = attachment.mime_type?.split(";", 1)[0].trim().toLowerCase() ?? "";
  return attachment.kind.trim().toLowerCase() === "image" || mimeType.startsWith("image/");
}

function contextAttachmentIds(messages: ChatMessage[]): string[] {
  const shared = messages
    .filter((message) => message.role === "user")
    .flatMap((message) => message.attachments ?? [])
    .filter((attachment) => attachment.id);
  const newest = (files: ChatAttachment[]) =>
    [...new Set(files.map((file) => file.id as string))].slice(-MAX_CONTEXT_ATTACHMENTS);
  return [
    ...newest(shared.filter(isImageFile)),
    ...newest(shared.filter((file) => !isImageFile(file))),
  ];
}

/** Fired whenever a thread's server-sync state changes; the shell badge listens. */
export const CHAT_SYNC_UPDATED_EVENT = "aperture-chat-sync-updated";

function notifyChatSyncChanged() {
  try {
    window.dispatchEvent(new Event(CHAT_SYNC_UPDATED_EVENT));
  } catch {
    // Badge refresh is best-effort.
  }
}

export type ChatStore = {
  threads: ChatThread[];
  activeId: string;
  activeThread: ChatThread | null;
  /** Threads whose newest messages exist only in this browser (last save failed). */
  unsyncedThreadCount: number;
  retryUnsyncedThreads: () => Promise<void>;
  /** Saves one chat to the server now. True when the server accepted it. */
  saveThreadNow: (threadId: string) => Promise<boolean>;
  /** True once the first server thread list has resolved or failed, so deep
   * links can wait instead of misreporting a thread as missing. */
  hydrated: boolean;
  model: string;
  enabledModels: ModelConfig[];
  /** True only when the currently open thread has a model request in flight. */
  isSending: boolean;
  composerFocusToken: number;
  defaultModelId: string | null;
  selectThread: (id: string) => void;
  newChat: () => void;
  setModel: (modelId: string) => void;
  setDefaultModel: (modelId: string) => void;
  togglePin: (chatId: string) => void;
  /**
   * Records that the owner has seen a chat's newest reply. Updates the local
   * thread at once and stores the position on the server so other browsers
   * agree; the thread's next save also carries it if that request fails.
   */
  markThreadRead: (chatId: string) => void;
  /** Renames one persisted chat and updates every view backed by the thread store. */
  renameThread: (chatId: string, title: string) => Promise<void>;
  /**
   * Asks the API to rename a chat from its own conversation context. The
   * server generates and persists the title with the thread's model; the
   * store reconciles the saved thread everywhere it appears.
   */
  generateThreadTitle: (chatId: string) => Promise<void>;
  archiveThread: (chatId: string) => void;
  /** Returns an archived thread to the sidebar without changing its folder. */
  restoreThread: (chatId: string) => void;
  /** Permanently removes a thread locally and on the server. */
  /** Rejects with the server's reason when it refuses; the chat then stays. */
  deleteThread: (chatId: string) => Promise<void>;
  moveThreadToFolder: (chatId: string, folderId: string | null) => void;
  /**
   * Files a chat under a matter, or removes its tag with null. The choice
   * shows at once; a new chat is linked on the server after its first save.
   */
  setThreadMatter: (chatId: string, matterId: string | null) => Promise<void>;
  branchFromMessage: (messageId: string) => ChatThread | null;
  regenerateResponse: (messageId: string) => boolean;
  /**
   * Edits a user message: truncates the thread at that message (dropping it
   * and everything after) and re-runs the normal send path with the edited
   * text plus the message's original attachments and runtime. Later answers
   * are never kept and assistant messages are never rewritten in place.
   */
  editUserMessage: (messageId: string, content: string) => boolean;
  /** Abort the in-flight request for a thread (default: active thread). */
  stopResponse: (threadId?: string) => boolean;
  selectResponseVersion: (messageId: string, versionIndex: number) => boolean;
  /**
   * Responds to a reply that paused to ask: the user's answers, or a request
   * that the assistant decide. The same reply continues under a new run.
   * False when the reply is not waiting, or the chat is already sending.
   */
  answerQuestions: (messageId: string, response: ClarifyResponse) => boolean;
  /**
   * Replaces one Mermaid diagram inside an assistant reply (reader-edited via
   * the diagram editor) and persists the thread. The active response version
   * is the source of truth for displayed content, so the fence is swapped
   * there and the message is rebuilt through withResponseVersions — editing
   * only message.content would silently revert on reload or version toggle.
   */
  updateAssistantDiagram: (messageId: string, previousSource: string, nextSource: string) => boolean;
  /** Saves an edited code block into a finished reply. `occurrence` picks
   * among identical blocks in the same reply. */
  updateAssistantCode: (messageId: string, previousSource: string, nextSource: string, occurrence: number) => boolean;
  updateAssistantTable: (messageId: string, previous: MarkdownTable, next: MarkdownTable, occurrence: number) => boolean;
  sendMessage: (content: string, attachments?: ChatAttachment[], runtime?: ChatRuntimeOptions) => void;
  sendMessageInNewThread: (content: string, attachments?: ChatAttachment[], runtime?: ChatRuntimeOptions) => ChatThread | null;
  /** Runs an automation immediately and records the run as an exchange in the
   * active thread. When `input` is provided it becomes the chain's first-step
   * input for this run (the user's typed question), replacing the stored
   * prompt. Resolves when the run finishes (or fails). */
  runAutomationNow: (automation: Automation, input?: string) => Promise<void>;
};

export function useChatStore(
  persona: string,
  data: BootstrapData,
  /** `ready` is false while `data` is not yet the signed-in account's own
   * workspace (the bundled sample stands in until bootstrap loads). Replies
   * left running by an earlier page wait for it, so they never continue
   * with a sample model. */
  options: { enabled?: boolean; ready?: boolean } = {},
): ChatStore {
  const enabled = options.enabled ?? true;
  const ready = options.ready ?? true;
  const enabledModels = useMemo(() => usableModels(data), [data]);

  const [defaultModelId, setDefaultModelIdState] = useState<string | null>(() => loadDefaultModelId(persona, enabledModels));
  const preferredFallbackModel = preferredModel(enabledModels)?.id ?? "";
  const savedDefaultModel = enabledModels.find((model) => model.id === defaultModelId) ?? null;
  const fallbackModel = savedDefaultModel?.id ?? preferredFallbackModel;

  // Compute the initial threads + active chat exactly once (so the random blank
  // id stays consistent between the two useState initializers).
  const initialState = useRef<{ threads: ChatThread[]; activeId: string } | null>(null);
  if (initialState.current === null) {
    initialState.current = withBlankChat(loadThreads(persona), data, fallbackModel);
  }

  const [threads, setThreadsState] = useState<ChatThread[]>(initialState.current.threads);
  // False once anything but a streaming reply's own updates changed the list
  // since it was last written to storage: such a change is written at once.
  const onlyStreamedTextChanged = useRef(true);
  const setThreads = useCallback((update: SetStateAction<ChatThread[]>) => {
    onlyStreamedTextChanged.current = false;
    setThreadsState(update);
  }, []);
  const [activeId, setActiveId] = useState<string>(initialState.current.activeId);
  const [sendingThreadIds, setSendingThreadIds] = useState<string[]>([]);
  const [composerFocusToken, setComposerFocusToken] = useState(0);
  const [hydrated, setHydrated] = useState(false);
  const hydratedPersona = useRef(persona);
  const hydrationRequest = useRef(0);
  const sendingThreadIdsRef = useRef<Set<string>>(new Set());
  // One in-flight reply per thread. Stop aborts the fetch and asks the
  // server to stop the reply's run; closing the connection alone never does.
  const activeSendControllers = useRef<Map<string, { controller: AbortController; stopped: boolean }>>(new Map());
  // Pending assistant ids already handed to continuePendingAssistant so a
  // thread-list rerender cannot start a second completion for the same bubble.
  const resumedPendingIds = useRef(new Set<string>());

  const setThreadSending = useCallback((threadId: string, sending: boolean) => {
    const next = new Set(sendingThreadIdsRef.current);
    if (sending) {
      next.add(threadId);
    } else {
      next.delete(threadId);
    }
    sendingThreadIdsRef.current = next;
    setSendingThreadIds(Array.from(next));
  }, []);

  useEffect(() => {
    setDefaultModelIdState(loadDefaultModelId(persona, enabledModels));
  }, [enabledModels, persona]);

  // Re-hydrate when the persona changes (e.g. ?persona= switch on reload).
  useEffect(() => {
    if (!enabled) return;
    if (hydratedPersona.current === persona) return;
    hydratedPersona.current = persona;
    resumedPendingIds.current = new Set();
    const next = withBlankChat(loadThreads(persona), data, fallbackModel);
    setThreads(next.threads);
    setActiveId(next.activeId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, persona]);

  // The newest workspace for the thread list request below, which runs once
  // per signed-in session rather than again whenever bootstrap data changes.
  const hydrationInputs = useRef({ data, fallbackModel });
  hydrationInputs.current = { data, fallbackModel };

  useEffect(() => {
    if (!enabled || !ready) return;
    let active = true;
    const requestId = hydrationRequest.current + 1;
    hydrationRequest.current = requestId;

    listChatThreads(persona)
      .then((serverThreads) => {
        if (!active || hydrationRequest.current !== requestId) return;
        const current = threadsRef.current;
        const serverIds = new Set(serverThreads.map((thread) => thread.id));
        const merged = mergeServerThreads(current, serverThreads, persona).map((thread) => {
          const local = current.find((item) => item.id === thread.id);
          const reconciled = local ? preservePendingTraceState(local, thread) : thread;
          // A thread the server returned is on the server; keep the flag only
          // for local-only threads whose last save failed.
          return serverIds.has(thread.id)
            ? { ...reconciled, syncPending: false }
            : { ...reconciled, syncPending: local?.syncPending ?? reconciled.syncPending };
        });
        const next = withBlankChat(merged, hydrationInputs.current.data, hydrationInputs.current.fallbackModel);
        const activeThread = current.find((thread) => thread.id === activeIdRef.current);
        setThreads(next.threads);
        // A read recorded here while offline (or while its save was in flight)
        // is further along than the server's copy; send it on.
        for (const server of serverThreads) {
          const reconciled = merged.find((thread) => thread.id === server.id);
          const position = reconciled?.last_read_message_id ?? null;
          if (position && position !== (server.last_read_message_id ?? null)) {
            void markChatThreadRead(persona, server.id, position).catch(() => undefined);
          }
        }
        if (activeThread && isBlankNewChat(activeThread)) setActiveId(next.activeId);
      })
      .catch(() => {
        // Offline mode keeps the localStorage-backed cache as the source of truth.
      })
      .finally(() => {
        if (active && hydrationRequest.current === requestId) setHydrated(true);
      });
    return () => {
      active = false;
    };
  }, [enabled, persona, ready]);

  // Persist on any change. A chat whose save has not reached the account
  // lives only here, so a full browser first lets draft copies the account
  // holds give their content up; past that, the threads stay in memory.
  // Streamed reply text alone is written at most every two seconds while a
  // reply streams; anything waiting is written when the page hides or
  // closes, when the reply ends, and when the account changes.
  const storageWriter = useRef<ReturnType<typeof createDeferredWriter<StoredChats>> | null>(null);
  storageWriter.current ??= createDeferredWriter(writeStoredChats, STREAM_STORAGE_INTERVAL_MS);
  useEffect(() => {
    if (!enabled) return;
    const writer = storageWriter.current!;
    const streamedTextOnly = onlyStreamedTextChanged.current;
    onlyStreamedTextChanged.current = true;
    if (streamedTextOnly && sendingThreadIdsRef.current.size > 0) writer.later({ persona, threads });
    else writer.now({ persona, threads });
  }, [enabled, threads, persona]);
  useEffect(() => {
    if (sendingThreadIds.length === 0) storageWriter.current?.flush();
  }, [sendingThreadIds]);
  useEffect(() => {
    const writer = storageWriter.current!;
    const flushWhenHidden = () => {
      if (document.visibilityState === "hidden") writer.flush();
    };
    document.addEventListener("visibilitychange", flushWhenHidden);
    window.addEventListener("pagehide", writer.flush);
    return () => {
      document.removeEventListener("visibilitychange", flushWhenHidden);
      window.removeEventListener("pagehide", writer.flush);
      writer.flush();
    };
  }, [enabled, persona]);

  const activeThread = useMemo(
    () => threads.find((thread) => thread.id === activeId) ?? null,
    [threads, activeId],
  );

  // Always-current snapshot so async handlers read fresh state synchronously.
  const threadsRef = useRef(threads);
  useEffect(() => {
    threadsRef.current = threads;
  }, [threads]);
  const activeIdRef = useRef(activeId);
  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  const model =
    activeThread && enabledModels.some((item) => item.id === activeThread.model_id)
      ? activeThread.model_id
      : fallbackModel;
  const isSending = activeThread ? sendingThreadIds.includes(activeThread.id) : false;

  const { syncThreadMatter, setThreadMatter, matterChangeCount } = useThreadMatterSync({
    persona,
    tenantSlug: matterTenantSlug(data),
    threadsRef,
    setThreads,
    isUnsaved: isBlankNewChat,
  });

  /**
   * Applies an update to a reply in flight. Updates land in the ref at once
   * as well as in state, so the completion (which reads the ref) settles the
   * newest trace even when an event arrives in the same tick as the end of
   * the stream. `fromStream` marks what the stream itself reports (its text,
   * activity, and replayed trace), which reaches storage on the streaming
   * schedule rather than at once; a new run id is always written at once.
   */
  const updatePendingMessage = useCallback(
    (threadId: string, messageId: string, update: (message: ChatMessage) => ChatMessage, fromStream = false) => {
      const apply = (current: ChatThread[]) => mapThreadMessage(current, threadId, messageId, update);
      threadsRef.current = apply(threadsRef.current);
      if (fromStream) setThreadsState(apply);
      else setThreads(apply);
    },
    [setThreads],
  );

  const persistThread = useCallback(
    (thread: ChatThread): Promise<ChatThread | null> => {
      if (!enabled || isBlankNewChat(thread)) return Promise.resolve(null);
      const matterChangesAtSend = matterChangeCount(thread.id);
      return saveChatThread(persona, thread)
        .then((saved) => {
          // A save sent before the latest matter change carries the old link.
          const matterChangedSince = matterChangeCount(saved.id) !== matterChangesAtSend;
          // The reply may have been read after this save was sent; once the
          // message is stored, the server can accept that read position.
          const local = threadsRef.current.find((item) => item.id === saved.id);
          const position = laterReadMarker(
            saved.messages.map((message) => message.id),
            saved.last_read_message_id,
            local?.last_read_message_id,
          );
          if (position && position !== (saved.last_read_message_id ?? null)) {
            void markChatThreadRead(persona, saved.id, position).catch(() => undefined);
          }
          setThreads((current) =>
            current.map((item) =>
              item.id === saved.id
                ? {
                    ...preservePendingTraceState(item, saved),
                    syncPending: false,
                    ...(matterChangedSince ? { matter_id: item.matter_id } : {}),
                    // A matter chosen before this save is still this browser's to send.
                    pendingMatterId: item.pendingMatterId,
                    matterError: item.matterError,
                  }
                : item,
            ),
          );
          notifyChatSyncChanged();
          if (local?.pendingMatterId !== undefined) void syncThreadMatter(saved.id, true);
          return saved;
        })
        .catch(() => {
          // Local cache has already been updated. Flag the thread so the
          // shell can show it as only-on-this-device until a retry succeeds.
          setThreads((current) =>
            current.map((item) => (item.id === thread.id ? { ...item, syncPending: true } : item)),
          );
          notifyChatSyncChanged();
          return null;
        });
    },
    [enabled, matterChangeCount, persona, syncThreadMatter],
  );

  /** Re-sends every thread whose last save failed; resolves when all settle. */
  const retryUnsyncedThreads = useCallback(async () => {
    const pending = threadsRef.current.filter((thread) => thread.syncPending && !isBlankNewChat(thread));
    await Promise.all(pending.map((thread) => persistThread(thread)));
  }, [persistThread]);

  const saveThreadNow = useCallback(
    async (threadId: string) => {
      const thread = threadsRef.current.find((item) => item.id === threadId);
      return thread ? (await persistThread(thread)) !== null : false;
    },
    [persistThread],
  );

  const continuePendingAssistant = useCallback(
    (thread: ChatThread, pendingMessage: ChatMessage, startsRun = false) => {
      const targetId = thread.id;
      if (!enabled || sendingThreadIdsRef.current.has(targetId)) return;
      const activePending = messageWithActiveResponseVersion(pendingMessage);
      const pendingIndex = thread.messages.findIndex((message) => message.id === pendingMessage.id);
      let priorUser: ChatMessage | undefined;
      for (let index = pendingIndex - 1; index >= 0; index -= 1) {
        if (thread.messages[index].role === "user") {
          priorUser = thread.messages[index];
          break;
        }
      }
      const runtime = runtimeFromMessage(activePending) ?? runtimeFromMessage(priorUser);
      const targetModel = targetModelForRequest(enabledModels, thread.model_id, fallbackModel, runtime);
      if (!targetModel) return;

      const files = priorUser?.attachments ?? [];
      const initialText = activePending.content ?? "";
      // A reply the user answered continues after its questions and answers.
      const clarification = readClarification(activePending.metadata);
      const answered = clarification && clarification.state !== "waiting" ? clarification : null;
      const wireHistory = [
        ...wireHistoryForPendingResume(thread, pendingMessage),
        ...(answered ? clarifyTurns(answered) : []),
      ];
      // A reply with a run is still the server's: follow it, unless the run is
      // one this call starts. One saved before replies had runs continues
      // under a new one.
      const storedRunId = pendingRunId(pendingMessage);
      const runId = storedRunId || newChatRunId();

      setThreadSending(targetId, true);
      void (async () => {
        const sendControl = { controller: new AbortController(), stopped: false };
        activeSendControllers.current.set(targetId, sendControl);
        let streamedText = initialText;
        const updatePending = (update: (message: ChatMessage) => ChatMessage, fromStream = false) =>
          updatePendingMessage(targetId, pendingMessage.id, update, fromStream);
        const streamRenderer = createThrottledStreamUpdate((fullText) => {
          const nowMs = Date.now();
          updatePendingMessage(targetId, pendingMessage.id, (message) => withStreamedPendingContent(message, fullText, nowMs), true);
        });
        const recordStreamActivity = (activity: ChatStreamActivity) => {
          updatePending((message) => withPendingActivity(message, activity), true);
          streamPersist.touch();
        };
        const streamPersist = createThrottledPersist(() => {
          const current = threadsRef.current.find((item) => item.id === targetId);
          if (current) void persistThread(current);
        });
        const recordRun = (nextRunId: string) => {
          updatePending((message) => withPendingRunId(message, nextRunId));
          streamPersist.touch();
        };
        if (!storedRunId) recordRun(runId);
        try {
          const reply = await sendChatStream(persona, {
            model: targetModel,
            messages: wireHistory,
            initialText,
            runId,
            attach: Boolean(storedRunId) && !startsRun,
            onRun: recordRun,
            onSnapshot: () => updatePending(withReplayTrace, true),
            signal: sendControl.controller.signal,
            onDelta: (fullText) => {
              streamedText = fullText;
              streamRenderer.push(fullText);
              streamPersist.touch();
            },
            onActivity: recordStreamActivity,
            runtime: {
              ...runtime,
              ...(answered ? { clarifyMode: "answered" as const } : {}),
              surface: "chat",
              threadId: targetId,
              clientStartedAt: activePending.executedAt ?? activePending.createdAtIso ?? undefined,
              attachmentIds: files.map((file) => file.id).filter((id): id is string => Boolean(id)),
              attachmentNames: files.map((file) => file.name),
              contextAttachmentIds: contextAttachmentIds(
                thread.messages.slice(0, Math.max(pendingIndex, 0)),
              ),
            },
          });
          streamRenderer.cancel();
          streamPersist.cancel();
          const completed = await platformTimestamp(persona);
          const durationMs =
            activePending.startedAtMs != null ? Math.max(0, Date.now() - activePending.startedAtMs) : null;
          let savedThread: ChatThread = {
            ...thread,
            updated_at: completed.label,
            messages: thread.messages.map((message) =>
              message.id === pendingMessage.id
                ? finalizeAssistantMessage(latestMessageIn(threadsRef.current, targetId, message), deliveredOutcome(reply, { completed, executedAt: activePending.executedAt, durationMs }))
                : message,
            ),
          };
          setThreads((current) =>
            current.map((currentThread) => {
              if (currentThread.id !== targetId) return currentThread;
              savedThread = {
                ...currentThread,
                updated_at: completed.label,
                messages: currentThread.messages.map((message) =>
                  message.id === pendingMessage.id
                    ? finalizeAssistantMessage(message, deliveredOutcome(reply, { completed, executedAt: activePending.executedAt, durationMs }))
                    : message,
                ),
              };
              return savedThread;
            }),
          );
          persistThread(savedThread);
        } catch (error: unknown) {
          streamRenderer.cancel();
          streamPersist.cancel();
          const completed = await platformTimestamp(persona);
          const durationMs =
            activePending.startedAtMs != null ? Math.max(0, Date.now() - activePending.startedAtMs) : null;
          const failure = streamedFailureContent(error, sendControl.stopped, streamedText);
          let savedThread: ChatThread = {
            ...thread,
            updated_at: completed.label,
            messages: thread.messages.map((message) =>
              message.id === pendingMessage.id
                ? finalizeAssistantMessage(latestMessageIn(threadsRef.current, targetId, message), {
                    content: failure.content,
                    status: "error",
                    completed,
                    executedAt: activePending.executedAt,
                    durationMs,
                    failureNotice: failure.notice,
                  })
                : message,
            ),
          };
          setThreads((current) =>
            current.map((currentThread) => {
              if (currentThread.id !== targetId) return currentThread;
              savedThread = {
                ...currentThread,
                updated_at: completed.label,
                messages: currentThread.messages.map((message) =>
                  message.id === pendingMessage.id
                    ? finalizeAssistantMessage(message, {
                        content: failure.content,
                        status: "error",
                        completed,
                        executedAt: activePending.executedAt,
                        durationMs,
                        failureNotice: failure.notice,
                      })
                    : message,
                ),
              };
              return savedThread;
            }),
          );
          persistThread(savedThread);
        } finally {
          activeSendControllers.current.delete(targetId);
          setThreadSending(targetId, false);
        }
      })();
    },
    [enabled, enabledModels, fallbackModel, persistThread, persona, setThreadSending, updatePendingMessage],
  );

  useEffect(() => {
    // The server's copy decides first whether a reply is still running.
    if (!enabled || !ready || !hydrated) return;
    for (const thread of threads) {
      const pending = resumablePendingAssistant(thread);
      if (!pending) continue;
      if (sendingThreadIdsRef.current.has(thread.id)) continue;
      if (resumedPendingIds.current.has(pending.id)) continue;
      resumedPendingIds.current.add(pending.id);
      continuePendingAssistant(thread, pending);
    }
  }, [continuePendingAssistant, enabled, hydrated, ready, threads]);

  const answerQuestions = useCallback(
    (messageId: string, response: ClarifyResponse): boolean => {
      if (!enabled) return false;
      // Answer the question in the render that enabled the button. The async
      // thread snapshot can still hold the preceding, unfinished reply.
      const thread = activeThread;
      const target = thread?.messages.find((message) => message.id === messageId);
      if (!thread || !target || sendingThreadIdsRef.current.has(thread.id)) return false;
      const answered = answeredMessage(target, response, Date.now(), newChatRunId());
      if (!answered) return false;
      const updated: ChatThread = {
        ...thread,
        messages: thread.messages.map((message) => (message.id === messageId ? answered : message)),
      };
      const apply = (threads: ChatThread[]) => threads.map((item) => (item.id === thread.id ? updated : item));
      threadsRef.current = apply(threadsRef.current);
      setThreads(apply);
      resumedPendingIds.current.add(messageId);
      persistThread(updated);
      continuePendingAssistant(updated, answered, true);
      return true;
    },
    [activeThread, continuePendingAssistant, enabled, persistThread],
  );

  const selectThread = useCallback((id: string) => {
    setActiveId(id);
  }, []);

  const setModel = useCallback(
    (modelId: string) => {
      if (!enabledModels.some((model) => model.id === modelId)) return;
      const existing = threadsRef.current.find((thread) => thread.id === activeId);
      if (!existing) return;
      const updatedThread = { ...existing, model_id: modelId };
      setThreads((current) => current.map((thread) => (thread.id === activeId ? updatedThread : thread)));
      persistThread(updatedThread);
    },
    [activeId, enabledModels, persistThread],
  );

  const setDefaultModel = useCallback(
    (modelId: string) => {
      if (!enabledModels.some((model) => model.id === modelId)) return;
      try {
        window.localStorage.setItem(defaultModelStorageKey(persona), modelId);
      } catch {
        // Preference save is best-effort; still select the model for this chat.
      }
      setDefaultModelIdState(modelId);
      setModel(modelId);
    },
    [enabledModels, persona, setModel],
  );

  const togglePin = useCallback((chatId: string) => {
    const existing = threadsRef.current.find((thread) => thread.id === chatId);
    if (!existing) return;
    const updatedThread = { ...existing, pinned: !existing.pinned };
    setThreads((current) => current.map((thread) => (thread.id === chatId ? updatedThread : thread)));
    persistThread(updatedThread);
  }, [persistThread]);

  const markThreadRead = useCallback(
    (chatId: string) => {
      const existing = threadsRef.current.find((thread) => thread.id === chatId);
      if (!existing) return;
      const target = readableMessageId(existing);
      if (!target || existing.last_read_message_id === target) return;
      // Reading is not an edit: no save, so the chat keeps its place in the list.
      threadsRef.current = threadsRef.current.map((thread) =>
        thread.id === chatId ? { ...thread, last_read_message_id: target } : thread,
      );
      setThreads((current) =>
        current.map((thread) => (thread.id === chatId ? { ...thread, last_read_message_id: target } : thread)),
      );
      if (!enabled || isBlankNewChat(existing)) return;
      void markChatThreadRead(persona, chatId, target).catch(() => {
        // Usually the reply's own save is still in flight (409). That save's
        // completion re-sends this position, and the next save carries it.
      });
    },
    [enabled, persona],
  );

  const renameThread = useCallback(
    async (chatId: string, requestedTitle: string) => {
      const title = requestedTitle.trim().replace(/\s+/g, " ").slice(0, 160);
      if (!title) throw new Error("Chat title cannot be blank.");
      const existing = threadsRef.current.find((thread) => thread.id === chatId);
      if (!existing || existing.title === title) return;
      if (!enabled) throw new Error("Chat persistence is unavailable.");

      const optimistic: ChatThread = { ...existing, title, updated_at: "Just now" };
      setThreads((current) => current.map((thread) => (thread.id === chatId ? optimistic : thread)));

      try {
        const saved = await renameChatThread(persona, chatId, title);
        setThreads((current) =>
          current.map((thread) =>
            thread.id === chatId && thread.title === title
              ? preservePendingTraceState(thread, saved)
              : thread,
          ),
        );
      } catch (error) {
        setThreads((current) =>
          current.map((thread) =>
            thread.id === chatId && thread.title === title
              ? { ...thread, title: existing.title, updated_at: existing.updated_at }
              : thread,
          ),
        );
        throw error;
      }
    },
    [enabled, persona],
  );

  const generateThreadTitle = useCallback(
    async (chatId: string) => {
      if (!enabled) throw new Error("Chat persistence is unavailable.");
      // No optimistic update: the title is unknown until the provider answers,
      // so the current name stays honest until the server persists a new one.
      const saved = await generateChatThreadTitle(persona, chatId);
      setThreads((current) =>
        current.map((thread) =>
          thread.id === chatId ? preservePendingTraceState(thread, saved) : thread,
        ),
      );
    },
    [enabled, persona],
  );

  const newChat = useCallback(() => {
    setComposerFocusToken((token) => token + 1);
    const current = threadsRef.current;
    const currentModel = current.find((thread) => thread.id === activeId)?.model_id;
    const savedDefault = defaultModelId && enabledModels.some((item) => item.id === defaultModelId) ? defaultModelId : null;
    const lastModel = savedDefault ?? (enabledModels.some((item) => item.id === currentModel) ? currentModel ?? "" : fallbackModel);
    const existingEmpty = current.find((thread) => thread.messages.length === 0 && thread.title === "New chat");
    if (existingEmpty) {
      if (lastModel && existingEmpty.model_id !== lastModel) {
        const updatedEmpty = { ...existingEmpty, model_id: lastModel };
        setThreads((prev) => prev.map((thread) => (thread.id === existingEmpty.id ? updatedEmpty : thread)));
      }
      setActiveId(existingEmpty.id);
      return;
    }
    const fresh = createBlankThread(data, lastModel);
    setThreads((prev) => [fresh, ...prev]);
    setActiveId(fresh.id);
  }, [activeId, data, defaultModelId, enabledModels, fallbackModel]);

  const archiveThread = useCallback(
    (chatId: string) => {
      const existing = threadsRef.current.find((thread) => thread.id === chatId);
      if (!existing) return;
      const updatedThread: ChatThread = { ...existing, archived: true, pinned: false, updated_at: "Just now" };
      setThreads((current) => current.map((thread) => (thread.id === chatId ? updatedThread : thread)));
      persistThread(updatedThread);

      if (activeIdRef.current !== chatId) return;
      const current = threadsRef.current;
      const existingEmpty = current.find((thread) => thread.id !== chatId && isBlankNewChat(thread));
      if (existingEmpty) {
        setActiveId(existingEmpty.id);
        return;
      }
      const fresh = createBlankThread(data, fallbackModel);
      setThreads((currentThreads) => [fresh, ...currentThreads]);
      setActiveId(fresh.id);
    },
    [data, fallbackModel, persistThread],
  );

  const restoreThread = useCallback(
    (chatId: string) => {
      const existing = threadsRef.current.find((thread) => thread.id === chatId);
      if (!existing || !existing.archived) return;
      const updatedThread: ChatThread = { ...existing, archived: false, updated_at: "Just now" };
      setThreads((current) => current.map((thread) => (thread.id === chatId ? updatedThread : thread)));
      persistThread(updatedThread);
    },
    [persistThread],
  );

  const deleteThread = useCallback(
    async (chatId: string) => {
      const existing = threadsRef.current.find((thread) => thread.id === chatId);
      if (!existing) return;
      // Permanent delete can be refused (a legal hold, an outage), so the chat
      // leaves only once the server agrees. A 404 means it is already gone.
      if (enabled && !isBlankNewChat(existing)) {
        await deleteChatThread(persona, chatId).catch((error: unknown) => {
          if (!(error instanceof ChatRequestError && error.status === 404)) throw error;
        });
      }
      setThreads((current) => current.filter((thread) => thread.id !== chatId));

      if (activeIdRef.current !== chatId) return;
      const remaining = threadsRef.current.filter((thread) => thread.id !== chatId);
      const existingEmpty = remaining.find((thread) => isBlankNewChat(thread));
      if (existingEmpty) {
        setActiveId(existingEmpty.id);
        return;
      }
      const fresh = createBlankThread(data, fallbackModel);
      setThreads((currentThreads) => [fresh, ...currentThreads]);
      setActiveId(fresh.id);
    },
    [data, enabled, fallbackModel, persona],
  );

  const moveThreadToFolder = useCallback(
    (chatId: string, folderId: string | null) => {
      const existing = threadsRef.current.find((thread) => thread.id === chatId);
      if (!existing) return;
      const updatedThread: ChatThread = { ...existing, archived: false, folder_id: folderId, updated_at: "Just now" };
      setThreads((current) => current.map((thread) => (thread.id === chatId ? updatedThread : thread)));
      persistThread(updatedThread);
    },
    [persistThread],
  );

  const branchFromMessage = useCallback(
    (messageId: string) => {
      const current = threadsRef.current;
      const sourceThread = current.find((thread) => thread.id === activeIdRef.current);
      if (!sourceThread) return null;
      const messageIndex = sourceThread.messages.findIndex((message) => message.id === messageId);
      if (messageIndex < 0) return null;
      const sourceMessage = messageWithActiveResponseVersion(sourceThread.messages[messageIndex]);
      let priorUserIndex = -1;
      for (let index = messageIndex - 1; index >= 0; index -= 1) {
        if (sourceThread.messages[index].role === "user") {
          priorUserIndex = index;
          break;
        }
      }
      const branchContext =
        priorUserIndex >= 0
          ? [sourceThread.messages[priorUserIndex], sourceMessage]
          : [sourceMessage];
      const branchMessages = branchContext.map((message) => {
        const createdAtIso = new Date().toISOString();
        return {
          ...message,
          id: uid("msg"),
          createdAt: formatTimeLabel(createdAtIso),
          createdAtIso,
          startedAtMs: undefined,
        };
      });
      const branchTitleBase =
        sourceThread.title && sourceThread.title !== "New chat"
          ? stripBranchPrefix(sourceThread.title)
          : sourceMessage.content;
      const branchThread: ChatThread = {
        id: uid("branch"),
        tenant_id: sourceThread.tenant_id,
        owner_user_id: sourceThread.owner_user_id,
        title: `Branch: ${deriveTitle(branchTitleBase)}`,
        model_id: sourceThread.model_id || fallbackModel,
        group_id: sourceThread.group_id,
        pinned: false,
        archived: false,
        folder_id: null,
        used_agent: sourceThread.used_agent,
        updated_at: "Just now",
        messages: branchMessages,
      };
      setThreads((currentThreads) => [branchThread, ...currentThreads]);
      setActiveId(branchThread.id);
      setComposerFocusToken((token) => token + 1);
      persistThread(branchThread);
      return branchThread;
    },
    [fallbackModel, persistThread],
  );

  const regenerateResponse = useCallback(
    (messageId: string) => {
      if (!enabled) return false;
      const sourceThread = threadsRef.current.find((thread) => thread.id === activeIdRef.current);
      if (!sourceThread) return false;
      const sourceIndex = sourceThread.messages.findIndex((message) => message.id === messageId);
      const sourceMessage = sourceThread.messages[sourceIndex];
      const activeSourceMessage = sourceMessage ? messageWithActiveResponseVersion(sourceMessage) : null;
      if (!activeSourceMessage || activeSourceMessage.role !== "assistant" || activeSourceMessage.status === "pending") {
        return false;
      }
      let priorUserIndex = -1;
      for (let index = sourceIndex - 1; index >= 0; index -= 1) {
        if (sourceThread.messages[index].role === "user") {
          priorUserIndex = index;
          break;
        }
      }
      if (priorUserIndex < 0) return false;
      const priorUser = sourceThread.messages[priorUserIndex];
      const text = priorUser.content.trim();
      const files = priorUser.attachments ?? [];
      if (!text && files.length === 0) return false;

      const targetId = sourceThread.id;
      if (sendingThreadIdsRef.current.has(targetId)) return false;
      const runtime = runtimeFromMessage(activeSourceMessage) ?? runtimeFromMessage(priorUser);
      const targetModel = targetModelForRequest(enabledModels, sourceThread.model_id, fallbackModel, runtime);
      if (!targetModel) return false;

      setThreadSending(targetId, true);
      void (async () => {
        const sendControl = { controller: new AbortController(), stopped: false };
        activeSendControllers.current.set(targetId, sendControl);
        const started = await platformTimestamp(persona);
        const storedRuntime = persistableRuntime(runtime);
        const runId = newChatRunId();
        const versions = responseVersionsForMessage(sourceMessage);
        const nextVersion: ChatResponseVersion = {
          id: uid("version"),
          label: `Version ${versions.length + 1}`,
          content: "",
          createdAt: started.label,
          createdAtIso: started.iso,
          executedAt: started.iso,
          status: "pending",
          citations: [],
          activityTrace: startTrace(traceStart(data, targetModel, files, runtime)),
          startedAtMs: Date.now(),
          metadata: {
            clockSource: started.source,
            regeneratedFromMessageId: sourceMessage.id,
            regeneratedFromUserMessageId: priorUser.id,
            runId,
            [SENT_TO_MODEL_KEY]: targetModel,
            ...(storedRuntime ? { chatRuntime: storedRuntime } : {}),
          },
        };
        const nextVersions = [...versions, nextVersion];
        const pendingMessage = withResponseVersions(sourceMessage, nextVersions, nextVersions.length - 1);
        resumedPendingIds.current.add(pendingMessage.id);
        const regeneratedMessages = sourceThread.messages.map((message, index) =>
          index === sourceIndex ? pendingMessage : message,
        );
        const wireHistory = [
          regenerationQualityMessage(activeSourceMessage),
          ...wireMessagesFrom(sourceThread.messages.slice(0, priorUserIndex + 1)),
        ].filter((message): message is ChatWireMessage => Boolean(message));
        const updated: ChatThread = {
          ...sourceThread,
          model_id: targetModel,
          updated_at: started.label,
          used_agent: sourceThread.used_agent || Boolean(runtime?.agentEnabled),
          messages: regeneratedMessages,
        };

        setThreads((current) => [updated, ...current.filter((thread) => thread.id !== targetId)]);
        setActiveId(targetId);
        persistThread(updated);

        let streamedText = "";
        const updatePending = (update: (message: ChatMessage) => ChatMessage, fromStream = false) =>
          updatePendingMessage(targetId, sourceMessage.id, update, fromStream);
        const streamRenderer = createThrottledStreamUpdate((fullText) => {
          const nowMs = Date.now();
          updatePendingMessage(targetId, sourceMessage.id, (message) => withStreamedPendingContent(message, fullText, nowMs), true);
        });
        const recordStreamActivity = (activity: ChatStreamActivity) => {
          updatePending((message) => withPendingActivity(message, activity), true);
          streamPersist.touch();
        };
        const streamPersist = createThrottledPersist(() => {
          const current = threadsRef.current.find((item) => item.id === targetId);
          if (current) void persistThread(current);
        });

        try {
          const reply = await sendChatStream(persona, {
            model: targetModel,
            messages: wireHistory,
            runId,
            onRun: (nextRunId) => {
              updatePending((message) => withPendingRunId(message, nextRunId));
              streamPersist.touch();
            },
            signal: sendControl.controller.signal,
            onDelta: (fullText) => {
              streamedText = fullText;
              streamRenderer.push(fullText);
              streamPersist.touch();
            },
            onActivity: recordStreamActivity,
            runtime: {
              ...runtime,
              surface: "chat",
              threadId: targetId,
              clientStartedAt: started.iso,
              attachmentIds: files.map((file) => file.id).filter((id): id is string => Boolean(id)),
              attachmentNames: files.map((file) => file.name),
              contextAttachmentIds: contextAttachmentIds(sourceThread.messages.slice(0, priorUserIndex)),
            },
          });
          streamRenderer.cancel();
          streamPersist.cancel();
          const completed = await platformTimestamp(persona);
          const durationMs = timestampDurationMs(started, completed);
          let savedThread: ChatThread = {
            ...updated,
            updated_at: completed.label,
            messages: updated.messages.map((message) =>
              message.id === sourceMessage.id
                ? finalizeAssistantMessage(latestMessageIn(threadsRef.current, targetId, message), deliveredOutcome(reply, { completed, executedAt: started.iso, durationMs }))
                : message,
            ),
          };
          setThreads((current) =>
            current.map((thread) => {
              if (thread.id !== targetId) return thread;
              savedThread = {
                ...thread,
                updated_at: completed.label,
                messages: thread.messages.map((message) =>
                  message.id === sourceMessage.id
                    ? finalizeAssistantMessage(message, deliveredOutcome(reply, { completed, executedAt: started.iso, durationMs }))
                    : message,
                ),
              };
              return savedThread;
            }),
          );
          persistThread(savedThread);
        } catch (error: unknown) {
          streamRenderer.cancel();
          streamPersist.cancel();
          const completed = await platformTimestamp(persona);
          const durationMs = timestampDurationMs(started, completed);
          const failure = streamedFailureContent(error, sendControl.stopped, streamedText);
          let savedThread: ChatThread = {
            ...updated,
            updated_at: completed.label,
            messages: updated.messages.map((message) =>
              message.id === sourceMessage.id
                ? finalizeAssistantMessage(latestMessageIn(threadsRef.current, targetId, message), {
                    content: failure.content,
                    status: "error",
                    completed,
                    executedAt: started.iso,
                    durationMs,
                    failureNotice: failure.notice,
                  })
                : message,
            ),
          };
          setThreads((current) =>
            current.map((thread) => {
              if (thread.id !== targetId) return thread;
              savedThread = {
                ...thread,
                updated_at: completed.label,
                messages: thread.messages.map((message) =>
                  message.id === sourceMessage.id
                    ? finalizeAssistantMessage(message, {
                        content: failure.content,
                        status: "error",
                        completed,
                        executedAt: started.iso,
                        durationMs,
                        failureNotice: failure.notice,
                      })
                    : message,
                ),
              };
              return savedThread;
            }),
          );
          persistThread(savedThread);
        } finally {
          activeSendControllers.current.delete(targetId);
          setThreadSending(targetId, false);
        }
      })();
      return true;
    },
    [data, enabled, enabledModels, fallbackModel, persistThread, persona, setThreadSending, updatePendingMessage],
  );

  const selectResponseVersion = useCallback(
    (messageId: string, versionIndex: number) => {
      const sourceThread = threadsRef.current.find((thread) => thread.id === activeIdRef.current);
      if (!sourceThread) return false;
      const sourceMessage = sourceThread.messages.find((message) => message.id === messageId);
      if (!sourceMessage || sourceMessage.role !== "assistant") return false;
      const versions = responseVersionsForMessage(sourceMessage);
      if (versions.length < 2 || versionIndex < 0 || versionIndex >= versions.length) return false;
      const updatedMessage = withResponseVersions(sourceMessage, versions, versionIndex);
      const updatedThread: ChatThread = {
        ...sourceThread,
        messages: sourceThread.messages.map((message) => (message.id === messageId ? updatedMessage : message)),
      };
      setThreads((current) => current.map((thread) => (thread.id === sourceThread.id ? updatedThread : thread)));
      persistThread(updatedThread);
      return true;
    },
    [persistThread],
  );

  /** Rewrites a block (a fence or a table) in a finished reply (its active
   * response version, when it has several) and saves the thread. */
  const replaceAssistantFence = useCallback(
    (messageId: string, replace: (content: string) => string | null) => {
      const sourceThread = threadsRef.current.find((thread) => thread.id === activeIdRef.current);
      if (!sourceThread) return false;
      const sourceMessage = sourceThread.messages.find((message) => message.id === messageId);
      if (!sourceMessage || sourceMessage.role !== "assistant" || sourceMessage.status === "pending") return false;
      const rawVersions = sourceMessage.metadata?.responseVersions;
      let updatedMessage: ChatMessage;
      if (Array.isArray(rawVersions) && rawVersions.length > 0) {
        const versions = responseVersionsForMessage(sourceMessage);
        const activeIndex = activeResponseVersionIndex(sourceMessage);
        const activeContent = versions[activeIndex]?.content ?? sourceMessage.content;
        const replaced = replace(activeContent);
        if (replaced === null) return false;
        const nextVersions = versions.map((version, index) =>
          index === activeIndex ? { ...version, content: replaced } : version,
        );
        updatedMessage = withResponseVersions(sourceMessage, nextVersions, activeIndex);
      } else {
        // Never fabricate a responseVersions array for a message that has
        // none: version metadata should only appear once a regeneration
        // actually happened.
        const replaced = replace(sourceMessage.content);
        if (replaced === null) return false;
        updatedMessage = { ...sourceMessage, content: replaced };
      }
      const updatedThread: ChatThread = {
        ...sourceThread,
        messages: sourceThread.messages.map((message) => (message.id === messageId ? updatedMessage : message)),
      };
      setThreads((current) => current.map((thread) => (thread.id === sourceThread.id ? updatedThread : thread)));
      persistThread(updatedThread);
      return true;
    },
    [persistThread],
  );

  const updateAssistantDiagram = useCallback(
    (messageId: string, previousSource: string, nextSource: string) =>
      replaceAssistantFence(messageId, (content) => replaceDiagramFence(content, previousSource, nextSource)),
    [replaceAssistantFence],
  );

  const updateAssistantCode = useCallback(
    (messageId: string, previousSource: string, nextSource: string, occurrence: number) =>
      replaceAssistantFence(messageId, (content) => replaceCodeFence(content, previousSource, nextSource, occurrence)),
    [replaceAssistantFence],
  );

  const updateAssistantTable = useCallback(
    (messageId: string, previous: MarkdownTable, next: MarkdownTable, occurrence: number) =>
      replaceAssistantFence(messageId, (content) => replaceMarkdownTable(content, previous, next, occurrence)),
    [replaceAssistantFence],
  );

  const startChatSend = useCallback(
    (thread: ChatThread, content: string, attachments?: ChatAttachment[], runtime?: ChatRuntimeOptions) => {
      const text = content.trim();
      const files = attachments ?? [];
      if (!enabled || (!text && files.length === 0)) return false;

      const targetId = thread.id;
      if (sendingThreadIdsRef.current.has(targetId)) return false;
      const targetModel = targetModelForRequest(enabledModels, thread.model_id, fallbackModel, runtime);
      if (!targetModel) return false;
      const shouldAutoNameThread = thread.messages.length === 0 && thread.title === "New chat";

      setThreadSending(targetId, true);
      void (async () => {
        const sendControl = { controller: new AbortController(), stopped: false };
        activeSendControllers.current.set(targetId, sendControl);
        const started = await platformTimestamp(persona);
        const storedRuntime = persistableRuntime(runtime);
        const userMessage: ChatMessage = {
          id: uid("msg"),
          role: "user",
          content: text,
          createdAt: started.label,
          createdAtIso: started.iso,
          status: "ok",
          attachments: files.length ? files : undefined,
          metadata: { clockSource: started.source, ...(storedRuntime ? { chatRuntime: storedRuntime } : {}) },
        };
        const pendingId = uid("msg");
        const runId = newChatRunId();
        resumedPendingIds.current.add(pendingId);
        const pendingMessage: ChatMessage = {
          id: pendingId,
          role: "assistant",
          content: "",
          createdAt: started.label,
          createdAtIso: started.iso,
          executedAt: started.iso,
          status: "pending",
          citations: [],
          activityTrace: startTrace(traceStart(data, targetModel, files, runtime)),
          startedAtMs: Date.now(),
          metadata: {
            clockSource: started.source,
            runId,
            [SENT_TO_MODEL_KEY]: targetModel,
            ...(storedRuntime ? { chatRuntime: storedRuntime } : {}),
          },
        };

        const nextMessages = [...thread.messages, userMessage, pendingMessage];
        const wireHistory = wireMessagesFrom(nextMessages);

        const derivedTitle = text ? deriveTitle(text) : files[0]?.name ?? "New chat";
        const updated: ChatThread = {
          ...thread,
          title: thread.messages.length === 0 || thread.title === "New chat" ? derivedTitle : thread.title,
          model_id: targetModel,
          updated_at: started.label,
          used_agent: Boolean(runtime?.agentEnabled),
          messages: nextMessages,
        };

        // The ref gets the new reply now, not after the next render, so a
        // stream event that arrives first has a reply to land on.
        const addThread = (threads: ChatThread[]) => [updated, ...threads.filter((item) => item.id !== targetId)];
        threadsRef.current = addThread(threadsRef.current);
        setThreads(addThread);
        setActiveId(targetId);
        persistThread(updated);

        let streamedText = "";
        const updatePending = (update: (message: ChatMessage) => ChatMessage, fromStream = false) =>
          updatePendingMessage(targetId, pendingId, update, fromStream);
        const streamRenderer = createThrottledStreamUpdate((fullText) => {
          const nowMs = Date.now();
          updatePendingMessage(targetId, pendingId, (message) => withStreamedPendingContent(message, fullText, nowMs), true);
        });
        const recordStreamActivity = (activity: ChatStreamActivity) => {
          updatePending((message) => withPendingActivity(message, activity), true);
          streamPersist.touch();
        };
        const streamPersist = createThrottledPersist(() => {
          const current = threadsRef.current.find((item) => item.id === targetId);
          if (current) void persistThread(current);
        });

        try {
          const reply = await sendChatStream(persona, {
            model: targetModel,
            messages: wireHistory,
            runId,
            onRun: (nextRunId) => {
              updatePending((message) => withPendingRunId(message, nextRunId));
              streamPersist.touch();
            },
            signal: sendControl.controller.signal,
            onDelta: (fullText) => {
              streamedText = fullText;
              streamRenderer.push(fullText);
              streamPersist.touch();
            },
            onActivity: recordStreamActivity,
            onConcealedPrompt: (concealed) => {
              // Personal-data protection: show the prompt exactly as it is
              // stored. The save round-trip converges on the same text; this
              // just avoids showing the original value in the meantime.
              setThreads((current) =>
                current.map((currentThread) =>
                  currentThread.id !== targetId
                    ? currentThread
                    : {
                        ...currentThread,
                        title: currentThread.title === derivedTitle ? deriveTitle(concealed) : currentThread.title,
                        messages: currentThread.messages.map((message) =>
                          message.id === userMessage.id ? { ...message, content: concealed } : message,
                        ),
                      },
                ),
              );
            },
            runtime: {
              ...runtime,
              surface: "chat",
              threadId: targetId,
              clientStartedAt: started.iso,
              attachmentIds: files.map((file) => file.id).filter((id): id is string => Boolean(id)),
              attachmentNames: files.map((file) => file.name),
              contextAttachmentIds: contextAttachmentIds(thread.messages),
            },
          });
          streamRenderer.cancel();
          streamPersist.cancel();
          const completed = await platformTimestamp(persona);
          const durationMs = timestampDurationMs(started, completed);
          let savedThread: ChatThread = {
            ...updated,
            updated_at: completed.label,
            messages: updated.messages.map((message) =>
              message.id === pendingId
                ? finalizeAssistantMessage(latestMessageIn(threadsRef.current, targetId, message), deliveredOutcome(reply, { completed, executedAt: started.iso, durationMs }))
                : message,
            ),
          };
          setThreads((current) =>
            current.map((thread) => {
              if (thread.id !== targetId) return thread;
              savedThread = {
                ...thread,
                updated_at: completed.label,
                messages: thread.messages.map((message) =>
                  message.id === pendingId
                    ? finalizeAssistantMessage(message, deliveredOutcome(reply, { completed, executedAt: started.iso, durationMs }))
                    : message,
                ),
              };
              return savedThread;
            }),
          );
          const persisted = persistThread(savedThread);
          if (shouldAutoNameThread) {
            void persisted.then(async (persistedThread) => {
              if (!persistedThread) return;
              try {
                const titled = await generateChatThreadTitle(persona, targetId, {
                  expectedTitle: persistedThread.title,
                });
                setThreads((current) =>
                  current.map((currentThread) =>
                    currentThread.id === targetId && currentThread.title === persistedThread.title
                      ? preservePendingTraceState(currentThread, titled)
                      : currentThread,
                  ),
                );
              } catch {
                // Automatic naming is best-effort. The prompt-derived fallback
                // stays visible, and the manual rename controls remain available.
              }
            });
          }
        } catch (error: unknown) {
          streamRenderer.cancel();
          streamPersist.cancel();
          const completed = await platformTimestamp(persona);
          const durationMs = timestampDurationMs(started, completed);
          const failure = streamedFailureContent(error, sendControl.stopped, streamedText);
          let savedThread: ChatThread = {
            ...updated,
            updated_at: completed.label,
            messages: updated.messages.map((message) =>
              message.id === pendingId
                ? finalizeAssistantMessage(latestMessageIn(threadsRef.current, targetId, message), {
                    content: failure.content,
                    status: "error",
                    completed,
                    executedAt: started.iso,
                    durationMs,
                    failureNotice: failure.notice,
                  })
                : message,
            ),
          };
          setThreads((current) =>
            current.map((thread) => {
              if (thread.id !== targetId) return thread;
              savedThread = {
                ...thread,
                updated_at: completed.label,
                messages: thread.messages.map((message) =>
                  message.id === pendingId
                    ? finalizeAssistantMessage(message, {
                        content: failure.content,
                        status: "error",
                        completed,
                        executedAt: started.iso,
                        durationMs,
                        failureNotice: failure.notice,
                      })
                    : message,
                ),
              };
              return savedThread;
            }),
          );
          persistThread(savedThread);
        } finally {
          activeSendControllers.current.delete(targetId);
          setThreadSending(targetId, false);
        }
      })();
      return true;
    },
    [data, enabled, enabledModels, fallbackModel, persistThread, persona, setThreadSending, updatePendingMessage],
  );

  /**
   * Stop the reply in flight for a thread (default: the active thread). The
   * server run keeps going when a page goes away, so stopping asks it to
   * stop; the pending message settles into an honest "stopped by you" error.
   */
  const stopResponse = useCallback((threadId?: string) => {
    const targetId = threadId ?? activeIdRef.current;
    const entry = activeSendControllers.current.get(targetId);
    if (!entry) return false;
    entry.stopped = true;
    entry.controller.abort();
    const thread = threadsRef.current.find((item) => item.id === targetId);
    const pending = thread ? resumablePendingAssistant(thread) : null;
    const runId = pending ? pendingRunId(pending) : null;
    if (runId) void cancelChatRun(persona, runId).catch(() => undefined);
    return true;
  }, [persona]);

  const editUserMessage = useCallback(
    (messageId: string, content: string) => {
      if (!enabled) return false;
      const sourceThread = threadsRef.current.find((thread) => thread.id === activeIdRef.current);
      if (!sourceThread) return false;
      if (sendingThreadIdsRef.current.has(sourceThread.id)) return false;
      const messageIndex = sourceThread.messages.findIndex((message) => message.id === messageId);
      if (messageIndex < 0) return false;
      const sourceMessage = sourceThread.messages[messageIndex];
      if (sourceMessage.role !== "user") return false;
      const text = content.trim();
      const files = sourceMessage.attachments ?? [];
      if (!text && files.length === 0) return false;
      // Truncate at the edited message: drop it and everything after, then
      // re-run the existing send path. startChatSend rebuilds the thread from
      // this truncated history, so no stale later answer can survive.
      const truncated: ChatThread = {
        ...sourceThread,
        messages: sourceThread.messages.slice(0, messageIndex),
      };
      return startChatSend(truncated, text, files, runtimeFromMessage(sourceMessage));
    },
    [enabled, startChatSend],
  );

  const sendMessage = useCallback(
    (content: string, attachments?: ChatAttachment[], runtime?: ChatRuntimeOptions) => {
      const current = threadsRef.current;
      const existing = current.find((item) => item.id === activeId);
      const thread: ChatThread = existing ?? createBlankThread(data, fallbackModel);
      startChatSend(thread, content, attachments, runtime);
    },
    [activeId, data, fallbackModel, startChatSend],
  );

  const sendMessageInNewThread = useCallback(
    (content: string, attachments?: ChatAttachment[], runtime?: ChatRuntimeOptions) => {
      const sourceThread = threadsRef.current.find((thread) => thread.id === activeIdRef.current);
      const sourceModel =
        sourceThread?.model_id && enabledModels.some((model) => model.id === sourceThread.model_id)
          ? sourceThread.model_id
          : fallbackModel;
      const fresh = createBlankThread(data, sourceModel);
      if (sourceThread && (data.me.role === "PLATFORM_OWNER" || data.me.group_ids.includes(sourceThread.group_id))) {
        fresh.group_id = sourceThread.group_id;
      }
      return startChatSend(fresh, content, attachments, runtime) ? fresh : null;
    },
    [data, enabledModels, fallbackModel, startChatSend],
  );

  const runAutomationNow = useCallback(
    async (automation: Automation, input?: string): Promise<void> => {
      if (!enabled) return;
      const current = threadsRef.current;
      const existing = current.find((item) => item.id === activeId);
      const thread: ChatThread = existing ?? createBlankThread(data, fallbackModel);
      const targetId = thread.id;
      if (sendingThreadIdsRef.current.has(targetId)) return;

      const chainInput = input?.trim() || "";
      setThreadSending(targetId, true);
      const started = await platformTimestamp(persona);
      const userMessage: ChatMessage = {
        id: uid("msg"),
        role: "user",
        content: chainInput || `Run the “${automation.name}” automation now`,
        createdAt: started.label,
        createdAtIso: started.iso,
        status: "ok",
        metadata: {
          clockSource: started.source,
          automation_id: automation.id,
          automation_name: automation.name,
        },
      };
      const pendingId = uid("msg");
      const pendingMessage: ChatMessage = {
        id: pendingId,
        role: "assistant",
        content: "",
        createdAt: started.label,
        createdAtIso: started.iso,
        executedAt: started.iso,
        status: "pending",
        citations: [],
        startedAtMs: Date.now(),
        metadata: { clockSource: started.source },
      };
      const updated: ChatThread = {
        ...thread,
        title:
          thread.messages.length === 0 || thread.title === "New chat"
            ? deriveTitle(chainInput || `Automation: ${automation.name}`)
            : thread.title,
        updated_at: started.label,
        messages: [...thread.messages, userMessage, pendingMessage],
      };
      setThreads((prev) => [updated, ...prev.filter((item) => item.id !== targetId)]);
      setActiveId(targetId);
      persistThread(updated);

      const finishWith = (content: string, status: ChatMessage["status"], completed: PlatformTimestamp) => {
        const durationMs = timestampDurationMs(started, completed);
        let savedThread: ChatThread = updated;
        setThreads((currentThreads) =>
          currentThreads.map((item) => {
            if (item.id !== targetId) return item;
            savedThread = {
              ...item,
              updated_at: completed.label,
              messages: item.messages.map((message) =>
                message.id === pendingId
                  ? {
                      ...message,
                      content,
                      status,
                      createdAt: completed.label,
                      createdAtIso: completed.iso,
                      executedAt: started.iso,
                      completedAt: completed.iso,
                      durationMs,
                      metadata: { ...(message.metadata ?? {}), clockSource: completed.source },
                    }
                  : message,
              ),
            };
            return savedThread;
          }),
        );
        persistThread(savedThread);
      };

      try {
        const result = await runAutomation(
          persona,
          automation.id,
          chainInput ? { input: chainInput } : {},
        );
        const completed = await platformTimestamp(persona);
        // The final step's output IS the answer — earlier steps already fed
        // into it, so surfacing every intermediate draft would bury the reply.
        const finalOutput =
          result.final_output?.trim() ||
          result.transcript[result.transcript.length - 1]?.output ||
          "The automation finished without output.";
        const chainLabel = result.transcript.map((step) => step.model_name).join(" → ");
        // A cut-off answer must say so rather than reading as complete.
        const cutOff = result.transcript[result.transcript.length - 1]?.truncated
          ? "\n\n_Answer stopped at the step's token limit — it may be incomplete._"
          : "";
        // Surface the schedule state so a manual run on a paused automation
        // is never mistaken for the schedule being active (or vice versa).
        const scheduleNote = automation.enabled ? "" : " · schedule paused";
        finishWith(
          `**${automation.name}** · ${result.transcript.length} step${
            result.transcript.length === 1 ? "" : "s"
          } (${chainLabel})${scheduleNote}\n\n${finalOutput}${cutOff}`,
          "ok",
          completed,
        );
      } catch (error: unknown) {
        const completed = await platformTimestamp(persona);
        let friendly: string;
        if (error instanceof ChatRequestError) {
          // No HTTP status means the connection itself failed or was cut —
          // the generic "check your connection" copy reads as a mystery and
          // gets misattributed to unrelated settings.
          friendly =
            error.status === undefined
              ? "the server did not respond, so the run never completed. If Aperture Chat was just updated or restarted, try again in a moment."
              : error.message;
        } else {
          friendly = "Something went wrong running the automation. Please try again.";
        }
        // Head off the natural misread that pausing caused the failure:
        // pausing only stops the schedule, never manual runs.
        const pausedNote = automation.enabled
          ? ""
          : "\n\n_This automation's schedule is paused. Pausing does not block manual runs — the cause above is the real one._";
        finishWith(
          `**${automation.name}** could not run: ${friendly}${pausedNote}`,
          "error",
          completed,
        );
      } finally {
        setThreadSending(targetId, false);
      }
    },
    [activeId, data, enabled, fallbackModel, persistThread, persona, setThreadSending],
  );

  const unsyncedThreadCount = useMemo(
    () => threads.filter((thread) => thread.syncPending && !isBlankNewChat(thread)).length,
    [threads],
  );

  return {
    threads,
    activeId,
    activeThread,
    hydrated,
    unsyncedThreadCount,
    retryUnsyncedThreads,
    saveThreadNow,
    model,
    enabledModels,
    isSending,
    composerFocusToken,
    defaultModelId,
    selectThread,
    newChat,
    setModel,
    setDefaultModel,
    togglePin,
    markThreadRead,
    renameThread,
    generateThreadTitle,
    archiveThread,
    restoreThread,
    deleteThread,
    moveThreadToFolder,
    setThreadMatter,
    branchFromMessage,
    regenerateResponse,
    answerQuestions,
    editUserMessage,
    stopResponse,
    selectResponseVersion,
    updateAssistantDiagram,
    updateAssistantCode,
    updateAssistantTable,
    sendMessage,
    sendMessageInNewThread,
    runAutomationNow,
  };
}
