/** Credits for freely licensed photos on slides.
 *
 * A photo from Wikimedia Commons must be credited. A slide has no caption
 * that is safe to overwrite, so the credit goes in the slide's speaker notes:
 * one line per picture block, kept in step with the block. Placing a photo
 * writes the block's line, another picture or none takes it away, and a line
 * never outlives its photo.
 */

import {
  MAX_DECK_TEXT_CHARS,
  deckPictureRegions,
  deckSlidePicture,
  withDeckSlidePicture,
  type DeckImageRef,
  type DeckSlide,
} from "./deckModel";

/** What a Commons photo must be credited with: its artist, licence and
 * source in one phrase, and the address of its page on Commons. */
export type PhotoCredit = { credit: string; sourceUrl: string };

/** What a picture block is called in its credit line, so two blocks on one
 * slide each keep their own. */
export function deckPictureBlockName(region: string): string {
  return region === "image" ? "Slide picture" : `Picture ${region.slice(region.indexOf("-") + 1)}`;
}

function creditStart(region: string): string {
  return `Photo credit (${deckPictureBlockName(region)}): `;
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function creditLine(region: string, photo: PhotoCredit): string {
  return `${creditStart(region)}${oneLine(photo.credit)} · ${oneLine(photo.sourceUrl)}`;
}

/** Notes without the lines `isCredit` picks out. Each goes with the blank
 * line that set it apart; everything else is left exactly as written. */
function notesWithoutLines(notes: string, isCredit: (line: string) => boolean): string {
  const kept: string[] = [];
  for (const line of notes.split("\n")) {
    if (!isCredit(line)) kept.push(line);
    else if (kept.length && kept[kept.length - 1] === "") kept.pop();
  }
  return kept.join("\n");
}

function notesWithoutCredit(notes: string, region: string): string {
  const start = creditStart(region);
  return notesWithoutLines(notes, (line) => line.startsWith(start));
}

/** The slide with a Commons photo in one picture block and that block's
 * credit in the notes. Null when the photo cannot be placed: the slide has
 * no such block, or the credit would not fit the notes. */
export function withCommonsPhoto(
  slide: DeckSlide,
  region: string,
  image: DeckImageRef,
  photo: PhotoCredit,
): DeckSlide | null {
  if (!deckSlidePicture(slide, region)) return null;
  const own = notesWithoutCredit(slide.notes, region).trimEnd();
  const notes = `${own}${own ? "\n\n" : ""}${creditLine(region, photo)}`;
  if (notes.length > MAX_DECK_TEXT_CHARS) return null;
  return { ...withDeckSlidePicture(slide, image, region), notes } as DeckSlide;
}

/** The slide with a picture that carries no Commons credit in one block (an
 * upload, an AI picture, or none at all): the block's credit line goes. */
export function withUncreditedPicture(slide: DeckSlide, region: string, image: DeckImageRef): DeckSlide {
  if (!deckSlidePicture(slide, region)) return slide;
  return { ...withDeckSlidePicture(slide, image, region), notes: notesWithoutCredit(slide.notes, region) } as DeckSlide;
}

const CREDIT_LINE = /^Photo credit \((Slide picture|Picture [a-z0-9]{1,12})\): /;

/** The slide without credit lines for picture blocks that no longer hold a
 * picture (a deleted block). A photo set aside by a layout with no picture
 * keeps its credit, since it may be put back. Unchanged when every credited
 * photo is still there. */
export function withoutStalePictureCredits(slide: DeckSlide): DeckSlide {
  const shown = new Set(
    deckPictureRegions(slide)
      .filter((region) => deckSlidePicture(slide, region)?.src)
      .map(deckPictureBlockName),
  );
  if (slide.setAside?.image) shown.add(deckPictureBlockName("image"));
  const notes = notesWithoutLines(slide.notes, (line) => {
    const name = CREDIT_LINE.exec(line)?.[1];
    return name !== undefined && !shown.has(name);
  });
  return notes === slide.notes ? slide : ({ ...slide, notes } as DeckSlide);
}
