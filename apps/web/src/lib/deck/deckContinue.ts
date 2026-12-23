/** "Continue on a new slide": when a slide holds more than fits, the words
 * that do not fit move to a slide of their own right after it. Nothing is cut
 * and nothing is said twice. Measured the way the stage and PowerPoint lay the
 * text out (deckLayoutCheck). */

import { auditDeckLayout, type DeckFitIssue } from "./deckLayoutCheck";
import {
  deckRunsText,
  deckSlideRegionContent,
  isDeckBulletList,
  withDeckAddedContent,
  deckAddedKind,
  type DeckBullet,
  type DeckRichText,
  type DeckSlide,
  type DeckTheme,
} from "./deckModel";
import type { DeckTextMeasure } from "./deckTextFit";

type Content = DeckRichText | DeckBullet[];
type Split = { stays: Content; moves: Content };

const CONTINUED = " (cont.)";

/** The box that holds more than fits, or null. A list or a text comes before
 * a title, because its words can go on to another slide. */
export function slideTooFull(slide: DeckSlide, theme: DeckTheme, measure?: DeckTextMeasure): DeckFitIssue | null {
  const full = fullRegions(slide, theme, measure);
  return full.find((issue) => issue.region !== "title") ?? full[0] ?? null;
}

function fullRegions(slide: DeckSlide, theme: DeckTheme, measure?: DeckTextMeasure): DeckFitIssue[] {
  return auditDeckLayout({ slides: [slide], theme }, { measure }).filter((issue) => issue.problem !== "broken-word");
}

function withRegion(slide: DeckSlide, region: string, content: Content): DeckSlide {
  if (deckAddedKind(region)) return withDeckAddedContent(slide, region, content);
  return { ...slide, [region]: content } as DeckSlide;
}

/** The most of `count` that fits, by halving: less text never needs more room. */
function most(count: number, fits: (amount: number) => boolean): number {
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(middle)) low = middle;
    else high = middle - 1;
  }
  return low;
}

function runsBetween(runs: DeckRichText, from: number, to: number): DeckRichText {
  let start = 0;
  return runs.flatMap((run) => {
    const text = run.text.slice(Math.max(0, from - start), Math.max(0, to - start));
    start += run.text.length;
    return text ? [{ ...run, text }] : [];
  });
}

/** Divides text after the last whole line that fits, else after the last
 * whole word. The space at the division goes with neither half. */
function splitText(runs: DeckRichText, fits: (runs: DeckRichText) => boolean): { stays: DeckRichText; moves: DeckRichText } | null {
  const text = deckRunsText(runs);
  for (const gap of [/\n+/g, /\s+/g]) {
    const gaps = [...text.matchAll(gap)].filter((match) => match.index > 0 && match.index + match[0].length < text.length);
    const fitting = most(gaps.length, (amount) => fits(runsBetween(runs, 0, gaps[amount - 1]!.index)));
    if (fitting === 0) continue;
    const at = gaps[fitting - 1]!;
    return { stays: runsBetween(runs, 0, at.index), moves: runsBetween(runs, at.index + at[0].length, text.length) };
  }
  return null;
}

/** Divides a list after the last whole bullet that fits; one bullet that is
 * too long by itself is divided between words. */
function splitList(bullets: DeckBullet[], fits: (bullets: DeckBullet[]) => boolean): Split | null {
  const whole = most(bullets.length, (amount) => fits(bullets.slice(0, amount)));
  if (whole > 0) return { stays: bullets.slice(0, whole), moves: bullets.slice(whole) };
  const [first, ...rest] = bullets;
  const split = first ? splitText(first.runs, (runs) => fits([{ ...first, runs }])) : null;
  if (!first || !split) return null;
  return { stays: [{ ...first, runs: split.stays }], moves: [{ ...first, runs: split.moves }, ...rest] };
}

function splitRegion(slide: DeckSlide, region: string, theme: DeckTheme, measure?: DeckTextMeasure): Split | null {
  const content = deckSlideRegionContent(slide, region);
  if (!content?.length) return null;
  const fits = (part: Content) =>
    !fullRegions(withRegion(slide, region, part), theme, measure).some((issue) => issue.region === region);
  return isDeckBulletList(content) ? splitList(content, fits) : splitText(content, fits);
}

function continuedTitle(slide: DeckSlide): DeckRichText {
  if (slide.layout === "quote") return [];
  const title = deckRunsText(slide.title);
  return !title.trim() || title.endsWith(CONTINUED) ? slide.title : [...slide.title, { text: CONTINUED }];
}

/** The new slide's layout and words. Prose keeps its layout; a caption, a
 * subtitle, or an added text box goes on as plain text under the title. */
function continuedWords(slide: DeckSlide, region: string, moves: Content): object {
  const title = continuedTitle(slide);
  if (isDeckBulletList(moves)) return { layout: "title-bullets", title, bullets: moves };
  if (slide.layout === "quote" && region === "quote") return { layout: "quote", quote: moves, attribution: slide.attribution };
  if (slide.layout === "closing" && region === "body") return { layout: "closing", title, body: moves };
  return { layout: "statement", title, body: moves };
}

/** Both columns go on together, so what stood side by side still does. */
function continuedColumns(slide: Extract<DeckSlide, { layout: "two-column" }>, theme: DeckTheme, measure?: DeckTextMeasure) {
  const full = new Set(fullRegions(slide, theme, measure).map((issue) => issue.region));
  const split = (region: "left" | "right") => (full.has(region) ? splitRegion(slide, region, theme, measure) : null);
  const [left, right] = [split("left"), split("right")];
  if (!left || !right) return null;
  return {
    slide: { ...slide, left: left.stays, right: right.stays } as DeckSlide,
    words: { layout: "two-column", title: continuedTitle(slide), left: left.moves, right: right.moves },
  };
}

function continuedSlide(slide: DeckSlide, theme: DeckTheme, measure?: DeckTextMeasure): { slide: DeckSlide; words: object } | null {
  const region = slideTooFull(slide, theme, measure)?.region;
  if (!region || region === "title") return null;
  const columns = slide.layout === "two-column" && !deckAddedKind(region) ? continuedColumns(slide, theme, measure) : null;
  if (columns) return columns;
  const split = splitRegion(slide, region, theme, measure);
  return split && { slide: withRegion(slide, region, split.stays), words: continuedWords(slide, region, split.moves) };
}

/** The slide with what fits, and a new one after it with the rest; null when
 * the slide has room, or when only its title is too long. */
export function continueOnNewSlide(
  slide: DeckSlide,
  theme: DeckTheme,
  newId: string,
  measure?: DeckTextMeasure,
): { slide: DeckSlide; next: DeckSlide } | null {
  const continued = continuedSlide(slide, theme, measure);
  if (!continued) return null;
  const { backgroundId, textColor } = slide;
  const look = { ...(backgroundId ? { backgroundId } : {}), ...(textColor ? { textColor } : {}) };
  return { slide: continued.slide, next: { id: newId, notes: "", ...look, ...continued.words } as DeckSlide };
}
