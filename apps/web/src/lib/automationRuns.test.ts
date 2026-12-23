import { describe, expect, test } from "vitest";
import { sampleData } from "../data/sampleData";
import { automationState, myAutomationsNeedingAttention, plainFailure, runDelivery, type AutomationRun } from "./automationRuns";
import type { Automation, BootstrapData } from "./types";

const jane = sampleData.users.find((user) => user.id === "user-jane")!;
const alex = sampleData.users.find((user) => user.id === "user-admin")!;

function automation(overrides: Partial<Automation> = {}): Automation {
  return {
    id: "a", tenant_id: "tenant-example", name: "Digest", surface: "chat", trigger_type: "daily", time_of_day: "09:00",
    prompt: "", steps: [], enabled: true, created_by: jane.id, next_run_at: "2027-01-01T09:00:00Z", ...overrides,
  };
}

function run(overrides: Partial<AutomationRun> = {}): AutomationRun {
  return { at: "2026-12-01T09:00:00Z", status: "succeeded", trigger: "manual", thread_id: "thread-1", ...overrides };
}

const as = (me: typeof jane, users = sampleData.users): BootstrapData => ({ ...sampleData, me, users });

describe("where a run's result is", () => {
  test("only the person it was delivered to may open it", () => {
    const byAlex = run({ run_by: alex.id });
    expect(runDelivery(byAlex, automation(), as(alex))).toEqual({ threadId: "thread-1", draftId: null });
    expect(runDelivery(byAlex, automation(), as(jane, [jane]))).toEqual({
      words: "An administrator ran this. The result is in their chats.",
    });
  });

  test("an administrator reads who ran it", () => {
    const byJane = run({ trigger: "scheduled", run_by: jane.id, thread_id: null, draft_id: "draft-1" });
    expect(runDelivery(byJane, automation(), as(alex))).toEqual({ words: "The result is in Jane Smith’s drafts." });
    expect(runDelivery(byJane, automation(), as(jane))).toEqual({ threadId: null, draftId: "draft-1" });
  });

  test("a run recorded before this was kept claims only what is known", () => {
    expect(runDelivery(run(), automation(), as(jane))).toEqual({ threadId: "thread-1", draftId: null });
    expect(runDelivery(run({ trigger: "scheduled" }), automation(), as(alex))).toEqual({ words: "The result is in Jane Smith’s chats." });
    expect(runDelivery(run(), automation(), as(alex))).toBeNull();
  });

  test("a name that cannot be looked up is not made up", () => {
    expect(runDelivery(run({ run_by: "user-gone" }), automation(), as(alex))).toEqual({
      words: "Someone else ran this. The result is in their chats.",
    });
  });

  test("a run that delivered nothing says nothing", () => {
    expect(runDelivery(run({ status: "failed", thread_id: null }), automation(), as(jane))).toBeNull();
    expect(runDelivery(undefined, automation(), as(jane))).toBeNull();
  });
});

describe("an automation's state", () => {
  test("a one-time run whose time passed is not shown as active", () => {
    const missed = automationState(automation({ trigger_type: "once", run_at: "2024-01-01T09:00", next_run_at: null }));
    expect(missed).toMatchObject({ label: "Missed its time", tone: "warn" });
    expect(missed.problem).toMatch(/will not run/);
    expect(missed.advice).toMatch(/later time/);
    expect(automationState(automation({ trigger_type: "once" }))).toMatchObject({ label: "Active", tone: "ok", problem: null, advice: null });
  });

  test("a failure says what happened and what comes next", () => {
    const failed = { last_run_status: "failed: The model is busy.", run_history: [run({ status: "failed", trigger: "scheduled", detail: "The model is busy." })] };
    expect(automationState(automation(failed))).toMatchObject({ label: "Last run failed", tone: "warn", problem: "The model is busy." });
    expect(automationState(automation(failed)).advice).toMatch(/try again at its next time/);
    const paused = automationState(automation({ ...failed, enabled: false, last_run_status: "failed: The model is busy. — paused after 3 failed scheduled runs in a row" }));
    expect(paused).toMatchObject({ label: "Paused after failures", tone: "danger", problem: "The model is busy." });
    expect(paused.advice).toMatch(/turn it on again/);
  });

  test("one paused because its model or agent was removed keeps the reason it was given", () => {
    const reason = "Paused because the agent \"Tax\" was deleted. Choose another model or agent for this automation, then turn it on again.";
    expect(
      automationState(automation({ enabled: false, last_run_status: `failed: ${reason}`, run_history: [run({ status: "skipped", detail: reason })] })),
    ).toEqual({ label: "Paused · needs a change", tone: "warn", problem: reason, advice: null });
    expect(automationState(automation({ enabled: true, last_run_status: `failed: ${reason}` }))).toMatchObject({ label: "Active", problem: null });
  });

  test("a one-time run that failed is not promised another try", () => {
    const state = automationState(automation({ trigger_type: "once", enabled: false, next_run_at: null, last_run_status: "failed: Busy." }));
    expect(state).toMatchObject({ label: "Paused · last run failed", problem: "Busy." });
    expect(state.advice).toMatch(/Run now/);
  });
});

test.each([
  ['Azure returned HTTP 400: {"error": {"message": "Say \\"please\\".", "code": 1}}', 'Azure could not answer: Say "please".'],
  ['Azure returned HTTP 502: {"error": {"message": "Upstream timed out and the rest of this was cut o', "Azure could not answer: Upstream timed out and the rest of this was cut o"],
  ["Azure returned HTTP 503: <html>busy</html>", "Azure could not answer (error 503)."],
  ["Azure returned HTTP 429", "Azure could not answer (error 429)."],
  ["unexpected KeyError", "Something unexpected went wrong while it ran."],
  ["Knowledge base “Tax” is not shared with you.", "Knowledge base “Tax” is not shared with you."],
])("a failure recorded as %s reads plainly", (recorded, plain) => {
  expect(plainFailure(recorded)).toBe(plain);
});

test("people are told about their own automations, not everyone's", () => {
  const failed = { last_run_status: "failed: Busy." };
  const automations = [
    automation({ id: "mine", ...failed }),
    automation({ id: "fine" }),
    automation({ id: "theirs", created_by: alex.id, ...failed }),
  ];
  expect(myAutomationsNeedingAttention({ ...as(jane), automations }).map((item) => item.id)).toEqual(["mine"]);
  expect(myAutomationsNeedingAttention({ ...as(alex), automations }).map((item) => item.id)).toEqual(["theirs"]);
});
