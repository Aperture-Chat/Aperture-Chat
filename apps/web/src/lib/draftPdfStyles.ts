/**
 * Which of the page's styles travel with a PDF export.
 *
 * The page's stylesheets style the whole app: about 840 KB of rules, of which
 * a document's print surface can use a few dozen KB. The server's renderer
 * parses everything it receives, and on a small server that parse was most of
 * the time an export spent there. Each style rule is kept when one of its
 * selectors matches an element in the markup the renderer receives, set up
 * as the renderer sets it up (`body.is-draft-printing` holding the print
 * root, in the document's language). Page, font, animation, and other rules
 * that do not select elements stay as they are, and print, screen, and other
 * conditional blocks keep only the rules inside them that can match. When in
 * doubt a rule is kept.
 */

import type { DraftPdfSource } from "./api/draftPdfExport";

const STYLE_RULE = 1;
const PRINT_BODY_CLASS = "is-draft-printing";
// A decoration drawn before or after an element applies when the element is
// there; querySelector cannot name these, so they are matched without them.
const PSEUDO_ELEMENT = /::?(?:before|after|first-line|first-letter)\b|::[\w-]+(?:\([^)]*\))?/g;

/** The parts of a browser's CSSRule the filter reads. */
export type StyleRule = {
  type: number;
  cssText: string;
  selectorText?: string;
  conditionText?: string;
  cssRules?: ArrayLike<StyleRule>;
};

/** Whether a selector can match the print surface. */
export type SelectorTest = (selectorText: string) => boolean;

function selectorCanMatch(doc: Document, selectorText: string): boolean {
  try {
    return doc.querySelector(selectorText.replace(PSEUDO_ELEMENT, "") || "*") !== null;
  } catch {
    // A selector this browser cannot query is kept rather than guessed at.
    return true;
  }
}

/** @media, @supports, and @container hold style rules under a condition.
 * Other at-rules (@page, @font-face, @keyframes) are kept whole. */
function isConditionalBlock(rule: StyleRule): boolean {
  return "conditionText" in rule;
}

/** A style rule can hold rules of its own (CSS nesting). One of those can
 * match without its parent (`:is(.target, &)`), and telling which is
 * guesswork, so a rule that holds any is kept whole. */
function keepsStyleRule(rule: StyleRule, canMatch: SelectorTest): boolean {
  return (rule.cssRules?.length || 0) > 0 || canMatch(rule.selectorText || "");
}

function conditionalBlockText(rule: StyleRule, canMatch: SelectorTest): string | null {
  const inner = keptRules(rule.cssRules || [], canMatch);
  return inner.length ? `${rule.cssText.slice(0, rule.cssText.indexOf("{")).trim()} {\n${inner.join("\n")}\n}` : null;
}

function keptRuleText(rule: StyleRule, canMatch: SelectorTest): string | null {
  if (rule.type === STYLE_RULE) return keepsStyleRule(rule, canMatch) ? rule.cssText : null;
  return isConditionalBlock(rule) ? conditionalBlockText(rule, canMatch) : rule.cssText;
}

function keptRules(rules: ArrayLike<StyleRule>, canMatch: SelectorTest): string[] {
  const kept: string[] = [];
  for (const rule of Array.from(rules)) {
    const text = keptRuleText(rule, canMatch);
    if (text !== null) kept.push(text);
  }
  return kept;
}

/** The style text of `rules` whose selectors `canMatch` accepts. */
export function printableStyleText(rules: ArrayLike<StyleRule>, canMatch: SelectorTest): string {
  return keptRules(rules, canMatch).join("\n");
}

/** A parsed, detached copy of the print surface, set up as the renderer
 * sets it up: in the document's language, inside the printing body. */
export function printMarkup(source: DraftPdfSource): Document {
  const markup = new DOMParser().parseFromString(source.body_html, "text/html");
  markup.documentElement.lang = source.lang;
  markup.body.className = PRINT_BODY_CLASS;
  return markup;
}

/** The style text of `rules` that can apply to `markup`, a parsed copy of the
 * print surface as the renderer receives it. */
export function printableRules(rules: CSSRuleList, markup: Document): string {
  markup.body.className = PRINT_BODY_CLASS;
  return printableStyleText(rules as unknown as ArrayLike<StyleRule>, (selector) => selectorCanMatch(markup, selector));
}

/** The source's styles as rules, read in `markup`, never in the page; null
 * where the browser will not read styles there. */
function rulesApart(markup: Document, css: string): CSSRuleList | null {
  const style = markup.createElement("style");
  style.textContent = css;
  markup.head.append(style);
  return style.sheet?.cssRules || null;
}

/** The source with only the styles that can apply to its print surface. A
 * browser that will not read styles apart from the page sends them all. */
export function withPrintableStyles(source: DraftPdfSource): DraftPdfSource {
  const markup = printMarkup(source);
  const rules = rulesApart(markup, source.css);
  return rules ? { ...source, css: printableRules(rules, markup) } : source;
}
