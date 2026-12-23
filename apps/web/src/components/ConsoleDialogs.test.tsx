import { fireEvent, render, screen } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import { closeButton, expectDialogKeyboard, expectTabStaysIn, openFrom } from "../test/dialogKeyboard";
import type { IssueReportRecord, ModelConfig, RetentionTaggedThread, UserPromptRecord } from "../lib/types";
import { AuditInvestigationDialog } from "./AuditSummaryCard";
import { IssueReportPreview } from "./IssueReportPreview";
import { ModelFilterDialog, type ModelFilterDialogApi } from "./ModelFilterDialog";
import { FeedbackConversationPreview, PromptActivityList, RunConversationPreview } from "./PromptActivityList";
import { RetentionTagsView } from "./RetentionPanel";

/** A button that opens a dialog, as each console does. */
function opened(dialog: (close: () => void) => ReactNode) {
  function Page() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>Open</button>
        {open && dialog(() => setOpen(false))}
        <button type="button">Behind</button>
      </>
    );
  }
  render(<Page />);
  return screen.getByRole("button", { name: "Open" });
}

const prompt = {
  id: "p1", user_id: "u", user_name: "Jane Smith", user_email: "jane@example.com", thread_id: "t1", thread_title: "Lease review",
  model_id: "m", content: "Review this lease.", created_at: "9:04 AM", created_at_iso: "2026-07-01T12:00:00Z",
  response_message_id: "r1", response_content: "See [the statute](https://example.com/statute).",
} as UserPromptRecord;

const filterApi = (): ModelFilterDialogApi => ({
  listFilters: vi.fn(async () => []), createFilter: vi.fn(), updateFilter: vi.fn(), deleteFilter: vi.fn(),
  previewFilter: vi.fn(), setModelFilters: vi.fn(),
});
const model = sampleData.models[0] as ModelConfig;

const dialogs: Array<[string, (close: () => void) => ReactNode]> = [
  ["audit investigation", (close) => (
    <AuditInvestigationDialog
      item={{ group: "g", label: "Admins", value: "9", detail: "people", issue: false, description: "All of them.",
        sections: [{ label: "People", emptyText: "None", items: Array.from({ length: 9 }, (_, i) => ({ label: `P${i}` })) }] }}
      onClose={close}
    />
  )],
  ["issue report", (close) => (
    <IssueReportPreview
      item={{ id: "i", subject: "Broken", body: "It broke", user_name: "Jane" } as IssueReportRecord}
      sentLabel="today" onClose={close}
    />
  )],
  ["feedback conversation", (close) => (
    <FeedbackConversationPreview
      item={{ thread_id: "t1", thread_title: "Lease", message_id: "r1", rating: "positive", user_name: "Jane", model_id: "m" }}
      sentLabel="today" loadThreadRecords={async () => [prompt]} onClose={close}
    />
  )],
  ["run conversation", (close) => (
    <RunConversationPreview
      item={{ threadId: "t1", title: "Run", actorName: "Jane", model: "M", provider: "P", executedAt: "2026-07-01T12:00:00Z" }}
      ranLabel="today" loadThreadRecords={async () => [prompt]} onClose={close}
    />
  )],
  ["content filters", (close) => (
    <ModelFilterDialog model={model} api={filterApi()} onClose={close} onModelUpdated={() => {}} />
  )],
];

test.each(dialogs)("the %s dialog keeps the keyboard and gives it back", async (_name, dialog) => {
  await expectDialogKeyboard(opened(dialog));
});

test.each(dialogs)("the %s dialog starts on its close button", async (_name, dialog) => {
  const shown = await openFrom(opened(dialog));
  expect(closeButton(shown)).toHaveFocus();
});

test("the prompt activity dialog keeps the keyboard and gives it back to its row", async () => {
  render(<PromptActivityList records={[prompt]} ariaLabel="Prompts" formatTimestamp={() => "today"} />);
  await expectDialogKeyboard(screen.getByRole("button", { name: /Lease review/ }));
});

test("the tagged conversation dialog keeps the keyboard and gives it back to its row", async () => {
  const thread = {
    thread_id: "t1", title: "Lease review", owner_user_id: "u", owner_name: "Jane", tags: [], legal_hold: false,
  } as unknown as RetentionTaggedThread;
  render(<RetentionTagsView tagged={[thread]} error={null} busy={false} onRefresh={() => {}} loadThreadRecords={async () => [prompt]} />);
  await expectDialogKeyboard(screen.getByRole("button", { name: /Preview the full conversation/ }));
});

test("Escape in a list of choices closes only the list, and the filter being written stays", async () => {
  const shown = await openFrom(opened(dialogs[4][1]));
  fireEvent.click(await screen.findByRole("button", { name: "New custom filter" }));
  fireEvent.change(screen.getByLabelText("Rule label"), { target: { value: "Codename" } });
  const action = screen.getByLabelText("Rule action");
  action.focus();
  fireEvent.keyDown(action, { key: "Enter" });
  fireEvent.keyDown(action, { key: "Escape" });
  expect(shown).toBeInTheDocument();
  expect(screen.getByLabelText("Rule label")).toHaveValue("Codename");
  expectTabStaysIn(shown);
  // With no list open, Escape goes back to the filters, not out of the dialog.
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(shown).toBeInTheDocument();
  expect(screen.queryByLabelText("Rule label")).not.toBeInTheDocument();
});
