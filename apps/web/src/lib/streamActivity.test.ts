import { describe, expect, test } from "vitest";
import { answeredBy, parseStreamActivity } from "./streamActivity";

describe("parseStreamActivity", () => {
  test("a web search that failed is its own kind of activity, with the engine and the reason", () => {
    expect(
      parseStreamActivity({ kind: "web", failed: true, engine: "duckduckgo", reason: "could not be reached" }),
    ).toStrictEqual({ kind: "web-failed", engine: "duckduckgo", reason: "could not be reached" });
    // A failure that names neither is still a failure.
    expect(parseStreamActivity({ kind: "web", failed: true })).toStrictEqual({ kind: "web-failed", engine: "", reason: "" });
    expect(parseStreamActivity({ kind: "web", failed: true, engine: 7, reason: ["x"] })).toStrictEqual({
      kind: "web-failed",
      engine: "",
      reason: "",
    });
  });

  test("a failed search's reason is kept to one short line", () => {
    const long = `took too long\n\n  to answer ${"and then some ".repeat(30)}`;
    const parsed = parseStreamActivity({ kind: "web", failed: true, engine: " searxng\n", reason: long });
    expect(parsed).toMatchObject({ kind: "web-failed", engine: "searxng" });
    const reason = (parsed as { reason: string }).reason;
    expect(reason.startsWith("took too long to answer and then some and then some")).toBe(true);
    expect(reason).not.toMatch(/\s\s|\n/);
    expect(reason).toHaveLength(120);
    expect(reason.endsWith("…")).toBe(true);
    const exact = "x".repeat(120);
    expect(parseStreamActivity({ kind: "web", failed: true, reason: exact })).toMatchObject({ reason: exact });
  });

  test("only a search marked failed reads as a failure", () => {
    for (const failed of [false, "true", 1, undefined]) {
      expect(parseStreamActivity({ kind: "web", failed, results: 2, engine: "searxng" })).toStrictEqual({
        kind: "web",
        results: 2,
        engine: "searxng",
      });
    }
  });

  test("a privacy fact that does not say what the model saw leaves it unsaid", () => {
    for (const unsaid of [undefined, null, "true", 1, 0, {}]) {
      const parsed = parseStreamActivity({ kind: "privacy", concealed: true, hidden_from_model: unsaid });
      expect(parsed).toStrictEqual({ kind: "privacy" });
    }
    expect(parseStreamActivity({ kind: "privacy", hidden_from_model: false })).toStrictEqual({
      kind: "privacy",
      hiddenFromModel: false,
    });
  });

  test.each([
    [{ kind: "agent", name: "Research desk" }, { kind: "agent", name: "Research desk" }],
    [{ kind: "privacy", concealed: true }, { kind: "privacy" }],
    [{ kind: "privacy", concealed: true, hidden_from_model: true }, { kind: "privacy", hiddenFromModel: true }],
    [{ kind: "privacy", concealed: true, hidden_from_model: false }, { kind: "privacy", hiddenFromModel: false }],
    [{ kind: "knowledge", passages: 6, sources: 2 }, { kind: "knowledge", passages: 6, sources: 2 }],
    [{ kind: "web", results: 5, engine: "searxng" }, { kind: "web", results: 5, engine: "searxng" }],
    [{ kind: "web", provider: true }, { kind: "web-provider" }],
    [{ kind: "fetch", pages: 2 }, { kind: "fetch", pages: 2 }],
    [
      { kind: "tools", servers: 1, calls: [{ name: "lookup", ok: true }, { name: "case", ok: false }] },
      { kind: "tools", servers: 1, calls: [{ name: "lookup", ok: true }, { name: "case", ok: false }] },
    ],
    [{ kind: "attachments", files: 2, images: 1 }, { kind: "attachments", files: 2, images: 1 }],
    [{ kind: "memory", recalled: 3, companion: 0 }, { kind: "memory", recalled: 3, companion: 0 }],
    [{ kind: "skills", skills: 1, templates: 2 }, { kind: "skills", skills: 1, templates: 2 }],
    [{ kind: "requirements", phase: "noted", count: 2 }, { kind: "requirements-noted", count: 2 }],
    [
      { kind: "requirements", phase: "checked", checks: [{ label: "Include a table", met: true }] },
      { kind: "requirements-checked", checks: [{ label: "Include a table", met: true }] },
    ],
    [{ kind: "screen", phase: "hold" }, { kind: "screen-hold" }],
    [{ kind: "screen", phase: "done" }, { kind: "screen-done" }],
    [{ kind: "continue", round: 2 }, { kind: "continue", round: 2 }],
    [
      { kind: "provider-filter", attempt: 1, served_by: "Azure" },
      { kind: "provider-filter", attempt: 1, servedBy: "Azure" },
    ],
    [{ kind: "provider-filter", attempt: 2 }, { kind: "provider-filter", attempt: 2, servedBy: "" }],
    [
      { kind: "model-fallback", from: "GPT-6 Astra", to: "Claude Opus 5.5", served_by: "Azure" },
      { kind: "model-fallback", from: "GPT-6 Astra", to: "Claude Opus 5.5", servedBy: "Azure", why: "filter", continued: false },
    ],
    [
      { kind: "model-fallback", from: "GPT-6 Astra", to: "Claude Opus 5.5", served_by: "Azure", reason: "unavailable" },
      { kind: "model-fallback", from: "GPT-6 Astra", to: "Claude Opus 5.5", servedBy: "Azure", why: "unavailable", continued: false },
    ],
    [
      { kind: "model-fallback", from: "GPT-6 Astra", to: "Claude Opus 5.5", reason: "something new" },
      { kind: "model-fallback", from: "GPT-6 Astra", to: "Claude Opus 5.5", servedBy: "", why: "filter", continued: false },
    ],
    [
      { kind: "model-fallback", from: "GPT-6.2 Sol", to: "Claude Opus 5.5", reason: "failed" },
      { kind: "model-fallback", from: "GPT-6.2 Sol", to: "Claude Opus 5.5", servedBy: "", why: "failed", continued: false },
    ],
    [
      { kind: "model-fallback", from: "GPT-6.2 Sol", to: "Claude Opus 5.5", reason: "empty" },
      { kind: "model-fallback", from: "GPT-6.2 Sol", to: "Claude Opus 5.5", servedBy: "", why: "empty", continued: false },
    ],
    [
      { kind: "model-fallback", from: "GPT-6.2 Sol", to: "Claude Opus 5.5", reason: "failed", continued: true },
      { kind: "model-fallback", from: "GPT-6.2 Sol", to: "Claude Opus 5.5", servedBy: "", why: "failed", continued: true },
    ],
    [
      // Only the API's own yes counts as one.
      { kind: "model-fallback", from: "GPT-6.2 Sol", to: "Claude Opus 5.5", reason: "failed", continued: "yes" },
      { kind: "model-fallback", from: "GPT-6.2 Sol", to: "Claude Opus 5.5", servedBy: "", why: "failed", continued: false },
    ],
    [
      { kind: "hermes", memories: 1, skills: ["Style"], automations: [] },
      { kind: "hermes", memories: 1, skills: ["Style"], automations: [] },
    ],
  ])("reads %j", (raw, parsed) => {
    expect(parseStreamActivity(raw)).toEqual(parsed);
  });

  test.each([
    null,
    "knowledge",
    [],
    { kind: "unknown" },
    { kind: "agent", name: "" },
    { kind: "knowledge", passages: "6", sources: 2 },
    { kind: "knowledge", passages: -1, sources: 0 },
    { kind: "web", results: 1.5, engine: "x" },
    { kind: "requirements", phase: "later" },
    { kind: "screen", phase: "never" },
    { kind: "continue", round: 0 },
    { kind: "provider-filter", attempt: 0 },
    { kind: "model-fallback", from: "GPT-6 Astra" },
  ])("rejects malformed %j", (raw) => {
    expect(parseStreamActivity(raw)).toBeNull();
  });

  test("a reply is credited to the model that answered instead, when one did", () => {
    const handOff = parseStreamActivity({ kind: "model-fallback", from: "GPT-6.2 Sol", to: "Claude Opus 5.5", reason: "failed" })!;
    const step = parseStreamActivity({ kind: "continue", round: 1 })!;

    expect(answeredBy("GPT-6.2 Sol", [step, handOff])).toBe("Claude Opus 5.5");
    expect(answeredBy("GPT-6.2 Sol", [step])).toBe("GPT-6.2 Sol");
    expect(answeredBy("GPT-6.2 Sol", [])).toBe("GPT-6.2 Sol");
    expect(answeredBy("GPT-6.2 Sol")).toBe("GPT-6.2 Sol");
  });

  test("drops malformed entries inside lists instead of the whole event", () => {
    expect(
      parseStreamActivity({
        kind: "tools",
        servers: 1,
        calls: [{ name: "lookup", ok: true }, null, ["x"], { name: 4 }, "x", { name: "case", ok: "no" }],
      }),
    ).toEqual({ kind: "tools", servers: 1, calls: [{ name: "lookup", ok: true }] });
    expect(
      parseStreamActivity({
        kind: "requirements",
        phase: "checked",
        checks: [{ label: "Cite sources", met: false }, null, { label: "", met: true }],
      }),
    ).toEqual({ kind: "requirements-checked", checks: [{ label: "Cite sources", met: false }] });
    expect(
      parseStreamActivity({ kind: "hermes", memories: 0, skills: ["A", 3], automations: "B" }),
    ).toEqual({ kind: "hermes", memories: 0, skills: ["A"], automations: [] });
  });

  test("missing counts read as zero and a missing engine as blank", () => {
    expect(parseStreamActivity({ kind: "attachments", files: 1 })).toEqual({ kind: "attachments", files: 1, images: 0 });
    expect(parseStreamActivity({ kind: "web", results: 3 })).toEqual({ kind: "web", results: 3, engine: "" });
    expect(parseStreamActivity({ kind: "memory", recalled: 2 })).toEqual({ kind: "memory", recalled: 2, companion: 0 });
  });
});

test("a reply that paused to ask says how many questions it asked", () => {
  expect(parseStreamActivity({ kind: "ask", questions: 2 })).toEqual({ kind: "ask", questions: 2 });
  expect(parseStreamActivity({ kind: "ask", questions: 0 })).toBeNull();
  expect(parseStreamActivity({ kind: "ask" })).toBeNull();
});

describe("research steps", () => {
  test("a step says what was done, whether it worked, how much it found, and what it was about", () => {
    expect(
      parseStreamActivity({ kind: "step", number: 2, do: "search_knowledge", ok: true, found: 3, about: "indemnity cap" }),
    ).toEqual({ kind: "step", number: 2, do: "search_knowledge", ok: true, found: 3, about: "indemnity cap" });
  });

  test("a step reported without its subject has none", () => {
    expect(parseStreamActivity({ kind: "step", number: 1, do: "calculate", ok: false, found: 0 })).toEqual({
      kind: "step",
      number: 1,
      do: "calculate",
      ok: false,
      found: 0,
      about: "",
    });
  });

  test.each([
    { kind: "step", do: "search_web", ok: true, found: 1 },
    { kind: "step", number: 0, do: "search_web", ok: true, found: 1 },
    { kind: "step", number: 1, ok: true, found: 1 },
    { kind: "step", number: 1, do: "", ok: true, found: 1 },
    { kind: "step", number: 1, do: "search_web", ok: "yes", found: 1 },
    { kind: "step", number: 1, do: "search_web", ok: true, found: -1 },
  ])("a malformed step %j is dropped", (raw) => {
    expect(parseStreamActivity(raw)).toBeNull();
  });
});
