import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { ChatFolder } from "../lib/api";
import type { FolderEdit } from "../lib/chatFolders";
import type { KnowledgeBase } from "../lib/types";
import { expectDialogKeyboard } from "../test/dialogKeyboard";
import { FolderSettings } from "./FolderSettings";

const folder: ChatFolder = {
  id: "f1", name: "Harborview", created_at: "2026-06-29T00:00:00.000Z",
  instructions: "We act for Harborview.", knowledge_config_ids: ["k1"],
};
const base = (id: string, name: string, over: Partial<KnowledgeBase> = {}) =>
  ({ id, name, enabled: true, document_count: 3, source: "Uploads", ...over }) as KnowledgeBase;
const BASES = [base("k1", "Litigation Playbook"), base("k2", "Policy Library", { document_count: 1 })];

function show(over: Partial<Parameters<typeof FolderSettings>[0]> = {}) {
  const onClose = vi.fn();
  const onSave = vi.fn(async (edit: FolderEdit): Promise<ChatFolder> => ({ ...folder, ...edit.changes }));
  const props = { folder, outer: [], knowledgeBases: BASES, onSave, onClose, ...over };
  const view = render(<FolderSettings {...props} />);
  return { onClose, onSave: props.onSave as typeof onSave, update: (next: Partial<typeof props>) => view.rerender(<FolderSettings {...props} {...next} />) };
}
const dialog = () => screen.getByRole("dialog");
const name = () => screen.getByLabelText<HTMLInputElement>("Folder name");
const notes = () => screen.getByLabelText<HTMLTextAreaElement>("Notes for every chat in this folder");
const pick = (label: RegExp) => screen.getByRole<HTMLInputElement>("checkbox", { name: label });
const write = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const press = async (label: string) => { await act(async () => { fireEvent.click(screen.getByRole("button", { name: label })); }); };
const closing = () => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; };

afterEach(() => vi.restoreAllMocks());

describe("the settings of a folder", () => {
  test("open with what the folder holds", () => {
    show();
    expect(dialog()).toHaveAccessibleName("Settings of Harborview");
    expect(name()).toHaveValue("Harborview");
    expect(notes()).toHaveValue("We act for Harborview.");
    expect(pick(/Litigation Playbook/)).toBeChecked();
    expect(pick(/Policy Library/)).not.toBeChecked();
    expect(screen.getByText("3 files")).toBeInTheDocument();
    expect(screen.getByText("1 file")).toBeInTheDocument();
  });

  test("save only what was changed, and close", async () => {
    const { onSave, onClose } = show();
    write(notes(), "We act for Harborview.\nWrite in plain English. ");
    fireEvent.click(pick(/Policy Library/));
    await press("Save");
    expect(onSave).toHaveBeenCalledWith({
      changes: { instructions: "We act for Harborview.\nWrite in plain English.", knowledge_config_ids: ["k1", "k2"] },
      notesBefore: "We act for Harborview.",
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("can take everything out again", async () => {
    const { onSave } = show();
    write(notes(), "");
    fireEvent.click(pick(/Litigation Playbook/));
    await press("Save");
    expect(onSave.mock.calls[0][0].changes).toEqual({ instructions: "", knowledge_config_ids: [] });
  });

  test("a save with nothing changed only closes", async () => {
    const { onSave, onClose } = show();
    await press("Save");
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("a folder with nothing in it yet, and no knowledge bases to pick", () => {
    show({ folder: { id: "f2", name: "New", created_at: "" }, knowledgeBases: [] });
    expect(notes()).toHaveValue("");
    expect(screen.getByText("There are no knowledge bases yet. You can add one in the Library, under Knowledge.")).toBeInTheDocument();
  });

  test("the folders around it that also count are named", () => {
    const outer = (id: string, called: string, over: Partial<ChatFolder>) => ({ ...folder, instructions: "", knowledge_config_ids: [], id, name: called, ...over });
    const { update } = show({ outer: [outer("a", "Clients", { instructions: "Be brief." }), outer("b", "Shipping", { knowledge_config_ids: ["k2"] }), outer("c", "Plain", {})] });
    expect(screen.getByText("Chats here also use what is set for Clients and Shipping, which this folder is inside.")).toBeInTheDocument();
    update({ outer: [outer("c", "Plain", {})] });
    expect(screen.queryByText(/Chats here also use/)).not.toBeInTheDocument();
  });
});

describe("a knowledge base that cannot be used", () => {
  test("says so, and can still be taken out", async () => {
    const { onSave } = show({
      folder: { ...folder, knowledge_config_ids: ["k1", "gone"] },
      knowledgeBases: [base("k1", "Litigation Playbook", { enabled: false })],
    });
    expect(pick(/Litigation Playbook/)).toHaveAccessibleName("Litigation Playbook Turned off. Chats go on without it until it is turned on again.");
    fireEvent.click(pick(/A knowledge base you can no longer open Chats go on without it\. Untick it to take it out\./));
    await press("Save");
    expect(onSave.mock.calls[0][0].changes).toEqual({ knowledge_config_ids: ["k1"] });
  });

  test("is not offered to a folder that does not have it", () => {
    show({ knowledgeBases: [BASES[0], base("off", "Switched off", { enabled: false })] });
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    expect(screen.queryByText("Switched off")).not.toBeInTheDocument();
  });

  test("one taken out by mistake can be put back before saving", () => {
    show({ folder: { ...folder, knowledge_config_ids: ["gone", "off"] }, knowledgeBases: [base("off", "Switched off", { enabled: false })] });
    for (const label of [/no longer open/, /Switched off/]) {
      fireEvent.click(pick(label));
      expect(pick(label)).not.toBeChecked();
      fireEvent.click(pick(label));
      expect(pick(label)).toBeChecked();
    }
  });
});

describe("words that are not saved", () => {
  const LEAVE = "Leave without saving? The changes you made here will be lost.";

  test("Cancel closes at once when nothing was changed", async () => {
    const { onClose } = show();
    expect(closing()).toBe(false);
    await press("Cancel");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["Cancel", () => fireEvent.click(screen.getByRole("button", { name: "Cancel" }))],
    ["the X", () => fireEvent.click(screen.getByRole("button", { name: "Close folder settings" }))],
    ["Escape", () => fireEvent.keyDown(document.activeElement!, { key: "Escape" })],
    ["a press outside", () => fireEvent.click(document.querySelector(".modal-backdrop")!)],
  ])("%s asks first, and the words stay", async (_way, leave) => {
    const { onClose } = show();
    write(notes(), "New words.");
    leave();
    expect(screen.getByRole("alert")).toHaveTextContent(LEAVE);
    expect(screen.getByRole("button", { name: "Keep writing" })).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
    await press("Keep writing");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(notes()).toHaveValue("New words.");
    expect(notes()).toHaveFocus();
    leave();
    await press("Leave without saving");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("Escape at the question goes back to the words", () => {
    const { onClose } = show();
    write(name(), "Harborview LLC");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(name()).toHaveValue("Harborview LLC");
    expect(onClose).not.toHaveBeenCalled();
  });

  test("the browser asks before the page is closed", () => {
    show();
    write(notes(), "New words.");
    expect(closing()).toBe(true);
    write(notes(), "We act for Harborview.");
    expect(closing()).toBe(false);
  });

  test("notes that changed elsewhere while writing are not passed over", async () => {
    const { onSave, update } = show();
    write(notes(), "First words");
    update({ folder: { ...folder, instructions: "Written elsewhere." } });
    write(notes(), "First words and more");
    await press("Save");
    // Saving compares this with what the folder holds now, and says they differ.
    expect(onSave.mock.calls[0][0].notesBefore).toBe("We act for Harborview.");
  });

  test("changes made in another window show until this one is written in", async () => {
    const { onSave, update } = show();
    const newer = { ...folder, instructions: "Newer notes." };
    update({ folder: newer });
    expect(notes()).toHaveValue("Newer notes.");
    write(notes(), "Newer notes. Mine.");
    write(notes(), "Newer notes. Mine too.");
    update({ folder: { ...folder, instructions: "Newest." } });
    expect(notes()).toHaveValue("Newer notes. Mine too.");
    await press("Save");
    expect(onSave).toHaveBeenCalledWith({ changes: { instructions: "Newer notes. Mine too." }, notesBefore: "Newer notes." });
  });
});

describe("a save that does not go through", () => {
  test("says why and keeps the words", async () => {
    const onSave = vi.fn(async () => { throw new Error("A knowledge base you picked is no longer available."); });
    const { onClose } = show({ onSave });
    write(notes(), "New words.");
    await press("Save");
    expect(screen.getByRole("alert")).toHaveTextContent("A knowledge base you picked is no longer available.");
    expect(notes()).toHaveValue("New words.");
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    write(notes(), "Other words.");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("a reason that is not in words is put in words", async () => {
    show({ onSave: vi.fn(() => Promise.reject("x")) });
    write(notes(), "New words.");
    await press("Save");
    expect(screen.getByRole("alert")).toHaveTextContent("The folder could not be saved. Please try again.");
  });

  test("a folder needs a name, and notes have a limit that is said before it is reached", async () => {
    const { onSave } = show();
    expect(screen.queryByText(/characters/)).not.toBeInTheDocument();
    write(name(), " ");
    await press("Save");
    expect(screen.getByRole("alert")).toHaveTextContent("Write a name for the folder, then save again.");
    write(name(), "Harborview");
    write(notes(), "n".repeat(7000));
    expect(screen.queryByText(/characters/)).not.toBeInTheDocument();
    write(notes(), "n".repeat(7001));
    expect(screen.getByText("7,001 of 8,000 characters used")).toBeInTheDocument();
    write(notes(), "n".repeat(8002));
    await press("Save");
    expect(screen.getByRole("alert")).toHaveTextContent("The notes are 2 characters too long.");
    expect(onSave).not.toHaveBeenCalled();
  });

  test("a second press while saving does nothing, and the form cannot be left half-way", async () => {
    let finish!: (saved: ChatFolder) => void;
    const onSave = vi.fn(() => new Promise<ChatFolder>((resolve) => { finish = resolve; }));
    const { onClose } = show({ onSave });
    write(name(), "Harborview LLC");
    await press("Save");
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await act(async () => { finish({ ...folder, name: "Harborview LLC" }); });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

test("when personal details were hidden, the person sees what is kept before it closes", async () => {
  function Host() {
    const [held, setHeld] = useState(folder);
    const [open, setOpen] = useState(true);
    const save = async (edit: FolderEdit) => {
      const saved = { ...held, ...edit.changes, instructions: "Call [PHONE_1]." };
      setHeld(saved);
      return saved;
    };
    return open ? <FolderSettings folder={held} outer={[]} knowledgeBases={[]} onSave={save} onClose={() => setOpen(false)} /> : <p>closed</p>;
  }
  render(<Host />);
  write(notes(), "Call 415-555-0100.");
  await press("Save");
  expect(screen.getByRole("status")).toHaveTextContent(
    "Saved. Personal details in the notes were hidden, because your organization protects them. This is what is kept.",
  );
  expect(notes()).toHaveValue("Call [PHONE_1].");
  await press("Close");
  expect(screen.getByText("closed")).toBeInTheDocument();
});

test("the keyboard stays in the form and goes back to where it was", async () => {
  function Host() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>Open</button>
        {open && <FolderSettings folder={folder} outer={[]} knowledgeBases={BASES} onSave={vi.fn()} onClose={() => setOpen(false)} />}
      </>
    );
  }
  render(<Host />);
  await expectDialogKeyboard(screen.getByRole("button", { name: "Open" }), "Settings of Harborview");
  await waitFor(() => expect(within(document.body).queryByRole("dialog")).toBeNull());
});
