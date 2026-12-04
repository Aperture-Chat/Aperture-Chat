/** Editing for diagrams written one statement per line (pie, gantt, journey,
 * quadrant, sequence). Each family says what each line is; the edits are
 * splices on those lines, so everything the editor does not show (styles,
 * settings, comments) stays exactly as written. */

import {
  headerIndex,
  isUp,
  leadingSpace,
  numberText,
  oneLine,
  sourceLines,
  type DiagramOutline,
  type OutlineAdd,
  type OutlineEdit,
  type OutlineFamily,
  type OutlineRow,
} from "./diagramOutlineTypes";

/**
 * - item: a row that moves line by line (a slice, a task, a message)
 * - group: a heading that moves with the items under it (a section)
 * - label: a row that only takes new words (a title, an axis)
 * - hidden: not shown (a setting, `end`)
 */
type LineRole = "item" | "group" | "label" | "hidden";

type LineField = {
  name: string;
  label: string;
  start: number;
  end: number;
  numeric?: boolean;
  /** The text that replaces the field's span; plain cleaned text when absent. */
  write?: (value: string) => string;
};

type LineInfo = {
  role: LineRole;
  /** What the row is called; empty for hidden lines. */
  kind: string;
  /** Whether an item may move past this line. */
  passable: boolean;
  fields: LineField[];
};

type LineFamilySpec = {
  header: RegExp;
  noun: string;
  hint: string;
  itemKind: string;
  itemAdd: OutlineAdd;
  groupAdd?: OutlineAdd;
  classify(line: string): LineInfo;
  /** A new item's line, shaped like the line it goes after. */
  newItem(lines: string[], after: number): string;
  newGroup?(): string;
  /** Other lines that go when the item on this line is removed. */
  alsoRemove?(lines: string[], index: number): number[];
  /** Text cleaning shared by every field without its own `write`. */
  clean(value: string): string;
};

const HIDDEN: LineInfo = { role: "hidden", kind: "", passable: true, fields: [] };
const SETTING: LineInfo = { role: "hidden", kind: "", passable: false, fields: [] };

/** Field spans from a regex with the `d` flag: one field per named group. */
function fieldsFrom(
  match: RegExpExecArray,
  specs: Array<Omit<LineField, "start" | "end"> & { group: number }>,
): LineField[] {
  return specs.flatMap(({ group, ...field }) => {
    const span = match.indices?.[group];
    return span ? [{ ...field, start: span[0], end: span[1] }] : [];
  });
}

/** A line whose one editable field is the pattern's first group. */
function oneFieldLine(line: string, pattern: RegExp, role: LineRole, kind: string, passable: boolean): LineInfo | null {
  const match = pattern.exec(line);
  if (!match) return null;
  return { role, kind, passable, fields: fieldsFrom(match, [{ group: 1, name: "text", label: kind }]) };
}

function titleLine(line: string): LineInfo | null {
  return oneFieldLine(line, /^\s*title\s*:?\s+(.*?)\s*$/di, "label", "Title", false);
}

function sectionLine(line: string): LineInfo | null {
  return oneFieldLine(line, /^\s*section\s+(.*?)\s*$/di, "group", "Section", true);
}

function isSkipped(line: string): boolean {
  const trimmed = line.trim();
  return trimmed === "" || trimmed.startsWith("%%");
}

// ---- families ------------------------------------------------------------

const pie: LineFamilySpec = {
  header: /^\s*pie\b/i,
  noun: "Slices",
  hint: "Rename slices, change their values, move them up or down, add new ones, or remove them.",
  itemKind: "Slice",
  itemAdd: { kind: "item", label: "Add slice" },
  clean: (value) => oneLine(value).trim(),
  classify(line) {
    const title = titleLine(line);
    if (title) return title;
    const slice = /^\s*"([^"]*)"\s*:\s*([-+\d.]+)\s*$/d.exec(line);
    if (!slice) return HIDDEN;
    return {
      role: "item",
      kind: "Slice",
      passable: true,
      fields: fieldsFrom(slice, [
        { group: 1, name: "label", label: "Slice", write: (value) => oneLine(value).replace(/"/g, "'").trim() },
        { group: 2, name: "value", label: "Value", numeric: true, write: numberText },
      ]),
    };
  },
  newItem: (lines, after) => `${leadingSpace(lines[after])}"New slice" : 10`,
};

const GANTT_SETTING = /^\s*(dateFormat|axisFormat|excludes|includes|todayMarker|tickInterval|weekday|inclusiveEndDates|topAxis|displayMode)\b/i;
const TASK = /^\s*([^:]+?)\s*:\s*(.+?)\s*$/d;

function lastTaskWhen(lines: string[], after: number): string {
  for (let index = after; index >= 0; index--) {
    if (gantt.classify(lines[index]).role === "item") return TASK.exec(lines[index])![2];
  }
  return `${new Date().toISOString().slice(0, 10)}, 1d`;
}

const gantt: LineFamilySpec = {
  header: /^\s*gantt\b/i,
  noun: "Tasks",
  hint: "Rename tasks and sections, change task dates, move tasks up or down (into the next section), add new ones, or remove them.",
  itemKind: "Task",
  itemAdd: { kind: "item", label: "Add task" },
  groupAdd: { kind: "group", label: "Add section" },
  clean: (value) => oneLine(value).replace(/[:#;]/g, " ").trim(),
  classify(line) {
    if (GANTT_SETTING.test(line)) return SETTING;
    const heading = titleLine(line) ?? sectionLine(line);
    if (heading) return heading;
    const task = TASK.exec(line);
    if (!task || /^\s*(click|%%)/.test(line)) return HIDDEN;
    return {
      role: "item",
      kind: "Task",
      passable: true,
      fields: fieldsFrom(task, [
        { group: 1, name: "name", label: "Task" },
        { group: 2, name: "when", label: "Dates", write: (value) => oneLine(value).replace(/[#;]/g, " ").trim() || "1d" },
      ]),
    };
  },
  newItem: (lines, after) => `${leadingSpace(lines[after])}New task : ${lastTaskWhen(lines, after)}`,
  newGroup: () => "    section New section",
};

const journey: LineFamilySpec = {
  header: /^\s*journey\b/i,
  noun: "Steps",
  hint: "Rename steps and sections, change scores and people, move steps up or down, add new ones, or remove them.",
  itemKind: "Step",
  itemAdd: { kind: "item", label: "Add step" },
  groupAdd: { kind: "group", label: "Add section" },
  clean: (value) => oneLine(value).replace(/[:#;]/g, " ").trim(),
  classify(line) {
    const heading = titleLine(line) ?? sectionLine(line);
    if (heading) return heading;
    const step = /^\s*([^:]+?)\s*:\s*(\d+)\s*(?::\s*(.*?))?\s*$/d.exec(line);
    if (!step) return HIDDEN;
    return {
      role: "item",
      kind: "Step",
      passable: true,
      fields: fieldsFrom(step, [
        { group: 1, name: "name", label: "Step" },
        {
          group: 2,
          name: "score",
          label: "Score, 1 to 5",
          numeric: true,
          write: (value) => String(Math.min(5, Math.max(1, Math.round(Number(numberText(value)) || 1)))),
        },
        { group: 3, name: "people", label: "People", write: (value) => oneLine(value).replace(/[:#;]/g, " ").trim() || "Me" },
      ]),
    };
  },
  newItem: (lines, after) => `${leadingSpace(lines[after])}New step: 3: Me`,
  newGroup: () => "  section New section",
};

function axisLine(line: string): LineInfo | null {
  const match = /^\s*[xy]-axis\s+(.*?)(?:\s*-->\s*(.*?))?\s*$/d.exec(line);
  if (!match) return null;
  return {
    role: "label",
    kind: "Axis",
    passable: false,
    fields: fieldsFrom(match, [
      { group: 1, name: "from", label: "Low end" },
      { group: 2, name: "to", label: "High end" },
    ]),
  };
}

const quadrant: LineFamilySpec = {
  header: /^\s*quadrantChart\b/i,
  noun: "Points",
  hint: "Rename points and labels, move points by changing how far across and up they sit (0 to 1), add new ones, or remove them.",
  itemKind: "Point",
  itemAdd: { kind: "item", label: "Add point" },
  // Quadrant labels are bare words to Mermaid: brackets, colons, and quotes end them.
  clean: (value) => oneLine(value).replace(/["[\](){}:;#]/g, " ").replace(/\s+/g, " ").trim(),
  classify(line) {
    const heading = titleLine(line) ?? axisLine(line);
    if (heading) return heading;
    const area = oneFieldLine(line, /^\s*quadrant-[1-4]\s+(.*?)\s*$/d, "label", "Quadrant", false);
    if (area) return area;
    const point = /^\s*(?:"([^"]*)"|([^:"]+?))\s*:\s*\[\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\]/d.exec(line);
    if (!point) return HIDDEN;
    return {
      role: "item",
      kind: "Point",
      passable: true,
      fields: fieldsFrom(point, [
        { group: 1, name: "name", label: "Point" },
        { group: 2, name: "name", label: "Point" },
        { group: 3, name: "x", label: "Across, 0 to 1", numeric: true, write: numberText },
        { group: 4, name: "y", label: "Up, 0 to 1", numeric: true, write: numberText },
      ]),
    };
  },
  newItem: (lines, after) => `${leadingSpace(lines[after])}New point: [0.5, 0.5]`,
};

const ARROWS = "-->>|->>|-->|->|--x|-x|--\\)|-\\)";
const MESSAGE = new RegExp(`^\\s*([^\\s:]+?)\\s*(?:${ARROWS})\\s*[+-]?\\s*([^\\s:]+?)\\s*:\\s*(.*?)\\s*$`, "d");

function participantLine(line: string): LineInfo | null {
  const aliased = /^\s*(?:participant|actor)\s+\S+?\s+as\s+(.+?)\s*$/di.exec(line);
  if (aliased) return { role: "item", kind: "Person", passable: true, fields: fieldsFrom(aliased, [{ group: 1, name: "name", label: "Person" }]) };
  const bare = /^\s*(?:participant|actor)\s+(\S+?)\s*$/di.exec(line);
  if (!bare) return null;
  const id = bare[1];
  // A person named only by id keeps the id messages use; the new name is
  // given as an alias.
  const write = (value: string) => {
    const name = oneLine(value).replace(/[;#:]/g, " ").trim();
    return !name || name === id ? id : `${id} as ${name}`;
  };
  return { role: "item", kind: "Person", passable: true, fields: fieldsFrom(bare, [{ group: 1, name: "name", label: "Person", write }]) };
}

function newMessage(lines: string[], after: number): string {
  for (let index = after; index >= 0; index--) {
    const message = MESSAGE.exec(lines[index]);
    if (message) return `${leadingSpace(lines[index])}${message[1]}->>${message[2]}: New message`;
  }
  const people = lines.map((line) => /^\s*(?:participant|actor)\s+(\S+)/i.exec(line)?.[1]).filter(Boolean);
  return `    ${people[0] ?? "A"}->>${people[1] ?? people[0] ?? "B"}: New message`;
}

const sequence: LineFamilySpec = {
  header: /^\s*sequenceDiagram\b/i,
  noun: "Messages",
  hint: "Rename people, change message and note text, move messages up or down (in and out of groups), add new ones, or remove them.",
  itemKind: "Message",
  itemAdd: { kind: "item", label: "Add message" },
  clean: (value) => oneLine(value).replace(/;/g, ",").replace(/#/g, " ").trim(),
  classify(line) {
    const title = titleLine(line);
    if (title) return title;
    const person = participantLine(line);
    if (person) return person;
    const message = MESSAGE.exec(line);
    if (message) return { role: "item", kind: "Message", passable: true, fields: fieldsFrom(message, [{ group: 3, name: "text", label: "Message" }]) };
    return (
      oneFieldLine(line, /^\s*note\s+(?:left of|right of|over)\s+[^:]+:\s*(.*?)\s*$/di, "item", "Note", true) ??
      oneFieldLine(line, /^\s*(?:loop|alt|else|opt|par|and|critical|break|option)\b\s*(.*?)\s*$/di, "label", "Group", true) ??
      HIDDEN
    );
  },
  newItem: newMessage,
};

const BLOCK = /^\s*([A-Za-z][\w-]*)\[\s*(?:"(.*)"|([^"\]]*))\s*\](?::\d+)?\s*$/d;

/** An id no line of the diagram uses yet. */
function freshId(lines: string[], prefix: string): string {
  const used = new Set(lines.flatMap((line) => line.match(/[A-Za-z][\w-]*/g) ?? []));
  let counter = 1;
  while (used.has(`${prefix}${counter}`)) counter += 1;
  return `${prefix}${counter}`;
}

const block: LineFamilySpec = {
  header: /^\s*block(?:-beta)?\b/i,
  noun: "Blocks",
  hint: "Rename blocks, move them up or down, add new ones, or remove them.",
  itemKind: "Block",
  itemAdd: { kind: "item", label: "Add block" },
  clean: (value) => oneLine(value).replace(/"/g, "'").trim(),
  classify(line) {
    if (/^\s*(columns|style|classDef|class)\b/i.test(line)) return SETTING;
    const match = BLOCK.exec(line);
    if (!match) return HIDDEN;
    return {
      role: "item",
      kind: "Block",
      passable: true,
      fields: fieldsFrom(match, [
        { group: 2, name: "text", label: "Block" },
        { group: 3, name: "text", label: "Block", write: (value) => oneLine(value).replace(/["[\]]/g, " ").trim() || "…" },
      ]),
    };
  },
  newItem: (lines, after) => `${leadingSpace(lines[after])}${freshId(lines, "b")}["New block"]`,
  // A block's style and class lines go with it; Mermaid refuses a style
  // for a block that is not there.
  alsoRemove(lines, index) {
    const id = BLOCK.exec(lines[index])?.[1];
    if (!id) return [];
    const names = new RegExp(`^\\s*(?:style|class)\\s+(?:[\\w-]+,)*${id}(?:,[\\w-]+)*\\b`);
    return lines.flatMap((line, at) => (at !== index && names.test(line) ? [at] : []));
  },
};

// ---- the engine -----------------------------------------------------------

type Parsed = { lines: string[]; header: number; infos: LineInfo[] };

function parse(spec: LineFamilySpec, source: string): Parsed | null {
  const lines = sourceLines(source);
  const header = headerIndex(lines);
  if (header < 0 || !spec.header.test(lines[header])) return null;
  // Blank lines and comments belong to the section they sit in.
  const infos = lines.map((line, index) => (index <= header ? SETTING : isSkipped(line) ? HIDDEN : spec.classify(line)));
  return { lines, header, infos };
}

/** The nearest line in a direction that is not blank or a comment. */
function nearest(parsed: Parsed, from: number, direction: -1 | 1): number | null {
  for (let index = from + direction; index > parsed.header && index < parsed.lines.length; index += direction) {
    if (!isSkipped(parsed.lines[index])) return index;
  }
  return null;
}

function groupAbove(parsed: Parsed, from: number): number | null {
  for (let index = from - 1; index > parsed.header; index--) {
    if (parsed.infos[index].role === "group") return index;
    if (!parsed.infos[index].passable) return null;
  }
  return null;
}

/** Where an item lands when moved: the line it passes, or null. */
function itemTarget(parsed: Parsed, index: number, direction: -1 | 1): number | null {
  const target = nearest(parsed, index, direction);
  if (target === null || !parsed.infos[target].passable) return null;
  // An item never leaves the first section for the space above it.
  if (isUp(direction) && parsed.infos[target].role === "group" && groupAbove(parsed, target) === null) return null;
  return target;
}

/** A section heading and the lines under it, up to the next heading. */
function groupBlock(parsed: Parsed, start: number): [number, number] {
  let end = start + 1;
  while (end < parsed.lines.length && parsed.infos[end].role !== "group" && parsed.infos[end].passable) end += 1;
  return [start, end];
}

function groupTarget(parsed: Parsed, index: number, direction: -1 | 1): [number, number] | null {
  if (isUp(direction)) {
    const above = groupAbove(parsed, index);
    return above === null ? null : [above, index];
  }
  const [, end] = groupBlock(parsed, index);
  return parsed.infos[end]?.role === "group" ? groupBlock(parsed, end) : null;
}

function canMove(parsed: Parsed, index: number, direction: -1 | 1): boolean {
  const role = parsed.infos[index].role;
  if (role === "item") return itemTarget(parsed, index, direction) !== null;
  if (role === "group") return groupTarget(parsed, index, direction) !== null;
  return false;
}

/** For each line, whether it sits under a section heading. */
function underHeading(parsed: Parsed): boolean[] {
  let inGroup = false;
  return parsed.infos.map((info) => {
    if (info.role === "group") inGroup = true;
    if (!info.passable) inGroup = false;
    return inGroup;
  });
}

function rowFor(parsed: Parsed, index: number, grouped: boolean): OutlineRow {
  const info = parsed.infos[index];
  const line = parsed.lines[index];
  const removable = info.role === "item" || info.role === "group";
  return {
    key: `L${index}`,
    kind: info.kind,
    depth: info.role === "item" && grouped ? 1 : 0,
    fields: info.fields.map(({ name, label, start, end, numeric }) => ({ name, label, value: line.slice(start, end), numeric })),
    canMoveUp: canMove(parsed, index, -1),
    canMoveDown: canMove(parsed, index, 1),
    canRemove: removable,
    removeHint: info.role === "group" ? "Remove this section heading. Its items stay, in the section above." : undefined,
  };
}

function rowsFor(parsed: Parsed): OutlineRow[] {
  const grouped = underHeading(parsed);
  return parsed.infos.flatMap((info, index) =>
    info.fields.length ? [rowFor(parsed, index, grouped[index])] : [],
  );
}

function lineIndex(parsed: Parsed, key: string): number | null {
  const match = /^L(\d+)$/.exec(key);
  const index = match ? Number(match[1]) : -1;
  return index > parsed.header && index < parsed.lines.length ? index : null;
}

function setField(spec: LineFamilySpec, parsed: Parsed, index: number, name: string, value: string): string[] {
  const line = parsed.lines[index];
  const field = parsed.infos[index].fields.find((candidate) => candidate.name === name);
  if (!field) return parsed.lines;
  const text = field.write ? field.write(value) : spec.clean(value) || "…";
  const lines = [...parsed.lines];
  lines[index] = line.slice(0, field.start) + text + line.slice(field.end);
  return lines;
}

function moveLines(parsed: Parsed, index: number, direction: -1 | 1): string[] {
  const lines = [...parsed.lines];
  if (parsed.infos[index].role === "item") {
    const target = itemTarget(parsed, index, direction)!;
    const [line] = lines.splice(index, 1);
    lines.splice(target, 0, line);
    return lines;
  }
  const [start, end] = groupBlock(parsed, index);
  const [otherStart, otherEnd] = groupTarget(parsed, index, direction)!;
  const mine = lines.slice(start, end);
  const other = lines.slice(otherStart, otherEnd);
  const first = Math.min(start, otherStart);
  const ordered = isUp(direction) ? [...mine, ...other] : [...other, ...mine];
  lines.splice(first, mine.length + other.length, ...ordered);
  return lines;
}

/** The line after which content is appended: the last line that is not blank. */
function lastContent(parsed: Parsed): number {
  for (let index = parsed.lines.length - 1; index > parsed.header; index--) {
    if (parsed.lines[index].trim()) return index;
  }
  return parsed.header;
}

function addLines(spec: LineFamilySpec, parsed: Parsed, kind: string, key?: string): string[] {
  const lines = [...parsed.lines];
  if (kind === "group" && spec.newGroup) {
    const at = lastContent(parsed) + 1;
    lines.splice(at, 0, spec.newGroup(), spec.newItem(lines, at - 1));
    return lines;
  }
  const anchor = key ? lineIndex(parsed, key) : null;
  const after = anchor === null ? lastContent(parsed) : parsed.infos[anchor].role === "group" ? groupBlock(parsed, anchor)[1] - 1 : anchor;
  lines.splice(after + 1, 0, spec.newItem(lines, after));
  return lines;
}

function removeLine(spec: LineFamilySpec, parsed: Parsed, index: number): string[] | null {
  const role = parsed.infos[index].role;
  if (role !== "item" && role !== "group") return null;
  const gone = new Set([index, ...(role === "item" ? (spec.alsoRemove?.(parsed.lines, index) ?? []) : [])]);
  return parsed.lines.filter((_, at) => !gone.has(at));
}

function change(spec: LineFamilySpec, parsed: Parsed, edit: OutlineEdit): string[] | null {
  if (edit.type === "add") return addLines(spec, parsed, edit.kind, edit.key);
  const index = lineIndex(parsed, edit.key);
  if (index === null) return null;
  if (edit.type === "set") return setField(spec, parsed, index, edit.field, edit.value);
  if (edit.type === "remove") return removeLine(spec, parsed, index);
  return canMove(parsed, index, edit.direction) ? moveLines(parsed, index, edit.direction) : null;
}

function lineFamily(spec: LineFamilySpec): OutlineFamily {
  return {
    header: spec.header,
    outline(source: string): DiagramOutline | null {
      const parsed = parse(spec, source);
      if (!parsed) return null;
      const rows = rowsFor(parsed).map((row) => ({
        ...row,
        add: row.kind === "Section" || row.kind === spec.itemKind ? spec.itemAdd : undefined,
      }));
      return { noun: spec.noun, hint: spec.hint, rows, adds: spec.groupAdd ? [spec.itemAdd, spec.groupAdd] : [spec.itemAdd] };
    },
    apply(source: string, edit: OutlineEdit): string {
      const parsed = parse(spec, source);
      const lines = parsed ? change(spec, parsed, edit) : null;
      return lines ? lines.join("\n") : source;
    },
  };
}

export const lineOutlines: OutlineFamily[] = [pie, gantt, journey, quadrant, sequence, block].map(lineFamily);
