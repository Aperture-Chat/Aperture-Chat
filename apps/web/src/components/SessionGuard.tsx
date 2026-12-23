import { LockKeyhole } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { onSessionTrouble, sessionHasEnded, type SessionTrouble } from "../lib/api/http";
import { useModalFocus } from "../lib/useModalFocus";
import "./confirm-dialog.css";

const WORDS: Record<SessionTrouble, { title: string; what: string }> = {
  "signed-out": {
    title: "Please sign in again",
    what: "You have been signed out. This happens after some time away, or when an administrator changes your account.",
  },
  "password-change": {
    title: "Choose your own password",
    what: "You are signed in with a temporary password. Sign in with it once more, and you will be asked to choose your own.",
  },
};

/**
 * Watches a signed-in workspace for the moment the server stops accepting it,
 * and then says so once, over the page as it was. A 401 alone does not mean
 * that: a wrong current password answers 401 too, so the server is asked.
 */
export function SessionGuard({ userId, onSignIn }: { userId: string; onSignIn: () => void }) {
  const [trouble, setTrouble] = useState<SessionTrouble | null>(null);
  const told = trouble !== null;
  useEffect(() => {
    if (told) return;
    let watching = true;
    let checking = false;
    const settle = (found: SessionTrouble) => {
      if (!watching) return;
      watching = false;
      setTrouble(found);
    };
    const stop = onSessionTrouble((found) => {
      if (found === "password-change") return settle(found);
      if (checking || !watching) return;
      checking = true;
      void sessionHasEnded(userId).then((ended) => {
        checking = false;
        if (ended) settle(found);
      });
    });
    return () => {
      watching = false;
      stop();
    };
  }, [told, userId]);
  // Signing in may first ask about unsaved edits. This steps aside for that
  // question, and comes back with the next refusal if they choose to stay.
  const signIn = () => {
    setTrouble(null);
    onSignIn();
  };
  return trouble && <SessionEndedDialog trouble={trouble} onSignIn={signIn} />;
}

function SessionEndedDialog({ trouble, onSignIn }: { trouble: SessionTrouble; onSignIn: () => void }) {
  const titleId = useId();
  const bodyId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  // Nothing on the page behind can work until they sign in, so Escape does not close it.
  useModalFocus(dialogRef, true, () => {});
  const { title, what } = WORDS[trouble];
  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <section
        ref={dialogRef}
        tabIndex={-1}
        className="modal confirm-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
      >
        <h2 id={titleId}>{title}</h2>
        <div id={bodyId} className="confirm-dialog-body">
          <p>{what}</p>
          <p>
            You'll return right to this page. Anything you were writing stays saved on this device — unsent chat
            messages stay where you left them, and draft changes reopen automatically or stay in Document history.
          </p>
        </div>
        <div className="modal-actions">
          <button className="primary-button" type="button" onClick={onSignIn}>
            <LockKeyhole size={15} /> Sign in
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
