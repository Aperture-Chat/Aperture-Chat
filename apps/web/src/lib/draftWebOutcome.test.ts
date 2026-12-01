import { describe, expect, test } from "vitest";
import {
  draftCompletionText,
  draftEventKind,
  draftStatusText,
  draftVersionSummary,
  draftWebOutcome,
} from "./draftWebOutcome";
import type { ChatStreamActivity } from "./streamActivity";

const FAILED: ChatStreamActivity = { kind: "web-failed", engine: "duckduckgo", reason: "took too long to answer." };
const FOUND: ChatStreamActivity = { kind: "web", results: 4, engine: "duckduckgo" };

describe("how a new draft's web search turned out", () => {
  test("with Web off nothing was searched, whatever the reply reports", () => {
    expect(draftWebOutcome(false, [FAILED])).toEqual({ kind: "off" });
    expect(draftWebOutcome(false)).toEqual({ kind: "off" });
  });

  test("with Web on and no failure reported, the draft was searched for", () => {
    expect(draftWebOutcome(true, [FOUND])).toEqual({ kind: "searched" });
    expect(draftWebOutcome(true)).toEqual({ kind: "searched" });
  });

  test("with Web on and a failed search reported, the outcome carries who failed and why", () => {
    expect(draftWebOutcome(true, [FOUND, FAILED])).toEqual({
      kind: "failed",
      cause: "DuckDuckGo took too long to answer",
    });
  });

  test("a failure with no reason given has no cause to show", () => {
    expect(draftWebOutcome(true, [{ kind: "web-failed", engine: "duckduckgo", reason: "" }])).toEqual({
      kind: "failed",
      cause: "",
    });
  });
});

describe("what a new draft says about its web search", () => {
  const searched = draftWebOutcome(true, [FOUND]);
  const off = draftWebOutcome(false);
  const failed = draftWebOutcome(true, [FAILED]);
  const failedSilently = draftWebOutcome(true, [{ kind: "web-failed", engine: "", reason: "" }]);

  test("a searched draft and a draft with Web off read as they always have", () => {
    expect(draftVersionSummary(searched, 2)).toBe("Drafted with provider web search and 2 citations");
    expect(draftVersionSummary(off, 0)).toBe("Drafted with selected model");
    expect(draftVersionSummary(off, 1)).toBe("Drafted with selected model and 1 citation");
    expect(draftCompletionText(searched, "GPT-6.2 Sol", 2)).toBe(
      "Provider web search completed through GPT-6.2 Sol; 2 citations returned.",
    );
    expect(draftCompletionText(off, "GPT-6.2 Sol", 1)).toBe(
      "Provider drafting completed through GPT-6.2 Sol; 1 citation returned.",
    );
    expect(draftStatusText(searched, "Lease Memo")).toBe("Lease Memo drafted with provider-hosted web search.");
    expect(draftStatusText(off, "Lease Memo")).toBe("Lease Memo drafted with the selected model.");
    expect(draftEventKind(searched)).toBe("provider-web-draft");
    expect(draftEventKind(off)).toBe("provider-draft");
  });

  test("a draft whose search failed says so everywhere, with the cause, and is filed as an ordinary draft", () => {
    expect(draftVersionSummary(failed, 0)).toBe(
      "Drafted without web results: the web search failed (DuckDuckGo took too long to answer)",
    );
    expect(draftVersionSummary(failed, 3)).toBe(
      "Drafted without web results: the web search failed (DuckDuckGo took too long to answer) and 3 citations",
    );
    expect(draftCompletionText(failed, "GPT-6.2 Sol", 0)).toBe(
      "Provider drafting completed through GPT-6.2 Sol; 0 citations returned. " +
        "The web search failed (DuckDuckGo took too long to answer), so this draft was written without web results.",
    );
    expect(draftStatusText(failed, "Lease Memo")).toBe(
      "Lease Memo drafted without web results, because the web search failed.",
    );
    expect(draftEventKind(failed)).toBe("provider-draft");
  });

  test("with no cause given, the failure is still stated plainly", () => {
    expect(draftVersionSummary(failedSilently, 0)).toBe("Drafted without web results: the web search failed");
    expect(draftCompletionText(failedSilently, "GPT-6.2 Sol", 1)).toBe(
      "Provider drafting completed through GPT-6.2 Sol; 1 citation returned. " +
        "The web search failed, so this draft was written without web results.",
    );
  });

  test("a failed draft never claims web search as the way it was made", () => {
    for (const text of [
      draftVersionSummary(failed, 1),
      draftCompletionText(failed, "GPT-6.2 Sol", 1),
      draftStatusText(failed, "Lease Memo"),
    ]) {
      expect(text).not.toMatch(/with provider web search|provider-hosted web search|Provider web search completed/);
    }
  });
});
