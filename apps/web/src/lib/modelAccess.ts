import { connectorSwitchedOn } from "./connectors";
import type { BootstrapData, ModelConfig } from "./types";

function providerForModel(data: BootstrapData, model: ModelConfig) {
  return data.providers.find((provider) => provider.id === model.provider_id);
}

function userCanAccessModel(data: BootstrapData, model: ModelConfig) {
  if (!model.platform_enabled) return false;
  if (data.me.role === "PLATFORM_OWNER") return true;
  if (isAgentProfile(model) && !agentProfileVisibleToUser(data, model)) return false;
  return model.group_ids.some((groupId) => data.me.group_ids.includes(groupId));
}

export function isModelUsable(data: BootstrapData, model: ModelConfig) {
  return Boolean(providerForModel(data, model)?.connected) && userCanAccessModel(data, model);
}

/** The first image model the signed-in person can use right now, or null. */
export function usablePictureModel(data: BootstrapData): ModelConfig | null {
  return data.models.find((model) => isModelUsable(data, model) && isImageGenerationModel(model)) ?? null;
}

/** Why no picture can be generated, and what the reader can do about it. */
export type PictureModelNotice = { headline: string; fix: string };

/** Says why nobody here can generate a picture right now; null when someone
 * can. Each reader is told the step that is theirs to take: the platform
 * owner turns a model on, a tenant administrator shares one with a group or
 * asks the owner, and everyone else is told whom to ask. */
export function pictureModelNotice(data: BootstrapData): PictureModelNotice | null {
  if (usablePictureModel(data)) return null;
  const pictureModels = data.models.filter(isImageGenerationModel);
  const connected = pictureModels.filter((model) => providerForModel(data, model)?.connected);
  if (data.me.role === "PLATFORM_OWNER") return ownerPictureNotice(pictureModels, connected);
  const admin = data.me.role === "TENANT_ADMIN";
  const on = connected.find((model) => model.platform_enabled);
  if (on) {
    return {
      headline: "An image model is on, but your group cannot use it.",
      fix: admin
        ? `In the Admin console, open Model Access and share ${on.name} with your group.`
        : "Ask your administrator to share it with your group.",
    };
  }
  // Anyone but the platform owner receives only the models their groups may
  // use. With none in view, a model may be off, or on and not shared with
  // them: the notice names both remedies and claims neither cause.
  return admin
    ? {
        headline: "Your groups have no image model they can use.",
        fix: "In the Admin console, open Model Access and share one with your group. If none is listed there, ask your service team to turn one on.",
      }
    : {
        headline: "You have no image model you can use.",
        fix: "Ask your administrator to turn one on, or to share one with your group.",
      };
}

/** The platform owner's notice: nothing set up, a provider down, or a model
 * switched off, each with the place in their console that fixes it. */
function ownerPictureNotice(pictureModels: ModelConfig[], connected: ModelConfig[]): PictureModelNotice {
  if (!pictureModels.length) {
    return {
      headline: "No image model is set up.",
      fix: "In the Platform Owner Console, open Models, sync your provider's models, then turn on an image model.",
    };
  }
  if (!connected.length) {
    return {
      headline: "The image model's provider is not connected.",
      fix: `In the Platform Owner Console, reconnect ${pictureModels[0].provider_name}.`,
    };
  }
  return {
    headline: "The image model is turned off.",
    fix: `In the Platform Owner Console, open Models and turn on ${connected[0].name}.`,
  };
}

/** The notice as one line, for a tooltip or an error. */
export function pictureModelNoticeText(notice: PictureModelNotice): string {
  return `${notice.headline} ${notice.fix}`;
}

export function usableModels(data: BootstrapData) {
  return data.models.filter((model) => isModelUsable(data, model));
}

export function approvedWorkspaceModels(data: BootstrapData) {
  return usableModels(data);
}

export function isAgentProfile(model: ModelConfig) {
  if (model.agentic_companion) return true;
  return Boolean(
    model.is_custom &&
      (model.created_by ||
        model.meta_prompt ||
        model.knowledge_config_ids?.length ||
        model.tool_config_ids?.length ||
        model.prompt_template_ids?.length ||
        model.skill_file_ids?.length),
  );
}

function canUseAgents({ groups, me }: BootstrapData) {
  // Grants are additive. Existing groups without an explicit setting retain access.
  return groups.some((group) => me.group_ids.includes(group.id) && group.permissions.agents_access !== false);
}

export function agentProfileVisibleToUser(data: BootstrapData, model: ModelConfig) {
  if (!isAgentProfile(model)) return false;
  if (["PLATFORM_OWNER", "TENANT_ADMIN"].includes(data.me.role)) return true;
  if (data.me.role === "TEMP_USER" || !canUseAgents(data)) return false;
  const visibility = model.visibility ?? "tenant";
  if (visibility === "organization" || visibility === "tenant") return Boolean(data.me.tenant_id || data.currentTenant.id);
  if (visibility === "private") return agentProfileCreatorMatches(data, model);
  return model.group_ids.some((groupId) => data.me.group_ids.includes(groupId));
}

export function visibleAgentProfiles(data: BootstrapData) {
  return data.models.filter((model) => agentProfileVisibleToUser(data, model));
}

export function agentProfileCreatorMatches(data: BootstrapData, model: ModelConfig | null) {
  const createdBy = model?.created_by?.trim().toLowerCase();
  if (!createdBy) return false;
  return [data.me.id, data.me.email, data.me.display_name].some(
    (value) => value.trim().toLowerCase() === createdBy,
  );
}

/**
 * Models with controllable reasoning depth. Provider-reported capability
 * metadata (captured at model sync, e.g. OpenRouter supported_parameters) is
 * authoritative when present — it covers every vendor, including families the
 * heuristics below never will. Without capability data, fall back to known
 * families: OpenAI o-series (o1/o3/o4) and the GPT-5 and GPT-6 families, Claude Opus
 * 4.5+ / Sonnet 4.6+ / the Claude 5 family, and xAI Grok 4.3+, 4.5, and
 * 4.20 Multi-Agent (Grok 4.20 base and Grok Build expose reasoning but no
 * effort control). The composer's Fast–Smart slider only activates for
 * supported models; the API gateway enforces the same gate before forwarding
 * the parameter upstream, so non-reasoning models never receive a parameter
 * they would reject.
 */
export function supportsReasoningEffort(
  model: Pick<ModelConfig, "id" | "name" | "upstream_model_id" | "capabilities"> | undefined,
): boolean {
  if (!model) return false;
  const supportedParameters = model.capabilities?.supported_parameters ?? [];
  if (supportedParameters.length > 0) return supportedParameters.includes("reasoning_effort");
  const route = `${model.id} ${model.name} ${model.upstream_model_id ?? ""}`.toLowerCase();
  if (/(?:^|[^a-z0-9])o[134](?:[^a-z0-9]|$)/.test(route)) return true;
  if (/gpt-[56]/.test(route) || route.includes("gpt-oss")) return true;
  if (/grok-4[.-](?:[3-9](?:[^0-9]|$)|20-multi-agent)/.test(route)) return true;
  return /claude-(?:opus-4[.-][5-9]|sonnet-4[.-][6-9]|(?:opus|sonnet|haiku|fable|mythos)-5)/.test(route);
}

const MODEL_LAB_LABELS: Record<string, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google",
  "x-ai": "xAI",
  xai: "xAI",
  "meta-llama": "Meta",
  meta: "Meta",
  mistralai: "Mistral",
  mistral: "Mistral",
  qwen: "Qwen",
  deepseek: "DeepSeek",
  cohere: "Cohere",
  nvidia: "NVIDIA",
  microsoft: "Microsoft",
  amazon: "Amazon",
  perplexity: "Perplexity",
  moonshotai: "Moonshot",
  minimax: "MiniMax",
  "z-ai": "Z.ai",
  bytedance: "ByteDance",
  baidu: "Baidu",
  ai21: "AI21",
  inflection: "Inflection",
};

/**
 * Human label for the lab behind a model, derived from the upstream route
 * namespace ("openai/gpt-5.5" → OpenAI) with the display-name prefix
 * ("xAI: Grok 4.5") as fallback. Unknown namespaces title-case their slug so
 * new labs group correctly without a code change; models with neither signal
 * land in "Other".
 */
export function modelLabLabel(model: Pick<ModelConfig, "name" | "upstream_model_id">): string {
  const upstream = (model.upstream_model_id ?? "").trim();
  if (upstream.includes("/")) {
    const namespace = upstream.split("/", 1)[0]!.toLowerCase();
    if (MODEL_LAB_LABELS[namespace]) return MODEL_LAB_LABELS[namespace];
    if (namespace) {
      return namespace
        .split("-")
        .map((part) => (part ? part[0]!.toUpperCase() + part.slice(1) : part))
        .join(" ");
    }
  }
  const namePrefix = model.name.split(":", 1)[0]!.trim();
  if (namePrefix && namePrefix !== model.name.trim()) {
    const known = MODEL_LAB_LABELS[namePrefix.toLowerCase()];
    return known ?? namePrefix;
  }
  return "Other";
}

/**
 * Vendor-neutral ordering used only to pick a sensible first-run default
 * model when the user has not chosen one. Current flagship generations from
 * every major vendor share the top tier; "mini"/"lite"/"nano" variants sink.
 * The reported context window breaks ties so bigger workhorse models win
 * within a tier without favoring any one provider.
 */
export function modelCapabilityRank(model: ModelConfig) {
  const route = `${model.id} ${model.name} ${model.upstream_model_id ?? ""}`.toLowerCase();
  const small = /mini|lite|nano|tiny|micro/.test(route);
  const flagship =
    /gpt-5|claude-(?:opus|sonnet|fable|mythos)|opus-4|sonnet-4|grok-[4-9]|gemini-[3-9]|gemini-2[.-]5-pro|deepseek-(?:v[3-9]|r[1-9])|llama-[4-9]|qwen[3-9]/.test(
      route,
    );
  const base = small ? 25 : flagship ? 90 : 50;
  // Context window as a bounded tiebreaker (0–9) inside a tier.
  const contextBonus = Math.min(9, Math.floor((model.context_window ?? 0) / 250_000));
  return base + contextBonus;
}

/** Candidates for an automatic text-workflow default. Image-output models
 * remain selectable, but should not win a fresh chat or draft when another
 * usable model exists. Missing metadata stays eligible; input image support
 * does not imply image generation. */
export function modelsForTextDefault(models: ModelConfig[]) {
  const nonImageModels = models.filter((model) => !isImageGenerationModel(model));
  return nonImageModels.length > 0 ? nonImageModels : models;
}

// Mirrors _IMAGE_OUTPUT_UPSTREAM_PATTERN in services/api/app/routes/chat.py:
// gpt-image-1, MAI-Image-1, dall-e-3, imagen-4, gemini-…-flash-image-preview.
const IMAGE_OUTPUT_UPSTREAM_PATTERN = /(?:^|[/-])(?:image|dall-e|imagen)(?:$|[-/.])/i;

/** Image-output models make pictures. Drafts keeps them behind the scenes for
 * deck and document pictures instead of offering them as a drafting model.
 * Reported output modalities decide; a model with none reported (an Azure AI
 * Foundry deployment added by hand) is known by its deployment name, as the
 * server knows it. */
export function isImageGenerationModel(model: Pick<ModelConfig, "capabilities"> & { upstream_model_id?: string | null }) {
  const outputs = model.capabilities?.output_modalities ?? [];
  if (outputs.length > 0) return outputs.includes("image");
  return IMAGE_OUTPUT_UPSTREAM_PATTERN.test(model.upstream_model_id ?? "");
}

export function preferredModel(models: ModelConfig[]) {
  return [...modelsForTextDefault(models)].sort((first, second) => modelCapabilityRank(second) - modelCapabilityRank(first))[0] ?? null;
}

/**
 * Web search works with every provider: OpenRouter-backed models use
 * OpenRouter's built-in web search server tool (native provider search where
 * the model family supports it), and all other providers get results from
 * the platform-hosted search engine (SearXNG, DuckDuckGo, or provider-hosted
 * OpenAI/Anthropic search) injected as context by the API. Governance:
 * - The Web Search connector (Admin console → Connections → Connectors) is the
 *   deployment-wide on/off switch; the API enforces it too.
 * - A `tool-web-search` tool config can additionally restrict web search to
 *   specific models; when absent, it is available everywhere.
 */
export function webSearchSupportedForModel(
  data: Pick<BootstrapData, "tools" | "connectors">,
  model: Pick<ModelConfig, "id" | "provider_id" | "provider_name" | "upstream_model_id"> | undefined,
): boolean {
  if (!model) return false;
  const web = data.connectors.find((connector) => connector.id === "web");
  if (!web || !connectorSwitchedOn(web)) return false;
  const webSearchTool = data.tools.find((tool) => tool.id === "tool-web-search");
  if (!webSearchTool) return true;
  if (!webSearchTool.enabled || webSearchTool.status !== "ready") return false;
  return webToolSupportsModel(webSearchTool.connected_model_ids ?? [], model);
}

function webToolSupportsModel(connectedModelIds: string[], model: Pick<ModelConfig, "id" | "upstream_model_id">) {
  return (
    connectedModelIds.length === 0 ||
    connectedModelIds.includes(model.id) ||
    (model.upstream_model_id ? connectedModelIds.includes(model.upstream_model_id) : false)
  );
}
