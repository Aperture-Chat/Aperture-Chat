import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import { isAgentProfile, isImageGenerationModel, usableModels, visibleAgentProfiles } from "../lib/modelAccess";
import type { Automation, BootstrapData } from "../lib/types";
import { AgentWorkspaceConsole } from "./AgentWorkspaceConsole";

const owner = sampleData.users.find((user) => user.id === "user-owner")!;
const writer = usableModels({ ...sampleData, me: owner }).find((model) => !isAgentProfile(model) && !isImageGenerationModel(model))!;
const agent = {
  ...visibleAgentProfiles(sampleData)[0]!,
  provider_id: writer.provider_id, upstream_model_id: writer.upstream_model_id,
  id: "agent-memos", name: "Memos", visibility: "tenant" as const, group_ids: [], agentic_companion: null,
  knowledge_config_ids: ["kb-memos"], tool_config_ids: [], tool_ids: [], prompt_template_ids: [], skill_file_ids: [],
};
const data: BootstrapData = {
  ...sampleData,
  me: owner,
  models: [...sampleData.models.filter((model) => !visibleAgentProfiles(sampleData).includes(model)), agent],
  knowledgeBases: [
    { ...sampleData.knowledgeBases[0], id: "kb-memos", name: "Firm memos", enabled: true, acl: "Groups: Litigation", owner_group_id: "group-litigation", owner_user_id: owner.id },
  ],
};

function renderAgents(overrides: Partial<BootstrapData> = {}, onOpenAutomations?: (id?: string) => void) {
  render(
    <AgentWorkspaceConsole data={{ ...data, ...overrides }} onDataChange={vi.fn()} onUseInChat={vi.fn()} onOpenAutomations={onOpenAutomations} />,
  );
}

const selectTab = (name: string) => fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });

test("an agent offered to everyone says on its card who its knowledge base leaves out", () => {
  renderAgents();
  const card = screen.getByRole("article", { name: "Memos" });
  // Maya is in Default Users only; everyone else is in Litigation or is an administrator.
  expect(within(card).getByText(/Knowledge base “Firm memos” is not shared with Maya Patel/)).toBeInTheDocument();
  expect(within(card).getByText("Needs attention")).toBeInTheDocument();
});

test("the editor warns while the audience is chosen, and still lets it be saved", () => {
  renderAgents();
  fireEvent.click(within(screen.getByRole("article", { name: "Memos" })).getByRole("button", { name: "Edit" }));
  expect(screen.getByText(/Some people who can pick this agent cannot use it/)).toBeInTheDocument();

  selectTab("Access");
  expect(screen.getByText(/not shared with Maya Patel/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Save Profile/ })).toBeEnabled();
  fireEvent.change(screen.getByLabelText("Visibility"), { target: { value: "group" } });
  fireEvent.click(screen.getByRole("checkbox", { name: /Litigation/ }));
  expect(screen.queryByText(/not shared with/)).not.toBeInTheDocument();
});

test("the owner of a failed automation is told on the Agents page", () => {
  const automation: Automation = {
    id: "automation-digest", tenant_id: "tenant-example", name: "Digest", surface: "chat", trigger_type: "daily",
    prompt: "", steps: [], enabled: true, created_by: owner.id, last_run_status: "failed: Busy.",
  };
  const open = vi.fn();
  renderAgents({ automations: [automation, { ...automation, id: "theirs", name: "Theirs", created_by: "user-jane" }] }, open);
  const notice = screen.getByText(/Your automation “Digest” needs attention: last run failed/).closest(".ws-notice") as HTMLElement;
  fireEvent.click(within(notice).getByRole("button", { name: "Show it" }));
  expect(open).toHaveBeenCalledWith("automation-digest");
});

test("several automations are counted together", () => {
  const automation = (id: string): Automation => ({
    id, tenant_id: "tenant-example", name: id, surface: "chat", trigger_type: "daily",
    prompt: "", steps: [], enabled: true, created_by: owner.id, last_run_status: "failed: Busy.",
  });
  renderAgents({ automations: [automation("One"), automation("Two")] });
  const notice = screen.getByText(/2 of your automations need attention/).closest(".ws-notice") as HTMLElement;
  expect(notice).toHaveTextContent("Open Automations to see what happened.");
  expect(within(notice).queryByRole("button")).not.toBeInTheDocument();
});

test("nothing is said when no automation needs attention", () => {
  renderAgents({ automations: [] });
  expect(screen.queryByText(/need.* attention:/)).not.toBeInTheDocument();
});
