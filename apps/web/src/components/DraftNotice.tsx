import type { ReactNode } from "react";
import { TriangleAlert, X } from "lucide-react";

type DraftNoticeProps = {
  children: ReactNode;
  /** What can be done about it, as ordinary buttons. */
  actions?: { label: string; run: () => void }[];
  onDismiss?: () => void;
  /** Read out as it appears: something just went wrong. */
  announced?: boolean;
};

/** A message that stays in the Drafts editor until it is read: something that
 * did not work, or words that are kept but not shown. */
export function DraftNotice({ children, actions = [], onDismiss, announced }: DraftNoticeProps) {
  return (
    <div className="draft-notice" role="note">
      <TriangleAlert size={18} aria-hidden="true" />
      <p role={announced ? "alert" : undefined}>{children}</p>
      {actions.length > 0 && (
        <span className="draft-notice-actions">
          {actions.map((action) => (
            <button key={action.label} type="button" onClick={action.run}>
              {action.label}
            </button>
          ))}
        </span>
      )}
      {onDismiss && (
        <button type="button" className="draft-notice-close" aria-label="Close this message" onClick={onDismiss}>
          <X size={16} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
