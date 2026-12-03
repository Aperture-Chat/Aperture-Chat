/** Timeline editing: sections, dates, and events read from the source the
 * way Aperture's timeline renderer reads them, changed as data, and written
 * back as a clean timeline. */

import { parseMermaidTimeline, type TimelineModel, type TimelinePeriod } from "./mermaidTimeline";
import {
  isUp,
  modelFamily,
  oneLine,
  swap,
  type DiagramOutline,
  type OutlineEdit,
  type OutlineFamily,
  type OutlineRow,
} from "./diagramOutlineTypes";

const HEADER = /^\s*timeline\b/i;
/** Stands in for an empty name, so a cleared field never turns a date into
 * an event or a section into no section while the reader is still typing. */
const BLANK = "…";

type Place = { s: number; p?: number; e?: number };

function keyFor(place: Place): string {
  return [`s${place.s}`, place.p === undefined ? "" : `.p${place.p}`, place.e === undefined ? "" : `.e${place.e}`].join("");
}

function placeOf(key: string): Place | null {
  const match = /^s(\d+)(?:\.p(\d+)(?:\.e(\d+))?)?$/.exec(key);
  if (!match) return null;
  return {
    s: Number(match[1]),
    p: match[2] === undefined ? undefined : Number(match[2]),
    e: match[3] === undefined ? undefined : Number(match[3]),
  };
}

function eventText(value: string): string {
  // The renderer splits an event at ": ", so the words keep a dash instead.
  return oneLine(value).replace(/:\s+/g, " — ").trim() || BLANK;
}

function periodText(value: string): string {
  return oneLine(value).replace(/\s+:(?=\s|$)/g, " –").replace(/^[:#%]+/, "").trim() || BLANK;
}

function nameText(value: string): string {
  return oneLine(value).trim() || BLANK;
}

/** Every date in reading order, with where it lives. */
function allPeriods(model: TimelineModel): Array<{ s: number; p: number }> {
  return model.sections.flatMap((section, s) => section.periods.map((_, p) => ({ s, p })));
}

function neighbourPeriod(model: TimelineModel, s: number, p: number, direction: -1 | 1) {
  const periods = allPeriods(model);
  const at = periods.findIndex((place) => place.s === s && place.p === p);
  return periods[at + direction] ?? null;
}

const TITLE_ROW = (title: string): OutlineRow => ({
  key: "title",
  kind: "Title",
  depth: 0,
  fields: [{ name: "text", label: "Timeline title", value: title }],
  canMoveUp: false,
  canMoveDown: false,
  canRemove: false,
});

function sectionRow(model: TimelineModel, s: number, name: string): OutlineRow {
  return {
    key: keyFor({ s }),
    kind: "Section",
    depth: 0,
    fields: [{ name: "text", label: "Section", value: name }],
    canMoveUp: s > 0 && model.sections[s - 1].name !== null,
    canMoveDown: s < model.sections.length - 1,
    canRemove: true,
    removeHint: "Remove this section heading. Its dates stay, in the section above.",
    add: { kind: "period", label: "Add a date to this section" },
  };
}

function periodRow(model: TimelineModel, s: number, p: number, depth: number): OutlineRow {
  const section = model.sections[s];
  return {
    key: keyFor({ s, p }),
    kind: "Date",
    depth,
    fields: [{ name: "text", label: "Date or period", value: section.periods[p].period }],
    canMoveUp: p > 0 || s > 0,
    canMoveDown: p < section.periods.length - 1 || s < model.sections.length - 1,
    canRemove: true,
    removeHint: "Remove this date and its events.",
    add: { kind: "event", label: "Add an event to this date" },
  };
}

function eventRow(model: TimelineModel, place: Required<Place>, depth: number): OutlineRow {
  const events = model.sections[place.s].periods[place.p].events;
  return {
    key: keyFor(place),
    kind: "Event",
    depth,
    fields: [{ name: "text", label: "Event", value: events[place.e] }],
    canMoveUp: place.e > 0 || neighbourPeriod(model, place.s, place.p, -1) !== null,
    canMoveDown: place.e < events.length - 1 || neighbourPeriod(model, place.s, place.p, 1) !== null,
    canRemove: true,
    add: { kind: "event", label: "Add an event after this one" },
  };
}

function rowsFor(model: TimelineModel): OutlineRow[] {
  const rows: OutlineRow[] = [TITLE_ROW(model.title)];
  model.sections.forEach((section, s) => {
    const depth = section.name === null ? 0 : 1;
    if (section.name !== null) rows.push(sectionRow(model, s, section.name));
    section.periods.forEach((period, p) => {
      rows.push(periodRow(model, s, p, depth));
      period.events.forEach((_, e) => rows.push(eventRow(model, { s, p, e }, depth + 1)));
    });
  });
  return rows;
}

function write(model: TimelineModel, header: string): string[] {
  const lines = [header.trim()];
  if (model.title.trim()) lines.push(`    title ${model.title.trim()}`);
  for (const section of model.sections) {
    if (section.name !== null) lines.push(`    section ${section.name}`);
    const indent = section.name !== null ? "      " : "    ";
    for (const period of section.periods) {
      const [first, ...rest] = period.events;
      lines.push(first === undefined ? `${indent}${period.period}` : `${indent}${period.period} : ${first}`);
      const pad = `${indent}${" ".repeat(period.period.length)}`;
      for (const event of rest) lines.push(`${pad} : ${event}`);
    }
  }
  return lines;
}

function setPlaceText(model: TimelineModel, place: Place, value: string): boolean {
  const section = model.sections[place.s];
  if (place.p === undefined) {
    if (!section || section.name === null) return false;
    section.name = nameText(value);
    return true;
  }
  const period = section?.periods[place.p];
  if (!period) return false;
  if (place.e === undefined) {
    period.period = periodText(value);
    return true;
  }
  if (place.e >= period.events.length) return false;
  period.events[place.e] = eventText(value);
  return true;
}

function setText(model: TimelineModel, key: string, value: string): boolean {
  if (key !== "title") {
    const place = placeOf(key);
    return place !== null && setPlaceText(model, place, value);
  }
  model.title = oneLine(value).trim();
  return true;
}

function moveEvent(model: TimelineModel, place: Required<Place>, direction: -1 | 1): boolean {
  const events = model.sections[place.s]?.periods[place.p]?.events;
  if (!events || place.e >= events.length) return false;
  if (swap(events, place.e, place.e + direction)) return true;
  const next = neighbourPeriod(model, place.s, place.p, direction);
  if (!next) return false;
  const [event] = events.splice(place.e, 1);
  const target = model.sections[next.s].periods[next.p].events;
  if (isUp(direction)) target.push(event);
  else target.unshift(event);
  return true;
}

function movePeriod(model: TimelineModel, s: number, p: number, direction: -1 | 1): boolean {
  const periods = model.sections[s]?.periods;
  if (!periods || p >= periods.length) return false;
  if (swap(periods, p, p + direction)) return true;
  const target = model.sections[s + direction];
  if (!target) return false;
  const [period] = periods.splice(p, 1);
  if (isUp(direction)) target.periods.push(period);
  else target.periods.unshift(period);
  return true;
}

function moveSection(model: TimelineModel, s: number, direction: -1 | 1): boolean {
  const other = model.sections[s + direction];
  if (model.sections[s]?.name == null || other?.name == null) return false;
  return swap(model.sections, s, s + direction);
}

function move(model: TimelineModel, key: string, direction: -1 | 1): boolean {
  const place = placeOf(key);
  if (!place) return false;
  if (place.e !== undefined) return moveEvent(model, place as Required<Place>, direction);
  if (place.p !== undefined) return movePeriod(model, place.s, place.p, direction);
  return moveSection(model, place.s, direction);
}

/** A section heading goes; its dates join the section above, or stand
 * without a heading when it was the first. */
function removeHeading(model: TimelineModel, s: number): boolean {
  const section = model.sections[s];
  if (section?.name == null) return false;
  const above = model.sections[s - 1];
  if (above) {
    above.periods.push(...section.periods);
    model.sections.splice(s, 1);
  } else {
    section.name = null;
  }
  return true;
}

function remove(model: TimelineModel, key: string): boolean {
  const place = placeOf(key);
  if (!place) return false;
  if (place.p === undefined) return removeHeading(model, place.s);
  const periods = model.sections[place.s]?.periods;
  const period = periods?.[place.p];
  if (!periods || !period) return false;
  if (place.e === undefined) {
    periods.splice(place.p, 1);
    return true;
  }
  return period.events.splice(place.e, 1).length > 0;
}

const newPeriod = (): TimelinePeriod => ({ period: "New date", events: ["New event"] });

function addPeriod(model: TimelineModel, place: Place | null) {
  const section = place ? model.sections[place.s] : model.sections.at(-1);
  if (!section) return false;
  const at = place?.p === undefined ? section.periods.length : place.p + 1;
  section.periods.splice(at, 0, newPeriod());
  return true;
}

/** An event goes after the event it comes from, at the end of the date it
 * comes from, or at the end of the last date. */
function addEvent(model: TimelineModel, place: Place | null) {
  const where: Place | undefined = place ?? allPeriods(model).at(-1);
  const period = where?.p === undefined ? undefined : model.sections[where.s]?.periods[where.p];
  if (!where || !period) return false;
  const at = where.e === undefined ? period.events.length : where.e + 1;
  period.events.splice(at, 0, "New event");
  return true;
}

function add(model: TimelineModel, kind: string, key?: string): boolean {
  const place = key === undefined ? null : placeOf(key);
  if (key !== undefined && !place) return false;
  if (kind === "section") {
    model.sections.push({ name: "New section", periods: [newPeriod()] });
    return true;
  }
  if (kind === "period") return addPeriod(model, place);
  if (kind === "event") return addEvent(model, place);
  return false;
}

function change(model: TimelineModel, edit: OutlineEdit): boolean {
  switch (edit.type) {
    case "set":
      return setText(model, edit.key, edit.value);
    case "move":
      return move(model, edit.key, edit.direction);
    case "remove":
      return remove(model, edit.key);
    case "add":
      return add(model, edit.kind, edit.key);
  }
}

export const timelineOutline: OutlineFamily = modelFamily({
  header: HEADER,
  read: parseMermaidTimeline,
  change,
  write,
  outline(model: TimelineModel): DiagramOutline {
    return {
      noun: "Events",
      hint: "Rename the title, sections, dates, and events, move them up or down (into the next date or section), add new ones, or remove them.",
      rows: rowsFor(model),
      adds: [
        { kind: "period", label: "Add date" },
        { kind: "section", label: "Add section" },
      ],
    };
  },
});
