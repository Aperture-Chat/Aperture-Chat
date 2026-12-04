/** Test helpers for the diagram outline: what a reader sees in each row and
 * the edits they make, in the editor's own terms. */

import { expect } from "vitest";
import { applyOutlineEdit, diagramOutline, type OutlineEdit } from "./diagramOutline";

/** Applies edits in turn, as the editor does. */
export function edit(source: string, ...edits: OutlineEdit[]): string {
  return edits.reduce((current, next) => applyOutlineEdit(current, next), source);
}

/** Each row as the reader sees it: indent, kind, words, then the buttons it
 * offers (`up`, `down`, `remove`, `remove*` when removing does more, and the
 * kind its add button makes). */
export function controls(source: string): string[] {
  return (diagramOutline(source)?.rows ?? []).map((row) => {
    const buttons = [
      row.canMoveUp && "up",
      row.canMoveDown && "down",
      row.canRemove && (row.removeHint ? "remove*" : "remove"),
      row.add && `add:${row.add.kind}`,
    ].filter(Boolean);
    return `${"  ".repeat(row.depth)}${row.kind}: ${row.fields.map((field) => field.value).join(" | ")}${buttons.length ? ` [${buttons.join(" ")}]` : ""}`;
  });
}

/** The key of the row whose words include `text`. */
export function keyOf(source: string, text: string): string {
  const row = diagramOutline(source)?.rows.find((candidate) => candidate.fields.some((field) => field.value === text));
  if (!row) throw new Error(`no row reads ${text}`);
  return row.key;
}

/** Edits that cannot apply leave the source exactly as written. */
export function expectUnchanged(source: string, edits: OutlineEdit[]): void {
  for (const change of edits) expect(applyOutlineEdit(source, change), JSON.stringify(change)).toBe(source);
}
