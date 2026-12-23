import { useEffect, useRef } from "react";
import { messageWithActiveResponseVersion } from "./chatStore";
import { readClarification } from "./clarify";
import type { QueuedMessage } from "./composerDrafts";
import type { ChatMessage } from "./types";
import { useEventCallback } from "./useEventCallback";
import type { useComposerDraft } from "./useComposerDraft";

/** Where the chat's latest reply stands, as far as a waiting message cares. */
export type QueueStatus = "writing" | "asking" | "finished" | "unfinished";

export function queueStatus(sending: boolean, last: ChatMessage | undefined): QueueStatus {
  if (sending || last?.status === "pending") return "writing";
  if (!last) return "finished";
  if (last.role !== "assistant" || last.status === "error") return "unfinished";
  return readClarification(messageWithActiveResponseVersion(last).metadata)?.state === "waiting" ? "asking" : "finished";
}

type Queue = QueuedMessage[];
const without = (queue: Queue, id: string): Queue => queue.filter((item) => item.id !== id);
const allHeld = (queue: Queue): Queue => (queue.some((item) => !item.paused) ? queue.map((item) => ({ ...item, paused: true })) : queue);
const letGo = (queue: Queue, id: string): Queue => queue.map((item) => (item.id === id ? { ...item, paused: false } : item));

type Queueing = {
  composer: Pick<ReturnType<typeof useComposerDraft>, "slot" | "draft" | "set" | "isShown">;
  status: QueueStatus;
  /** Last steps that must not be done, or kept, ahead of time. */
  prepare: (message: QueuedMessage) => Promise<QueuedMessage>;
  send: (message: QueuedMessage) => void;
};

/** Makes a waiting message ready and sends it, if by then it still may go. */
function useDispatch(mayGo: () => boolean, { composer: { slot, set }, status, prepare, send }: Queueing) {
  const inHand = useRef(new Set<string>());
  // Between sending a message and its reply being drawn, the chat still looks
  // finished. The next message must not take that for its turn.
  const replyDue = useRef(false);
  const isWriting = status === "writing";
  useEffect(() => { replyDue.current = false; }, [slot, isWriting]);

  const makeReadyAndSend = async (message: QueuedMessage) => {
    const prepared = await prepare(message);
    if (!mayGo() || !slot.value.queued.some((item) => item.id === message.id)) return;
    set.queued((queue) => without(queue, message.id));
    replyDue.current = true;
    send(prepared);
  };
  return useEventCallback((message: QueuedMessage, when: "in turn" | "now") => {
    if (inHand.current.has(message.id) || (when === "in turn" && replyDue.current)) return;
    inHand.current.add(message.id);
    void makeReadyAndSend(message).finally(() => inHand.current.delete(message.id));
  });
}

/** Messages written while a reply is still being written. They go one at a
 * time as replies finish, in the chat they were written in and only while it
 * is open. A reply that was stopped or failed sends nothing by itself: its
 * waiting messages are held until the person sends, changes, or removes them. */
export function useMessageQueue({ composer, status, prepare, send }: Queueing) {
  const { slot, draft, set } = composer;
  const statusNow = useRef(status);
  statusNow.current = status;
  const dispatch = useDispatch(() => composer.isShown() && statusNow.current !== "writing", { composer, status, prepare, send });

  const hold = () => set.queued(allHeld);
  const next = draft.queued.find((message) => !message.paused);
  const turn = useEventCallback(() => {
    if (!next) return;
    if (status === "finished") dispatch(next, "in turn");
    if (status === "unfinished") hold();
  });
  // `next` is found again by its id; its own changes need no second look.
  useEffect(() => turn(), [turn, next?.id, slot, status]);

  return {
    status,
    /** Whether this chat's reply is being written now, or was when last seen. */
    isWriting: () => (composer.isShown() ? statusNow.current : status) === "writing",
    add: (message: QueuedMessage) => set.queued((queue) => [...queue, message]),
    /** Keeps everything waiting until the person says otherwise. */
    hold,
    remove: (id: string) => set.queued((queue) => without(queue, id)),
    sendNow(id: string) {
      const message = slot.value.queued.find((item) => item.id === id);
      if (!message) return;
      if (status !== "writing") dispatch(message, "now");
      else set.queued((queue) => letGo(queue, id));
    },
  };
}
