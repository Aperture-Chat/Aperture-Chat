/** Deck → markdown outline. Powers the deck-mode Markdown export and the
 * escape hatch back to document mode. Speaker notes are included as quoted
 * lines when present so nothing the user wrote is lost in the outline. */

import { asOneLine } from "../documentMarkdown";
import {
  DECK_LAYOUT_REGIONS,
  deckAddedKind,
  deckRunsText,
  deckSlidePicture,
  deckSlideRegionContent,
  isDeckBulletList,
  type DeckBullet,
  type DeckRichText,
  type DeckSlide,
  type SlideDeck,
} from "./deckModel";

/** Text with its author's line breaks; every line after the first starts
 * with `start` ("> " in a quote, spaces inside a list item). */
function lines(text: string, start = ""): string {
  return text
    .trim()
    .split("\n")
    .map((line) => line.trimEnd())
    .join(`  \n${start}`);
}

function bulletList(bullets: DeckBullet[]): string {
  return bullets
    .map((bullet) => ({ text: deckRunsText(bullet.runs), indent: "  ".repeat(bullet.level) }))
    .filter(({ text }) => text.trim())
    .map(({ text, indent }) => `${indent}- ${lines(text, `${indent}  `)}`)
    .join("\n");
}

function contentMarkdown(content: DeckRichText | DeckBullet[] | null): string {
  if (!content?.length) return "";
  return isDeckBulletList(content) ? bulletList(content) : lines(deckRunsText(content));
}

function quoted(text: string): string {
  return text.trim() ? `> ${lines(text, "> ")}` : "";
}

function pictureMarkdown(slide: DeckSlide, region?: string): string {
  const picture = deckSlidePicture(slide, region);
  return picture?.src ? `![${picture.alt}](${picture.src})` : "";
}

function textOf(slide: DeckSlide, region: string): string {
  const content = deckSlideRegionContent(slide, region);
  return content?.length && !isDeckBulletList(content) ? deckRunsText(content) : "";
}

/** What the slide's layout holds under its heading. */
function layoutBlocks(slide: DeckSlide): string[] {
  if (slide.layout === "quote") {
    const attribution = textOf(slide, "attribution");
    return [quoted(textOf(slide, "quote")), attribution && quoted(`— ${attribution.trim()}`)];
  }
  if (slide.layout === "chart") {
    const source = slide.mermaidSource.trim();
    return [source && `\`\`\`mermaid\n${source}\n\`\`\``];
  }
  const regions = DECK_LAYOUT_REGIONS[slide.layout].filter((region) => region !== "title");
  return [pictureMarkdown(slide), ...regions.map((region) => contentMarkdown(deckSlideRegionContent(slide, region)))];
}

/** A block the author put on the slide besides the layout's own. */
function addedMarkdown(slide: DeckSlide, id: string): string {
  return deckAddedKind(id) === "picture" ? pictureMarkdown(slide, id) : contentMarkdown(deckSlideRegionContent(slide, id));
}

function slideMarkdown(slide: DeckSlide, index: number): string {
  return [
    `## ${asOneLine(textOf(slide, "title")) || `Slide ${index + 1}`}`,
    ...layoutBlocks(slide),
    ...(slide.added ?? []).map((block) => addedMarkdown(slide, block.id)),
    slide.notes.trim() && quoted(`Notes: ${slide.notes.trim()}`),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function markdownOutlineFromDeck(deck: SlideDeck): string {
  const title = asOneLine(deck.title);
  return [title && `# ${title}`, ...deck.slides.map(slideMarkdown)].filter(Boolean).join("\n\n");
}
