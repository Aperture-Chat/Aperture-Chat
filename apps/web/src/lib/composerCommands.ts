import type { KnowledgeBase, KnowledgeDocument } from "./types";

/** What a composer's symbols do, shared by chat and Drafts so the two cannot
 * drift apart. Nothing here touches React or the page. */

export type ComposerCommandSymbol = "#" | "/" | "$" | "@" | ">";

export type ComposerCommandToken = {
  symbol: ComposerCommandSymbol;
  query: string;
  /** Index of the symbol in the text. */
  start: number;
};

export function detectComposerCommandToken(value: string, caret: number | null): ComposerCommandToken | null {
  if (caret === null) return null;
  const before = value.slice(0, caret);
  const match = /(?:^|\s)([#/$@>])([\w .()&-]{0,60})$/.exec(before);
  if (!match) return null;
  return {
    symbol: match[1] as ComposerCommandSymbol,
    query: match[2],
    start: before.length - match[2].length - 1,
  };
}

const NO_MATCH = Number.POSITIVE_INFINITY;

/** How well a name answers what was typed, lower being better: called exactly
 * that (a file's ending may be left out), starts with it, or contains it. */
function matchDistance(name: string, query: string): number {
  const typed = query.trim().toLowerCase();
  const full = name.toLowerCase();
  if (full === typed || full.replace(/\.[a-z0-9]{1,5}$/, "") === typed) return 0;
  if (full.startsWith(typed)) return 1;
  return full.includes(typed) ? 2 : NO_MATCH;
}

/** The entries that match, closest name first. */
export function rankCommandMatches<T>(entries: T[], nameOf: (entry: T) => string, query: string): T[] {
  return entries
    .map((entry) => ({ entry, name: nameOf(entry), distance: matchDistance(nameOf(entry), query) }))
    .filter(({ distance }) => distance !== NO_MATCH)
    .sort((a, b) => a.distance - b.distance || a.name.localeCompare(b.name))
    .map(({ entry }) => entry);
}

/** Bases named by the query, then the bases holding a file it names, so typing
 * a file's name still shows where it lives. */
export function matchingKnowledgeBases(
  bases: KnowledgeBase[],
  matchingFiles: ReadonlyArray<{ base: KnowledgeBase }>,
  query: string,
) {
  const named = rankCommandMatches(bases, (base) => base.name, query);
  const holding = new Set(matchingFiles.map((entry) => entry.base.id));
  return [...named, ...bases.filter((base) => holding.has(base.id) && !named.includes(base))];
}

export type CommandMenuEntry = { id: string; section: string; name: string; detail: string };

export type KnowledgeCommandItem = CommandMenuEntry &
  ({ kind: "knowledge-base"; base: KnowledgeBase } | { kind: "knowledge-file"; doc: KnowledgeDocument; base: KnowledgeBase });

export function knowledgeCommandItems(
  bases: KnowledgeBase[],
  docsByBase: Record<string, KnowledgeDocument[]>,
  query: string,
): KnowledgeCommandItem[] {
  const files = bases.flatMap((base) => (docsByBase[base.id] ?? []).map((doc) => ({ base, doc })));
  const matchingFiles = rankCommandMatches(files, (entry) => entry.doc.name, query);
  const baseItems = matchingKnowledgeBases(bases, matchingFiles, query).map((base) => ({
    kind: "knowledge-base" as const,
    id: `kb-${base.id}`,
    section: "Knowledge bases",
    name: base.name,
    detail: `${base.document_count} files · ${base.source}`,
    base,
  }));
  const fileItems = matchingFiles.map((entry) => ({
    kind: "knowledge-file" as const,
    id: `file-${entry.doc.id}`,
    section: "Files in knowledge sources",
    name: entry.doc.name,
    detail: `In ${entry.base.name}`,
    doc: entry.doc,
    base: entry.base,
  }));
  // Enter takes the first row, and a whole base is a lot to attach by mistake:
  // once something is typed, a base leads only when its own name fits better.
  const [firstBase] = baseItems;
  const [firstFile] = fileItems;
  const filesLead = query.trim() !== "" && firstBase && firstFile
    && matchDistance(firstFile.name, query) <= matchDistance(firstBase.name, query);
  return filesLead ? [...fileItems, ...baseItems] : [...baseItems, ...fileItems];
}

export function groupCommandSections<T extends CommandMenuEntry>(items: T[]) {
  const sections: { title: string; items: T[] }[] = [];
  for (const item of items) {
    const section = sections.find((entry) => entry.title === item.section);
    if (section) section.items.push(item);
    else sections.push({ title: item.section, items: [item] });
  }
  return sections;
}

/** The text and caret after a pick. ``tokenStart`` is null when the pick came from
 * somewhere other than a typed symbol, so there is nothing to take out. */
export function applyCommandText(text: string, tokenStart: number | null, caret: number, replacement: string) {
  const start = tokenStart ?? caret;
  const inserted = tokenStart === null ? setApart(text, start, replacement) : replacement;
  const rest = text.slice(caret);
  const closesGap = tokenStart !== null && !inserted && followsSpace(text, start);
  return {
    // A pick that leaves no text would otherwise leave two spaces behind.
    text: text.slice(0, start) + inserted + (closesGap ? rest.replace(/^\s/, "") : rest),
    caret: start + inserted.length,
  };
}

function followsSpace(text: string, index: number) {
  return index === 0 || /\s/.test(text[index - 1]);
}

/** Text placed at the caret must not touch the word before it. */
function setApart(text: string, start: number, replacement: string) {
  return replacement && !followsSpace(text, start) ? ` ${replacement}` : replacement;
}

export type CommandMenuKeyAction =
  | { type: "move"; index: number }
  | { type: "pick"; index: number }
  /** ``keepKey`` lets the key do its usual job, so the list never traps Tab. */
  | { type: "dismiss"; keepKey: boolean };

export function commandMenuKeyAction(
  event: { key: string; shiftKey: boolean },
  count: number,
  index: number,
): CommandMenuKeyAction | null {
  if (event.key === "Tab") {
    return !event.shiftKey && count === 1 ? { type: "pick", index: 0 } : { type: "dismiss", keepKey: true };
  }
  if (event.key === "Escape") return { type: "dismiss", keepKey: false };
  return count > 0 ? listKeyAction(event, count, index) : null;
}

function listKeyAction(event: { key: string; shiftKey: boolean }, count: number, index: number): CommandMenuKeyAction | null {
  if (event.key === "ArrowDown") return { type: "move", index: Math.min(index + 1, count - 1) };
  if (event.key === "ArrowUp") return { type: "move", index: Math.max(index - 1, 0) };
  return event.key === "Enter" && !event.shiftKey ? { type: "pick", index } : null;
}
