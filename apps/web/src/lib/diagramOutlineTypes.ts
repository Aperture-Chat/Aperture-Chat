/** The diagram editor's one shape for every kind of diagram: an ordered list
 * of rows (a box, a date, an idea, a slice), each with text fields and the
 * moves it allows. Each diagram family reads its source into rows and turns
 * an edit back into source. */

export type OutlineField = {
  name: string;
  /** What the field holds, in plain words ("Event", "Dates"). */
  label: string;
  value: string;
  multiline?: boolean;
  numeric?: boolean;
};

export type OutlineAdd = { kind: string; label: string };

export type OutlineRow = {
  /** Stable while text is typed; may change after a move, add, or remove. */
  key: string;
  /** What the row is, in plain words ("Section", "Event"). */
  kind: string;
  depth: number;
  fields: OutlineField[];
  canMoveUp: boolean;
  canMoveDown: boolean;
  canRemove: boolean;
  /** What removing it does, when that is more than removing the row. */
  removeHint?: string;
  /** What this row's add button makes. */
  add?: OutlineAdd;
};

export type DiagramOutline = {
  /** Name of the list in the editor's mode switch ("Boxes", "Events"). */
  noun: string;
  /** One sentence telling the reader what they can change. */
  hint: string;
  rows: OutlineRow[];
  /** Adds offered under the list. */
  adds: OutlineAdd[];
};

export type OutlineEdit =
  | { type: "set"; key: string; field: string; value: string }
  | { type: "move"; key: string; direction: -1 | 1 }
  | { type: "remove"; key: string }
  | { type: "add"; kind: string; key?: string };

export type OutlineFamily = {
  /** True when the first statement names this family. */
  header: RegExp;
  outline(source: string): DiagramOutline | null;
  apply(source: string, edit: OutlineEdit): string;
};

/** Text that must stay on one line of diagram source. */
export function oneLine(value: string): string {
  return value.replace(/[\r\n]+/g, " ");
}

/** The spaces and tabs a line starts with. */
export function leadingSpace(line: string): string {
  return line.slice(0, line.length - line.trimStart().length);
}

/** A number as typed, kept to the characters a number can hold. */
export function numberText(value: string): string {
  const cleaned = value.replace(/[^0-9.+-]/g, "");
  return cleaned === "" ? "0" : cleaned;
}

export function sourceLines(source: string): string[] {
  return source.replace(/\r\n/g, "\n").split("\n");
}

const FENCE = /^\s*---\s*$/;

/** Where the statements start: after the front matter (`---` … `---`), or
 * past the end when the front matter never closes. */
export function statementsStart(lines: string[]): number {
  if (!FENCE.test(lines[0])) return 0;
  const close = lines.findIndex((line, at) => at > 0 && FENCE.test(line));
  return close < 0 ? lines.length : close + 1;
}

/** The line that names the diagram's kind: its first statement, past the
 * front matter, blank lines, and comments; -1 when there is none. Settings
 * in front matter (`config:` / `  mindmap:`) are never read as the header. */
export function headerIndex(lines: string[]): number {
  for (let index = statementsStart(lines); index < lines.length; index++) {
    const trimmed = lines[index].trim();
    if (trimmed && !trimmed.startsWith("%%")) return index;
  }
  return -1;
}

/** Splits source at its header line. The part before it (front matter,
 * comments) is kept as written by every edit; `diagram` is the header and
 * what follows, the part a family's own reader understands. */
export function splitAtHeader(
  source: string,
  header: RegExp,
): { before: string[]; header: string; diagram: string } | null {
  const lines = sourceLines(source);
  const at = headerIndex(lines);
  if (at < 0 || !header.test(lines[at])) return null;
  return { before: lines.slice(0, at), header: lines[at], diagram: lines.slice(at).join("\n") };
}

/** A family whose renderer reads the source into a model (a timeline, a
 * mind map): edits change the model, and the source is written back whole
 * below what was written above its header. */
export function modelFamily<Model>(spec: {
  header: RegExp;
  read(diagram: string): Model | null;
  outline(model: Model): DiagramOutline;
  change(model: Model, edit: OutlineEdit): boolean;
  write(model: Model, header: string): string[];
}): OutlineFamily {
  const read = (source: string) => {
    const parts = splitAtHeader(source, spec.header);
    const model = parts && spec.read(parts.diagram);
    return parts && model ? { parts, model } : null;
  };
  return {
    header: spec.header,
    outline(source) {
      const found = read(source);
      return found && spec.outline(found.model);
    },
    apply(source, edit) {
      const found = read(source);
      if (!found || !spec.change(found.model, edit)) return source;
      return [...found.parts.before, ...spec.write(found.model, found.parts.header)].join("\n");
    },
  };
}

/** Whether a move goes up the list (toward the top of the diagram). */
export function isUp(direction: -1 | 1): boolean {
  return direction === -1;
}

/** Swaps two items of a list in place when both exist. */
export function swap<T>(list: T[], a: number, b: number): boolean {
  if (a < 0 || b < 0 || a >= list.length || b >= list.length) return false;
  [list[a], list[b]] = [list[b], list[a]];
  return true;
}
