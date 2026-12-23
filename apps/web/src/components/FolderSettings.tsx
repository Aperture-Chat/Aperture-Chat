import { Check, Folder, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { ChatFolder } from "../lib/api";
import type { FolderEdit } from "../lib/chatFolders";
import { changedSettings, hasNotes, settingsOf, settingsProblem, MAX_FOLDER_NOTES, type FolderSettingsValues } from "../lib/folderSettings";
import type { KnowledgeBase } from "../lib/types";
import { useModalFocus } from "../lib/useModalFocus";
import "./folder-settings.css";

/** The count of characters is shown once this many are used. */
const NOTES_NEARLY_FULL = 7000;

type Edits = Partial<FolderSettingsValues> & { notesBefore?: string };

/** What the person changed, over what the folder holds. A part they have not
 * touched keeps following the folder, which another window may change. */
function useFolderForm(folder: ChatFolder) {
  const [{ notesBefore, ...edited }, setEdits] = useState<Edits>({});
  const values = { ...settingsOf(folder), ...edited };
  const changes = changedSettings(folder, values);
  return {
    values,
    changes,
    notesBefore,
    unsaved: Object.keys(changes).length > 0,
    edit: (next: Partial<FolderSettingsValues>) => setEdits((current) => ({ ...current, ...next })),
    writeNotes: (instructions: string) =>
      setEdits((current) => ({ ...current, instructions, notesBefore: current.notesBefore ?? folder.instructions ?? "" })),
    startOver: () => setEdits({}),
  };
}

type FolderForm = ReturnType<typeof useFolderForm>;

function useFolderSave(form: FolderForm, onSave: (edit: FolderEdit) => Promise<ChatFolder>, onClose: () => void) {
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** The notes were kept, but not as they were typed. */
  const [hidden, setHidden] = useState(false);

  async function send() {
    const { changes, notesBefore } = form;
    setSaving(true);
    try {
      const saved = await onSave({ changes, notesBefore });
      if (changes.instructions === undefined || saved.instructions === changes.instructions) return onClose();
      form.startOver();
      setHidden(true);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Couldn't save folder settings. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  function save() {
    if (!form.unsaved) return onClose();
    const stops = settingsProblem(form.values);
    setProblem(stops);
    if (!stops) void send();
  }

  return { saving, problem, hidden, save, clear: () => { setProblem(null); setHidden(false); } };
}

/** The browser's own question, for a tab that is closed with unsaved words. */
function useAskBeforeUnload(unsaved: boolean) {
  useEffect(() => {
    if (!unsaved) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [unsaved]);
}

type Choice = { id: string; label: string; detail: string };

const OFF = "Turned off. Chats won't use this until it's enabled again.";
const files = (count: number) => `${count.toLocaleString()} ${count === 1 ? "file" : "files"}`;

/** Every knowledge base there is to pick, and those the folder already names
 * that are turned off or no longer open to the person, to be taken out. */
function knowledgeChoices(knowledgeBases: KnowledgeBase[], held: string[]): Choice[] {
  const known = new Set(knowledgeBases.map((base) => base.id));
  return [
    ...knowledgeBases.filter((base) => base.enabled || held.includes(base.id)).map((base) => ({ id: base.id, label: base.name, detail: base.enabled ? files(base.document_count) : OFF })),
    ...[...new Set(held)].filter((id) => !known.has(id)).map((id) => ({
      id,
      label: "Unavailable knowledge base",
      detail: "You no longer have access to this knowledge base. Uncheck it to remove it.",
    })),
  ];
}

function KnowledgeChoices({ choices, picked, onChange }: { choices: Choice[]; picked: string[]; onChange: (ids: string[]) => void }) {
  return (
    <fieldset className="agent-selection-group folder-settings-knowledge">
      <legend>Knowledge bases for every chat in this folder</legend>
      <p className="folder-settings-hint">The assistant will search the selected knowledge bases for every message in this folder.</p>
      {choices.length === 0 && <p className="folder-settings-hint">There are no knowledge bases yet. You can add one in the Library, under Knowledge.</p>}
      <div className="agent-choice-grid">
        {choices.map(({ id, label, detail }) => (
          <label key={id}>
            <input
              type="checkbox"
              checked={picked.includes(id)}
              onChange={(event) => onChange(event.target.checked ? [...picked, id] : picked.filter((item) => item !== id))}
            />
            <span><strong>{label}</strong> <small>{detail}</small></span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function NotesField({ value, fieldRef, onChange }: { value: string; fieldRef: RefObject<HTMLTextAreaElement | null>; onChange: (value: string) => void }) {
  const id = useId();
  return (
    <div className="folder-settings-field">
      <label htmlFor={id}>Notes for every chat in this folder</label>
      <p id={`${id}-hint`} className="folder-settings-hint">
        Tell the assistant what to keep in mind for chats in this folder. For example: “We represent the buyer. Keep answers to one page.”
      </p>
      <textarea id={id} ref={fieldRef} rows={7} value={value} aria-describedby={`${id}-hint`} onChange={(event) => onChange(event.target.value)} />
      {value.length > NOTES_NEARLY_FULL && (
        <p className="folder-settings-hint">{value.length.toLocaleString()} of {MAX_FOLDER_NOTES.toLocaleString()} characters used</p>
      )}
    </div>
  );
}

const inWords = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** The folders this one is inside count too, so the form says which do. */
function OuterFolders({ folders }: { folders: ChatFolder[] }) {
  const giving = folders.filter((folder) => hasNotes(folder) || folder.knowledge_config_ids?.length);
  if (giving.length === 0) return null;
  return (
    <p className="folder-settings-hint">
      Chats here also use the settings from parent {giving.length === 1 ? "folder" : "folders"} {inWords(giving.map((folder) => folder.name))}.
    </p>
  );
}

function LeaveQuestion({ onKeep, onLeave }: { onKeep: () => void; onLeave: () => void }) {
  const keepRef = useRef<HTMLButtonElement>(null);
  useEffect(() => keepRef.current?.focus(), []);
  return (
    <>
      <p className="folder-settings-message" role="alert">Leave without saving? The changes you made here will be lost.</p>
      <button ref={keepRef} type="button" className="secondary-button" onClick={onKeep}>Keep writing</button>
      <button type="button" className="danger-button" onClick={onLeave}>Leave without saving</button>
    </>
  );
}

function SaveActions({ problem, hidden, saving, onSave, onCancel }: {
  problem: string | null;
  hidden: boolean;
  saving: boolean;
  onSave: () => void;
  onCancel: () => void;
}) {
  if (hidden) {
    return (
      <>
        <p className="folder-settings-message" role="status">
          Saved. Personal details in your notes were concealed under your organization's privacy policy. Review the saved version above.
        </p>
        <button type="button" className="primary-button" onClick={onCancel}>Close</button>
      </>
    );
  }
  return (
    <>
      {problem && <p className="folder-settings-message is-problem" role="alert">{problem}</p>}
      <button type="button" className="secondary-button" disabled={saving} onClick={onCancel}>Cancel</button>
      <button type="button" className="primary-button" disabled={saving} onClick={onSave}>
        <Check size={16} /> {saving ? "Saving…" : "Save"}
      </button>
    </>
  );
}

/** What every chat in one folder goes by: its name, the person's standing
 * notes, and the knowledge bases to look in. */
export function FolderSettings({ folder, outer, knowledgeBases, onSave, onClose }: {
  folder: ChatFolder;
  /** The folders this one is inside, outermost first. */
  outer: ChatFolder[];
  knowledgeBases: KnowledgeBase[];
  /** Saves the changes, or throws what stopped it, in words. */
  onSave: (edit: FolderEdit) => Promise<ChatFolder>;
  onClose: () => void;
}) {
  const form = useFolderForm(folder);
  const { saving, problem, hidden, save, clear } = useFolderSave(form, onSave, onClose);
  const [leaving, setLeaving] = useState(false);
  const dialogRef = useRef<HTMLElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);
  const lastField = useRef<HTMLElement | null>(null);
  const [heldAtFirst] = useState(folder.knowledge_config_ids ?? []);
  const titleId = useId();
  useAskBeforeUnload(form.unsaved);

  const keepWriting = () => {
    setLeaving(false);
    (lastField.current ?? notesRef.current)?.focus();
  };
  const leave = () => {
    if (saving) return;
    if (leaving) keepWriting();
    else if (form.unsaved) setLeaving(true);
    else onClose();
  };
  useModalFocus(dialogRef, true, leave);

  return createPortal(
    <div className="modal-backdrop" role="presentation" onClick={leave}>
      <section
        ref={dialogRef}
        className="modal folder-settings"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <span className="modal-icon"><Folder size={20} /></span>
          <div>
            <h2 id={titleId}>{folder.name} settings</h2>
            <p>These settings apply to every chat in this folder, starting with the next message.</p>
          </div>
          <button type="button" className="icon-button" aria-label="Close folder settings" disabled={saving} onClick={leave}>
            <X size={17} />
          </button>
        </div>
        <div className="folder-settings-body" onFocus={(event) => { lastField.current = event.target; }} onChange={clear}>
          <label className="folder-settings-field">
            <span>Folder name</span>
            <input value={form.values.name} maxLength={160} onChange={(event) => form.edit({ name: event.target.value })} />
          </label>
          <NotesField value={form.values.instructions} fieldRef={notesRef} onChange={form.writeNotes} />
          <KnowledgeChoices
            choices={knowledgeChoices(knowledgeBases, [...heldAtFirst, ...form.values.knowledge_config_ids])}
            picked={form.values.knowledge_config_ids}
            onChange={(knowledge_config_ids) => form.edit({ knowledge_config_ids })}
          />
          <OuterFolders folders={outer} />
        </div>
        <div className="folder-settings-actions">
          {leaving
            ? <LeaveQuestion onKeep={keepWriting} onLeave={onClose} />
            : <SaveActions {...{ problem, hidden, saving }} onSave={save} onCancel={leave} />}
        </div>
      </section>
    </div>,
    document.body,
  );
}
