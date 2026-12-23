import { connectorEnabled, isMcpRuntimeTool } from "./connectors";
import { knowledgeGroupIds } from "./knowledgeGroups";
import type { BootstrapData, KnowledgeBase, ModelConfig, PromptTemplate, SkillFile, ToolConfig, User } from "./types";

/**
 * What is wrong with an agent right now. Two questions, both answered the way
 * the chat API answers them (services/api/app/routes/chat.py
 * `_resolve_runtime_context`):
 *
 * - Can the viewer chat with it? An unshared or turned-off prompt template or
 *   skill file, an unshared knowledge base, or a disconnected provider fails
 *   the whole request ("blocker"). A turned-off knowledge base, and a tool that
 *   is off or not shared, is skipped, so the agent answers without it ("warning").
 * - Can everyone it is offered to? Sharing an agent does not share what is
 *   attached to it, so an attachment with a narrower audience leaves people out.
 *
 * Surfacing these before the chat turns a confusing error into a fixable to-do.
 */
export type AgentIssue = {
  kind: "provider" | "knowledge" | "tool" | "template" | "skill" | "connector";
  severity: "blocker" | "warning";
  message: string;
  /** Set when the agent is offered to people the attachment does not reach:
   * their chats are refused, or answered with the attachment skipped. */
  leavesOut?: "refused" | "skipped";
};

export type AgentAttachments = {
  provider_id: string;
  knowledge_config_ids: string[];
  tool_config_ids: string[];
  prompt_template_ids: string[];
  skill_file_ids: string[];
};

/** Who an agent is offered to. */
export type AgentAudience = Pick<ModelConfig, "visibility" | "group_ids" | "created_by">;

export function agentAttachments(agent: ModelConfig): AgentAttachments {
  return {
    provider_id: agent.provider_id,
    knowledge_config_ids: agent.knowledge_config_ids ?? agent.knowledge_base_ids ?? [],
    tool_config_ids: agent.tool_config_ids ?? agent.tool_ids ?? [],
    prompt_template_ids: agent.prompt_template_ids ?? [],
    skill_file_ids: agent.skill_file_ids ?? [],
  };
}

export function agentIssues(attachments: AgentAttachments, data: BootstrapData, audience?: AgentAudience): AgentIssue[] {
  const offered: Offered = { audience, people: audience ? agentPeople(audience, data) : [] };
  const issues = [
    ...providerIssues(attachments.provider_id, data),
    ...unique(attachments.knowledge_config_ids).flatMap((id) => knowledgeIssues(id, data, offered)),
    ...toolIssues(unique(attachments.tool_config_ids), data, offered),
    ...templateIssues(unique(attachments.prompt_template_ids), data, offered),
    ...unique(attachments.skill_file_ids).flatMap((id) => skillIssues(id, data, offered)),
  ];
  // A card shows only the first two, so what stops chats comes first.
  return issues.sort((a, b) => seriousness(b) - seriousness(a));
}

function seriousness(issue: AgentIssue): number {
  if (issue.severity === "blocker") return 2;
  return issue.leavesOut === "refused" ? 1 : 0;
}

function providerIssues(providerId: string, data: BootstrapData): AgentIssue[] {
  const provider = data.providers.find((item) => item.id === providerId);
  // No provider yet means no model is chosen; the model field says so itself.
  if (!providerId || provider?.connected) return [];
  const message = `${provider?.name ?? "Its AI provider"} is not connected, so the agent cannot answer.`;
  return [{ kind: "provider", severity: "blocker", message }];
}

function knowledgeIssues(id: string, data: BootstrapData, offered: Offered): AgentIssue[] {
  const base = data.knowledgeBases.find((item) => item.id === id);
  if (!base) {
    return [{ kind: "knowledge", severity: "blocker", message: "A knowledge base it uses was deleted or is not shared with you." }];
  }
  if (!base.enabled) {
    const message = `Knowledge base “${base.name}” is turned off, so the agent answers without it.`;
    return [{ kind: "knowledge", severity: "warning", message }];
  }
  return leftOutIssues({ kind: "knowledge", name: base.name, onlyMe: false, reaches: knowledgeReach(base, data) }, offered);
}

function toolIssues(ids: string[], data: BootstrapData, offered: Offered): AgentIssue[] {
  const tools = ids.map((id) => data.tools.find((item) => item.id === id));
  const issues = tools.flatMap((tool): AgentIssue[] => {
    if (!tool) {
      const message = "A tool it uses was deleted or is not shared with you, so the agent answers you without it.";
      return [{ kind: "tool", severity: "warning", message }];
    }
    if (!tool.enabled) {
      return [{ kind: "tool", severity: "warning", message: `Tool “${tool.name}” is turned off, so the agent answers without it.` }];
    }
    return leftOutIssues({ kind: "tool", name: tool.name, onlyMe: Boolean(tool.only_me), reaches: toolReach(tool) }, offered);
  });
  const usesMcp = tools.some((tool) => tool?.enabled && isMcpRuntimeTool(tool));
  if (usesMcp && !connectorEnabled(data.connectors, "mcp")) {
    issues.push({ kind: "connector", severity: "blocker", message: "MCP servers are turned off for this workspace." });
  }
  return issues;
}

function templateIssues(ids: string[], data: BootstrapData, offered: Offered): AgentIssue[] {
  if (ids.length && !connectorEnabled(data.connectors, "prompt-library")) {
    return [{ kind: "connector", severity: "blocker", message: "The Prompt Library is turned off for this workspace." }];
  }
  return ids.flatMap((id) => libraryIssues("template", data.promptTemplates.find((item) => item.id === id), offered));
}

function skillIssues(id: string, data: BootstrapData, offered: Offered): AgentIssue[] {
  return libraryIssues("skill", data.skillFiles.find((item) => item.id === id), offered);
}

function libraryIssues(kind: "template" | "skill", item: PromptTemplate | SkillFile | undefined, offered: Offered): AgentIssue[] {
  const label = ATTACHMENT_LABELS[kind];
  if (!item) {
    return [{ kind, severity: "blocker", message: `A ${label.toLowerCase()} it uses was deleted or is not shared with you.` }];
  }
  if (!item.enabled) return [{ kind, severity: "blocker", message: `${label} “${item.name}” is turned off.` }];
  return leftOutIssues({ kind, name: item.name, onlyMe: Boolean(item.only_me), reaches: libraryReach(item) }, offered);
}

/** The audience an agent is offered to, and the people in it the viewer can see. */
type Offered = { audience: AgentAudience | undefined; people: User[] };

type Reach = (person: User) => boolean;

type AttachedItem = { kind: keyof typeof ATTACHMENT_LABELS; name: string; onlyMe: boolean; reaches: Reach };

const ATTACHMENT_LABELS = {
  knowledge: "Knowledge base",
  tool: "Tool",
  template: "Prompt template",
  skill: "Skill file",
} as const;

/** The people an agent is offered to who cannot use one of its attachments. */
function leftOutIssues(item: AttachedItem, { audience, people }: Offered): AgentIssue[] {
  const missing = people.filter((person) => !item.reaches(person));
  // Only me is said even when the viewer cannot see who else is in the workspace.
  const onlyMe = item.onlyMe && audience?.visibility !== "private";
  if (!missing.length && !onlyMe) return [];
  const leavesOut = item.kind === "tool" ? "skipped" : "refused";
  const said = item.onlyMe ? onlyMeSentence(leavesOut) : notSharedSentences(item.kind, leavesOut, missing);
  const message = `${ATTACHMENT_LABELS[item.kind]} “${item.name}” is ${said}`;
  return [{ kind: item.kind, severity: "warning", leavesOut, message }];
}

type LeavesOut = NonNullable<AgentIssue["leavesOut"]>;

function onlyMeSentence(leavesOut: LeavesOut): string {
  const effect = leavesOut === "refused" ? "refuses chats from anyone else" : "answers everyone else without it";
  return `set to Only me, so this agent ${effect}.`;
}

function notSharedSentences(kind: AttachedItem["kind"], leavesOut: LeavesOut, missing: User[]): string {
  const effect = leavesOut === "refused" ? "refuses their chats" : "answers them without it";
  const fix = kind === "knowledge" ? "their groups in Library → Knowledge" : "them in Library → Tools";
  return `not shared with ${namedPeople(missing)}, so this agent ${effect}. Share it with ${fix}, or remove it from this agent.`;
}

function namedPeople(people: User[]): string {
  const names = people.map((person) => person.display_name);
  if (names.length === 1) return names[0];
  const shown = names.length > 3 ? names.slice(0, 2) : names.slice(0, -1);
  const last = names.length > 3 ? `${names.length - 2} others` : names[names.length - 1];
  return `${shown.join(", ")} and ${last}`;
}

/** The people who can pick an agent in chat (policy.py `agent_profile_access_allowed`),
 * as far as the viewer may see the directory: administrators see everyone, and
 * other people see only themselves. */
function agentPeople(audience: AgentAudience, data: BootstrapData): User[] {
  if (data.noTenantInScope) return [];
  const people = data.users.filter((person) => canChatWithAgents(person, data));
  const offeredTo = agentAudience(audience.visibility);
  if (offeredTo === "everyone") return people;
  if (offeredTo === "groups") return people.filter((person) => inAny(person, audience.group_ids));
  const creator = audience.created_by?.trim().toLowerCase();
  return people.filter((person) => [person.id, person.email, person.display_name].some((value) => value.trim().toLowerCase() === creator));
}

function canChatWithAgents(person: User, data: BootstrapData): boolean {
  if (!person.active || person.tenant_id !== data.currentTenant.id) return false;
  if (person.role === "TENANT_ADMIN") return true;
  if (person.role === "PLATFORM_OWNER" || person.role === "TEMP_USER") return false;
  return data.groups.some((group) => person.group_ids.includes(group.id) && group.permissions.agents_access !== false);
}

function inAny(person: User, groupIds: string[]): boolean {
  return person.group_ids.some((id) => groupIds.includes(id));
}

/** Mirrors policy.py `knowledge_config_visible_to_user`. */
function knowledgeReach(base: KnowledgeBase, data: BootstrapData): Reach {
  const groupIds = knowledgeGroupIds(base);
  return (person) =>
    person.role === "TENANT_ADMIN" || (groupIds.length ? inAny(person, groupIds) : person.id === base.owner_user_id);
}

/** Mirrors policy.py `tool_access_allowed` for a tool that is on. */
function toolReach(tool: ToolConfig): Reach {
  if (tool.only_me) return (person) => person.id === tool.owner_user_id;
  if (tool.allowed_group_ids.length) return (person) => inAny(person, tool.allowed_group_ids);
  if (!tool.owner_user_id) return () => true;
  return (person) => person.id === tool.owner_user_id || person.role === "TENANT_ADMIN";
}

/** Mirrors policy.py `library_item_shared_with`. */
function libraryReach(item: PromptTemplate | SkillFile): Reach {
  if (item.only_me) return (person) => person.id === item.owner_user_id;
  return (person) => item.group_ids.length === 0 || inAny(person, item.group_ids);
}

/** The one line above an agent's issues: the most serious thing that happens. */
export function agentIssuesHeadline(issues: AgentIssue[]): string {
  if (issues.some((issue) => issue.severity === "blocker")) return "Chats with this agent will fail until this is fixed";
  if (issues.some((issue) => issue.leavesOut === "refused")) return "Some people who can pick this agent cannot use it";
  return "This agent is running with less than you configured";
}

/** "Everyone" covers both stored values: the API enforces "organization" and
 * "tenant" identically (same-organization access), so the editor offers one
 * choice and keeps whichever value an existing agent already has. */
export function agentAudience(visibility: ModelConfig["visibility"] | undefined): "everyone" | "groups" | "private" {
  if (visibility === "private") return "private";
  if (visibility === "group") return "groups";
  return "everyone";
}

export function agentAudienceLabel(visibility: ModelConfig["visibility"] | undefined): string {
  const audience = agentAudience(visibility);
  if (audience === "private") return "Only the creator";
  if (audience === "groups") return "Selected groups";
  return "Everyone in the organization";
}

/** The first sentence or so of an agent's instructions, for card previews. */
export function agentSummary(systemPrompt: string | undefined | null): string {
  const text = (systemPrompt ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  const sentence = /^(.{20,220}?[.!?])(\s|$)/.exec(text)?.[1];
  return sentence ?? (text.length > 200 ? `${text.slice(0, 197).trimEnd()}…` : text);
}

export function agentInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "A";
  const letters = words.length === 1 ? words[0].slice(0, 2) : `${words[0][0]}${words[1][0]}`;
  return letters.toUpperCase();
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values));
}
