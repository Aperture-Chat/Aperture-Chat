import { useEffect, useMemo, useRef, useSyncExternalStore, type SetStateAction } from "react";
import { isBlankNewChat, type ChatStore } from "./chatStore";
import {
  COMPOSER_FIELDS,
  NEW_CHAT,
  changeComposer,
  composerSlot,
  forgetDeletedChats,
  forgetOtherPeople,
  hasComposer,
  moveComposer,
  returnHeldRequest,
  subscribeComposer,
  type ComposerDraft,
  type ComposerSlot,
  type ComposerTools,
} from "./composerDrafts";
import type { ChatThread, ModelConfig } from "./types";

export type ComposerChat = Pick<ChatStore, "activeThread" | "threads" | "composerFocusToken" | "setThreadAgent">;

/** Every chat not created yet shares one message, until its first is sent. */
export function composerKeyOf(userId: string, thread: ChatThread | null | undefined): string {
  if (!thread) return NEW_CHAT;
  return isBlankNewChat(thread) && !hasComposer(userId, thread.id) ? NEW_CHAT : thread.id;
}

/** The message a "New chat" opens on: the chat with nothing in it yet, if there is one. */
export function composerSlotOfNewChat(userId: string, threads: readonly ChatThread[]): ComposerSlot {
  return composerSlot(userId, composerKeyOf(userId, threads.find(isBlankNewChat)));
}

type Setter<Value> = (next: SetStateAction<Value>) => void;
export type ComposerSetters = { [Field in keyof ComposerDraft]: Setter<ComposerDraft[Field]> };

/** Setters that keep writing to one chat's message, whichever chat is open later. */
export function composerSetters(slot: ComposerSlot): ComposerSetters {
  const setterOf = <Field extends keyof ComposerDraft>(field: Field): Setter<ComposerDraft[Field]> => (next) =>
    changeComposer(slot, (draft) => ({
      [field]: typeof next === "function" ? (next as (current: ComposerDraft[Field]) => ComposerDraft[Field])(draft[field]) : next,
    }));
  return Object.fromEntries(COMPOSER_FIELDS.map((field) => [field, setterOf(field)])) as ComposerSetters;
}

/** A deleted chat takes its unsent message with it. */
function useDeletedChatsForgotten(userId: string, threads: readonly ChatThread[]) {
  const threadIds = threads.map((thread) => thread.id).join("\n");
  const knownIds = useRef("");
  useEffect(() => {
    const present = new Set(threadIds.split("\n"));
    const deleted = knownIds.current.split("\n").filter((id) => id && !present.has(id));
    knownIds.current = threadIds;
    if (deleted.length > 0) forgetDeletedChats(userId, deleted);
  }, [threadIds, userId]);
}

/** "New chat" turns web search back to its default, so switching it off lasts
 * only for the chat where it was switched off. */
function useWebBackOn(composerFocusToken: number, isBlank: boolean, set: ComposerSetters) {
  const seenFocusToken = useRef(composerFocusToken);
  useEffect(() => {
    if (seenFocusToken.current === composerFocusToken) return;
    seenFocusToken.current = composerFocusToken;
    if (isBlank) set.tools(({ Web: _web, ...rest }) => rest);
  }, [composerFocusToken, isBlank, set]);
}

/** A new chat's agent waits in its unsent message, and is written on whichever
 * chat its first message will start. A chat that exists already has its own. */
function useWaitingAgent(threadId: string | undefined, draft: ComposerDraft | null, setThreadAgent: ComposerChat["setThreadAgent"]) {
  const isChosen = draft?.tools.Agent !== undefined;
  const agentId = draft?.tools.Agent ? draft.agentId : null;
  useEffect(() => {
    if (threadId && isChosen) setThreadAgent(threadId, agentId);
  }, [setThreadAgent, threadId, isChosen, agentId]);
}

/** The open chat's unsent message, and the setters that belong to it. */
export function useComposerDraft(userId: string, chat: ComposerChat) {
  const { activeThread, threads, composerFocusToken, setThreadAgent } = chat;
  const openSlot = () => composerSlot(userId, composerKeyOf(userId, activeThread));
  const draft = useSyncExternalStore(subscribeComposer, () => openSlot().value);
  const slot = openSlot();
  const set = useMemo(() => composerSetters(slot), [slot]);

  const shownSlot = useRef<ComposerSlot | null>(null);
  useEffect(() => {
    shownSlot.current = slot;
    return () => { shownSlot.current = null; };
  }, [slot]);

  useEffect(() => forgetOtherPeople(userId), [userId]);

  useDeletedChatsForgotten(userId, threads);

  // Leaving a chat, or starting a new one, answers a request that was waiting
  // for "Drafts or chat?" with neither: it is an unsent message again.
  useEffect(() => () => returnHeldRequest(slot), [slot, composerFocusToken]);

  const isBlank = !activeThread || isBlankNewChat(activeThread);
  useWebBackOn(composerFocusToken, isBlank, set);
  const threadId = activeThread?.id;
  useWaitingAgent(threadId, isBlank ? draft : null, setThreadAgent);

  return {
    slot,
    draft,
    set,
    /** Whether this message is still the one on screen. */
    isShown: () => shownSlot.current === slot,
    chooseAgent(agentId: string | null) {
      changeComposer(slot, (current) => ({
        agentId: agentId ?? current.agentId,
        tools: { ...current.tools, Agent: agentId !== null },
      }));
      if (threadId) setThreadAgent(threadId, agentId);
    },
    /** Call as the first message of a new chat is sent. */
    startChat() {
      if (slot.chatKey === NEW_CHAT && threadId) moveComposer(slot, threadId);
    },
  };
}

/** What the next message will use: the choices made in this chat, less any
 * that are out of this person's reach by now. */
export function composerChoices({
  draft,
  thread,
  agents,
  knowledgeBases,
  webSupported,
}: {
  draft: Pick<ComposerDraft, "tools" | "agentId" | "knowledgeBaseId">;
  thread: ChatThread | null | undefined;
  agents: readonly ModelConfig[];
  knowledgeBases: ReadonlyArray<{ id: string }>;
  webSupported: (agent: ModelConfig | undefined) => boolean;
}): { tools: ComposerTools; agent: ModelConfig | undefined; knowledgeBaseId: string | null } {
  const agentId = agentIdInUse(draft, thread);
  const agent = agents.find((candidate) => candidate.id === agentId);
  const Knowledge = draft.tools.Knowledge ?? false;
  return {
    agent,
    tools: {
      Knowledge,
      Web: (draft.tools.Web ?? true) && webSupported(agent),
      // With no agent to pick, the switch means "use my tools".
      Agent: Boolean(agent) || Boolean(draft.tools.Agent && agents.length === 0),
    },
    knowledgeBaseId: knowledgeBaseInUse(draft.knowledgeBaseId, Knowledge, knowledgeBases),
  };
}

/** An existing chat keeps its own agent; a new one has it in its unsent message. */
function agentIdInUse(draft: Pick<ComposerDraft, "tools" | "agentId">, thread: ChatThread | null | undefined) {
  if (thread && !isBlankNewChat(thread)) return thread.agent_id;
  return draft.tools.Agent ? draft.agentId : null;
}

function knowledgeBaseInUse(pickedId: string | null, enabled: boolean, bases: ReadonlyArray<{ id: string }>): string | null {
  if (bases.some((base) => base.id === pickedId)) return pickedId;
  return enabled ? bases[0]?.id ?? null : null;
}
