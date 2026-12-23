import { describe, expect, test } from "vitest";
import { sampleData } from "../data/sampleData";
import { agentAudienceLabel, agentIssues, agentSummary, type AgentAttachments, type AgentAudience } from "./agentReadiness";
import type { BootstrapData, Group, KnowledgeBase, User } from "./types";

function data(overrides: Partial<BootstrapData> = {}): BootstrapData {
  return { ...sampleData, ...overrides };
}

const connectedProvider = sampleData.providers[0];

test("what chat skips is a warning, what chat refuses is a blocker", () => {
  const knowledge = sampleData.knowledgeBases[0];
  const tool = sampleData.tools[0];
  const issues = agentIssues(
    {
      provider_id: connectedProvider.id,
      knowledge_config_ids: [knowledge.id, "knowledge-deleted"],
      tool_config_ids: [tool.id],
      prompt_template_ids: [],
      skill_file_ids: ["skill-deleted"],
    },
    data({
      providers: sampleData.providers.map((provider) => ({ ...provider, connected: true })),
      knowledgeBases: sampleData.knowledgeBases.map((item) => (item.id === knowledge.id ? { ...item, enabled: false } : item)),
      tools: sampleData.tools.map((item) => (item.id === tool.id ? { ...item, enabled: false } : item)),
    }),
  );
  expect(issues.map((issue) => [issue.kind, issue.severity])).toEqual([
    ["knowledge", "blocker"],
    ["skill", "blocker"],
    ["knowledge", "warning"],
    ["tool", "warning"],
  ]);
});

test("a disconnected provider blocks the agent", () => {
  const issues = agentIssues(
    { provider_id: connectedProvider.id, knowledge_config_ids: [], tool_config_ids: [], prompt_template_ids: [], skill_file_ids: [] },
    data({ providers: sampleData.providers.map((provider) => ({ ...provider, connected: false })) }),
  );
  expect(issues).toEqual([expect.objectContaining({ kind: "provider", severity: "blocker" })]);
});

test("organization and tenant visibility read the same, as the API enforces them", () => {
  expect(agentAudienceLabel("organization")).toBe(agentAudienceLabel("tenant"));
  expect(agentAudienceLabel("group")).toBe("Selected groups");
  expect(agentAudienceLabel("private")).toBe("Only the creator");
});

test("card summaries use the first sentence of the instructions", () => {
  expect(agentSummary("You summarize meetings. Always list owners.")).toBe("You summarize meetings.");
  expect(agentSummary("")).toBe("");
});

test("an Only me prompt or skill on an agent warns that nobody else can chat with it", () => {
  const template = { ...sampleData.promptTemplates[0], only_me: true, owner_user_id: sampleData.me.id, group_ids: [] };
  const skill = { ...sampleData.skillFiles[0], only_me: true, owner_user_id: sampleData.me.id, group_ids: [] };
  const issues = agentIssues(
    {
      provider_id: connectedProvider.id,
      knowledge_config_ids: [],
      tool_config_ids: [],
      prompt_template_ids: [template.id, sampleData.promptTemplates[1].id],
      skill_file_ids: [skill.id],
    },
    data({
      providers: sampleData.providers.map((provider) => ({ ...provider, connected: true })),
      promptTemplates: [template, sampleData.promptTemplates[1]],
      skillFiles: [skill],
    }),
  );
  expect(issues).toEqual([
    {
      kind: "template",
      severity: "warning",
      leavesOut: "refused",
      message: `Prompt template “${template.name}” is set to Only me, so this agent refuses chats from anyone else.`,
    },
    {
      kind: "skill",
      severity: "warning",
      leavesOut: "refused",
      message: `Skill file “${skill.name}” is set to Only me, so this agent refuses chats from anyone else.`,
    },
  ]);
});

describe("an agent offered to more people than its attachments", () => {
  const people = [
    person("ada", "Ada Park", ["g-tax"]),
    person("ben", "Ben Ortiz", ["g-lit"]),
    person("cy", "Cy Vance", ["g-lit", "g-tax"]),
  ];
  const groups = [group("g-tax", "Tax"), group("g-lit", "Litigation, East")];
  const everyone: AgentAudience = { visibility: "tenant", group_ids: [], created_by: "ada" };
  const nothing = { provider_id: "", knowledge_config_ids: [], tool_config_ids: [], prompt_template_ids: [], skill_file_ids: [] };

  function person(id: string, display_name: string, group_ids: string[], fields: Partial<User> = {}): User {
    return { ...sampleData.users[2], id, display_name, email: `${id}@example.test`, role: "USER", tenant_id: "tenant-example", active: true, group_ids, ...fields };
  }
  function group(id: string, name: string, permissions: Record<string, boolean> = {}): Group {
    return { ...sampleData.groups[0], id, name, permissions };
  }
  function base(acl_group_ids: string[], owner_user_id: string | null = null): KnowledgeBase {
    return { ...sampleData.knowledgeBases[0], id: "kb", name: "Tax memos", enabled: true, acl_group_ids, owner_user_id };
  }
  function check(audience: AgentAudience, attached: Partial<AgentAttachments>, overrides: Partial<BootstrapData>) {
    return agentIssues({ ...nothing, ...attached }, data({ users: people, groups, ...overrides }), audience);
  }

  test("names the knowledge base, who it leaves out, and what to do", () => {
    const [issue, ...rest] = check(everyone, { knowledge_config_ids: ["kb"] }, { knowledgeBases: [base(["g-tax"])] });
    expect(rest).toEqual([]);
    expect(issue).toMatchObject({ kind: "knowledge", severity: "warning", leavesOut: "refused" });
    expect(issue.message).toBe(
      "Knowledge base “Tax memos” is not shared with Ben Ortiz, so this agent refuses their chats. Share it with their groups in Library → Knowledge, or remove it from this agent.",
    );
  });

  test("is quiet when the attachment reaches everyone the agent is offered to", () => {
    expect(check(everyone, { knowledge_config_ids: ["kb"] }, { knowledgeBases: [base(["g-tax", "g-lit"])] })).toEqual([]);
    expect(check({ ...everyone, visibility: "group", group_ids: ["g-tax"] }, { knowledge_config_ids: ["kb"] }, { knowledgeBases: [base(["g-tax"])] })).toEqual([]);
    expect(check({ ...everyone, visibility: "private" }, { knowledge_config_ids: ["kb"] }, { knowledgeBases: [base([], "ada")] })).toEqual([]);
  });

  test("counts only people who can chat with the agent at all", () => {
    const cannot = [
      person("gone", "Gone", ["g-lit"], { active: false }),
      person("temp", "Temp", ["g-lit"], { role: "TEMP_USER" }),
      person("pending", "Pending", []),
      person("other", "Other firm", ["g-lit"], { tenant_id: "tenant-else" }),
      person("barred", "No agents", ["g-barred"]),
      person("owner", "Service owner", [], { role: "PLATFORM_OWNER", tenant_id: null }),
      person("admin", "Admin", [], { role: "TENANT_ADMIN" }),
    ];
    const issues = check(everyone, { knowledge_config_ids: ["kb"] }, {
      users: [people[0], ...cannot],
      groups: [...groups, group("g-barred", "Barred", { agents_access: false })],
      knowledgeBases: [base(["g-tax"])],
    });
    expect(issues).toEqual([]);
  });

  test("a restricted prompt or skill refuses people, a restricted tool is only left out of the answer", () => {
    const shared = { enabled: true, only_me: false, owner_user_id: "ada", group_ids: ["g-tax"] };
    const issues = check(everyone, { prompt_template_ids: ["p"], skill_file_ids: ["s"], tool_config_ids: ["t"] }, {
      promptTemplates: [{ ...sampleData.promptTemplates[0], ...shared, id: "p", name: "Opinion letter" }],
      skillFiles: [{ ...sampleData.skillFiles[0], ...shared, id: "s", name: "House style" }],
      tools: [{ ...sampleData.tools[0], id: "t", name: "Docket", enabled: true, type: "function", only_me: false, owner_user_id: null, allowed_group_ids: ["g-tax"] }],
    });
    expect(issues.map((issue) => [issue.kind, issue.leavesOut])).toEqual([["template", "refused"], ["skill", "refused"], ["tool", "skipped"]]);
    expect(issues[2].message).toContain("Tool “Docket” is not shared with Ben Ortiz, so this agent answers them without it.");
    expect(issues[0].message).toContain("Prompt template “Opinion letter” is not shared with Ben Ortiz");
  });

  test("a long list of people is shortened", () => {
    const many = Array.from({ length: 5 }, (_, index) => person(`p${index}`, `Person ${index}`, ["g-lit"]));
    const [issue] = check(everyone, { knowledge_config_ids: ["kb"] }, { users: [...people, ...many], knowledgeBases: [base(["g-tax"])] });
    expect(issue.message).toContain("not shared with Ben Ortiz, Person 0 and 4 others");
  });

  test("an Only me prompt on its owner's private agent leaves nobody out", () => {
    const template = { ...sampleData.promptTemplates[0], id: "p", enabled: true, only_me: true, owner_user_id: "ada", group_ids: [] };
    const attached = { prompt_template_ids: ["p"] };
    expect(check({ ...everyone, visibility: "private" }, attached, { promptTemplates: [template] })).toEqual([]);
    expect(check(everyone, attached, { promptTemplates: [template] })[0].message).toContain("is set to Only me");
  });
});
