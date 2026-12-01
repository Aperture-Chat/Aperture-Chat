/** Fills a deck's described, empty picture blocks with freely licensed photos.
 *
 * When a deck request asks for imagery, the writer describes the photo each
 * picture block wants in its alt text. Those descriptions, and nothing else
 * (never a slide's words or the deck's title), are searched on Wikimedia
 * Commons through the API, with Web on only. Each photo is stored inline with
 * its credit in the slide's notes. A block with no usable photo keeps its
 * empty placeholder: no stand-in picture is ever placed.
 */

import type { LicensedPicture } from "../api/assets";
import {
  PICTURE_DESCRIPTION_LIMIT,
  hasPictureWords,
  notePictureSearchFailure,
  photoSearchAllowed,
  pictureSearchNote,
  pictureWebReason,
  pictureWords,
  type PictureSearch,
  type PictureWeb,
} from "../pictureSearch";
import { deckPictureRegions, deckSlidePicture, type SlideDeck } from "./deckModel";
import { withCommonsPhoto } from "./deckPictureCredits";

/** One request fills at most this many pictures. */
const FILL_LIMIT = 6;

export type DescribedPicture = { slideId: string; region: string; description: string };

/** The empty picture blocks that say what they want, in slide order. */
export function describedEmptyPictures(deck: SlideDeck): DescribedPicture[] {
  return deck.slides
    .flatMap((slide) =>
      deckPictureRegions(slide).flatMap((region) => {
        const picture = deckSlidePicture(slide, region);
        if (!picture || picture.src || !hasPictureWords(picture.alt)) return [];
        return [{ slideId: slide.id, region, description: pictureWords(picture.alt, PICTURE_DESCRIPTION_LIMIT) }];
      }),
    )
    .slice(0, FILL_LIMIT);
}

export type DeckPictureFillReport = {
  /** Described pictures the fill set out to place. */
  wanted: number;
  filled: number;
  /** Photos found but left out: the credit or the deck's size limit. */
  skipped: number;
  search: PictureSearch;
};

/** The deck with one photo in a picture block and its credit in the notes,
 * or null when the slide cannot take it. */
function deckWithPhoto(deck: SlideDeck, target: DescribedPicture, photo: LicensedPicture): SlideDeck | null {
  const slide = deck.slides.find((item) => item.id === target.slideId);
  const placed =
    slide &&
    withCommonsPhoto(
      slide,
      target.region,
      { src: photo.data_url, alt: target.description },
      { credit: photo.credit, sourceUrl: photo.source_url },
    );
  return placed ? { ...deck, slides: deck.slides.map((item) => (item.id === target.slideId ? placed : item)) } : null;
}

export async function fillDescribedPictures(
  deck: SlideDeck,
  options: {
    /** Whether photos may be searched for; failed searches are noted on it. */
    search: PictureSearch;
    /** Searches Commons, through the API, for one description. */
    find: (description: string) => Promise<LicensedPicture[]>;
    /** True when a deck is still within its size limit. */
    fits: (deck: SlideDeck) => boolean;
    onSearching?: (description: string) => void;
    onPlaced?: (deck: SlideDeck) => void;
  },
): Promise<{ deck: SlideDeck; report: DeckPictureFillReport }> {
  const { search } = options;
  const targets = describedEmptyPictures(deck);
  const used = new Set<string>();
  const report: DeckPictureFillReport = { wanted: targets.length, filled: 0, skipped: 0, search };
  let working = deck;
  for (const target of targets) {
    // Web off, or the server refused: its answer stands for every picture.
    if (!photoSearchAllowed(search)) break;
    options.onSearching?.(target.description);
    let fresh: LicensedPicture | undefined;
    try {
      fresh = (await options.find(target.description)).find((photo) => !used.has(photo.source_url));
    } catch (error) {
      notePictureSearchFailure(search, error);
    }
    if (!fresh) continue;
    const placed = deckWithPhoto(working, target, fresh);
    if (!placed || !options.fits(placed)) {
      report.skipped += 1;
      continue;
    }
    used.add(fresh.source_url);
    working = placed;
    report.filled += 1;
    options.onPlaced?.(working);
  }
  return { deck: working, report };
}

/** Photos that were found and then left out, and why. */
function leftOutSentence(skipped: number): string {
  if (!skipped) return "";
  return skipped === 1
    ? "1 photo was left out because its credit would not fit the slide's notes or the deck is at its size limit."
    : `${skipped} photos were left out because their credits would not fit the slides' notes or the deck is at its size limit.`;
}

/** How many were filled; or, when none were, whether that is because nothing
 * matched or because what was found, or the search itself, did not go through. */
function fillOutcomeSentence(report: DeckPictureFillReport, pictures: string): string {
  const { wanted, filled, skipped, search } = report;
  if (filled) {
    return `Filled ${filled} of ${wanted} described slide picture${wanted === 1 ? "" : "s"} with freely licensed photos from Wikimedia Commons. Each photo's credit is in its slide's notes.`;
  }
  const emptyStay = wanted === 1 ? "Its placeholder stays empty." : "Their placeholders stay empty.";
  const notPlaced = skipped > 0 || pictureSearchNote(search) !== "";
  return notPlaced
    ? `No photos were placed for ${pictures}. ${emptyStay}`
    : `No freely licensed photos on Wikimedia Commons matched ${pictures}. ${emptyStay}`;
}

/** What the assistant says after a fill, in every outcome; empty only when
 * the deck had no described pictures. */
export function deckPictureFillReply(report: DeckPictureFillReport): string {
  const { wanted, skipped, search } = report;
  if (!wanted) return "";
  const pictures = `the ${wanted} described slide picture${wanted === 1 ? "" : "s"}`;
  if (search.web !== "on") {
    const stay = wanted === 1 ? "keeps its empty placeholder" : "keep their empty placeholders";
    return `${pictureWebReason(search.web)} T${pictures.slice(1)} ${stay}.`;
  }
  return [fillOutcomeSentence(report, pictures), leftOutSentence(skipped), pictureSearchNote(search)]
    .filter(Boolean)
    .join(" ");
}

/** What a deck request will do about pictures once its text lands. The AI
 * image pass needs an image model, and runs when the request asked for
 * imagery or the person keeps images on for new decks. The Commons fill needs
 * imagery asked for and Web on. The artwork step is shown only when one of
 * the two will actually try to make pictures. */
export function deckArtworkPlan(request: {
  wantsImagery: boolean;
  imageModel: boolean;
  /** The toolbar switch that gives every new deck AI images. */
  imagesForNewDecks: boolean;
  revising: boolean;
  web: PictureWeb;
}): { aiPass: boolean; artworkStep: boolean } {
  const aiPass = request.imageModel && (request.wantsImagery || (!request.revising && request.imagesForNewDecks));
  return { aiPass, artworkStep: aiPass || (request.wantsImagery && request.web === "on") };
}
