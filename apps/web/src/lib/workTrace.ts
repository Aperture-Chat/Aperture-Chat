/** The chat work trace: what Aperture actually did for one reply.
 *
 * Nothing here is a preset script. A trace starts with the route the user
 * chose, grows with the facts the API streams (knowledge found, web results,
 * tool calls, continuation rounds, screening), discovers steps from the reply
 * as it streams (sections being drafted, code with live line counts,
 * diagrams, tables, images), and ends with checks run on the finished reply.
 *
 * Steps persist through the API's strict {id, label, detail} schema, so a
 * step's kind travels in its id as `<kind>:<slug>`. readTrace parses that once
 * into a typed step; ids from the older preset trace map onto kinds so saved
 * chats keep rendering.
 */

import { markerEntryLabel, parseMarkerBracket, type MarkerEntry, type MarkerLetter } from "./citationTargets";
import { parseMarkdownBlocks, resolveDiagramBlock, type MarkdownBlock } from "./markdown";
import { parseStewardDiagram, parseStructuredSummaryDiagram } from "./stewardDiagram";
import type { ChatStreamActivity, FallbackWhy } from "./streamActivity";
import type { ChatActivityTraceStep, ChatCitation, ChatMessage } from "./types";

export type TraceKind =
  | "route"
  | "agent"
  | "context"
  | "knowledge"
  | "web"
  | "fetch"
  | "attachments"
  | "memory"
  | "tools"
  | "skills"
  | "calc"
  | "plan"
  | "privacy"
  | "screen"
  | "think"
  | "write"
  | "code"
  | "diagram"
  | "table"
  | "image"
  | "continue"
  | "resume"
  | "ask"
  | "answer"
  | "check"
  | "flag"
  | "save"
  | "done";

export type TraceStep = { id: string; kind: TraceKind; label: string; detail?: string };

const TRACE_KINDS = new Set<string>([
  "route", "agent", "context", "knowledge", "web", "fetch", "attachments", "memory", "tools", "skills",
  "calc", "plan", "privacy", "screen", "think", "write", "code", "diagram", "table", "image", "continue",
  "resume", "ask", "answer", "check", "flag", "save", "done",
]);

/** Ids from the preset trace saved before this one. `validator` claimed a
 * quality gate that never ran on a streamed chat reply, so it is dropped. */
const LEGACY_KINDS: Record<string, TraceKind | null> = {
  route: "route",
  context: "context",
  web: "web",
  knowledge: "knowledge",
  tools: "tools",
  attachments: "attachments",
  scope: "plan",
  visuals: "image",
  generate: "write",
  validator: null,
  finalize: "done",
};

/** Steps that can legitimately happen more than once in one reply. */
const REPEATABLE_KINDS = new Set<TraceKind>(["continue"]);

const CONTENT_KINDS = new Set<TraceKind>(["write", "code", "diagram", "table", "image"]);

/* ------------------------------------------------------------------ */
/* Small text helpers                                                  */
/* ------------------------------------------------------------------ */

function plural(count: number, singular: string, many = `${singular}s`): string {
  return `${count.toLocaleString()} ${count === 1 ? singular : many}`;
}

export function sentenceList(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join("");
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`;
}

function stepOf(id: string, label: string, detail?: string): ChatActivityTraceStep {
  return detail ? { id, label, detail } : { id, label };
}

function kindOf(id: string): TraceKind | null {
  if (!id.includes(":")) return id in LEGACY_KINDS ? LEGACY_KINDS[id]! : "context";
  const prefix = id.split(":")[0]!;
  return TRACE_KINDS.has(prefix) ? (prefix as TraceKind) : "context";
}

/** The one rounding every length of time in a trace goes through. */
function wholeSeconds(ms: number): number {
  return Math.max(0, Math.round(ms / 1000));
}

/** Something that has finished took time, so it never reads as "0s". */
function finishedSeconds(ms: number): number {
  return Math.max(1, wholeSeconds(ms));
}

/* ------------------------------------------------------------------ */
/* The wait before a reply                                             */
/* ------------------------------------------------------------------ */

const FIRST_WORDS_ID = "think:first-token";

/** The wait is all that is measured. No provider reports how it divides
 * between searching, reading, queueing, and reasoning, so the step never
 * says the model thought for that long. */
const WAIT_DETAIL = "This time includes gathering and reading sources, and any reasoning the model did.";

function waitStep(id: string, seconds: number): ChatActivityTraceStep {
  const label = id === FIRST_WORDS_ID ? `Started writing after ${seconds}s` : `Reply came back after ${seconds}s`;
  return stepOf(id, label, WAIT_DETAIL);
}

/** How long a reply waited: before its first words (`think:first-token`), or,
 * under any other id, before the whole of it came back. */
export function waitedStep(id: string, waitedMs: number): ChatActivityTraceStep {
  return waitStep(id, finishedSeconds(waitedMs));
}

/** The wait step as traces saved it before it said what it measures. */
const OLD_WAIT_LABEL = /^Thought for (\d+)s$/;

function waitAsRead(step: ChatActivityTraceStep): ChatActivityTraceStep {
  const seconds = step.id.startsWith("think:") ? OLD_WAIT_LABEL.exec(step.label)?.[1] : undefined;
  return seconds ? waitStep(step.id, Number(seconds)) : step;
}

/* ------------------------------------------------------------------ */
/* What the privacy step claims                                        */
/* ------------------------------------------------------------------ */

const PRIVACY_ID = "privacy:prompt";
const PRIVACY_HIDDEN = "The model was given placeholders, never the real values.";
const PRIVACY_SHOWN = "The model was given the real values for this reply. Only the saved chat hides them.";
const PRIVACY_UNSAID = "The saved chat hides the personal data.";

/** Whether the model also saw only placeholders is a workspace switch, so the
 * step says it only when the reply reported it. */
function privacyStep(hiddenFromModel?: boolean): ChatActivityTraceStep {
  const detail = hiddenFromModel === undefined ? PRIVACY_UNSAID : hiddenFromModel ? PRIVACY_HIDDEN : PRIVACY_SHOWN;
  return stepOf(PRIVACY_ID, "Concealed personal data in your message", detail);
}

/** The detail every privacy step was saved with before the reply reported the
 * switch: it was written whether or not the model saw placeholders. */
const OLD_PRIVACY_DETAIL = "The model saw placeholders, not the original values.";

function privacyAsRead(step: ChatActivityTraceStep): ChatActivityTraceStep {
  return step.id === PRIVACY_ID && step.detail === OLD_PRIVACY_DETAIL ? { ...step, detail: PRIVACY_UNSAID } : step;
}

/* ------------------------------------------------------------------ */
/* A web search that failed                                            */
/* ------------------------------------------------------------------ */

const ROUTE_ID = "route:model";
const ROUTE_WITH = "With ";
const WEB_OPTION = "web search";
const WEB_FAILED_ID = "flag:web-search";
const NO_WEB_RESULTS = "This reply was written without web results.";
const WEB_DID_NOT_SUCCEED = "Web search was on, but no search results could be retrieved.";

/** What the route step says the reply was sent with. */
function routeDetail(options: string[]): string | undefined {
  return options.length ? `${ROUTE_WITH}${sentenceList(options)}` : undefined;
}

/** The options a route step's detail lists; none when it is not such a list. */
function listedOptions(detail = ""): string[] {
  return detail.startsWith(ROUTE_WITH) ? detail.slice(ROUTE_WITH.length).split(/, and | and |, /) : [];
}

/** The route step of a reply whose web search failed: it no longer lists web
 * search among what the reply had, and says Web was on all the same. */
function routeWithoutWeb(route: ChatActivityTraceStep): ChatActivityTraceStep {
  const options = listedOptions(route.detail);
  if (!options.includes(WEB_OPTION)) return route;
  const rest = routeDetail(options.filter((option) => option !== WEB_OPTION));
  return { ...route, detail: rest ? `${rest}. ${WEB_DID_NOT_SUCCEED}` : WEB_DID_NOT_SUCCEED };
}

/** A trace that flags a failed web search does not also claim, on its route
 * step, that the reply had web search. Applying it twice changes nothing. */
function withWebFailureNoted(trace: ChatActivityTraceStep[]): ChatActivityTraceStep[] {
  if (!trace.some((step) => step.id === WEB_FAILED_ID)) return trace;
  return trace.map((step) => (step.id === ROUTE_ID ? routeWithoutWeb(step) : step));
}

/* ------------------------------------------------------------------ */
/* A dropped connection                                                */
/* ------------------------------------------------------------------ */

const RECONNECTING = "Connection lost — trying to reconnect";
const RECONNECTED = "Connection dropped — resumed where it left off";
const TRY_COUNT = /^(?:Try|Attempt) (\d+)$/;

function isReconnecting(step: { id: string; label: string }): boolean {
  return kindOf(step.id) === "resume" && step.label === RECONNECTING;
}

/** Another attempt is starting. Attempts at the same drop share one step, which
 * counts them; whether one worked is known only once the reply moves again. */
function withReconnectAttempt(trace: ChatActivityTraceStep[], id: string): ChatActivityTraceStep[] {
  const open = trace.find(isReconnecting);
  if (!open) return [...trace, stepOf(uniqueId(trace, id), RECONNECTING, "Attempt 1")];
  const tries = Number(TRY_COUNT.exec(open.detail ?? "")?.[1] ?? 1) + 1;
  return trace.map((step) => (step === open ? stepOf(open.id, RECONNECTING, `Attempt ${tries}`) : step));
}

/** The reply moved again, so the attempt being made did reconnect. */
function withReconnected(trace: ChatActivityTraceStep[]): ChatActivityTraceStep[] {
  if (!trace.some(isReconnecting)) return trace;
  return trace.map((step) =>
    isReconnecting(step) ? stepOf(step.id, RECONNECTED, step.detail?.replace(TRY_COUNT, "On attempt $1")) : step,
  );
}

/* ------------------------------------------------------------------ */
/* Reading and merging stored steps                                    */
/* ------------------------------------------------------------------ */

/** Stored steps → typed steps (the boundary for persisted traces). A step
 * saved with wording that claimed more than was known is shown with today's
 * wording; storage is never rewritten. */
export function readTrace(steps: ChatActivityTraceStep[] = []): TraceStep[] {
  const read: TraceStep[] = [];
  for (const saved of withWebFailureNoted(steps)) {
    const kind = kindOf(saved.id);
    if (kind === null) continue;
    const step = privacyAsRead(waitAsRead(saved));
    read.push(step.detail ? { id: step.id, kind, label: step.label, detail: step.detail } : { id: step.id, kind, label: step.label });
  }
  return read;
}

/** Updates steps that already exist in place and appends new ones. */
function mergeSteps(trace: ChatActivityTraceStep[], steps: ChatActivityTraceStep[]): ChatActivityTraceStep[] {
  const byId = new Map(trace.map((step) => [step.id, step]));
  for (const step of steps) byId.set(step.id, step);
  return [...byId.values()];
}

function uniqueId(trace: ChatActivityTraceStep[], id: string): string {
  if (!trace.some((step) => step.id === id)) return id;
  let suffix = 2;
  while (trace.some((step) => step.id === `${id}-${suffix}`)) suffix += 1;
  return `${id}-${suffix}`;
}

/* ------------------------------------------------------------------ */
/* Route (send time)                                                   */
/* ------------------------------------------------------------------ */

export type TraceStart = {
  modelLabel: string;
  knowledge: number;
  tools: number;
  web: boolean;
  attachments: number;
};

/** The one thing known for certain at send time: where the request went,
 * with what the user switched on. Everything else is reported as it happens. */
export function startTrace(start: TraceStart): ChatActivityTraceStep[] {
  const parts = [
    start.knowledge > 0 ? plural(start.knowledge, "knowledge source") : "",
    start.web ? WEB_OPTION : "",
    start.tools > 0 ? plural(start.tools, "tool") : "",
    start.attachments > 0 ? plural(start.attachments, "attachment") : "",
  ].filter(Boolean);
  return [stepOf(ROUTE_ID, `Sent to ${start.modelLabel}`, routeDetail(parts))];
}

/* ------------------------------------------------------------------ */
/* Server-reported activity                                            */
/* ------------------------------------------------------------------ */

const ENGINE_LABELS: Record<string, string> = {
  searxng: "SearXNG",
  duckduckgo: "DuckDuckGo",
  openai: "OpenAI",
  anthropic: "Anthropic",
  openrouter: "OpenRouter",
};

function webSteps(results: number, engine: string): ChatActivityTraceStep[] {
  if (results === 0) return [stepOf("web:search", "Searched the web", "No results found.")];
  const via = engine ? `Via ${ENGINE_LABELS[engine] ?? engine}` : undefined;
  return [stepOf("web:search", `Searched the web · ${plural(results, "result")}`, via)];
}

/** The search did not succeed: who failed and why, then what that means for
 * the reply. With no reason given, only what it means. */
function webFailedSteps(engine: string, reason: string): ChatActivityTraceStep[] {
  const cause = webFailureCause(engine, reason);
  return [stepOf(WEB_FAILED_ID, "Could not search the web", `${cause ? `${cause}. ` : ""}${NO_WEB_RESULTS}`)];
}

/** Who failed to search and why, as a clause with no full stop ("DuckDuckGo
 * took too long to answer"). Empty when the server gave no reason. */
export function webFailureCause(engine: string, reason: string): string {
  if (!reason) return "";
  const name = engine ? (ENGINE_LABELS[engine] ?? engine) : "The search engine";
  return `${name} ${reason.replace(/\.+$/, "")}`;
}

function knowledgeSteps(passages: number, sources: number): ChatActivityTraceStep[] {
  if (passages === 0) return [stepOf("knowledge:hits", "Searched workspace knowledge", "No passages matched this request.")];
  return [
    stepOf("knowledge:hits", `Found ${plural(passages, "passage")} in workspace knowledge`, `From ${plural(sources, "source")}`),
  ];
}

function toolSteps(servers: number, calls: Array<{ name: string; ok: boolean }>): ChatActivityTraceStep[] {
  if (calls.length === 0) return [stepOf("tools:servers", `Connected to ${plural(servers, "tool")}`)];
  return calls.map((call, index) =>
    call.ok
      ? stepOf(`tools:call-${index + 1}`, `Ran ${call.name}`, "Used the result to inform the reply.")
      : stepOf(`flag:tool-${index + 1}`, `${call.name} returned an error`, "The reply was written without that result."),
  );
}

function skillSteps(skills: number, templates: number): ChatActivityTraceStep[] {
  const parts = [skills ? plural(skills, "skill") : "", templates ? plural(templates, "prompt template") : ""];
  return [stepOf("skills:loaded", `Loaded ${sentenceList(parts.filter(Boolean))}`)];
}

function requirementSteps(checks: Array<{ label: string; met: boolean }>): ChatActivityTraceStep[] {
  return checks.map((check, index) =>
    check.met
      ? stepOf(`check:req-${index + 1}`, `Verified: ${check.label}`)
      : stepOf(`flag:req-${index + 1}`, `Not met: ${check.label}`, "Try regenerating or ask a follow-up to include this."),
  );
}

function hermesSteps(memories: number, skills: string[], automations: string[]): ChatActivityTraceStep[] {
  const parts = [
    memories ? plural(memories, "memory", "memories") : "",
    ...skills.map((name) => `skill “${name}”`),
    ...automations.map((name) => `automation “${name}” proposed`),
  ].filter(Boolean);
  return [stepOf("save:hermes", "Hermes saved what it learned", parts.join(" · ") || undefined)];
}

/** A page address without its scheme, `www.`, query, or trailing slash. */
function pageLabel(address: string): string {
  try {
    const url = new URL(address);
    return `${url.hostname.replace(/^www\./, "")}${url.pathname.replace(/\/$/, "")}`;
  } catch {
    return address;
  }
}

type ResearchStep = Extract<ChatStreamActivity, { kind: "step" }>;

/** How each kind of research step reads: the trace kind it is filed under,
 * what it says when it worked, what it says when it found nothing, and what
 * it says when it could not be done. */
const RESEARCH_STEPS: Record<
  string,
  { kind: TraceKind; done: (step: ResearchStep) => [label: string, detail?: string]; failed: (step: ResearchStep) => string }
> = {
  search_knowledge: {
    kind: "knowledge",
    done: ({ found, about }) =>
      found
            ? [`Searched workspace knowledge again · ${plural(found, "passage")}`, about ? `For “${about}”` : undefined]
            : ["Searched workspace knowledge again", about ? `Nothing more matched “${about}”` : "Nothing more matched."],
        failed: () => "Couldn't search workspace knowledge again",
  },
  search_web: {
    kind: "web",
    done: ({ found, about }) =>
      found
        ? [`Searched the web again · ${plural(found, "result")}`, about ? `For “${about}”` : undefined]
        : ["Searched the web again", "No results found."],
    failed: () => "Could not search the web again",
  },
  read_page: {
    kind: "fetch",
    done: ({ about }) => ["Read a web page", about ? pageLabel(about) : undefined],
    failed: () => "Could not read a web page",
  },
  calculate: {
    kind: "calc",
    done: ({ about }) => ["Ran a calculation", about || undefined],
    failed: () => "Couldn't complete a calculation",
  },
  use_tool: {
    kind: "tools",
    done: ({ about }) => [`Used ${about || "a connected tool"}`, "Used the result to inform the reply."],
    failed: ({ about }) => `Could not use ${about || "a connected tool"}`,
  },
};

function researchSteps(step: ResearchStep): ChatActivityTraceStep[] {
  const known = RESEARCH_STEPS[step.do];
  if (!known || !step.ok) {
    const label = known ? known.failed(step) : "Skipped an unavailable step";
    return [stepOf(`flag:step-${step.number}`, label, "The reply was written without it.")];
  }
  return [stepOf(`${known.kind}:step-${step.number}`, ...known.done(step))];
}

/** What the folder of the chat gave the reply, and what of it had to be left
 * out, with where the person can change that. */
function folderSteps({ name, notes, knowledge, turnedOff, unavailable }: Extract<ChatStreamActivity, { kind: "folder" }>): ChatActivityTraceStep[] {
  const used = [notes ? "the notes" : "", knowledge ? plural(knowledge, "knowledge base") : ""].filter(Boolean);
  const leftOut = (id: string, what: string, count: number, why: string) =>
    count
      ? [
          stepOf(
            `flag:folder-${id}`,
            `${what} ${count === 1 ? "is" : "are"} ${why}, so the reply was written without ${count === 1 ? "it" : "them"}`,
            `You can update this in the “${name}” folder settings.`,
          ),
        ]
      : [];
  return [
    ...(used.length ? [stepOf("context:folder", `Used ${sentenceList(used)} from folder “${name}”`)] : []),
    ...leftOut("off", sentenceList(turnedOff), turnedOff.length, "turned off"),
    ...leftOut("closed", `${plural(unavailable, "knowledge base")} in this folder`, unavailable, "no longer accessible"),
  ];
}

/** Everything the API reports. A reconnect is the browser's own doing. */
type ReportedActivity = Exclude<ChatStreamActivity, { kind: "resume" }>;
type StepBuilders = {
  [K in ReportedActivity["kind"]]: (activity: Extract<ReportedActivity, { kind: K }>) => ChatActivityTraceStep[];
};

/** Why another model answered: who kept `from` from answering, in plain words. */
const at = (servedBy: string) => (servedBy ? ` at ${servedBy}` : "");

/** Why the first model did not give the reply; `continued` when it had
 * written part of it before the other model took over. */
const FALLBACK_CAUSE: Record<FallbackWhy, (from: string, servedBy: string, continued: boolean) => string> = {
  filter: (from, servedBy) => `A safety filter${at(servedBy)} blocked ${from}'s reply`,
  unavailable: (from, servedBy, continued) => `${from} was ${continued ? "no longer" : "not"} available${at(servedBy)}`,
  failed: (from, servedBy, continued) => `${from} ran into an error${at(servedBy)}${continued ? " part-way through" : ""}`,
  empty: (from) => `${from} returned an empty reply`,
};

const ACTIVITY_STEPS: StepBuilders = {
  agent: ({ name }) => [stepOf("agent:profile", `Working as ${name}`, "Its instructions, knowledge, and tools apply.")],
  folder: folderSteps,
  privacy: ({ hiddenFromModel }) => [privacyStep(hiddenFromModel)],
  knowledge: ({ passages, sources }) => knowledgeSteps(passages, sources),
  web: ({ results, engine }) => webSteps(results, engine),
  "web-failed": ({ engine, reason }) => webFailedSteps(engine, reason),
  "web-provider": () => [
    stepOf("web:provider", "Searched the web via the model provider", "Sources appear in the reply's citations."),
  ],
  fetch: ({ pages }) => [stepOf("fetch:pages", `Read ${plural(pages, "linked page")}`)],
  tools: ({ servers, calls }) => toolSteps(servers, calls),
  attachments: ({ files, images }) => [
    stepOf("attachments:files", `Read ${plural(files, "attachment")}`, images ? `Including ${plural(images, "image")}` : undefined),
  ],
  memory: ({ recalled, companion }) => [
    stepOf(
      "memory:recall",
      `Recalled ${plural(recalled + companion, "memory", "memories")}`,
      companion ? `${companion} from agent memory` : undefined,
    ),
  ],
  skills: ({ skills, templates }) => skillSteps(skills, templates),
  "requirements-noted": ({ count }) => [
    stepOf("plan:requirements", `Noted ${plural(count, "requirement")} to verify`, "Checked against the finished reply"),
  ],
  "requirements-checked": ({ checks }) => requirementSteps(checks),
  "screen-hold": () => [
    stepOf("screen:hold", "Reviewing the reply against content rules", "It will appear once the check finishes."),
  ],
  "screen-done": () => [stepOf("screen:done", "Checked the reply against content rules")],
  continue: ({ round }) => [stepOf(`continue:r${round}`, "Continued writing past the length limit", `Continuation ${round}`)],
  "provider-filter": ({ attempt, servedBy }) => [
    stepOf(
      `continue:filter${attempt}`,
      servedBy
        ? `A safety filter at ${servedBy} withheld the reply`
        : "The model provider's safety filter withheld the reply",
      `Retried (attempt ${attempt + 1})`,
    ),
  ],
  "model-fallback": ({ from, to, servedBy, why, continued }) => [
    stepOf(
      "route:fallback",
      continued ? `${to} finished the reply` : `${to} answered instead`,
      FALLBACK_CAUSE[why](from, servedBy, continued),
    ),
  ],
  hermes: ({ memories, skills, automations }) => hermesSteps(memories, skills, automations),
  ask: ({ questions }) => [
    stepOf("ask:questions", `Paused to ask you ${plural(questions, "question")}`, "So the reply fits what you need"),
  ],
  step: researchSteps,
  answered: ({ questions, summary, delegated }) => [
    delegated
      ? stepOf("answer:reply", "You left the choices to the assistant", "The assistant will choose the best approach and explain its assumptions.")
      : stepOf("answer:reply", `You answered ${plural(questions, "question")}`, summary || undefined),
  ],
};

function activitySteps(activity: ReportedActivity): ChatActivityTraceStep[] {
  const build = ACTIVITY_STEPS[activity.kind] as (activity: ReportedActivity) => ChatActivityTraceStep[];
  return build(activity);
}

/** A trace ready to have its run's reported activity replayed onto it.
 * Reported facts merge by id, so only continuation rounds, which the run adds
 * anew each time it reports them, are cleared first. */
export function forReplay(trace: ChatActivityTraceStep[] = []): ChatActivityTraceStep[] {
  return trace.filter((step) => kindOf(step.id) !== "continue");
}

/** A reply that paused to ask has no text yet: what was gathered stays, and
 * steps read from its lead-in (now shown with the questions) go. */
export function pausedTrace(trace: ChatActivityTraceStep[] = []): ChatActivityTraceStep[] {
  return trace.filter((step) => !CONTENT_KINDS.has(kindOf(step.id) as TraceKind));
}

/** Adds what the API reported. A repeated fact replaces its step; continuation
 * rounds always add a new one. */
export function recordActivity(trace: ChatActivityTraceStep[], activity: ChatStreamActivity): ChatActivityTraceStep[] {
  if (activity.kind === "resume") return withReconnectAttempt(trace, `resume:a${activity.attempt}`);
  let next = withReconnected(trace);
  for (const step of activitySteps(activity)) {
    const repeatable = REPEATABLE_KINDS.has(kindOf(step.id) as TraceKind);
    next = repeatable ? [...next, { ...step, id: uniqueId(next, step.id) }] : mergeSteps(next, [step]);
  }
  return withWebFailureNoted(next);
}

/* ------------------------------------------------------------------ */
/* Steps discovered from the streamed reply                            */
/* ------------------------------------------------------------------ */

type ContentEvent =
  | { type: "intro" }
  | { type: "section"; title: string }
  | { type: "code"; language: string; lines: number; open: boolean }
  | { type: "diagram"; detail: string }
  | { type: "table"; rows: number }
  | { type: "image"; alt: string };

type EventType = ContentEvent["type"];

const MAX_TITLE = 60;

function cleanTitle(text: string): string {
  const plain = text.replace(/[*_`]/g, "").replace(/\s+#+\s*$/, "").trim();
  return plain.length > MAX_TITLE ? `${plain.slice(0, MAX_TITLE - 1).trimEnd()}…` : plain;
}

function lineCount(text: string): number {
  return text === "" ? 0 : text.split("\n").length;
}

/** Only the last fence can still be open: the reply ends inside it unless its
 * final line is a bare closing fence. */
function endsInsideFence(content: string, blocks: MarkdownBlock[]): boolean {
  if (blocks.at(-1)?.kind !== "code") return false;
  const lastLine = content.trimEnd().split("\n").at(-1)!;
  return !/^\s*(`{3,}|~{3,})\s*$/.test(lastLine);
}

function isHermesBlock(block: MarkdownBlock): boolean {
  return block.kind === "code" && block.language.trim().toLowerCase().startsWith("hermes-");
}

function diagramDetail(language: string, text: string): string | null {
  const diagram = resolveDiagramBlock(language, text);
  if (!diagram) return null;
  if (diagram.kind === "structure") return "Structure chart";
  return diagram.converted ? "Converted to Mermaid" : "Mermaid";
}

const INLINE_IMAGE = /!\[([^\]]*)\]\([^)\s]+\)/g;

function proseLines(block: MarkdownBlock): string[] {
  if (block.kind === "paragraph" || block.kind === "quote") return block.lines;
  if (block.kind === "list") return block.items;
  return [];
}

function codeEvent(block: Extract<MarkdownBlock, { kind: "code" }>, open: boolean): ContentEvent {
  const detail = diagramDetail(block.language, block.text);
  if (detail) return { type: "diagram", detail };
  return { type: "code", language: block.language.trim(), lines: lineCount(block.text), open };
}

function blockEvents(block: MarkdownBlock, open: boolean): ContentEvent[] {
  switch (block.kind) {
    case "heading":
      return block.level <= 3 ? [{ type: "section", title: cleanTitle(block.text) }] : [];
    case "code":
      return isHermesBlock(block) ? [] : [codeEvent(block, open)];
    case "table":
      return [{ type: "table", rows: block.rows.length }];
    case "image":
      return [{ type: "image", alt: cleanTitle(block.alt) }];
    default:
      return [...proseLines(block).join("\n").matchAll(INLINE_IMAGE)].map((match) => ({ type: "image", alt: cleanTitle(match[1]!) }));
  }
}

type Discovered = { events: ContentEvent[]; activeIndex: number };

function lastIndexWhere<T>(items: T[], test: (item: T) => boolean): number {
  for (let index = items.length - 1; index >= 0; index -= 1) if (test(items[index]!)) return index;
  return -1;
}

/** Prose under a heading belongs to that section; anything else is in
 * progress only while it is the last block of the reply. */
function activeEventIndex(blocks: MarkdownBlock[], events: Array<ContentEvent & { block: number }>): number {
  const lastBlock = blocks.length - 1;
  const last = blocks.at(-1);
  if (last && proseLines(last).length > 0) {
    const writing = lastIndexWhere(events, (event) => event.type === "section" || event.type === "intro");
    if (writing >= 0) return writing;
  }
  return lastIndexWhere(events, (event) => event.block === lastBlock);
}

/** The reply ends partway through an opening fence's info line ("```aperture-"
 * before "diagram" arrives): that fence is not a block yet. */
function endsInFenceOpener(content: string): boolean {
  const lastLine = content.split("\n").at(-1)!;
  return /^\s*(`{3,}|~{3,})[^`~]*$/.test(lastLine) && !/^\s*(`{3,}|~{3,})\s*$/.test(lastLine);
}

/** The reply's blocks, minus a fence whose opening line is still arriving,
 * and whether the last of them is a fence still being written. */
function settledBlocks(content: string): { blocks: MarkdownBlock[]; open: boolean } {
  const blocks = parseMarkdownBlocks(content);
  if (endsInFenceOpener(content)) return { blocks: blocks.slice(0, -1), open: false };
  return { blocks, open: endsInsideFence(content, blocks) };
}

function contentEvents(content: string): Discovered {
  const { blocks, open } = settledBlocks(content);
  const events: Array<ContentEvent & { block: number }> = [];
  let sawSection = false;
  blocks.forEach((block, index) => {
    if (!sawSection && proseLines(block).length > 0) events.push({ type: "intro", block: index });
    const found = blockEvents(block, open && index === blocks.length - 1);
    if (found.some((event) => event.type === "section")) sawSection = true;
    events.push(...found.map((event) => ({ ...event, block: index })));
  });
  return { events, activeIndex: activeEventIndex(blocks, events) };
}

type Grouping = { prefix: TraceKind; slug: string; cap: number; noun: string; nouns: string; doing: string; done: string };

const GROUPS: Record<Exclude<EventType, "intro">, Grouping> = {
  section: { prefix: "write", slug: "s", cap: 6, noun: "section", nouns: "sections", doing: "Drafting", done: "Drafted" },
  code: { prefix: "code", slug: "c", cap: 6, noun: "code block", nouns: "code blocks", doing: "Writing", done: "Wrote" },
  diagram: { prefix: "diagram", slug: "d", cap: 4, noun: "diagram", nouns: "diagrams", doing: "Drawing", done: "Drew" },
  table: { prefix: "table", slug: "t", cap: 4, noun: "table", nouns: "tables", doing: "Building", done: "Built" },
  image: { prefix: "image", slug: "i", cap: 4, noun: "image", nouns: "images", doing: "Placing", done: "Placed" },
};

function eventName(event: ContentEvent): string {
  switch (event.type) {
    case "section":
      return `“${event.title}”`;
    case "code":
      return event.language || "code";
    case "image":
      return event.alt ? `“${event.alt}”` : "an image";
    default:
      return `a ${event.type}`;
  }
}

/** What each kind of discovered block says about itself, besides its verb. */
function eventText(event: Exclude<ContentEvent, { type: "intro" }>): { what: string; detail?: string } {
  switch (event.type) {
    case "section":
      return { what: eventName(event) };
    case "code":
      return { what: eventName(event), detail: plural(event.lines, "line") };
    case "diagram":
      return { what: "a diagram", detail: event.detail };
    case "table":
      return { what: "a table", detail: plural(event.rows, "row") };
    case "image":
      return { what: "an image", detail: event.alt || undefined };
  }
}

function eventStep(event: Exclude<ContentEvent, { type: "intro" }>, id: string, active: boolean): ChatActivityTraceStep {
  const group = GROUPS[event.type];
  // Code is in progress only while its fence is still open.
  const inProgress = active && (event.type !== "code" || event.open);
  const { what, detail } = eventText(event);
  return stepOf(id, `${inProgress ? group.doing : group.done} ${what}`, detail);
}

function overflowStep(group: Grouping, extra: number, latest: string, active: boolean): ChatActivityTraceStep {
  const label = active
    ? `${group.doing} more ${group.nouns}`
    : `${group.done} ${extra.toLocaleString()} more ${extra === 1 ? group.noun : group.nouns}`;
  return stepOf(`${group.prefix}:more`, label, `${extra} more · latest ${latest}`);
}

type DiscoveredSteps = { steps: ChatActivityTraceStep[]; activeId: string | null };

function contentSteps(content: string, final: boolean): DiscoveredSteps {
  const { events, activeIndex } = contentEvents(content);
  const hasSections = events.some((event) => event.type === "section");
  const seen: Record<keyof typeof GROUPS, number> = { section: 0, code: 0, diagram: 0, table: 0, image: 0 };
  const steps = new Map<string, ChatActivityTraceStep>();
  let activeId: string | null = null;
  events.forEach((event, index) => {
    const active = !final && index === activeIndex;
    let step: ChatActivityTraceStep;
    if (event.type === "intro") {
      step = stepOf("write:intro", `${active ? "Writing" : "Wrote"} ${hasSections ? "the opening" : "the reply"}`);
    } else {
      const group = GROUPS[event.type];
      seen[event.type] += 1;
      const nth = seen[event.type];
      step =
        nth <= group.cap
          ? eventStep(event, `${group.prefix}:${group.slug}${nth}`, active)
          : overflowStep(group, nth - group.cap, eventName(event), active);
    }
    if (active) activeId = step.id;
    steps.set(step.id, step);
  });
  return { steps: [...steps.values()], activeId };
}

function hasStep(trace: ChatActivityTraceStep[], test: (kind: TraceKind | null, id: string) => boolean): boolean {
  return trace.some((step) => test(kindOf(step.id), step.id));
}

/** How the wait for a reply's first words is known: this page's clock since
 * the moment of sending, or the milliseconds the run itself measured (null
 * when nobody measured it). */
export type ReplyWait = { startedAtMs: number; nowMs: number } | { waitedMs: number | null };

export type TraceProgress = ReplyWait & {
  content: string;
  /** The reply is complete: every discovered step settles into the past tense. */
  final: boolean;
};

function waitFor(wait: ReplyWait): number | null {
  return "waitedMs" in wait ? wait.waitedMs : wait.nowMs - wait.startedAtMs;
}

/** Folds the streamed reply into the trace: the first words record how long
 * the reply waited before writing began, then each section, code block,
 * diagram, table, and image becomes a step the moment it appears. Idempotent
 * for the same content. */
export function advanceTrace(trace: ChatActivityTraceStep[], progress: TraceProgress): ChatActivityTraceStep[] {
  if (!progress.content.trim()) return trace;
  // Text still arriving proves the connection is back; an ending does not.
  let next = progress.final ? trace : withReconnected(trace);
  const started = hasStep(trace, (kind, id) => kind === "think" || id === "screen:hold" || CONTENT_KINDS.has(kind as TraceKind));
  const waited = started ? null : waitFor(progress);
  if (waited !== null) next = [...next, waitedStep(FIRST_WORDS_ID, waited)];
  // Steps discovered from the reply always mirror it as it stands now, so a
  // step the stream outgrew (a fence that turned out to be a diagram) never
  // survives; steps the API reported stay where they happened.
  const discovered = contentSteps(progress.content, progress.final).steps;
  const current = new Set(discovered.map((step) => step.id));
  const kept = next.filter((step) => !CONTENT_KINDS.has(kindOf(step.id) as TraceKind) || current.has(step.id));
  return mergeSteps(kept, discovered);
}

/* ------------------------------------------------------------------ */
/* Checks on the finished reply                                        */
/* ------------------------------------------------------------------ */

const MAX_CHECKED_BLOCKS = 3;

type CodeBlock = Extract<MarkdownBlock, { kind: "code" }>;

function fenceChecks(content: string, blocks: MarkdownBlock[], code: CodeBlock[]): ChatActivityTraceStep[] {
  if (code.length === 0) return [];
  if (endsInsideFence(content, blocks)) {
    const language = (blocks.at(-1) as CodeBlock).language || "code";
    return [stepOf("flag:fences", "A code block was left open", `The reply ends inside a ${language} block, so it may be cut off.`)];
  }
  return [stepOf("check:fences", "Code blocks are complete", plural(code.length, "code block"))];
}

function isHtmlPage(block: CodeBlock): boolean {
  return /<html[\s>]/i.test(block.text);
}

function htmlChecks(code: CodeBlock[]): ChatActivityTraceStep[] {
  return code
    .filter(isHtmlPage)
    .slice(0, MAX_CHECKED_BLOCKS)
    .map((block, index) =>
      /<\/html>/i.test(block.text)
        ? stepOf(`check:html-${index + 1}`, "HTML page is complete", `${plural(lineCount(block.text), "line")}, ending with </html>`)
        : stepOf(`flag:html-${index + 1}`, "HTML page ends early", "There's no closing </html> tag, so the page may be cut off."),
    );
}

function diagramCheck(block: CodeBlock, index: number): ChatActivityTraceStep[] {
  const diagram = resolveDiagramBlock(block.language, block.text);
  if (!diagram) return [];
  const id = `diagram-${index}`;
  if (diagram.kind === "mermaid") return [stepOf(`check:${id}`, "Diagram recognized", "Drawn from Mermaid source")];
  const model = parseStewardDiagram(diagram.source) ?? parseStructuredSummaryDiagram(diagram.source);
  if (!model) return [stepOf(`flag:${id}`, "Diagram needs repair", "Its structure didn't parse; use Edit or regenerate the reply.")];
  const boxes = model.rows.reduce((sum, row) => sum + row.length, 0);
  return [stepOf(`check:${id}`, "Structure diagram is valid", `${plural(boxes, "box", "boxes")} · ${plural(model.edges.length, "arrow")}`)];
}

function diagramChecks(code: CodeBlock[]): ChatActivityTraceStep[] {
  const checks: ChatActivityTraceStep[] = [];
  for (const block of code) {
    if (checks.length >= MAX_CHECKED_BLOCKS) break;
    checks.push(...diagramCheck(block, checks.length + 1));
  }
  return checks;
}

const MAX_LISTED_MARKERS = 4;
const BRACKET = /\\?[[［【][^[\]［］【】\n]{1,200}\\?[\]］】]/g;
const FETCHED_ID = /^cite-fetch-(\d+)$/;

function proseText(blocks: MarkdownBlock[]): string {
  return blocks
    .map((block) => {
      if (block.kind === "heading") return block.text;
      if (block.kind === "table") return [...block.headers, ...block.rows.flat()].join(" ");
      return proseLines(block).join("\n");
    })
    .join("\n");
}

/** A fetched URL saved before `u_index` existed is numbered only by its id. */
function citedIndex(citation: ChatCitation, letter: MarkerLetter): number | null {
  if (letter === "K") return citation.k_index ?? null;
  if (letter === "W") return citation.w_index ?? null;
  const legacy = FETCHED_ID.exec(citation.id)?.[1];
  return citation.u_index ?? (legacy ? Number(legacy) : null);
}

function entryHasSource({ letter, first, last }: MarkerEntry, citations: ChatCitation[]): boolean {
  return citations.some((citation) => {
    const index = citedIndex(citation, letter);
    return index !== null && first <= index && index <= last;
  });
}

function citationChecks(blocks: MarkdownBlock[], citations: ChatCitation[]): ChatActivityTraceStep[] {
  const parsed = [...proseText(blocks).matchAll(BRACKET)].flatMap((match) => parseMarkerBracket(match[0]));
  // [K#] and [U#] are ours; [W2] with no web source in the reply is a tax form.
  const webInUse = citations.some((citation) => citedIndex(citation, "W") !== null);
  const entries = parsed.filter((entry) => entry.letter !== "W" || webInUse);
  if (entries.length === 0) return [];
  const missing = [
    ...new Set(entries.filter((entry) => !entryHasSource(entry, citations)).map(markerEntryLabel)),
  ];
  if (missing.length === 0) {
    return [stepOf("check:citations", "Every citation links to a source", `${plural(entries.length, "marker")} matched`)];
  }
  const listed = missing.slice(0, MAX_LISTED_MARKERS).map((marker) => `[${marker}]`).join(", ");
  const more = missing.length > MAX_LISTED_MARKERS ? ", …" : "";
  return [stepOf("flag:citations", `Unlinked citations: ${listed}${more}`, "These citation markers don't match a source in this reply.")];
}

/** Checks Aperture runs on the finished reply itself. A pass is a `check`
 * step, a problem a `flag` step that says what to do about it. */
export function selfChecks(content: string, citations: ChatCitation[]): ChatActivityTraceStep[] {
  const blocks = parseMarkdownBlocks(content);
  const code = blocks.filter((block): block is CodeBlock => block.kind === "code");
  return [
    ...fenceChecks(content, blocks, code),
    ...htmlChecks(code),
    ...diagramChecks(code),
    ...citationChecks(blocks, citations),
  ];
}

function proseWords(content: string): number {
  return proseText(parseMarkdownBlocks(content)).split(/\s+/).filter(Boolean).length;
}

/** Settles a finished reply's trace: every step in the past tense, the
 * checks on the reply, and the delivery. Finishing twice changes nothing. */
export function finishTrace(
  trace: ChatActivityTraceStep[],
  finish: ReplyWait & { content: string; citations: ChatCitation[] },
): ChatActivityTraceStep[] {
  const settled = advanceTrace(withReconnected(trace), { ...finish, final: true });
  const words = proseWords(finish.content);
  const delivered = stepOf("done:reply", "Delivered the reply", words ? `≈ ${plural(words, "word")}` : undefined);
  return mergeSteps(settled, [...selfChecks(finish.content, finish.citations), delivered]);
}

/* ------------------------------------------------------------------ */
/* Views                                                               */
/* ------------------------------------------------------------------ */

export type LiveTraceView = {
  steps: TraceStep[];
  activeIndex: number;
  current: TraceStep;
  /** An honest hint at the next phase, never a promised step. */
  upNext: string;
};

/** The running trace: before the first words the model is thinking (or the
 * reply is held for screening); after that the step the reply is working on
 * right now is current — the section being drafted, the code being written. */
export function liveTraceView(
  trace: ChatActivityTraceStep[],
  live: { content: string; startedAtMs: number; nowMs: number },
): LiveTraceView {
  const steps = readTrace(trace);
  const lost = steps.findIndex(isReconnecting);
  return lost >= 0
    ? { steps, activeIndex: lost, current: steps[lost]!, upNext: "Carry on where the reply left off" }
    : writingTraceView(steps, live);
}

function writingTraceView(
  steps: TraceStep[],
  live: { content: string; startedAtMs: number; nowMs: number },
): LiveTraceView {
  const hasContent = Boolean(live.content.trim());
  const held = steps.some((step) => step.id === "screen:hold") && !steps.some((step) => step.id === "screen:done");
  if (!hasContent) {
    const waited = `${wholeSeconds(live.nowMs - live.startedAtMs)}s`;
    steps.push(
      held
        ? { id: "screen:live", kind: "screen", label: "Checking reply against content rules", detail: waited }
        : { id: "think:live", kind: "think", label: "Thinking", detail: waited },
    );
  }
  const activeId = hasContent ? contentSteps(live.content, false).activeId : null;
  const found = activeId ? steps.findIndex((step) => step.id === activeId) : -1;
  const activeIndex = found >= 0 ? found : steps.length - 1;
  const upNext = hasContent
    ? "Check the work and finish"
    : held
      ? "Show the reply once content checks finish"
      : "Start writing the reply";
  return { steps, activeIndex, current: steps[activeIndex]!, upNext };
}

export type TraceRun = { activity: ChatActivityTraceStep[]; startedAt: number; endedAt?: number };

/** A run that is not a chat reply, as the message WorkTrace reads: pending until
 * it ends, then with the length it took. Nothing streams into it, so it stays empty. */
export function traceRunMessage(run: TraceRun): ChatMessage {
  const ended = typeof run.endedAt === "number";
  return {
    id: `trace-run-${run.startedAt}`,
    role: "assistant",
    content: "",
    createdAt: new Date(run.startedAt).toISOString(),
    activityTrace: run.activity,
    startedAtMs: run.startedAt,
    status: ended ? "ok" : "pending",
    ...(ended ? { durationMs: run.endedAt! - run.startedAt } : {}),
  };
}

export type TraceSummary = { steps: number; checks: number; flags: number };

export function traceSummary(steps: TraceStep[]): TraceSummary {
  return {
    steps: steps.length,
    checks: steps.filter((step) => step.kind === "check").length,
    flags: steps.filter((step) => step.kind === "flag").length,
  };
}

/** "48s", "2m 05s", "1h 02m": a run's length at the precision a reader uses. */
export function formatTraceDuration(ms: number): string {
  return secondsAsText(wholeSeconds(ms));
}

/** The same, for a run that has ended. */
export function formatFinishedDuration(ms: number): string {
  return secondsAsText(finishedSeconds(ms));
}

function secondsAsText(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}
