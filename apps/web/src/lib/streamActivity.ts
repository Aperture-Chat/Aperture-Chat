/** What the chat API reports doing for a streamed reply.
 *
 * `/api/chat/complete` streams `data: {"activity": {...}}` events next to the
 * text deltas: what was gathered before the model started (knowledge, web,
 * tools, attachments, memories), each continuation round, content-rule
 * screening, the requirement checks run on the finished reply, and what
 * Hermes saved. They are parsed once here, at the wire boundary, into a typed
 * union; anything malformed is dropped rather than guessed at.
 */

export type StreamToolCall = { name: string; ok: boolean };
export type StreamRequirementCheck = { label: string; met: boolean };

const NAMED_FALLBACK_REASONS = ["unavailable", "failed", "empty"] as const;

/** Why another model answered a reply. */
export type FallbackWhy = "filter" | (typeof NAMED_FALLBACK_REASONS)[number];

export type ChatStreamActivity =
  | { kind: "agent"; name: string }
  /** What the chat's folder gave the reply. `turnedOff` names its knowledge
   * bases that are switched off; `unavailable` counts those the person can no
   * longer open. */
  | { kind: "folder"; name: string; notes: boolean; knowledge: number; turnedOff: string[]; unavailable: number }
  /** Personal data was concealed in the saved chat. `hiddenFromModel`: the
   * model, too, was given only the concealed text (true) or read the real
   * values (false); absent when the reply did not say. */
  | { kind: "privacy"; hiddenFromModel?: boolean }
  | { kind: "knowledge"; passages: number; sources: number }
  | { kind: "web"; results: number; engine: string }
  | { kind: "web-provider" }
  /** The reply's web search did not succeed, and it was written without web
   * results. `engine` is the engine's id and `reason` a few plain words that
   * read after its name; either is empty when the reply did not say. */
  | { kind: "web-failed"; engine: string; reason: string }
  | { kind: "fetch"; pages: number }
  | { kind: "tools"; servers: number; calls: StreamToolCall[] }
  | { kind: "attachments"; files: number; images: number }
  | { kind: "memory"; recalled: number; companion: number }
  | { kind: "skills"; skills: number; templates: number }
  | { kind: "requirements-noted"; count: number }
  | { kind: "requirements-checked"; checks: StreamRequirementCheck[] }
  | { kind: "screen-hold" }
  | { kind: "screen-done" }
  | { kind: "continue"; round: number }
  /** The provider's safety filter withheld a turn and it was asked again.
   * `servedBy` names the upstream that ran the filter, empty when unknown. */
  | { kind: "provider-filter"; attempt: number; servedBy: string }
  /** Another model answered. `why`: the provider's filter kept withholding
   * the reply, the upstream that serves the first model was unavailable, the
   * first model failed (an error, a dropped connection), or it returned
   * nothing. `continued`: the first model had written part of the reply, and
   * the other went on from it. */
  | { kind: "model-fallback"; from: string; to: string; servedBy: string; why: FallbackWhy; continued: boolean }
  | { kind: "hermes"; memories: number; skills: string[]; automations: string[] }
  /** The reply paused to ask the user this many questions. */
  | { kind: "ask"; questions: number }
  /** A research step the reply took on its own: another search, a page read,
   * or a calculation. `about` is what it looked for, empty when withheld. */
  | { kind: "step"; number: number; do: string; ok: boolean; found: number; about: string }
  /** Client-side: the user answered the questions, or left them to the assistant. */
  | { kind: "answered"; questions: number; summary: string; delegated: boolean }
  /** Client-side: the stream dropped and the browser resumed it. */
  | { kind: "resume"; attempt: number };

type Raw = Record<string, unknown>;
type Parser = (raw: Raw) => ChatStreamActivity | null;

/** A non-negative whole number, or null when present but malformed. A missing
 * value reads as zero. */
function count(value: unknown): number | null {
  if (value === undefined) return 0;
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => text(item) !== null) : [];
}

/** Object entries of a list; their fields are checked by each caller. */
function records(value: unknown): Raw[] {
  return Array.isArray(value) ? value.filter((item): item is Raw => item !== null && typeof item === "object") : [];
}

/** Every listed count must be well formed; the result maps names to values. */
function counts<K extends string>(raw: Raw, keys: K[]): Record<K, number> | null {
  const values = {} as Record<K, number>;
  for (const key of keys) {
    const value = count(raw[key]);
    if (value === null) return null;
    values[key] = value;
  }
  return values;
}

function parseTools(raw: Raw): ChatStreamActivity | null {
  const servers = count(raw.servers);
  if (servers === null) return null;
  const calls = records(raw.calls)
    .filter((call) => text(call.name) !== null && typeof call.ok === "boolean")
    .map((call) => ({ name: String(call.name), ok: Boolean(call.ok) }));
  return { kind: "tools", servers, calls };
}

function parseRequirements(raw: Raw): ChatStreamActivity | null {
  if (raw.phase === "noted") {
    const noted = count(raw.count);
    return noted ? { kind: "requirements-noted", count: noted } : null;
  }
  if (raw.phase !== "checked") return null;
  const checks = records(raw.checks)
    .filter((check) => text(check.label) !== null && typeof check.met === "boolean")
    .map((check) => ({ label: String(check.label), met: Boolean(check.met) }));
  return { kind: "requirements-checked", checks };
}

/** The longest a failed search's reason is shown. */
const MAX_REASON = 120;

/** Text on one line, cut short with a mark that it was cut; empty when it is not text. */
function oneLine(value: unknown): string {
  if (typeof value !== "string") return "";
  const line = value.replace(/\s+/g, " ").trim();
  return line.length > MAX_REASON ? `${line.slice(0, MAX_REASON - 1)}…` : line;
}

function parseWeb(raw: Raw): ChatStreamActivity | null {
  if (raw.failed === true) return { kind: "web-failed", engine: oneLine(raw.engine), reason: oneLine(raw.reason) };
  if (raw.provider === true) return { kind: "web-provider" };
  const results = count(raw.results);
  if (results === null) return null;
  return { kind: "web", results, engine: text(raw.engine) ?? "" };
}

function parseStep(raw: Raw): ChatStreamActivity | null {
  const number = count(raw.number);
  const found = count(raw.found);
  const done = text(raw.do);
  if (!number || found === null || done === null || typeof raw.ok !== "boolean") return null;
  return { kind: "step", number, do: done, ok: raw.ok, found, about: text(raw.about) || "" };
}

const PARSERS: Record<string, Parser> = {
  agent: (raw) => {
    const name = text(raw.name);
    return name ? { kind: "agent", name } : null;
  },
  folder: (raw) => {
    const name = text(raw.name);
    const values = counts(raw, ["knowledge", "unavailable"]);
    if (!name || !values) return null;
    return { kind: "folder", name, notes: raw.notes === true, turnedOff: strings(raw.turned_off), ...values };
  },
  privacy: (raw) =>
    typeof raw.hidden_from_model === "boolean"
      ? { kind: "privacy", hiddenFromModel: raw.hidden_from_model }
      : { kind: "privacy" },
  knowledge: (raw) => {
    const values = counts(raw, ["passages", "sources"]);
    return values && { kind: "knowledge", ...values };
  },
  web: parseWeb,
  fetch: (raw) => {
    const values = counts(raw, ["pages"]);
    return values && { kind: "fetch", ...values };
  },
  tools: parseTools,
  attachments: (raw) => {
    const values = counts(raw, ["files", "images"]);
    return values && { kind: "attachments", ...values };
  },
  memory: (raw) => {
    const values = counts(raw, ["recalled", "companion"]);
    return values && { kind: "memory", ...values };
  },
  skills: (raw) => {
    const values = counts(raw, ["skills", "templates"]);
    return values && { kind: "skills", ...values };
  },
  requirements: parseRequirements,
  screen: (raw) =>
    raw.phase === "hold" ? { kind: "screen-hold" } : raw.phase === "done" ? { kind: "screen-done" } : null,
  continue: (raw) => {
    const round = count(raw.round);
    return round ? { kind: "continue", round } : null;
  },
  "provider-filter": (raw) => {
    const attempt = count(raw.attempt);
    return attempt ? { kind: "provider-filter", attempt, servedBy: text(raw.served_by) ?? "" } : null;
  },
  "model-fallback": (raw) => {
    const from = text(raw.from);
    const to = text(raw.to);
    if (!from || !to) return null;
    // The API names every reason but the filter, which is the one it began with.
    const why = NAMED_FALLBACK_REASONS.find((reason) => reason === raw.reason) ?? "filter";
    return { kind: "model-fallback", from, to, servedBy: text(raw.served_by) ?? "", why, continued: raw.continued === true };
  },
  ask: (raw) => {
    const questions = count(raw.questions);
    return questions ? { kind: "ask", questions } : null;
  },
  step: parseStep,
  hermes: (raw) => {
    const memories = count(raw.memories);
    if (memories === null) return null;
    return { kind: "hermes", memories, skills: strings(raw.skills), automations: strings(raw.automations) };
  },
};

export function parseStreamActivity(raw: unknown): ChatStreamActivity | null {
  // An array or primitive has no string kind, so it falls through to null.
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Raw;
  const parser = typeof record.kind === "string" ? PARSERS[record.kind] : undefined;
  return parser ? parser(record) : null;
}

/** Who gave a reply: the model that answered instead when the chosen one
 * failed, else the chosen one. */
export function answeredBy(chosen: string, activity: ChatStreamActivity[] = []): string {
  for (const reported of activity) {
    if (reported.kind === "model-fallback") return reported.to;
  }
  return chosen;
}
