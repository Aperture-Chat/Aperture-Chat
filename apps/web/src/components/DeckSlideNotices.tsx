import { useMemo } from "react";
import { DraftNotice } from "./DraftNotice";
import { slideTooFull } from "../lib/deck/deckContinue";
import { setAsideSummary } from "../lib/deck/deckLayoutChange";
import { DECK_LAYOUT_LABELS, type DeckSlide, type DeckSlideLayout, type DeckTheme } from "../lib/deck/deckModel";

type DeckSlideNoticesProps = {
  slide: DeckSlide;
  theme: DeckTheme;
  /** Moves the words that do not fit to a new slide. */
  onContinue: () => void;
  onLayout: (layout: DeckSlideLayout) => void;
  onDeleteSetAside: () => void;
};

/** What the open slide holds that its reader would not see: more words than
 * fit, or items its layout has no place for. Nothing is ever dropped, so each
 * says what can be done instead. */
export function DeckSlideNotices({ slide, theme, onContinue, onLayout, onDeleteSetAside }: DeckSlideNoticesProps) {
  const full = useMemo(() => slideTooFull(slide, theme), [slide, theme]);
  const aside = setAsideSummary(slide);
  const them = aside?.many ? "them" : "it";
  return (
    <>
      {full && full.region !== "title" && (
        <DraftNotice actions={[{ label: "Continue on a new slide", run: onContinue }]}>
          This slide holds more words than people can read on it. Every word is kept.
        </DraftNotice>
      )}
      {full?.region === "title" && <DraftNotice>This title is longer than its box. Shorten it, or make the box larger.</DraftNotice>}
      {aside && (
        <DraftNotice
          actions={[
            { label: `Go back to ${DECK_LAYOUT_LABELS[aside.layout]}`, run: () => onLayout(aside.layout) },
            { label: `Delete ${them}`, run: onDeleteSetAside },
          ]}
        >
          {aside.held} from this slide {aside.many ? "are" : "is"} kept, but the {DECK_LAYOUT_LABELS[slide.layout]} layout has no place for {them}.
        </DraftNotice>
      )}
    </>
  );
}
