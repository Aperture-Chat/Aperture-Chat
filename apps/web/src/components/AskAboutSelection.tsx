import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { MessageSquareQuote } from "lucide-react";
import { selectedPassage, type ReplyPassage } from "../lib/replySelection";
import { placeSelectionToolbar } from "../lib/selectionToolbarPlacement";
import { useEventCallback } from "../lib/useEventCallback";

/** The room the app header and the composer keep at the edges of the window. */
const EDGE = 64;

/** The passage selected in the replies under `rootRef`, once the person has
 * finished selecting it. It follows the page as it scrolls. */
function useReplyPassage(rootRef: RefObject<HTMLElement | null>) {
  const [passage, setPassage] = useState<ReplyPassage | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  useSelectionReader((pressing) => {
    if (pressing || !rootRef.current) return setPassage(null);
    const next = selectedPassage(rootRef.current, document.getSelection());
    setPassage(next);
    if (!next) setDismissed(null);
  });

  return {
    passage: offered(passage, dismissed),
    /** Puts the button away while the same words stay selected. */
    dismiss: () => setDismissed(passage?.text ?? null),
    /** The passage has been used: its words are let go. */
    release: () => {
      document.getSelection()?.removeAllRanges();
      setPassage(null);
    },
  };
}

/** The passage the button is for, unless it was put away or is out of sight. */
function offered(passage: ReplyPassage | null, dismissed: string | null) {
  if (!passage || passage.text === dismissed) return null;
  return passage.rect.bottom >= 0 && passage.rect.top <= window.innerHeight ? passage : null;
}

/** Calls `onChange` once a frame at most, whenever the selection or its place
 * on the page may have changed, and says whether a finger or button is down. */
function useSelectionReader(onChange: (pressing: boolean) => void) {
  const read = useEventCallback(onChange);
  useEffect(() => {
    let frame = 0;
    let pressing = false;
    const readNow = () => {
      frame = 0;
      read(pressing);
    };
    const readSoon = () => { frame ||= window.requestAnimationFrame(readNow); };
    const press = () => { pressing = true; };
    const release = () => { pressing = false; readSoon(); };
    document.addEventListener("selectionchange", readSoon);
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("pointerup", release, true);
    document.addEventListener("pointercancel", release, true);
    window.addEventListener("scroll", readSoon, true);
    window.addEventListener("resize", readSoon);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("selectionchange", readSoon);
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("pointerup", release, true);
      document.removeEventListener("pointercancel", release, true);
      window.removeEventListener("scroll", readSoon, true);
      window.removeEventListener("resize", readSoon);
    };
  }, [read]);
}

function placeButton(rect: ReplyPassage["rect"], button: HTMLElement) {
  const viewport = { width: window.innerWidth, height: window.visualViewport?.height || window.innerHeight };
  const touch = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  const size = { width: button.offsetWidth, height: button.offsetHeight };
  const { top, left } = placeSelectionToolbar(rect, size, viewport, touch);
  // A passage longer than the window keeps its button in sight.
  return { left, top: Math.max(EDGE, Math.min(top, viewport.height - size.height - EDGE)) };
}

function canJumpToAskButton(root: HTMLElement | null): boolean {
  if (document.querySelector('[aria-modal="true"]')) return false;
  const active = document.activeElement;
  return active === document.body || (active instanceof Node && Boolean(root?.contains(active)));
}

/** The button is far from the words in the page, so Tab goes straight to it once. */
function useAskKeys(
  isOpen: boolean,
  rootRef: RefObject<HTMLElement | null>,
  buttonRef: RefObject<HTMLButtonElement | null>,
  dismiss: () => void,
) {
  const visitedRef = useRef(false);
  useEffect(() => {
    if (!isOpen) visitedRef.current = false;
  }, [isOpen]);
  const onKey = useEventCallback((event: KeyboardEvent) => {
    if (event.key === "Escape") dismiss();
    if (event.key !== "Tab" || event.shiftKey) return;
    if (document.activeElement === buttonRef.current) {
      visitedRef.current = true;
      return;
    }
    if (visitedRef.current || !canJumpToAskButton(rootRef.current)) return;
    visitedRef.current = true;
    event.preventDefault();
    buttonRef.current?.focus({ preventScroll: true });
  });
  useEffect(() => {
    if (!isOpen) return undefined;
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [isOpen, onKey]);
}

/** Offers "Ask about this" beside a passage selected in a reply. It never
 * takes the focus or the selection by itself, so copying works as ever. */
export function AskAboutSelection({ rootRef, onAsk }: { rootRef: RefObject<HTMLElement | null>; onAsk: (text: string) => void }) {
  const { passage, dismiss, release } = useReplyPassage(rootRef);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const [position, setPosition] = useState({ top: EDGE, left: 24 });

  useLayoutEffect(() => {
    if (passage && buttonRef.current) setPosition(placeButton(passage.rect, buttonRef.current));
  }, [passage]);

  useAskKeys(passage !== null, rootRef, buttonRef, dismiss);

  if (!passage) return null;
  return createPortal(
    <div
      className="document-selection-toolbar chat-ask-toolbar"
      style={position}
      onMouseDown={(event) => event.preventDefault()}
    >
      <button
        ref={buttonRef}
        type="button"
        className="document-selection-ai"
        data-tooltip="Put this passage in your message and ask about it"
        onClick={() => {
          release();
          onAsk(passage.text);
        }}
      >
        <MessageSquareQuote size={16} aria-hidden="true" />
        Ask about this
      </button>
    </div>,
    document.body,
  );
}
