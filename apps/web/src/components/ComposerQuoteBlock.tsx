import { MessageSquareQuote, X } from "lucide-react";

/** A passage of a reply waiting in the composer to be asked about. */
export function ComposerQuoteBlock({ text, onRemove }: { text: string; onRemove: () => void }) {
  return (
    <span className="attach-chip composer-quote">
      <MessageSquareQuote size={16} aria-hidden="true" />
      <q className="composer-quote-text">{text}</q>
      <button
        type="button"
        className="attach-chip-remove"
        aria-label="Remove the quoted passage"
        data-tooltip="Take this passage out of your message"
        onClick={onRemove}
      >
        <X size={14} />
      </button>
    </span>
  );
}
