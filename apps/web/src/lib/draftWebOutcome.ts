import type { ChatStreamActivity } from "./streamActivity";
import { webFailureCause } from "./workTrace";

/** How the web search behind a new draft turned out. `failed` means Web was
 * on and the search did not succeed, so the draft has no web results. */
export type DraftWebOutcome = { kind: "searched" } | { kind: "off" } | { kind: "failed"; cause: string };

export function draftWebOutcome(webOn: boolean, activity: readonly ChatStreamActivity[] = []): DraftWebOutcome {
  if (!webOn) return { kind: "off" };
  for (const reported of activity) {
    if (reported.kind === "web-failed") {
      return { kind: "failed", cause: webFailureCause(reported.engine, reported.reason) };
    }
  }
  return { kind: "searched" };
}

function failure(cause: string): string {
  return cause ? `the web search failed (${cause})` : "the web search failed";
}

function citations(count: number): string {
  return `${count} citation${count === 1 ? "" : "s"}`;
}

/** The saved version's one-line summary. */
export function draftVersionSummary(outcome: DraftWebOutcome, citationCount: number): string {
  const made = {
    searched: () => "Drafted with provider web search",
    off: () => "Drafted with selected model",
    failed: () => `Drafted without web results: ${failure(outcome.kind === "failed" ? outcome.cause : "")}`,
  }[outcome.kind]();
  return citationCount ? `${made} and ${citations(citationCount)}` : made;
}

/** The assistant's reply in the rail once the draft is written. */
export function draftCompletionText(outcome: DraftWebOutcome, answeredByName: string, citationCount: number): string {
  const how = outcome.kind === "searched" ? "Provider web search" : "Provider drafting";
  const done = `${how} completed through ${answeredByName}; ${citations(citationCount)} returned.`;
  if (outcome.kind !== "failed") return done;
  const said = failure(outcome.cause);
  return `${done} ${said[0].toUpperCase()}${said.slice(1)}, so this draft was written without web results.`;
}

/** The status line under the editor. */
export function draftStatusText(outcome: DraftWebOutcome, title: string): string {
  return {
    searched: `${title} drafted with provider-hosted web search.`,
    off: `${title} drafted with the selected model.`,
    failed: `${title} drafted without web results, because the web search failed.`,
  }[outcome.kind];
}

/** Only a draft that really had web results behind it is filed as a web draft. */
export function draftEventKind(outcome: DraftWebOutcome): "provider-web-draft" | "provider-draft" {
  return outcome.kind === "searched" ? "provider-web-draft" : "provider-draft";
}
