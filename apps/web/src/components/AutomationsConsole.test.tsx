import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import {
  createAutomation,
  deleteAutomation,
  listAutomations,
  previewAutomationSchedule,
  runAutomation,
  updateAutomation,
} from "../lib/api";
import { approvedWorkspaceModels } from "../lib/modelAccess";
import type { Automation, BootstrapData } from "../lib/types";
import { AutomationsConsole, describeCron, scheduleSummary } from "./AutomationsConsole";

vi.mock("../lib/api", async () => {
  const policy = await vi.importActual<typeof import("../lib/api/tools")>("../lib/api/tools");
  return {
  hermesLocked: policy.hermesLocked,
  isHermesAgent: policy.isHermesAgent,
  createAutomation: vi.fn(),
  deleteAutomation: vi.fn(),
  listAutomations: vi.fn(async () => { throw new Error("not reachable"); }),
  runAutomation: vi.fn(),
  updateAutomation: vi.fn(),
  previewAutomationSchedule: vi.fn(async () => ({
    valid: true,
    error: null,
    next_runs: ["2026-09-28T14:00:00+00:00", "2026-10-05T14:00:00+00:00"],
  })),
  };
});

const modelId = approvedWorkspaceModels(sampleData)[0]?.id ?? "";

const openThread = vi.fn();
const openDraft = vi.fn();

function renderConsole(initialData: BootstrapData) {
  function Harness() {
    const [data, setData] = useState(initialData);
    return (
      <AutomationsConsole
        data={data}
        actorUserId="user-admin"
        onDataChange={(updater) => setData((current) => updater(current))}
        onOpenThread={openThread}
        onOpenDraft={openDraft}
      />
    );
  }

  return render(<Harness />);
}

function automation(overrides: Partial<Automation> = {}): Automation {
  return {
    id: "automation-weekly-digest",
    tenant_id: "tenant-example",
    name: "Weekly digest",
    surface: "chat",
    trigger_type: "weekly",
    weekly_day: "monday",
    time_of_day: "09:00",
    prompt: "Summarize this week's client work.",
    steps: [{ model_id: modelId, instruction: "Draft a concise summary." }],
    enabled: false,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

test("validates and creates a paused weekly automation", async () => {
  const created = automation();
  vi.mocked(createAutomation).mockResolvedValue(created);
  renderConsole({ ...sampleData, automations: [] });

  fireEvent.click(screen.getByRole("button", { name: /New automation/ }));
  fireEvent.click(screen.getByRole("button", { name: /Save automation/ }));
  expect(screen.getByRole("status")).toHaveTextContent("Give the automation a name.");

  fireEvent.change(screen.getByLabelText("Name"), { target: { value: " Weekly digest " } });
  fireEvent.change(screen.getByLabelText("Prompt"), {
    target: { value: "Summarize this week's client work." },
  });
  fireEvent.change(screen.getByLabelText("Step 1 instruction"), {
    target: { value: "Draft a concise summary." },
  });
  fireEvent.change(screen.getByLabelText("Time zone"), { target: { value: "UTC" } });
  // New automations default to running; this one is saved paused.
  fireEvent.click(screen.getByRole("switch", { name: "Run on this schedule" }));
  fireEvent.click(screen.getByRole("button", { name: /Save automation/ }));

  await waitFor(() => expect(createAutomation).toHaveBeenCalledTimes(1));
  expect(createAutomation).toHaveBeenCalledWith(
    "user-admin",
    expect.objectContaining({
      name: "Weekly digest",
      surface: "chat",
      trigger_type: "weekly",
      weekly_day: "monday",
      time_of_day: "09:00",
      timezone: "UTC",
      enabled: false,
      steps: [{ model_id: modelId, instruction: "Draft a concise summary." }],
    }),
  );
  expect(
    await screen.findByText("Automation “Weekly digest” saved. It is paused until you turn it on."),
  ).toBeInTheDocument();
  expect(screen.getByText("Every Monday at 9:00 AM · UTC")).toBeInTheDocument();
  expect(screen.getByText("Paused")).toBeInTheDocument();
});

test("shows the scheduler's preview of upcoming runs and its validation errors", async () => {
  renderConsole({ ...sampleData, automations: [] });
  fireEvent.click(screen.getByRole("button", { name: /New automation/ }));
  expect(await screen.findByText("Next runs")).toBeInTheDocument();

  vi.mocked(previewAutomationSchedule).mockResolvedValueOnce({
    valid: false,
    error: "'nope' is not a valid five-field cron expression.",
    next_runs: [],
  });
  fireEvent.click(screen.getByRole("button", { name: "Custom" }));
  fireEvent.change(screen.getByLabelText("Cron expression"), { target: { value: "nope" } });
  expect(await screen.findByText(/is not a valid five-field cron expression/)).toBeInTheDocument();
  expect(previewAutomationSchedule).toHaveBeenLastCalledWith(
    "user-admin",
    expect.objectContaining({ trigger_type: "cron", cron_expression: "nope" }),
  );
});

test("a legacy job without a zone or steps can be repaired without shifting its schedule", async () => {
  const existing = automation({ steps: [], time_of_day: "13:45" });
  vi.mocked(updateAutomation).mockResolvedValue(automation({ time_of_day: "13:45" }));
  renderConsole({ ...sampleData, automations: [existing] });
  fireEvent.click(screen.getByRole("button", { name: "Edit Weekly digest" }));
  fireEvent.change(screen.getByLabelText("Step 1 instruction"), { target: { value: "Summarize." } });
  fireEvent.click(screen.getByRole("button", { name: /Save changes/ }));
  await waitFor(() => expect(updateAutomation).toHaveBeenCalledWith(
    "user-admin", existing.id, expect.objectContaining({
      trigger_type: "weekly", time_of_day: "13:45", timezone: "UTC", run_at: null,
      steps: [{ model_id: modelId, instruction: "Summarize." }],
    }),
  ));
});

test("one-time summaries preserve local clock values and assume UTC for legacy timestamps", () => {
  expect(scheduleSummary({
    trigger_type: "once", run_at: "2027-05-01T09:30", timezone: "Asia/Tokyo",
  })).toBe("Once on May 1, 2027 at 9:30 AM · Asia/Tokyo");
  expect(scheduleSummary({
    trigger_type: "once", run_at: "2027-05-01T01:30:00+02:00",
  })).toBe("Once on April 30, 2027 at 11:30 PM · UTC");
});

test("renaming a one-time job preserves its instant, including the second 1:30 AM in autumn", async () => {
  const run_at = "2026-11-01T06:30:42Z";
  const existing = automation({ trigger_type: "once", run_at, timezone: "America/New_York" });
  vi.mocked(updateAutomation).mockResolvedValue(existing);
  renderConsole({ ...sampleData, automations: [existing] });
  expect(scheduleSummary(existing)).toBe("Once on November 1, 2026 at 1:30 AM · America/New York");
  fireEvent.click(screen.getByRole("button", { name: "Edit Weekly digest" }));
  expect(screen.getByLabelText("Run at")).toHaveValue("2026-11-01T01:30");
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Morning digest" } });
  fireEvent.click(screen.getByRole("button", { name: /Save changes/ }));
  await waitFor(() => expect(updateAutomation).toHaveBeenCalledWith(
    "user-admin", existing.id, expect.objectContaining({ name: "Morning digest", run_at }),
  ));
});

test("changing the zone keeps the displayed time and sends it to the preview and save", async () => {
  const existing = automation({
    trigger_type: "once", run_at: "2027-01-02T02:00:00+01:00", timezone: "America/New_York",
  });
  vi.mocked(updateAutomation).mockResolvedValue(existing);
  renderConsole({ ...sampleData, automations: [existing] });
  fireEvent.click(screen.getByRole("button", { name: "Edit Weekly digest" }));
  fireEvent.change(screen.getByLabelText("Time zone"), { target: { value: "UTC" } });
  expect(screen.getByLabelText("Run at")).toHaveValue("2027-01-01T20:00");
  const expected = expect.objectContaining({ run_at: "2027-01-01T20:00", timezone: "UTC" });
  await waitFor(() => expect(previewAutomationSchedule).toHaveBeenCalledWith("user-admin", expected));
  fireEvent.click(screen.getByRole("button", { name: /Save changes/ }));
  await waitFor(() => expect(updateAutomation).toHaveBeenCalledWith("user-admin", existing.id, expected));
});

test("a recipe pre-fills a two-step chain delivered to drafts", async () => {
  vi.mocked(createAutomation).mockImplementation(async (_user, payload) => automation({ ...payload, id: "automation-new" } as Partial<Automation>));
  renderConsole({ ...sampleData, automations: [] });
  fireEvent.click(screen.getByRole("button", { name: /Research, then polish/ }));
  expect(screen.getByLabelText("Name")).toHaveValue("Research, then polish");
  expect((screen.getByLabelText("Step 2 instruction") as HTMLInputElement).value).toContain(
    "executive summary",
  );
  expect(screen.getByRole("button", { name: /New draft/ })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: /Save automation/ }));
  await waitFor(() =>
    expect(createAutomation).toHaveBeenCalledWith(
      "user-admin",
      expect.objectContaining({ surface: "draft", trigger_type: "weekly", weekly_day: "friday", enabled: true }),
    ),
  );
});

test.each([
  ["Weekly matter status", "Step 2 instruction", /status report/i, /New draft/],
  ["Month-end variance commentary", "Step 2 instruction", /commentary/i, /New draft/],
  ["Regulatory watch", "Prompt", /rules, guidance, and enforcement/i, /New chat/],
])("the %s recipe pre-fills work a professional can schedule", (name, field, text, surface) => {
  renderConsole({ ...sampleData, automations: [] });

  fireEvent.click(screen.getByRole("button", { name: new RegExp(name) }));

  expect(screen.getByLabelText("Name")).toHaveValue(name);
  expect((screen.getByLabelText(field) as HTMLInputElement).value).toMatch(text);
  expect(screen.getByRole("button", { name: surface })).toHaveAttribute("aria-pressed", "true");
});

test("enables, runs with delivery, links the result, and deletes an automation", async () => {
  const existing = automation();
  const enabled = { ...existing, enabled: true, next_run_at: "2026-09-28T09:00:00+00:00" };
  vi.mocked(updateAutomation).mockResolvedValue(enabled);
  vi.mocked(runAutomation).mockResolvedValue({
    automation: {
      ...enabled,
      last_run_status: "succeeded",
      last_run_at: "2026-08-23T12:00:00Z",
      run_history: [
        { at: "2026-08-23T12:00:00Z", status: "succeeded", trigger: "manual", duration_ms: 1800, steps: 1, thread_id: "thread-automation-1" },
      ],
    },
    transcript: [
      {
        step: 1,
        model_id: modelId,
        model_name: "Example Model",
        instruction: "Draft a concise summary.",
        output: "The weekly digest is ready.",
      },
    ],
    final_output: "The weekly digest is ready.",
    thread_id: "thread-automation-1",
    draft_id: null,
  });
  vi.mocked(deleteAutomation).mockResolvedValue(undefined);
  vi.spyOn(window, "confirm").mockReturnValue(true);
  renderConsole({ ...sampleData, automations: [existing] });

  fireEvent.click(screen.getByRole("switch", { name: "Enable Weekly digest" }));
  await waitFor(() => expect(updateAutomation).toHaveBeenCalledWith("user-admin", existing.id, { enabled: true }));
  expect(await screen.findByText("Active")).toBeInTheDocument();
  expect(screen.getByText(/Next run/)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: /Run now/ }));
  expect(await screen.findByText("The weekly digest is ready.")).toBeInTheDocument();
  expect(runAutomation).toHaveBeenCalledWith("user-admin", existing.id, { deliver: true });
  expect(screen.getByRole("status")).toHaveTextContent(
    "“Weekly digest” ran and saved the result to a new chat.",
  );
  fireEvent.click(screen.getAllByRole("button", { name: /Open chat/ })[0]);
  expect(openThread).toHaveBeenCalledWith("thread-automation-1");

  fireEvent.click(screen.getByRole("button", { name: "More actions for Weekly digest" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Delete Weekly digest" }));
  await waitFor(() => expect(deleteAutomation).toHaveBeenCalledWith("user-admin", existing.id));
  expect(await screen.findByText("Put recurring work on autopilot")).toBeInTheDocument();
});

test("a failed or auto-paused automation is flagged with its error", () => {
  renderConsole({
    ...sampleData,
    automations: [
      automation({
        enabled: false,
        last_run_at: "2026-08-23T12:00:00Z",
        last_run_status: "failed: upstream boom — paused after 3 failed scheduled runs in a row",
        run_history: [{ at: "2026-08-23T12:00:00Z", status: "failed", trigger: "scheduled", detail: "upstream boom" }],
      }),
    ],
  });
  expect(screen.getByText("Paused after failures")).toBeInTheDocument();
  expect(screen.getByText("upstream boom", { selector: ".automation-error" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Needs attention/ })).toBeInTheDocument();
});

test("common cron schedules read in plain words", () => {
  expect(describeCron("30 7 * * 1-5")).toBe("Weekdays at 7:30 AM");
  expect(describeCron("0 17 * * 5")).toBe("Every Friday at 5:00 PM");
  expect(describeCron("0 9 * * 1,3")).toBe("Every Monday and Wednesday at 9:00 AM");
  expect(describeCron("15 * * * *")).toBe("Every hour at :15");
  expect(describeCron("*/30 * * * *")).toBe("Every 30 minutes");
  expect(describeCron("0 8 1 * *")).toBe("Monthly on day 1 at 8:00 AM");
  expect(describeCron("0 8 L * *")).toBe("Monthly on the last day at 8:00 AM");
  expect(describeCron("0 8 31 * *")).toBe("Monthly on day 31 at 8:00 AM, only in months that have one");
  expect(describeCron("0 9 1 1 *")).toBeNull();
  expect(
    scheduleSummary({ trigger_type: "cron", cron_expression: "0 9 1 1 *", timezone: "America/Chicago" }),
  ).toBe("Custom schedule (0 9 1 1 *) · America/Chicago");
});

test("Hermes agents are listed as locked steps for users without the Hermes grant", () => {
  const jane = sampleData.users.find((user) => user.id === "user-jane")!;
  const locked = { ...sampleData, me: { ...jane, role: "USER" as const }, automations: [], authoringState: { knowledge_enabled: false, tools_enabled: false, hermes_enabled: false } };
  const { unmount } = renderConsole(locked);
  fireEvent.click(screen.getByRole("button", { name: /New automation/ }));
  const hermesStep = screen.getByRole("option", { name: /Client Update Agent \(agent, needs Hermes approval\)/ });
  expect(hermesStep).toBeDisabled();
  unmount();

  renderConsole({ ...locked, authoringState: { ...locked.authoringState, hermes_enabled: true } });
  fireEvent.click(screen.getByRole("button", { name: /New automation/ }));
  expect(screen.getByRole("option", { name: "Client Update Agent (agent)" })).not.toBeDisabled();
});

test("the result of a run is linked only for the person it was delivered to", () => {
  const history = [
    { at: "2026-12-02T09:00:00Z", status: "succeeded", trigger: "manual", thread_id: "thread-mine", run_by: "user-admin" },
    { at: "2026-12-01T09:00:00Z", status: "succeeded", trigger: "scheduled", thread_id: "thread-hers", run_by: "user-jane" },
  ];
  const admin = sampleData.users.find((user) => user.id === "user-admin")!;
  renderConsole({ ...sampleData, me: admin, automations: [automation({ created_by: "user-jane", run_history: history })] });

  const [latest, earlier] = within(screen.getByRole("article", { name: "Weekly digest" })).getAllByRole("listitem").slice(-2);
  fireEvent.click(within(latest).getByRole("button", { name: /Open chat/ }));
  expect(openThread).toHaveBeenCalledWith("thread-mine");
  expect(within(earlier).queryByRole("button")).not.toBeInTheDocument();
  expect(within(earlier).getByText("The result is in Jane Smith’s chats.")).toBeInTheDocument();
});

test("a one-time run whose time has passed is flagged, not called active", () => {
  renderConsole({
    ...sampleData,
    automations: [automation({ enabled: true, trigger_type: "once", run_at: "2024-01-01T09:00", next_run_at: null })],
  });
  expect(screen.queryByText("Active")).not.toBeInTheDocument();
  expect(screen.getByText("Missed its time")).toBeInTheDocument();
  expect(screen.getByText(/will not run/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Needs attention/ })).toBeInTheDocument();
});

test("the preview says a chosen time has passed and what to do", async () => {
  vi.mocked(previewAutomationSchedule).mockResolvedValue({ valid: true, error: null, next_runs: [] });
  renderConsole({ ...sampleData, automations: [] });
  fireEvent.click(screen.getByRole("button", { name: /New automation/ }));
  fireEvent.click(screen.getByRole("button", { name: "Once" }));
  expect(screen.queryByText(/already passed/)).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Run at"), { target: { value: "2024-01-01T09:00" } });
  expect(await screen.findByText(/This time has already passed. Choose a later one/)).toBeInTheDocument();
});

test("a monthly automation is chosen by day and saved as the scheduler's own expression", async () => {
  vi.mocked(createAutomation).mockImplementation(async (_user, payload) => automation({ ...payload, id: "automation-new" } as Partial<Automation>));
  vi.mocked(updateAutomation).mockImplementation(async (_user, _id, payload) => automation({ ...payload, id: "automation-new" } as Partial<Automation>));
  renderConsole({ ...sampleData, automations: [] });
  fireEvent.click(screen.getByRole("button", { name: /New automation/ }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Close the books" } });
  fireEvent.change(screen.getByLabelText("Time zone"), { target: { value: "UTC" } });
  fireEvent.click(screen.getByRole("button", { name: "Monthly" }));
  fireEvent.change(screen.getByLabelText("Day of the month"), { target: { value: "L" } });
  fireEvent.change(screen.getByLabelText("Time"), { target: { value: "" } });
  expect(await screen.findByText("Choose a time of day.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Save automation/ }));
  expect(createAutomation).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText("Time"), { target: { value: "17:30" } });
  const schedule = { trigger_type: "cron", cron_expression: "30 17 L * *", time_of_day: null, weekly_day: null };
  await waitFor(() => expect(previewAutomationSchedule).toHaveBeenLastCalledWith("user-admin", expect.objectContaining(schedule)));
  fireEvent.click(screen.getByRole("button", { name: /Save automation/ }));
  await waitFor(() => expect(createAutomation).toHaveBeenCalledWith("user-admin", expect.objectContaining(schedule)));
  expect(await screen.findByText("Monthly on the last day at 5:30 PM · UTC")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Edit Close the books" }));
  expect(screen.getByRole("button", { name: "Monthly" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByLabelText("Day of the month")).toHaveValue("L");
  expect(screen.getByLabelText("Time")).toHaveValue("17:30");
});

test("the month-end recipe opens as a monthly choice, and an unusual day stays custom", () => {
  const { unmount } = renderConsole({ ...sampleData, automations: [] });
  fireEvent.click(screen.getByRole("button", { name: /Month-end variance commentary/ }));
  expect(screen.getByRole("button", { name: "Monthly" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByLabelText("Day of the month")).toHaveValue("3");
  unmount();

  renderConsole({ ...sampleData, automations: [automation({ trigger_type: "cron", cron_expression: "0 8 31 * *" })] });
  fireEvent.click(screen.getByRole("button", { name: "Edit Weekly digest" }));
  expect(screen.getByRole("button", { name: "Custom" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByLabelText("Cron expression")).toHaveValue("0 8 31 * *");
});

test("a citation in the output of a run opens its source", async () => {
  const cited = {
    id: "citation-1", source_name: "Lease.pdf", source_type: "file_upload", source_uri: "", snippet: "Rent is due.",
    page_start: 4, page_end: 4, chunk_id: "chunk-1", k_index: 1, document_id: "document-1", knowledge_config_id: "kb-1",
  };
  vi.mocked(runAutomation).mockResolvedValue({
    automation: automation(),
    transcript: [{ step: 1, model_id: modelId, model_name: "Example Model", instruction: "", output: "Rent is due [K1].", citations: [cited] }],
    final_output: "Rent is due [K1].",
  } as Awaited<ReturnType<typeof runAutomation>>);
  renderConsole({ ...sampleData, automations: [automation()] });
  fireEvent.click(screen.getByRole("button", { name: /Run now/ }));
  fireEvent.click(await screen.findByRole("button", { name: /Lease\.pdf, Page 4/ }));
  expect(await screen.findByRole("dialog")).toBeInTheDocument();
});

test("opening the page fetches runs that happened since the app was loaded", async () => {
  vi.mocked(listAutomations).mockResolvedValueOnce([automation({ enabled: true, last_run_status: "failed: Busy." })]);
  renderConsole({ ...sampleData, automations: [automation({ enabled: true })] });
  expect(screen.getByText("Active")).toBeInTheDocument();
  expect(await screen.findByText("Last run failed")).toBeInTheDocument();
});

test("a slow refresh does not undo a change made while it was on its way", async () => {
  let arrive: (list: Automation[]) => void = () => {};
  vi.mocked(listAutomations).mockReturnValueOnce(new Promise((resolve) => { arrive = resolve; }));
  vi.mocked(updateAutomation).mockResolvedValue(automation({ enabled: true }));
  renderConsole({ ...sampleData, automations: [automation()] });
  fireEvent.click(screen.getByRole("switch", { name: "Enable Weekly digest" }));
  expect(await screen.findByText("Active")).toBeInTheDocument();
  await act(async () => arrive([automation()]));
  expect(screen.getByText("Active")).toBeInTheDocument();
});

test("a failed run is explained without the provider's raw answer", async () => {
  const raw = 'OpenRouter returned HTTP 400: {"error": {"message": "The model is busy.", "type": "server_error"}}';
  vi.mocked(runAutomation).mockRejectedValue(new Error(raw));
  renderConsole({
    ...sampleData,
    automations: [
      automation({ enabled: true, last_run_status: `failed: ${raw}`, run_history: [{ at: "2026-12-01T09:00:00Z", status: "failed", trigger: "scheduled", detail: raw }] }),
    ],
  });
  fireEvent.click(screen.getByRole("button", { name: /Run now/ }));
  expect(await screen.findByText("Run failed: OpenRouter could not answer: The model is busy.")).toBeInTheDocument();
  expect(screen.getByText("OpenRouter could not answer: The model is busy.", { selector: ".automation-error" })).toBeInTheDocument();
  expect(document.body.textContent).not.toContain("HTTP");
});

test("a failed run shows on its card, and its message is brought into view", async () => {
  const seen: string[] = [];
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
    seen.push(this.textContent ?? "");
  };
  vi.mocked(runAutomation).mockRejectedValue(new Error("The model is busy."));
  renderConsole({ ...sampleData, automations: [automation({ enabled: true })] });
  await act(async () => undefined);
  vi.mocked(listAutomations).mockResolvedValueOnce([automation({ enabled: true, last_run_status: "failed: The model is busy." })]);
  fireEvent.click(screen.getByRole("button", { name: /Run now/ }));
  expect(await screen.findByText("Last run failed")).toBeInTheDocument();
  expect(seen).toEqual(["Run failed: The model is busy."]);
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});
