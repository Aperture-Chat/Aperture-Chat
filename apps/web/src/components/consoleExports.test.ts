import { expect, test } from "vitest";
import type { AuditEvent, ChatFeedbackRecord, UsageRecord, UserPromptRecord } from "../lib/types";
import { consoleExports } from "./consoleExports";

const JULY = { fromDate: "2026-07-01", throughDate: "2026-07-31", userIds: [] as string[] };
const IN = "2026-07-10T12:00:00Z";
const OUT = "2026-06-10T12:00:00Z";

type Seen = { id: string; who: string; at: string };
/** One record to keep, and one refused for each reason on its own. */
const seen: Seen[] = [
  { id: "keep", who: "jane", at: IN },
  { id: "too old", who: "jane", at: OUT },
  { id: "not shown here", who: "hidden", at: IN },
];

const all = consoleExports({
  lists: {
    auditEvents: async () => [
      ...seen.map(({ id, who, at }) => ({ id, actor_id: who, created_at: at, summary: "" }) as unknown as AuditEvent),
      { id: "filtered out", actor_id: "jane", created_at: IN, summary: "other" } as unknown as AuditEvent,
    ],
    promptActivity: async () =>
      // As the server sends it: the readable time is display text, the exact one is beside it.
      seen.map(({ id, who, at }) => ({ id, user_id: who, created_at: "9:04 AM", created_at_iso: at }) as UserPromptRecord),
    usageRecords: async () => seen.map(({ id, who, at }) => ({ id, user_id: who, created_at: at }) as UsageRecord),
    chatFeedback: async () =>
      seen.map(({ id, who, at }) => ({ id, user_id: who, created_at: at, updated_at: IN }) as ChatFeedbackRecord),
  },
  scopes: { trail: JULY, runtime: JULY, prompts: JULY, usage: JULY, feedback: JULY },
  showsEvent: (event) => event.actor_id !== "hidden",
  showsPerson: (userId) => userId !== "hidden",
  matchesTrail: (event) => event.summary !== "other",
  toRuntimeRows: (events) => events.map((event) => ({ id: event.id, executedAt: event.created_at, actorId: event.actor_id })),
});

const ids = async (load: ((progress: object) => Promise<{ rows: Array<{ id: string }> }>) | undefined) =>
  (await load!({})).rows.map((row) => row.id);

test("the trail holds what its filters show, and nobody this console may not show", async () => {
  expect(await ids(all.trail)).toEqual(["keep"]);
});

test("AI runs, prompts, and ratings keep to the section's dates and people", async () => {
  expect(await ids(all.runtime)).toEqual(["keep", "filtered out"]);
  expect(await ids(all.prompts)).toEqual(["keep"]);
  expect(await ids(all.feedback)).toEqual(["keep"]);
});

test("a list that is not connected offers no export of every row", () => {
  const none = consoleExports({
    lists: {}, scopes: { trail: JULY, runtime: JULY, prompts: JULY, usage: JULY, feedback: JULY },
    showsEvent: () => true, showsPerson: () => true, matchesTrail: () => true, toRuntimeRows: () => [],
  });
  expect(Object.values(none).every((load) => load === undefined)).toBe(true);
});
