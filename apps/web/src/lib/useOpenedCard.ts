import { useEffect, useRef, useState, type RefObject } from "react";

const HIGHLIGHT_MS = 2600;

type OpenedCard = {
  /** The link names something that is not in the list. */
  missing: boolean;
  /** The card to pick out for a moment, or null. */
  highlightedId: string | null;
  /** A ref for the linked card; undefined for every other card. */
  cardRef: (id: string) => RefObject<HTMLElement | null> | undefined;
};

/**
 * Brings the card a link names into view: clears whatever hides it, scrolls to
 * it, gives it focus, and picks it out for a moment. Each link is followed once,
 * so a later search, edit, or refresh is not undone, and an item the person then
 * deletes is not reported as missing.
 */
export function useOpenedCard(linkedId: string | undefined, listed: boolean, showAll: () => void): OpenedCard {
  const [followedId, setFollowedId] = useState<string | null>(null);
  const card = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!linkedId) setFollowedId(null);
    if (!linkedId || !listed || followedId === linkedId) return;
    showAll();
    setFollowedId(linkedId);
  }, [followedId, linkedId, listed, showAll]);

  return {
    missing: Boolean(linkedId) && !listed && followedId !== linkedId,
    highlightedId: useBriefHighlight(followedId, card),
    cardRef: (id) => (id === followedId ? card : undefined),
  };
}

/** The card is drawn by now: whatever hid it was cleared in the same update. */
function useBriefHighlight(id: string | null, card: RefObject<HTMLElement | null>): string | null {
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  useEffect(() => {
    if (!id || !card.current) return;
    bringIntoView(card.current);
    setHighlightedId(id);
    const timer = window.setTimeout(() => setHighlightedId(null), HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [card, id]);
  return highlightedId;
}

function bringIntoView(card: HTMLElement) {
  card.focus({ preventScroll: true });
  card.scrollIntoView?.({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
