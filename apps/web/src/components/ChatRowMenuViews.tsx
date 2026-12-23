import { FileText, LetterText, Trash2, X } from "lucide-react";
import { useState } from "react";
import { downloadChatTranscript, type TranscriptFormat } from "../lib/chatTranscript";
import type { ChatThread } from "../lib/types";

const FORMATS = [
  { format: "docx", label: "Word document", icon: FileText },
  { format: "md", label: "Text file (Markdown)", icon: LetterText },
] as const;

/** Saves a chat as a file. The menu closes once it is saved, unless something had to be left out. */
export function DownloadChatView({
  thread,
  userId,
  person,
  assistant,
  onDone,
}: {
  thread: ChatThread;
  userId: string;
  person: string;
  assistant: string;
  onDone: () => void;
}) {
  const [making, setMaking] = useState<TranscriptFormat | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const save = async (format: TranscriptFormat) => {
    setMaking(format);
    setNotes([]);
    try {
      const leftOut = await downloadChatTranscript(thread, format, { userId, person, assistant });
      if (leftOut.length === 0) return onDone();
      setNotes(leftOut);
    } catch {
      setNotes(["The file could not be made. Please try again."]);
    }
    setMaking(null);
  };
  return (
    <>
      <strong>Download as</strong>
      {FORMATS.map(({ format, label, icon: Icon }) => (
        <button key={format} type="button" role="menuitem" disabled={making !== null} onClick={() => void save(format)}>
          <Icon size={14} />
          <span>{making === format ? "Preparing…" : label}</span>
        </button>
      ))}
      {notes.length > 0 && <p role="alert">{notes.join(" ")}</p>}
    </>
  );
}

/** Asks once, then waits: the server can refuse to delete a chat that is on hold. */
export function DeleteChatView({ onDelete, onKeep, onDone }: { onDelete: () => unknown; onKeep: () => void; onDone: () => void }) {
  const [deleting, setDeleting] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const remove = async () => {
    setDeleting(true);
    setRefusal(null);
    try {
      await onDelete();
      onDone();
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : "This chat could not be deleted. Please try again.");
      setDeleting(false);
    }
  };
  return (
    <>
      <strong>Delete this chat?</strong>
      <p>It cannot be brought back.</p>
      <button type="button" role="menuitem" disabled={deleting} onClick={onKeep}>
        <X size={14} />
        <span>Keep this chat</span>
      </button>
      <button type="button" role="menuitem" className="is-danger" disabled={deleting} onClick={() => void remove()}>
        <Trash2 size={14} />
        <span>{deleting ? "Deleting…" : "Delete chat"}</span>
      </button>
      {refusal && <p role="alert">{refusal}</p>}
    </>
  );
}
