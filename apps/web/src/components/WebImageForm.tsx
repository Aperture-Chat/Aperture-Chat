/** Insert › Web image: asks what the picture should show before anything is
 * searched. The words in this field are the only words that leave. */

import type { FormEvent, KeyboardEvent as ReactKeyboardEvent } from "react";
import { X } from "lucide-react";
import {
  PICTURE_SUBJECT_LIMIT,
  pictureFormCanSubmit,
  pictureFormHelp,
  type PictureWeb,
} from "../lib/pictureSearch";

export type WebImageFormState = {
  open: boolean;
  words: string;
  working: boolean;
  /** Why the last search placed nothing. */
  error: string | null;
};

export const CLOSED_WEB_IMAGE_FORM: WebImageFormState = { open: false, words: "", working: false, error: null };

export function WebImageForm({
  form,
  web,
  canIllustrate,
  onWordsChange,
  onSubmit,
  onClose,
}: {
  form: WebImageFormState;
  web: PictureWeb;
  /** An image model can draw the picture when no photo is searched or found. */
  canIllustrate: boolean;
  onWordsChange: (words: string) => void;
  onSubmit: () => void;
  onClose: () => void;
}) {
  const canSubmit = pictureFormCanSubmit({ words: form.words, web, canIllustrate, busy: form.working });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canSubmit) onSubmit();
  }

  function closeOnEscape(event: ReactKeyboardEvent<HTMLFormElement>) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  }

  return (
    <form
      className="inline-ai-popover document-link-popover web-image-form"
      role="dialog"
      aria-label="Web image"
      aria-busy={form.working}
      onSubmit={submit}
      onKeyDown={closeOnEscape}
    >
      <div className="inline-ai-popover-header">
        <strong>Web image</strong>
        <button
          type="button"
          aria-label="Close web image"
          data-tooltip="Close without searching for a picture"
          onClick={onClose}
        >
          <X size={15} />
        </button>
      </div>
      <label>
        <span>What should the picture show?</span>
        <input
          type="text"
          aria-label="What the picture should show"
          aria-describedby="web-image-form-help"
          value={form.words}
          maxLength={PICTURE_SUBJECT_LIMIT}
          placeholder="A lighthouse at dawn"
          disabled={form.working}
          autoFocus
          onChange={(event) => onWordsChange(event.target.value)}
        />
      </label>
      <p id="web-image-form-help">{pictureFormHelp(web, canIllustrate)}</p>
      {form.error && (
        <p className="document-link-error" role="alert">
          {form.error}
        </p>
      )}
      <div className="inline-ai-actions">
        <button type="button" data-tooltip="Close without searching for a picture" onClick={onClose}>
          Cancel
        </button>
        <button
          type="submit"
          data-tooltip="Search for a matching picture and insert it into your document"
          disabled={!canSubmit}
        >
          {form.working ? "Searching…" : "Find picture"}
        </button>
      </div>
    </form>
  );
}
