import type { AutomationRunResult, Automation, AutomationRunRecord, BootstrapData, ChatCitation } from "./types";

/** `run_by`: who ran it, and so whose own chats or drafts hold the result.
 * Missing on runs recorded before it was kept. */
export type AutomationRun = AutomationRunRecord & { run_by?: string | null };

/** One step's output, with the documents its citation markers point to. */
export type AutomationRunStep = AutomationRunResult["transcript"][number] & { citations?: ChatCitation[] };

type Delivered = { threadId: string | null; draftId: string | null };

export type RunDelivery = Delivered | { words: string };

/** How the viewer reaches a run's result: a link for the person it was delivered
 * to, words for anyone else, who has no way into another person's chats. */
export function runDelivery(record: AutomationRun | undefined, automation: Automation, data: BootstrapData): RunDelivery | null {
  const delivered = deliveredTo(record);
  if (!record || !delivered) return null;
  const recipientId = record.run_by ?? automation.created_by ?? data.me.id;
  if (recipientId === data.me.id) return delivered;
  return wordsForOthers(record, recipientId, `${delivered.threadId ? "chats" : "drafts"}.`, data);
}

function wordsForOthers(record: AutomationRun, recipientId: string, place: string, data: BootstrapData): RunDelivery | null {
  const name = data.users.find((user) => user.id === recipientId)?.display_name;
  if (record.trigger === "scheduled" && name) return { words: `The result is in ${name}’s ${place}` };
  // Before run_by was kept, only a scheduled run is known to be its owner's.
  return record.run_by ? { words: `${runnerSentence(name, data)} The result is in their ${place}` } : null;
}

function deliveredTo(record: AutomationRun | undefined): Delivered | null {
  const delivered = { threadId: record?.thread_id ?? null, draftId: record?.draft_id ?? null };
  return delivered.threadId || delivered.draftId ? delivered : null;
}

/** Only administrators can run another person's automation, and only they have
 * a directory to look the name up in. */
function runnerSentence(name: string | undefined, data: BootstrapData): string {
  if (name) return `Run by ${name}.`;
  return ["PLATFORM_OWNER", "TENANT_ADMIN"].includes(data.me.role) ? "Someone else ran this." : "An administrator ran this.";
}

export type AutomationState = {
  label: string;
  tone: "ok" | "warn" | "danger" | "muted";
  /** What went wrong, or null. */
  problem: string | null;
  /** What happens next or what to do about it, or null when `problem` says so. */
  advice: string | null;
};

export function automationState(automation: Automation): AutomationState {
  if (automation.enabled && automation.trigger_type === "once" && !automation.next_run_at) {
    return {
      label: "Missed its time",
      tone: "warn",
      problem: "The time chosen for this run has passed, so it will not run.",
      advice: "Edit it to choose a later time, or use Run now.",
    };
  }
  const failure = lastFailure(automation);
  if (failure) return failedState(automation, failure);
  return automation.enabled
    ? { label: "Active", tone: "ok", problem: null, advice: null }
    : { label: "Paused", tone: "muted", problem: null, advice: null };
}

export function needsAttention(automation: Automation): boolean {
  return ["warn", "danger"].includes(automationState(automation).tone);
}

/** Your own automations that failed, were paused, or missed their time. */
export function myAutomationsNeedingAttention(data: BootstrapData): Automation[] {
  return (data.automations ?? []).filter((automation) => automation.created_by === data.me.id && needsAttention(automation));
}

const PROVIDER_FAILURE = /^(.+?) returned HTTP (\d{3})\b/;
const PROVIDER_REASON = /"message"\s*:\s*"((?:[^"\\]|\\.)+)/;

/** A recorded failure in words. The provider's raw answer, kept for whoever
 * looks into it, is cut to a length and need not be whole JSON. */
export function plainFailure(recorded: string): string {
  if (/^unexpected \w+$/.test(recorded)) return "Something unexpected went wrong while it ran.";
  const failure = PROVIDER_FAILURE.exec(recorded);
  if (!failure) return recorded;
  const reason = PROVIDER_REASON.exec(recorded)?.[1].replace(/\\(.)/g, "$1");
  return `${failure[1]} could not answer${reason ? `: ${reason}` : ` (error ${failure[2]}).`}`;
}

/** services/api/app/core/model_removal.py pauses with this opening and says what to do. */
const MODEL_REMOVED = "Paused because ";
const PAUSED_AFTER = /\s*— paused after (\d+) failed scheduled runs in a row$/;

function lastFailure(automation: Automation): string | null {
  const status = automation.last_run_status ?? "";
  if (!status.startsWith("failed")) return null;
  const said = status.replace(/^failed:\s*/, "").replace(PAUSED_AFTER, "");
  // Turned on again, so the model or agent that was removed has been replaced.
  if (automation.enabled && said.startsWith(MODEL_REMOVED)) return null;
  return plainFailure(said);
}

function failedState(automation: Automation, failure: string): AutomationState {
  const failures = PAUSED_AFTER.exec(automation.last_run_status ?? "")?.[1];
  if (automation.enabled) {
    return {
      label: "Last run failed",
      tone: "warn",
      problem: failure,
      advice: "It will try again at its next time. Use Run now to try sooner.",
    };
  }
  if (failures) {
    return {
      label: "Paused after failures",
      tone: "danger",
      problem: failure,
      advice: `It failed ${failures} times in a row, so it was paused. When the problem is fixed, turn it on again.`,
    };
  }
  if (failure.startsWith(MODEL_REMOVED)) {
    return { label: "Paused · needs a change", tone: "warn", problem: failure, advice: null };
  }
  return {
    label: "Paused · last run failed",
    tone: "warn",
    problem: failure,
    advice: automation.trigger_type === "once" ? "It will not run again by itself. Use Run now, or edit it to choose a later time." : null,
  };
}
