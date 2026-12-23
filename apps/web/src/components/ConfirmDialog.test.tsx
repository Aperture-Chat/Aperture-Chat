import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { ConfirmDialog } from "./ConfirmDialog";

type Overrides = Partial<Parameters<typeof ConfirmDialog>[0]>;

function Harness(overrides: Overrides) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Delete Corporate</button>
      {open && (
        <ConfirmDialog
          title="Delete Corporate?"
          confirmLabel="Delete group"
          busyLabel="Deleting..."
          onConfirm={vi.fn(async () => {})}
          {...overrides}
          onClose={() => setOpen(false)}
        >
          <p>Two people lose the access this group gave them.</p>
        </ConfirmDialog>
      )}
    </>
  );
}

function openDialog(overrides: Overrides = {}) {
  render(<Harness {...overrides} />);
  const trigger = screen.getByRole("button", { name: "Delete Corporate" });
  trigger.focus();
  fireEvent.click(trigger);
  return trigger;
}

test("the question starts on Cancel, says what is lost, and nothing happens until it is confirmed", async () => {
  const onConfirm = vi.fn(async () => {});
  const trigger = openDialog({ onConfirm });
  const dialog = screen.getByRole("dialog", { name: "Delete Corporate?" });
  expect(dialog).toHaveAccessibleDescription("Two people lose the access this group gave them.");
  expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onConfirm).not.toHaveBeenCalled();
  expect(trigger).toHaveFocus();
});

test("Escape cancels and returns to the button that opened it", () => {
  const onConfirm = vi.fn(async () => {});
  const trigger = openDialog({ onConfirm });
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(onConfirm).not.toHaveBeenCalled();
  expect(trigger).toHaveFocus();
});

test("Tab stays inside the question", () => {
  openDialog();
  const confirm = screen.getByRole("button", { name: "Delete group" });
  confirm.focus();
  fireEvent.keyDown(confirm, { key: "Tab" });
  expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
  expect(confirm).not.toHaveFocus();
});

test("confirming closes only once the work is done, and cannot be pressed twice", async () => {
  let finish = () => {};
  const onConfirm = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
  openDialog({ onConfirm, alternative: { label: "Rename instead", busyLabel: "Renaming...", onSelect: vi.fn() } });
  for (const button of screen.getAllByRole("button")) expect(button).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Delete group" }));
  const busy = screen.getByRole("button", { name: "Deleting..." });
  for (const button of within(screen.getByRole("dialog")).getAllByRole("button")) expect(button).toBeDisabled();
  fireEvent.click(busy);
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  finish();
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(onConfirm).toHaveBeenCalledOnce();
});

test("a refusal is shown in the question, which stays open to try again", async () => {
  const onConfirm = vi.fn().mockRejectedValueOnce(new Error("Two of their chats are on a legal hold.")).mockResolvedValue(undefined);
  openDialog({ onConfirm });
  fireEvent.click(screen.getByRole("button", { name: "Delete group" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Two of their chats are on a legal hold.");
  fireEvent.click(screen.getByRole("button", { name: "Delete group" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});

test("a typed name starts in the field and unlocks the button only when it matches", async () => {
  const onConfirm = vi.fn(async () => {});
  const trigger = openDialog({ onConfirm, typedName: "Corporate" });
  const field = screen.getByRole("textbox", { name: "Type Corporate to confirm" });
  expect(field).toHaveFocus();
  expect(screen.getByRole("button", { name: "Delete group" })).toBeDisabled();
  fireEvent.change(field, { target: { value: "corporate" } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(onConfirm).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: "Corporate" } });
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(onConfirm).toHaveBeenCalledOnce());
  await waitFor(() => expect(trigger).toHaveFocus());
});

test("a gentler choice can be offered in place of the permanent one", async () => {
  const onConfirm = vi.fn(async () => {});
  const onSelect = vi.fn(async () => {});
  openDialog({ onConfirm, alternative: { label: "Deactivate instead", busyLabel: "Deactivating...", onSelect } });
  fireEvent.click(screen.getByRole("button", { name: "Deactivate instead" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(onSelect).toHaveBeenCalledOnce();
  expect(onConfirm).not.toHaveBeenCalled();
});
