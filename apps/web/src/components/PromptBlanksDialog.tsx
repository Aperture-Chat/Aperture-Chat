import { X } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { blankLabel, fillPrompt, promptBlanks } from "../lib/promptBlanks";
import { useModalFocus } from "../lib/useModalFocus";
import "./prompt-blanks-dialog.css";

/** Asks for the parts of a saved prompt that change each time, then hands over the finished words. */
export function PromptBlanksDialog({
  name,
  content,
  onUse,
  onClose,
}: {
  name: string;
  content: string;
  onUse: (text: string) => void;
  onClose: () => void;
}) {
  const blanks = useMemo(() => promptBlanks(content), [content]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const dialogRef = useRef<HTMLFormElement>(null);
  const id = useId();
  useModalFocus(dialogRef, true, onClose);
  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <form
        ref={dialogRef}
        className="modal prompt-blanks"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          onUse(fillPrompt(content, answers));
        }}
      >
        <header>
          <div>
            <h2 id={`${id}-title`}>{name}</h2>
            <p>Fill in the details for this request. Any blank fields will stay in brackets so you can edit them later.</p>
          </div>
          <button className="icon-button" type="button" aria-label="Close without adding this prompt" onClick={onClose}><X size={17} /></button>
        </header>
        {blanks.map((blank, index) => (
          <label key={blank} htmlFor={`${id}-${blank}`}>
            {blankLabel(blank)}
            <textarea
              id={`${id}-${blank}`}
              rows={1}
              autoFocus={index === 0}
              value={answers[blank] ?? ""}
              onChange={(event) => {
                const { value } = event.target;
                setAnswers((current) => ({ ...current, [blank]: value }));
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                const next = document.getElementById(`${id}-${blanks[index + 1]}`);
                if (next) next.focus();
                else event.currentTarget.form?.requestSubmit();
              }}
            />
          </label>
        ))}
        <div className="modal-actions">
          <button className="secondary-button" type="button" onClick={onClose}>Cancel</button>
          <button className="primary-button" type="submit">Add to message</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
