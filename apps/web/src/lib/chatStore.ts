import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type SetStateAction } from "react";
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
import { readableMessageId } from "./chatReadState";
import type { AutomationRunStep } from "./automationRuns";
import { adoptUnsent, createSyncLedger, withUnsentRecord, type SyncLedger } from "./chatSync";
import { writeMakingRoomFromDrafts } from "./draftServerSync";
import { threadMatterId } from "./chatMatter";
import { useChatSync, type ThreadLookup } from "./useChatSync";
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
import { preferredModel, usableModels, visibleAgentProfiles } from "./modelAccess";
import {
  SENT_TO_MODEL_KEY,
  activeResponseVersionIndex,
  hasResponseVersions,
  messageWithActiveResponseVersion,
  pendingRunId,
  responseVersionsForMessage,
  versionFromMessage,
  withResponseVersions,
  type ChatResponseVersion,
} from "./responseVersions";
import { formatTimeLabel, platformTimestamp, type PlatformTimestamp } from "./serverClock";

export {
  SENT_TO_MODEL_KEY,
  activeResponseVersionIndex,
  messageWithActiveResponseVersion,
  pendingRunId,
  responseVersionsForMessage,
  type ChatResponseVersion,
} from "./responseVersions";

const STORAGE_PREFIX = "aperture-chats-v2";
const NO_MESSAGES: ReadonlySet<string> = new Set();
const DEFAULT_MODEL_PREFIX = "aperture-default-model";

export function chatsStorageKey(persona: string) {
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

/** The name a chat starts with: its first words, or its first file. */
function titleFromMessage(message: Pick<ChatMessage, "content" | "attachments">) {
  return message.content ? deriveTitle(message.content) : message.attachments?.[0]?.name ?? "New chat";
}

/** Nobody has named the chat yet, and it is still about one message. */
function isNamedAfterFirstMessage(thread: ChatThread) {
  const asked = thread.messages.filter((message) => message.role === "user");
  return asked.length === 1 && thread.title === titleFromMessage(asked[0]);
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
  /** The agents this person can see. One they chose answers even though it is
   * not itself a model they were given; the server decides what it may do. */
  agents: ModelConfig[] = [],
) {
  const requestedModel = runtime?.modelOverride || threadModelId;
  const availableRequestedModel =
    enabledModels.find((item) => item.id === requestedModel) ??
    agents.find((item) => item.id === runtime?.modelOverride);
  const availableThreadModel = enabledModels.find((item) => item.id === threadModelId);
  // Model selection is a user contract. Complexity affects the work trace and
  // continuation behavior, but must never silently substitute another model.
  return availableRequestedModel?.id ?? availableThreadModel?.id ?? fallbackModel;
}

/** The model a chat keeps after a reply: an agent answers in a chat without
 * becoming the model the person chose for it. */
function keptModel(thread: ChatThread, targetModel: string, agents: ModelConfig[]): string {
  return agents.some((agent) => agent.id === targetModel) && thread.model_id ? thread.model_id : targetModel;
}

/** A stored or server copy of a chat, in the form this app shows and saves. */
export function normalizeThread(thread: ChatThread): ChatThread {
  return {
    ...thread,
    title: normalizeBranchTitle(thread.title),
    messages: foldRegeneratedMessages(thread.messages).map(withServerSettledTrace),
  };
}

/* ------------------------------------------------------------------ */
/* Replies generated by server runs                                    */
/* ------------------------------------------------------------------ */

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

type StoredChats = { persona: string; threads: ChatThread[]; ledger: SyncLedger };

function writeStoredChats({ persona, threads, ledger }: StoredChats) {
  const stored = threads.map((thread) => withUnsentRecord(ledger.copyOf(thread.id), thread));
  writeMakingRoomFromDrafts(chatsStorageKey(persona), JSON.stringify(stored), persona);
}

/** What a reply in flight and a response version have in common. */
type PendingReply = Omit<ChatResponseVersion, "id" | "label">;

/** Applies a patch to the reply still being written: the newest response
 * version of a regenerated message, or the message itself. */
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
    return parseStoredThreads(window.localStorage.getItem(chatsStorageKey(persona)), persona);
  } catch {
    // Unavailable storage starts from an empty history.
    return [];
  }
}

function parseStoredThreads(raw: string | null, persona: string): ChatThread[] {
  try {
    if (raw) {
      const parsed = JSON.parse(raw);
      if (isThreadArray(parsed) && parsed.length > 0) {
        return parsed
          .filter((thread) => !thread.owner_user_id || thread.owner_user_id === persona)
          .map((thread) => normalizeThread(thread));
      }
    }
  } catch {
    // A corrupt list starts from an empty history.
  }
  // No demo seeding: Pinned/Recent start empty and only fill from real chats.
  return [];
}

/** What the server is known to have of the chats read back from storage. */
function ledgerFrom(threads: ChatThread[]): SyncLedger {
  const ledger = createSyncLedger();
  threads.forEach(ledger.restore);
  return ledger;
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

/** What asking for a reply again needs: the reply, and the question it
 * answered. Null when there is no finished reply or no question to repeat. */
function regenerationSource(thread: ChatThread, messageId: string) {
  const sourceIndex = thread.messages.findIndex((message) => message.id === messageId);
  if (sourceIndex < 0) return null;
  const sourceMessage = thread.messages[sourceIndex];
  const activeSourceMessage = messageWithActiveResponseVersion(sourceMessage);
  if (activeSourceMessage.role !== "assistant" || activeSourceMessage.status === "pending") return null;
  const priorUserIndex = thread.messages.slice(0, sourceIndex).map((message) => message.role).lastIndexOf("user");
  if (priorUserIndex < 0) return null;
  const priorUser = thread.messages[priorUserIndex];
  const files = priorUser.attachments ?? [];
  if (!priorUser.content.trim() && files.length === 0) return null;
  const runtime = runtimeFromMessage(activeSourceMessage) ?? runtimeFromMessage(priorUser);
  return { sourceIndex, sourceMessage, activeSourceMessage, priorUserIndex, priorUser, files, runtime };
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
  /** Makes sure a chat can be opened, fetching it when this browser has not
   * loaded it. Which chat is open does not change. */
  findThread: (id: string) => Promise<ThreadLookup>;
  /** The chats as they are this moment, before the page draws them again. */
  currentThreads: () => ChatThread[];
  /** Drops every chat from this page. The person has signed out. */
  forgetChats: () => void;
  /** Opens a blank chat, filed in this folder when one is named. */
  newChat: (folderId?: string) => void;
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
  /** Files a chat in a folder, or none. It comes back from the archive, unless
   * `keepArchived` says only the folder itself changed. */
  moveThreadToFolder: (chatId: string, folderId: string | null, options?: { keepArchived?: boolean }) => void;
  /**
   * Files a chat under a matter, or removes its tag with null. The choice
   * shows at once; a new chat is linked on the server after its first save.
   */
  setThreadMatter: (chatId: string, matterId: string | null) => Promise<void>;
  /** Chooses the agent that answers in a chat, or none with null. It is kept
   * with the chat (`thread.agent_id`), in every browser. */
  setThreadAgent: (threadId: string, agentId: string | null) => void;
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
  options: {
    enabled?: boolean;
    ready?: boolean;
    /** Told, in plain words, what happened to a chat that the person did not do here. */
    onNotice?: (text: string) => void;
  } = {},
): ChatStore {
  const enabled = options.enabled ?? true;
  const ready = options.ready ?? true;
  const enabledModels = useMemo(() => usableModels(data), [data]);
  const agents = useMemo(() => visibleAgentProfiles(data), [data]);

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
  // Always the newest list: it changes with the call that changes it, not with
  // the next render, so async work never reads or saves an older copy.
  const threadsRef = useRef(threads);
  const ledgerRef = useRef<SyncLedger | null>(null);
  ledgerRef.current ??= ledgerFrom(initialState.current.threads);
  const applyThreads = useCallback((update: SetStateAction<ChatThread[]>) => {
    threadsRef.current = typeof update === "function" ? update(threadsRef.current) : update;
    setThreadsState(threadsRef.current);
  }, []);
  // False once anything but a streaming reply's own updates changed the list
  // since it was last written to storage: such a change is written at once.
  const onlyStreamedTextChanged = useRef(true);
  const setThreads = useCallback((update: SetStateAction<ChatThread[]>) => {
    onlyStreamedTextChanged.current = false;
    applyThreads(update);
  }, [applyThreads]);
  const [activeId, setActiveId] = useState<string>(initialState.current.activeId);
  const activeIdRef = useRef(activeId);
  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);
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
    ledgerRef.current = ledgerFrom(next.threads);
    setThreads(next.threads);
    setActiveId(next.activeId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, persona]);

  const { syncThreadMatter, setThreadMatter, matterChangeCount } = useThreadMatterSync({
    persona,
    tenantSlug: matterTenantSlug(data),
    threadsRef,
    setThreads,
    isUnsaved: isBlankNewChat,
  });

  /** The last open chat that went away, and what was opened in its place. */
  const openedInstead = useRef({ goneId: "", placeId: "" });

  /** Opens another chat once the open one is gone: the one named, or a blank one. */
  const openInstead = useCallback((replacementId: string | null) => {
    const { data: workspace, fallbackModel: modelId } = hydrationInputs.current;
    const next = withBlankChat(threadsRef.current, workspace, modelId);
    if (next.threads !== threadsRef.current) setThreads(next.threads);
    const opened = replacementId ?? next.activeId;
    openedInstead.current = { goneId: activeIdRef.current, placeId: opened };
    activeIdRef.current = opened;
    setActiveId(opened);
  }, [setThreads]);

  const notify = useRef(options.onNotice);
  notify.current = options.onNotice;
  const { persistThread, refreshThread, catchUp, applyList, sendWaiting } = useChatSync({
    persona,
    enabled,
    ready,
    threadsRef,
    activeIdRef,
    ledgerRef: ledgerRef as MutableRefObject<SyncLedger>,
    setThreads,
    normalize: normalizeThread,
    isBlank: isBlankNewChat,
    isSending: (threadId) => sendingThreadIdsRef.current.has(threadId),
    matterChangeCount,
    syncThreadMatter,
    onOpenChatGone: openInstead,
    onNotice: (text) => notify.current?.(text),
    onSyncChanged: notifyChatSyncChanged,
    newId: uid,
  });

  // Every tab of this browser writes the same stored list. What another tab
  // could not send is kept here too, so whichever writes last keeps it.
  useEffect(() => {
    if (!enabled) return;
    const onStored = (event: StorageEvent) => {
      if (event.key !== chatsStorageKey(persona) || !event.newValue?.includes('"syncPending":true')) return;
      const mine = threadsRef.current;
      const adopted = adoptUnsent(mine, parseStoredThreads(event.newValue, persona));
      if (adopted === mine) return;
      adopted.filter((thread) => !mine.some((item) => item.id === thread.id)).forEach(ledgerRef.current!.restore);
      setThreads(adopted);
    };
    window.addEventListener("storage", onStored);
    return () => window.removeEventListener("storage", onStored);
  }, [enabled, persona, setThreads]);

  // The newest workspace for the thread list request below, which runs once
  // per signed-in session rather than again whenever bootstrap data changes.
  const hydrationInputs = useRef({ data, fallbackModel });
  hydrationInputs.current = { data, fallbackModel };

  useEffect(() => {
    if (!enabled || !ready) return;
    let active = true;
    const requestId = hydrationRequest.current + 1;
    hydrationRequest.current = requestId;

    const moment = ledgerRef.current!.moment();
    listChatThreads(persona)
      .then((serverThreads) => {
        if (!active || hydrationRequest.current !== requestId) return;
        const openChat = threadsRef.current.find((thread) => thread.id === activeIdRef.current);
        applyList(serverThreads, moment);
        const next = withBlankChat(threadsRef.current, hydrationInputs.current.data, hydrationInputs.current.fallbackModel);
        setThreads(next.threads);
        if (openChat && isBlankNewChat(openChat)) setActiveId(next.activeId);
        // Whatever an earlier page could not send goes now that the server answers.
        void sendWaiting(false);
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
  }, [applyList, enabled, persona, ready, sendWaiting, setThreads]);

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
    const snapshot = { persona, threads, ledger: ledgerRef.current! };
    if (streamedTextOnly && sendingThreadIdsRef.current.size > 0) writer.later(snapshot);
    else writer.now(snapshot);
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

  const model =
    activeThread && enabledModels.some((item) => item.id === activeThread.model_id)
      ? activeThread.model_id
      : fallbackModel;
  const isSending = activeThread ? sendingThreadIds.includes(activeThread.id) : false;

  /**
   * Applies an update to a reply in flight. `fromStream` marks what the stream itself reports (its text,
   * activity, and replayed trace), which reaches storage on the streaming
   * schedule rather than at once; a new run id is always written at once.
   */
  const updatePendingMessage = useCallback(
    (threadId: string, messageId: string, update: (message: ChatMessage) => ChatMessage, fromStream = false) => {
      const apply = (current: ChatThread[]) => mapThreadMessage(current, threadId, messageId, update);
      if (fromStream) applyThreads(apply);
      else setThreads(apply);
    },
    [applyThreads, setThreads],
  );

  /** The chat to add to, as it is now. One that was deleted elsewhere gives way
   * to a new chat with the same model and agent. */
  const upToDate = useCallback(
    async (opened: ChatThread): Promise<ChatThread> => {
      if ((await catchUp(opened.id)) !== "gone") {
        return threadsRef.current.find((thread) => thread.id === opened.id) ?? opened;
      }
      const fresh = createBlankThread(data, opened.model_id);
      return { ...fresh, group_id: opened.group_id, agent_id: opened.agent_id ?? null };
    },
    [catchUp, data],
  );

  /** Opens the chat a send goes on in, unless the reader has moved on by then.
   * Call it as the send begins, and what it returns once the chat is ready. */
  const openerFor = useCallback((opened: ChatThread) => {
    const isListed = threadsRef.current.some((thread) => thread.id === opened.id);
    const placeId = isListed ? opened.id : activeIdRef.current;
    return (chatId: string) => {
      const { goneId, placeId: replacementId } = openedInstead.current;
      const isThere = activeIdRef.current === (goneId === placeId ? replacementId : placeId);
      if (isThere) setActiveId(chatId);
    };
  }, []);

  /** A send that began in one chat goes on in another. */
  const moveSending = useCallback((fromId: string, toId: string) => {
    const control = activeSendControllers.current.get(fromId);
    activeSendControllers.current.delete(fromId);
    if (control) activeSendControllers.current.set(toId, control);
    setThreadSending(fromId, false);
    setThreadSending(toId, true);
  }, [setThreadSending]);

  /** Sends every chat that is still waiting; resolves when all settle. */
  const retryUnsyncedThreads = useCallback(() => sendWaiting(true), [sendWaiting]);

  const saveThreadNow = useCallback(
    async (threadId: string) => {
      const thread = threadsRef.current.find((item) => item.id === threadId);
      return thread ? (await persistThread(thread)) !== null : false;
    },
    [persistThread],
  );

  /**
   * Takes the name from a renaming's answer, and only the name: messages may
   * have been added since it was asked for. `expected` is the name the chat
   * must still have here, so a newer one the person chose is not undone.
   */
  const acceptTitle = useCallback((chatId: string, expected: string | null, saved: ChatThread) => {
    ledgerRef.current!.amend(chatId, { title: saved.title, updatedAt: saved.updated_at });
    setThreads((current) =>
      current.map((thread) =>
        thread.id === chatId && (expected === null || thread.title === expected)
          ? { ...thread, title: saved.title, updated_at: saved.updated_at }
          : thread,
      ),
    );
  }, [setThreads]);

  /** Lets the model name a chat after its first answer, once that is saved. */
  const nameAfterFirstAnswer = useCallback(
    (answered: ChatThread, saving: Promise<ChatThread | null>) => {
      if (!isNamedAfterFirstMessage(answered)) return;
      void saving.then(async (saved) => {
        if (!saved) return;
        try {
          acceptTitle(saved.id, saved.title, await generateChatThreadTitle(persona, saved.id, { expectedTitle: saved.title }));
        } catch {
          // Naming is best-effort. The name made from the message stays, and
          // the person can still rename the chat.
        }
      });
    },
    [acceptTitle, persona],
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
      const targetModel = targetModelForRequest(enabledModels, thread.model_id, fallbackModel, runtime, agents);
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
              folderId: thread.folder_id,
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
          const persisted = persistThread(savedThread);
          if (!reply.questions) nameAfterFirstAnswer(savedThread, persisted);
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
    [agents, enabled, enabledModels, fallbackModel, persistThread, persona, setThreadSending, setThreads, updatePendingMessage],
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

  const findThread = useCallback(
    async (threadId: string): Promise<ThreadLookup> => {
      const held = () => threadsRef.current.some((thread) => thread.id === threadId);
      const lookup = held() ? "found" : await refreshThread(threadId);
      return lookup === "found" && !held() ? "unreachable" : lookup;
    },
    [refreshThread],
  );

  const currentThreads = useCallback(() => threadsRef.current, []);

  const forgetChats = useCallback(() => {
    const { data: workspace, fallbackModel: modelId } = hydrationInputs.current;
    const next = withBlankChat([], workspace, modelId);
    // Whoever signs in next is read afresh, the same person too.
    hydratedPersona.current = "";
    ledgerRef.current = createSyncLedger();
    setThreads(next.threads);
    setActiveId(next.activeId);
  }, [setThreads]);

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

  const setThreadAgent = useCallback((threadId: string, agentId: string | null) => {
    const existing = threadsRef.current.find((thread) => thread.id === threadId);
    if (!existing || (existing.agent_id ?? null) === agentId) return;
    const updatedThread = { ...existing, agent_id: agentId };
    setThreads((current) => current.map((thread) => (thread.id === threadId ? updatedThread : thread)));
    persistThread(updatedThread);
  }, [persistThread]);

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
        acceptTitle(chatId, title, saved);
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
    [acceptTitle, enabled, persona],
  );

  const generateThreadTitle = useCallback(
    async (chatId: string) => {
      if (!enabled) throw new Error("Chat persistence is unavailable.");
      // No optimistic update: the title is unknown until the provider answers,
      // so the current name stays honest until the server persists a new one.
      const saved = await generateChatThreadTitle(persona, chatId);
      acceptTitle(chatId, null, saved);
    },
    [acceptTitle, enabled, persona],
  );

  const newChat = useCallback((folderId?: string) => {
    setComposerFocusToken((token) => token + 1);
    const current = threadsRef.current;
    const currentModel = current.find((thread) => thread.id === activeId)?.model_id;
    const savedDefault = defaultModelId && enabledModels.some((item) => item.id === defaultModelId) ? defaultModelId : null;
    const lastModel = savedDefault ?? (enabledModels.some((item) => item.id === currentModel) ? currentModel ?? "" : fallbackModel);
    const existingEmpty = current.find((thread) => thread.messages.length === 0 && thread.title === "New chat");
    if (existingEmpty) {
      const updatedEmpty = { ...existingEmpty, model_id: lastModel || existingEmpty.model_id, folder_id: folderId ?? null };
      setThreads((prev) => prev.map((thread) => (thread.id === existingEmpty.id ? updatedEmpty : thread)));
      setActiveId(existingEmpty.id);
      return;
    }
    const fresh = { ...createBlankThread(data, lastModel), folder_id: folderId ?? null };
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
      ledgerRef.current!.forget(chatId);
      setThreads((current) => current.filter((thread) => thread.id !== chatId));
      if (activeIdRef.current === chatId) openInstead(null);
    },
    [enabled, openInstead, persona, setThreads],
  );

  const moveThreadToFolder = useCallback(
    (chatId: string, folderId: string | null, { keepArchived = false }: { keepArchived?: boolean } = {}) => {
      const existing = threadsRef.current.find((thread) => thread.id === chatId);
      if (!existing) return;
      const archived = keepArchived && existing.archived;
      const updatedThread: ChatThread = { ...existing, archived, folder_id: folderId, updated_at: "Just now" };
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
      // Everything the reply was built on goes with it, files and sources
      // included, under new ids: the copy is a chat of its own.
      const branchMessages = sourceThread.messages
        .slice(0, messageIndex + 1)
        .map((message) => ({ ...message, id: uid("msg"), startedAtMs: undefined }));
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
        agent_id: sourceThread.agent_id ?? null,
        updated_at: "Just now",
        messages: branchMessages,
        // The matters API files it once it is saved, by the person's own access.
        pendingMatterId: threadMatterId(sourceThread) ?? undefined,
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
      const openChat = threadsRef.current.find((thread) => thread.id === activeIdRef.current);
      const asked = openChat ? regenerationSource(openChat, messageId) : null;
      if (!openChat || !asked) return false;
      const targetId = openChat.id;
      if (sendingThreadIdsRef.current.has(targetId)) return false;
      const { runtime } = asked;
      const targetModel = targetModelForRequest(enabledModels, openChat.model_id, fallbackModel, runtime, agents);
      if (!targetModel) return false;

      setThreadSending(targetId, true);
      void (async () => {
        const sendControl = { controller: new AbortController(), stopped: false };
        activeSendControllers.current.set(targetId, sendControl);
        const [started, sourceThread] = await Promise.all([platformTimestamp(persona), upToDate(openChat)]);
        const source = regenerationSource(sourceThread, messageId);
        if (!source) {
          // The reply was deleted elsewhere while it was being asked for again.
          activeSendControllers.current.delete(targetId);
          setThreadSending(targetId, false);
          return;
        }
        const { sourceMessage, activeSourceMessage, sourceIndex, priorUser, priorUserIndex, files } = source;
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
          model_id: keptModel(sourceThread, targetModel, agents),
          updated_at: started.label,
          used_agent: sourceThread.used_agent || Boolean(runtime?.agentProfileId),
          messages: regeneratedMessages,
        };

        setThreads((current) => [updated, ...current.filter((thread) => thread.id !== targetId)]);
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
              folderId: sourceThread.folder_id,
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
    [acceptTitle, agents, data, enabled, enabledModels, fallbackModel, moveSending, persistThread, persona, setThreadSending, setThreads, upToDate, updatePendingMessage],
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

  /**
   * Sends a message in `opened`, brought up to date first: messages added in
   * another tab or browser are there before it, for the reader and the model.
   * `replaced` are the messages it takes the place of, when it is an edit.
   */
  const startChatSend = useCallback(
    (
      opened: ChatThread,
      content: string,
      attachments?: ChatAttachment[],
      runtime?: ChatRuntimeOptions,
      replaced: ReadonlySet<string> = NO_MESSAGES,
    ) => {
      const text = content.trim();
      const files = attachments ?? [];
      if (!enabled || (!text && files.length === 0)) return false;

      if (sendingThreadIdsRef.current.has(opened.id)) return false;
      const targetModel = targetModelForRequest(enabledModels, opened.model_id, fallbackModel, runtime, agents);
      if (!targetModel) return false;

      setThreadSending(opened.id, true);
      const openChat = openerFor(opened);
      void (async () => {
        const sendControl = { controller: new AbortController(), stopped: false };
        activeSendControllers.current.set(opened.id, sendControl);
        const [started, current] = await Promise.all([platformTimestamp(persona), upToDate(opened)]);
        const thread = { ...current, messages: current.messages.filter((message) => !replaced.has(message.id)) };
        const targetId = thread.id;
        if (targetId !== opened.id) moveSending(opened.id, targetId);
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

        const derivedTitle = titleFromMessage(userMessage);
        const updated: ChatThread = {
          ...thread,
          title: thread.messages.length === 0 || thread.title === "New chat" ? derivedTitle : thread.title,
          model_id: keptModel(thread, targetModel, agents),
          updated_at: started.label,
          used_agent: Boolean(runtime?.agentProfileId),
          messages: nextMessages,
        };

        setThreads((current) => [updated, ...current.filter((item) => item.id !== targetId)]);
        openChat(targetId);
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
              folderId: thread.folder_id,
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
          if (!reply.questions) nameAfterFirstAnswer(savedThread, persisted);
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
    [acceptTitle, agents, data, enabled, enabledModels, fallbackModel, moveSending, persistThread, persona, setThreadSending, setThreads, upToDate, updatePendingMessage],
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
      // The edit takes the place of the message and everything after it, so no
      // stale later answer can survive. Only what this page showed is
      // replaced: a message added elsewhere since then stays.
      const replaced = new Set(sourceThread.messages.slice(messageIndex).map((message) => message.id));
      return startChatSend(sourceThread, text, files, runtimeFromMessage(sourceMessage), replaced);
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
      const opened = current.find((item) => item.id === activeId) ?? createBlankThread(data, fallbackModel);
      if (sendingThreadIdsRef.current.has(opened.id)) return;

      const chainInput = input?.trim() || "";
      setThreadSending(opened.id, true);
      const openChat = openerFor(opened);
      const [started, thread] = await Promise.all([platformTimestamp(persona), upToDate(opened)]);
      const targetId = thread.id;
      if (targetId !== opened.id) moveSending(opened.id, targetId);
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
      openChat(targetId);
      persistThread(updated);

      const finishWith = (
        content: string,
        status: ChatMessage["status"],
        completed: PlatformTimestamp,
        citations: ChatMessage["citations"] = [],
      ) => {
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
                      citations,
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
        const lastStep: AutomationRunStep | undefined = result.transcript[result.transcript.length - 1];
        const finalOutput =
          result.final_output?.trim() ||
          lastStep?.output ||
          "The automation finished without output.";
        const chainLabel = result.transcript.map((step) => step.model_name).join(" → ");
        // A cut-off answer must say so rather than reading as complete.
        const cutOff = lastStep?.truncated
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
          // Source numbers start again at each step, so only the last step's
          // sources are the ones this answer names.
          lastStep?.citations,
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
    [activeId, data, enabled, fallbackModel, moveSending, persistThread, persona, setThreadSending, setThreads, upToDate],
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
    findThread,
    currentThreads,
    forgetChats,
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
    setThreadAgent,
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
