import { expect, test } from "vitest";
import { sampleData } from "../data/sampleData";
import { mapConnectorCatalogWithConfigs } from "./api/bootstrap";
import type { BootstrapData, ModelConfig } from "./types";
import {
  agentProfileCreatorMatches,
  agentProfileVisibleToUser,
  approvedWorkspaceModels,
  isImageGenerationModel,
  isModelUsable,
  pictureModelNotice,
  pictureModelNoticeText,
  usablePictureModel,
  preferredModel,
  supportsReasoningEffort,
  usableModels,
  visibleAgentProfiles,
  webSearchSupportedForModel,
} from "./modelAccess";

const connectedOpenRouterModel = sampleData.models.find((model) => model.id === "openrouter-openai-gpt-4o-mini")!;
const owner = sampleData.users.find((user) => user.id === "user-owner")!;
const regularUser = sampleData.users.find((user) => user.id === "user-jane")!;

test.each([
  [true, true, true, true],
  [true, false, true, false],
  [false, true, true, false],
  [true, true, false, false],
])("Web in chat and Drafts follows catalog (%s, %s) and workspace (%s)", (platform, catalog, workspace, offered) => {
  const web = sampleData.connectors.find((item) => item.id === "web")!;
  const connectors = mapConnectorCatalogWithConfigs(
    [{ ...web, platform_enabled: platform, tenant_enabled: catalog }],
    [{
      id: "web-workspace", tenant_id: sampleData.currentTenant.id, connector_id: "web",
      enabled: workspace, settings: {}, secret_set: false, auth_type: "none", scopes: [],
    }],
  );
  expect(webSearchSupportedForModel({ tools: [], connectors }, connectedOpenRouterModel)).toBe(offered);
});

test("a retired Web configuration cannot hide the active engine in either order", () => {
  const web = sampleData.connectors.find((item) => item.id === "web")!;
  const active = {
    id: "current", tenant_id: sampleData.currentTenant.id, connector_id: "web",
    enabled: true, settings: {}, secret_set: false, auth_type: "none", scopes: [],
  };
  const retired = { ...active, id: "retired", enabled: false };
  for (const configs of [[active, retired], [retired, active]]) {
    const connectors = mapConnectorCatalogWithConfigs([web], configs);
    expect(connectors[0].tenant_config_id).toBe(active.id);
    expect(webSearchSupportedForModel({ tools: [], connectors }, connectedOpenRouterModel)).toBe(true);
  }
});

test("cloud sources require a catalog entry and respect every workspace hide flag", () => {
  const active = {
    id: "active", tenant_id: sampleData.currentTenant.id, connector_id: "box",
    enabled: true, settings: {}, secret_set: true, auth_type: "oauth", scopes: [],
  };
  const hidden = { ...active, id: "hidden", enabled: false, hidden: true };
  const box = { ...sampleData.connectors[0], id: "box", platform_enabled: true, tenant_enabled: true };
  for (const configs of [[active, hidden], [hidden, active]]) {
    expect(mapConnectorCatalogWithConfigs([box], configs)).toMatchObject([
      { tenant_enabled: true, tenant_config_id: active.id, hidden: true, deployment_enabled: true },
    ]);
    expect(mapConnectorCatalogWithConfigs([], configs)).toMatchObject([
      { deployment_enabled: false, hidden: true },
    ]);
  }
});

test("Web needs a catalog entry but does not require a workspace override", () => {
  const web = sampleData.connectors.find((item) => item.id === "web")!;
  const allowed = mapConnectorCatalogWithConfigs([{ ...web, platform_enabled: true, tenant_enabled: true }], []);
  const orphan = mapConnectorCatalogWithConfigs([], [{
    id: "old-web", tenant_id: sampleData.currentTenant.id, connector_id: "web",
    enabled: true, settings: {}, secret_set: false, auth_type: "none", scopes: [],
  }]);
  const offered = (connectors: BootstrapData["connectors"]) =>
    webSearchSupportedForModel({ tools: [], connectors }, connectedOpenRouterModel);
  expect(offered(allowed)).toBe(true);
  expect(offered([])).toBe(false);
  expect(offered(orphan)).toBe(false);
});

test("Web respects the tool's availability and both local and upstream model IDs", () => {
  const tool = sampleData.tools.find((item) => item.id === "tool-web-search")!;
  const model = { ...connectedOpenRouterModel, upstream_model_id: "upstream" };
  const offered = (ids: string[], enabled = true) =>
    webSearchSupportedForModel({
      connectors: sampleData.connectors,
      tools: [{ ...tool, enabled, connected_model_ids: ids }],
    }, model);
  expect(offered([])).toBe(true);
  expect(offered([model.id])).toBe(true);
  expect(offered(["upstream"])).toBe(true);
  expect(offered(["another"])).toBe(false);
  expect(offered([model.id], false)).toBe(false);
  expect(webSearchSupportedForModel(sampleData, undefined)).toBe(false);
});

test("first-use model preference favors text output over image generation regardless of catalog order or family rank", () => {
  const image: ModelConfig = {
    ...connectedOpenRouterModel,
    id: "image-specialist",
    name: "Google: Gemini 2.5 Flash Image",
    upstream_model_id: "google/gemini-2.5-flash-image",
    capabilities: { input_modalities: ["text", "image"], output_modalities: ["text", "image"] },
  };
  const text: ModelConfig = {
    ...connectedOpenRouterModel,
    capabilities: { input_modalities: ["text", "image"], output_modalities: ["text"] },
  };

  expect(preferredModel([image, text])?.id).toBe(text.id);
  expect(preferredModel([text, image])?.id).toBe(text.id);
  expect(preferredModel([image])?.id).toBe(image.id);
});

test("first-use model preference uses reported outputs instead of an image-like name and retains unreported models", () => {
  const text: ModelConfig = {
    ...connectedOpenRouterModel,
    name: "Image research mini",
    capabilities: { output_modalities: ["text"] },
  };
  const image: ModelConfig = {
    ...connectedOpenRouterModel,
    id: "gpt-5-specialist",
    name: "Large model",
    capabilities: { output_modalities: ["image"] },
  };
  const unreported = { ...text, id: "unreported", capabilities: null };

  expect(preferredModel([image, text])?.id).toBe(text.id);
  expect(preferredModel([image, unreported])?.id).toBe(unreported.id);
  expect(preferredModel([])).toBeNull();
});

test("only a model that reports image output counts as an image model", () => {
  expect(isImageGenerationModel({ capabilities: { output_modalities: ["text", "image"] } })).toBe(true);
  expect(isImageGenerationModel({ capabilities: { output_modalities: ["text"], input_modalities: ["image"] } })).toBe(false);
  // Partial or missing capability data is a text model, never a crash.
  expect(isImageGenerationModel({ capabilities: { input_modalities: ["image"] } })).toBe(false);
  expect(isImageGenerationModel({ capabilities: null })).toBe(false);
});

test("an image deployment with no capability data is known by its name, as the server knows it", () => {
  // Azure AI Foundry deployments added by hand carry no capability data.
  for (const upstream of ["gpt-image-1", "MAI-Image-1", "openai/dall-e-3", "imagen-4", "google/gemini-3.1-flash-image-preview"]) {
    expect(isImageGenerationModel({ capabilities: null, upstream_model_id: upstream })).toBe(true);
  }
  expect(isImageGenerationModel({ capabilities: { output_modalities: [] }, upstream_model_id: "gpt-image-1" })).toBe(true);
  for (const upstream of ["gpt-5.5", "openai/gpt-4o-mini", "imagery-mini", "claude-sonnet-5-5", null]) {
    expect(isImageGenerationModel({ capabilities: null, upstream_model_id: upstream })).toBe(false);
  }
  // Reported outputs win over the name.
  expect(isImageGenerationModel({ capabilities: { output_modalities: ["text"] }, upstream_model_id: "gpt-image-1" })).toBe(false);
});

function withCatalogOnlyModel(me: BootstrapData["me"]) {
  const catalogOnlyModel: ModelConfig = {
    ...connectedOpenRouterModel,
    id: "openrouter-catalog-only-owner-test",
    name: "OpenRouter: Catalog Only Owner Test",
    upstream_model_id: "meta-llama/llama-3.3-70b-instruct",
    platform_enabled: false,
    group_ids: [],
  };
  return {
    data: {
      ...sampleData,
      me,
      models: [...sampleData.models, catalogOnlyModel],
    },
    catalogOnlyModel,
  };
}

test("platform owners do not see catalog-only provider models in runtime selectors", () => {
  const { data, catalogOnlyModel } = withCatalogOnlyModel(owner);

  expect(isModelUsable(data, catalogOnlyModel)).toBe(false);
  expect(usableModels(data).map((model) => model.id)).not.toContain(catalogOnlyModel.id);
  expect(approvedWorkspaceModels(data).map((model) => model.id)).not.toContain(catalogOnlyModel.id);
});

test("regular users cannot use connected provider catalog models until enabled and granted", () => {
  const { data, catalogOnlyModel } = withCatalogOnlyModel(regularUser);

  expect(isModelUsable(data, catalogOnlyModel)).toBe(false);
  expect(usableModels(data).map((model) => model.id)).not.toContain(catalogOnlyModel.id);
});

test.each([usableModels, approvedWorkspaceModels])("cached agent profiles follow current grants in every model menu (%#)", (models) => {
  const base = { ...connectedOpenRouterModel, platform_enabled: true, group_ids: regularUser.group_ids };
  const agent: ModelConfig = {
    ...base, id: "shared-profile", is_custom: true, created_by: "user-admin", visibility: "tenant",
  };
  const data = { ...sampleData, me: regularUser, models: [base, agent] };
  expect(models(data)).toEqual([base, agent]);
  const pending = { ...data, me: { ...regularUser, role: "TEMP_USER" as const } };
  expect(agentProfileVisibleToUser(pending, agent)).toBe(false);
  expect(models(pending)).toEqual([base]);
  const groups = data.groups.map((group) => ({
    ...group, permissions: { ...group.permissions, agents_access: false },
  }));
  expect(models({ ...data, groups })).toEqual([base]);
  expect(models({ ...data, models: [base, { ...agent, visibility: "private" }] })).toEqual([base]);
});

test("a private agent is its creator's by account, never by a name someone else can take", () => {
  const agent: ModelConfig = {
    ...connectedOpenRouterModel,
    id: "agent-private-casey",
    is_custom: true,
    created_by: "user-casey",
    visibility: "private",
    group_ids: [],
  };
  const isMine = (created_by: string | undefined, me = regularUser) =>
    agentProfileCreatorMatches({ ...sampleData, me }, { ...agent, created_by });
  const casey = sampleData.users.find((user) => user.id === "user-casey")!;

  expect(isMine("user-casey", casey)).toBe(true);
  expect(isMine("user-casey")).toBe(false);
  expect(isMine(regularUser.display_name)).toBe(false);
  expect(isMine(regularUser.email)).toBe(false);
  expect(isMine(undefined)).toBe(false);
});

test("agent profile visibility keeps owners and admins above user scopes", () => {
  const privateAgent: ModelConfig = {
    ...connectedOpenRouterModel,
    id: "agent-private-casey",
    name: "Casey Private Agent",
    platform_enabled: false,
    is_custom: true,
    created_by: "user-casey",
    visibility: "private",
    group_ids: [],
    meta_prompt: "Keep this workspace private to the creator.",
  };
  const groupAgent: ModelConfig = {
    ...privateAgent,
    id: "agent-finance-only",
    name: "Finance Agent",
    created_by: "user-admin",
    visibility: "group",
    group_ids: ["group-finance"],
  };
  const tenantAgent: ModelConfig = {
    ...privateAgent,
    id: "agent-tenant-wide",
    name: "Tenant Wide Agent",
    created_by: "user-admin",
    visibility: "tenant",
  };
  const admin = sampleData.users.find((user) => user.id === "user-admin")!;
  const casey = sampleData.users.find((user) => user.id === "user-casey")!;
  const janeData: BootstrapData = {
    ...sampleData,
    me: regularUser,
    models: [...sampleData.models, privateAgent, groupAgent, tenantAgent],
  };
  const adminData: BootstrapData = { ...janeData, me: admin };
  const caseyData: BootstrapData = { ...janeData, me: casey };

  expect(visibleAgentProfiles(adminData).map((model) => model.id)).toEqual(
    expect.arrayContaining(["agent-private-casey", "agent-finance-only", "agent-tenant-wide"]),
  );
  expect(agentProfileVisibleToUser(janeData, privateAgent)).toBe(false);
  expect(agentProfileVisibleToUser(janeData, groupAgent)).toBe(false);
  expect(agentProfileVisibleToUser(janeData, tenantAgent)).toBe(true);
  expect(agentProfileVisibleToUser(caseyData, privateAgent)).toBe(true);

  // A permission refresh may arrive while the previous model list is still cached.
  const revoked = janeData.groups.map((group) => ({
    ...group, permissions: { ...group.permissions, agents_access: false },
  }));
  expect(visibleAgentProfiles({ ...janeData, groups: revoked })).toEqual([]);
  expect(agentProfileVisibleToUser({ ...adminData, groups: revoked }, tenantAgent)).toBe(true);
  const another = { ...revoked[0], id: "grant", permissions: { agents_access: true } };
  expect(agentProfileVisibleToUser({
    ...janeData, groups: [...revoked, another], me: { ...regularUser, group_ids: [...regularUser.group_ids, another.id] },
  }, tenantAgent)).toBe(true);
});

test("modelLabLabel derives the lab from route namespace with name fallback", async () => {
  const { modelLabLabel } = await import("./modelAccess");
  expect(modelLabLabel({ name: "OpenAI: GPT-5.5", upstream_model_id: "openai/gpt-5.5" })).toBe("OpenAI");
  expect(modelLabLabel({ name: "xAI: Grok 4.5", upstream_model_id: "x-ai/grok-4.5" })).toBe("xAI");
  expect(modelLabLabel({ name: "Meta Llama", upstream_model_id: "meta-llama/llama-4-70b" })).toBe("Meta");
  // Unknown namespaces title-case instead of vanishing into "Other".
  expect(modelLabLabel({ name: "New Vendor Model", upstream_model_id: "new-lab/model-1" })).toBe("New Lab");
  // No namespace: the display-name prefix decides.
  expect(modelLabLabel({ name: "Anthropic: Claude Opus 4.8", upstream_model_id: "claude-opus-4-8" })).toBe(
    "Anthropic",
  );
  expect(modelLabLabel({ name: "Hermes Demo Agent", upstream_model_id: undefined })).toBe("Other");
});

test("supportsReasoningEffort activates only for reasoning-capable model families", () => {
  const routeModel = (id: string, name: string, upstream: string | undefined) => ({
    id,
    name,
    upstream_model_id: upstream,
  });

  expect(supportsReasoningEffort(routeModel("openrouter-openai-gpt-5-5", "OpenAI: GPT-5.5", "openai/gpt-5.5"))).toBe(
    true,
  );
  expect(supportsReasoningEffort(routeModel("o3-mini", "o3-mini", "o3-mini"))).toBe(true);
  expect(supportsReasoningEffort(routeModel("openai-o4-mini", "o4 mini", "openai/o4-mini"))).toBe(true);
  expect(
    supportsReasoningEffort(routeModel("claude-sonnet", "Claude Sonnet 4.6", "anthropic/claude-sonnet-4.6")),
  ).toBe(true);
  expect(supportsReasoningEffort(routeModel("claude-opus", "Claude Opus 4.8", "claude-opus-4-8"))).toBe(true);
  // Claude Haiku 5 takes effort too (Azure AI Foundry, live).
  expect(supportsReasoningEffort(routeModel("foundry-claude-haiku", "Claude Haiku 5.5", "claude-haiku-5-5"))).toBe(true);
  // Live Foundry GPT-6.1 Sol takes low, medium, and high effort.
  expect(supportsReasoningEffort(routeModel("foundry-gpt-6-1-sol", "GPT-6.1 Sol", "gpt-6.1-sol"))).toBe(true);
  expect(supportsReasoningEffort(routeModel("groq-gpt-oss-120b", "GPT OSS 120B", "openai/gpt-oss-120b"))).toBe(true);
  // Grok versions with OpenRouter effort control (per supported_parameters).
  expect(
    supportsReasoningEffort(routeModel("openrouter-x-ai-grok-4-5", "xAI: Grok 4.5", "x-ai/grok-4.5")),
  ).toBe(true);
  expect(
    supportsReasoningEffort(routeModel("openrouter-x-ai-grok-4-3", "xAI: Grok 4.3", "x-ai/grok-4.3")),
  ).toBe(true);
  expect(
    supportsReasoningEffort(
      routeModel("openrouter-x-ai-grok-4-20-multi-agent", "xAI: Grok 4.20 Multi-Agent", "x-ai/grok-4.20-multi-agent"),
    ),
  ).toBe(true);

  expect(supportsReasoningEffort(routeModel("gpt-4o", "GPT-4o", "gpt-4o"))).toBe(false);
  // Grok 4.20 base and Grok Build expose reasoning without effort control.
  expect(
    supportsReasoningEffort(routeModel("openrouter-x-ai-grok-4-20", "xAI: Grok 4.20", "x-ai/grok-4.20")),
  ).toBe(false);
  expect(
    supportsReasoningEffort(routeModel("openrouter-x-ai-grok-build", "xAI: Grok Build 0.1", "x-ai/grok-build-0.1")),
  ).toBe(false);

  // Provider-reported capability metadata is authoritative when present:
  // it enables vendors the heuristics never cover and disables models whose
  // catalog says effort is unsupported, regardless of the name.
  expect(
    supportsReasoningEffort({
      ...routeModel("gemini-flash", "Google: Gemini 3 Flash", "google/gemini-3-flash-preview"),
      capabilities: { supported_parameters: ["reasoning", "reasoning_effort", "tools"] },
    }),
  ).toBe(true);
  expect(
    supportsReasoningEffort({
      ...routeModel("gpt-5-image", "OpenAI: GPT-5 Image", "openai/gpt-5-image"),
      capabilities: { supported_parameters: ["temperature", "tools"] },
    }),
  ).toBe(false);
  expect(
    supportsReasoningEffort(routeModel("openrouter-openai-gpt-4o-mini", "OpenAI: GPT-4o mini", "openai/gpt-4o-mini")),
  ).toBe(false);
  expect(supportsReasoningEffort(routeModel("gpt-4.1", "GPT-4.1", "gpt-4.1"))).toBe(false);
  expect(
    supportsReasoningEffort(routeModel("claude-legacy", "Claude 3.5 Sonnet", "anthropic/claude-3.5-sonnet")),
  ).toBe(false);
  expect(supportsReasoningEffort(undefined)).toBe(false);
});

test("the picture notice says why no picture can be generated and what the reader can do about it", () => {
  const draws: ModelConfig = {
    ...connectedOpenRouterModel,
    id: "draws",
    name: "MAI-Image 2.5 Pro",
    platform_enabled: true,
    capabilities: { input_modalities: ["text"], output_modalities: ["image"] },
  };
  const writes = sampleData.models.filter((model) => !isImageGenerationModel(model));
  const world = (me: BootstrapData["me"], ...pictureModels: ModelConfig[]): BootstrapData => ({
    ...sampleData,
    me,
    models: [...writes, ...pictureModels],
  });
  const disconnected = (data: BootstrapData): BootstrapData => ({
    ...data,
    providers: data.providers.map((provider) => (provider.id === draws.provider_id ? { ...provider, connected: false } : provider)),
  });
  const shared = { ...draws, group_ids: regularUser.group_ids };
  const unshared = { ...draws, group_ids: ["group-nobody"] };
  const off = { ...draws, platform_enabled: false };

  // A model that is on, connected, and shared: nothing to say.
  expect(usablePictureModel(world(owner, draws))?.id).toBe("draws");
  expect(pictureModelNotice(world(owner, draws))).toBeNull();
  expect(pictureModelNotice(world(regularUser, shared))).toBeNull();
  expect(usablePictureModel(world(regularUser, unshared))).toBeNull();
  expect(usablePictureModel(world(owner))).toBeNull();
  // The first usable one is used, whatever sits before it.
  expect(usablePictureModel(world(owner, off, { ...draws, id: "second" }))?.id).toBe("second");

  // The owner is told which switch to flip.
  expect(pictureModelNotice(world(owner))).toEqual({
    headline: "No image model is set up.",
    fix: "In the Platform Owner Console, open Models, sync your provider's models, then turn on an image model.",
  });
  expect(pictureModelNotice(world(owner, off))).toEqual({
    headline: "The image model is turned off.",
    fix: "In the Platform Owner Console, open Models and turn on MAI-Image 2.5 Pro.",
  });
  expect(pictureModelNotice(disconnected(world(owner, draws)))).toEqual({
    headline: "The image model's provider is not connected.",
    fix: `In the Platform Owner Console, reconnect ${draws.provider_name}.`,
  });
  // A connected one that is off is named ahead of one whose provider is down.
  const elsewhere = { ...off, id: "elsewhere", name: "Other Image", provider_id: "provider-missing", provider_name: "Missing" };
  expect(pictureModelNotice(world(owner, elsewhere, off))?.fix).toContain("turn on MAI-Image 2.5 Pro");

  // A tenant administrator shares a model that is on.
  const admin = { ...regularUser, role: "TENANT_ADMIN" as const };
  expect(pictureModelNotice(world(admin, unshared))).toEqual({
    headline: "An image model is enabled, but your group doesn't have access to it.",
    fix: "In the Admin console, open Model Access and share MAI-Image 2.5 Pro with your group.",
  });
  expect(pictureModelNotice(world(admin, shared))).toBeNull();
  // With none in view, the browser cannot tell a model that is off from one
  // that is on and not shared: non-owners only receive models their groups
  // may use. So the notice names both remedies and claims neither cause.
  const adminHasNone = {
    headline: "No image model is available to your groups.",
    fix: "In the Admin console, open Model Access and share one with your group. If none is listed there, ask your service team to turn one on.",
  };
  expect(pictureModelNotice(world(admin))).toEqual(adminHasNone);
  expect(pictureModelNotice(world(admin, off))).toEqual(adminHasNone);

  // Everyone else is told whom to ask, for either remedy.
  const userHasNone = {
    headline: "No image model is available to you yet.",
    fix: "Ask your administrator to enable one or share one with your group.",
  };
  expect(pictureModelNotice(world(regularUser))).toEqual(userHasNone);
  expect(pictureModelNotice(world(regularUser, { ...shared, platform_enabled: false }))).toEqual(userHasNone);
  expect(pictureModelNotice(disconnected(world(regularUser, shared)))).toEqual(userHasNone);
  expect(pictureModelNotice(world(regularUser, unshared))).toEqual({
    headline: "An image model is enabled, but your group doesn't have access to it.",
    fix: "Ask your administrator to share it with your group.",
  });
  for (const notice of [adminHasNone, userHasNone]) {
    expect(pictureModelNoticeText(notice)).not.toMatch(/is (turned )?off|is not shared/);
  }

  expect(pictureModelNoticeText(userHasNone)).toBe(
    "No image model is available to you yet. Ask your administrator to enable one or share one with your group.",
  );
});
