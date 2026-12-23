import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import type { AlertRule, BootstrapData, ElasticStatus, User } from "../lib/types";
import { AdminConsole, type AdminConsoleApi } from "./AdminConsole";
import { PlatformConsole, type PlatformConsoleActions } from "./PlatformConsole";

const rule = {
  id: "rule-1", scope: "platform", tenant_id: null, name: "Night sign-ins", description: null, enabled: true,
  action_patterns: ["auth.*"], detector_ids: [], min_severity: "warning", actor_ids: [], threshold_count: 1,
  window_minutes: 5, cooldown_minutes: 15, recipients: [], last_triggered_at: null,
} as unknown as AlertRule;

const elasticStatus: ElasticStatus = {
  configured: true, connected: true, enabled: true, endpoint: "https://elastic.example.com", endpointSource: "console",
  apiKeySource: "console", eventsBuffered: 0, indexPattern: "aperture-*", indexNotes: { audit: "Audit events" },
  settings: {
    endpoint: "https://elastic.example.com", index_prefix: "aperture", enabled: true, streams: ["audit"],
    include_content: false, api_key_set: true, masked_api_key: "****",
  },
  streams: [{ id: "audit", label: "Audit", enabled: true, indices: ["aperture-audit"], pending: 0, delivered: 4, rejected: 0 }],
};

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

/** Opens every folded panel, so its buttons are looked at too. */
async function unfold() {
  for (const button of screen.queryAllByRole("button", { name: "Expand panel" })) fireEvent.click(button);
  await settle();
}

function hasName(element: HTMLElement) {
  try {
    expect(element).toHaveAccessibleName();
    return true;
  } catch {
    return false;
  }
}

const namelessControls = () =>
  [...document.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, [role=button], [role=switch]")]
    .filter((element) => !element.closest("[aria-hidden=true]") && element.getAttribute("type") !== "hidden")
    .filter((element) => !hasName(element))
    .map((element) => element.outerHTML.slice(0, 160));

/** Walks every section and returns what a screen reader could not name, by section. */
async function walkSections() {
  const nameless: Record<string, string[]> = {};
  const sections = [...document.querySelectorAll<HTMLElement>(".tab-trigger")].map((tab) => tab.textContent ?? "");
  for (const section of sections) {
    const tab = [...document.querySelectorAll<HTMLElement>(".tab-trigger")].find((item) => item.textContent === section)!;
    fireEvent.mouseDown(tab, { button: 0, ctrlKey: false });
    fireEvent.click(tab);
    await settle();
    await unfold();
    const found = namelessControls();
    if (found.length) nameless[section] = found;
  }
  return { sections, nameless };
}

test("every control in every administrator section has a name", async () => {
  const adminApi = {
    listAlertRules: vi.fn(async () => [rule]),
    createAlertRule: vi.fn(), updateAlertRule: vi.fn(), deleteAlertRule: vi.fn(),
    listAlertNotifications: vi.fn(async () => []),
    listAuditEvents: vi.fn(async () => []),
    listPromptActivity: vi.fn(async () => []),
  } as unknown as AdminConsoleApi;
  function Harness() {
    const [data, setData] = useState(structuredClone(sampleData) as BootstrapData);
    return <AdminConsole data={data} onDataChange={setData} adminApi={adminApi} />;
  }
  render(<Harness />);
  const { sections, nameless } = await walkSections();
  expect(sections.length).toBeGreaterThan(8);
  expect(nameless).toEqual({});
}, 30_000);

test("every control in every owner section has a name", async () => {
  const platformActions = {
    listAlertRules: vi.fn(async () => [rule]),
    createAlertRule: vi.fn(), updateAlertRule: vi.fn(), deleteAlertRule: vi.fn(),
    listAlertNotifications: vi.fn(async () => []),
    getElasticStatus: vi.fn(async () => elasticStatus),
    updateElasticSettings: vi.fn(), testElasticConnection: vi.fn(),
  } as unknown as PlatformConsoleActions;
  function Harness() {
    const [data, setData] = useState(() => {
      const initial = structuredClone(sampleData) as BootstrapData;
      const owner: User = { ...initial.me, id: "user-owner", tenant_id: null, role: "PLATFORM_OWNER", display_name: "Owner" };
      return { ...initial, me: owner, users: [owner, ...initial.users] };
    });
    return <PlatformConsole data={data} onDataChange={setData} platformActions={platformActions} />;
  }
  render(<Harness />);
  const { sections, nameless } = await walkSections();
  expect(sections.length).toBeGreaterThan(4);
  expect(nameless).toEqual({});
}, 30_000);
