import { Clock, Pencil, X } from "lucide-react";
import type { QueuedMessage } from "../lib/composerDrafts";
import type { QueueStatus } from "../lib/useMessageQueue";

function waitingFor(message: QueuedMessage, status: QueueStatus) {
  if (message.paused && status !== "writing") return "Not sent because the previous reply didn't finish.";
  if (message.paused) return "On hold. Choose Send now to send it once this reply finishes.";
  return status === "asking" ? "Waiting for your answer to the question above." : "Waiting for the reply to finish.";
}

function brief(text: string) {
  return text.length > 60 ? `${text.slice(0, 60).trimEnd()}…` : text;
}

/** Messages written while a reply was still being written, above the composer. */
export function QueuedMessages({
  messages,
  status,
  onSendNow,
  onChange,
  onRemove,
}: {
  messages: readonly QueuedMessage[];
  status: QueueStatus;
  onSendNow: (id: string) => void;
  onChange: (message: QueuedMessage) => void;
  onRemove: (message: QueuedMessage) => void;
}) {
  if (messages.length === 0) return null;
  return (
    <ul className="composer-queue" aria-label="Waiting to be sent">
      {messages.map((message) => {
        const files = message.attachments.map((file) => file.name).join(", ");
        const name = brief(message.text || files);
        return (
          <li key={message.id}>
            <Clock size={17} aria-hidden="true" />
            <div className="composer-queue-copy">
              <strong>{message.text || files}</strong>
              {message.text && files && <span>With {files}</span>}
              <span role="status">{waitingFor(message, status)}</span>
            </div>
            <div className="composer-queue-actions">
              {(message.paused || status === "asking") && (
                <button type="button" className="secondary-button compact" onClick={() => onSendNow(message.id)}>
                  Send now
                </button>
              )}
              <button
                type="button"
                className="message-icon-action"
                aria-label={`Change “${name}”`}
                data-tooltip="Move this back to the message box to edit it"
                onClick={() => onChange(message)}
              >
                <Pencil size={16} />
              </button>
              <button
                type="button"
                className="message-icon-action"
                aria-label={`Remove “${name}”`}
                data-tooltip="Remove this message without sending it"
                onClick={() => onRemove(message)}
              >
                <X size={16} />
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
