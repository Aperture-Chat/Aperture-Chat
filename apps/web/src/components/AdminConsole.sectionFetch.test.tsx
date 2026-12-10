import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import type { BootstrapData } from "../lib/types";
import { AdminConsole, type AdminConsoleApi, type AdminSection } from "./AdminConsole";

vi.mock("@remotion/player", async () => {
  const React = await import("react");
  return { Player: () => React.createElement("div", { "data-testid": "remotion-player" }) };
});

/** Every list the admin console reads when it opens or changes section. */
function readingApi() {
  return {
    listModelAccess: vi.fn(async () => []),
    listChatFeedback: vi.fn(async () => []),
    listIssueReports: vi.fn(async () => []),
    listAuditEvents: vi.fn(async () => []),
    listPromptActivity: vi.fn(async () => []),
    listSecurityAlerts: vi.fn(async () => []),
    getUsageSummary: vi.fn(async () => undefined),
    listUsageRecords: vi.fn(async () => []),
    getRetentionPolicy: vi.fn(async () => undefined),
    listRetentionThreads: vi.fn(async () => []),
  } satisfies AdminConsoleApi;
}

type ReadingApi = ReturnType<typeof readingApi>;

function callCounts(api: ReadingApi) {
  return Object.fromEntries(Object.entries(api).map(([name, fn]) => [name, fn.mock.calls.length]));
}

function totalCalls(api: ReadingApi) {
  return Object.values(api).reduce((sum, fn) => sum + fn.mock.calls.length, 0);
}

function renderAdmin(api: AdminConsoleApi, section?: AdminSection, start: BootstrapData = sampleData) {
  function Harness() {
    const [data, setData] = useState<BootstrapData>(() => structuredClone(start));
    const [current, setCurrent] = useState<AdminSection | undefined>(section);
    return (
      <AdminConsole
        data={data}
        onDataChange={setData}
        adminApi={api}
        section={current}
        onSectionChange={section ? setCurrent : undefined}
      />
    );
  }
  return render(<Harness />);
}

function selectTab(name: string) {
  const tab = screen.getAllByRole("tab", { name })[0];
  fireEvent.mouseDown(tab, { button: 0, ctrlKey: false });
  fireEvent.click(tab);
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("opening the admin console on Users reads only the model catalog", async () => {
  const api = readingApi();
  renderAdmin(api);
  await waitFor(() => expect(api.listModelAccess).toHaveBeenCalledTimes(1));
  await settle();
  // Before section gating the console read all ten lists here.
  expect(totalCalls(api)).toBe(1);
});

test("each section's lists load the first time it opens, and opening it again reads nothing new", async () => {
  const api = readingApi();
  renderAdmin(api);
  await waitFor(() => expect(api.listModelAccess).toHaveBeenCalledTimes(1));

  selectTab("Analytics");
  await waitFor(() => expect(api.listUsageRecords).toHaveBeenCalledTimes(1));
  expect(callCounts(api)).toEqual({
    listModelAccess: 1,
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

  selectTab("Audit");
  await waitFor(() => expect(api.listSecurityAlerts).toHaveBeenCalledTimes(1));
  await settle();
  expect(callCounts(api)).toEqual({
    listModelAccess: 1,
    listChatFeedback: 1,
    listIssueReports: 1,
    listAuditEvents: 1,
    listPromptActivity: 1,
    listSecurityAlerts: 1,
    getUsageSummary: 1,
    listUsageRecords: 1,
    getRetentionPolicy: 1,
    listRetentionThreads: 1,
  });

  selectTab("Users");
  selectTab("Analytics");
  selectTab("Audit");
  await settle();
  expect(totalCalls(api)).toBe(10);
});

test("a console opened straight on Audit (from its address) loads what Audit shows", async () => {
  const api = readingApi();
  renderAdmin(api, "audit");
  await waitFor(() => expect(api.listSecurityAlerts).toHaveBeenCalledTimes(1));
  await settle();
  expect(api.listAuditEvents).toHaveBeenCalledTimes(1);
  expect(api.listPromptActivity).toHaveBeenCalledTimes(1);
  expect(api.getRetentionPolicy).toHaveBeenCalledTimes(1);
  expect(api.listRetentionThreads).toHaveBeenCalledTimes(1);
  expect(api.listChatFeedback).not.toHaveBeenCalled();
  expect(api.getUsageSummary).not.toHaveBeenCalled();
});

test("with memory turned on, its policy and usage load when Policies first opens", async () => {
  const api = {
    ...readingApi(),
    getMemoryPolicy: vi.fn(async () => undefined),
    getMemoryStats: vi.fn(async () => []),
  } satisfies AdminConsoleApi;
  const withMemory = structuredClone(sampleData);
  withMemory.platformSettings = { ...withMemory.platformSettings!, memory_enabled: true };
  renderAdmin(api, undefined, withMemory);
  await waitFor(() => expect(api.listModelAccess).toHaveBeenCalledTimes(1));
  await settle();
  expect(api.getMemoryPolicy).not.toHaveBeenCalled();
  expect(api.getMemoryStats).not.toHaveBeenCalled();

  selectTab("Policies");
  await waitFor(() => expect(api.getMemoryStats).toHaveBeenCalledTimes(1));
  expect(api.getMemoryPolicy).toHaveBeenCalledTimes(1);
});
