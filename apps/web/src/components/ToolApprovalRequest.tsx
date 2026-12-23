import { Check, ShieldCheck, X } from "lucide-react";

/** Asks before a message may use connections that need the person's approval.
 * Some run first, others only if the model chooses to, so it promises neither. */
export function ToolApprovalRequest({
  names,
  agentName,
  onApprove,
  onDeny,
}: {
  names: readonly string[];
  agentName: string | null;
  onApprove: () => void;
  onDeny: () => void;
}) {
  const several = names.length > 1;
  const them = several ? "them" : "it";
  return (
    <div className="composer-approval-request" role="status" aria-live="polite">
      <div className="composer-approval-copy">
        <ShieldCheck size={18} />
        <span>
          <strong>{`Allow ${names.join(", ")} for this message?`}</strong>
          <small>
            Aperture may use {them}
            {agentName ? ` through ${agentName}` : ""} while it answers, to look things up or to make a change you asked
            for. {several ? "They are" : "It is"} allowed for this message only.
          </small>
        </span>
      </div>
      <div className="composer-approval-actions">
        <button
          type="button"
          className="composer-approval-deny"
          data-tooltip={`Do not allow ${them}, and keep the message unsent`}
          onClick={onDeny}
        >
          <X size={15} />
          Deny
        </button>
        <button
          type="button"
          className="composer-approval-approve"
          data-tooltip={`Allow ${them} for this message, and send it now`}
          onClick={onApprove}
        >
          <Check size={15} />
          Approve
        </button>
      </div>
    </div>
  );
}
