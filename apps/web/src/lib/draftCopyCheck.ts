/**
 * Whether two copies this page holds are the same work: two tabs' copies of
 * one draft, a copy and the editor, or a copy and a save being written. Both
 * sides are local, so the page's own forms decide; whether a copy is the
 * account's work is never judged here, only by the account (a repeated
 * first-save key's answer, or `draftRevisionMatches`).
 */
import { accountDraftTitle } from "./api/drafts";
import { parseSlideDeck, serializeSlideDeck } from "./deck/deckModel";
import { draftHtmlForAccount } from "./draftPageLayout";
import { sanitizeDocumentHtml } from "./draftRedline";
import type { DraftWork } from "./draftServerSync";
import { parseWorkbook, serializeWorkbook } from "./sheet/sheetModel";

/** The same kind, the same title by the one title rule, and content that is
 * written the same or the same in the page's own stored form. */
export function sameLocalWork(a: DraftWork, b: DraftWork): boolean {
  const kind = a.kind ?? "document";
  if (kind !== (b.kind ?? "document") || accountDraftTitle(a.title) !== accountDraftTitle(b.title)) return false;
  if (a.content === b.content) return true;
  const mine = localForm(kind, a.content);
  return mine !== null && mine === localForm(kind, b.content);
}

/** Content as the page keeps it and shows it again: a document without page
 * layout, a diagram as its source (draftHtmlForAccount), read through the
 * cleaning every stored document passes before the editor shows it; a deck
 * or workbook as its reader writes it back. Null when a reader warns: it has
 * left something out, so nothing is the same as it. */
function localForm(kind: DraftWork["kind"], content: string): string | null {
  if (kind === "deck") {
    const parsed = parseSlideDeck(content);
    return parsed.ok && parsed.warnings.length === 0 ? serializeSlideDeck(parsed.deck) : null;
  }
  if (kind === "spreadsheet") {
    const parsed = parseWorkbook(content);
    return parsed.ok && parsed.warnings.length === 0 ? serializeWorkbook(parsed.workbook) : null;
  }
  return sanitizeDocumentHtml(draftHtmlForAccount(content));
}
