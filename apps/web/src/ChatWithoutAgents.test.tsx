import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { sampleData } from "./data/sampleData";
import { isAgentProfile } from "./lib/modelAccess";
import type { BootstrapData } from "./lib/types";
import { preloadAllViewChunks } from "./lib/viewChunks";
import {
  chatServer, composer, flipSwitch, newChat, openApp, pressEnter, savedChat, startChatServer, stopChatServer, type,
} from "./test/chatScreen";

/* Someone who has no agents can still let the assistant use their tools. No
 * agent takes part, so nothing on the page may say that one does. */

const me = { ...sampleData.me, id: "user-admin" };
const providers = sampleData.providers.map((provider) => ({ ...provider, connected: true }));
const plainModels = sampleData.models
  .filter((model) => !isAgentProfile(model))
  .map((model) => ({ ...model, created_by: undefined, system_prompt: undefined, meta_prompt: undefined, knowledge_base_ids: [], knowledge_config_ids: [], tool_ids: [], tool_config_ids: [] }));
const withoutAgents: BootstrapData = { ...sampleData, me, providers, models: plainModels };

beforeAll(() => preloadAllViewChunks(), 120_000);
beforeEach(() => startChatServer([savedChat("chat-a", "Adams lease")]));
afterEach(stopChatServer);

const openOptions = () => fireEvent.click(composer().getByRole("button", { name: "Send options" }));

test("the switch, the chip, the reply, and the chat list speak of tools, not of an agent", async () => {
  chatServer.workspace = withoutAgents;
  await openApp();
  newChat();
  openOptions();
  // The bundled sample, which has an agent, is on screen until the workspace arrives.
  fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: /^Tools Let the assistant use your tools/ }));
  expect(screen.queryByRole("menuitemcheckbox", { name: /^Agent / })).toBeNull();
  expect(screen.queryByRole("group", { name: "Agent profile" })).toBeNull();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(composer().getByRole("button", { name: "Turn off active tools" }).parentElement).toHaveTextContent(/^Tools$/);

  type("What is on file?");
  pressEnter();
  const approve = await screen.findByRole("button", { name: "Approve" }).catch(() => null);
  if (approve) fireEvent.click(approve);
  await waitFor(() => expect(chatServer.chatRequests).toHaveLength(1));
  expect(chatServer.chatRequests[0]).toMatchObject({ agent_enabled: true });
  expect(chatServer.chatRequests[0].tool_config_ids).not.toHaveLength(0);
  expect(await screen.findByText(/^Worked for/)).toBeInTheDocument();
  expect(screen.queryByText(/^Agent worked/)).toBeNull();
  const kept = JSON.parse(window.localStorage.getItem("aperture-chats-v2-user-admin") ?? "[]") as Array<{ title: string; used_agent: boolean }>;
  expect(kept.find((chat) => chat.title === "What is on file?")?.used_agent).toBe(false);
});

test("with no tools either, the switch says so and stays off", async () => {
  chatServer.workspace = { ...withoutAgents, tools: [] };
  await openApp();
  openOptions();
  const tools = await screen.findByRole("menuitemcheckbox", { name: /^Tools You have no agents or tools yet/ });
  expect(tools).toBeDisabled();
  expect(tools).toHaveAttribute("aria-checked", "false");
});

test("an agent that needs approval first is named, with who can give it", async () => {
  const hermes = sampleData.models.filter((model) => model.agentic_companion === "hermes");
  chatServer.workspace = {
    ...withoutAgents,
    me: { ...me, role: "USER" },
    models: [...plainModels, ...hermes],
    groups: sampleData.groups.map((group) => ({ ...group, permissions: { ...group.permissions, hermes_companion: false } })),
  };
  await openApp();
  openOptions();
  await screen.findByRole("menuitemcheckbox", { name: /^Tools / });
  expect(screen.getByText("Client Update Agent needs admin approval for Hermes before you can use it.")).toBeInTheDocument();
});

test("someone with an agent still sees it as an agent", async () => {
  chatServer.workspace = { ...sampleData, me };
  await openApp();
  newChat();
  flipSwitch(/^Agent /);
  openOptions();
  expect(screen.getByRole("group", { name: "Agent profile" })).toBeInTheDocument();
});
