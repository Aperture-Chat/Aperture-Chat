import { parseMarkerBracket, planMarkerBracket } from "./citationTargets";
import type { ChatCitation } from "./types";

/** Builds the written-out "## Sources" section when a chat reply transfers to
 * Drafts. Prefers the reply's citation metadata; replies that cite inline
 * (markdown links in the body) get their distinct linked sources extracted so
 * the document still carries real written-out citations — source names and
 * full URLs — instead of bare numbered markers. */
export function appendChatCitationsForDraft(content: string, citations: ChatCitation[] = []) {
  const body = plainDraftCitations(content, citations);
  const trimmed = body.trim();
  // A web result the reply only consulted is not one of the draft's sources.
  const sources = citations.filter((citation) => citation.cited !== false);
  const entries = sources.length
    ? sources.map((citation, index) => {
        const label = citation.source_name || citation.source_uri || `Source ${index + 1}`;
        const location = citation.source_uri
          ? ` **${label}** — [${citation.source_uri}](${citation.source_uri})`
          : ` ${label}`;
        const snippet = citation.snippet ? ` — ${citation.snippet}` : "";
        return `${index + 1}.${location}${snippet}`;
      })
    : inlineSourceEntries(trimmed);
  if (!entries.length) return body;
  return `${trimmed}\n\n## Sources\n${entries.join("\n")}`;
}

/** Distinct linked sources from the reply body, in first-appearance order.
 * Images are figures, not citations, so ![alt](url) links are skipped. */
function inlineSourceEntries(markdown: string) {
  const seen = new Set<string>();
  const entries: string[] = [];
  const linkPattern = /(!?)\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = linkPattern.exec(markdown)) !== null) {
    if (match[1] === "!") continue;
    const url = match[3];
    if (seen.has(url)) continue;
    seen.add(url);
    const label = match[2].trim() || url;
    entries.push(`${entries.length + 1}. **${label}** — [${url}](${url})`);
  }
  return entries;
}

/** Chat shows a source behind a [K#] marker, which means nothing in a document. A
 * draft keeps a plain citation instead: it reads the way attorneys cite, it exports
 * and prints as ordinary text, and a later revision cannot renumber it. */

/** Anything in brackets, or brackets side by side. `parseMarkerBracket` decides
 * which are markers; one with an address after it is a link. */
const BRACKET = String.raw`\\?[\[［【][^\[\]［］【】\n]{1,160}[\]］】]`;
const BRACKET_RUN = new RegExp(String.raw`((?<![ \t])[ \t]+)?(${BRACKET}(?:[ \t]*${BRACKET})*)(?!\()`, "g");
const EACH_BRACKET = new RegExp(BRACKET, "g");

function citedPages(citation: ChatCitation) {
  const { page_start: start, page_end: end } = citation;
  if (!start) return "";
  return end && end !== start ? `, pp. ${start}-${end}` : `, p. ${start}`;
}

/** Quotes and backslashes go, so the name is safe inside a deck's or workbook's JSON. */
function citedName(citation: ChatCitation) {
  return citation.source_name
    .replace(/\.[a-z0-9]{1,5}$/i, "")
    .replace(/[_"\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** `[K1, 2]` is read as `[K1, K2]`: models drop the second letter. */
function markersIn(bracket: string) {
  const entries = parseMarkerBracket(bracket);
  if (entries.length) return entries;
  return parseMarkerBracket(bracket.replace(/([KWU])(\d+(?:\s*[,;]\s*\d+)+)/g, (_whole, letter: string, numbers: string) =>
    numbers.replace(/\d+/g, `${letter}$&`),
  ));
}

export function plainDraftCitations(text: string, citations: readonly ChatCitation[]): string {
  return text.replace(BRACKET_RUN, (whole, space: string | undefined, run: string) => {
    const brackets = (run.match(EACH_BRACKET) ?? []).map(markersIn);
    if (brackets.some((entries) => entries.length === 0)) return whole;
    const { matched, foreign } = planMarkerBracket(brackets.flat(), citations);
    // K is only ever ours. "[W2]" may be a tax form, unless this reply cites the web.
    if (!matched.length && foreign.some(({ letter }) => letter !== "K")) return whole;
    const places = matched.map(({ citation }) => `${citedName(citation)}${citedPages(citation)}`);
    return places.length ? `${space ?? ""}(${[...new Set(places)].join("; ")})` : "";
  });
}
