import { describe, expect, test } from "vitest";
import { ROLE_LABELS, describeActorEvent, describeEvent } from "./supportLabels";
import type { IssueReportEvent } from "./types";

function event(overrides: Partial<IssueReportEvent>): IssueReportEvent {
  return {
    id: "evt-1",
    kind: "status",
    actor_kind: "support",
    actor_name: "Alex",
    body: "",
    from_value: null,
    to_value: null,
    created_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("describeActorEvent", () => {
  test("reads naturally with an actor name across every event kind", () => {
    expect(`Alex ${describeActorEvent(event({ kind: "status", to_value: "in_review" }))}`).toBe(
      "Alex changed status to In review",
    );
    expect(`Alex ${describeActorEvent(event({ kind: "reopened" }))}`).toBe("Alex reopened the report");
    expect(`Alex ${describeActorEvent(event({ kind: "priority", to_value: "high" }))}`).toBe(
      "Alex changed priority to High",
    );
    expect(`Alex ${describeActorEvent(event({ kind: "kind", to_value: "security" }))}`).toBe(
      "Alex changed type to Security concern",
    );
    expect(`Alex ${describeActorEvent(event({ kind: "assignment", to_value: "Sam" }))}`).toBe(
      "Alex assigned this to Sam",
    );
    expect(`Alex ${describeActorEvent(event({ kind: "assignment", to_value: null }))}`).toBe(
      "Alex removed the assignee",
    );
    expect(describeActorEvent(event({ kind: "upstream", body: "Sent to maintainers." }))).toBe(
      "sent to maintainers.",
    );
  });

  test("standalone describeEvent preserves capitalized phrasing", () => {
    expect(describeEvent(event({ kind: "status", to_value: "resolved" }))).toBe("Status changed to Resolved");
    expect(describeEvent(event({ kind: "assignment", to_value: null }))).toBe("Unassigned");
  });
});

describe("ROLE_LABELS", () => {
  test("maps raw backend role codes to plain labels", () => {
    expect(ROLE_LABELS.TENANT_ADMIN).toBe("Organization admin");
    expect(ROLE_LABELS.PLATFORM_OWNER).toBe("Platform owner");
    expect(ROLE_LABELS.USER).toBe("User");
  });
});
