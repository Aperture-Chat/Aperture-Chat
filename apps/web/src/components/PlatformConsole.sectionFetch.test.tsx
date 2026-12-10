import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import type { PlatformSection } from "../lib/appRoute";
import type { BootstrapData } from "../lib/types";
import { PlatformConsole, type PlatformConsoleActions } from "./PlatformConsole";

vi.mock("@remotion/player", async () => {
  const React = await import("react");
  return { Player: () => React.createElement("div", { "data-testid": "remotion-player" }) };
});

/** Every list the platform console reads when it opens or changes section. */
function readingActions() {
  return {
    getPlatformSettings: vi.fn(async () => undefined),
    getElasticStatus: vi.fn(async () => undefined),
    listChatFeedback: vi.fn(async () => []),
    listIssueReports: vi.fn(async () => []),
    listAuditEvents: vi.fn(async () => []),
    listPromptActivity: vi.fn(async () => []),
    listSecurityAlerts: vi.fn(async () => []),
    getUsageSummary: vi.fn(async () => undefined),
    listUsageRecords: vi.fn(async () => []),
    getRetentionPolicy: vi.fn(async () => undefined),
    listRetentionThreads: vi.fn(async () => []),
  } satisfies PlatformConsoleActions;
}

type ReadingActions = ReturnType<typeof readingActions>;

function callCounts(actions: ReadingActions) {
  return Object.fromEntries(Object.entries(actions).map(([name, fn]) => [name, fn.mock.calls.length]));
}

function renderPlatform(actions: PlatformConsoleActions, section?: PlatformSection) {
  function Harness() {
    const [data, setData] = useState<BootstrapData>(() => structuredClone(sampleData));
    return <PlatformConsole data={data} onDataChange={setData} platformActions={actions} section={section} />;
  }
  return render(<Harness />);
}

function selectTab(name: string) {
  const tab = screen.getAllByRole("tab", { name })[0];
  fireEvent.mouseDown(tab, { button: 0, ctrlKey: false });
  fireEvent.click(tab);
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("opening the platform console on Org Settings reads only that section's settings", async () => {
  const actions = readingActions();
  renderPlatform(actions);
  await waitFor(() => expect(actions.getElasticStatus).toHaveBeenCalledTimes(1));
  await settle();
  // Before section gating the console read all eleven here.
  expect(callCounts(actions)).toEqual({
    getPlatformSettings: 1,
    getElasticStatus: 1,
    listChatFeedback: 0,
    listIssueReports: 0,
    listAuditEvents: 0,
    listPromptActivity: 0,
    listSecurityAlerts: 0,
    getUsageSummary: 0,
    listUsageRecords: 0,
    getRetentionPolicy: 0,
    listRetentionThreads: 0,
  });
});

test("opening Models first still reads the platform settings a model switch relies on", async () => {
  const actions = readingActions();
  renderPlatform(actions, "models");
  await waitFor(() => expect(actions.getPlatformSettings).toHaveBeenCalledTimes(1));
  await settle();
  expect(actions.getElasticStatus).not.toHaveBeenCalled();
  expect(actions.listAuditEvents).not.toHaveBeenCalled();
});

test("Analytics and Audit load their lists when first opened; Audit still refreshes each time it opens", async () => {
  const actions = readingActions();
  renderPlatform(actions);
  await waitFor(() => expect(actions.getElasticStatus).toHaveBeenCalledTimes(1));

  selectTab("Analytics");
  await waitFor(() => expect(actions.listUsageRecords).toHaveBeenCalledTimes(1));
  await settle();
  expect(callCounts(actions)).toMatchObject({
    listChatFeedback: 1,
    listIssueReports: 1,
    listAuditEvents: 1,
    listPromptActivity: 1,
    listSecurityAlerts: 0,
    getUsageSummary: 1,
    listUsageRecords: 1,
    getRetentionPolicy: 0,
    listRetentionThreads: 0,
  });

  selectTab("Org Settings");
  selectTab("Analytics");
  await settle();
  expect(actions.listAuditEvents).toHaveBeenCalledTimes(1);

  // Opening Audit asks for fresh records, as it always has, for every list
  // already loaded, and loads Audit's own lists for the first time.
  selectTab("Audit");
  await waitFor(() => expect(actions.listSecurityAlerts).toHaveBeenCalledTimes(1));
  await settle();
  expect(callCounts(actions)).toMatchObject({
    listChatFeedback: 2,
    listIssueReports: 2,
    listAuditEvents: 2,
    listPromptActivity: 2,
    listSecurityAlerts: 1,
    getUsageSummary: 2,
    listUsageRecords: 2,
    getRetentionPolicy: 1,
    listRetentionThreads: 1,
  });
  expect(actions.getPlatformSettings).toHaveBeenCalledTimes(1);
  expect(actions.getElasticStatus).toHaveBeenCalledTimes(1);
});
