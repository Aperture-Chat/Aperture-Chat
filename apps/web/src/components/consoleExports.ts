import {
  EXPORT_LIMITS,
  loadEveryRow,
  type ExportProgress,
  type ExportRows,
  type RecordList,
  type RecordPage,
  type RecordSource,
} from "../lib/exportRows";
import type { AuditEvent, ChatFeedbackRecord, UsageRecord, UserPromptRecord } from "../lib/types";
import { sectionScopeMatch, timestampInDateRange, type SectionScope } from "./SectionScopeFilter";

/* The exports both consoles offer. Each asks the server again, for every page,
 * under the same filters as the list it stands beside. */

type Exported<Raw, Row> = Omit<RecordSource<Raw>, "requests" | "since"> & {
  requests: RecordSource<Raw>["requests"] | undefined;
  /** The section's own filters, and the shape its columns read. */
  toRows: (records: Raw[]) => Row[];
  scope: SectionScope;
};

/** The `loadRows` of an export, or none while its list is not connected. */
function exportLoader<Raw extends { id: string }, Row>({ requests, toRows, scope, ...source }: Exported<Raw, Row>) {
  if (!requests) return undefined;
  return async (progress: ExportProgress): Promise<ExportRows<Row>> => {
    const loaded = await loadEveryRow({ ...source, requests, since: scope.fromDate }, progress);
    return { ...loaded, rows: toRows(loaded.rows) };
  };
}

const eventTime = (event: AuditEvent) => event.created_at;
const promptTime = (record: UserPromptRecord) => record.created_at_iso || record.created_at;

type PersonList = "prompts" | "feedback";
type PromptList = (
  userId: string | undefined,
  page: RecordPage,
) => Promise<UserPromptRecord[] | void> | UserPromptRecord[] | void;

/** One request for each person picked: the route takes one person or everyone. */
function promptRequests(list: PromptList | undefined, userIds: string[]) {
  const people = userIds.length ? userIds : [undefined];
  return list && people.map((userId) => (page: RecordPage) => list(userId, page));
}

export function consoleExports<RuntimeRow extends { executedAt: string; actorId: string }>({
  lists,
  scopes,
  showsEvent,
  showsPerson,
  matchesTrail,
  toRuntimeRows,
}: {
  lists: {
    auditEvents?: RecordList<AuditEvent>;
    promptActivity?: PromptList;
    usageRecords?: RecordList<UsageRecord>;
    chatFeedback?: RecordList<ChatFeedbackRecord>;
  };
  scopes: Record<"trail" | "runtime" | "prompts" | "usage" | "feedback", SectionScope>;
  /** Whether this console may show an event at all. */
  showsEvent: (event: AuditEvent) => boolean;
  /** Whether this console may show a person's records in a list. */
  showsPerson: (userId: string, list: PersonList) => boolean;
  matchesTrail: (event: AuditEvent) => boolean;
  toRuntimeRows: (events: AuditEvent[]) => RuntimeRow[];
}) {
  const { auditEvents, promptActivity, usageRecords, chatFeedback } = lists;
  const events = { limit: EXPORT_LIMITS.auditEvents, at: eventTime, requests: auditEvents && [auditEvents] };
  return {
    trail: exportLoader({
      ...events,
      scope: scopes.trail,
      toRows: (rows) =>
        rows.filter(
          (event) =>
            showsEvent(event) && sectionScopeMatch(scopes.trail, event.created_at, event.actor_id) && matchesTrail(event),
        ),
    }),
    runtime: exportLoader({
      ...events,
      scope: scopes.runtime,
      toRows: (rows) =>
        toRuntimeRows(rows.filter(showsEvent)).filter((item) =>
          sectionScopeMatch(scopes.runtime, item.executedAt, item.actorId),
        ),
    }),
    prompts: exportLoader({
      limit: EXPORT_LIMITS.promptActivity,
      // Not created_at, which is display text here.
      at: (record: UserPromptRecord) => record.created_at_iso,
      requests: promptRequests(promptActivity, scopes.prompts.userIds),
      scope: scopes.prompts,
      toRows: (rows) =>
        rows.filter(
          (record) =>
            showsPerson(record.user_id, "prompts") && sectionScopeMatch(scopes.prompts, promptTime(record), record.user_id),
        ),
    }),
    usage: exportLoader({
      limit: EXPORT_LIMITS.usageRecords,
      at: (record: UsageRecord) => record.created_at,
      requests: usageRecords && [usageRecords],
      scope: scopes.usage,
      toRows: (rows) =>
        rows.filter((record) => timestampInDateRange(record.created_at, scopes.usage.fromDate, scopes.usage.throughDate)),
    }),
    feedback: exportLoader({
      limit: EXPORT_LIMITS.chatFeedback,
      // This list is ordered by the last change, not by when it was given.
      at: (record: ChatFeedbackRecord) => record.updated_at,
      requests: chatFeedback && [chatFeedback],
      scope: scopes.feedback,
      toRows: (rows) =>
        rows.filter(
          (record) =>
            showsPerson(record.user_id, "feedback") &&
            sectionScopeMatch(scopes.feedback, record.created_at, record.user_id),
        ),
    }),
  };
}
