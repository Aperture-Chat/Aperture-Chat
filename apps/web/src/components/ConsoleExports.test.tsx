import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import type { AlertNotification, AuditEvent, BootstrapData, UsageRecord, User, UserPromptRecord } from "../lib/types";
import { AdminConsole, type AdminConsoleApi } from "./AdminConsole";
import { AlertsConsole, type AlertsConsoleApi } from "./AlertsConsole";
import { PlatformConsole, type PlatformConsoleActions } from "./PlatformConsole";

/* The lists on screen hold the newest page. An export asks for more, keeps the
 * section's own filters, and admits it when the server has more still. */

const day = (index: number) => new Date(Date.UTC(2026, 5, 28) - index * 3_600_000).toISOString();

const promptRow = (index: number, userId = "user-jane"): UserPromptRecord =>
  ({
    id: `prompt-${userId}-${index}`,
    user_id: userId,
    user_name: "Jane Smith",
    user_email: "jane.smith@example.com",
    thread_id: `thread-${index}`,
    prompt: `Question ${index}`,
    response: "Answer",
    created_at: day(index),
    created_at_iso: day(index),
    model_id: "gpt-4o",
  }) as unknown as UserPromptRecord;

const auditRow = (index: number, action = "admin.group_created"): AuditEvent =>
  ({
    id: `audit-${index}`,
    tenant_id: "tenant-example",
    actor_id: "user-jane",
    actor_name: "Jane Smith",
    actor_role: "USER",
    action,
    target: "group-1",
    created_at: day(index),
    metadata: {},
  }) as unknown as AuditEvent;

const usageRow = (index: number): UsageRecord =>
  ({ id: `usage-${index}`, user_id: "user-jane", created_at: day(index), model_id: "gpt-4o", surface: "chat" }) as unknown as UsageRecord;

const many = <T,>(count: number, row: (index: number) => T) => Array.from({ length: count }, (_, index) => row(index));

function selectTab(name: string) {
  const tab = screen.getAllByRole("tab", { name })[0];
  fireEvent.mouseDown(tab, { button: 0, ctrlKey: false });
  fireEvent.click(tab);
}

async function openExport(name: RegExp) {
  const button = await screen.findByRole("button", { name });
  await act(async () => { fireEvent.click(button); });
  return screen.findByRole("dialog", { name });
}

function renderAdmin(adminApi: AdminConsoleApi) {
  function Harness() {
    const [data, setData] = useState(structuredClone(sampleData) as BootstrapData);
    return <AdminConsole data={data} onDataChange={setData} adminApi={adminApi} />;
  }
  render(<Harness />);
}

function renderOwner(platformActions: PlatformConsoleActions) {
  function Harness() {
    const [data, setData] = useState(() => {
      const initial = structuredClone(sampleData) as BootstrapData;
      const owner: User = { ...initial.me, id: "user-owner", tenant_id: null, role: "PLATFORM_OWNER", display_name: "Owner" };
      return { ...initial, me: owner, users: [owner, ...initial.users] };
    });
    return <PlatformConsole data={data} onDataChange={setData} platformActions={platformActions} />;
  }
  render(<Harness />);
}

test("an administrator's prompt export asks past the page on screen", async () => {
  const listPromptActivity = vi.fn(async (_actor: string, _target: string | undefined, _context: unknown, page = { limit: 2 }) =>
    many(5, promptRow).slice(0, page.limit));
  renderAdmin({ listPromptActivity });
  selectTab("Audit");
  const panel = await openExport(/^Export .*prompt activity$/);
  expect(await within(panel).findByRole("button", { name: "Download 5 rows" })).toBeEnabled();
});

test("an administrator's audit export says when the server stopped", async () => {
  renderAdmin({ listAuditEvents: vi.fn(async () => many(1000, (index) => auditRow(index))) });
  selectTab("Audit");
  const panel = await openExport(/^Export admin audit trail$/);
  expect(await within(panel).findByRole("button", { name: "Download newest 1,000 rows only" })).toBeEnabled();
});

test("the audit export keeps the section's search", async () => {
  renderAdmin({
    listAuditEvents: vi.fn(async () => [auditRow(0), auditRow(1, "admin.user_deleted"), auditRow(2)]),
  });
  selectTab("Audit");
  const trail = screen.getByRole("button", { name: "Export admin audit trail" }).closest(".panel") as HTMLElement;
  fireEvent.click(within(trail).getByRole("button", { name: "Expand panel" }));
  fireEvent.change(await screen.findByLabelText(/audit.*search|search.*audit/i), { target: { value: "user_deleted" } });
  const panel = await openExport(/^Export admin audit trail$/);
  expect(await within(panel).findByRole("button", { name: "Download 1 row" })).toBeEnabled();
});

test("usage records are exported past the page on screen, in both consoles", async () => {
  const rows = many(4, usageRow);
  renderAdmin({ listUsageRecords: vi.fn(async (_actor: string, _users: string[] | undefined, _context: unknown, page = { limit: 1 }) => rows.slice(0, page.limit)) });
  selectTab("Analytics");
  expect(await within(await openExport(/^Export usage records$/)).findByRole("button", { name: "Download 4 rows" })).toBeEnabled();
});

test("the owner's prompt, usage, and audit exports ask past the page on screen too", async () => {
  renderOwner({
    listPromptActivity: vi.fn(async (_user?: string, page = { limit: 1 }) => many(3, promptRow).slice(0, page.limit)),
    listUsageRecords: vi.fn(async (_users?: string[], page = { limit: 1 }) => many(4, usageRow).slice(0, page.limit)),
    listAuditEvents: vi.fn(async () => many(1000, (index) => auditRow(index))),
  });
  selectTab("Analytics");
  const usage = await openExport(/^Export usage records$/);
  expect(await within(usage).findByRole("button", { name: "Download 4 rows" })).toBeEnabled();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  selectTab("Audit");
  const prompts = await openExport(/^Export .*prompt activity$/);
  expect(await within(prompts).findByRole("button", { name: "Download 3 rows" })).toBeEnabled();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  const trail = await openExport(/^Export audit trail$/);
  expect(await within(trail).findByRole("button", { name: "Download newest 1,000 rows only" })).toBeEnabled();
});

test("alert deliveries are exported past the page on screen", async () => {
  const rows = many(3, (index) => ({
    id: `delivery-${index}`, rule_id: "r", rule_name: "Night", status: "logged", created_at: day(index), archived: false,
    severity: "warning", action: "auth.login", recipients: [], detail: "",
  })) as unknown as AlertNotification[];
  const api = {
    listRules: vi.fn(async () => []),
    createRule: vi.fn(),
    updateRule: vi.fn(),
    deleteRule: vi.fn(),
    listNotifications: vi.fn(async (page = { limit: 1 }) => rows.slice(0, page.limit)),
  } as unknown as AlertsConsoleApi;
  render(<AlertsConsole variant="admin" api={api} actorOptions={[]} />);
  expect(await within(await openExport(/^Export alert deliveries$/)).findByRole("button", { name: "Download 3 rows" })).toBeEnabled();
});
