import { X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useModalFocus } from "../lib/useModalFocus";
import "./confirm-dialog.css";

type Work = () => Promise<unknown> | unknown;

export type ConfirmQuestion = {
  /** The question itself, such as "Delete Jane Smith?" */
  title: string;
  /** A few words above the question. */
  kicker?: string;
  /** What is lost, and what is not. */
  children: ReactNode;
  confirmLabel: string;
  busyLabel: string;
  /** The button in full, when its label alone would be unclear out of context. */
  confirmAriaLabel?: string;
  /** Something that cannot be undone asks for this exact name first. */
  typedName?: string;
  /** A gentler choice that is usually the better one. */
  alternative?: { label: string; busyLabel: string; onSelect: Work };
  /** False for a question that deletes nothing. */
  destructive?: boolean;
  /** Does the work. The question closes when it is done, or shows why it was refused. */
  onConfirm: Work;
};

/** `ask` puts a question on screen; render `confirmDialog` once. */
export function useConfirmDialog() {
  const [question, setQuestion] = useState<ConfirmQuestion | null>(null);
  return {
    ask: setQuestion,
    confirmDialog: question && <ConfirmDialog {...question} onClose={() => setQuestion(null)} />,
  };
}

/** The button that asked may be gone with the row it stood in. Its section then
 * takes the keyboard, rather than the top of the page. */
function useFocusSectionWhenOpenerIsGone() {
  const [opener] = useState(() => document.activeElement);
  const [section] = useState(() => opener?.closest<HTMLElement>('[role="tabpanel"]') ?? null);
  useEffect(() => () => {
    if (opener?.isConnected === false) section?.focus({ preventScroll: true });
  }, [opener, section]);
}

type Choice = "confirm" | "alternative";

const focusFirst = (...refs: Array<RefObject<HTMLElement | null>>) => refs.find((ref) => ref.current)?.current?.focus();
const namedExactly = (name: string | undefined, typed: string) => name === undefined || typed.trim() === name;

/** Does the work of one choice. A refusal stays on screen, in words. */
function useChoice(onDone: () => void) {
  const [working, setWorking] = useState<Choice | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  async function run(choice: Choice, work: Work) {
    setWorking(choice);
    setRefusal(null);
    try {
      await work();
      onDone();
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : "That did not work. Please try again.");
      setWorking(null);
    }
  }
  return { working, refusal, run };
}

function TypedNameField({ name, value, fieldRef, disabled, onChange, onEnter }: {
  name: string;
  value: string;
  fieldRef: RefObject<HTMLInputElement | null>;
  disabled: boolean;
  onChange: (value: string) => void;
  onEnter: () => void;
}) {
  return (
    <label className="confirm-dialog-field">
      <span>Type {name} to confirm</span>
      <input
        ref={fieldRef}
        value={value}
        // The label is already an instruction. Without this the tooltip
        // helper repeats it over the field.
        data-tooltip={`Enter "${name}" exactly to enable confirmation`}
        placeholder={name}
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        onChange={(event) => { onChange(event.target.value); }}
        onKeyDown={(event) => { if (event.key === "Enter") onEnter(); }}
      />
    </label>
  );
}

function AlternativeButton({ choice, working, onClick }: {
  choice: NonNullable<ConfirmQuestion["alternative"]>;
  working: Choice | null;
  onClick: () => void;
}) {
  return (
    <button className="secondary-button" type="button" disabled={working !== null} onClick={onClick}>
      {working === "alternative" ? choice.busyLabel : choice.label}
    </button>
  );
}

type ConfirmButtonProps = Pick<ConfirmQuestion, "confirmLabel" | "busyLabel" | "confirmAriaLabel" | "destructive"> & {
  busy: boolean;
  disabled: boolean;
  onClick: () => void;
};

function ConfirmButton({ confirmLabel, busyLabel, confirmAriaLabel, destructive, busy, disabled, onClick }: ConfirmButtonProps) {
  return (
    <button
      className={destructive ? "danger-button" : "primary-button"}
      type="button"
      aria-label={confirmAriaLabel}
      disabled={disabled}
      onClick={onClick}
    >
      {busy ? busyLabel : confirmLabel}
    </button>
  );
}

/** The one question every console asks before something that is hard to take back. */
export function ConfirmDialog({
  title,
  kicker,
  children,
  confirmLabel,
  busyLabel,
  confirmAriaLabel,
  typedName,
  alternative,
  destructive = true,
  onConfirm,
  onClose,
}: ConfirmQuestion & { onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const { working, refusal, run } = useChoice(onClose);
  const titleId = useId();
  const bodyId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const cancel = () => { if (!working) onClose(); };
  useFocusSectionWhenOpenerIsGone();
  useModalFocus(dialogRef, true, cancel);
  // After useModalFocus, which has by then noted where focus must return to.
  // A refusal brings focus back too: the button that had it was switched off.
  useEffect(() => focusFirst(fieldRef, cancelRef), [refusal]);

  const locked = working !== null || !namedExactly(typedName, typed);

  const confirm = () => { if (!locked) void run("confirm", onConfirm); };

  return createPortal(
    <div className="modal-backdrop" role="presentation" onClick={cancel}>
      <section
        ref={dialogRef}
        tabIndex={-1}
        className="modal confirm-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="key-reveal-header">
          <div>
            {kicker && <span className="modal-kicker">{kicker}</span>}
            <h2 id={titleId}>{title}</h2>
            <div id={bodyId} className="confirm-dialog-body">{children}</div>
          </div>
          <button
            className="icon-button"
            type="button"
            aria-label="Close without changing anything"
            data-tooltip="Close without changing anything"
            disabled={working !== null}
            onClick={cancel}
          >
            <X size={17} />
          </button>
        </div>
        {typedName !== undefined && (
          <TypedNameField
            name={typedName}
            value={typed}
            fieldRef={fieldRef}
            disabled={working !== null}
            onChange={setTyped}
            onEnter={confirm}
          />
        )}
        {refusal && <p className="composer-error" role="alert">{refusal}</p>}
        <div className="modal-actions">
          <button ref={cancelRef} className="secondary-button" type="button" disabled={working !== null} onClick={cancel}>
            Cancel
          </button>
          {alternative && (
            <AlternativeButton
              choice={alternative}
              working={working}
              onClick={() => void run("alternative", alternative.onSelect)}
            />
          )}
          <ConfirmButton
            {...{ confirmLabel, busyLabel, confirmAriaLabel, destructive }}
            busy={working === "confirm"}
            disabled={locked}
            onClick={confirm}
          />
        </div>
      </section>
    </div>,
    document.body,
  );
}
