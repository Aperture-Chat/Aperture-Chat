/** Rewrites table references (Table[Column], [@Column]) inside formula text
 * when a table or one of its columns is renamed. Only the renamed words
 * change; the rest of the formula keeps the author's spelling. */

import { type Token, parseFormula, tokenizeFormula } from "./parser";

function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Replaces each token `rewrite` answers for. Text that does not tokenize,
 * or that the new name would make unreadable, is returned unchanged. */
function rewriteTokens(formula: string, rewrite: (token: Token) => string | undefined): string {
  let tokens: Token[];
  try {
    tokens = tokenizeFormula(formula);
  } catch {
    return formula;
  }
  let out = "";
  for (const token of tokens) out += rewrite(token) ?? formula.slice(token.start, token.end);
  return out === formula || parseFormula(out).ok ? out : formula;
}

/** Points a formula at a table's new name. */
export function renameTableInFormula(formula: string, oldName: string, newName: string): string {
  return rewriteTokens(formula, (token) => {
    if (token.t === "struct" && token.table && sameName(token.table, oldName)) return `${newName}[${token.spec}]`;
    return token.t === "word" && sameName(token.value, oldName) ? newName : undefined;
  });
}

/* ------------------------------------------------------------------ the bracket part */

/** One bracketed item. An apostrophe spells the brackets, #, @, and the apostrophe itself inside a name. */
const ITEM = String.raw`\[((?:'[[\]#'@]|[^\]])*)\]`;
const SPAN = new RegExp(`^${ITEM}\\s*:\\s*${ITEM}$`);

/** The items of "[#All],[Qty]", or the spec itself when it is a single name ("Qty", "@Qty"). */
export function specItems(spec: string): string[] {
  if (!spec.replace(/'[[\]#'@]/g, "").includes("[")) return [spec];
  return Array.from(spec.matchAll(new RegExp(ITEM, "g")), (match) => match[1].trim());
}

/** The first and last column of "[Qty]:[Price]", or null for any other spec. */
export function specSpan(spec: string): [string, string] | null {
  const match = SPAN.exec(spec);
  return match && [match[1].trim(), match[2].trim()];
}

/** The column's own name, from the way a reference spells it. */
export function columnNameIn(item: string): string {
  return item.replace(/'(.)/g, "$1");
}

/* ------------------------------------------------------------------ renamed columns */

/** The new name of a column that was renamed, by its old one. */
export type Renamed = (name: string) => string | undefined;

/** One item of a table reference ("Qty", "@Qty"), under the column's new name if it has one. */
function renamedItem(item: string, renamed: Renamed): string {
  const [, lead, marker, name] = /^(\s*)(@?\s*)(.*)$/s.exec(item)!;
  const next = name.startsWith("#") ? undefined : renamed(columnNameIn(name)) ?? renamed(name);
  if (next === undefined) return item;
  const spelled = next.replace(/[[\]#'@]/g, "'$&");
  // "@Net fee" needs its own brackets once the name is more than one word.
  return marker && !/^\w+$/.test(next) ? `${lead}${marker}[${spelled}]` : `${lead}${marker}${spelled}`;
}

/** Points a formula at the new names of a table's columns. `inTable` says the
 * formula sits inside that table, where [@Column] leaves the table's name out. */
export function renameColumnsInFormula(formula: string, table: string, inTable: boolean, renamed: Renamed): string {
  return rewriteTokens(formula, (token) => {
    if (token.t !== "struct" || !(token.table ? sameName(token.table, table) : inTable)) return undefined;
    const single = specItems(token.spec)[0] === token.spec;
    const spec = single ? renamedItem(token.spec, renamed) : token.spec.replace(new RegExp(ITEM, "g"), (_, item: string) => `[${renamedItem(item, renamed)}]`);
    return `${token.table}[${spec}]`;
  });
}
