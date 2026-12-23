import { SelectControl } from "./SelectControl";
import { ProviderBrandLogo } from "./providerIcons";
import * as Tabs from "@radix-ui/react-tabs";
import { QRCodeSVG } from "qrcode.react";
import {
  BarChart3,
  BookOpen,
  Bot,
  Bug,
  ChevronDown,
  Clock3,
  Copy,
  DatabaseZap,
  Download,
  Edit3,
  Eye,
  Filter,
  KeyRound,
  LineChart,
  ListChecks,
  Lock,
  Mail,
  MessageSquareText,
  Palette,
  Paperclip,
  Plus,
  QrCode,
  RotateCcw,
  Save,
  Search,
  ServerCog,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { Fragment, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { PlatformSection } from "../lib/appRoute";
import { SearchIndexCard } from "./SearchIndexCard";

import { LazyChunkBoundary, lazyWithReload } from "../lib/lazyChunk";
import { useOpenedSections } from "../lib/useOpenedSections";
import type {
  AuditEvent,
  BootstrapData,
  Connector,
  ElasticConnectionTestRequest,
  ElasticConnectionTestResult,
  ElasticExportSettingsUpdateRequest,
  ElasticStatus,
  ElasticStreamId,
  ModelConfig,
  PlatformProviderKeyCreateRequest,
  PlatformSettings,
  PlatformSettingsUpdateRequest,
  Provider,
  ProviderKey,
  ProviderKeySecret,
  ProviderModelSyncResult,
  Role,
  SecurityAlert,
  SsoConfig,
  Tenant,
  TenantBrandingUpdateRequest,
  AlertNotification,
  AlertRule,
  AlertRuleCreateRequest,
  AlertRuleUpdateRequest,
  EmailSettings,
  EmailSettingsUpdateRequest,
  ChatFeedbackRecord,
  IssueReportRecord,
  EmailTestResult,
  RetentionBatchRequest,
  RetentionBatchResult,
  RetentionTaggedThread,
  TenantRetentionPolicy,
  TenantRetentionPolicyUpdateRequest,
  UsageRecord,
  UsageSummary,
  UserPromptRecord,
  User as PlatformUser,
  AdminSsoConfigCreateRequest,
  AdminSsoConfigUpdateRequest,
  AdminUserCreateRequest,
  AdminUserUpdateRequest,
} from "../lib/types";
import { flaggedIn } from "../lib/securityAlerts";
import {
  CHAT_FEEDBACK_UPDATED_EVENT,
  loadChatFeedback,
  type ChatFeedbackEvent,
} from "../lib/chatFeedback";
import { ssoInitiateLoginUri, ssoRedirectUri, type SsoTestResult } from "../lib/api";
import {
  getPlatformUsageBudget,
  updatePlatformUsageBudget,
  UsageBudgetRequestError,
  type TenantUsageBudgetSnapshot,
} from "../lib/api/platform";
import { modelLabLabel } from "../lib/modelAccess";
import { NO_TENANT_IN_SCOPE_DETAIL, NO_TENANT_IN_SCOPE_TITLE, scopedTenantSlug } from "../lib/tenantScope";
import { userIdentityTooltip } from "../lib/userIdentity";
import { BrandIcon, Logo, Panel, Pill, StableLabel, Toggle } from "./Primitives";
import {
  brandDisplayName,
  compactBrandSources,
  isCompactBrandImage,
  type BrandAssets,
} from "../lib/brandIcon";
import { BRAND_IMAGE_ACCEPT, describeBrandImageProblem, prepareBrandImage } from "../lib/brandImage";
import { normalizeHexColor } from "../lib/brandTheme";
import { UserAvatar } from "./UserAvatar";
import {
  EMPTY_SECTION_SCOPE,
  SectionScopeFilter,
  scopeFilenamePart,
  toggleScopeUser,
  sectionScopeMatch,
  timestampInDateRange,
  type SectionScope,
} from "./SectionScopeFilter";

const OwnerDocumentationModal = lazyWithReload("owner-documentation", () =>
  import("./OwnerTrainingVideos").then((module) => ({ default: module.OwnerDocumentationModal })),
);
import { deactivateOwnerQuestion, deletePersonQuestion } from "./accountQuestions";
import { useConfirmDialog } from "./ConfirmDialog";
import { consoleExports } from "./consoleExports";
import type { RecordPage } from "../lib/exportRows";
import { describeLastActive } from "../lib/lastActive";
import { useModalFocus } from "../lib/useModalFocus";
import { PasswordResetDialog } from "./PasswordResetDialog";
import {
  AUDIT_TRAIL_EXPORT_COLUMNS,
  CHAT_FEEDBACK_EXPORT_COLUMNS,
  PROMPT_ACTIVITY_EXPORT_COLUMNS,
  RUNTIME_ANALYTICS_EXPORT_COLUMNS,
  USAGE_RECORD_EXPORT_COLUMNS,
  type FeedbackDisplayItem,
} from "../lib/consoleExportColumns";
import { runtimeRecordsFromAudit, runtimeThreadIds } from "../lib/runtimeRecords";
import { useThreadTitles, type ThreadTitleLoader } from "../lib/threadTitles";
import { ActivityPersonCard } from "./ActivityPersonCard";
import { DataExportControl } from "./DataExportControl";
import { RuntimeRecordList } from "./RuntimeRecordList";
import { FeedbackConversationPreview, PromptActivityList } from "./PromptActivityList";
import { UserFilterControl } from "./UserFilterControl";
import { renderConcealed } from "./ConcealedText";
import { IssueReportPreview } from "./IssueReportPreview";
import { modelNameLookup, previewTextByItem } from "../lib/consoleLookups";
import { RetentionPanel, RetentionTagsView } from "./RetentionPanel";
import { AlertsConsole, type AlertsConsoleApi } from "./AlertsConsole";
import { SupportTicketsConsole, type SupportTicketsApi } from "./SupportTicketsConsole";
import { AuditSummaryBoard, type AuditSummaryGroup, type AuditSummaryItem } from "./AuditSummaryCard";
import { AuditInsights } from "./AuditInsights";
import {
  AUDIT_ALERT_PAGE_SIZE,
  AUDIT_EVENT_PAGE_SIZE,
  accessRequestsSignal,
  afterHoursSignal,
  alertResponseSignal,
  automationFailuresSignal,
  credentialChangesSignal,
  expiringKeysSignal,
  failedOperationsSignal,
  failedValidationsSignal,
  neverSignedInSignal,
  passwordAdminsSignal,
  roleChangesSignal,
  warningEventsSignal,
} from "./auditSignals";

type ActionStatus = {
  tone: "success" | "warning" | "info";
  message: string;
};

type ProviderDraftState = {
  name: string;
  kind: string;
  region: string;
  base_url: string;
  auth_type: string;
  header_name: string;
  api_version: string;
  deployment_id: string;
  catalog_scope: string;
  secret_value: string;
  key_name: string;
  key_environment: string;
  key_expires: string;
};

type ProviderConnectionDraftState = Omit<
  ProviderDraftState,
  "secret_value" | "key_name" | "key_environment" | "key_expires"
>;

type ModelEditDraftState = {
  name: string;
  upstream_model_id: string;
  notes: string;
  context_window: string;
  system_prompt: string;
  meta_prompt: string;
};

type RevealedKeyDialogState = {
  key: ProviderKey;
  secretValue: string;
};

type CopyStatus = "idle" | "copied" | "failed";

type TenantPolicyState = {
  downstreamApiEnabled: boolean;
  usersCanCreateModels: boolean;
  requireSsoForAdmins: boolean;
  tenantAdminsCanManageSso: boolean;
  tenantAdminsCanCreateAdmins: boolean;
  defaultUserGroupEnabled: boolean;
  memoryEnabled: boolean;
  usersCanBrowseModelCatalog: boolean;
};

const POLICY_FIELD_BY_KEY: Record<keyof TenantPolicyState, keyof PlatformSettings> = {
  downstreamApiEnabled: "downstream_api_enabled",
  usersCanCreateModels: "users_can_create_models",
  requireSsoForAdmins: "require_sso_for_admins",
  tenantAdminsCanManageSso: "tenant_admins_can_manage_sso",
  tenantAdminsCanCreateAdmins: "tenant_admins_can_create_admins",
  defaultUserGroupEnabled: "default_user_group_enabled",
  memoryEnabled: "memory_enabled",
  usersCanBrowseModelCatalog: "users_can_browse_model_catalog",
};

type OwnerUserDraftState = {
  display_name: string;
  email: string;
  role: Extract<Role, "PLATFORM_OWNER" | "TENANT_ADMIN" | "USER">;
};

type BrandingDraftState = {
  chat_brand_name: string;
  logo_url: string;
  icon_url: string;
  primary_color: string;
  custom_domain: string;
  gradient_start: string;
  gradient_end: string;
  text_color: string;
};

const DEFAULT_BRANDING: BrandingDraftState = {
  chat_brand_name: "Aperture Chat",
  logo_url: "",
  icon_url: "",
  primary_color: "#087d8b",
  custom_domain: "chat.example.com",
  gradient_start: "",
  gradient_end: "",
  text_color: "",
};

const HEX_COLOR_INPUT_RE = /^#[0-9a-fA-F]{6}$/;

type BrandingImageField = "logo_url" | "icon_url";
/** A finished upload; Apply folds it in if the two raced. */
type BrandingUpload = { field: BrandingImageField; url: string };
const BRANDING_IMAGE_FIELDS: readonly BrandingImageField[] = ["logo_url", "icon_url"];
// Mirrors the API: hosted images must be HTTPS; uploads are inline data URLs.
const BRANDING_IMAGE_URL_RE = /^(https:\/\/|data:image\/)/i;

type OwnerSsoDraftState = {
  name: string;
  protocol: SsoConfig["protocol"];
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** WorkOS only: the organization AuthKit selects for every sign-in. */
  workosOrganizationId: string;
  redirectUrl: string;
  entityId: string;
  samlLoginUrl: string;
  samlLogoutUrl: string;
  samlCertificate: string;
  duoApiHostname: string;
  scimBaseUrl: string;
  groupClaim: string;
  domains: string;
  mfaProvider: string;
  mfaMethods: string;
  qrEnrollmentUri: string;
  enforced: boolean;
  jitProvisioning: boolean;
  requirePlatformMfa: boolean;
};

const PROVIDER_KIND_OPTIONS = [
  "openai",
  "anthropic",
  "azure-openai",
  "azure-foundry",
  "gcp",
  "amazon-bedrock",
  "xai",
  "mistral",
  "deepseek",
  "groq",
  "together",
  "fireworks",
  "perplexity",
  "cerebras",
  "sambanova",
  "moonshot",
  "nvidia",
  "deepinfra",
  "cohere",
  "open-webui",
  "openrouter",
  "ollama",
  "openai-compatible",
  "local",
];

// Amazon Bedrock's native API needs AWS SigV4 signing, which the gateway
// cannot produce from a single vaulted secret. Every other kind routes: known
// kinds use their dialect, and unknown kinds ride the OpenAI-compatible
// dialect by default, mirroring the API gateway's routing rules.
const RUNTIME_UNSUPPORTED_PROVIDER_KINDS = new Set(["amazon-bedrock", "bedrock"]);

const OPENROUTER_CATALOG_SCOPE_OPTIONS = [
  { value: "zdr", label: "ZDR models" },
  { value: "user", label: "Key-scoped models" },
];

const TAB_TOOLTIPS: Record<string, string> = {
  models: "Choose which AI models are available to this workspace",
  providers: "Connect AI providers and manage their settings and API keys",
  "org-settings": "Manage search, user roles, single sign-on, branding, policies, budgets, and Elastic exports",
  analytics: "View AI usage, model activity, response timing, and chat feedback",
  audit: "Review security health checks, audit activity, retention, and prompt history",
  alerts: "Set up alert rules, email delivery, and notification history",
  reports: "Work through reported problems and ideas, and share them with the Aperture Chat maintainers",
};

type ModelStatusFilter = "all" | "enabled" | "disabled";

const MODEL_STATUS_FILTER_OPTIONS: Array<{ value: ModelStatusFilter; label: string; tooltip: string }> = [
  { value: "all", label: "All", tooltip: "Show every model, enabled and disabled" },
  { value: "enabled", label: "Enabled", tooltip: "Show only models currently turned on for your organization" },
  { value: "disabled", label: "Disabled", tooltip: "Show only models currently turned off for your organization" },
];

const MODEL_CATALOG_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

function compareModelsByCatalogName(a: ModelConfig, b: ModelConfig) {
  return (
    MODEL_CATALOG_COLLATOR.compare(a.name, b.name) ||
    MODEL_CATALOG_COLLATOR.compare(a.provider_name, b.provider_name) ||
    MODEL_CATALOG_COLLATOR.compare(a.upstream_model_id ?? "", b.upstream_model_id ?? "") ||
    MODEL_CATALOG_COLLATOR.compare(a.id, b.id)
  );
}

type EnrollmentQrValidation = {
  valid: boolean;
  value: string;
  message: string;
};

const TOTP_SECRET_PATTERN = /^[A-Z2-7]+=*$/i;

function validateEnrollmentQrValue(rawValue: string): EnrollmentQrValidation {
  const value = rawValue.trim();
  if (!value) {
    return {
      valid: false,
      value,
      message: "Paste an enrollment link or URI to generate a scannable QR code.",
    };
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return {
      valid: false,
      value,
      message: "Enter a valid authenticator link (starting with otpauth://) or an enrollment URL from your identity provider.",
    };
  }

  const protocol = url.protocol.toLowerCase();
  if (protocol === "otpauth:") {
    const method = url.hostname.toLowerCase();
    const secret = (url.searchParams.get("secret") ?? "").replace(/\s/g, "");
    const normalizedSecret = secret.replace(/=+$/g, "");
    const hasValidMethod = method === "totp" || method === "hotp";
    const hasValidSecret = normalizedSecret.length >= 16 && TOTP_SECRET_PATTERN.test(secret);
    if (hasValidMethod && hasValidSecret) {
      return { valid: true, value, message: "" };
    }
    return {
      valid: false,
      value,
      message: "Enter a valid authenticator URI (otpauth://totp or otpauth://hotp) with a secret key of at least 16 characters.",
    };
  }

  if (protocol === "https:" || protocol === "duo:" || protocol === "duoapi:") {
    return { valid: true, value, message: "" };
  }

  return {
    valid: false,
    value,
    message: "Link must start with otpauth://, https://, or a Duo enrollment address.",
  };
}

// Parent code can adapt future API helpers to these hooks without importing draft endpoints here.
export type PlatformConsoleActions = {
  createProvider?: (provider: Provider) => Promise<Provider | void> | Provider | void;
  updateProvider?: (providerId: string, patch: Partial<Provider>) => Promise<Provider | void> | Provider | void;
  createProviderKey?: (payload: PlatformProviderKeyCreateRequest) => Promise<ProviderKey | void> | ProviderKey | void;
  syncProviderModels?: (providerId: string) => Promise<ProviderModelSyncResult | void> | ProviderModelSyncResult | void;
  updateModel?: (modelId: string, patch: Partial<ModelConfig>) => Promise<ModelConfig | void> | ModelConfig | void;
  revealProviderKey?: (keyId: string) => Promise<ProviderKeySecret | void> | ProviderKeySecret | void;
  rotateProviderKey?: (keyId: string) => Promise<ProviderKey | void> | ProviderKey | void;
  deleteProviderKey?: (keyId: string) => Promise<void> | void;
  deleteProvider?: (
    providerId: string,
    confirm: string,
  ) => Promise<{ models_deleted: number; keys_deleted: number } | void> | void;
  updateConnector?: (connectorId: string, patch: Partial<Connector>) => Promise<Connector | void> | Connector | void;
  createUser?: (payload: AdminUserCreateRequest) => Promise<PlatformUser | void> | PlatformUser | void;
  updateUser?: (userId: string, patch: AdminUserUpdateRequest) => Promise<PlatformUser | void> | PlatformUser | void;
  deactivateUser?: (userId: string) => Promise<void> | void;
  deleteUser?: (userId: string) => Promise<void> | void;
  resetUserPassword?: (userId: string, payload: { password: string; temporary: boolean }) => Promise<void> | void;
  listAuditEvents?: (page?: RecordPage) => Promise<AuditEvent[] | void> | AuditEvent[] | void;
  listPromptActivity?: (userId?: string, page?: RecordPage) => Promise<UserPromptRecord[] | void> | UserPromptRecord[] | void;
  /** Loads every saved exchange of one chat thread so the audit preview can
   * show the full conversation, not just the clicked record. */
  listThreadPromptActivity?: (threadId: string) => Promise<UserPromptRecord[] | void> | UserPromptRecord[] | void;
  listThreadTitles?: ThreadTitleLoader;
  // Data retention governance for the sole tenant. Metadata only.
  getRetentionPolicy?: () => Promise<TenantRetentionPolicy | void>;
  updateRetentionPolicy?: (
    patch: TenantRetentionPolicyUpdateRequest,
  ) => Promise<TenantRetentionPolicy | void>;
  listRetentionThreads?: () => Promise<RetentionTaggedThread[] | void>;
  /** Server-side response sentiment with user notes. */
  listChatFeedback?: (page?: RecordPage) => Promise<ChatFeedbackRecord[] | void>;
  listIssueReports?: () => Promise<IssueReportRecord[] | void>;
  loadIssueReportScreenshot?: (reportId: string) => Promise<Blob>;
  runRetentionBatch?: (payload: RetentionBatchRequest) => Promise<RetentionBatchResult | void>;
  listSecurityAlerts?: (userId?: string) => Promise<SecurityAlert[] | void> | SecurityAlert[] | void;
  acknowledgeSecurityAlert?: (
    alertId: string,
    acknowledged: boolean,
  ) => Promise<SecurityAlert | void> | SecurityAlert | void;
  getUsageSummary?: (options?: {
    targetUserIds?: string[];
    fromDate?: string;
    throughDate?: string;
  }) => Promise<UsageSummary | void> | UsageSummary | void;
  listUsageRecords?: (userIds?: string[], page?: RecordPage) => Promise<UsageRecord[] | void> | UsageRecord[] | void;
  listAlertRules?: () => Promise<AlertRule[] | void>;
  createAlertRule?: (payload: AlertRuleCreateRequest) => Promise<AlertRule | void>;
  updateAlertRule?: (ruleId: string, patch: AlertRuleUpdateRequest) => Promise<AlertRule | void>;
  deleteAlertRule?: (ruleId: string) => Promise<void>;
  listAlertNotifications?: (page?: RecordPage) => Promise<AlertNotification[] | void>;
  setAlertNotificationArchived?: (
    notificationId: string,
    archived: boolean,
  ) => Promise<AlertNotification | void>;
  getEmailSettings?: () => Promise<EmailSettings | void>;
  updateEmailSettings?: (patch: EmailSettingsUpdateRequest) => Promise<EmailSettings | void>;
  sendEmailTest?: (recipient: string) => Promise<EmailTestResult | void>;
  updateSsoConfig?: (configId: string, patch: AdminSsoConfigUpdateRequest) => Promise<SsoConfig | void> | SsoConfig | void;
  createSsoConfig?: (payload: AdminSsoConfigCreateRequest) => Promise<SsoConfig | void> | SsoConfig | void;
  testSsoConfig?: (configId: string) => Promise<SsoTestResult | void> | SsoTestResult | void;
  getPlatformSettings?: () => Promise<PlatformSettings | void> | PlatformSettings | void;
  updatePlatformSettings?: (patch: PlatformSettingsUpdateRequest) => Promise<PlatformSettings | void> | PlatformSettings | void;
  updateTenantBranding?: (tenantId: string, patch: TenantBrandingUpdateRequest) => Promise<Tenant | void> | Tenant | void;
  getElasticStatus?: () => Promise<ElasticStatus | void> | ElasticStatus | void;
  updateElasticSettings?: ElasticPanelApi["updateElasticSettings"];
  testElasticConnection?: ElasticPanelApi["testElasticConnection"];
  syncElastic?: ElasticPanelApi["syncElastic"];
};

export function PlatformConsole({
  data,
  onDataChange,
  platformActions,
  openDocumentationRequestKey,
  openProvidersRequestKey,
  section,
  onSectionChange,
  onOpenAdminDocumentation,
  onOpenUserHelp,
  supportApi,
}: {
  data: BootstrapData;
  onDataChange: (updater: (current: BootstrapData) => BootstrapData) => void;
  platformActions?: PlatformConsoleActions;
  /** Support tickets from every organization, sharing, and the community hub. */
  supportApi?: SupportTicketsApi;
  openDocumentationRequestKey?: number;
  openProvidersRequestKey?: number;
  /** Route-driven section; when provided the tabs are controlled by the URL. */
  section?: PlatformSection;
  onSectionChange?: (section: PlatformSection) => void;
  onOpenAdminDocumentation?: () => void;
  onOpenUserHelp?: () => void;
}) {
  // Defaults mirror the backend platform-settings record; the effect below
  // replaces them with the persisted server state when the API is connected.
  const [tenantPolicies, setTenantPolicies] = useState<TenantPolicyState>({
    downstreamApiEnabled: false,
    usersCanCreateModels: false,
    requireSsoForAdmins: false,
    tenantAdminsCanManageSso: true,
    tenantAdminsCanCreateAdmins: false,
    defaultUserGroupEnabled: true,
    memoryEnabled: false,
    usersCanBrowseModelCatalog: true,
  });
  const [ownerUserDraft, setOwnerUserDraft] = useState<OwnerUserDraftState>({
    display_name: "",
    email: "",
    role: "USER",
  });
  const [brandingDraft, setBrandingDraft] = useState<BrandingDraftState>({
    chat_brand_name: data.currentTenant.chat_brand_name ?? DEFAULT_BRANDING.chat_brand_name,
    logo_url: data.currentTenant.logo_url ?? DEFAULT_BRANDING.logo_url,
    icon_url: data.currentTenant.icon_url ?? DEFAULT_BRANDING.icon_url,
    primary_color: data.currentTenant.primary_color ?? DEFAULT_BRANDING.primary_color,
    custom_domain: data.currentTenant.custom_domain ?? DEFAULT_BRANDING.custom_domain,
    gradient_start: data.currentTenant.gradient_start ?? DEFAULT_BRANDING.gradient_start,
    gradient_end: data.currentTenant.gradient_end ?? DEFAULT_BRANDING.gradient_end,
    text_color: data.currentTenant.text_color ?? DEFAULT_BRANDING.text_color,
  });
  /* Branding feedback renders inside the branding panel: the console-level
   * notice sits above the tab stack, off-screen when the panel is in view. */
  const [brandingStatus, setBrandingStatus] = useState<ActionStatus | null>(null);
  const [brandingUploadsPending, setBrandingUploadsPending] = useState<readonly BrandingImageField[]>([]);
  // In-flight image processing per field; Apply awaits these so an image is
  // never dropped.
  const brandingUploads = useRef(new Map<BrandingImageField, Promise<BrandingUpload | null>>());
  // Bumped whenever a field's upload is superseded (a newer upload, a typed
  // address, Remove, or Reset) so a late result cannot overwrite it.
  const brandingUploadGeneration = useRef<Record<BrandingImageField, number>>({ logo_url: 0, icon_url: 0 });
  // Mirrors committed data so an optimistic owner-console change can be undone
  // when the server refuses it. These controls govern provider credentials,
  // roles and model availability, so showing an un-persisted value as applied
  // would misreport who has access to what.
  const dataRef = useRef(data);
  dataRef.current = data;

  /** Snapshot now; call the result to put the console back if the save fails. */
  function beginOptimisticChange(): () => void {
    const snapshot = dataRef.current;
    return () => onDataChange(() => snapshot);
  }
  const [ownerSsoDraft, setOwnerSsoDraft] = useState<OwnerSsoDraftState>({
    name: data.ssoConfigs[0]?.name ?? "Microsoft Entra ID",
    protocol: data.ssoConfigs[0]?.protocol ?? "OIDC",
    issuer: data.ssoConfigs[0]?.issuer ?? "",
    clientId: data.ssoConfigs[0]?.client_id ?? "",
    clientSecret: "",
    workosOrganizationId: data.ssoConfigs[0]?.workos_organization_id ?? "",
    redirectUrl: data.ssoConfigs[0]?.redirect_url ?? "",
    entityId: data.ssoConfigs[0]?.entity_id ?? "",
    samlLoginUrl: data.ssoConfigs[0]?.saml_login_url ?? "",
    samlLogoutUrl: data.ssoConfigs[0]?.saml_logout_url ?? "",
    samlCertificate: data.ssoConfigs[0]?.saml_certificate ?? "",
    duoApiHostname: data.ssoConfigs[0]?.duo_api_hostname ?? "",
    scimBaseUrl: data.ssoConfigs[0]?.scim_base_url ?? "",
    groupClaim: data.ssoConfigs[0]?.group_claim ?? "groups",
    domains: data.ssoConfigs[0]?.domains.join(", ") ?? "",
    mfaProvider: data.ssoConfigs[0]?.mfa_provider ?? "Microsoft Authenticator",
    mfaMethods: data.ssoConfigs[0]?.mfa_methods?.join(", ") ?? "Microsoft Authenticator, Duo Mobile",
    qrEnrollmentUri: data.ssoConfigs[0]?.qr_enrollment_uri ?? "",
    // New baselines default to non-enforced so an owner cannot lock out local
    // sign-in before the provider has been tested.
    enforced: data.ssoConfigs[0]?.enforced ?? false,
    jitProvisioning: data.ssoConfigs[0]?.jit_provisioning ?? true,
    // Off by default: the identity provider's own MFA is the second factor.
    requirePlatformMfa: data.ssoConfigs[0]?.require_platform_mfa ?? false,
  });
  const [ssoTestResult, setSsoTestResult] = useState<SsoTestResult | null>(null);
  // Honest default: disconnected until the backend reports configured env credentials.
  const [elasticStatus, setElasticStatus] = useState<ElasticStatus | null>(null);
  const [localSection, setLocalSection] = useState<PlatformSection>(
    section ?? (openProvidersRequestKey ? "providers" : "org-settings"),
  );
  const activeSection: PlatformSection = section ?? localSection;
  // Analytics, Audit, and the Elastic status read their lists the first time
  // their section opens, then keep them fresh the same way as before.
  const openedSections = useOpenedSections(activeSection);
  const analyticsOpened = openedSections.has("analytics");
  const auditOpened = openedSections.has("audit");
  const activityOpened = analyticsOpened || auditOpened;
  const orgSettingsOpened = openedSections.has("org-settings");
  const setActiveSection = useCallback(
    (next: PlatformSection) => {
      setLocalSection(next);
      onSectionChange?.(next);
    },
    [onSectionChange],
  );
  const [showProviderForm, setShowProviderForm] = useState(false);
  const [showKeyForm, setShowKeyForm] = useState(false);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [actionStatus, setActionStatus] = useState<ActionStatus | null>(null);
  const [passwordTarget, setPasswordTarget] = useState<PlatformUser | null>(null);
  const [revealedKeyDialog, setRevealedKeyDialog] = useState<RevealedKeyDialogState | null>(null);
  const revealedKeyRef = useRef<HTMLElement>(null);
  useModalFocus(revealedKeyRef, revealedKeyDialog !== null, () => setRevealedKeyDialog(null));
  const { ask, confirmDialog } = useConfirmDialog();
  const [copyStatus, setCopyStatus] = useState<CopyStatus>("idle");
  const [expandedModelIds, setExpandedModelIds] = useState<Record<string, boolean>>({});
  const [modelEditDrafts, setModelEditDrafts] = useState<Record<string, ModelEditDraftState>>({});
  const [expandedProviderIds, setExpandedProviderIds] = useState<Record<string, boolean>>({});
  const [providerEditDrafts, setProviderEditDrafts] = useState<Record<string, ProviderConnectionDraftState>>({});
  const [showDocumentation, setShowDocumentation] = useState(false);
  const [chatFeedback, setChatFeedback] = useState<ChatFeedbackEvent[]>(() => loadChatFeedback());
  const [serverFeedback, setServerFeedback] = useState<ChatFeedbackRecord[] | null>(null);
  const [feedbackRefreshTick, setFeedbackRefreshTick] = useState(0);
  const [feedbackPreview, setFeedbackPreview] = useState<FeedbackDisplayItem | null>(null);
  const [issueReports, setIssueReports] = useState<IssueReportRecord[]>([]);
  const [issueReportPreview, setIssueReportPreview] = useState<IssueReportRecord | null>(null);
  const [modelSearch, setModelSearch] = useState("");
  const [modelStatusFilter, setModelStatusFilter] = useState<ModelStatusFilter>("all");
  // Column facets for the model list: empty selections mean "no filter".
  const [modelProviderFilter, setModelProviderFilter] = useState<string[]>([]);
  const [modelLabFilter, setModelLabFilter] = useState<string[]>([]);
  const [modelRouteFilter, setModelRouteFilter] = useState("");
  const [openModelColumnFilter, setOpenModelColumnFilter] = useState<"provider" | "lab" | "route" | null>(null);
  const [expandedProviderKeyIds, setExpandedProviderKeyIds] = useState<Record<string, boolean>>({});
  const [providerDraft, setProviderDraft] = useState<ProviderDraftState>({
    name: "",
    kind: "openai-compatible",
    region: "Global",
    base_url: "",
    auth_type: "bearer",
    header_name: "Authorization",
    api_version: "",
    deployment_id: "",
    catalog_scope: "",
    secret_value: "",
    key_name: "",
    key_environment: "Production",
    key_expires: "Not set",
  });
  const [keyDraft, setKeyDraft] = useState({
    provider_id: data.providers[0]?.id ?? "",
    name: "",
    environment: "Production",
    expires: "Not set",
    secret_value: "",
  });
  const [auditTrail, setAuditTrail] = useState<AuditEvent[] | null>(null);
  const [auditTrailError, setAuditTrailError] = useState<string | null>(null);
  const [auditTrailRefreshToken, setAuditTrailRefreshToken] = useState(0);
  const [retentionPolicy, setRetentionPolicy] = useState<TenantRetentionPolicy | null>(null);
  const [retentionTagged, setRetentionTagged] = useState<RetentionTaggedThread[] | null>(null);
  const [retentionError, setRetentionError] = useState<string | null>(null);
  const [retentionRefreshToken, setRetentionRefreshToken] = useState(0);
  // Matter labels and retention tags per thread, folded into the prompt
  // phrase search so client/matter numbers find their conversations.
  const promptSearchExtras = useMemo(() => {
    const map: Record<string, string> = {};
    for (const row of retentionTagged ?? []) {
      map[row.thread_id] = [
        row.matter_label ?? "",
        row.matter_id ?? "",
        ...row.tags.map((tag) => `${tag.namespace} ${tag.key} ${tag.value ?? ""}`),
      ].join(" ");
    }
    return map;
  }, [retentionTagged]);
  // Every analytics and audit section carries its own user + date scope, so
  // filtering one panel never silently narrows a different panel or export.
  const [runtimeScope, setRuntimeScope] = useState<SectionScope>(EMPTY_SECTION_SCOPE);
  const [feedbackScope, setFeedbackScope] = useState<SectionScope>(EMPTY_SECTION_SCOPE);
  const [activityScope, setActivityScope] = useState<SectionScope>(EMPTY_SECTION_SCOPE);
  const [usageScope, setUsageScope] = useState<SectionScope>(EMPTY_SECTION_SCOPE);
  const [promptScope, setPromptScope] = useState<SectionScope>(EMPTY_SECTION_SCOPE);
  const [securityScope, setSecurityScope] = useState<SectionScope>(EMPTY_SECTION_SCOPE);
  const [trailScope, setTrailScope] = useState<SectionScope>(EMPTY_SECTION_SCOPE);
  const [auditSeverityFilter, setAuditSeverityFilter] = useState("all");
  const [auditNamespaceFilter, setAuditNamespaceFilter] = useState("all");
  const [auditSearchQuery, setAuditSearchQuery] = useState("");
  const [promptActivity, setPromptActivity] = useState<UserPromptRecord[] | null>(null);
  const [promptActivityError, setPromptActivityError] = useState<string | null>(null);
  const [securityAlerts, setSecurityAlerts] = useState<SecurityAlert[] | null>(null);
  const [securityAlertsError, setSecurityAlertsError] = useState<string | null>(null);
  const [usageSummary, setUsageSummary] = useState<UsageSummary | null>(null);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [usageRecords, setUsageRecords] = useState<UsageRecord[]>([]);
  const runtimeThreadList = useMemo(
    () => (activeSection === "analytics" ? runtimeThreadIds(auditTrail ?? []) : []),
    [activeSection, auditTrail],
  );
  const runtimeThreadTitles = useThreadTitles(runtimeThreadList, platformActions?.listThreadTitles);
  const modelName = useMemo(() => modelNameLookup(data.models), [data.models]);
  const runtimeAuditRows = useMemo(
    () =>
      runtimeRecordsFromAudit(auditTrail ?? [], {
        threadTitles: runtimeThreadTitles,
        modelName,
        formatTime: formatAuditTimestamp,
      }),
    [auditTrail, modelName, runtimeThreadTitles],
  );
  const filteredRuntimeAuditRows = useMemo(
    () => runtimeAuditRows.filter((item) => sectionScopeMatch(runtimeScope, item.executedAt, item.actorId)),
    [runtimeScope, runtimeAuditRows],
  );
  // Server records (every user and device) win; the browser-local trail is
  // a fallback when the endpoint is not connected.
  const feedbackSource: FeedbackDisplayItem[] = serverFeedback ?? chatFeedback;
  const feedbackPreviewText = useMemo(() => previewTextByItem(feedbackSource), [feedbackSource]);
  const filteredChatFeedback = useMemo(
    () => feedbackSource.filter((item) => sectionScopeMatch(feedbackScope, item.created_at, item.user_id)),
    [feedbackScope, feedbackSource],
  );
  const positiveFeedback = filteredChatFeedback.filter((item) => item.rating === "positive");
  const negativeFeedback = filteredChatFeedback.filter((item) => item.rating === "negative");
  const filteredIssueReports = useMemo(
    () => issueReports.filter((item) => sectionScopeMatch(feedbackScope, item.created_at, item.user_id)),
    [feedbackScope, issueReports],
  );
  const chatRuntimeRows = filteredRuntimeAuditRows.filter((item) => item.surface === "chat");
  const draftRuntimeRows = filteredRuntimeAuditRows.filter((item) => item.surface === "draft");
  // Every user is auditable here, peer platform owners included: owners hold
  // each other accountable, so one owner's prompts and outputs are visible to
  // the others. Tenant admin surfaces still never expose owner activity.
  const auditUsers = useMemo(
    () =>
      [...data.users]
        .sort((a, b) => a.display_name.localeCompare(b.display_name) || a.email.localeCompare(b.email)),
    [data.users],
  );
  const auditUserIds = useMemo(() => new Set(auditUsers.map((user) => user.id)), [auditUsers]);
  const promptScopeUser =
    promptScope.userIds.length === 1
      ? (auditUsers.find((user) => user.id === promptScope.userIds[0]) ?? null)
      : null;
  const promptActivityRows = useMemo(
    () => (promptActivity ?? []).filter((record) => auditUserIds.has(record.user_id)),
    [auditUserIds, promptActivity],
  );
  const analyticsPromptActivityRows = useMemo(
    () =>
      promptActivityRows.filter((item) =>
        sectionScopeMatch(activityScope, item.created_at_iso || item.created_at, item.user_id),
      ),
    [activityScope, promptActivityRows],
  );
  const auditPromptActivityRows = useMemo(
    () =>
      promptActivityRows.filter((item) =>
        sectionScopeMatch(promptScope, item.created_at_iso || item.created_at, item.user_id),
      ),
    [promptScope, promptActivityRows],
  );
  const auditSecurityAlerts = useMemo(
    () => (securityAlerts ?? []).filter((item) => sectionScopeMatch(securityScope, item.created_at, item.user_id)),
    [securityScope, securityAlerts],
  );
  const auditTrailRows = useMemo(
    () => (auditTrail ?? []).filter((item) => sectionScopeMatch(trailScope, item.created_at, item.actor_id)),
    [trailScope, auditTrail],
  );
  const auditNamespaceOptions = useMemo(() => {
    const namespaces = new Set<string>();
    for (const event of auditTrailRows) namespaces.add(event.action.split(".")[0]);
    return [...namespaces].sort();
  }, [auditTrailRows]);
  const matchesTrailFilters = useCallback(
    (event: AuditEvent) =>
      (auditSeverityFilter === "all" || auditEventSeverity(event) === auditSeverityFilter) &&
      (auditNamespaceFilter === "all" || event.action.split(".")[0] === auditNamespaceFilter) &&
      matchesAuditSearch(event, auditSearchQuery),
    [auditNamespaceFilter, auditSearchQuery, auditSeverityFilter],
  );
  const visibleAuditTrailRows = useMemo(
    () => auditTrailRows.filter(matchesTrailFilters),
    [auditTrailRows, matchesTrailFilters],
  );
  const alertsApi = useMemo<AlertsConsoleApi | undefined>(() => {
    const actions = platformActions;
    if (
      !actions?.listAlertRules ||
      !actions.createAlertRule ||
      !actions.updateAlertRule ||
      !actions.deleteAlertRule ||
      !actions.listAlertNotifications
    ) {
      return undefined;
    }
    return {
      listRules: () => actions.listAlertRules!(),
      createRule: (payload: AlertRuleCreateRequest) => actions.createAlertRule!(payload),
      updateRule: (ruleId: string, patch: AlertRuleUpdateRequest) => actions.updateAlertRule!(ruleId, patch),
      deleteRule: (ruleId: string) => actions.deleteAlertRule!(ruleId),
      listNotifications: (page) => actions.listAlertNotifications!(page),
      setNotificationArchived: actions.setAlertNotificationArchived
        ? (notificationId: string, archived: boolean) =>
            actions.setAlertNotificationArchived!(notificationId, archived)
        : undefined,
      getEmailSettings: actions.getEmailSettings ? () => actions.getEmailSettings!() : undefined,
      updateEmailSettings: actions.updateEmailSettings
        ? (patch: EmailSettingsUpdateRequest) => actions.updateEmailSettings!(patch)
        : undefined,
      sendEmailTest: actions.sendEmailTest ? (recipient: string) => actions.sendEmailTest!(recipient) : undefined,
    };
  }, [platformActions]);
  const alertActorOptions = useMemo(
    () => [...data.users]
      .sort((a, b) => a.display_name.localeCompare(b.display_name) || a.email.localeCompare(b.email))
      .map((user) => ({ id: user.id, label: user.display_name || user.email })),
    [data.users],
  );
  const selectedUsageUserIds = usageScope.userIds;
  // The usage picker covers the same population: owner, admin, and user
  // activity are all tracked here.
  const usageUsers = auditUsers;
  const auditUserOptions = useMemo(
    () => auditUsers.map((user) => ({ id: user.id, label: user.display_name || user.email })),
    [auditUsers],
  );
  const usageUserOptions = useMemo(
    () => usageUsers.map((user) => ({ id: user.id, label: user.display_name || user.email })),
    [usageUsers],
  );
  const usageTrendRows = useMemo(
    () =>
      (usageSummary?.by_day ?? []).slice(-10).map((row) => ({
        dateKey: row.date,
        count: row.message_count,
        label: formatPromptTrendDate(row.date),
      })),
    [usageSummary],
  );
  const usageTrendLinePoints = useMemo(() => promptUsageTrendPoints(usageTrendRows), [usageTrendRows]);
  const usageModelBarRows = useMemo(() => {
    const rows = usageSummary?.by_model ?? [];
    const maxCount = Math.max(...rows.map((row) => row.message_count), 1);
    return rows.slice(0, 8).map((row) => ({ ...row, share: Math.round((row.message_count / maxCount) * 100) }));
  }, [usageSummary]);
  const usageRecordsInScope = useMemo(
    () =>
      usageRecords.filter((record) =>
        timestampInDateRange(record.created_at, usageScope.fromDate, usageScope.throughDate),
      ),
    [usageRecords, usageScope],
  );
  const exports = consoleExports({
    lists: {
      auditEvents: platformActions?.listAuditEvents,
      promptActivity: platformActions?.listPromptActivity,
      usageRecords:
        platformActions?.listUsageRecords &&
        ((page) => platformActions.listUsageRecords!(selectedUsageUserIds, page)),
      chatFeedback: platformActions?.listChatFeedback,
    },
    scopes: { trail: trailScope, runtime: runtimeScope, prompts: promptScope, usage: usageScope, feedback: feedbackScope },
    // Every user is auditable here. The feedback list keeps people who have since left.
    showsEvent: () => true,
    showsPerson: (userId, list) => list === "feedback" || auditUserIds.has(userId),
    matchesTrail: matchesTrailFilters,
    toRuntimeRows: (events) =>
      runtimeRecordsFromAudit(events, { threadTitles: runtimeThreadTitles, modelName, formatTime: formatAuditTimestamp }),
  });
  const promptActivityExportLabel = promptScopeUser
    ? `${promptScopeUser.display_name} prompt activity`
    : promptScope.userIds.length > 1
      ? "selected users prompt activity"
      : "all user prompt activity";
  const promptActivityFilename = `aperture-prompt-activity-${
    scopeFilenamePart(promptScope, auditUserOptions) || "all-users"
  }`;
  const modelActivityRows = useMemo(() => buildPromptModelActivityRows(analyticsPromptActivityRows), [analyticsPromptActivityRows]);
  const promptUsageTrendRows = useMemo(() => buildPromptUsageTrendRows(analyticsPromptActivityRows), [analyticsPromptActivityRows]);
  const promptUserRows = useMemo(() => buildPromptUserRows(analyticsPromptActivityRows), [analyticsPromptActivityRows]);
  const modelActivityLinePoints = useMemo(
    () => promptUsageTrendPoints(promptUsageTrendRows),
    [promptUsageTrendRows],
  );
  const unacknowledgedSecurityAlerts = auditSecurityAlerts.filter((alert) => !alert.acknowledged);

  useEffect(() => {
    if (!openProvidersRequestKey) return;
    setActiveSection("providers");
    setShowDocumentation(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openProvidersRequestKey]);

  useEffect(() => {
    if (!openDocumentationRequestKey) return;
    setShowDocumentation(true);
  }, [openDocumentationRequestKey]);

  useEffect(() => {
    function refreshFeedback() {
      setChatFeedback(loadChatFeedback());
      setFeedbackRefreshTick((tick) => tick + 1);
    }
    window.addEventListener(CHAT_FEEDBACK_UPDATED_EVENT, refreshFeedback);
    return () => window.removeEventListener(CHAT_FEEDBACK_UPDATED_EVENT, refreshFeedback);
  }, []);

  const listChatFeedback = platformActions?.listChatFeedback;
  useEffect(() => {
    if (!listChatFeedback || !analyticsOpened) return;
    let active = true;
    Promise.resolve(listChatFeedback())
      .then((records) => {
        if (active && records) setServerFeedback(records);
      })
      .catch(() => {
        // Server sentiment is additive; the browser-local view still renders.
      });
    return () => {
      active = false;
    };
  }, [analyticsOpened, listChatFeedback, auditTrailRefreshToken, feedbackRefreshTick]);

  const listIssueReports = platformActions?.listIssueReports;
  useEffect(() => {
    if (!listIssueReports || !analyticsOpened) return;
    let active = true;
    Promise.resolve(listIssueReports())
      .then((records) => {
        if (active && records) setIssueReports(records);
      })
      .catch(() => {
        // Issue reporting is additive to analytics; other panels stay usable.
      });
    return () => {
      active = false;
    };
  }, [analyticsOpened, listIssueReports, auditTrailRefreshToken]);

  const listAuditEvents = platformActions?.listAuditEvents;
  useEffect(() => {
    if (!listAuditEvents || !activityOpened) return;
    let active = true;
    Promise.resolve(listAuditEvents())
      .then((events) => {
        if (!active || !events) return;
        setAuditTrail(events);
        setAuditTrailError(null);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setAuditTrailError(formatActionError(error));
      });
    return () => {
      active = false;
    };
  }, [activityOpened, listAuditEvents, auditTrailRefreshToken]);

  const listPromptActivity = platformActions?.listPromptActivity;
  const listThreadPromptActivity = platformActions?.listThreadPromptActivity;
  useEffect(() => {
    if (!listPromptActivity || !activityOpened) return;
    let active = true;
    // Loads every user's prompts once; each section narrows client-side so
    // one panel's user picker never changes another panel's data.
    Promise.resolve(listPromptActivity(undefined))
      .then((records) => {
        if (!active || !records) return;
        setPromptActivity(records);
        setPromptActivityError(null);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setPromptActivityError(formatActionError(error));
      });
    return () => {
      active = false;
    };
  }, [activityOpened, listPromptActivity, auditTrailRefreshToken]);

  const getRetentionPolicy = platformActions?.getRetentionPolicy;
  const listRetentionThreads = platformActions?.listRetentionThreads;
  useEffect(() => {
    if ((!getRetentionPolicy && !listRetentionThreads) || !auditOpened) return;
    let active = true;
    Promise.all([
      getRetentionPolicy ? getRetentionPolicy() : Promise.resolve(undefined),
      listRetentionThreads ? listRetentionThreads() : Promise.resolve(undefined),
    ])
      .then(([policy, tagged]) => {
        if (!active) return;
        if (policy) setRetentionPolicy(policy);
        if (tagged) setRetentionTagged(tagged);
        setRetentionError(null);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setRetentionError(formatActionError(error));
      });
    return () => {
      active = false;
    };
  }, [auditOpened, getRetentionPolicy, listRetentionThreads, retentionRefreshToken]);

  async function saveRetentionPolicy(patch: TenantRetentionPolicyUpdateRequest) {
    const updateRetentionPolicy = platformActions?.updateRetentionPolicy;
    if (!updateRetentionPolicy) {
      setActionStatus({
        tone: "warning",
        message: "Couldn't save the retention policy because the server isn't connected.",
      });
      return;
    }
    const previous = retentionPolicy;
    setRetentionPolicy((current) => (current ? { ...current, ...patch } : current));
    setPendingAction("retention-policy");
    try {
      const saved = await updateRetentionPolicy(patch);
      if (saved) setRetentionPolicy(saved);
      setActionStatus({ tone: "success", message: "Retention policy saved." });
      setRetentionError(null);
    } catch (error) {
      setRetentionPolicy(previous);
      setActionStatus({
        tone: "warning",
        message: `Couldn't save the retention policy. ${formatActionError(error)}`,
      });
    } finally {
      setPendingAction((current) => (current === "retention-policy" ? null : current));
    }
  }

  async function runRetentionBatchAction(
    action: "delete" | "archive",
    threadIds: string[],
  ): Promise<boolean> {
    const runRetentionBatch = platformActions?.runRetentionBatch;
    if (!runRetentionBatch) {
      setActionStatus({
        tone: "warning",
        message: "No chats were changed because the server isn't connected.",
      });
      return false;
    }
    setPendingAction("retention-batch");
    try {
      const result = await runRetentionBatch({ action, thread_ids: threadIds });
      const disposed = result?.disposed ?? 0;
      const held = result?.skipped_held ?? 0;
      setActionStatus({
        tone: "success",
        message:
          action === "delete"
            ? `Deleted ${disposed} chat${disposed === 1 ? "" : "s"}.${held > 0 ? ` ${held} under an active legal hold ${held === 1 ? "was" : "were"} skipped.` : ""}`
            : `Archived ${disposed} chat${disposed === 1 ? "" : "s"}.`,
      });
      setRetentionRefreshToken((token) => token + 1);
      return true;
    } catch (error) {
      setActionStatus({
        tone: "warning",
        message: `Couldn't ${action} the selected chats. ${formatActionError(error)}`,
      });
      return false;
    } finally {
      setPendingAction((current) => (current === "retention-batch" ? null : current));
    }
  }

  const listSecurityAlerts = platformActions?.listSecurityAlerts;
  useEffect(() => {
    if (!listSecurityAlerts || !auditOpened) return;
    let active = true;
    Promise.resolve(listSecurityAlerts(undefined))
      .then((alerts) => {
        if (!active || !alerts) return;
        setSecurityAlerts(alerts);
        setSecurityAlertsError(null);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setSecurityAlertsError(formatActionError(error));
      });
    return () => {
      active = false;
    };
  }, [auditOpened, listSecurityAlerts, auditTrailRefreshToken]);

  const getUsageSummaryAction = platformActions?.getUsageSummary;
  useEffect(() => {
    if (!getUsageSummaryAction || !analyticsOpened) return;
    let active = true;
    Promise.resolve(
      getUsageSummaryAction({
        targetUserIds: selectedUsageUserIds,
        fromDate: usageScope.fromDate || undefined,
        throughDate: usageScope.throughDate || undefined,
      }),
    )
      .then((summary) => {
        if (!active || !summary) return;
        setUsageSummary(summary);
        setUsageError(null);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setUsageError(formatActionError(error));
      });
    return () => {
      active = false;
    };
  }, [analyticsOpened, getUsageSummaryAction, usageScope, selectedUsageUserIds, auditTrailRefreshToken]);

  const listUsageRecordsAction = platformActions?.listUsageRecords;
  useEffect(() => {
    if (!listUsageRecordsAction || !analyticsOpened) return;
    let active = true;
    Promise.resolve(listUsageRecordsAction(selectedUsageUserIds))
      .then((records) => {
        if (!active || !records) return;
        setUsageRecords(records);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setUsageError(formatActionError(error));
      });
    return () => {
      active = false;
    };
  }, [analyticsOpened, listUsageRecordsAction, selectedUsageUserIds, auditTrailRefreshToken]);

  const getPlatformSettingsAction = platformActions?.getPlatformSettings;
  useEffect(() => {
    if (!getPlatformSettingsAction) return;
    let active = true;
    Promise.resolve(getPlatformSettingsAction())
      .then((settings) => {
        if (!active || !settings) return;
        setTenantPolicies({
          downstreamApiEnabled: settings.downstream_api_enabled,
          usersCanCreateModels: settings.users_can_create_models,
          requireSsoForAdmins: settings.require_sso_for_admins,
          tenantAdminsCanManageSso: settings.tenant_admins_can_manage_sso,
          tenantAdminsCanCreateAdmins: Boolean(settings.tenant_admins_can_create_admins),
          defaultUserGroupEnabled: settings.default_user_group_enabled,
          memoryEnabled: Boolean(settings.memory_enabled),
          usersCanBrowseModelCatalog: settings.users_can_browse_model_catalog !== false,
        });
      })
      .catch(() => {
        // Server settings stay at their defaults when the API is unreachable.
      });
    return () => {
      active = false;
    };
  }, [getPlatformSettingsAction]);

  const getElasticStatusAction = platformActions?.getElasticStatus;
  useEffect(() => {
    if (!getElasticStatusAction || !orgSettingsOpened) return;
    let active = true;
    Promise.resolve(getElasticStatusAction())
      .then((status) => {
        if (!active || !status) return;
        setElasticStatus(status);
      })
      .catch(() => {
        // Without a status response the panel stays in its disconnected default.
      });
    return () => {
      active = false;
    };
  }, [getElasticStatusAction, orgSettingsOpened]);
  const modelSearchTerm = modelSearch.trim().toLowerCase();
  const enabledModelCount = useMemo(
    () => data.models.filter((model) => model.platform_enabled).length,
    [data.models],
  );
  const modelRouteTerm = modelRouteFilter.trim().toLowerCase();
  // Status + search + route narrowing shared by the column facets, so each
  // facet's option counts reflect the other active filters (standard faceted
  // filtering: a facet never narrows its own option list).
  const facetBaseModels = useMemo(() => {
    const statusModels =
      modelStatusFilter === "all"
        ? data.models
        : data.models.filter((model) => model.platform_enabled === (modelStatusFilter === "enabled"));
    const matchingModels = modelSearchTerm
      ? statusModels.filter((model) =>
          [
            model.name,
            model.upstream_model_id ?? "",
            model.provider_name,
            model.notes ?? "",
            model.visibility ?? "",
          ]
            .join(" ")
            .toLowerCase()
            .includes(modelSearchTerm),
        )
      : statusModels;
    return modelRouteTerm
      ? matchingModels.filter((model) =>
          (model.upstream_model_id ?? model.name).toLowerCase().includes(modelRouteTerm),
        )
      : matchingModels;
  }, [data.models, modelSearchTerm, modelStatusFilter, modelRouteTerm]);
  const modelProviderOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const model of facetBaseModels) {
      if (modelLabFilter.length > 0 && !modelLabFilter.includes(modelLabLabel(model))) continue;
      counts.set(model.provider_name, (counts.get(model.provider_name) ?? 0) + 1);
    }
    for (const value of modelProviderFilter) {
      if (!counts.has(value)) counts.set(value, 0);
    }
    return [...counts.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  }, [facetBaseModels, modelLabFilter, modelProviderFilter]);
  const modelLabOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const model of facetBaseModels) {
      if (modelProviderFilter.length > 0 && !modelProviderFilter.includes(model.provider_name)) continue;
      const lab = modelLabLabel(model);
      counts.set(lab, (counts.get(lab) ?? 0) + 1);
    }
    for (const value of modelLabFilter) {
      if (!counts.has(value)) counts.set(value, 0);
    }
    return [...counts.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  }, [facetBaseModels, modelProviderFilter, modelLabFilter]);
  const visibleModels = useMemo(() => {
    const facetedModels = facetBaseModels.filter(
      (model) =>
        (modelProviderFilter.length === 0 || modelProviderFilter.includes(model.provider_name)) &&
        (modelLabFilter.length === 0 || modelLabFilter.includes(modelLabLabel(model))),
    );
    return [...facetedModels].sort(compareModelsByCatalogName);
  }, [facetBaseModels, modelProviderFilter, modelLabFilter]);
  // The dashboard reads the full data set; the per-section scopes below it
  // never narrow these headline numbers.
  const auditSummary = platformAuditSummary(data, securityAlerts ?? [], auditTrail ?? []);
  const recentAuditRows = platformAuditRows(data);

  // Close the open column-filter popover on outside click / Escape.
  useEffect(() => {
    if (!openModelColumnFilter) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".model-column-filter")) return;
      setOpenModelColumnFilter(null);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpenModelColumnFilter(null);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openModelColumnFilter]);

  async function toggleModel(modelId: string, platform_enabled: boolean) {
    const revertOptimistic = beginOptimisticChange();
    const model = data.models.find((item) => item.id === modelId);
    const actionKey = `model:${modelId}:toggle`;
    const patch = { platform_enabled };

    setPendingAction(actionKey);
    onDataChange((current) =>
      updateModels(
        current,
        current.models.map((item) =>
          item.id === modelId
            ? {
                ...item,
                ...patch,
                group_ids:
                  platform_enabled && tenantPolicies.defaultUserGroupEnabled
                    ? withDefaultGroupGrant(current, item.group_ids)
                    : item.group_ids,
              }
            : item,
        ),
      ),
    );

    try {
      const savedModel = await platformActions?.updateModel?.(modelId, patch);
      if (savedModel) {
        onDataChange((current) => updateModels(current, current.models.map((item) => (item.id === modelId ? savedModel : item))));
      }
      setActionStatus({
        tone: platformActions?.updateModel ? "success" : "info",
        message: platformActions?.updateModel
          ? `${model?.name ?? "Model"} is now ${platform_enabled ? "enabled" : "disabled"}.`
          : `${model?.name ?? "Model"} updated for this session only (the server isn't connected).`,
      });
    } catch (error) {
      revertOptimistic();
      setActionStatus({
        tone: "warning",
        message: `Couldn't update ${model?.name ?? "this model"}. ${formatActionError(error)}`,
      });
    } finally {
      setPendingAction(null);
    }
  }

  async function addProvider() {
    const name = providerDraft.name.trim();
    if (!name) return;
    const secret = providerDraft.secret_value.trim();
    const createProvider = platformActions?.createProvider;
    const createProviderKey = platformActions?.createProviderKey;
    if (!createProvider || (secret && !createProviderKey)) {
      setActionStatus({
        tone: "warning",
        message: "Couldn't add the provider because the server isn't connected. Your entries are still in the form so you can try again.",
      });
      return;
    }
    const kind = providerDraft.kind.trim() || "openai-compatible";
    const nextProvider: Provider = {
      id: `provider-${Date.now()}`,
      name,
      kind,
      region: providerDraft.region.trim() || "Global",
      connected: false,
      model_count: 0,
      enabled_model_count: 0,
      last_sync: "Not synced",
      base_url: providerDraft.base_url.trim() || undefined,
      auth_type: providerDraft.auth_type.trim() || defaultAuthTypeForKind(kind),
      auth_metadata: providerAuthMetadata(providerDraft),
      status_message: "Add an API key and test the connection before using this provider in chat.",
    };
    let createdProvider: Provider | undefined;

    setPendingAction("provider:create");
    try {
      const savedProvider = await createProvider(nextProvider);
      if (!savedProvider) throw new Error("The server didn't confirm the new provider. Refresh the page to check whether it was saved before trying again.");
      createdProvider = mergeProviderRuntimeStatus(savedProvider, nextProvider);
      const provider = createdProvider;
      let savedKey: ProviderKey | undefined;
      if (secret) {
        const keyPayload: PlatformProviderKeyCreateRequest = {
          provider_id: provider.id,
          name: providerDraft.key_name.trim() || `${provider.name} Primary`,
          environment: providerDraft.key_environment.trim() || "Production",
          expires: providerDraft.key_expires.trim() || "Not set",
          secret_value: secret,
        };
        const result = await createProviderKey!(keyPayload);
        if (!result) throw new Error("The server didn't confirm the saved API key. Refresh the page before trying again.");
        savedKey = result;
      }
      const providerWithKeyState = {
        ...provider,
        connected: false,
        last_sync: savedKey ? "Waiting for connection check" : "Not synced",
        status_message: savedKey
          ? "API key saved. Run Sync Models to verify the connection before using this provider in chat."
          : "Provider saved. Add an API key to load models and use it in chat.",
      };
      let syncResult: ProviderModelSyncResult | void = undefined;
      let syncError: unknown = undefined;
      if (savedKey && platformActions?.syncProviderModels) {
        try {
          syncResult = await platformActions.syncProviderModels(provider.id);
        } catch (error) {
          syncError = error;
        }
      }
      const providerForState = syncResult?.provider ?? {
        ...providerWithKeyState,
        last_sync: syncError ? "Connection check failed" : providerWithKeyState.last_sync,
        status_message: syncError ? formatActionError(syncError) : providerWithKeyState.status_message,
      };
      onDataChange((current) => {
        const next = {
          ...current,
          providers: [...current.providers.filter((item) => item.id !== provider.id), providerForState],
          providerKeys: savedKey ? upsertProviderKey(current.providerKeys, savedKey) : current.providerKeys,
        };
        return syncResult ? applyProviderModelSync(next, syncResult) : next;
      });
      setActionStatus({
        tone: syncError ? "warning" : "success",
        message: syncError
          ? `Saved ${provider.name} and its API key, but couldn't sync models: ${formatActionError(syncError)}`
          : syncResult
            ? syncSummary(syncResult)
            : savedKey
              ? `Saved ${provider.name} and its API key. Run Sync Models to verify the connection before chatting.`
              : `Saved ${provider.name}. Add an API key before using it in chat.`,
      });
    } catch (error) {
      if (createdProvider) {
        // Registration and key storage are separate requests. Keep the real
        // provider so retrying the key cannot create a duplicate provider.
        const provider = {
          ...createdProvider,
          connected: false,
          last_sync: "Key setup incomplete",
          status_message: "Provider saved, but its API key still needs to be added.",
        };
        onDataChange((current) => ({
          ...current,
          providers: [...current.providers.filter((item) => item.id !== provider.id), provider],
        }));
        setExpandedProviderKeyIds((current) => ({ ...current, [provider.id]: true }));
        setKeyDraft({
          provider_id: provider.id,
          name: providerDraft.key_name.trim() || `${provider.name} Primary`,
          environment: providerDraft.key_environment.trim() || "Production",
          expires: providerDraft.key_expires.trim() || "Not set",
          secret_value: secret,
        });
        setShowKeyForm(true);
        setActionStatus({
          tone: "warning",
          message: `${provider.name} was added, but its API key couldn't be saved. Try adding the key again under API Keys below. ${formatActionError(error)}`,
        });
      } else {
        setActionStatus({
          tone: "warning",
          message: `Couldn't add ${name}. Your entries are still in the form so you can try again. ${formatActionError(error)}`,
        });
      }
    } finally {
      setPendingAction(null);
      if (createdProvider) {
        setProviderDraft({
          name: "",
          kind: "openai-compatible",
          region: "Global",
          base_url: "",
          auth_type: "bearer",
          header_name: "Authorization",
          api_version: "",
          deployment_id: "",
          catalog_scope: defaultCatalogScopeForKind("openai-compatible"),
          secret_value: "",
          key_name: "",
          key_environment: "Production",
          key_expires: "Not set",
        });
        setShowProviderForm(false);
      }
    }
  }

  async function addProviderKey() {
    const provider = data.providers.find((item) => item.id === keyDraft.provider_id) ?? data.providers[0];
    const secret = keyDraft.secret_value.trim();
    if (!provider || !secret) return;
    const keyPayload: PlatformProviderKeyCreateRequest = {
      provider_id: provider.id,
      name: keyDraft.name.trim() || `${provider.name} Primary`,
      environment: keyDraft.environment.trim() || "Production",
      expires: keyDraft.expires.trim() || "Not set",
      secret_value: secret,
    };

    setPendingAction("key:create");
    try {
      if (!platformActions?.createProviderKey) throw new Error("The server isn't connected right now.");
      const savedKey = await platformActions.createProviderKey(keyPayload);
      if (!savedKey) throw new Error("The server didn't confirm the saved API key. Refresh the page before trying again.");
      let syncResult: ProviderModelSyncResult | void = undefined;
      let syncError: unknown = undefined;
      if (platformActions?.syncProviderModels) {
        try {
          syncResult = await platformActions.syncProviderModels(provider.id);
        } catch (error) {
          syncError = error;
        }
      }
      onDataChange((current) => {
        const providerPatch = syncResult?.provider;
        const next = {
          ...current,
          providerKeys: upsertProviderKey(current.providerKeys, savedKey),
          providers: current.providers.map((item) =>
            item.id === provider.id
              ? providerPatch ?? {
                  ...item,
                  connected: false,
                  last_sync: syncError ? "Connection check failed" : "Waiting for connection check",
                  status_message: syncError
                    ? formatActionError(syncError)
                    : "API key saved. Run Sync Models to verify the connection before using this provider in chat.",
                }
              : item,
          ),
        };
        return syncResult ? applyProviderModelSync(next, syncResult) : next;
      });
      setActionStatus({
        tone: syncError ? "warning" : "success",
        message: syncError
          ? `Saved the ${provider.name} API key, but couldn't sync models: ${formatActionError(syncError)}`
          : syncResult
            ? syncSummary(syncResult)
            : `${provider.name} API key saved securely.`,
      });
      setShowKeyForm(false);
      setKeyDraft({ provider_id: provider.id, name: "", environment: "Production", expires: "Not set", secret_value: "" });
    } catch (error) {
      setActionStatus({
        tone: "warning",
        message: `Couldn't save the ${provider.name} API key. ${formatActionError(error)}`,
      });
    } finally {
      setPendingAction(null);
    }
  }

  async function syncProvider(provider: Provider) {
    const actionKey = `provider:${provider.id}:sync`;
    const localPatch: Partial<Provider> = {
      status_message: "Syncing models from this provider...",
    };

    setPendingAction(actionKey);
    onDataChange((current) => updateProvider(current, provider.id, localPatch));

    try {
      if (!platformActions?.syncProviderModels) {
        throw new Error("Model sync isn't available right now. Refresh the page and try again.");
      }
      const syncResult = await platformActions.syncProviderModels(provider.id);
      if (!syncResult) {
        throw new Error("No models were returned by the server. Please try syncing again.");
      }
      // Only a validated server result can change connection or catalog state.
      onDataChange((current) => applyProviderModelSync(current, syncResult));
      setActionStatus({
        tone: "success",
        message: syncSummary(syncResult),
      });
    } catch (error) {
      onDataChange((current) =>
        updateProvider(current, provider.id, {
          status_message: `Couldn't sync models: ${formatActionError(error)}`,
        }),
      );
      setActionStatus({
        tone: "warning",
        message: `Couldn't sync models for ${provider.name}: ${formatActionError(error)}`,
      });
    } finally {
      setPendingAction(null);
    }
  }

  function toggleProviderEditor(provider: Provider) {
    const expanded = !expandedProviderIds[provider.id];
    setExpandedProviderIds((current) => ({ ...current, [provider.id]: expanded }));
    if (expanded) {
      setProviderEditDrafts((current) => ({
        ...current,
        [provider.id]: current[provider.id] ?? providerConnectionDraftFromProvider(provider),
      }));
    }
  }

  function updateProviderEditDraft(provider: Provider, patch: Partial<ProviderConnectionDraftState>) {
    setProviderEditDrafts((current) => ({
      ...current,
      [provider.id]: {
        ...providerConnectionDraftFromProvider(provider),
        ...current[provider.id],
        ...patch,
      },
    }));
  }

  function updateProviderEditKind(provider: Provider, kind: string) {
    setProviderEditDrafts((current) => {
      const draft = {
        ...providerConnectionDraftFromProvider(provider),
        ...current[provider.id],
      };
      const baseWasDefault = draft.base_url.trim() === defaultBaseUrlForKind(draft.kind, "");
      return {
        ...current,
        [provider.id]: {
          ...draft,
          kind,
          auth_type: defaultAuthTypeForKind(kind),
          header_name: defaultHeaderForKind(kind),
          base_url: !draft.base_url.trim() || baseWasDefault ? defaultBaseUrlForKind(kind, "") : draft.base_url,
          catalog_scope: defaultCatalogScopeForKind(kind),
        },
      };
    });
  }

  async function saveProviderConnection(provider: Provider) {
    const revertOptimistic = beginOptimisticChange();
    const draft = providerEditDrafts[provider.id] ?? providerConnectionDraftFromProvider(provider);
    const kind = draft.kind.trim() || "openai-compatible";
    const name = draft.name.trim() || provider.name;
    const patch: Partial<Provider> = {
      name,
      kind,
      region: draft.region.trim() || "Global",
      base_url: draft.base_url.trim(),
      auth_type: draft.auth_type.trim() || defaultAuthTypeForKind(kind),
      auth_metadata: providerConnectionAuthMetadata({ ...draft, kind }),
      status_message: isRuntimeSupportedProviderKind(kind)
        ? "Connection settings saved. Run Sync Models to refresh available models."
        : "Connection details saved. This provider type isn't supported for live chat yet.",
    };
    const actionKey = `provider:${provider.id}:edit`;

    setPendingAction(actionKey);
    onDataChange((current) => updateProvider(current, provider.id, patch));
    try {
      const savedProvider = await platformActions?.updateProvider?.(provider.id, patch);
      if (savedProvider) {
        onDataChange((current) => updateProvider(current, provider.id, savedProvider));
      }
      setExpandedProviderIds((current) => ({ ...current, [provider.id]: false }));
      setActionStatus({
        tone: platformActions?.updateProvider ? "success" : "info",
        message: platformActions?.updateProvider
          ? `Saved connection settings for ${name}.`
          : `Saved ${name} for this session only (the server isn't connected).`,
      });
    } catch (error) {
      revertOptimistic();
      setActionStatus({
        tone: "warning",
        message: `Couldn't update ${name}. ${formatActionError(error)}`,
      });
    } finally {
      setPendingAction(null);
    }
  }

  function toggleProviderKeys(providerId: string) {
    setExpandedProviderKeyIds((current) => {
      const open = !current[providerId];
      if (!open) setShowKeyForm(false);
      return { ...current, [providerId]: open };
    });
  }

  function beginNewProviderKey(provider: Provider) {
    const alreadyOpenHere = showKeyForm && keyDraft.provider_id === provider.id;
    if (alreadyOpenHere) {
      setShowKeyForm(false);
      return;
    }
    setKeyDraft({
      provider_id: provider.id,
      name: "",
      environment: "Production",
      expires: "Not set",
      secret_value: "",
    });
    setShowKeyForm(true);
  }

  function beginReplacementProviderKey(key: ProviderKey) {
    setKeyDraft({
      provider_id: key.provider_id,
      name: `${key.provider_name} Replacement`,
      environment: key.environment || "Production",
      expires: "Not set",
      secret_value: "",
    });
    setShowKeyForm(true);
    setExpandedProviderKeyIds((current) => ({ ...current, [key.provider_id]: true }));
    setRevealedKeyDialog((current) => (current?.key.id === key.id ? null : current));
    setCopyStatus("idle");
    setActionStatus({
      tone: "info",
      message: `Generate a new key in ${key.provider_name} and paste it below. ${data.currentTenant.chat_brand_name?.trim() || DEFAULT_BRANDING.chat_brand_name} will verify it and sync models before using it in chat.`,
    });
  }

  async function revealProviderKey(key: ProviderKey) {
    const actionKey = `key:${key.id}:reveal`;
    setPendingAction(actionKey);
    try {
      const secret = await platformActions?.revealProviderKey?.(key.id);
      if (secret) {
        onDataChange((current) => updateProviderKey(current, key.id, secret));
        setRevealedKeyDialog({ key: { ...key, ...secret }, secretValue: secret.secret_value });
        setCopyStatus("idle");
      }
      setActionStatus({
        tone: platformActions?.revealProviderKey ? "success" : "info",
        message: platformActions?.revealProviderKey
          ? `${key.provider_name} API key revealed.`
          : `Can't reveal the ${key.provider_name} key because the server isn't connected.`,
      });
    } catch (error) {
      setActionStatus({
        tone: "warning",
        message: `Couldn't reveal the ${key.provider_name} API key. ${formatActionError(error)}`,
      });
    } finally {
      setPendingAction(null);
    }
  }

  function askDeleteProviderKey(key: ProviderKey) {
    ask({
      kicker: "Permanent deletion",
      title: `Delete the key ${key.name}?`,
      children: (
        <p>
          The saved {key.provider_name} key is erased and cannot be brought back. If this provider has no other key,
          its models stop answering until you add one.
        </p>
      ),
      confirmLabel: "Delete key",
      busyLabel: "Deleting...",
      onConfirm: () => deleteProviderKey(key),
    });
  }

  async function deleteProviderKey(key: ProviderKey) {
    const actionKey = `key:${key.id}:delete`;
    setPendingAction(actionKey);
    try {
      await platformActions?.deleteProviderKey?.(key.id);
      onDataChange((current) => removeProviderKey(current, key.id));
      setRevealedKeyDialog((current) => (current?.key.id === key.id ? null : current));
      setCopyStatus("idle");
      setActionStatus({
        tone: platformActions?.deleteProviderKey ? "success" : "info",
        message: platformActions?.deleteProviderKey
          ? `${key.provider_name} API key deleted.`
          : `${key.provider_name} key removed for this session only (the server isn't connected).`,
      });
    } catch (error) {
      setActionStatus({
        tone: "warning",
        message: `Couldn't delete the ${key.provider_name} API key. ${formatActionError(error)}`,
      });
      throw new Error(formatActionError(error));
    } finally {
      setPendingAction(null);
    }
  }

  async function copyRevealedKey() {
    if (!revealedKeyDialog) return;

    try {
      await navigator.clipboard.writeText(revealedKeyDialog.secretValue);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
  }

  async function updateTenantPolicy(key: keyof TenantPolicyState, next: boolean) {
    const previous = tenantPolicies[key];
    setTenantPolicies((current) => ({ ...current, [key]: next }));
    const updatePlatformSettingsAction = platformActions?.updatePlatformSettings;
    if (!updatePlatformSettingsAction) {
      setActionStatus({
        tone: "warning",
        message: "Policy updated for this session only (the server isn't connected).",
      });
      return;
    }
    setPendingAction(`policy:${key}`);
    try {
      const saved = await updatePlatformSettingsAction({ [POLICY_FIELD_BY_KEY[key]]: next });
      if (saved) {
        setTenantPolicies({
          downstreamApiEnabled: saved.downstream_api_enabled,
          usersCanCreateModels: saved.users_can_create_models,
          requireSsoForAdmins: saved.require_sso_for_admins,
          tenantAdminsCanManageSso: saved.tenant_admins_can_manage_sso,
          tenantAdminsCanCreateAdmins: Boolean(saved.tenant_admins_can_create_admins),
          defaultUserGroupEnabled: saved.default_user_group_enabled,
          memoryEnabled: Boolean(saved.memory_enabled),
          usersCanBrowseModelCatalog: saved.users_can_browse_model_catalog !== false,
        });
        onDataChange((current) => ({ ...current, platformSettings: saved }));
      }
      setActionStatus({
        tone: "success",
        message:
          key === "downstreamApiEnabled"
            ? next
              ? "Downstream API access is enabled for owners and admins. Standard users still need permission from an admin."
              : "Downstream API access is turned off for everyone. Existing keys are kept on file, but they won't work until this is turned back on."
            : key === "requireSsoForAdmins"
            ? next
              ? "Admins must now sign in with SSO. Password sign-in is turned off for admin accounts."
              : "Admins can sign in with a password again."
            : key === "tenantAdminsCanManageSso"
              ? next
                ? "Tenant admins can now update SSO settings."
                : "Only platform owners can change SSO settings now."
              : key === "tenantAdminsCanCreateAdmins"
                ? next
                  ? "Tenant admins can now add and manage other tenant admins."
                  : "Only platform owners can add new tenant admins now."
                : key === "defaultUserGroupEnabled"
                  ? next
                    ? "Newly enabled models will automatically be shared with the Default Users group."
                    : "Newly enabled models won't automatically be shared with the Default Users group."
                  : key === "usersCanCreateModels"
                    ? next
                      ? 'Users can build their own agents once an admin enables "Can build agents" for their group.'
                      : "Only tenant admins and platform owners can create agents now."
                  : key === "memoryEnabled"
                    ? next
                      ? "Tenant admins can now enable personalization memory for their organization."
                      : "Personalization memory is turned off across the platform, so organization memory settings won't take effect."
                  : key === "usersCanBrowseModelCatalog"
                    ? next
                      ? "Users can browse every model enabled for their organization, see why any model is locked, and request access."
                      : "Users will only see models they already have access to, and model access requests are turned off."
                : "Policy saved.",
      });
    } catch (error) {
      setTenantPolicies((current) => ({ ...current, [key]: previous }));
      setActionStatus({
        tone: "warning",
        message: `Couldn't save that policy: ${formatActionError(error)}`,
      });
    } finally {
      setPendingAction(null);
    }
  }

  async function createOwnerManagedUser() {
    const revertOptimistic = beginOptimisticChange();
    const displayName = ownerUserDraft.display_name.trim();
    const email = ownerUserDraft.email.trim();
    if (!displayName || !email) return;
    const isPlatformOwner = ownerUserDraft.role === "PLATFORM_OWNER";

    const localUser: PlatformUser = {
      id: `user-${email.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || Date.now()}`,
      tenant_id: isPlatformOwner ? null : data.currentTenant.id,
      email,
      display_name: displayName,
      role: ownerUserDraft.role,
      group_ids: [],
      active: true,
      last_active: "Invited now",
      auth_method: "sso",
    };
    const payload: AdminUserCreateRequest = {
      id: localUser.id,
      tenant_id: isPlatformOwner ? null : data.currentTenant.id,
      display_name: displayName,
      email,
      role: ownerUserDraft.role,
      active: true,
      group_ids: [],
    };

    setPendingAction("owner-user:create");
    onDataChange((current) => upsertPlatformUser(current, localUser));
    try {
      const savedUser = await platformActions?.createUser?.(payload);
      if (savedUser) {
        onDataChange((current) => upsertPlatformUser(current, savedUser));
      }
      setOwnerUserDraft({ display_name: "", email: "", role: "USER" });
      setActionStatus({
        tone: platformActions?.createUser ? "success" : "info",
        message: platformActions?.createUser
          ? `Created an account for ${displayName}.`
          : `Added ${displayName} for this session only (the server isn't connected).`,
      });
    } catch (error) {
      revertOptimistic();
      setActionStatus({
        tone: "warning",
        message: `Couldn't create an account for ${displayName}. ${formatActionError(error)}`,
      });
    } finally {
      setPendingAction(null);
    }
  }

  async function updateOwnerManagedUserRole(user: PlatformUser, role: OwnerUserDraftState["role"]) {
    const revertOptimistic = beginOptimisticChange();
    const patch: AdminUserUpdateRequest = { role };
    setPendingAction(`owner-user:${user.id}:role`);
    onDataChange((current) => upsertPlatformUser(current, { ...user, role }));
    try {
      const savedUser = await platformActions?.updateUser?.(user.id, patch);
      if (savedUser) {
        onDataChange((current) => upsertPlatformUser(current, savedUser));
      }
      setActionStatus({
        tone: platformActions?.updateUser ? "success" : "info",
        message: platformActions?.updateUser
          ? `Updated ${user.display_name}'s role.`
          : `Updated ${user.display_name}'s role for this session only (the server isn't connected).`,
      });
    } catch (error) {
      revertOptimistic();
      setActionStatus({
        tone: "warning",
        message: `Couldn't update ${user.display_name}'s role. ${formatActionError(error)}`,
      });
    } finally {
      setPendingAction(null);
    }
  }

  /** Two-step owner deletion: acknowledge the exact cascade, then retype the
   * provider name. The typed name is what the API verifies, so a stray click
   * or a replayed request cannot destroy a provider. */
  function openProviderDeleteDialog(provider: Provider) {
    if (!platformActions?.deleteProvider) {
      setActionStatus({
        tone: "warning",
        message: "Deleting providers isn't available because the server isn't connected.",
      });
      return;
    }
    const modelCount = data.models.filter((model) => model.provider_id === provider.id).length;
    const keyCount = data.providerKeys.filter((key) => key.provider_id === provider.id).length;
    ask({
      kicker: "Permanent deletion",
      title: `Delete ${provider.name}?`,
      children: (
        <p>
          This also permanently deletes {modelCount} model{modelCount === 1 ? "" : "s"} and {keyCount} saved API key
          {keyCount === 1 ? "" : "s"}. This cannot be undone.
        </p>
      ),
      typedName: provider.name,
      confirmLabel: "Delete provider",
      confirmAriaLabel: `Confirm delete provider ${provider.name}`,
      busyLabel: "Deleting...",
      onConfirm: () => deleteProvider(provider),
    });
  }

  async function deleteProvider(provider: Provider) {
    setPendingAction(`provider:${provider.id}:delete`);
    try {
      const result = await platformActions!.deleteProvider!(provider.id, provider.name);
      // Only prune local state once the API confirms; a refused delete (for
      // example a provider still used by an automation) must leave the console
      // showing what really exists.
      onDataChange((current) => ({
        ...current,
        providers: current.providers.filter((item) => item.id !== provider.id),
        models: current.models.filter((model) => model.provider_id !== provider.id),
        providerKeys: current.providerKeys.filter((key) => key.provider_id !== provider.id),
      }));
      const counts =
        result && typeof result === "object"
          ? ` (${result.models_deleted} ${result.models_deleted === 1 ? "model" : "models"}, ${result.keys_deleted} ${result.keys_deleted === 1 ? "key" : "keys"})`
          : "";
      setActionStatus({
        tone: "success",
        message: `${provider.name} was permanently deleted${counts}.`,
      });
    } catch (error) {
      // The dialog stays open and shows the server's reason beside the button
      // the owner just used; the status keeps it once the dialog is closed.
      const detail = formatActionError(error);
      setActionStatus({
        tone: "warning",
        message: `Couldn't delete ${provider.name}. ${detail}`,
      });
      throw new Error(detail);
    } finally {
      setPendingAction(null);
    }
  }

  function askRemoveOwnerManagedUser(user: PlatformUser) {
    if (user.role === "PLATFORM_OWNER") {
      ask(deactivateOwnerQuestion(user, () => deactivateOwnerManagedUser(user)));
      return;
    }
    const canDeactivate = user.active && platformActions?.deactivateUser !== undefined;
    ask(
      deletePersonQuestion(
        user,
        () => deleteOwnerManagedUser(user),
        canDeactivate ? () => deactivateOwnerManagedUser(user) : undefined,
      ),
    );
  }

  async function deactivateOwnerManagedUser(user: PlatformUser) {
    const revertOptimistic = beginOptimisticChange();
    setPendingAction(`owner-user:${user.id}:remove`);
    onDataChange((current) => upsertPlatformUser(current, { ...user, active: false }));
    try {
      await platformActions?.deactivateUser?.(user.id);
      setActionStatus({
        tone: platformActions?.deactivateUser ? "success" : "info",
        message: platformActions?.deactivateUser
          ? `${user.display_name}'s account has been deactivated.`
          : `Deactivated ${user.display_name} for this session only (the server isn't connected).`,
      });
    } catch (error) {
      revertOptimistic();
      const detail = formatActionError(error);
      setActionStatus({ tone: "warning", message: `Couldn't deactivate ${user.display_name}. ${detail}` });
      throw new Error(detail);
    } finally {
      setPendingAction(null);
    }
  }

  async function deleteOwnerManagedUser(user: PlatformUser) {
    setPendingAction(`owner-user:${user.id}:remove`);
    try {
      await platformActions?.deleteUser?.(user.id);
      onDataChange((current) => removePlatformUser(current, user.id));
      setActionStatus({
        tone: platformActions?.deleteUser ? "success" : "info",
        message: platformActions?.deleteUser
          ? `${user.display_name}'s account has been permanently deleted.`
          : `Removed ${user.display_name} for this session only (the server isn't connected).`,
      });
    } catch (error) {
      const detail = formatActionError(error);
      setActionStatus({ tone: "warning", message: `Couldn't delete ${user.display_name}. ${detail}` });
      throw new Error(detail);
    } finally {
      setPendingAction(null);
    }
  }

  function cancelBrandingUpload(field: BrandingImageField) {
    brandingUploadGeneration.current[field] += 1;
    brandingUploads.current.delete(field);
    setBrandingUploadsPending((current) => current.filter((pending) => pending !== field));
  }

  async function applyBranding() {
    // A just-picked image may still be processing; wait for it and fold the
    // result in so Apply never silently saves without it. A failed or
    // superseded upload has its own status showing — stop so "saved" does
    // not replace it.
    let draft = brandingDraft;
    const pendingUploads = [...brandingUploads.current.entries()];
    if (pendingUploads.length) {
      const generations = pendingUploads.map(([field]) => brandingUploadGeneration.current[field]);
      const uploads = await Promise.all(pendingUploads.map(([, upload]) => upload));
      const superseded = pendingUploads.some(
        ([field], index) => brandingUploadGeneration.current[field] !== generations[index],
      );
      if (superseded || uploads.some((upload) => !upload)) return;
      draft = uploads.reduce<BrandingDraftState>(
        (current, upload) => (upload ? { ...current, [upload.field]: upload.url } : current),
        draft,
      );
    }

    // Optional: an empty name lets a logo that already spells it stand alone.
    const brandName = draft.chat_brand_name.trim();
    const logoUrl = draft.logo_url.trim();
    const iconUrl = draft.icon_url.trim();
    if ([logoUrl, iconUrl].some((url) => url && !BRANDING_IMAGE_URL_RE.test(url))) {
      setBrandingStatus({
        tone: "warning",
        message: "Image links must start with https://. If the image isn't hosted online, upload the file instead.",
      });
      return;
    }
    const accentColor = draft.primary_color.trim() || DEFAULT_BRANDING.primary_color;
    const gradientStart = draft.gradient_start.trim();
    const gradientEnd = draft.gradient_end.trim();
    const textColor = draft.text_color.trim();

    const invalidColor = [accentColor, gradientStart, gradientEnd, textColor]
      .filter(Boolean)
      .find((color) => !HEX_COLOR_INPUT_RE.test(color));
    if (invalidColor) {
      setBrandingStatus({
        tone: "warning",
        message: `"${invalidColor}" isn't a valid 6-digit hex color (example: #087d8b). Update it before saving.`,
      });
      return;
    }
    if (Boolean(gradientStart) !== Boolean(gradientEnd)) {
      setBrandingStatus({
        tone: "warning",
        message: "Set both gradient colors (or clear both) so the sidebar gradient has a start and an end.",
      });
      return;
    }

    const patch = {
      chat_brand_name: brandName,
      logo_url: logoUrl || null,
      icon_url: iconUrl || null,
      logo_mark: logoUrl || iconUrl ? "custom" : "aperture",
      primary_color: accentColor,
      custom_domain: draft.custom_domain.trim() || DEFAULT_BRANDING.custom_domain,
      gradient_start: gradientStart || null,
      gradient_end: gradientEnd || null,
      text_color: textColor || null,
    } satisfies TenantBrandingUpdateRequest;
    // Live preview stays instant; the backend save makes it survive reload.
    onDataChange((current) => ({
      ...current,
      currentTenant: { ...current.currentTenant, ...patch },
    }));
    await persistBranding(patch, brandName ? `${brandName} branding` : "Image-only branding");
  }

  async function resetBranding() {
    // Discard in-flight uploads so the next Apply cannot resurrect them.
    BRANDING_IMAGE_FIELDS.forEach(cancelBrandingUpload);
    setBrandingDraft(DEFAULT_BRANDING);
    const patch = {
      chat_brand_name: DEFAULT_BRANDING.chat_brand_name,
      logo_url: null,
      icon_url: null,
      logo_mark: "aperture",
      primary_color: DEFAULT_BRANDING.primary_color,
      custom_domain: DEFAULT_BRANDING.custom_domain,
      gradient_start: null,
      gradient_end: null,
      text_color: null,
    } satisfies TenantBrandingUpdateRequest;
    onDataChange((current) => ({
      ...current,
      currentTenant: { ...current.currentTenant, ...patch },
    }));
    await persistBranding(patch, "Default Aperture Chat branding");
  }

  async function persistBranding(patch: TenantBrandingUpdateRequest, label: string) {
    const updateTenantBranding = platformActions?.updateTenantBranding;
    if (!updateTenantBranding) {
      setBrandingStatus({
        tone: "info",
        message: `${label} applied for this session only (the server isn't connected).`,
      });
      return;
    }
    setPendingAction("branding:save");
    try {
      const savedTenant = await updateTenantBranding(data.currentTenant.id, patch);
      if (savedTenant) {
        onDataChange((current) => ({ ...current, currentTenant: savedTenant }));
      }
      setBrandingStatus({
        tone: "success",
        message: `${label} saved.`,
      });
    } catch (error) {
      setBrandingStatus({
        tone: "warning",
        message: `${label} applied to this preview only—couldn't save to the server: ${formatActionError(error)}`,
      });
    } finally {
      setPendingAction(null);
    }
  }

  function uploadBrandingImage(file: File, field: BrandingImageField) {
    const generation = ++brandingUploadGeneration.current[field];
    setBrandingUploadsPending((current) => (current.includes(field) ? current : [...current, field]));
    setBrandingStatus({ tone: "info", message: `Preparing ${file.name}…` });
    const upload = (async (): Promise<BrandingUpload | null> => {
      const result = await prepareBrandImage(file, field === "icon_url" ? "icon" : "logo");
      if (brandingUploadGeneration.current[field] !== generation) return null;
      if (!result.ok) {
        setBrandingStatus({ tone: "warning", message: describeBrandImageProblem(result.problem, file.name) });
        return null;
      }
      const url = result.image.dataUrl;
      setBrandingDraft((state) => ({ ...state, [field]: url }));
      setBrandingStatus({
        tone: "info",
        message: `${file.name} is ready. Apply branding to update the ${
          field === "logo_url" ? "platform logo" : "browser tab and compact icon"
        }.`,
      });
      return { field, url };
    })();
    brandingUploads.current.set(field, upload);
    void upload.finally(() => {
      // The draft now holds the image (or the upload failed); later edits to
      // this field must win over the finished upload.
      if (brandingUploads.current.get(field) === upload) {
        brandingUploads.current.delete(field);
        setBrandingUploadsPending((current) => current.filter((pending) => pending !== field));
      }
    });
  }

  function removeBrandingImage(field: BrandingImageField) {
    cancelBrandingUpload(field);
    setBrandingDraft((state) => ({ ...state, [field]: "" }));
  }

  function setBrandingImageUrl(field: BrandingImageField, value: string) {
    // A typed address wins over an upload still processing for this field.
    if (brandingUploads.current.has(field)) cancelBrandingUpload(field);
    setBrandingDraft((state) => ({ ...state, [field]: value }));
  }

  async function saveOwnerSsoSettings() {
    const domains = ownerSsoDraft.domains
      .split(",")
      .map((domain) => domain.trim())
      .filter(Boolean);
    const mfaMethods = ownerSsoDraft.mfaMethods
      .split(",")
      .map((method) => method.trim())
      .filter(Boolean);
    const currentConfig = data.ssoConfigs[0];
    const updateSsoConfig = platformActions?.updateSsoConfig;
    const createSsoConfig = platformActions?.createSsoConfig;
    if (currentConfig ? !updateSsoConfig : !createSsoConfig) {
      setActionStatus({
        tone: "warning",
        message: "SSO settings updated for this session only (the server isn't connected).",
      });
      return;
    }
    setPendingAction("owner-sso:save");
    try {
      const secretValue = ownerSsoDraft.clientSecret.trim();
      const identity = ownerSsoIdentity(ownerSsoDraft, currentConfig);
      const ssoPatch: AdminSsoConfigUpdateRequest = {
        provider: identity.provider,
        issuer_url: identity.issuerUrl,
        client_id: ownerSsoDraft.clientId.trim() || currentConfig?.client_id || "",
        enabled: true,
        settings: {
          protocol: ownerSsoDraft.protocol,
          ...identity.settings,
          enforced: ownerSsoDraft.enforced,
          client_secret_set: secretValue.length > 0 || Boolean(currentConfig?.client_secret_set),
          mfa_enforced: mfaMethods.length > 0,
          mfa_provider: ownerSsoDraft.mfaProvider.trim(),
          mfa_methods: mfaMethods,
          mfa_notes: mfaMethods.length
            ? "Multi-factor authentication is handled by your identity provider during sign-in."
            : "",
          redirect_url: ownerSsoDraft.redirectUrl.trim(),
          acs_url: ownerSsoDraft.redirectUrl.trim(),
          entity_id: ownerSsoDraft.entityId.trim(),
          saml_login_url: ownerSsoDraft.samlLoginUrl.trim(),
          saml_logout_url: ownerSsoDraft.samlLogoutUrl.trim(),
          saml_certificate: ownerSsoDraft.samlCertificate.trim(),
          duo_api_hostname: ownerSsoDraft.duoApiHostname.trim(),
          duo_redirect_uri: ownerSsoDraft.redirectUrl.trim(),
          scim_base_url: ownerSsoDraft.scimBaseUrl.trim(),
          group_claim: ownerSsoDraft.groupClaim.trim() || "groups",
          qr_enrollment_uri: ownerSsoDraft.qrEnrollmentUri.trim(),
          jit_provisioning: ownerSsoDraft.jitProvisioning,
          require_platform_mfa: ownerSsoDraft.requirePlatformMfa,
          status: ownerSsoDraft.enforced ? "enforced" : "ready",
          domains,
          last_tested: "Saved now",
          admin_notes: currentConfig?.admin_notes ?? "Created from the owner Org Settings panel.",
        },
      };
      if (secretValue) {
        ssoPatch.client_secret = secretValue;
      }
      const saved = currentConfig
        ? await updateSsoConfig?.(currentConfig.id, ssoPatch)
        : await createSsoConfig?.({
            provider: ssoPatch.provider ?? "oidc",
            issuer_url: ssoPatch.issuer_url ?? "",
            client_id: ssoPatch.client_id ?? "",
            enabled: true,
            settings: ssoPatch.settings ?? {},
            client_secret: ssoPatch.client_secret ?? null,
          });
      if (saved) {
        onDataChange((current) => ({
          ...current,
          ssoConfigs: currentConfig
            ? current.ssoConfigs.map((config, index) => (index === 0 ? saved : config))
            : [saved, ...current.ssoConfigs],
        }));
      }
      setActionStatus({
        tone: "success",
        message: `Saved ${ownerSsoDraft.name.trim() || saved?.name || "SSO"} settings.`,
      });
    } catch (error) {
      setActionStatus({
        tone: "warning",
        message: `Couldn't save SSO settings: ${formatActionError(error)}`,
      });
    } finally {
      setPendingAction(null);
    }
  }

  async function testOwnerSsoConnection() {
    const currentConfig = data.ssoConfigs[0];
    const testSsoConfig = platformActions?.testSsoConfig;
    if (!currentConfig || !testSsoConfig) {
      setActionStatus({
        tone: "warning",
        message: currentConfig
          ? "Connection testing isn't available because the server isn't connected."
          : "Save your SSO settings first, then test the connection.",
      });
      return;
    }
    setPendingAction("owner-sso:test");
    setSsoTestResult(null);
    try {
      const result = await testSsoConfig(currentConfig.id);
      if (result) {
        setSsoTestResult(result);
        setActionStatus({
          tone: result.status === "ok" ? "success" : result.status === "incomplete" ? "info" : "warning",
          message: result.message,
        });
      }
    } catch (error) {
      setActionStatus({
        tone: "warning",
        message: `SSO connection test failed: ${formatActionError(error)}`,
      });
    } finally {
      setPendingAction(null);
    }
  }

  function toggleModelDetails(modelId: string) {
    const model = data.models.find((item) => item.id === modelId);
    setExpandedModelIds((current) => ({ ...current, [modelId]: !current[modelId] }));
    if (model) {
      setModelEditDrafts((current) => ({
        ...current,
        [modelId]: current[modelId] ?? modelEditDraftFromModel(model),
      }));
    }
  }

  function updateModelEditDraft(modelId: string, patch: Partial<ModelEditDraftState>) {
    const model = data.models.find((item) => item.id === modelId);
    setModelEditDrafts((current) => ({
      ...current,
      [modelId]: {
        ...(current[modelId] ?? (model ? modelEditDraftFromModel(model) : emptyModelEditDraft())),
        ...patch,
      },
    }));
  }

  async function saveModelDetails(model: ModelConfig) {
    const revertOptimistic = beginOptimisticChange();
    const draft = modelEditDrafts[model.id] ?? modelEditDraftFromModel(model);
    const name = draft.name.trim();
    if (!name) {
      setActionStatus({ tone: "warning", message: "Enter a display name for this model before saving." });
      return;
    }

    const contextWindow = Number.parseInt(draft.context_window.replace(/[,\s]/g, ""), 10);
    const patch: Partial<ModelConfig> = {
      name,
      upstream_model_id: draft.upstream_model_id.trim() || name,
      notes: draft.notes.trim() || null,
      system_prompt: draft.system_prompt,
      meta_prompt: draft.meta_prompt,
      context_window: Number.isFinite(contextWindow) && contextWindow > 0 ? contextWindow : undefined,
    };
    const actionKey = `model:${model.id}:details`;

    setPendingAction(actionKey);
    onDataChange((current) =>
      updateModels(current, current.models.map((item) => (item.id === model.id ? { ...item, ...patch } : item))),
    );

    try {
      const savedModel = await platformActions?.updateModel?.(model.id, patch);
      const nextModel = savedModel ?? { ...model, ...patch };
      if (savedModel) {
        onDataChange((current) => updateModels(current, current.models.map((item) => (item.id === model.id ? savedModel : item))));
      }
      setModelEditDrafts((current) => ({ ...current, [model.id]: modelEditDraftFromModel(nextModel) }));
      setActionStatus({
        tone: platformActions?.updateModel ? "success" : "info",
        message: platformActions?.updateModel
          ? `Saved details for ${nextModel.name}.`
          : `Saved ${nextModel.name} for this session only (the server isn't connected).`,
      });
    } catch (error) {
      revertOptimistic();
      setActionStatus({
        tone: "warning",
        message: `Couldn't save details for ${name}. ${formatActionError(error)}`,
      });
    } finally {
      setPendingAction(null);
    }
  }

  async function setSecurityAlertAcknowledged(alert: SecurityAlert, acknowledged: boolean) {
    const actionKey = `security-alert:${alert.id}`;
    const action = platformActions?.acknowledgeSecurityAlert;
    if (!action) {
      setActionStatus({
        tone: "warning",
        message: "Can't update this alert because the server isn't connected.",
      });
      return;
    }
    setPendingAction(actionKey);
    try {
      const saved = await action(alert.id, acknowledged);
      setSecurityAlerts((current) =>
        current?.map((item) => (item.id === alert.id ? saved ?? { ...item, acknowledged } : item)) ?? current,
      );
      setAuditTrailRefreshToken((token) => token + 1);
      setActionStatus({
        tone: "success",
        message: acknowledged
          ? `${alert.rule_label} alert acknowledged.`
          : `Reopened the ${alert.rule_label} alert for review.`,
      });
    } catch (error) {
      setActionStatus({
        tone: "warning",
        message: `Couldn't update that security alert: ${formatActionError(error)}`,
      });
    } finally {
      setPendingAction(null);
    }
  }

  return (
    <div className="console-page">
      <header className="console-header">
        <div>
          <h1>Platform Owner Console</h1>
          <p>Manage AI providers, available models, API keys, single sign-on, policies, and audit activity across your organization.</p>
        </div>
        <div className="console-actions">
          <button
            className="text-icon-button owner-doc-button"
            type="button"
            data-tooltip="Open the owner training videos and setup documentation"
            onClick={() => setShowDocumentation(true)}
          >
            <BookOpen size={17} /> Documentation
          </button>
        </div>
      </header>

      {actionStatus && (
        <div className="secure-notice dismissible-notice" role="status">
          {actionStatus.tone === "warning" ? <ShieldAlert size={18} /> : <ShieldCheck size={18} />}
          <span>{actionStatus.message}</span>
          <button
            className="notice-dismiss-button"
            type="button"
            aria-label="Dismiss notification"
            data-tooltip="Dismiss this message"
            onClick={() => setActionStatus(null)}
          >
            <X size={15} />
          </button>
        </div>
      )}

      <Tabs.Root
        value={activeSection}
        className="tabs-root"
        onValueChange={(value) => {
          setActiveSection(value as PlatformSection);
          if (value === "audit") setAuditTrailRefreshToken((token) => token + 1);
        }}
      >
        <Tabs.List className="tabs-list management-console-tabs" aria-label="Platform owner sections">
          {[
            ["Org Settings", "org-settings"],
            ["Models", "models"],
            ["Providers", "providers"],
            ["Analytics", "analytics"],
            ...(supportApi ? [["Reports", "reports"]] : []),
            ["Audit", "audit"],
            ["Alerts", "alerts"],
          ].map(([tab, value]) => (
            <Tabs.Trigger key={value} className="tab-trigger" value={value} data-tooltip={TAB_TOOLTIPS[value]}>
              {tab}
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        <Tabs.Content value="models" className="tab-content">
          <div className="console-main-col">
            <Panel
              title="Organization Model Availability"
              subtitle="Choose which synced models are turned on for your organization and available for tenant admins to assign to groups."
              actions={
                <div className="model-list-controls">
                  <div className="status-filter" role="radiogroup" aria-label="Filter models by org status">
                    {MODEL_STATUS_FILTER_OPTIONS.map((option) => {
                      const count =
                        option.value === "all"
                          ? data.models.length
                          : option.value === "enabled"
                            ? enabledModelCount
                            : data.models.length - enabledModelCount;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          role="radio"
                          aria-checked={modelStatusFilter === option.value}
                          className={`status-filter-option${modelStatusFilter === option.value ? " is-selected" : ""}`}
                          data-tooltip={option.tooltip}
                          onClick={() => setModelStatusFilter(option.value)}
                        >
                          {option.label} <b>{count}</b>
                        </button>
                      );
                    })}
                  </div>
                  <div className="search-box">
                    <Search size={16} />
                    <input
                      aria-label="Search models"
                      value={modelSearch}
                      onChange={(event) => setModelSearch(event.target.value)}
                      placeholder="Search models"
                    />
                  </div>
                </div>
              }
            >
                <div className="model-list" role="table" aria-label="Organization model availability">
                  <div className="model-list-header" role="row">
                    <span role="columnheader" className="model-column-header">
                      Provider
                      <ModelColumnFilter
                        column="Provider"
                        tooltip="Filter the list to specific providers"
                        open={openModelColumnFilter === "provider"}
                        activeCount={modelProviderFilter.length}
                        onToggleOpen={() =>
                          setOpenModelColumnFilter((open) => (open === "provider" ? null : "provider"))
                        }
                        onClear={() => setModelProviderFilter([])}
                        options={modelProviderOptions}
                        selected={modelProviderFilter}
                        onToggleValue={(value) =>
                          setModelProviderFilter((current) =>
                            current.includes(value)
                              ? current.filter((entry) => entry !== value)
                              : [...current, value],
                          )
                        }
                      />
                    </span>
                    <span role="columnheader" className="model-column-header">
                      Model
                      <ModelColumnFilter
                        column="Model lab"
                        tooltip="Filter to models from specific labs like OpenAI, Anthropic, or Google"
                        open={openModelColumnFilter === "lab"}
                        activeCount={modelLabFilter.length}
                        onToggleOpen={() => setOpenModelColumnFilter((open) => (open === "lab" ? null : "lab"))}
                        onClear={() => setModelLabFilter([])}
                        options={modelLabOptions}
                        selected={modelLabFilter}
                        onToggleValue={(value) =>
                          setModelLabFilter((current) =>
                            current.includes(value)
                              ? current.filter((entry) => entry !== value)
                              : [...current, value],
                          )
                        }
                      />
                    </span>
                    <span role="columnheader" className="model-column-header">
                      Runtime Route
                      <ModelColumnFilter
                        column="Runtime route"
                        tooltip="Filter by model ID, like gpt-5 or preview"
                        open={openModelColumnFilter === "route"}
                        activeCount={modelRouteFilter.trim() ? 1 : 0}
                        onToggleOpen={() =>
                          setOpenModelColumnFilter((open) => (open === "route" ? null : "route"))
                        }
                        onClear={() => setModelRouteFilter("")}
                        text={modelRouteFilter}
                        onTextChange={setModelRouteFilter}
                      />
                    </span>
                    <span role="columnheader">Org Status</span>
                    <span role="columnheader">Details</span>
                  </div>
                  {visibleModels.map((model) => {
                    const expanded = Boolean(expandedModelIds[model.id]);
                    const knowledgeIds = modelKnowledgeIds(model);
                    const toolIds = modelToolIds(model);
                    const editDraft = modelEditDrafts[model.id] ?? modelEditDraftFromModel(model);
                    return (
                      <div className={`model-list-item${expanded ? " is-expanded" : ""}`} role="rowgroup" key={model.id}>
                        <div className="model-list-row" role="row">
                          <div className="model-cell model-provider-cell" role="cell">
                            <span className="model-cell-label">Provider</span>
                            <strong>{model.provider_name}</strong>
                          </div>
                          <div className="model-cell model-name-cell" role="cell">
                            <span className="model-cell-label">Model</span>
                            <strong>{model.name}</strong>
                            <small>
                              {model.is_custom ? "Custom preset" : "Provider model"} · {model.visibility ?? "organization"}
                            </small>
                          </div>
                          <div className="model-cell model-route-cell" role="cell">
                            <span className="model-cell-label">Runtime Route</span>
                            <span className="model-route-value">{model.upstream_model_id ?? model.name}</span>
                            <small>{model.provider_id}</small>
                          </div>
                          <div className="model-cell model-status-cell" role="cell">
                            <span className="model-cell-label">Org Status</span>
                            <span className={model.platform_enabled ? "status-enabled" : "status-disabled"}>
                              <Toggle
                                checked={model.platform_enabled}
                                disabled={pendingAction === `model:${model.id}:toggle`}
                                label={`Org status for ${model.name}`}
                                tooltip={
                                  model.platform_enabled
                                    ? `Turn off ${model.name} across this organization`
                                    : `Turn on ${model.name} so tenant admins can assign it to groups`
                                }
                                onChange={(next) => toggleModel(model.id, next)}
                              />{" "}
                              {model.platform_enabled ? "Enabled" : "Disabled"}
                            </span>
                          </div>
                          <div className="model-cell model-actions-cell" role="cell">
                            <button
                              className="secondary-button model-details-button"
                              type="button"
                              aria-expanded={expanded}
                              aria-controls={`model-details-${model.id}`}
                              data-tooltip={
                                expanded
                                  ? `Hide details for ${model.name}`
                                  : `Edit display name, model ID, prompts, and notes for ${model.name}`
                              }
                              onClick={() => toggleModelDetails(model.id)}
                            >
                              <Edit3 size={16} /> Edit details <ChevronDown className="details-chevron" size={15} />
                            </button>
                          </div>
                        </div>
                        {expanded && (
                          <div className="model-list-details" id={`model-details-${model.id}`}>
                            <div className="inline-form model-detail-editor" aria-label={`${model.name} editable details`}>
                              <label>
                                Display name
                                <input
                                  value={editDraft.name}
                                  onChange={(event) => updateModelEditDraft(model.id, { name: event.target.value })}
                                />
                              </label>
                              <label>
                                Runtime route
                                <input
                                  value={editDraft.upstream_model_id}
                                  onChange={(event) => updateModelEditDraft(model.id, { upstream_model_id: event.target.value })}
                                />
                              </label>
                              <label>
                                Context window
                                <input
                                  inputMode="numeric"
                                  value={editDraft.context_window}
                                  onChange={(event) => updateModelEditDraft(model.id, { context_window: event.target.value })}
                                  placeholder="128000"
                                />
                              </label>
                              <label className="wide-field">
                                Notes
                                <textarea
                                  value={editDraft.notes}
                                  onChange={(event) => updateModelEditDraft(model.id, { notes: event.target.value })}
                                  placeholder="Add guidance for admins—for example, zero-data-retention status, recommended uses, or limitations."
                                />
                              </label>
                              <label className="wide-field">
                                System prompt
                                <textarea
                                  value={editDraft.system_prompt}
                                  onChange={(event) => updateModelEditDraft(model.id, { system_prompt: event.target.value })}
                                />
                              </label>
                              <label className="wide-field">
                                Meta prompt
                                <textarea
                                  value={editDraft.meta_prompt}
                                  onChange={(event) => updateModelEditDraft(model.id, { meta_prompt: event.target.value })}
                                />
                              </label>
                              <button
                                className="primary-button form-submit-button"
                                type="button"
                                data-tooltip={`Save changes to ${model.name}`}
                                onClick={() => saveModelDetails(model)}
                                disabled={!editDraft.name.trim() || pendingAction === `model:${model.id}:details`}
                              >
                                <Save size={16} />
                                <StableLabel
                                  label={pendingAction === `model:${model.id}:details` ? "Saving..." : "Save details"}
                                  reserve={["Saving...", "Save details"]}
                                />
                              </button>
                            </div>
                            <dl className="model-detail-grid">
                              <div>
                                <dt>Prompt</dt>
                                <dd>{modelPromptLabel(model)}</dd>
                              </div>
                              <div>
                                <dt>Knowledge</dt>
                                <dd>{knowledgeIds.length ? knowledgeIds.join(", ") : "None"}</dd>
                              </div>
                              <div>
                                <dt>Tools</dt>
                                <dd>{toolIds.length ? toolIds.join(", ") : "None"}</dd>
                              </div>
                              <div>
                                <dt>Context</dt>
                                <dd>{model.context_window ? `${model.context_window.toLocaleString()} tokens` : "Not provided"}</dd>
                              </div>
                              <div className="wide-detail">
                                <dt>Notes</dt>
                                <dd>{model.notes ?? "No notes"}</dd>
                              </div>
                              {(model.system_prompt || model.meta_prompt) && (
                                <div className="wide-detail">
                                  <dt>Prompt text</dt>
                                  <dd>{[model.system_prompt, model.meta_prompt].filter(Boolean).join(" ")}</dd>
                                </div>
                              )}
                            </dl>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {visibleModels.length === 0 && (
                    <div className="model-list-empty" role="row">
                      {modelProviderFilter.length > 0 || modelLabFilter.length > 0 || modelRouteTerm
                        ? "No models match the selected filters."
                        : modelStatusFilter === "all"
                          ? "No models match your search."
                          : modelSearchTerm
                            ? `No ${modelStatusFilter} models match your search.`
                            : `No models are currently ${modelStatusFilter}.`}
                    </div>
                  )}
                </div>
            </Panel>
          </div>
        </Tabs.Content>

        <Tabs.Content value="providers" className="tab-content">
          <Panel
            key={`provider-connections-${openProvidersRequestKey ?? 0}`}
            className="provider-connections-panel"
            title="Provider Connections"
            subtitle="Connect OpenAI, Anthropic, Azure OpenAI, Azure Foundry, Google Gemini, OpenRouter, Ollama, and other OpenAI-compatible AI providers. Select API Keys on any provider to add, view, replace, or delete its keys."
            actions={
              <button
                className="primary-button"
                type="button"
                data-tooltip={
                  showProviderForm
                    ? "Close the new provider form without saving"
                    : "Add a new AI provider connection"
                }
                onClick={() => setShowProviderForm((value) => !value)}
                aria-expanded={showProviderForm}
                aria-controls="provider-builder-form"
                disabled={pendingAction === "provider:create"}
              >
                <Plus size={16} /> {showProviderForm ? "Close form" : "Add Provider"}
              </button>
            }
          >
            {data.providers.length === 0 && !showProviderForm && (
              <div className="provider-setup-empty">
                <h3>Connect your first model provider</h3>
                <p>Add a provider and its credentials to make models available in this workspace.</p>
                <ol>
                  <li>Add the connection details supplied by your provider.</li>
                  <li>Sync its models to verify the connection and load available models.</li>
                  <li>Turn on the models you want under Models, then grant group access.</li>
                </ol>
              </div>
            )}
            {showProviderForm && (
              <fieldset className="inline-form provider-builder-form" id="provider-builder-form" disabled={pendingAction === "provider:create"} aria-label="New provider">
                <label>
                  Name
                  <input
                    value={providerDraft.name}
                    onChange={(event) => setProviderDraft((state) => ({ ...state, name: event.target.value }))}
                    placeholder="Provider name"
                  />
                </label>
                <label>
                  Kind
                  <SelectControl
                    value={providerDraft.kind}
                    onChange={(event) => {
                      const kind = event.target.value;
                      setProviderDraft((state) => ({
                        ...state,
                        kind,
                        auth_type: defaultAuthTypeForKind(kind),
                        header_name: defaultHeaderForKind(kind),
                        base_url:
                          !state.base_url.trim() || state.base_url.trim() === defaultBaseUrlForKind(state.kind, "")
                            ? defaultBaseUrlForKind(kind, "")
                            : state.base_url,
                        catalog_scope: defaultCatalogScopeForKind(kind),
                      }));
                    }}
                  >
                    {PROVIDER_KIND_OPTIONS.map((kind) => (
                      <option key={kind} value={kind}>
                        {kind}
                      </option>
                    ))}
                  </SelectControl>
                </label>
                <label>
                  Region
                  <input value={providerDraft.region} onChange={(event) => setProviderDraft((state) => ({ ...state, region: event.target.value }))} />
                </label>
                <label className="wide-field">
                  Base URL
                  <input
                    value={providerDraft.base_url}
                    onChange={(event) => setProviderDraft((state) => ({ ...state, base_url: event.target.value }))}
                    placeholder="https://api.openai.com/v1"
                  />
                </label>
                <label>
                  Authentication
                  <SelectControl
                    value={providerDraft.auth_type}
                    onChange={(event) => setProviderDraft((state) => ({ ...state, auth_type: event.target.value }))}
                  >
                    <option value="bearer">Bearer token</option>
                    <option value="api-key">API key</option>
                    <option value="oauth">OAuth</option>
                    <option value="managed-identity">Managed identity</option>
                  </SelectControl>
                </label>
                <label>
                  Header
                  <input
                    value={providerDraft.header_name}
                    onChange={(event) => setProviderDraft((state) => ({ ...state, header_name: event.target.value }))}
                    placeholder="Authorization"
                  />
                </label>
                <label>
                  API version
                  <input
                    value={providerDraft.api_version}
                    onChange={(event) => setProviderDraft((state) => ({ ...state, api_version: event.target.value }))}
                    placeholder="e.g. 2024-10-21 (Azure only)"
                  />
                </label>
                <label>
                  Deployment
                  <input
                    value={providerDraft.deployment_id}
                    onChange={(event) => setProviderDraft((state) => ({ ...state, deployment_id: event.target.value }))}
                    placeholder="Deployment ID (Azure only)"
                  />
                </label>
                {providerDraft.kind === "openrouter" && (
                  <label>
                    Catalog scope
                    <SelectControl
                      value={providerDraft.catalog_scope || defaultCatalogScopeForKind(providerDraft.kind)}
                      onChange={(event) => setProviderDraft((state) => ({ ...state, catalog_scope: event.target.value }))}
                    >
                      {OPENROUTER_CATALOG_SCOPE_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </SelectControl>
                  </label>
                )}
                <label>
                  Key name
                  <input
                    value={providerDraft.key_name}
                    onChange={(event) => setProviderDraft((state) => ({ ...state, key_name: event.target.value }))}
                    placeholder="Production primary"
                  />
                </label>
                <label>
                  Environment
                  <input
                    value={providerDraft.key_environment}
                    onChange={(event) => setProviderDraft((state) => ({ ...state, key_environment: event.target.value }))}
                  />
                </label>
                <label>
                  Expires
                  <input
                    value={providerDraft.key_expires}
                    onChange={(event) => setProviderDraft((state) => ({ ...state, key_expires: event.target.value }))}
                    placeholder="Jun 27, 2027"
                  />
                </label>
                <label className="wide-field">
                  API key or secret
                  <input
                    type="password"
                    value={providerDraft.secret_value}
                    onChange={(event) => setProviderDraft((state) => ({ ...state, secret_value: event.target.value }))}
                    placeholder="Paste API key (stored encrypted)"
                  />
                </label>
                <button
                  className="primary-button form-submit-button"
                  type="button"
                  data-tooltip="Save this provider and encrypt its API key"
                  onClick={addProvider}
                  disabled={!providerDraft.name.trim() || pendingAction === "provider:create"}
                >
                  <StableLabel
                    label={pendingAction === "provider:create" ? "Saving..." : "Save Provider"}
                    reserve={["Saving...", "Save Provider"]}
                  />
                </button>
              </fieldset>
            )}
            <div className="provider-grid provider-grid-wide">
              {data.providers.map((provider) => {
                const providerEditorOpen = Boolean(expandedProviderIds[provider.id]);
                const providerKeysOpen = Boolean(expandedProviderKeyIds[provider.id]);
                const providerKeys = data.providerKeys.filter((key) => key.provider_id === provider.id);
                const editDraft = providerEditDrafts[provider.id] ?? providerConnectionDraftFromProvider(provider);
                return (
                  <div
                    className={`provider-card${providerEditorOpen || providerKeysOpen ? " is-expanded" : ""}`}
                    key={provider.id}
                  >
                    <div className={`provider-logo ${provider.kind.includes("openai") ? "" : "teal"}`}>
                      <ProviderBrandLogo name={provider.name} kind={provider.kind} />
                    </div>
                    <div className="provider-summary">
                      <h2>{provider.name}</h2>
                      <Pill tone={provider.connected && isRuntimeSupportedProviderKind(provider.kind) ? "success" : "warning"}>
                        {provider.connected
                          ? isRuntimeSupportedProviderKind(provider.kind)
                            ? "Connected"
                            : "Not yet supported"
                          : providerHasActiveKey(data.providerKeys, provider.id) ? "Needs validation" : "Needs key"}
                      </Pill>
                      <dl>
                        <div>
                          <dt>Kind</dt>
                          <dd>{provider.kind}</dd>
                        </div>
                        <div>
                          <dt>Region</dt>
                          <dd>{provider.region}</dd>
                        </div>
                        <div>
                          <dt>Models</dt>
                          <dd>
                            {provider.enabled_model_count} of {provider.model_count}
                          </dd>
                        </div>
                        {provider.kind === "openrouter" && (
                          <div>
                            <dt>Catalog</dt>
                            <dd>{openRouterCatalogScopeLabel(openRouterCatalogScopeFromProvider(provider))}</dd>
                          </div>
                        )}
                      </dl>
                      <p className="muted-note">{provider.status_message ?? provider.base_url ?? "Provider configured"}</p>
                    </div>
                    <div className="provider-actions">
                      <button
                        className="secondary-button"
                        type="button"
                        aria-expanded={providerEditorOpen}
                        aria-controls={`provider-connection-${provider.id}`}
                        data-tooltip={
                          providerEditorOpen
                            ? `Close the connection editor for ${provider.name}`
                            : `Edit connection settings for ${provider.name}`
                        }
                        onClick={() => toggleProviderEditor(provider)}
                      >
                        <Edit3 size={16} /> Edit Connection
                      </button>
                      <button
                        className="secondary-button"
                        type="button"
                        onClick={() => syncProvider(provider)}
                        disabled={pendingAction === `provider:${provider.id}:sync` || !providerHasActiveKey(data.providerKeys, provider.id)}
                        data-tooltip={
                          providerHasActiveKey(data.providerKeys, provider.id)
                            ? `Verify the connection and refresh available models from ${provider.name}`
                            : `Add an active API key for ${provider.name} before syncing models`
                        }
                      >
                        <RotateCcw size={16} /> {pendingAction === `provider:${provider.id}:sync` ? "Syncing..." : "Sync Models"}
                      </button>
                      <button
                        className="secondary-button"
                        type="button"
                        aria-label={`API keys for ${provider.name}`}
                        aria-expanded={providerKeysOpen}
                        aria-controls={`provider-keys-${provider.id}`}
                        data-tooltip={
                          providerKeysOpen
                            ? `Hide API keys for ${provider.name}`
                            : `Add, view, replace, or delete API keys for ${provider.name}`
                        }
                        onClick={() => toggleProviderKeys(provider.id)}
                      >
                        <KeyRound size={16} /> API Keys <b className="provider-key-count">{providerKeys.length}</b>
                      </button>
                      <button
                        className="secondary-button is-danger"
                        type="button"
                        aria-label={`Delete provider ${provider.name}`}
                        disabled={pendingAction === `provider:${provider.id}:delete`}
                        data-tooltip={`Permanently delete ${provider.name}, its models, and its saved API keys`}
                        onClick={() => openProviderDeleteDialog(provider)}
                      >
                        <Trash2 size={16} />{" "}
                        {pendingAction === `provider:${provider.id}:delete` ? "Deleting..." : "Delete"}
                      </button>
                    </div>
                    {providerEditorOpen && (
                      <div
                        className="inline-form provider-connection-editor"
                        id={`provider-connection-${provider.id}`}
                        aria-label={`${provider.name} connection settings`}
                      >
                        <label>
                          Name
                          <input
                            value={editDraft.name}
                            onChange={(event) => updateProviderEditDraft(provider, { name: event.target.value })}
                          />
                        </label>
                        <label>
                          Kind
                          <SelectControl value={editDraft.kind} onChange={(event) => updateProviderEditKind(provider, event.target.value)}>
                            {PROVIDER_KIND_OPTIONS.map((kind) => (
                              <option key={kind} value={kind}>
                                {kind}
                              </option>
                            ))}
                          </SelectControl>
                        </label>
                        <label>
                          Region
                          <input
                            value={editDraft.region}
                            onChange={(event) => updateProviderEditDraft(provider, { region: event.target.value })}
                          />
                        </label>
                        <label className="wide-field">
                          Base URL
                          <input
                            value={editDraft.base_url}
                            onChange={(event) => updateProviderEditDraft(provider, { base_url: event.target.value })}
                            placeholder="https://api.openai.com/v1"
                          />
                        </label>
                        <label>
                          Auth type
                          <SelectControl
                            value={editDraft.auth_type}
                            onChange={(event) => updateProviderEditDraft(provider, { auth_type: event.target.value })}
                          >
                            {["bearer", "api-key", "oauth", "managed-identity"].map((authType) => (
                              <option key={authType} value={authType}>
                                {authType}
                              </option>
                            ))}
                          </SelectControl>
                        </label>
                        <label>
                          Header
                          <input
                            value={editDraft.header_name}
                            onChange={(event) => updateProviderEditDraft(provider, { header_name: event.target.value })}
                            placeholder="Authorization"
                          />
                        </label>
                        <label>
                          API version
                          <input
                            value={editDraft.api_version}
                            onChange={(event) => updateProviderEditDraft(provider, { api_version: event.target.value })}
                            placeholder="e.g. 2024-10-21 (Azure only)"
                          />
                        </label>
                        <label>
                          Deployment
                          <input
                            value={editDraft.deployment_id}
                            onChange={(event) => updateProviderEditDraft(provider, { deployment_id: event.target.value })}
                            placeholder="Deployment ID (Azure only)"
                          />
                        </label>
                        {editDraft.kind === "openrouter" && (
                          <label>
                            Catalog scope
                            <SelectControl
                              value={editDraft.catalog_scope || defaultCatalogScopeForKind(editDraft.kind)}
                              onChange={(event) => updateProviderEditDraft(provider, { catalog_scope: event.target.value })}
                            >
                              {OPENROUTER_CATALOG_SCOPE_OPTIONS.map((option) => (
                                <option key={option.value} value={option.value}>
                                  {option.label}
                                </option>
                              ))}
                            </SelectControl>
                          </label>
                        )}
                        <div className="provider-editor-actions">
                          <button
                            className="primary-button form-submit-button"
                            type="button"
                            data-tooltip={`Save connection changes for ${provider.name}`}
                            onClick={() => saveProviderConnection(provider)}
                            disabled={!editDraft.name.trim() || pendingAction === `provider:${provider.id}:edit`}
                          >
                            <Save size={16} />
                            <StableLabel
                              label={pendingAction === `provider:${provider.id}:edit` ? "Saving..." : "Save Connection"}
                              reserve={["Saving...", "Save Connection"]}
                            />
                          </button>
                          <button
                            className="secondary-button"
                            type="button"
                            data-tooltip="Close without saving changes"
                            onClick={() => toggleProviderEditor(provider)}
                          >
                            <X size={16} /> Cancel
                          </button>
                        </div>
                      </div>
                    )}
                    {providerKeysOpen && (
                      <div
                        className="provider-keys"
                        id={`provider-keys-${provider.id}`}
                        aria-label={`${provider.name} API keys`}
                      >
                        <div className="provider-keys-head">
                          <h3>
                            <KeyRound size={15} /> API Key Vault
                          </h3>
                          <button
                            className="secondary-button"
                            type="button"
                            data-tooltip={
                              showKeyForm && keyDraft.provider_id === provider.id
                                ? `Close the new key form for ${provider.name} without saving`
                                : `Save a new ${provider.name} API key`
                            }
                            onClick={() => beginNewProviderKey(provider)}
                          >
                            <Plus size={15} /> Add Key
                          </button>
                        </div>
                        {showKeyForm && keyDraft.provider_id === provider.id && (
                          <div className="inline-form key-builder-form">
                            <label>
                              Key name
                              <input
                                value={keyDraft.name}
                                onChange={(event) => setKeyDraft((state) => ({ ...state, name: event.target.value }))}
                                placeholder="Production primary"
                              />
                            </label>
                            <label>
                              Environment
                              <input
                                value={keyDraft.environment}
                                onChange={(event) => setKeyDraft((state) => ({ ...state, environment: event.target.value }))}
                              />
                            </label>
                            <label>
                              Expires
                              <input
                                value={keyDraft.expires}
                                onChange={(event) => setKeyDraft((state) => ({ ...state, expires: event.target.value }))}
                                placeholder="Jun 27, 2027"
                              />
                            </label>
                            <label className="wide-field">
                              API key or secret
                              <input
                                type="password"
                                value={keyDraft.secret_value}
                                onChange={(event) => setKeyDraft((state) => ({ ...state, secret_value: event.target.value }))}
                                placeholder="Paste API key (stored encrypted)"
                              />
                            </label>
                            <button
                              className="primary-button form-submit-button"
                              type="button"
                              data-tooltip={`Encrypt and save this ${provider.name} API key`}
                              onClick={addProviderKey}
                              disabled={!keyDraft.secret_value.trim() || pendingAction === "key:create"}
                            >
                              <StableLabel
                                label={pendingAction === "key:create" ? "Saving..." : "Save Key"}
                                reserve={["Saving...", "Save Key"]}
                              />
                            </button>
                          </div>
                        )}
                        {providerKeys.length === 0 ? (
                          <p className="muted-note">
                            No API keys are saved for {provider.name} yet. Add a key to sync models and use this
                            provider in chat.
                          </p>
                        ) : (
                          <div className="table-scroll">
                            <table className="data-table key-table">
                              <thead>
                                <tr>
                                  <th>Key Name</th>
                                  <th>Environment</th>
                                  <th>Status</th>
                                  <th>Last Rotated</th>
                                  <th>Expires</th>
                                  <th>Actions</th>
                                </tr>
                              </thead>
                              <tbody>
                                {providerKeys.map((key) => {
                                  const effectiveStatus = providerKeyEffectiveStatus(key);
                                  const isExpired = effectiveStatus === "Expired";
                                  const isActive = effectiveStatus.toLowerCase() === "active";
                                  return (
                                    <tr key={key.id}>
                                      <td data-label="Key Name">
                                        {key.name} <span className="masked">{key.masked_value}</span>
                                      </td>
                                      <td data-label="Environment">{key.environment}</td>
                                      <td data-label="Status">
                                        <span className={isActive ? "status-enabled" : "status-disabled"}>
                                          <span className={isActive ? "dot green" : "dot red"} /> {effectiveStatus}
                                        </span>
                                      </td>
                                      <td data-label="Last Rotated">{key.last_rotated}</td>
                                      <td data-label="Expires">{key.expires}</td>
                                      <td className="table-actions" data-label="Actions">
                                        <button
                                          type="button"
                                          aria-label={`Reveal ${key.name}`}
                                          onClick={() => revealProviderKey(key)}
                                          disabled={isExpired || pendingAction === `key:${key.id}:reveal`}
                                          data-tooltip={
                                            isExpired
                                              ? `This key has expired and can't be revealed—add a replacement key instead`
                                              : `Reveal the full API key so you can copy it`
                                          }
                                        >
                                          <Eye size={15} />{" "}
                                          <span className="action-label">
                                            {pendingAction === `key:${key.id}:reveal` ? "Revealing..." : "Reveal"}
                                          </span>
                                        </button>
                                        <button
                                          type="button"
                                          aria-label={`Add replacement key for ${key.name}`}
                                          onClick={() => beginReplacementProviderKey(key)}
                                          data-tooltip={`Add a new key from ${key.provider_name} to replace ${key.name}`}
                                        >
                                          <KeyRound size={15} /> <span className="action-label">Replace</span>
                                        </button>
                                        <button
                                          className="danger-icon-button"
                                          type="button"
                                          aria-label={`Delete ${key.name}`}
                                          onClick={() => askDeleteProviderKey(key)}
                                          disabled={pendingAction === `key:${key.id}:delete`}
                                          data-tooltip={`Permanently delete ${key.name}`}
                                        >
                                          <Trash2 size={15} />{" "}
                                          <span className="action-label">
                                            {pendingAction === `key:${key.id}:delete` ? "Deleting..." : "Delete"}
                                          </span>
                                        </button>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </Panel>
        </Tabs.Content>

        <Tabs.Content value="org-settings" className="tab-content">
          <div className="org-settings-stack">
            <SearchIndexCard actorUserId={data.me.id} />
            <RoleBoundaryPanel
              data={data}
              userDraft={ownerUserDraft}
              setUserDraft={setOwnerUserDraft}
              pendingAction={pendingAction}
              onCreateUser={() => void createOwnerManagedUser()}
              onUpdateUserRole={(user, role) => void updateOwnerManagedUserRole(user, role)}
              onRemoveUser={askRemoveOwnerManagedUser}
              onResetPassword={setPasswordTarget}
            />
            <SsoRequirementsPanel
              ssoDraft={ownerSsoDraft}
              setSsoDraft={setOwnerSsoDraft}
              onSaveSso={saveOwnerSsoSettings}
              onTestSso={() => void testOwnerSsoConnection()}
              testResult={ssoTestResult}
              testing={pendingAction === "owner-sso:test"}
              brandName={data.currentTenant.chat_brand_name?.trim() || DEFAULT_BRANDING.chat_brand_name}
              savedWorkosConfigId={
                data.ssoConfigs[0]?.protocol === "WORKOS" ? data.ssoConfigs[0].id : null
              }
            />
            <PlatformBrandingPanel
              brandingDraft={brandingDraft}
              setBrandingDraft={setBrandingDraft}
              onApplyBranding={applyBranding}
              onResetBranding={resetBranding}
              onUploadImage={uploadBrandingImage}
              onRemoveImage={removeBrandingImage}
              onImageUrlChange={setBrandingImageUrl}
              status={brandingStatus}
              onDismissStatus={() => setBrandingStatus(null)}
              saving={pendingAction === "branding:save"}
              uploadsPending={brandingUploadsPending}
            />
            <TenantPolicyPanel
              policies={tenantPolicies}
              pendingAction={pendingAction}
              onPolicyChange={(key, next) => void updateTenantPolicy(key, next)}
            />
            <DeploymentBudgetPanel userId={data.me.id} tenantSlug={scopedTenantSlug(data)} />
            <ElasticPanel
              elasticStatus={elasticStatus}
              onStatusChange={setElasticStatus}
              api={{
                updateElasticSettings: platformActions?.updateElasticSettings,
                testElasticConnection: platformActions?.testElasticConnection,
                syncElastic: platformActions?.syncElastic,
              }}
            />

          </div>
        </Tabs.Content>

        <Tabs.Content value="analytics" className="tab-content">
          <div className="analytics-console-grid">
            <Panel
              className="chat-feedback-panel"
              title={
                <>
              <Clock3 size={18} /> Runtime Clock Metadata
            </>
          }
          subtitle="A server-timestamped log of every AI request—who sent it, which model answered, and when. Select any chat run to view the conversation. Draft contents remain private to their author."
              actions={
                <DataExportControl
                  label="runtime analytics"
                  filenameBase={["aperture-runtime-analytics", scopeFilenamePart(runtimeScope, auditUserOptions)]
                    .filter(Boolean)
                    .join("-")}
                  items={filteredRuntimeAuditRows}
                  loadRows={exports.runtime}
                  getTimestamp={(item) => item.executedAt}
                  columns={RUNTIME_ANALYTICS_EXPORT_COLUMNS}
                />
              }
              defaultCollapsed
            >
              <SectionScopeFilter
                label="Runtime events filter"
                scope={runtimeScope}
                onChange={setRuntimeScope}
                users={auditUserOptions}
                selectedCount={filteredRuntimeAuditRows.length}
                totalCount={runtimeAuditRows.length}
              />
              <div className="feedback-summary-grid">
                <div className="feedback-summary-card">
                  <span>AI runs</span>
                  <strong>{filteredRuntimeAuditRows.length}</strong>
                  <small>Total chat and draft runs recorded.</small>
                </div>
                <div className="feedback-summary-card">
                  <span>Chat</span>
                  <strong>{chatRuntimeRows.length}</strong>
                  <small>Responses in Chat.</small>
                </div>
                <div className="feedback-summary-card">
                  <span>Drafts</span>
                  <strong>{draftRuntimeRows.length}</strong>
                  <small>Drafts created or revised.</small>
                </div>
              </div>

              {auditTrailError ? (
                <div className="audit-empty-state">
                  <ShieldAlert size={20} />
                  <span>
                    <strong>Couldn't load AI run history</strong>
                    <small>{auditTrailError}</small>
                  </span>
                </div>
              ) : filteredRuntimeAuditRows.length > 0 ? (
                <RuntimeRecordList
                  records={filteredRuntimeAuditRows}
                  ariaLabel="Runtime clock events"
                  formatTime={formatAuditTimestamp}
                  loadThreadRecords={listThreadPromptActivity}
                />
              ) : (
                <div className="audit-empty-state">
                  <Clock3 size={20} />
                  <span>
                    <strong>No AI runs recorded yet</strong>
                    <small>Chat replies and draft runs will appear here once people start using AI.</small>
                  </span>
                </div>
              )}
            </Panel>

            <Panel
              className="chat-feedback-panel"
              title={
                <>
                  <MessageSquareText size={18} /> Chat Feedback
                </>
              }
              subtitle={
                serverFeedback !== null
                  ? "Thumbs ratings, written notes, and platform issue reports from every user."
                  : "Thumbs ratings saved in this browser. Full workspace feedback and issue reports appear when connected to the server."
              }
              actions={
                  <DataExportControl
                    label="chat feedback analytics"
                    filenameBase="aperture-chat-feedback"
                    items={filteredChatFeedback}
                    loadRows={exports.feedback}
                    getTimestamp={(item) => item.created_at}
                    columns={CHAT_FEEDBACK_EXPORT_COLUMNS}
                  />
              }
              defaultCollapsed
            >
              <SectionScopeFilter
                label="Chat feedback filter"
                scope={feedbackScope}
                onChange={setFeedbackScope}
                users={auditUserOptions}
                selectedCount={filteredChatFeedback.length + filteredIssueReports.length}
                totalCount={feedbackSource.length + issueReports.length}
              />
              <div className="feedback-summary-grid">
                <div className="feedback-summary-card">
                  <span>Total feedback</span>
                  <strong>{filteredChatFeedback.length}</strong>
                  <small>Ratings given on AI replies.</small>
                </div>
                <div className="feedback-summary-card">
                  <span>Positive</span>
                  <strong>{positiveFeedback.length}</strong>
                  <small>Thumbs-up ratings.</small>
                </div>
                <div className="feedback-summary-card">
                  <span>Negative</span>
                  <strong>{negativeFeedback.length}</strong>
                  <small>Thumbs-down ratings to review.</small>
                </div>
                <div className="feedback-summary-card">
                  <span>Issue reports</span>
                  <strong>{filteredIssueReports.length}</strong>
                  <small>Problems reported from Help.</small>
                </div>
              </div>

              {filteredChatFeedback.length > 0 && (
                <div className="feedback-event-list scrollable-log-list" aria-label="Chat feedback events">
                  {filteredChatFeedback.map((item) => {
                    const isPositive = item.rating === "positive";
                    return (
                      <button
                        className="feedback-event-row is-clickable"
                        type="button"
                        key={item.id}
                        aria-label={`Preview feedback and conversation: ${item.thread_title}`}
                        onClick={() => setFeedbackPreview(item)}
                      >
                        <span className={isPositive ? "feedback-icon is-positive" : "feedback-icon is-negative"}>
                          {isPositive ? <ThumbsUp size={15} /> : <ThumbsDown size={15} />}
                        </span>
                        <span>
                          <strong>{isPositive ? "Rated helpful" : "Rated unhelpful"}</strong>
                          <small>{item.thread_title} · {item.model_id} · {item.user_name}</small>
                          <p>{renderConcealed(feedbackPreviewText(item), item.id)}</p>
                          {item.comment ? (
                            <p className="feedback-comment">“{renderConcealed(item.comment, `${item.id}-comment`)}”</p>
                          ) : null}
                        </span>
                        <span className="feedback-row-side">
                          <time>{formatFeedbackTimestamp(item.created_at)}</time>
                          <span className="prompt-activity-preview-label" aria-hidden="true">
                            <Eye size={14} /> Preview
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {filteredIssueReports.length > 0 && (
                <>
                  <div className="feedback-subsection-head">
                    <h3 className="feedback-subsection-title">Reported platform issues</h3>
                    {supportApi && (
                      <button className="link-button" type="button" onClick={() => setActiveSection("reports")}>
                        Manage in Reports
                      </button>
                    )}
                  </div>
                  <div className="feedback-event-list scrollable-log-list" aria-label="Platform issue reports">
                    {filteredIssueReports.map((item) => (
                      <button
                        className="feedback-event-row is-clickable"
                        type="button"
                        key={item.id}
                        aria-label={`Preview issue report: ${item.subject}`}
                        onClick={() => setIssueReportPreview(item)}
                      >
                        <span className="feedback-icon is-issue-report"><Bug size={15} /></span>
                        <span>
                          <strong>{item.subject}</strong>
                          <small>{item.user_name}</small>
                          <p>{item.body}</p>
                          {item.screenshot_filename && (
                            <p className="issue-report-attachment-label">
                              <Paperclip size={13} /> {item.screenshot_filename}
                            </p>
                          )}
                        </span>
                        <span className="feedback-row-side">
                          <time>{formatFeedbackTimestamp(item.created_at)}</time>
                          <span className="prompt-activity-preview-label" aria-hidden="true">
                            <Eye size={14} /> Preview
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}

              {filteredChatFeedback.length === 0 && filteredIssueReports.length === 0 && (
                <div className="audit-empty-state">
                  <MessageSquareText size={20} />
                  <span>
                    <strong>No feedback or issue reports submitted yet</strong>
                    <small>Response ratings and platform reports will appear here.</small>
                  </span>
                </div>
              )}
            </Panel>

            {feedbackPreview && (
              <FeedbackConversationPreview
                item={feedbackPreview}
                sentLabel={formatFeedbackTimestamp(feedbackPreview.created_at)}
                loadThreadRecords={
                  listThreadPromptActivity
                    ? (threadId) => Promise.resolve(listThreadPromptActivity(threadId))
                    : undefined
                }
                onClose={() => setFeedbackPreview(null)}
              />
            )}
            {issueReportPreview && (
              <IssueReportPreview
                item={issueReportPreview}
                sentLabel={formatFeedbackTimestamp(issueReportPreview.created_at)}
                loadScreenshot={platformActions?.loadIssueReportScreenshot}
                onClose={() => setIssueReportPreview(null)}
              />
            )}
            <Panel
              className="model-activity-panel"
              title={
                <>
                  <BarChart3 size={18} /> Model Activity
                </>
              }
              subtitle="Saved prompts broken down by model, date, and person for the filter below."
              actions={
                <button
                  className="secondary-button compact"
                  type="button"
                  data-tooltip="Refresh model activity"
                  onClick={() => setAuditTrailRefreshToken((token) => token + 1)}
                >
                  <RotateCcw size={14} /> Refresh
                </button>
              }
              defaultCollapsed
            >
              <SectionScopeFilter
                label="Model activity filter"
                scope={activityScope}
                onChange={setActivityScope}
                users={auditUserOptions}
                selectedCount={analyticsPromptActivityRows.length}
                totalCount={promptActivityRows.length}
              />
              {promptActivityError ? (
                <div className="audit-empty-state">
                  <ShieldAlert size={20} />
                  <span>
                    <strong>Couldn't load model activity</strong>
                    <small>{promptActivityError}</small>
                  </span>
                </div>
              ) : !listPromptActivity ? (
                <div className="audit-empty-state">
                  <BarChart3 size={20} />
                  <span>
                    <strong>Model activity isn't connected</strong>
                    <small>Activity charts will appear once this workspace connects to the server.</small>
                  </span>
                </div>
              ) : promptActivity === null ? (
                <div className="audit-empty-state">
                  <LineChart size={20} />
                  <span>
                    <strong>Loading model activity…</strong>
                    <small>Gathering saved prompt counts for the selected filter.</small>
                  </span>
                </div>
              ) : analyticsPromptActivityRows.length === 0 ? (
                <div className="audit-empty-state">
                  <BarChart3 size={20} />
                  <span>
                    <strong>No model activity yet</strong>
                    <small>Charts will appear here once people start chatting.</small>
                  </span>
                </div>
              ) : (
                <>
                  <div className="model-activity-chart-grid">
                    <section className="model-activity-card" aria-label="Model activity bar chart">
                      <div className="model-activity-chart-header">
                        <span>
                          <BarChart3 size={16} />
                          <strong>Prompts by model</strong>
                        </span>
                          <small>{analyticsPromptActivityRows.length.toLocaleString()} total prompts</small>
                      </div>
                      <div className="model-activity-bars">
                        {modelActivityRows.map((row) => (
                          <div className="model-activity-bar-row" key={row.modelId}>
                            <div>
                              <strong>{row.modelId}</strong>
                              <small>
                                {row.userCount} user{row.userCount === 1 ? "" : "s"} · latest {formatAuditTimestamp(row.latestAt)}
                              </small>
                            </div>
                            <span>{row.promptCount}</span>
                            <div className="model-activity-bar-track" aria-hidden="true">
                              <div className="model-activity-bar-fill" style={{ width: `${row.share}%` }} />
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>

                    <section className="model-activity-card" aria-label="Model usage line chart">
                      <div className="model-activity-chart-header">
                        <span>
                          <LineChart size={16} />
                          <strong>Prompt trend</strong>
                        </span>
                        <small>{promptUsageTrendRows.length} day{promptUsageTrendRows.length === 1 ? "" : "s"}</small>
                      </div>
                      <div className="model-activity-line-chart">
                        <svg viewBox="0 0 320 140" role="img" aria-label="Prompt usage trend by day">
                          <path className="model-activity-line-grid" d="M18 18H302M18 70H302M18 122H302" />
                          {modelActivityLinePoints ? (
                            <>
                              <polyline className="model-activity-line" points={modelActivityLinePoints} />
                              {promptUsageTrendRows.map((row, index) => {
                                const point = promptUsageTrendPoint(row.count, index, promptUsageTrendRows);
                                return (
                                  <circle
                                    className="model-activity-line-point"
                                    cx={point.x}
                                    cy={point.y}
                                    key={row.dateKey}
                                    r="3.5"
                                  />
                                );
                              })}
                            </>
                          ) : null}
                        </svg>
                        <div className="model-activity-line-labels">
                          {promptUsageTrendRows.map((row) => (
                            <span key={row.dateKey}>
                              <strong>{row.count}</strong>
                              <small>{row.label}</small>
                            </span>
                          ))}
                        </div>
                      </div>
                    </section>
                  </div>

                  <section className="model-user-activity" aria-label="Users by prompt activity">
                    <div className="model-activity-chart-header">
                      <span>
                        <Users size={16} />
                        <strong>Users by prompt activity</strong>
                      </span>
                      <small>{promptUserRows.length} active user{promptUserRows.length === 1 ? "" : "s"}</small>
                    </div>
                    <div className="model-user-activity-list scrollable-log-list usage-user-list" role="list">
                      {promptUserRows.map((row) => (
                        <ActivityPersonCard
                          key={row.userId}
                          name={row.userName}
                          detail={`${row.modelCount} model${row.modelCount === 1 ? "" : "s"} used`}
                          count={row.promptCount}
                          countLabel={row.promptCount === 1 ? "prompt" : "prompts"}
                        />
                      ))}
                    </div>
                  </section>
                </>
              )}
            </Panel>

            <Panel
              className="model-activity-panel"
              title={
                <>
                  <Users size={18} /> User Usage
                </>
              }
              subtitle="Usage by person across chat, drafts, agents, automations, and personal API access. Token counts are shown only when reported by the AI provider and stay blank otherwise. Includes owners, admins, and users."
              actions={
                <>
                  <DataExportControl
                    label="usage records"
                    filenameBase="aperture-platform-usage-records"
                    items={usageRecordsInScope}
                    loadRows={exports.usage}
                    getTimestamp={(item) => item.created_at}
                    columns={USAGE_RECORD_EXPORT_COLUMNS}
                  />
                  <button
                    className="secondary-button compact"
                    type="button"
                    data-tooltip="Refresh usage records"
                    onClick={() => setAuditTrailRefreshToken((token) => token + 1)}
                  >
                    <RotateCcw size={14} /> Refresh
                  </button>
                </>
              }
              defaultCollapsed
            >
              <SectionScopeFilter
                label="Usage filter"
                scope={usageScope}
                onChange={setUsageScope}
                users={usageUserOptions}
                allUsersLabel="All owners, admins, and users"
                selectedCount={usageRecordsInScope.length}
                totalCount={usageRecords.length}
              />
              {usageError ? (
                <div className="audit-empty-state">
                  <ShieldAlert size={20} />
                  <span>
                    <strong>Couldn't load usage data</strong>
                    <small>{usageError}</small>
                  </span>
                </div>
              ) : !getUsageSummaryAction ? (
                <div className="audit-empty-state">
                  <BarChart3 size={20} />
                  <span>
                    <strong>Usage tracking isn't connected</strong>
                    <small>Usage summaries will appear once this workspace connects to the server.</small>
                  </span>
                </div>
              ) : usageSummary === null ? (
                <div className="audit-empty-state">
                  <LineChart size={20} />
                  <span>
                    <strong>Loading usage data…</strong>
                    <small>Gathering recorded usage across the workspace.</small>
                  </span>
                </div>
              ) : (
                <>
                  {usageSummary.totals.messages === 0 ? (
                    <div className="audit-empty-state">
                      <BarChart3 size={20} />
                      <span>
                        <strong>No usage recorded yet</strong>
                        <small>
                          Usage appears here as people send messages. Older chats saved before token tracking was added
                          show message counts only.
                        </small>
                      </span>
                    </div>
                  ) : (
                    <>
                      <div className="feedback-summary-grid usage-summary-grid">
                        <div className="feedback-summary-card">
                          <span>Messages</span>
                          <strong>{usageSummary.totals.messages.toLocaleString()}</strong>
                          <small>AI replies in range</small>
                        </div>
                        <div className="feedback-summary-card">
                          <span>Prompt tokens</span>
                          <strong>{formatTokenCount(usageSummary.totals.prompt_tokens)}</strong>
                          <small>{usageSummary.totals.prompt_tokens == null ? "not reported by provider" : "reported by provider"}</small>
                        </div>
                        <div className="feedback-summary-card">
                          <span>Completion tokens</span>
                          <strong>{formatTokenCount(usageSummary.totals.completion_tokens)}</strong>
                          <small>{usageSummary.totals.completion_tokens == null ? "not reported by provider" : "reported by provider"}</small>
                        </div>
                        <div className="feedback-summary-card">
                          <span>Total tokens</span>
                          <strong>{formatTokenCount(usageSummary.totals.total_tokens)}</strong>
                          <small>
                            {usageSummary.totals.tokens_reported_messages.toLocaleString()} of{" "}
                            {usageSummary.totals.messages.toLocaleString()} replies included token counts
                          </small>
                        </div>
                        <div className="feedback-summary-card">
                          <span>Models used</span>
                          <strong>{usageSummary.totals.models_used.toLocaleString()}</strong>
                          <small>different models used</small>
                        </div>
                      </div>

                      <div className="model-activity-chart-grid">
                        <section className="model-activity-card" aria-label="Usage by model bar chart">
                          <div className="model-activity-chart-header">
                            <span>
                              <BarChart3 size={16} />
                              <strong>Messages by model</strong>
                            </span>
                            <small>{usageSummary.by_model.length.toLocaleString()} models</small>
                          </div>
                          <div className="model-activity-bars">
                            {usageModelBarRows.map((row) => (
                              <div className="model-activity-bar-row" key={row.model_id}>
                                <div>
                                  <strong>{row.model_id}</strong>
                                  <small>
                                    {row.user_count} user{row.user_count === 1 ? "" : "s"}
                                    {row.total_tokens != null ? ` · ${formatTokenCount(row.total_tokens)} tokens` : ""}
                                  </small>
                                </div>
                                <span>{row.message_count}</span>
                                <div className="model-activity-bar-track" aria-hidden="true">
                                  <div className="model-activity-bar-fill" style={{ width: `${row.share}%` }} />
                                </div>
                              </div>
                            ))}
                          </div>
                        </section>

                        <section className="model-activity-card" aria-label="Usage trend line chart">
                          <div className="model-activity-chart-header">
                            <span>
                              <LineChart size={16} />
                              <strong>Message trend</strong>
                            </span>
                            <small>
                              {usageTrendRows.length} day{usageTrendRows.length === 1 ? "" : "s"}
                            </small>
                          </div>
                          <div className="model-activity-line-chart">
                            <svg viewBox="0 0 320 140" role="img" aria-label="Recorded usage trend by day">
                              <path className="model-activity-line-grid" d="M18 18H302M18 70H302M18 122H302" />
                              {usageTrendLinePoints ? (
                                <>
                                  <polyline className="model-activity-line" points={usageTrendLinePoints} />
                                  {usageTrendRows.map((row, index) => {
                                    const point = promptUsageTrendPoint(row.count, index, usageTrendRows);
                                    return (
                                      <circle
                                        className="model-activity-line-point"
                                        cx={point.x}
                                        cy={point.y}
                                        key={row.dateKey}
                                        r="3.5"
                                      />
                                    );
                                  })}
                                </>
                              ) : null}
                            </svg>
                            <div className="model-activity-line-labels">
                              {usageTrendRows.map((row) => (
                                <span key={row.dateKey}>
                                  <strong>{row.count}</strong>
                                  <small>{row.label}</small>
                                </span>
                              ))}
                            </div>
                          </div>
                        </section>
                      </div>

                      <section className="model-user-activity" aria-label="Usage by user">
                        <div className="model-activity-chart-header">
                          <span>
                            <Users size={16} />
                            <strong>Usage by user</strong>
                          </span>
                          <UserFilterControl
                            label="Focus usage on selected users"
                            users={usageUserOptions}
                            selectedIds={usageScope.userIds}
                            onChange={(userIds) => setUsageScope((scope) => ({ ...scope, userIds }))}
                            allLabel="Everyone"
                            tooltip="Show usage for the owners, admins, and users you pick"
                          />
                        </div>
                        <div className="model-user-activity-list scrollable-log-list usage-user-list" role="list">
                          {usageSummary.by_user.map((row) => (
                            <ActivityPersonCard
                              key={row.user_id}
                              name={row.user_name || row.user_id}
                              detail={`${formatAuditRole(row.user_role)} · ${row.model_count} model${
                                row.model_count === 1 ? "" : "s"
                              } · ${row.surfaces.join(", ")} · last active ${formatAuditTimestamp(row.last_active_at)}`}
                              count={row.message_count}
                              countLabel={row.message_count === 1 ? "message" : "messages"}
                              tokensLabel={`${formatTokenCount(row.total_tokens)} tokens`}
                              onSelect={() => setUsageScope((scope) => toggleScopeUser(scope, row.user_id))}
                              selected={usageScope.userIds.includes(row.user_id)}
                              tooltip={`Add or remove ${row.user_name || row.user_id} from the filter`}
                            />
                          ))}
                        </div>
                        <small className="usage-token-muted">
                          {usageSummary.by_user.length.toLocaleString()} user
                          {usageSummary.by_user.length === 1 ? "" : "s"} in range · select people in the filter, or click
                          a row to add or remove them.
                        </small>
                      </section>
                      {usageSummary.backfilled_record_count > 0 ? (
                        <p className="usage-token-muted">
                          {usageSummary.backfilled_record_count.toLocaleString()} older record
                          {usageSummary.backfilled_record_count === 1 ? "" : "s"} in range come from earlier chat
                          history and may include message counts only.
                        </p>
                      ) : null}
                    </>
                  )}
                </>
              )}
            </Panel>
          </div>
        </Tabs.Content>

        <Tabs.Content value="audit" className="tab-content">
          <div className="audit-console-grid">
            <Panel title="Owner Audit" subtitle="Health checks across security, user access, AI providers, API keys, connectors, and automations.">
              <AuditSummaryBoard items={auditSummary} groups={PLATFORM_AUDIT_GROUPS} />
            </Panel>

            <Panel
              title={
                <>
                  <BarChart3 size={18} /> Audit Insights
                </>
              }
              subtitle="Visual trends behind the checks above—activity by day, security alerts, most active people, busiest areas, and after-hours changes."
            >
              <AuditInsights
                events={auditTrail ?? []}
                alerts={securityAlerts ?? []}
                formatTimestamp={formatAuditTimestamp}
                formatRole={formatAuditRole}
                modelName={modelName}
                eventLimit={AUDIT_EVENT_PAGE_SIZE}
                alertLimit={AUDIT_ALERT_PAGE_SIZE}
              />
            </Panel>

            <Panel
              title="Recent Governance Activity"
              subtitle="A quick overview of current model, provider, API key, connector, and agent status."
              defaultCollapsed
            >
              {recentAuditRows.map((row) => (
                <div className="audit-row" key={row.id}>
                  <ListChecks size={17} />
                  <span>
                    <strong>{row.title}</strong>
                    <small>{row.detail}</small>
                  </span>
                  <time>{row.time}</time>
                </div>
              ))}
            </Panel>

            <RetentionPanel
              actorUserId={data.me.id}
              onPolicySaved={(saved) => { setRetentionPolicy(saved); setRetentionRefreshToken(token => token + 1); }}
              policy={retentionPolicy}
              error={retentionError}
              busy={pendingAction === "retention-policy"}
              onPolicyChange={(patch) => void saveRetentionPolicy(patch)}
            >
              <RetentionTagsView
                actorUserId={data.me.id}
                policy={retentionPolicy}
                tagged={retentionTagged}
                error={retentionError}
                busy={pendingAction === "retention-batch"}
                onRefresh={() => setRetentionRefreshToken((token) => token + 1)}
                loadThreadRecords={
                  listThreadPromptActivity
                    ? (threadId) => Promise.resolve(listThreadPromptActivity(threadId))
                    : undefined
                }
                onBatchAction={
                  platformActions?.runRetentionBatch
                    ? (action, threadIds) => runRetentionBatchAction(action, threadIds)
                    : undefined
                }
              />
            </RetentionPanel>

            <Panel
              title="User Prompt Activity"
              subtitle="Review saved prompts by person, conversation, model, and date."
              defaultCollapsed
              actions={
                <>
                  <DataExportControl
                    label={promptActivityExportLabel}
                    filenameBase={promptActivityFilename}
                    items={auditPromptActivityRows}
                    loadRows={exports.prompts}
                    getTimestamp={(item) => item.created_at_iso || item.created_at}
                    columns={PROMPT_ACTIVITY_EXPORT_COLUMNS}
                  />
                  <button
                    className="secondary-button compact"
                    type="button"
                    data-tooltip="Refresh saved prompts"
                    onClick={() => setAuditTrailRefreshToken((token) => token + 1)}
                  >
                    <RotateCcw size={14} /> Refresh monitor
                  </button>
                </>
              }
            >
              <SectionScopeFilter
                label="Prompt activity filter"
                scope={promptScope}
                onChange={setPromptScope}
                users={auditUserOptions}
                selectedCount={auditPromptActivityRows.length}
                totalCount={promptActivityRows.length}
              />
              {promptActivityError ? (
                <div className="audit-empty-state">
                  <ShieldAlert size={20} />
                  <span>
                    <strong>Couldn't load prompt activity</strong>
                    <small>{promptActivityError}</small>
                  </span>
                </div>
              ) : !listPromptActivity ? (
                <div className="audit-empty-state">
                  <MessageSquareText size={20} />
                  <span>
                    <strong>Prompt activity isn't connected</strong>
                    <small>Saved prompts will appear once this workspace connects to the server.</small>
                  </span>
                </div>
              ) : promptActivity === null ? (
                <div className="audit-empty-state">
                  <MessageSquareText size={20} />
                  <span>
                    <strong>Loading prompt activity…</strong>
                    <small>Loading saved chat prompts…</small>
                  </span>
                </div>
              ) : promptActivity.length === 0 ? (
                <div className="audit-empty-state">
                  <MessageSquareText size={20} />
                  <span>
                    <strong>No saved prompts found</strong>
                    <small>Prompts will appear here once people start chatting.</small>
                  </span>
                </div>
              ) : auditPromptActivityRows.length === 0 ? (
                <div className="audit-empty-state">
                  <MessageSquareText size={20} />
                  <span>
                    <strong>No prompts match this filter</strong>
                    <small>Try clearing or adjusting the person or date filter above.</small>
                  </span>
                </div>
              ) : (
                <PromptActivityList
                  records={auditPromptActivityRows}
                  ariaLabel="User prompt activity"
                  formatTimestamp={formatPromptRecordTimestamp}
                  extraThreadSearchText={promptSearchExtras}
                  loadThreadRecords={listThreadPromptActivity}
                />
              )}

            </Panel>

            <Panel
              title="Security Alerts"
              subtitle="Flagged prompts that may contain sensitive data (DLP) or unsafe instructions, shown with redacted excerpts for review."
              defaultCollapsed
            >
              <SectionScopeFilter
                label="Security alert filter"
                scope={securityScope}
                onChange={setSecurityScope}
                users={auditUserOptions}
                selectedCount={auditSecurityAlerts.length}
                totalCount={(securityAlerts ?? []).length}
              />
              <div className="audit-alert-summary">
                <Pill tone={unacknowledgedSecurityAlerts.length ? "warning" : "success"}>
                  {unacknowledgedSecurityAlerts.length} active
                </Pill>
                <Pill tone="neutral">{auditSecurityAlerts.filter((alert) => alert.acknowledged).length} acknowledged</Pill>
              </div>

              {securityAlertsError ? (
                <div className="audit-empty-state">
                  <ShieldAlert size={20} />
                  <span>
                    <strong>Couldn't load security alerts</strong>
                    <small>{securityAlertsError}</small>
                  </span>
                </div>
              ) : !listSecurityAlerts ? (
                <div className="audit-empty-state">
                  <ShieldAlert size={20} />
                  <span>
                    <strong>Security alerts aren't connected</strong>
                    <small>Flagged prompt alerts will appear once this workspace connects to the server.</small>
                  </span>
                </div>
              ) : securityAlerts === null ? (
                <div className="audit-empty-state">
                  <ShieldAlert size={20} />
                  <span>
                    <strong>Loading security alerts…</strong>
                    <small>Checking for flagged prompts and sensitive-data alerts…</small>
                  </span>
                </div>
              ) : securityAlerts.length === 0 ? (
                <div className="audit-empty-state">
                  <ShieldCheck size={20} />
                  <span>
                    <strong>No security alerts</strong>
                    <small>If a prompt triggers a sensitive-data or safety check, a redacted excerpt will appear here for review.</small>
                  </span>
                </div>
              ) : auditSecurityAlerts.length === 0 ? (
                <div className="audit-empty-state">
                  <ShieldCheck size={20} />
                  <span>
                    <strong>No security alerts match this filter</strong>
                    <small>Try clearing or adjusting the person or date filter above.</small>
                  </span>
                </div>
              ) : (
                <div className="security-alert-list scrollable-log-list" role="list" aria-label="Security alerts">
                  {auditSecurityAlerts.map((alert) => {
                    const actionKey = `security-alert:${alert.id}`;
                    return (
                      <div className={`security-alert-row${alert.acknowledged ? " is-acknowledged" : ""}`} role="listitem" key={alert.id}>
                        {alert.acknowledged ? <ShieldCheck size={17} /> : <ShieldAlert size={17} />}
                        <span>
                          <strong>{alert.rule_label}</strong>
                          <small>
                            {alert.user_name || alert.user_id} · {flaggedIn(alert)} · {formatSecurityAlertTimestamp(alert.created_at)}
                          </small>
                          <p>{alert.snippet || "No excerpt available."}</p>
                        </span>
                        <div className="security-alert-actions">
                          <Pill tone={alert.acknowledged ? "neutral" : securityAlertPillTone(alert)}>
                            {alert.acknowledged ? "Acknowledged" : alert.severity}
                          </Pill>
                          <button
                            className="secondary-button compact"
                            type="button"
                            disabled={!platformActions?.acknowledgeSecurityAlert || pendingAction === actionKey}
                            onClick={() => setSecurityAlertAcknowledged(alert, !alert.acknowledged)}
                          >
                            {alert.acknowledged ? "Reopen" : "Acknowledge"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Panel>

            <Panel
              title="Audit Trail"
              subtitle="A permanent, uneditable record of sign-ins, settings changes, and workspace activity, newest first."
              defaultCollapsed
              actions={
                <>
                  <DataExportControl
                    label="audit trail"
                    filenameBase="aperture-audit-trail"
                    items={visibleAuditTrailRows}
                    loadRows={exports.trail}
                    getTimestamp={(item) => item.created_at}
                    columns={AUDIT_TRAIL_EXPORT_COLUMNS}
                  />
                  <button
                    className="secondary-button compact"
                    type="button"
                    data-tooltip="Refresh audit events"
                    onClick={() => setAuditTrailRefreshToken((token) => token + 1)}
                  >
                    <RotateCcw size={14} /> Refresh
                  </button>
                </>
              }
            >
              <SectionScopeFilter
                label="Audit trail filter"
                scope={trailScope}
                onChange={setTrailScope}
                users={auditUserOptions}
                selectedCount={auditTrailRows.length}
                totalCount={(auditTrail ?? []).length}
              />
              {auditTrailError ? (
                <div className="audit-empty-state">
                  <ShieldAlert size={20} />
                  <span>
                    <strong>Couldn't load the audit trail</strong>
                    <small>{auditTrailError}</small>
                  </span>
                </div>
              ) : auditTrail === null ? (
                <div className="audit-empty-state">
                  <ListChecks size={20} />
                  <span>
                    <strong>Audit trail isn't connected</strong>
                    <small>Activity records will appear once this workspace connects to the server.</small>
                  </span>
                </div>
              ) : auditTrail.length === 0 ? (
                <div className="audit-empty-state">
                  <ListChecks size={20} />
                  <span>
                    <strong>No audit events recorded yet</strong>
                    <small>Changes to providers, models, API keys, accounts, and permissions will appear here as they happen.</small>
                  </span>
                </div>
              ) : auditTrailRows.length === 0 ? (
                <div className="audit-empty-state">
                  <ListChecks size={20} />
                  <span>
                    <strong>No audit events match this filter</strong>
                    <small>Try clearing or adjusting the person or date filter above.</small>
                  </span>
                </div>
              ) : (
                <>
                  <div className="audit-filter-toolbar">
                    <SelectControl
                      value={auditSeverityFilter}
                      onChange={(event) => setAuditSeverityFilter(event.target.value)}
                      aria-label="Filter audit events by severity"
                      data-tooltip="Show only audit events at the selected severity"
                    >
                      <option value="all">All severities</option>
                      <option value="critical">Critical</option>
                      <option value="warning">Warning</option>
                      <option value="info">Info</option>
                    </SelectControl>
                    <SelectControl
                      value={auditNamespaceFilter}
                      onChange={(event) => setAuditNamespaceFilter(event.target.value)}
                      aria-label="Filter audit events by category"
                      data-tooltip="Show only audit events from the selected action category"
                    >
                      <option value="all">All categories</option>
                      {auditNamespaceOptions.map((namespace) => (
                        <option key={namespace} value={namespace}>
                          {namespace}
                        </option>
                      ))}
                    </SelectControl>
                    <input
                      className="audit-search-input"
                      type="search"
                      value={auditSearchQuery}
                      onChange={(event) => setAuditSearchQuery(event.target.value)}
                      placeholder="Search actions, people, targets…"
                      aria-label="Search audit events"
                    />
                    <span className="audit-filter-count">
                      {visibleAuditTrailRows.length} of {auditTrailRows.length} events
                    </span>
                  </div>
                  {visibleAuditTrailRows.length === 0 ? (
                    <div className="audit-empty-state">
                      <ListChecks size={20} />
                      <span>
                        <strong>No audit events match these filters</strong>
                        <small>Clear the severity, category, or search filters to see more events.</small>
                      </span>
                    </div>
                  ) : (
                    <div className="audit-trail-list scrollable-log-list" role="list" aria-label="Audit events">
                      {visibleAuditTrailRows.map((event) => {
                        const severity = auditEventSeverity(event);
                        return (
                          <div className="audit-row audit-event-row" role="listitem" key={event.id}>
                            <ListChecks size={17} />
                            <span>
                              <strong>{event.action_type || event.action}</strong>
                              <small>
                                {event.actor_name} ({formatAuditRole(event.actor_role)}) · {event.target_type}:{" "}
                                {event.target_name || event.target}
                                {event.detail ? ` · ${event.detail}` : ""}
                              </small>
                            </span>
                            <span
                              className="audit-severity-pill"
                              data-tooltip={event.severity_reason || "Routine workspace activity"}
                            >
                              <Pill tone={auditSeverityPillTone(severity)}>{severity}</Pill>
                            </span>
                            <time dateTime={event.created_at}>{formatAuditTimestamp(event.created_at)}</time>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </Panel>

          </div>
        </Tabs.Content>

        {supportApi && (
          <Tabs.Content value="reports" className="tab-content">
            <SupportTicketsConsole variant="owner" api={supportApi} />
          </Tabs.Content>
        )}

        <Tabs.Content value="alerts" className="tab-content">
          <AlertsConsole variant="owner" api={alertsApi} actorOptions={alertActorOptions} />
        </Tabs.Content>
      </Tabs.Root>
      {confirmDialog}

      {revealedKeyDialog && (
        <div
          className="modal-backdrop key-reveal-backdrop"
          role="presentation"
          onClick={() => setRevealedKeyDialog(null)}
        >
          <section
            ref={revealedKeyRef}
            tabIndex={-1}
            className="modal key-reveal-popout"
            role="dialog"
            aria-modal="true"
            aria-label={`${revealedKeyDialog.key.name} revealed key`}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="key-reveal-header">
              <div>
                <span className="modal-kicker">API key</span>
                <h2>{revealedKeyDialog.key.name}</h2>
                <p>
                  {revealedKeyDialog.key.provider_name} - {revealedKeyDialog.key.environment}
                </p>
              </div>
              <button
                className="icon-button"
                type="button"
                aria-label="Close revealed key"
                data-tooltip="Close and hide this key"
                onClick={() => setRevealedKeyDialog(null)}
              >
                <X size={17} />
              </button>
            </div>

            <div className="key-reveal-value" aria-label={`${revealedKeyDialog.key.name} revealed key value`}>
              {revealedKeyDialog.secretValue}
            </div>

            <div className="key-reveal-actions">
              <button
                className="primary-button"
                type="button"
                aria-label={`Copy ${revealedKeyDialog.key.name} key`}
                data-tooltip={`Copy ${revealedKeyDialog.key.name} to your clipboard`}
                onClick={copyRevealedKey}
              >
                <Copy size={15} /> {copyStatus === "copied" ? "Copied" : "Copy key"}
              </button>
              <button
                className="secondary-button"
                type="button"
                data-tooltip="Hide this key and close"
                onClick={() => setRevealedKeyDialog(null)}
              >
                Done
              </button>
            </div>
            {copyStatus === "failed" && (
              <p className="key-reveal-help">Clipboard access is unavailable. Select the key text to copy it manually.</p>
            )}
          </section>
        </div>
      )}
      {showDocumentation && (
        <LazyChunkBoundary label="The owner documentation">
          <Suspense fallback={<OwnerDocumentationLoadingModal onClose={() => setShowDocumentation(false)} />}>
            <OwnerDocumentationModal
              onClose={() => setShowDocumentation(false)}
              onOpenAdminDocumentation={onOpenAdminDocumentation}
              onOpenUserHelp={onOpenUserHelp}
            />
          </Suspense>
        </LazyChunkBoundary>
      )}
      {passwordTarget && (
        <PasswordResetDialog
          userName={passwordTarget.display_name}
          onClose={() => setPasswordTarget(null)}
          onSubmit={async (password, temporary) => {
            const resetUserPassword = platformActions?.resetUserPassword;
            if (!resetUserPassword) {
              throw new Error("Password resets aren't available because the server isn't connected.");
            }
            await resetUserPassword(passwordTarget.id, { password, temporary });
            setActionStatus({
              tone: "success",
              message: `Set a ${temporary ? "temporary " : "new "}password for ${passwordTarget.display_name}.`,
            });
          }}
        />
      )}
    </div>
  );
}

function OwnerDocumentationLoadingModal({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLElement>(null);
  useModalFocus(dialogRef, true, onClose);
  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <section
        ref={dialogRef}
        tabIndex={-1}
        className="modal owner-doc-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="owner-doc-loading-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <span className="modal-icon">
            <BookOpen size={22} />
          </span>
          <div>
            <h2 id="owner-doc-loading-title">Loading documentation videos</h2>
            <p>Preparing the owner training player.</p>
          </div>
        </div>
      </section>
    </div>
  );
}

function RoleBoundaryPanel({
  data,
  userDraft,
  setUserDraft,
  pendingAction,
  onCreateUser,
  onUpdateUserRole,
  onRemoveUser,
  onResetPassword,
}: {
  data: BootstrapData;
  userDraft: OwnerUserDraftState;
  setUserDraft: (updater: (current: OwnerUserDraftState) => OwnerUserDraftState) => void;
  pendingAction: string | null;
  onCreateUser: () => void;
  onUpdateUserRole: (user: PlatformUser, role: OwnerUserDraftState["role"]) => void;
  onRemoveUser: (user: PlatformUser) => void;
  onResetPassword: (user: PlatformUser) => void;
}) {
  const ownerManagedRoleOptions: Array<{ value: OwnerUserDraftState["role"]; label: string }> = [
    { value: "USER", label: "User" },
    { value: "TENANT_ADMIN", label: "Admin" },
    { value: "PLATFORM_OWNER", label: "Platform owner" },
  ];
  const managedUsers = data.users.filter((user) => user.role === "PLATFORM_OWNER" || user.role === "TENANT_ADMIN" || user.role === "USER");
  const activeOwnerCount = managedUsers.filter((user) => user.role === "PLATFORM_OWNER" && user.active).length;
  const activeAdminCount = managedUsers.filter((user) => user.role === "TENANT_ADMIN" && user.active).length;

  return (
    <Panel
      className="owner-control-panel"
      title={<><Shield size={18} /> Role Boundary</>}
      subtitle="Add accounts and assign owner, admin, or user roles. Whether tenant admins can add other admins is controlled under Policy Controls."
      defaultCollapsed
    >
      <div className="owner-section owner-section-connected">
          <div className="inline-form owner-management-form">
            <label>
              Display name
              <input
                value={userDraft.display_name}
                onChange={(event) => setUserDraft((state) => ({ ...state, display_name: event.target.value }))}
                placeholder="New account name"
              />
            </label>
            <label>
              Email
              <input
                type="email"
                value={userDraft.email}
                onChange={(event) => setUserDraft((state) => ({ ...state, email: event.target.value }))}
                placeholder="name@company.com"
              />
            </label>
            <label>
              Role
              <SelectControl
                value={userDraft.role}
                onChange={(event) => setUserDraft((state) => ({ ...state, role: event.target.value as OwnerUserDraftState["role"] }))}
              >
                {ownerManagedRoleOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </SelectControl>
            </label>
            <button
              className="primary-button form-submit-button"
              type="button"
              data-tooltip="Create this account with the selected role"
              onClick={onCreateUser}
              disabled={!userDraft.display_name.trim() || !userDraft.email.trim() || pendingAction === "owner-user:create"}
            >
              <UserPlus size={15} /> {pendingAction === "owner-user:create" ? "Creating..." : "Create account"}
            </button>
          </div>
          <div className="owner-user-list">
            {managedUsers.map((user) => {
              // Owners are also admins, so the last tenant admin is removable
              // while any active owner remains — only the owner floor holds.
              // Deleting an already-inactive admin never lowers the active count.
              const lastAdministrator =
                user.role === "TENANT_ADMIN" && user.active && activeAdminCount <= 1 && activeOwnerCount === 0;
              const roleChangeDisabled =
                !user.active ||
                pendingAction === `owner-user:${user.id}:role` ||
                (user.role === "PLATFORM_OWNER" && activeOwnerCount <= 1) ||
                lastAdministrator;
              const isCurrentUser = user.id === data.me.id;
              const removeDisabled =
                pendingAction === `owner-user:${user.id}:remove` ||
                isCurrentUser ||
                (user.role === "PLATFORM_OWNER" && (!user.active || activeOwnerCount <= 1)) ||
                lastAdministrator;
              const removeTitle = isCurrentUser
                ? "You can't remove your own account. Ask another platform owner instead."
                : user.role === "PLATFORM_OWNER"
                  ? !user.active
                    ? "Platform owner accounts can't be deleted, and this one is already deactivated"
                    : activeOwnerCount <= 1
                      ? "At least one active platform owner is required, so this account can't be deactivated"
                      : `Deactivate ${user.display_name}'s account`
                  : lastAdministrator
                    ? "At least one active administrator is required, so this account can't be removed"
                    : `Delete ${user.display_name}'s account`;
              const ownerHasLocalPassword = user.role === "PLATFORM_OWNER" && user.auth_method === "local";
              const passwordDisabled = !user.active || isCurrentUser || ownerHasLocalPassword;
              const passwordTooltip = !user.active
                ? "Reactivate the account before setting its password"
                : isCurrentUser
                  ? "Change your own password from the account panel"
                  : ownerHasLocalPassword
                    ? "This owner already has a password and can change it from their account settings"
                    : user.role === "PLATFORM_OWNER"
                      ? `Set the first temporary password for ${user.display_name}`
                      : `Set a new or temporary password for ${user.display_name}`;
              return (
                <div
                  className="owner-user-row"
                  key={user.id}
                  data-tooltip={userIdentityTooltip(user)}
                >
                  <UserAvatar user={user} className="mini-avatar" />
                  <span
                    className="owner-user-identity"
                    tabIndex={0}
                    data-tooltip={userIdentityTooltip(user)}
                  >
                    <strong>{user.display_name}</strong>
                    <small>{user.email}</small>
                    {user.firm_name && <small>{user.firm_name}</small>}
                  </span>
                  <SelectControl
                    aria-label={`Role for ${user.display_name}`}
                    value={user.role}
                    disabled={roleChangeDisabled}
                    onChange={(event) => onUpdateUserRole(user, event.target.value as OwnerUserDraftState["role"])}
                  >
                    {ownerManagedRoleOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </SelectControl>
                  <button
                    className="secondary-button"
                    type="button"
                    aria-label={`Set a password for ${user.display_name}`}
                    disabled={passwordDisabled}
                    data-tooltip={passwordTooltip}
                    onClick={() => onResetPassword(user)}
                  >
                    <KeyRound size={14} />
                  </button>
                  <button
                    className="secondary-button danger-lite-button"
                    type="button"
                    aria-label={`Remove ${user.display_name}`}
                    disabled={removeDisabled}
                    onClick={() => onRemoveUser(user)}
                    data-tooltip={removeTitle}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      <div className="policy-callout">
        <Lock size={15} />
        <span>
          <strong>Separation of duties.</strong> Only platform owners can manage provider API keys, owner accounts, admin permissions, platform branding, and organization-wide policies.
        </span>
      </div>
    </Panel>
  );
}

const SSO_ISSUER_PRESETS: Array<{ label: string; issuer: string; hint: string }> = [
  {
    label: "Microsoft Entra ID",
    issuer: "https://login.microsoftonline.com/{tenant-id}/v2.0",
    hint: "Fill in the Microsoft Entra ID issuer URL, then replace {tenant-id} with your directory (tenant) ID",
  },
  {
    label: "Google Workspace",
    issuer: "https://accounts.google.com",
    hint: "Fill in the Google Workspace issuer URL, then add the redirect URI below in Google Cloud Console",
  },
  {
    label: "Okta",
    issuer: "https://{your-org}.okta.com",
    hint: "Fill in the Okta issuer URL, then replace {your-org} with your Okta subdomain",
  },
];

/** Owner Single Sign-On wording that differs by protocol. */
const OWNER_SSO_COPY = {
  OIDC: {
    testable: true,
    redirectLabel: "Redirect URI to register with your identity provider",
    groupClaimHint:
      'The field name in your identity provider\'s sign-in token that lists a person\'s groups (usually "groups"). Map those values to workspace groups in the Admin console\'s SSO tab.',
    testTooltip: "Connect to your identity provider to verify your Issuer URL and signing keys",
    securityNote: (brandName: string) =>
      `Your client secret is stored encrypted on the server and never sent back to the browser. When people sign in, they authenticate with your identity provider, and ${brandName} verifies their signed token before starting a session.`,
  },
  WORKOS: {
    testable: true,
    redirectLabel: "Redirect URI to add under Redirects in the WorkOS dashboard",
    groupClaimHint:
      'Use "roles" to sync WorkOS roles with workspace groups in the Admin console\'s SSO tab. Group membership updates automatically on each sign-in.',
    testTooltip: "Verify your saved WorkOS API key, Client ID, and organization",
    securityNote: (brandName: string) =>
      `Your WorkOS API key is stored encrypted on the server and never sent back to the browser. When people sign in through WorkOS, ${brandName} verifies their sign-in with WorkOS before starting a session.`,
  },
  OTHER: {
    testable: false,
    redirectLabel: "",
    groupClaimHint:
      'The field name in your identity provider\'s sign-in token that lists a person\'s groups (usually "groups"). Map those values to workspace groups in the Admin console\'s SSO tab.',
    testTooltip: "Choose OIDC or WorkOS AuthKit to test the live connection",
    securityNote: (brandName: string) =>
      `Your client secret is stored encrypted on the server and never sent back to the browser. When people sign in, they authenticate with your identity provider, and ${brandName} verifies their signed token before starting a session.`,
  },
} as const;

function ownerSsoCopy(protocol: SsoConfig["protocol"]) {
  if (protocol === "WORKOS" || protocol === "OIDC") return OWNER_SSO_COPY[protocol];
  return OWNER_SSO_COPY.OTHER;
}

/** WorkOS's "Initiate login URI" names the saved configuration, so it only
 * exists once a WorkOS baseline has been saved. */
function workosInitiateLoginUri(protocol: SsoConfig["protocol"], savedWorkosConfigId?: string | null): string | null {
  return protocol === "WORKOS" && savedWorkosConfigId ? ssoInitiateLoginUri(savedWorkosConfigId) : null;
}

/** Provider, issuer, and naming for a saved owner baseline. WorkOS has one
 * fixed API host, so it stores no issuer. */
function ownerSsoIdentity(draft: OwnerSsoDraftState, currentConfig: SsoConfig | undefined) {
  const displayName = draft.name.trim() || currentConfig?.name || "";
  if (draft.protocol === "WORKOS") {
    return {
      provider: "workos",
      issuerUrl: "",
      settings: { display_name: displayName, workos_organization_id: draft.workosOrganizationId.trim() },
    };
  }
  return {
    provider: providerSlugFromName(displayName || "OIDC"),
    issuerUrl: draft.issuer.trim() || currentConfig?.issuer || "",
    settings: { display_name: displayName },
  };
}

/** The draft after a protocol change. Switching to WorkOS replaces defaults
 * that only describe OIDC providers; every other change keeps the draft. */
function withOwnerSsoProtocol(state: OwnerSsoDraftState, protocol: SsoConfig["protocol"]): OwnerSsoDraftState {
  if (protocol !== "WORKOS" || state.protocol === "WORKOS") return { ...state, protocol };
  return { ...state, protocol, ...workosDraftDefaults(state) };
}

function workosDraftDefaults(state: OwnerSsoDraftState): Partial<OwnerSsoDraftState> {
  const presetName = !state.name.trim() || SSO_ISSUER_PRESETS.some((preset) => preset.label === state.name);
  return {
    // A preset name would mislabel the WorkOS sign-in button.
    name: presetName ? "WorkOS" : state.name,
    // WorkOS role slugs are the values its configurations map to groups.
    groupClaim: state.groupClaim === "groups" ? "roles" : state.groupClaim,
    // The Microsoft defaults describe Entra, not WorkOS: WorkOS sets its own
    // MFA in its dashboard, so nothing is claimed here by default.
    mfaProvider: state.mfaProvider === "Microsoft Authenticator" ? "Identity provider" : state.mfaProvider,
    mfaMethods: state.mfaMethods === "Microsoft Authenticator, Duo Mobile" ? "" : state.mfaMethods,
  };
}

type OwnerSsoFieldsProps = {
  ssoDraft: OwnerSsoDraftState;
  setSsoDraft: (updater: (current: OwnerSsoDraftState) => OwnerSsoDraftState) => void;
};

/** Issuer, client ID, and client secret: OIDC, and the stored SAML/SCIM records. */
function OwnerOidcCredentialFields({ ssoDraft, setSsoDraft }: OwnerSsoFieldsProps) {
  return (
    <>
      <label className="wide-field">
        Issuer URL
        <input
          value={ssoDraft.issuer}
          onChange={(event) => setSsoDraft((state) => ({ ...state, issuer: event.target.value }))}
          placeholder="https://login.microsoftonline.com/{tenant-id}/v2.0"
        />
        <small className="field-hint">
          We automatically read OpenID configuration from {"{issuer}"}/.well-known/openid-configuration.
        </small>
      </label>
      <label>
        Client ID
        <input
          value={ssoDraft.clientId}
          onChange={(event) => setSsoDraft((state) => ({ ...state, clientId: event.target.value }))}
        />
      </label>
      <label>
        {`Client secret ${ssoDraft.protocol === "SCIM" ? "/ SCIM token" : ""}`}
        <input
          type="password"
          value={ssoDraft.clientSecret}
          onChange={(event) => setSsoDraft((state) => ({ ...state, clientSecret: event.target.value }))}
          placeholder="Stored encrypted on the server"
        />
      </label>
    </>
  );
}

/** WorkOS needs no issuer: the client ID, API key, and an optional organization. */
function OwnerWorkosCredentialFields({ ssoDraft, setSsoDraft }: OwnerSsoFieldsProps) {
  return (
    <>
      <p className="muted-note wide-field">
        Connect your own WorkOS account to handle sign-in using your organization&apos;s SSO and any other login
        methods enabled in WorkOS. Copy the Client ID and API key from API Keys in your WorkOS dashboard.
      </p>
      <label>
        WorkOS client ID
        <input
          value={ssoDraft.clientId}
          placeholder="client_..."
          onChange={(event) => setSsoDraft((state) => ({ ...state, clientId: event.target.value }))}
        />
      </label>
      <label>
        WorkOS API key
        <input
          type="password"
          value={ssoDraft.clientSecret}
          onChange={(event) => setSsoDraft((state) => ({ ...state, clientSecret: event.target.value }))}
          placeholder="sk_... (stored encrypted)"
        />
      </label>
      <label className="wide-field">
        WorkOS organization ID
        <input
          value={ssoDraft.workosOrganizationId}
          onChange={(event) => setSsoDraft((state) => ({ ...state, workosOrganizationId: event.target.value }))}
          placeholder="org_... (optional)"
        />
        <small className="field-hint">
          Optional. Sends everyone straight to this organization&apos;s sign-in. Leave blank to let WorkOS find
          the organization from each email.
        </small>
      </label>
    </>
  );
}

/** The redirect URI and, for a saved WorkOS baseline, its Initiate login URI. */
function OwnerSsoRedirectUris({
  redirectLabel,
  initiateLoginUri,
}: {
  redirectLabel: string;
  initiateLoginUri: string | null;
}) {
  const redirectUri = ssoRedirectUri();
  const [copied, setCopied] = useState<"redirect" | "initiate" | null>(null);
  const copyUri = (kind: "redirect" | "initiate", value: string) => {
    void navigator.clipboard?.writeText(value).then(() => {
      setCopied(kind);
      window.setTimeout(() => setCopied(null), 2000);
    });
  };
  return (
    <>
      <div className="sso-redirect-uri wide-field">
        <span className="sso-redirect-label">{redirectLabel}</span>
        <span className="sso-redirect-value">
          <code>{redirectUri}</code>
          <button
            type="button"
            className="icon-button"
            onClick={() => copyUri("redirect", redirectUri)}
            aria-label="Copy redirect URI"
            data-tooltip="Copy this redirect URI to register with your identity provider"
          >
            <Copy size={14} /> {copied === "redirect" ? "Copied" : "Copy"}
          </button>
        </span>
      </div>
      {initiateLoginUri && (
        <div className="sso-redirect-uri wide-field">
          <span className="sso-redirect-label">Initiate login URI (add under Redirects in WorkOS)</span>
          <span className="sso-redirect-value">
            <code>{initiateLoginUri}</code>
            <button
              type="button"
              className="icon-button"
              onClick={() => copyUri("initiate", initiateLoginUri)}
              aria-label="Copy initiate login URI"
              data-tooltip="Copy the address WorkOS uses to start a sign-in from this workspace"
            >
              <Copy size={14} /> {copied === "initiate" ? "Copied" : "Copy"}
            </button>
          </span>
        </div>
      )}
    </>
  );
}

function SsoRequirementsPanel({
  ssoDraft,
  setSsoDraft,
  onSaveSso,
  onTestSso,
  testResult,
  testing,
  brandName,
  savedWorkosConfigId,
}: {
  ssoDraft: OwnerSsoDraftState;
  setSsoDraft: (updater: (current: OwnerSsoDraftState) => OwnerSsoDraftState) => void;
  onSaveSso: () => void;
  onTestSso: () => void;
  testResult: SsoTestResult | null;
  testing: boolean;
  brandName: string;
  /** Id of the saved configuration when it is a WorkOS one. */
  savedWorkosConfigId?: string | null;
}) {
  const qrValidation = validateEnrollmentQrValue(ssoDraft.qrEnrollmentUri);
  const isOidc = ssoDraft.protocol === "OIDC";
  const isWorkos = ssoDraft.protocol === "WORKOS";
  const copy = ownerSsoCopy(ssoDraft.protocol);
  const changeProtocol = (protocol: SsoConfig["protocol"]) =>
    setSsoDraft((state) => withOwnerSsoProtocol(state, protocol));

  return (
    <Panel
      className="sso-requirements-panel"
      title={<><Mail size={18} /> Single Sign-On</>}
      subtitle="Let people sign in with your company identity provider using OIDC or WorkOS AuthKit."
      defaultCollapsed
    >
      <div className="owner-section owner-section-connected">
        <div className="owner-form-grid sso-readiness-grid">
          <label>
            Provider name
            <input value={ssoDraft.name} onChange={(event) => setSsoDraft((state) => ({ ...state, name: event.target.value }))} />
          </label>
          <label>
            Protocol
            <SelectControl
              value={ssoDraft.protocol}
              onChange={(event) => changeProtocol(event.target.value as SsoConfig["protocol"])}
            >
              <option value="OIDC">OIDC (OpenID Connect)</option>
              <option value="WORKOS">WorkOS AuthKit (your WorkOS account)</option>
              {/* SAML stays visible so a stored SAML config remains honest and
                  readable, but it cannot be chosen: the runtime does not
                  implement SAML login (auth options report it as deferred). */}
              <option value="SAML" disabled>
                SAML (coming soon — not yet available for sign-in)
              </option>
              <option value="SCIM">SCIM (Directory sync)</option>
            </SelectControl>
            {ssoDraft.protocol === "SAML" && (
              <Pill tone="warning" icon={<ShieldAlert size={12} />}>
                Not yet available for live sign-in
              </Pill>
            )}
          </label>

          {isOidc && (
            <div className="sso-issuer-presets wide-field" role="group" aria-label="Issuer presets">
              {SSO_ISSUER_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  className="chip-button"
                  data-tooltip={preset.hint}
                  onClick={() =>
                    setSsoDraft((state) => ({ ...state, name: preset.label, issuer: preset.issuer }))
                  }
                >
                  {preset.label}
                </button>
              ))}
            </div>
          )}

          {isWorkos ? (
            <OwnerWorkosCredentialFields ssoDraft={ssoDraft} setSsoDraft={setSsoDraft} />
          ) : (
            <OwnerOidcCredentialFields ssoDraft={ssoDraft} setSsoDraft={setSsoDraft} />
          )}

          {isOidc || isWorkos ? (
            <OwnerSsoRedirectUris
              redirectLabel={copy.redirectLabel}
              initiateLoginUri={workosInitiateLoginUri(ssoDraft.protocol, savedWorkosConfigId)}
            />
          ) : (
            <label>
              Redirect URI / ACS URL
              <input
                value={ssoDraft.redirectUrl}
                onChange={(event) => setSsoDraft((state) => ({ ...state, redirectUrl: event.target.value }))}
                placeholder="https://.../auth/callback"
              />
            </label>
          )}

          {!isOidc && !isWorkos && (
            <>
              <label>
                Entity ID / audience
                <input
                  value={ssoDraft.entityId}
                  onChange={(event) => setSsoDraft((state) => ({ ...state, entityId: event.target.value }))}
                  placeholder="api://aperture-chat"
                />
              </label>
              <label>
                SAML login URL
                <input
                  value={ssoDraft.samlLoginUrl}
                  onChange={(event) => setSsoDraft((state) => ({ ...state, samlLoginUrl: event.target.value }))}
                  placeholder="https://login.microsoftonline.com/.../saml2"
                />
              </label>
              <label>
                SAML logout URL
                <input
                  value={ssoDraft.samlLogoutUrl}
                  onChange={(event) => setSsoDraft((state) => ({ ...state, samlLogoutUrl: event.target.value }))}
                  placeholder="https://login.microsoftonline.com/.../saml2"
                />
              </label>
              <label className="wide-field">
                SAML signing certificate
                <textarea
                  value={ssoDraft.samlCertificate}
                  onChange={(event) => setSsoDraft((state) => ({ ...state, samlCertificate: event.target.value }))}
                  placeholder="Paste the Base64 or PEM signing certificate from the identity provider."
                />
              </label>
              <p className="muted-note wide-field">
                <ShieldAlert size={14} /> SAML settings can be saved here for future support, but live sign-in currently
                requires OIDC or WorkOS. Microsoft Entra ID, Okta, and Google Workspace all support OIDC.
              </p>
              <label>
                SCIM base URL
                <input
                  value={ssoDraft.scimBaseUrl}
                  onChange={(event) => setSsoDraft((state) => ({ ...state, scimBaseUrl: event.target.value }))}
                  placeholder="https://.../scim/v2"
                />
              </label>
              <label>
                Duo API hostname
                <input
                  value={ssoDraft.duoApiHostname}
                  onChange={(event) => setSsoDraft((state) => ({ ...state, duoApiHostname: event.target.value }))}
                  placeholder="api-xxxxxxxx.duosecurity.com"
                />
              </label>
            </>
          )}

          <label className="wide-field">
            Allowed email domains
            <input
              value={ssoDraft.domains}
              onChange={(event) => setSsoDraft((state) => ({ ...state, domains: event.target.value }))}
              placeholder="example.com, example.co.uk"
            />
            <small className="field-hint">
              Only people with email addresses on these domains can sign in with SSO. Separate multiple domains with commas.
            </small>
          </label>
          <label>
            Group claim
            <input value={ssoDraft.groupClaim} onChange={(event) => setSsoDraft((state) => ({ ...state, groupClaim: event.target.value }))} />
            <small className="field-hint">{copy.groupClaimHint}</small>
          </label>
          <label>
            Authenticator app
            <SelectControl
              value={ssoDraft.mfaProvider}
              onChange={(event) => setSsoDraft((state) => ({ ...state, mfaProvider: event.target.value }))}
            >
              <option value="Microsoft Authenticator">Microsoft Authenticator</option>
              <option value="Duo Mobile">Duo Mobile</option>
              <option value="Identity provider">Identity provider</option>
            </SelectControl>
          </label>
          <label>
            MFA methods enforced by provider
            <input
              value={ssoDraft.mfaMethods}
              onChange={(event) => setSsoDraft((state) => ({ ...state, mfaMethods: event.target.value }))}
              placeholder="Microsoft Authenticator, Duo Mobile"
            />
          </label>
          <label className="wide-field">
            QR enrollment URI
            <input
              value={ssoDraft.qrEnrollmentUri}
              onChange={(event) => setSsoDraft((state) => ({ ...state, qrEnrollmentUri: event.target.value }))}
              placeholder="otpauth://... or https://idp.example.com/mfa/enroll"
            />
          </label>
          <div className="sso-qr-panel wide-field">
            <span>
              <QrCode size={17} />
              <span>
                <strong>Authenticator enrollment QR</strong>
                <small>Paste a TOTP link or enrollment URL from your identity provider so users can scan it with Duo or Microsoft Authenticator.</small>
              </span>
            </span>
            {qrValidation.valid ? (
              <QRCodeSVG className="sso-qr-code" value={qrValidation.value} size={118} level="M" includeMargin />
            ) : (
              <div className="sso-qr-empty">{qrValidation.message}</div>
            )}
          </div>
          <div className="permission-row owner-toggle-row">
            <span>
              Create accounts automatically on first sign-in (JIT)
              <small>People signing in from an allowed email domain automatically get a standard User account.</small>
            </span>
            <Toggle
              checked={ssoDraft.jitProvisioning}
              label="Provision new users on first sign-in"
              tooltip={
                ssoDraft.jitProvisioning
                  ? "Stop creating accounts automatically on first SSO sign-in"
                  : "Create accounts automatically when allowed users first sign in"
              }
              onChange={(next) => setSsoDraft((state) => ({ ...state, jitProvisioning: next }))}
            />
          </div>
          <div className="permission-row owner-toggle-row">
            <span>
              Require the platform authenticator after SSO
              <small>
                When off, your identity provider&apos;s own MFA (such as Conditional Access) is enough.
                Turn on to require a second code from Aperture Chat&apos;s built-in authenticator.
              </small>
            </span>
            <Toggle
              checked={ssoDraft.requirePlatformMfa}
              label="Require the platform authenticator after SSO"
              tooltip={
                ssoDraft.requirePlatformMfa
                  ? "Rely on your identity provider's MFA instead of asking for a second code"
                  : "Require Aperture Chat's built-in authenticator in addition to your identity provider's MFA"
              }
              onChange={(next) => setSsoDraft((state) => ({ ...state, requirePlatformMfa: next }))}
            />
          </div>
          <div className="permission-row owner-toggle-row">
            <span>
              Enforce SSO for these domains
              <small>Require SSO and turn off password sign-in for people on the allowed domains. Test SSO first.</small>
            </span>
            <Toggle
              checked={ssoDraft.enforced}
              label="Enforce SSO for these domains"
              tooltip={
                ssoDraft.enforced
                  ? "Allow password sign-in again for the allowed domains"
                  : "Turn off password sign-in so people on allowed domains must use SSO"
              }
              onChange={(next) => setSsoDraft((state) => ({ ...state, enforced: next }))}
            />
          </div>

          <div className="sso-action-row wide-field">
            <button
              className="secondary-button form-submit-button"
              type="button"
              data-tooltip="Save these SSO settings"
              onClick={onSaveSso}
            >
              <Save size={15} /> Save SSO
            </button>
            <button
              className="secondary-button form-submit-button"
              type="button"
              onClick={onTestSso}
              disabled={testing || !copy.testable}
              data-tooltip={copy.testTooltip}
            >
              <DatabaseZap size={15} /> {testing ? "Testing…" : "Test connection"}
            </button>
          </div>

          {testResult && (
            <div
              className={`sso-test-result wide-field sso-test-${testResult.status}`}
              role="status"
            >
              <span className="sso-test-headline">
                {testResult.status === "ok" ? <ShieldCheck size={15} /> : <ShieldAlert size={15} />}
                {testResult.message}
              </span>
              {testResult.checks?.map((check) => (
                <span key={check.name} className={`sso-test-check sso-test-check-${check.status}`}>
                  <strong>{check.name}:</strong> {check.detail}
                </span>
              ))}
            </div>
          )}

          <p className="muted-note wide-field">{copy.securityNote(brandName)}</p>
        </div>
      </div>
    </Panel>
  );
}

function BrandingColorField({
  label,
  value,
  fallback,
  onChange,
}: {
  label: string;
  value: string;
  fallback: string;
  onChange: (next: string) => void;
}) {
  const trimmed = value.trim();
  const pickerValue = HEX_COLOR_INPUT_RE.test(trimmed) ? trimmed : fallback;
  return (
    <label>
      {label}
      <span className="branding-color-field">
        <input
          type="color"
          aria-label={`${label} picker`}
          value={pickerValue}
          onChange={(event) => onChange(event.target.value)}
        />
        <input
          aria-label={label}
          value={value}
          placeholder={fallback}
          maxLength={7}
          onChange={(event) => onChange(event.target.value)}
        />
      </span>
    </label>
  );
}

type BrandingImageSize = { src: string; width: number; height: number };

/** The draft branding exactly as the shell will render it: the logo on the
 * light and dark sidebars, and the icon in a browser tab and compact rail. */
function BrandingLivePreview({ draft }: { draft: BrandingDraftState }) {
  const brand: BrandAssets = draft;
  const iconSources = compactBrandSources(brand);
  const gradientStart = normalizeHexColor(draft.gradient_start);
  const gradientEnd = normalizeHexColor(draft.gradient_end);
  const darkRailStyle =
    gradientStart && gradientEnd
      ? { background: `linear-gradient(165deg, ${gradientStart} 0%, ${gradientEnd} 100%)` }
      : undefined;
  const textColor = normalizeHexColor(draft.text_color);
  const lightRailStyle = textColor ? ({ "--text-strong": textColor } as CSSProperties) : undefined;
  return (
    <div className="branding-preview" role="group" aria-label="Branding preview">
      <figure className="branding-preview-tile">
        <div className="branding-preview-rail is-light" style={lightRailStyle}>
          <div className="sidebar-top">
            <Logo brand={brand} />
          </div>
        </div>
        <figcaption>Light sidebar</figcaption>
      </figure>
      <figure className="branding-preview-tile">
        <div className="branding-preview-rail sidebar-dark" style={darkRailStyle}>
          <div className="sidebar-top">
            <Logo brand={brand} />
          </div>
        </div>
        <figcaption>Dark sidebar and dark mode</figcaption>
      </figure>
      <figure className="branding-preview-tile">
        <div className="branding-preview-icons">
          <span className="branding-preview-tab">
            <BrandIcon sources={iconSources} size={16} title="Browser tab icon" />
            <span>{brandDisplayName(brand)}</span>
            <X size={12} aria-hidden />
          </span>
          <span className="branding-preview-compact sidebar-dark" style={darkRailStyle}>
            <BrandIcon sources={iconSources} size={26} title="Collapsed sidebar icon" />
          </span>
        </div>
        <figcaption>Browser tab and compact icon</figcaption>
      </figure>
    </div>
  );
}

function formatDataUrlSize(dataUrl: string): string {
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const kilobytes = Math.max(1, Math.round((base64.length * 3) / 4 / 1024));
  return `${kilobytes} KB`;
}

/** One brand image: preview, upload (button or drop), remove, and an
 * optional hosted address. Uploaded data URLs never fill the address box. */
function BrandingImageField({
  field,
  title,
  description,
  emptyNote,
  value,
  urlLabel,
  urlPlaceholder = "https://…",
  pending,
  warning,
  size,
  onSize,
  onUpload,
  onRemove,
  onUrlChange,
}: {
  field: BrandingImageField;
  title: string;
  description: string;
  emptyNote: ReactNode;
  value: string;
  urlLabel: string;
  urlPlaceholder?: string;
  pending: boolean;
  warning?: string | null;
  size: BrandingImageSize | null;
  onSize: (field: BrandingImageField, size: BrandingImageSize) => void;
  onUpload: (file: File, field: BrandingImageField) => void;
  onRemove: (field: BrandingImageField) => void;
  onUrlChange: (field: BrandingImageField, value: string) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const src = value.trim();
  const uploaded = src.startsWith("data:");
  const lowerTitle = title.toLowerCase();
  const meta = pending
    ? "Preparing…"
    : !src
      ? emptyNote
      : [uploaded ? "Uploaded" : "Linked", size ? `${size.width} × ${size.height}` : null, uploaded ? formatDataUrlSize(src) : null]
          .filter(Boolean)
          .join(" · ");
  return (
    <section
      className={`branding-image-field${dragging ? " is-dragging" : ""}`}
      aria-label={title}
      onDragOver={(event) => {
        if (pending || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        if (pending) return;
        event.preventDefault();
        setDragging(false);
        const file = event.dataTransfer.files[0];
        if (file) onUpload(file, field);
      }}
    >
      <div className="branding-image-heading">
        <strong>{title}</strong>
        <small>{description}</small>
      </div>
      <div className="branding-image-stage">
        {src ? (
          <img
            key={src}
            src={src}
            alt={`${title} preview`}
            onLoad={(event) =>
              onSize(field, { src, width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })
            }
          />
        ) : (
          <span className="branding-image-drop-hint">
            <Upload size={16} aria-hidden /> Drop an image here
          </span>
        )}
      </div>
      <small className="branding-image-meta">{meta}</small>
      {warning && <small className="branding-image-warning">{warning}</small>}
      <div className="branding-image-actions">
        <label
          className={`secondary-button branding-file-button${pending ? " is-disabled" : ""}`}
          data-tooltip={`Choose a PNG, JPEG, WebP, or SVG file for the ${lowerTitle}`}
        >
          <Upload size={15} /> {pending ? "Preparing…" : src ? "Replace" : "Upload"}
          <input
            type="file"
            aria-label={`Upload ${lowerTitle}`}
            accept={BRAND_IMAGE_ACCEPT}
            disabled={pending}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) onUpload(file, field);
            }}
          />
        </label>
        {src && (
          <button
            className="secondary-button"
            type="button"
            aria-label={`Remove ${lowerTitle}`}
            data-tooltip={`Clear the ${lowerTitle}; Apply branding to save`}
            onClick={() => onRemove(field)}
          >
            <Trash2 size={15} /> Remove
          </button>
        )}
      </div>
      <label className="branding-image-url">
        {urlLabel}
        <input
          aria-label={urlLabel}
          value={uploaded ? "" : value}
          placeholder={uploaded ? "Using the uploaded image" : urlPlaceholder}
          onChange={(event) => onUrlChange(field, event.target.value)}
        />
      </label>
    </section>
  );
}

function PlatformBrandingPanel({
  brandingDraft,
  setBrandingDraft,
  onApplyBranding,
  onResetBranding,
  onUploadImage,
  onRemoveImage,
  onImageUrlChange,
  status,
  onDismissStatus,
  saving,
  uploadsPending,
}: {
  brandingDraft: BrandingDraftState;
  setBrandingDraft: (updater: (current: BrandingDraftState) => BrandingDraftState) => void;
  onApplyBranding: () => void;
  onResetBranding: () => void;
  onUploadImage: (file: File, field: BrandingImageField) => void;
  onRemoveImage: (field: BrandingImageField) => void;
  onImageUrlChange: (field: BrandingImageField, value: string) => void;
  status: ActionStatus | null;
  onDismissStatus: () => void;
  saving: boolean;
  uploadsPending: readonly BrandingImageField[];
}) {
  const [imageSizes, setImageSizes] = useState<Partial<Record<BrandingImageField, BrandingImageSize>>>({});
  const recordImageSize = useCallback((field: BrandingImageField, size: BrandingImageSize) => {
    setImageSizes((current) => ({ ...current, [field]: size }));
  }, []);
  // A size describes the image only while that image is still the value.
  const sizeOf = (field: BrandingImageField) => {
    const size = imageSizes[field];
    return size && size.src === brandingDraft[field].trim() ? size : null;
  };
  const logoSize = sizeOf("logo_url");
  const iconSize = sizeOf("icon_url");
  const hasLogo = Boolean(brandingDraft.logo_url.trim());
  const logoIsSquare = logoSize ? isCompactBrandImage(logoSize.width, logoSize.height) : false;
  const iconIsWide = iconSize ? !isCompactBrandImage(iconSize.width, iconSize.height) : false;
  const imageFieldProps = {
    onSize: recordImageSize,
    onUpload: onUploadImage,
    onRemove: onRemoveImage,
    onUrlChange: onImageUrlChange,
  };
  return (
    <Panel
      className="platform-branding-panel"
      title={<><Palette size={18} /> Platform Branding</>}
      subtitle="Set the product name, logo, icon, and theme colors used everywhere the brand appears."
      defaultCollapsed
    >
      <div className="owner-section owner-section-connected">
        <BrandingLivePreview draft={brandingDraft} />
        <div className="owner-form-grid">
          <label>
            Platform name
            <input
              aria-label="Platform name"
              value={brandingDraft.chat_brand_name}
              maxLength={60}
              onChange={(event) => setBrandingDraft((state) => ({ ...state, chat_brand_name: event.target.value }))}
            />
            <small className="muted-note">
              Optional with a logo: leave it blank when the logo already spells the name. Browser tabs then show
              Aperture Chat.
            </small>
          </label>
          <label>
            Platform domain
            <input
              aria-label="Platform domain"
              value={brandingDraft.custom_domain}
              maxLength={253}
              onChange={(event) => setBrandingDraft((state) => ({ ...state, custom_domain: event.target.value }))}
            />
            <small className="muted-note">
              Displayed as your workspace&apos;s custom web address. Saving this field does not change DNS or SSL
              routing—configure those with your domain host.
            </small>
          </label>
          <div className="branding-image-grid wide-field">
            <BrandingImageField
              {...imageFieldProps}
              field="logo_url"
              title="Logo"
              description="Square or horizontal artwork for the sidebar, sign-in, and chat. PNG, JPEG, WebP, or SVG; transparent edges are trimmed."
              emptyNote="Not set: the Aperture Chat logo is used."
              value={brandingDraft.logo_url}
              urlLabel="Platform logo URL"
              pending={uploadsPending.includes("logo_url")}
              size={logoSize}
            />
            <BrandingImageField
              {...imageFieldProps}
              field="icon_url"
              title="Icon"
              description="A square mark for browser tabs, the collapsed sidebar, chat replies, and home-screen installs. Padded to a square automatically."
              emptyNote={hasLogo && logoIsSquare ? "Not set: your square logo is used." : "Not set: the Aperture Chat icon is used."}
              value={brandingDraft.icon_url}
              urlLabel="Browser icon URL"
              urlPlaceholder="https://…/favicon.svg"
              pending={uploadsPending.includes("icon_url")}
              warning={iconIsWide ? "Too wide for an icon, so compact spaces show the Aperture Chat icon instead." : null}
              size={iconSize}
            />
          </div>
          <div className="branding-theme-fields wide-field">
            <strong className="branding-theme-heading">Theme colors</strong>
            <small className="muted-note">
              Accent color updates buttons, toggles, links, and highlights in both light and dark modes. Sidebar
              gradient colors customize the dark sidebar—choose dark shades so white text stays easy to read. Text color
              applies in light mode.
            </small>
            <div className="branding-theme-grid">
              <BrandingColorField
                label="Accent color"
                value={brandingDraft.primary_color}
                fallback={DEFAULT_BRANDING.primary_color}
                onChange={(next) => setBrandingDraft((state) => ({ ...state, primary_color: next }))}
              />
              <BrandingColorField
                label="Sidebar gradient start"
                value={brandingDraft.gradient_start}
                fallback="#063243"
                onChange={(next) => setBrandingDraft((state) => ({ ...state, gradient_start: next }))}
              />
              <BrandingColorField
                label="Sidebar gradient end"
                value={brandingDraft.gradient_end}
                fallback="#001f2b"
                onChange={(next) => setBrandingDraft((state) => ({ ...state, gradient_end: next }))}
              />
              <BrandingColorField
                label="Interface text color"
                value={brandingDraft.text_color}
                fallback="#0c1a26"
                onChange={(next) => setBrandingDraft((state) => ({ ...state, text_color: next }))}
              />
            </div>
            <small className="muted-note">
              Leave any color field blank to use the default color.
            </small>
          </div>
          {status && (
            <div className="secure-notice dismissible-notice branding-status-notice wide-field" role="status">
              {status.tone === "warning" ? <ShieldAlert size={18} /> : <ShieldCheck size={18} />}
              <span>{status.message}</span>
              <button
                className="notice-dismiss-button"
                type="button"
                aria-label="Dismiss branding status"
                data-tooltip="Clear this branding status message"
                onClick={onDismissStatus}
              >
                <X size={15} />
              </button>
            </div>
          )}
          <div className="branding-actions wide-field">
            <button
              className="secondary-button"
              type="button"
              data-tooltip="Restore the default Aperture Chat name, logo, icon, colors, and domain"
              onClick={onResetBranding}
              disabled={saving}
            >
              <RotateCcw size={15} /> Reset defaults
            </button>
            <button
              className="primary-button"
              type="button"
              data-tooltip="Save this branding so it appears everywhere across the platform"
              onClick={onApplyBranding}
              disabled={saving || uploadsPending.length > 0}
              aria-busy={saving}
            >
              <Save size={15} /> {saving ? "Saving…" : "Apply branding"}
            </button>
          </div>
        </div>
      </div>
    </Panel>
  );
}

function TenantPolicyPanel({
  policies,
  pendingAction,
  onPolicyChange,
}: {
  policies: TenantPolicyState;
  pendingAction: string | null;
  onPolicyChange: (key: keyof TenantPolicyState, next: boolean) => void;
}) {
  return (
    <Panel
      className="tenant-policy-panel"
      title={<><Lock size={18} /> Policy Controls</>}
      subtitle="Set organization-wide rules for API access, admin permissions, sign-in, agents, and memory."
      defaultCollapsed
    >
      <div className="policy-toggle-stack">
        <div className="permission-row policy-toggle-row">
          <span>
            <strong>Only owners can create platform owners</strong>
            <small>Always enforced: only an existing platform owner can create or promote another platform owner.</small>
          </span>
          <Pill tone="success">Always on</Pill>
        </div>
        <PolicyToggleRow
          title="Downstream API access"
          detail={
            policies.downstreamApiEnabled
              ? 'Owners and tenant admins can create personal API keys to connect external tools. Standard users still need an admin to grant them "Can use API" permission.'
              : "Personal API keys are turned off for everyone. Existing keys are kept on file, but they won't work and admins can't grant new API access until this is turned back on."
          }
          checked={policies.downstreamApiEnabled}
          disabled={pendingAction === "policy:downstreamApiEnabled"}
          label="Downstream API access"
          onChange={(next) => onPolicyChange("downstreamApiEnabled", next)}
        />
        <PolicyToggleRow
          title="Tenant admins can create admins"
          detail={
            policies.tenantAdminsCanCreateAdmins
              ? "Tenant admins can add and manage other tenant admins in this organization. Creating platform owners remains owner-only."
              : "Tenant admins can only add standard users. Adding new admins or platform owners requires a platform owner."
          }
          checked={policies.tenantAdminsCanCreateAdmins}
          disabled={pendingAction === "policy:tenantAdminsCanCreateAdmins"}
          label="Tenant admins can create admins"
          onChange={(next) => onPolicyChange("tenantAdminsCanCreateAdmins", next)}
        />
        <PolicyToggleRow
          title="Require SSO for admins"
          detail={
            policies.requireSsoForAdmins
              ? "Admins must sign in through SSO—password sign-in is blocked for admin accounts."
              : "Admins can still sign in with a password if one has been set for them. Turn this on to require SSO for all admin accounts."
          }
          checked={policies.requireSsoForAdmins}
          disabled={pendingAction === "policy:requireSsoForAdmins"}
          label="Require SSO for admins"
          onChange={(next) => onPolicyChange("requireSsoForAdmins", next)}
        />
        <PolicyToggleRow
          title="Tenant admins can manage SSO mappings"
          detail={
            policies.tenantAdminsCanManageSso
              ? "Tenant admins can set up and update SSO settings and group mappings (client secrets remain encrypted)."
              : "Only platform owners can change SSO settings; tenant admins have view-only access."
          }
          checked={policies.tenantAdminsCanManageSso}
          disabled={pendingAction === "policy:tenantAdminsCanManageSso"}
          label="Tenant admins can manage SSO mappings"
          onChange={(next) => onPolicyChange("tenantAdminsCanManageSso", next)}
        />
        <PolicyToggleRow
          title="Default group for enabled models"
          detail={
            policies.defaultUserGroupEnabled
              ? "Newly enabled models are automatically shared with the Default Users group. Admins can still adjust group access for any model."
              : "Newly enabled models aren't shared with Default Users automatically. Admins must assign groups to each model."
          }
          checked={policies.defaultUserGroupEnabled}
          disabled={pendingAction === "policy:defaultUserGroupEnabled"}
          label="Default group for enabled models"
          onChange={(next) => onPolicyChange("defaultUserGroupEnabled", next)}
        />
        <PolicyToggleRow
          title="Users can build their own agents"
          detail={
            policies.usersCanCreateModels
              ? 'Users in a group with "Can build agents" permission can create private agents using enabled models. Sharing agents across the organization stays admin-only.'
              : 'Only tenant admins and platform owners can create or edit agents. Turn this on to let admins grant "Can build agents" to specific groups.'
          }
          checked={policies.usersCanCreateModels}
          disabled={pendingAction === "policy:usersCanCreateModels"}
          label="Users can build their own agents"
          onChange={(next) => onPolicyChange("usersCanCreateModels", next)}
        />
        <PolicyToggleRow
          title="Personalization memory"
          detail={
            policies.memoryEnabled
              ? "Tenant admins can turn on personalization memory for their organization. Each person's memories stay private—admins and owners can see counts and clear them, but never read their contents."
              : "Personalization memory is turned off across the platform—no personal details are saved or used in chat, and tenant admins can't enable it."
          }
          checked={policies.memoryEnabled}
          disabled={pendingAction === "policy:memoryEnabled"}
          label="Personalization memory"
          onChange={(next) => onPolicyChange("memoryEnabled", next)}
        />
        <PolicyToggleRow
          title="Users can browse the model catalog"
          detail={
            policies.usersCanBrowseModelCatalog
              ? "Users can browse every model enabled for their organization, see why a model isn't available to them, and request access from an admin. System prompts and internal notes stay hidden."
              : "Users only see models they already have access to, and can't browse unavailable models or request access."
          }
          checked={policies.usersCanBrowseModelCatalog}
          disabled={pendingAction === "policy:usersCanBrowseModelCatalog"}
          label="Users can browse the model catalog"
          onChange={(next) => onPolicyChange("usersCanBrowseModelCatalog", next)}
        />
      </div>
      <div className="policy-callout">
        <Lock size={15} />
        <span>These policies set the upper limits for your organization. Tenant admins can configure settings only within the rules enabled above.</span>
      </div>
    </Panel>
  );
}

type ElasticPanelApi = {
  updateElasticSettings?: (
    patch: ElasticExportSettingsUpdateRequest,
  ) => Promise<ElasticStatus | void> | ElasticStatus | void;
  testElasticConnection?: (
    payload: ElasticConnectionTestRequest,
  ) => Promise<ElasticConnectionTestResult | void> | ElasticConnectionTestResult | void;
  syncElastic?: (payload: { full?: boolean }) => Promise<ElasticStatus | void> | ElasticStatus | void;
};

const ELASTIC_STREAM_OPTIONS: { id: ElasticStreamId; title: string; detail: string }[] = [
  {
    id: "audit",
    title: "Audit trail",
    detail: "Sign-ins, admin and policy changes, uploads, deletions, security flags, and every other audited action.",
  },
  {
    id: "usage",
    title: "Model usage",
    detail: "One record per AI response: person, model, provider, area (chat, drafts, API), and reported token counts.",
  },
  {
    id: "chats",
    title: "Chats",
    detail:
      "Every conversation and message: who, when, which model, attachments, citations, tokens, retention tags, and legal holds.",
  },
  {
    id: "documents",
    title: "Documents",
    detail: "Chat uploads and knowledge-library documents: name, type, size, owner, and status.",
  },
  {
    id: "users",
    title: "Users",
    detail: "The user directory: role, groups, sign-in method, and whether each account is active.",
  },
];

const ELASTIC_ALL_STREAMS = ELASTIC_STREAM_OPTIONS.map((option) => option.id);

// Kibana saved objects for one-step setup: Stack Management → Saved objects →
// Import. Users have no meaningful event time, so their view has no time field.
const ELASTIC_KIBANA_VIEWS: { suffix: string; name: string; timeField: boolean }[] = [
  { suffix: "*", name: "Aperture: everything", timeField: true },
  { suffix: "audit", name: "Aperture: audit trail", timeField: true },
  { suffix: "usage", name: "Aperture: model usage", timeField: true },
  { suffix: "chats", name: "Aperture: chats", timeField: true },
  { suffix: "chat-messages", name: "Aperture: chat messages", timeField: true },
  { suffix: "documents", name: "Aperture: documents", timeField: true },
  { suffix: "users", name: "Aperture: users", timeField: false },
];

function elasticKibanaDataViews(prefix: string): string {
  return ELASTIC_KIBANA_VIEWS.map((view) =>
    JSON.stringify({
      id: `${prefix}-${view.suffix === "*" ? "all" : view.suffix}`,
      type: "index-pattern",
      attributes: {
        title: `${prefix}-${view.suffix}`,
        name: view.name,
        ...(view.timeField ? { timeFieldName: "@timestamp" } : {}),
      },
      references: [],
    }),
  ).join("\n") + "\n";
}

function downloadElasticKibanaDataViews(prefix: string) {
  const url = URL.createObjectURL(new Blob([elasticKibanaDataViews(prefix)], { type: "application/x-ndjson" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${prefix}-kibana-data-views.ndjson`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

const ELASTIC_API_KEY_REQUEST = `POST /_security/api_key
{
  "name": "aperture-export",
  "role_descriptors": {
    "aperture_export": {
      "cluster": ["monitor"],
      "indices": [
        { "names": ["aperture-*"], "privileges": ["create_index", "index", "read"] }
      ]
    }
  }
}`;

type ElasticDraft = {
  endpoint: string;
  apiKey: string;
  indexPrefix: string;
  streams: ElasticStreamId[];
  includeContent: boolean;
  enabled: boolean;
};

function elasticDraftFromStatus(status: ElasticStatus): ElasticDraft {
  const settings = status.settings;
  // Nothing configured anywhere yet: suggest the full export. Every choice
  // stays visible and nothing is sent until the owner saves.
  const firstSetup = !status.configured && !settings?.endpoint && !settings?.api_key_set;
  return {
    endpoint: settings?.endpoint ?? "",
    apiKey: "",
    indexPrefix: settings?.index_prefix ?? "aperture",
    streams: firstSetup ? ELASTIC_ALL_STREAMS : (settings?.streams ?? ["audit"]),
    includeContent: firstSetup ? true : Boolean(settings?.include_content),
    enabled: settings?.enabled ?? true,
  };
}

function elasticDraftChanged(draft: ElasticDraft, status: ElasticStatus): boolean {
  const saved = status.settings;
  if (!saved) return true;
  return (
    draft.apiKey.trim() !== "" ||
    draft.endpoint.trim() !== saved.endpoint ||
    draft.indexPrefix.trim().toLowerCase() !== saved.index_prefix ||
    draft.includeContent !== saved.include_content ||
    draft.enabled !== saved.enabled ||
    ELASTIC_ALL_STREAMS.some((id) => draft.streams.includes(id) !== saved.streams.includes(id))
  );
}

function elasticHeadline(status: ElasticStatus | null): { label: string; tone: "success" | "warning" | "danger" | "neutral" } {
  if (!status) return { label: "Status unavailable", tone: "neutral" };
  if (status.configError) return { label: "Needs attention", tone: "danger" };
  if (!status.configured) return { label: "Not connected", tone: "neutral" };
  if (status.enabled === false) return { label: "Paused", tone: "warning" };
  if (status.lastDeliveryError) return { label: "Delivery failing", tone: "danger" };
  if (status.connected) return { label: "Connected", tone: "success" };
  return { label: "Configured, waiting for first delivery", tone: "warning" };
}

function ElasticPanel({
  elasticStatus,
  onStatusChange,
  api,
}: {
  elasticStatus: ElasticStatus | null;
  onStatusChange: (status: ElasticStatus) => void;
  api: ElasticPanelApi;
}) {
  const [draft, setDraft] = useState<ElasticDraft | null>(null);
  const [pending, setPending] = useState<"save" | "test" | "sync" | "resend" | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "danger" | "info"; text: string } | null>(null);
  const [testResult, setTestResult] = useState<ElasticConnectionTestResult | null>(null);

  useEffect(() => {
    if (elasticStatus && draft === null) setDraft(elasticDraftFromStatus(elasticStatus));
  }, [elasticStatus, draft]);

  const headline = elasticHeadline(elasticStatus);
  const prefix = (draft?.indexPrefix.trim() || elasticStatus?.settings?.index_prefix || "aperture").toLowerCase();
  const settings = elasticStatus?.settings;
  const environment = elasticStatus?.environment;
  const dirty = Boolean(draft && elasticStatus && elasticDraftChanged(draft, elasticStatus));
  const canEdit = Boolean(api.updateElasticSettings);

  const applyStatus = (status: ElasticStatus | void) => {
    if (!status) return;
    onStatusChange(status);
    setDraft(elasticDraftFromStatus(status));
  };

  const runTest = async (payload: ElasticConnectionTestRequest) => {
    if (!api.testElasticConnection) return;
    const result = await api.testElasticConnection(payload);
    if (result) setTestResult(result);
    return result;
  };

  const save = async () => {
    if (!draft || !api.updateElasticSettings) return;
    if (draft.streams.length === 0 && draft.enabled) {
      setNotice({ tone: "danger", text: "Choose at least one kind of data to send, or turn export off." });
      return;
    }
    setPending("save");
    setNotice(null);
    setTestResult(null);
    try {
      const saved = await api.updateElasticSettings({
        endpoint: draft.endpoint.trim(),
        index_prefix: draft.indexPrefix.trim(),
        streams: draft.streams,
        include_content: draft.includeContent,
        enabled: draft.enabled,
        ...(draft.apiKey.trim() ? { api_key: draft.apiKey.trim() } : {}),
      });
      applyStatus(saved);
      if (saved && saved.configured && api.testElasticConnection) {
        const result = await runTest({});
        setNotice(
          result?.ok
            ? { tone: "success", text: "Saved and verified. New activity is sent about every 30 seconds; use Sync now to send it immediately." }
            : { tone: "danger", text: "Saved, but the connection check failed. See the details below." },
        );
      } else {
        setNotice({ tone: "success", text: "Elastic settings saved." });
      }
    } catch (error) {
      setNotice({ tone: "danger", text: `Could not save: ${formatActionError(error)}` });
    } finally {
      setPending(null);
    }
  };

  const testDraft = async () => {
    if (!draft) return;
    setPending("test");
    setNotice(null);
    try {
      const result = await runTest({
        ...(draft.endpoint.trim() && draft.endpoint.trim() !== settings?.endpoint ? { endpoint: draft.endpoint.trim() } : {}),
        ...(draft.apiKey.trim() ? { api_key: draft.apiKey.trim() } : {}),
        ...(draft.indexPrefix.trim() && draft.indexPrefix.trim().toLowerCase() !== settings?.index_prefix
          ? { index_prefix: draft.indexPrefix.trim() }
          : {}),
      });
      if (result) {
        setNotice(
          result.ok
            ? { tone: "success", text: dirty ? "Connection works. Save to start sending data." : "Connection works." }
            : { tone: "danger", text: "The connection check failed. See the details below." },
        );
      }
    } catch (error) {
      setNotice({ tone: "danger", text: formatActionError(error) });
    } finally {
      setPending(null);
    }
  };

  const sync = async (full: boolean) => {
    if (!api.syncElastic) return;
    if (
      full &&
      !window.confirm(
        "Re-send everything? All chats, documents, usage, users, and audit history will be sent to Elastic again. Existing documents are updated in place, not duplicated.",
      )
    ) {
      return;
    }
    setPending(full ? "resend" : "sync");
    setNotice(null);
    try {
      const status = await api.syncElastic({ full });
      if (status) {
        onStatusChange(status);
        const run = status.sync;
        const sent = Object.values(run?.delivered ?? {}).reduce((total, value) => total + (value ?? 0), 0);
        const errors = Object.values(run?.errors ?? {}).filter(Boolean);
        if (run?.busy) {
          setNotice({ tone: "info", text: "A delivery pass is already running. Check back in a moment." });
        } else if (errors.length) {
          setNotice({ tone: "danger", text: `Sent ${sent.toLocaleString()} documents, then Elastic reported: ${errors[0]}` });
        } else {
          const waiting = (status.streams ?? []).filter((stream) => stream.enabled).reduce((total, stream) => total + (stream.pending ?? 0), 0);
          setNotice({
            tone: "success",
            text:
              waiting > 0
                ? `Sent ${sent.toLocaleString()} documents. More is still queued and keeps sending in the background.`
                : `Sent ${sent.toLocaleString()} documents. Everything is up to date.`,
          });
        }
      }
    } catch (error) {
      setNotice({ tone: "danger", text: formatActionError(error) });
    } finally {
      setPending(null);
    }
  };

  const toggleStream = (id: ElasticStreamId, next: boolean) =>
    setDraft((current) =>
      current
        ? {
            ...current,
            streams: ELASTIC_ALL_STREAMS.filter((stream) => (stream === id ? next : current.streams.includes(stream))),
          }
        : current,
    );

  return (
    <Panel
      className="elastic-settings-panel"
      title={<><DatabaseZap size={18} /> Elastic Analytics</>}
      subtitle="Send chats, documents, users, usage, and the audit trail to your Elastic cluster to search and monitor them in Kibana."
      defaultCollapsed
    >
      <div className="elastic-card">
        <DatabaseZap size={26} />
        <div>
          <strong>{headline.label}</strong>
          <span>
            {elasticStatus?.message ?? "Couldn't load Elastic export status from the server."}
          </span>
        </div>
        <Pill tone={headline.tone}>{elasticStatus?.configured ? (elasticStatus.enabled === false ? "Paused" : "Export on") : "Export off"}</Pill>
      </div>

      {!draft ? (
        <p className="muted-note">Loading Elastic settings…</p>
      ) : (
        <div className="elastic-setup">
          <section className="elastic-section" aria-labelledby="elastic-connection-heading">
            <h4 id="elastic-connection-heading">Connection</h4>
            <div className="connector-config-grid elastic-connection-grid">
              <label className="elastic-endpoint-field">
                <span className="connector-field-label">Elasticsearch endpoint or Cloud ID</span>
                <input
                  value={draft.endpoint}
                  aria-label="Elasticsearch endpoint or Cloud ID"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={!canEdit}
                  placeholder={
                    environment?.endpoint
                      ? "Set on server via APERTURE_ELASTIC_URL"
                      : "https://my-deployment.es.us-east-1.aws.elastic.cloud"
                  }
                  onChange={(event) => setDraft((current) => (current ? { ...current, endpoint: event.target.value } : current))}
                />
              </label>
              <label>
                <span className="connector-field-label">API key</span>
                <input
                  type="password"
                  value={draft.apiKey}
                  aria-label="Elastic API key"
                  autoComplete="new-password"
                  spellCheck={false}
                  disabled={!canEdit}
                  placeholder={
                    settings?.api_key_set
                      ? `Saved key ${settings.masked_api_key || "(encrypted)"} — enter a new key to replace`
                      : environment?.apiKey
                        ? "Set on server via APERTURE_ELASTIC_API_KEY"
                        : "Paste the encoded API key"
                  }
                  onChange={(event) => setDraft((current) => (current ? { ...current, apiKey: event.target.value } : current))}
                />
              </label>
              <label>
                <span className="connector-field-label">Index prefix</span>
                <input
                  value={draft.indexPrefix}
                  aria-label="Elastic index prefix"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={!canEdit}
                  placeholder="aperture"
                  onChange={(event) => setDraft((current) => (current ? { ...current, indexPrefix: event.target.value } : current))}
                />
              </label>
            </div>
            <p className="muted-note">
              In Elastic Cloud, open your deployment and copy its Elasticsearch endpoint or Cloud ID. The API key is stored
              in the encrypted vault and never shown again.
              {elasticStatus?.endpoint ? (
                <>
                  {" "}Sending to <code>{elasticStatus.endpoint}</code>
                  {elasticStatus.endpointSource === "environment" ? " (from the server environment)." : "."}
                </>
              ) : null}
            </p>
            <details className="elastic-key-help">
              <summary>How do I create an API key?</summary>
              <p>
                In Kibana, open <strong>Dev Tools</strong> and run the request below, or create the key under{" "}
                <strong>Stack Management → API keys</strong> with the <code>create_index</code>, <code>index</code>, and{" "}
                <code>read</code> privileges on <code>{prefix}-*</code>. Paste the whole response, or just its <code>encoded</code> value, into
                the API key field.
              </p>
              <pre>{ELASTIC_API_KEY_REQUEST.replace("aperture-*", `${prefix}-*`)}</pre>
              <button
                className="secondary-button compact"
                type="button"
                data-tooltip="Copy the API key request for Kibana Dev Tools"
                onClick={() => {
                  navigator.clipboard?.writeText(ELASTIC_API_KEY_REQUEST.replace("aperture-*", `${prefix}-*`)).catch(() => {
                    // Clipboard access can be refused; the request stays selectable above.
                  });
                }}
              >
                <Copy size={14} /> Copy request
              </button>
            </details>
          </section>

          <section className="elastic-section" aria-labelledby="elastic-data-heading">
            <h4 id="elastic-data-heading">What to send</h4>
            <div className="elastic-toggle-list">
              {ELASTIC_STREAM_OPTIONS.map((option) => (
                <div className="permission-row policy-toggle-row" key={option.id}>
                  <span>
                    <strong>{option.title}</strong>
                    <small>
                      {option.detail}{" "}
                      <code>
                        {option.id === "chats" ? `${prefix}-chats, ${prefix}-chat-messages` : `${prefix}-${option.id}`}
                      </code>
                    </small>
                  </span>
                  <Toggle
                    checked={draft.streams.includes(option.id)}
                    disabled={!canEdit}
                    label={`Send ${option.title.toLowerCase()} to Elastic`}
                    tooltip={`${draft.streams.includes(option.id) ? "Stop sending" : "Send"} ${option.title.toLowerCase()} to Elastic`}
                    onChange={(next) => toggleStream(option.id, next)}
                  />
                </div>
              ))}
              <div className="permission-row policy-toggle-row elastic-content-row">
                <span>
                  <strong>Include message and document text</strong>
                  <small>
                    {draft.includeContent
                      ? "Prompt and response text and upload previews are copied into Elastic so they can be searched and reviewed there."
                      : "Only activity details are sent: who, when, which model, file names, and sizes. Message and document text stays in Aperture."}
                  </small>
                </span>
                <Toggle
                  checked={draft.includeContent}
                  disabled={!canEdit}
                  label="Include message and document text"
                  tooltip={`${draft.includeContent ? "Stop copying" : "Copy"} message and document text into Elastic`}
                  onChange={(next) => setDraft((current) => (current ? { ...current, includeContent: next } : current))}
                />
              </div>
              <div className="permission-row policy-toggle-row">
                <span>
                  <strong>Export on</strong>
                  <small>
                    {draft.enabled
                      ? "Data is sent in the background about every 30 seconds."
                      : "Paused. New activity waits in the queue and will send once you turn export back on."}
                  </small>
                </span>
                <Toggle
                  checked={draft.enabled}
                  disabled={!canEdit}
                  label="Elastic export on"
                  tooltip={draft.enabled ? "Pause sending data to Elastic" : "Resume sending data to Elastic"}
                  onChange={(next) => setDraft((current) => (current ? { ...current, enabled: next } : current))}
                />
              </div>
            </div>
          </section>

          <div className="alert-email-actions elastic-actions">
            <button
              className="primary-button compact"
              type="button"
              disabled={!canEdit || pending !== null || !dirty}
              data-tooltip="Save the Elastic connection and check that it works"
              onClick={() => void save()}
            >
              <Save size={14} /> {pending === "save" ? "Saving…" : "Save and check"}
            </button>
            <button
              className="secondary-button compact"
              type="button"
              disabled={!api.testElasticConnection || pending !== null}
              data-tooltip="Check the endpoint, API key, and write permission without saving"
              onClick={() => void testDraft()}
            >
              <ShieldCheck size={14} /> {pending === "test" ? "Checking…" : "Check connection"}
            </button>
            <button
              className="secondary-button compact"
              type="button"
              disabled={!api.syncElastic || pending !== null || dirty || !elasticStatus?.configured || elasticStatus.enabled === false}
              data-tooltip={dirty ? "Save your changes before syncing" : "Send everything queued to Elastic now"}
              onClick={() => void sync(false)}
            >
              <RotateCcw size={14} /> {pending === "sync" ? "Syncing…" : "Sync now"}
            </button>
            <button
              className="secondary-button compact"
              type="button"
              disabled={!api.syncElastic || pending !== null || dirty || !elasticStatus?.configured || elasticStatus.enabled === false}
              data-tooltip="Send all history again, for example after switching clusters"
              onClick={() => void sync(true)}
            >
              <Upload size={14} /> {pending === "resend" ? "Re-sending…" : "Re-send everything"}
            </button>
            
          </div>

          {notice ? (
            <p className={`elastic-notice is-${notice.tone}`} role="status">
              {notice.text}
            </p>
          ) : null}

          {testResult ? (
            <ul className="elastic-check-list" aria-label="Elastic connection checks">
              {testResult.checks.map((check) => (
                <li key={check.id} className={`elastic-check is-${check.status}`}>
                  {check.status === "pass" ? <ShieldCheck size={15} /> : <ShieldAlert size={15} />}
                  <span>
                    <strong>{check.label}</strong>
                    <small>{check.detail}</small>
                  </span>
                </li>
              ))}
            </ul>
          ) : settings?.last_test_status ? (
            <p className="muted-note">
              Last connection check {settings.last_test_at ? formatAuditTimestamp(settings.last_test_at) : ""}:{" "}
              {settings.last_test_status === "passed" ? "passed" : "failed"}.
            </p>
          ) : null}

          {elasticStatus?.streams?.length ? (
            <section className="elastic-section" aria-labelledby="elastic-delivery-heading">
              <h4 id="elastic-delivery-heading">Delivery</h4>
              <div className="elastic-stream-table" role="table" aria-label="Elastic delivery by data type">
                <div className="elastic-stream-row is-head" role="row">
                  <span role="columnheader">Data</span>
                  <span role="columnheader">Index</span>
                  <span role="columnheader">Waiting</span>
                  <span role="columnheader">Sent</span>
                  <span role="columnheader">Status</span>
                </div>
                {elasticStatus.streams.map((stream) => (
                  <div className={`elastic-stream-row${stream.enabled ? "" : " is-off"}`} role="row" key={stream.id}>
                    <span role="cell"><strong>{stream.label}</strong></span>
                    <span role="cell"><code>{stream.indices.join(", ")}</code></span>
                    <span role="cell">{stream.pending === null ? "—" : stream.pending.toLocaleString()}</span>
                    <span role="cell">{stream.delivered.toLocaleString()}</span>
                    <span role="cell" className={stream.lastError ? "elastic-stream-error" : undefined}>
                      {!stream.enabled
                        ? "Not sent"
                        : stream.lastError
                          ? stream.lastError
                          : stream.lastDeliveryAt
                            ? `Last sent ${formatAuditTimestamp(stream.lastDeliveryAt)}`
                            : stream.pending
                              ? "Queued"
                              : "Up to date"}
                      {stream.rejected ? ` · ${stream.rejected.toLocaleString()} rejected (${stream.lastRejection ?? "invalid document"})` : ""}
                    </span>
                  </div>
                ))}
              </div>
              <p className="muted-note">
                Sent counts reset whenever the server restarts. Waiting counts conversations for chats and files for
                documents. Updates to tags, legal holds, archives, and matters sync within about a minute. Deleted
                chats, users, and documents stay in Elastic marked <code>deleted</code> (and messages as{" "}
                <code>thread_deleted</code>) so your audit history remains intact.
              </p>
              <div className="elastic-kibana-row">
                <p className="muted-note">
                  Set up Kibana in one step: download the data views and import them under{" "}
                  <strong>Stack Management → Saved objects → Import</strong>. They cover{" "}
                  <code>{elasticStatus.indexPattern ?? `${prefix}-*`}</code> and each index on its own.
                </p>
                <button
                  className="secondary-button compact"
                  type="button"
                  data-tooltip="Download Kibana data views for these indices"
                  onClick={() => downloadElasticKibanaDataViews(prefix)}
                >
                  <Download size={14} /> Kibana data views
                </button>
              </div>
              {Object.entries(elasticStatus.indexNotes ?? {}).map(([index, note]) => (
                <p className="muted-note" key={index}>
                  <code>{index}</code>: {note}
                </p>
              ))}
            </section>
          ) : null}
        </div>
      )}
    </Panel>
  );
}

function PolicyToggleRow({
  title,
  detail,
  checked,
  disabled,
  label,
  onChange,
}: {
  title: string;
  detail: string;
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="permission-row policy-toggle-row">
      <span>
        <strong>{title}</strong>
        <small>{detail}</small>
      </span>
      <Toggle
        checked={checked}
        disabled={disabled}
        label={label}
        tooltip={`Turn ${checked ? "off" : "on"} the "${title}" policy for the whole platform`}
        onChange={onChange}
      />
    </div>
  );
}

function emptyModelEditDraft(): ModelEditDraftState {
  return {
    name: "",
    upstream_model_id: "",
    notes: "",
    context_window: "",
    system_prompt: "",
    meta_prompt: "",
  };
}

function modelEditDraftFromModel(model: ModelConfig): ModelEditDraftState {
  return {
    name: model.name,
    upstream_model_id: model.upstream_model_id ?? model.name,
    notes: model.notes ?? "",
    context_window: model.context_window ? String(model.context_window) : "",
    system_prompt: model.system_prompt ?? "",
    meta_prompt: model.meta_prompt ?? "",
  };
}

const PLATFORM_AUDIT_GROUPS: AuditSummaryGroup[] = [
  { id: "security", label: "Security signals" },
  { id: "identity", label: "Identity & access" },
  { id: "providers", label: "Providers & secrets" },
  { id: "operations", label: "Models, connectors & automations" },
];

function platformAuditSummary(
  data: BootstrapData,
  securityAlerts: SecurityAlert[],
  auditTrailRows: AuditEvent[],
): AuditSummaryItem[] {
  const criticalEventRecords = auditTrailRows.filter((event) => auditEventSeverity(event) === "critical");
  const enabledModelRecords = data.models.filter((model) => model.platform_enabled);
  const disabledModelRecords = data.models.filter((model) => !model.platform_enabled);
  const connectedProviderRecords = data.providers.filter((provider) => provider.connected);
  const disconnectedProviderRecords = data.providers.filter((provider) => !provider.connected);
  const enabledConnectorRecords = data.connectors.filter((connector) => connector.platform_enabled);
  const disabledConnectorRecords = data.connectors.filter((connector) => !connector.platform_enabled);
  const pendingApprovalRecords = data.agentRuns.flatMap((run) =>
    run.approvals
      .filter((approval) => approval.status === "Pending")
      .map((approval) => ({ run, approval })),
  );
  const expiredKeyRecords = data.providerKeys.filter((key) => providerKeyEffectiveStatus(key) === "Expired");
  const connectorIssueRecords = data.connectors.filter((connector) => connector.auth_status === "error");
  const unscopedModelRecords = data.models.filter((model) => model.platform_enabled && model.group_ids.length === 0);
  const privilegedOwnerRecords = data.users.filter((user) => user.active && user.role === "PLATFORM_OWNER");
  const staleProviderRecords = data.providers.filter((provider) => provider.connected && provider.last_sync === "Not synced");
  const promptWatchlistRecords = securityAlerts.filter((alert) => !alert.acknowledged);
  const providersMissingActiveKeys = connectedProviderRecords.filter((provider) => !providerHasActiveKey(data.providerKeys, provider.id));
  const modelNamesById = new Map(data.models.map((model) => [model.id, model.name]));
  const enabledModels = enabledModelRecords.length;
  const connectedProviders = connectedProviderRecords.length;
  const enabledConnectors = enabledConnectorRecords.length;
  const pendingApprovals = pendingApprovalRecords.length;
  const expiredKeys = expiredKeyRecords.length;
  const connectorIssues = connectorIssueRecords.length;
  const unscopedModels = unscopedModelRecords.length;
  const privilegedOwners = privilegedOwnerRecords.length;
  const staleProviders = staleProviderRecords.length;
  const promptWatchlist = promptWatchlistRecords.length;
  return [
    {
      group: "security",
      label: "Critical events",
      value: String(criticalEventRecords.length),
      detail: "critical events in loaded history",
      issue: criticalEventRecords.length > 0,
      description: "High-priority security and administrative events in the loaded audit history.",
      sections: [
        {
          label: "Critical audit events",
          emptyText: "No critical events found.",
          items: criticalEventRecords.map((event) => ({
            label: event.action_type || event.action,
            detail: `${event.actor_name || event.actor_id} · ${event.target_name || event.target || "No target"} · ${formatAuditTimestamp(event.created_at)}${event.detail ? ` · ${event.detail}` : ""}`,
          })),
        },
      ],
    },
    {
      group: "providers",
      label: "AI providers",
      value: `${connectedProviders}/${data.providers.length}`,
      detail: "providers connected",
      issue: data.providers.length > 0 && connectedProviders < data.providers.length,
      description: "Shows how many configured AI providers are connected and ready for chat.",
      sections: [
        {
          label: "Disconnected providers",
          emptyText: "All configured providers are connected.",
          items: disconnectedProviderRecords.map((provider) => ({
            label: provider.name,
            detail: `${provider.kind} · ${provider.region} · ${provider.status_message || "Connection inactive"}`,
          })),
        },
        {
          label: "Connected providers",
          emptyText: "No providers are currently connected.",
          items: connectedProviderRecords.map((provider) => ({
            label: provider.name,
            detail: `${provider.kind} · ${provider.region} · last sync ${provider.last_sync}`,
          })),
        },
      ],
    },
    {
      group: "operations",
      label: "Enabled models",
      value: `${enabledModels}/${data.models.length}`,
      detail: "models enabled for organization",
      issue: data.models.length > 0 && enabledModels === 0,
      description: "Shows which synced models are turned on for your organization and available for admins to assign.",
      sections: [
        {
          label: "Enabled models",
          emptyText: "No models are enabled yet.",
          items: enabledModelRecords.map((model) => ({
            label: model.name,
            detail: `${model.provider_name || model.provider_id} · ${model.group_ids.length} group limit${model.group_ids.length === 1 ? "" : "s"}`,
          })),
        },
        {
          label: "Disabled models",
          emptyText: "All synced models are enabled.",
          items: disabledModelRecords.map((model) => ({
            label: model.name,
            detail: `${model.provider_name || model.provider_id} · turned off for organization`,
          })),
        },
      ],
    },
    {
      group: "providers",
      label: "Provider API keys",
      value: String(data.providerKeys.length),
      detail: "saved provider API keys",
      issue: data.providers.some((provider) => provider.connected) && data.providerKeys.length === 0,
      description: "Lists your saved provider API keys and flags any connected provider missing an active key. Secret values are never shown here.",
      sections: [
        {
          label: "Saved API keys",
          emptyText: "No provider API keys have been added yet.",
          items: data.providerKeys.map((key) => ({
            label: key.name,
            detail: `${key.provider_name} · ${key.environment} · ${key.status} · ${key.masked_value} · expires ${key.expires}`,
          })),
        },
        {
          label: "Connected providers missing an active key",
          emptyText: "Every connected provider has an active API key.",
          items: providersMissingActiveKeys.map((provider) => ({
            label: provider.name,
            detail: "Connected provider has no active API key on file.",
          })),
        },
      ],
    },
    {
      group: "operations",
      label: "Approvals",
      value: String(pendingApprovals),
      detail: "agent actions awaiting review",
      issue: pendingApprovals > 0,
      description: "Agent actions waiting for someone to approve them before continuing.",
      sections: [
        {
          label: "Pending approvals",
          emptyText: "No agent actions are waiting for approval.",
          items: pendingApprovalRecords.map(({ run, approval }) => ({
            label: approval.title,
            detail: `${run.name} · requested by ${approval.requested_by} · ${formatAuditTimestamp(approval.requested_at)}`,
          })),
        },
      ],
    },
    {
      group: "operations",
      label: "Connectors",
      value: `${enabledConnectors}/${data.connectors.length}`,
      detail: "connectors enabled",
      issue: false,
      description: "Shows which external connectors are turned on at the platform level so admins can set them up.",
      sections: [
        {
          label: "Enabled connectors",
          emptyText: "No connectors are enabled yet.",
          items: enabledConnectorRecords.map((connector) => ({
            label: connector.name,
            detail: `${connector.category} · tenant ${connector.tenant_enabled ? "enabled" : "disabled"} · ${connector.auth_status || "status unavailable"}`,
          })),
        },
        {
          label: "Turned off",
          emptyText: "All connectors are enabled.",
          items: disabledConnectorRecords.map((connector) => ({
            label: connector.name,
            detail: `${connector.category} · turned off at the platform level`,
          })),
        },
      ],
    },
    {
      group: "providers",
      label: "Expired keys",
      value: String(expiredKeys),
      detail: "expired API keys to replace",
      issue: expiredKeys > 0,
      description: "Provider API keys past their expiration date that should be replaced. Secret values are never shown here.",
      sections: [
        {
          label: "Expired API keys",
          emptyText: "No provider API keys are expired.",
          items: expiredKeyRecords.map((key) => ({
            label: key.name,
            detail: `${key.provider_name} · ${key.environment} · expired ${key.expires} · ${key.masked_value}`,
          })),
        },
      ],
    },
    {
      group: "operations",
      label: "Connector issues",
      value: String(connectorIssues),
      detail: "connectors with sign-in errors",
      issue: connectorIssues > 0,
      description: "Connectors that are having trouble signing in or authenticating.",
      sections: [
        {
          label: "Authentication errors",
          emptyText: "No connectors are reporting authentication errors.",
          items: connectorIssueRecords.map((connector) => ({
            label: connector.name,
            detail: `${connector.category} · ${connector.description || "Authentication error"} · last sync ${connector.last_sync || "not recorded"}`,
          })),
        },
      ],
    },
    {
      group: "operations",
      label: "Unrestricted models",
      value: String(unscopedModels),
      detail: "enabled models without group limits",
      issue: unscopedModels > 0,
      description: "Enabled models with no group restrictions attached, which means they may be accessible more broadly than intended.",
      sections: [
        {
          label: "Models without group limits",
          emptyText: "All enabled models have group restrictions, or no models are enabled yet.",
          items: unscopedModelRecords.map((model) => ({
            label: model.name,
            detail: `${model.provider_name || model.provider_id} · enabled · 0 group limits`,
          })),
        },
      ],
    },
    {
      group: "identity",
      label: "Platform owners",
      value: String(privilegedOwners),
      detail: "active platform owners",
      issue: privilegedOwners === 0 || privilegedOwners > 2,
      description: "Active accounts with full Platform Owner access. Keeping one or two active owners is recommended; having zero or more than two is flagged for review.",
      sections: [
        {
          label: "Active platform owners",
          emptyText: "No active platform owners found. Keep at least one active owner account.",
          items: privilegedOwnerRecords.map((user) => ({
            label: user.display_name || user.email,
            detail: `${user.email} · ${user.auth_method || "authentication method not recorded"} · last active: ${describeLastActive(user.last_active)}`,
          })),
        },
      ],
    },
    {
      group: "providers",
      label: "Unsynced providers",
      value: String(staleProviders),
      detail: "connected providers not synced yet",
      issue: staleProviders > 0,
      description: "Connected providers that haven't synced their model list yet.",
      sections: [
        {
          label: "Providers awaiting first sync",
          emptyText: "All connected providers have synced their models.",
          items: staleProviderRecords.map((provider) => ({
            label: provider.name,
            detail: `${provider.kind} · ${provider.region} · ${provider.status_message || "No sync recorded"}`,
          })),
        },
      ],
    },
    {
      group: "security",
      label: "Prompt watchlist",
      value: String(promptWatchlist),
      detail: "unreviewed sensitive-data or safety alerts",
      issue: promptWatchlist > 0,
      description: "Unreviewed alerts triggered when a chat or draft matched a sensitive-data (DLP) or safety check.",
      sections: [
        {
          label: "Unreviewed alerts",
          emptyText: "All security alerts have been reviewed.",
          items: promptWatchlistRecords.map((alert) => ({
            label: alert.rule_label,
            detail: `${alert.user_name || alert.user_id} · ${flaggedIn(alert, (id) => modelNamesById.get(id))} · ${alert.severity} ${alert.category} · ${alert.surface} · ${formatSecurityAlertTimestamp(alert.created_at)}${alert.snippet ? ` · ${alert.snippet}` : ""}`,
          })),
        },
      ],
    },
    warningEventsSignal(auditTrailRows, formatAuditTimestamp),
    alertResponseSignal(securityAlerts, data.users, formatAuditTimestamp),
    afterHoursSignal(auditTrailRows, formatAuditTimestamp),
    failedOperationsSignal(auditTrailRows, formatAuditTimestamp),
    accessRequestsSignal(data.users, formatAuditTimestamp),
    roleChangesSignal(auditTrailRows, formatAuditTimestamp, formatAuditRole),
    credentialChangesSignal(auditTrailRows, formatAuditTimestamp),
    passwordAdminsSignal(data.users, Boolean(data.platformSettings?.require_sso_for_admins)),
    neverSignedInSignal(data.users, formatAuditRole),
    expiringKeysSignal(data.providerKeys),
    failedValidationsSignal(data.providers, formatAuditTimestamp),
    automationFailuresSignal(data.automations, formatAuditTimestamp),
  ];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function platformAuditRows(data: BootstrapData) {
  const rows = [
    {
      id: "models",
      title: "Model availability",
      detail: `${data.models.filter((model) => model.platform_enabled).length} enabled, ${
        data.models.filter((model) => !model.platform_enabled).length
      } disabled.`,
      time: "Current snapshot",
    },
    {
      id: "providers",
      title: "AI providers",
      detail: `${data.providers.filter((provider) => provider.connected).length} of ${data.providers.length} providers connected.`,
      time: mostRecentProviderSync(data.providers),
    },
    {
      id: "keys",
      title: "Provider API keys",
      detail: `${data.providerKeys.length} saved ${data.providerKeys.length === 1 ? "key" : "keys"} (values stay hidden unless revealed).`,
      time: "Current snapshot",
    },
    {
      id: "connectors",
      title: "Connectors",
      detail: `${data.connectors.filter((connector) => connector.platform_enabled).length} enabled, ${
        data.connectors.filter((connector) => connector.auth_status === "error").length
      } with errors.`,
      time: "Current snapshot",
    },
  ];

  const agentRun = data.agentRuns[0];
  if (agentRun) {
    const pendingCount = agentRun.approvals.filter((approval) => approval.status === "Pending").length;
    rows.push({
      id: `agent-${agentRun.id}`,
      title: "Latest agent run",
      detail: `${agentRun.name}: ${agentRun.status} (${pendingCount} pending ${pendingCount === 1 ? "approval" : "approvals"}).`,
      time: agentRun.started_at,
    });
  }

  return rows;
}

function mostRecentProviderSync(providers: Provider[]): string {
  const synced = providers.find((provider) => provider.last_sync && provider.last_sync !== "Not synced");
  return synced?.last_sync ?? "Not synced";
}

function recalculateProviderCounts(providers: Provider[], models: ModelConfig[]) {
  return providers.map((provider) => {
    const providerModels = models.filter((model) => model.provider_id === provider.id);
    return {
      ...provider,
      model_count: providerModels.length,
      enabled_model_count: providerModels.filter((model) => model.platform_enabled).length,
    };
  });
}

function updateModels(current: BootstrapData, models: ModelConfig[]): BootstrapData {
  return {
    ...current,
    models,
    providers: recalculateProviderCounts(current.providers, models),
  };
}

function withDefaultGroupGrant(data: BootstrapData, groupIds: string[]): string[] {
  const defaultGroup = data.groups.find((group) => group.default_group);
  if (!defaultGroup) return groupIds;
  return Array.from(new Set([...groupIds, defaultGroup.id]));
}

function applyProviderModelSync(current: BootstrapData, result: ProviderModelSyncResult): BootstrapData {
  const providerModels = result.models;
  const nextModels = [
    ...current.models.filter((model) => model.provider_id !== result.provider.id),
    ...providerModels,
  ];
  const providers = current.providers.some((provider) => provider.id === result.provider.id)
    ? current.providers.map((provider) => (provider.id === result.provider.id ? result.provider : provider))
    : [...current.providers, result.provider];
  return {
    ...current,
    models: nextModels,
    providers: recalculateProviderCounts(providers, nextModels),
  };
}

function updateProvider(current: BootstrapData, providerId: string, patch: Partial<Provider>): BootstrapData {
  const nextProviderName = typeof patch.name === "string" && patch.name.trim() ? patch.name : null;
  return {
    ...current,
    providers: current.providers.map((provider) => (provider.id === providerId ? { ...provider, ...patch } : provider)),
    models: nextProviderName
      ? current.models.map((model) =>
          model.provider_id === providerId ? { ...model, provider_name: nextProviderName } : model,
        )
      : current.models,
    providerKeys: nextProviderName
      ? current.providerKeys.map((key) =>
          key.provider_id === providerId ? { ...key, provider_name: nextProviderName } : key,
        )
      : current.providerKeys,
  };
}

function updateProviderKey(current: BootstrapData, keyId: string, patch: Partial<ProviderKey>): BootstrapData {
  return {
    ...current,
    providerKeys: current.providerKeys.map((key) => (key.id === keyId ? { ...key, ...patch } : key)),
  };
}

function removeProviderKey(current: BootstrapData, keyId: string): BootstrapData {
  return {
    ...current,
    providerKeys: current.providerKeys.filter((key) => key.id !== keyId),
  };
}

function providerHasActiveKey(keys: ProviderKey[], providerId: string): boolean {
  return keys.some((key) => key.provider_id === providerId && providerKeyEffectiveStatus(key).toLowerCase() === "active");
}

function providerKeyEffectiveStatus(key: ProviderKey): string {
  return providerKeyIsExpired(key.expires) ? "Expired" : key.status;
}

function providerKeyIsExpired(expires: string): boolean {
  const normalized = expires.trim().toLowerCase();
  if (!normalized || normalized === "not set" || normalized === "never") return false;
  const parsed = Date.parse(expires);
  if (Number.isNaN(parsed)) return false;
  const expiresAt = new Date(parsed);
  expiresAt.setHours(23, 59, 59, 999);
  return expiresAt.getTime() < Date.now();
}

function syncSummary(result: ProviderModelSyncResult): string {
  const changes = [
    result.imported_count ? `${result.imported_count} added` : "",
    result.updated_count ? `${result.updated_count} refreshed` : "",
    result.removed_count ? `${result.removed_count} removed` : "",
  ].filter(Boolean);
  return changes.length ? `${result.message} ${changes.join(", ")}.` : result.message;
}

function providerAuthMetadata(draft: ProviderDraftState): Record<string, unknown> {
  const metadata: Record<string, unknown> = {};
  const headerName = draft.header_name.trim();
  if (headerName) metadata.header_name = headerName;
  const apiVersion = draft.api_version.trim();
  if (apiVersion) metadata.api_version = apiVersion;
  const deploymentId = draft.deployment_id.trim();
  if (deploymentId) metadata.deployment_id = deploymentId;
  const catalogScope = openRouterCatalogScopeFromDraft(draft);
  if (catalogScope) metadata.catalog_scope = catalogScope;
  if (draft.kind === "amazon-bedrock") {
    metadata.adapter_status = "pending";
    metadata.runtime_note = "Amazon Bedrock settings are saved, but live chat through Bedrock isn't supported yet.";
  }
  return metadata;
}

function providerConnectionAuthMetadata(draft: ProviderConnectionDraftState): Record<string, unknown> {
  const metadata: Record<string, unknown> = {};
  const headerName = draft.header_name.trim();
  if (headerName) metadata.header_name = headerName;
  const apiVersion = draft.api_version.trim();
  if (apiVersion) metadata.api_version = apiVersion;
  const deploymentId = draft.deployment_id.trim();
  if (deploymentId) metadata.deployment_id = deploymentId;
  const catalogScope = openRouterCatalogScopeFromDraft(draft);
  if (catalogScope) metadata.catalog_scope = catalogScope;
  if (draft.kind === "amazon-bedrock") {
    metadata.adapter_status = "pending";
    metadata.runtime_note = "Amazon Bedrock settings are saved, but live chat through Bedrock isn't supported yet.";
  }
  return metadata;
}

function providerConnectionDraftFromProvider(provider: Provider): ProviderConnectionDraftState {
  const metadata = provider.auth_metadata ?? {};
  return {
    name: provider.name,
    kind: provider.kind,
    region: provider.region,
    base_url: provider.base_url ?? "",
    auth_type: provider.auth_type ?? defaultAuthTypeForKind(provider.kind),
    header_name: String(metadata.header_name ?? defaultHeaderForKind(provider.kind)),
    api_version: String(metadata.api_version ?? ""),
    deployment_id: String(metadata.deployment_id ?? ""),
    catalog_scope: openRouterCatalogScopeFromProvider(provider),
  };
}

function openRouterCatalogScopeFromDraft(draft: Pick<ProviderDraftState, "kind" | "catalog_scope">): string {
  if (draft.kind.trim().toLowerCase() !== "openrouter") return "";
  return normalizeOpenRouterCatalogScope(draft.catalog_scope);
}

function openRouterCatalogScopeFromProvider(provider: Provider): string {
  if (provider.kind.trim().toLowerCase() !== "openrouter") return "";
  return normalizeOpenRouterCatalogScope(String(provider.auth_metadata?.catalog_scope ?? ""));
}

function normalizeOpenRouterCatalogScope(value: string): string {
  const normalized = value.trim().toLowerCase();
  return normalized === "user" ? "user" : "zdr";
}

function openRouterCatalogScopeLabel(value: string): string {
  return value === "user" ? "Key-scoped" : "ZDR";
}

function defaultAuthTypeForKind(kind: string): string {
  const normalized = kind.trim().toLowerCase();
  if (normalized === "azure-openai" || normalized === "azure-foundry" || normalized === "anthropic") return "api-key";
  if (normalized === "amazon-bedrock") return "managed-identity";
  return "bearer";
}

function defaultHeaderForKind(kind: string): string {
  const normalized = kind.trim().toLowerCase();
  if (normalized === "azure-openai" || normalized === "azure-foundry") return "api-key";
  if (normalized === "anthropic") return "x-api-key";
  if (normalized === "amazon-bedrock") return "";
  return "Authorization";
}

// Mirrors DEFAULT_PROVIDER_BASE_URLS in services/api model_gateway so the
// console pre-fills the same endpoint the runtime would default to.
const DEFAULT_PROVIDER_BASE_URLS: Record<string, string> = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com",
  openrouter: "https://openrouter.ai/api/v1",
  "open-webui": "https://open-webui.example.com/api",
  "azure-openai": "https://{resource}.openai.azure.com/openai",
  "azure-foundry": "https://{resource}.services.ai.azure.com/models",
  gcp: "https://generativelanguage.googleapis.com/v1beta/openai",
  groq: "https://api.groq.com/openai/v1",
  xai: "https://api.x.ai/v1",
  mistral: "https://api.mistral.ai/v1",
  deepseek: "https://api.deepseek.com/v1",
  together: "https://api.together.xyz/v1",
  fireworks: "https://api.fireworks.ai/inference/v1",
  perplexity: "https://api.perplexity.ai",
  cerebras: "https://api.cerebras.ai/v1",
  sambanova: "https://api.sambanova.ai/v1",
  moonshot: "https://api.moonshot.ai/v1",
  nvidia: "https://integrate.api.nvidia.com/v1",
  deepinfra: "https://api.deepinfra.com/v1/openai",
  cohere: "https://api.cohere.ai/compatibility/v1",
  ollama: "http://localhost:11434/v1",
};

function defaultBaseUrlForKind(kind: string, currentBaseUrl: string): string {
  if (currentBaseUrl.trim()) return currentBaseUrl;
  return DEFAULT_PROVIDER_BASE_URLS[kind.trim().toLowerCase()] ?? "";
}

function defaultCatalogScopeForKind(kind: string): string {
  return kind.trim().toLowerCase() === "openrouter" ? "zdr" : "";
}

function isRuntimeSupportedProviderKind(kind: string): boolean {
  return !RUNTIME_UNSUPPORTED_PROVIDER_KINDS.has(kind.trim().toLowerCase());
}

function mergeProviderRuntimeStatus(provider: Provider, fallback: Provider): Provider {
  return {
    ...fallback,
    ...provider,
    auth_metadata: provider.auth_metadata ?? fallback.auth_metadata,
    status_message: provider.status_message ?? fallback.status_message,
  };
}

function upsertProviderKey(keys: ProviderKey[], key: ProviderKey): ProviderKey[] {
  if (keys.some((item) => item.id === key.id)) return keys.map((item) => (item.id === key.id ? key : item));
  return [...keys, key];
}

function upsertPlatformUser(current: BootstrapData, user: PlatformUser): BootstrapData {
  return {
    ...current,
    users: upsertUserList(current.users, user),
    visibleUsers:
      user.role === "PLATFORM_OWNER"
        ? current.visibleUsers.filter((item) => item.id !== user.id)
        : upsertUserList(current.visibleUsers, user),
  };
}

function removePlatformUser(current: BootstrapData, userId: string): BootstrapData {
  return {
    ...current,
    users: current.users.filter((item) => item.id !== userId),
    visibleUsers: current.visibleUsers.filter((item) => item.id !== userId),
  };
}

function upsertUserList(users: PlatformUser[], user: PlatformUser): PlatformUser[] {
  if (users.some((item) => item.id === user.id)) {
    return users.map((item) => (item.id === user.id ? { ...item, ...user } : item));
  }
  return [...users, user];
}

function formatPromptRecordTimestamp(record: UserPromptRecord) {
  return formatAuditTimestamp(record.created_at_iso || record.created_at);
}

function formatSecurityAlertTimestamp(value: string) {
  return formatAuditTimestamp(value);
}

function formatTokenCount(value: number | null | undefined): string {
  // Token counts are provider-reported only; a missing value renders as a
  // dash, never a fabricated zero.
  return value == null ? "—" : value.toLocaleString();
}

function auditEventSeverity(event: AuditEvent): "info" | "warning" | "critical" {
  // Severity is derived server-side; events from older API builds fall back to info.
  const severity = (event.severity || "").toLowerCase();
  return severity === "critical" || severity === "warning" ? severity : "info";
}

function auditSeverityPillTone(severity: string): "neutral" | "warning" | "danger" {
  if (severity === "critical") return "danger";
  if (severity === "warning") return "warning";
  return "neutral";
}

function matchesAuditSearch(event: AuditEvent, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [event.action, event.action_type, event.actor_name, event.target_name, event.target, event.detail]
    .some((value) => (value || "").toLowerCase().includes(needle));
}

function securityAlertPillTone(alert: SecurityAlert): "warning" | "danger" | "info" {
  if (alert.severity.toLowerCase() === "high") return "danger";
  if (alert.category.toLowerCase() === "behavior") return "warning";
  return "info";
}

function buildPromptModelActivityRows(records: UserPromptRecord[]) {
  const byModel = new Map<
    string,
    {
      modelId: string;
      promptCount: number;
      userIds: Set<string>;
      latestAt: string;
      latestMs: number;
    }
  >();

  records.forEach((record) => {
    const modelId = record.model_id || "unknown model";
    const timestampValue = record.created_at_iso || record.created_at;
    const timestampMs = Date.parse(timestampValue);
    const safeTimestampMs = Number.isNaN(timestampMs) ? 0 : timestampMs;
    const existing = byModel.get(modelId);
    if (existing) {
      existing.promptCount += 1;
      existing.userIds.add(record.user_id);
      if (safeTimestampMs >= existing.latestMs) {
        existing.latestAt = timestampValue;
        existing.latestMs = safeTimestampMs;
      }
      return;
    }
    byModel.set(modelId, {
      modelId,
      promptCount: 1,
      userIds: new Set([record.user_id]),
      latestAt: timestampValue,
      latestMs: safeTimestampMs,
    });
  });

  const rows = Array.from(byModel.values()).sort(
    (a, b) => b.promptCount - a.promptCount || a.modelId.localeCompare(b.modelId),
  );
  const maxCount = Math.max(...rows.map((row) => row.promptCount), 1);
  return rows.slice(0, 8).map((row) => ({
    modelId: row.modelId,
    promptCount: row.promptCount,
    userCount: row.userIds.size,
    latestAt: row.latestAt,
    share: Math.max(8, Math.round((row.promptCount / maxCount) * 100)),
  }));
}

function buildPromptUsageTrendRows(records: UserPromptRecord[]) {
  const byDate = new Map<string, number>();
  records.forEach((record) => {
    const timestamp = Date.parse(record.created_at_iso || record.created_at);
    if (Number.isNaN(timestamp)) return;
    const date = new Date(timestamp);
    const dateKey = date.toISOString().slice(0, 10);
    byDate.set(dateKey, (byDate.get(dateKey) ?? 0) + 1);
  });

  return Array.from(byDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-10)
    .map(([dateKey, count]) => ({
      dateKey,
      count,
      label: formatPromptTrendDate(dateKey),
    }));
}

function buildPromptUserRows(records: UserPromptRecord[]) {
  const byUser = new Map<
    string,
    {
      userId: string;
      userName: string;
      promptCount: number;
      modelIds: Set<string>;
    }
  >();

  records.forEach((record) => {
    const userId = record.user_id || record.user_email || "unknown-user";
    const userName = record.user_name || record.user_email || record.user_id || "Unknown user";
    const existing = byUser.get(userId);
    if (existing) {
      existing.promptCount += 1;
      existing.modelIds.add(record.model_id || "unknown model");
      return;
    }
    byUser.set(userId, {
      userId,
      userName,
      promptCount: 1,
      modelIds: new Set([record.model_id || "unknown model"]),
    });
  });

  return Array.from(byUser.values())
    .sort((a, b) => b.promptCount - a.promptCount || a.userName.localeCompare(b.userName))
    .slice(0, 6)
    .map((row) => ({
      userId: row.userId,
      userName: row.userName,
      promptCount: row.promptCount,
      modelCount: row.modelIds.size,
    }));
}

function promptUsageTrendPoint(
  count: number,
  index: number,
  rows: Array<{ count: number }>,
) {
  const left = 18;
  const top = 18;
  const plotWidth = 284;
  const plotHeight = 104;
  const maxCount = Math.max(...rows.map((row) => row.count), 1);
  const x = rows.length <= 1 ? left + plotWidth / 2 : left + (plotWidth * index) / (rows.length - 1);
  const y = top + plotHeight - (count / maxCount) * plotHeight;
  return {
    x: Number(x.toFixed(2)),
    y: Number(y.toFixed(2)),
  };
}

function promptUsageTrendPoints(rows: Array<{ count: number }>) {
  if (!rows.length) return "";
  return rows
    .map((row, index) => {
      const point = promptUsageTrendPoint(row.count, index, rows);
      return `${point.x},${point.y}`;
    })
    .join(" ");
}

function formatPromptTrendDate(dateKey: string) {
  const date = new Date(`${dateKey}T00:00:00+00:00`);
  if (Number.isNaN(date.getTime())) return dateKey;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(date);
}

function formatFeedbackTimestamp(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Just now";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function formatAuditTimestamp(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  }).format(date);
}

function formatAuditRole(role: string) {
  const labels: Record<string, string> = {
    PLATFORM_OWNER: "Platform Owner",
    TENANT_ADMIN: "Tenant Admin",
    POWER_USER: "Power User",
    AUDITOR: "Auditor",
    AGENT_APPROVER: "Agent Approver",
    USER: "User",
  };
  return labels[role] ?? role;
}

function providerSlugFromName(name: string) {
  const normalized = name.trim().toLowerCase();
  if (normalized.includes("entra") || normalized.includes("microsoft")) return "entra-id";
  if (normalized.includes("okta")) return "okta";
  if (normalized.includes("auth0")) return "auth0";
  if (normalized.includes("scim")) return "scim";
  return normalized.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "sso";
}

function formatUserRole(role: Role) {
  return formatAuditRole(role);
}

function toggleSelection(values: string[], value: string, checked: boolean): string[] {
  if (checked) return values.includes(value) ? values : [...values, value];
  return values.filter((item) => item !== value);
}

/** Header-cell filter for the model list: a small funnel toggle opening a
 * popover with either multi-select checkboxes (provider, model lab) or a
 * contains-text input (runtime routes, which are unique per model). */
function ModelColumnFilter({
  column,
  tooltip,
  open,
  activeCount,
  onToggleOpen,
  onClear,
  options,
  selected,
  onToggleValue,
  text,
  onTextChange,
}: {
  column: string;
  tooltip: string;
  open: boolean;
  activeCount: number;
  onToggleOpen: () => void;
  onClear: () => void;
  options?: Array<{ value: string; count: number }>;
  selected?: string[];
  onToggleValue?: (value: string) => void;
  text?: string;
  onTextChange?: (value: string) => void;
}) {
  return (
    <span className="model-column-filter">
      <button
        type="button"
        className={`column-filter-button${activeCount > 0 ? " is-active" : ""}`}
        aria-label={`Filter by ${column.toLowerCase()}`}
        aria-haspopup="true"
        aria-expanded={open}
        data-tooltip={tooltip}
        onClick={onToggleOpen}
      >
        <Filter size={12} />
        {activeCount > 0 && <b>{activeCount}</b>}
      </button>
      {open && (
        <div className="column-filter-popover" role="group" aria-label={`${column} filter`}>
          {onTextChange ? (
            <input
              aria-label={`${column} contains`}
              value={text ?? ""}
              placeholder="Contains…"
              autoFocus
              onChange={(event) => onTextChange(event.target.value)}
            />
          ) : (
            <div className="column-filter-options">
              {(options ?? []).map((option) => (
                <label key={option.value} className="column-filter-option">
                  <input
                    type="checkbox"
                    checked={selected?.includes(option.value) ?? false}
                    onChange={() => onToggleValue?.(option.value)}
                  />
                  <span>{option.value}</span>
                  <b>{option.count}</b>
                </label>
              ))}
            </div>
          )}
          <button
            type="button"
            className="column-filter-clear"
            disabled={activeCount === 0}
            data-tooltip={`Show every model again without the ${column.toLowerCase()} filter`}
            onClick={onClear}
          >
            Clear filter
          </button>
        </div>
      )}
    </span>
  );
}

function modelKnowledgeIds(model: ModelConfig): string[] {
  return model.knowledge_base_ids ?? model.knowledge_config_ids ?? [];
}

function modelToolIds(model: ModelConfig): string[] {
  return model.tool_ids ?? model.tool_config_ids ?? [];
}

function modelPromptLabel(model: ModelConfig): string {
  if (model.system_prompt && model.meta_prompt) return "System + meta";
  if (model.system_prompt) return "System";
  if (model.meta_prompt) return "Meta";
  return "Default";
}

function formatActionError(error: unknown) {
  if (error instanceof Error && error.message) return error.message;
  return "unknown error";
}

/**
 * Budget failures keep the backend's exact detail and, for 429 rejections,
 * state the real Retry-After wait. No automatic retry ever happens here.
 */
function formatUsageBudgetError(error: unknown): string {
  if (error instanceof UsageBudgetRequestError) {
    const base =
      error.status === 429
        ? `Usage limit reached: ${error.message}`
        : error.message;
    if (error.retryAfterSeconds !== null) {
      return `${base} New requests will be allowed again in ${formatRetryAfterSeconds(error.retryAfterSeconds)} when the UTC budget period resets.`;
    }
    return base;
  }
  return formatActionError(error);
}

function formatRetryAfterSeconds(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

function formatUtcTimestamp(value: string | null): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return `${parsed.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC`;
}


type BudgetUnit = "tokens" | "usd";
type BudgetPeriod = "day" | "week" | "month";

const BUDGET_PERIOD_LABELS: Record<BudgetPeriod, string> = {
  day: "Daily",
  week: "Weekly",
  month: "Monthly",
};

const DEPLOYMENT_BUDGET_TITLE = "Workspace Usage Budget";
const DEPLOYMENT_BUDGET_SUBTITLE =
  "Set an overall workspace usage limit by tokens or reported cost, and choose how often it resets. Tenant admins can set smaller limits for individual people or groups.";

/** Single-tenant posture: the deployment IS the tenant, so the owner's
 * workspace ceiling pins to it without a tenant picker. With several
 * organizations the server names none (`tenantSlug` undefined): nothing is
 * read or saved, and the panel says why. */
function DeploymentBudgetPanel({ userId, tenantSlug }: { userId: string; tenantSlug: string | undefined }) {
  if (tenantSlug !== undefined) return <TenantBudgetEditor userId={userId} tenantSlug={tenantSlug} />;
  return (
    <Panel className="tenant-budget-panel" title={DEPLOYMENT_BUDGET_TITLE} subtitle={DEPLOYMENT_BUDGET_SUBTITLE} defaultCollapsed>
      <div className="audit-empty-state">
        <span>
          <strong>{NO_TENANT_IN_SCOPE_TITLE}</strong>
          <small>{NO_TENANT_IN_SCOPE_DETAIL}</small>
        </span>
      </div>
    </Panel>
  );
}

function TenantBudgetEditor({ userId, tenantSlug }: { userId: string; tenantSlug: string }) {
  const [budget, setBudget] = useState<TenantUsageBudgetSnapshot | null>(null);
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [limitDraft, setLimitDraft] = useState("");
  const [unitDraft, setUnitDraft] = useState<BudgetUnit>("tokens");
  const [periodDraft, setPeriodDraft] = useState<BudgetPeriod>("day");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setBudgetError(null);
    getPlatformUsageBudget(userId, tenantSlug)
      .then((snapshot) => {
        if (cancelled) return;
        setBudget(snapshot);
        setLimitDraft(String(snapshot.limit_value));
        setUnitDraft(snapshot.budget_unit);
        setPeriodDraft(snapshot.budget_period);
      })
      .catch((error) => {
        if (!cancelled) setBudgetError(formatUsageBudgetError(error));
      });
    return () => {
      cancelled = true;
    };
  }, [userId, tenantSlug]);

  async function saveLimit() {
    const parsed = Number(limitDraft.trim());
    if (!Number.isFinite(parsed) || parsed < 0) {
      setBudgetError("Enter 0 or a positive number (enter 0 for unlimited).");
      return;
    }
    if (unitDraft === "tokens" && !Number.isInteger(parsed)) {
      setBudgetError("Enter a whole number for a token limit.");
      return;
    }
    if (unitDraft === "usd" && !/^\d+(?:\.\d{1,2})?$/.test(limitDraft.trim())) {
      setBudgetError("Dollar limits can have up to two decimal places (for example, 50 or 25.50).");
      return;
    }
    setSaving(true);
    setBudgetError(null);
    setNotice(null);
    try {
      const snapshot = await updatePlatformUsageBudget(userId, tenantSlug, {
        budget_unit: unitDraft,
        budget_period: periodDraft,
        limit_value: parsed,
      });
      setBudget(snapshot);
      setLimitDraft(String(snapshot.limit_value));
      setUnitDraft(snapshot.budget_unit);
      setPeriodDraft(snapshot.budget_period);
      const periodLabel = BUDGET_PERIOD_LABELS[snapshot.budget_period].toLowerCase();
      setNotice(
        parsed === 0
          ? "Workspace budget set to unlimited. Any user or group limits set by admins still apply."
          : snapshot.budget_unit === "usd"
            ? `Workspace budget saved: ${new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(parsed)} ${periodLabel}.`
            : `Workspace budget saved: ${parsed.toLocaleString()} tokens ${periodLabel}.`,
      );
    } catch (error) {
      setBudgetError(formatUsageBudgetError(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Panel className="tenant-budget-panel" title={DEPLOYMENT_BUDGET_TITLE} subtitle={DEPLOYMENT_BUDGET_SUBTITLE} defaultCollapsed>
      {budgetError && (
        <p className="form-error" role="alert">
          {budgetError}
        </p>
      )}
      {budget ? (
        <div className="budget-editor">
          <div className="budget-control-grid">
            <label className="budget-field">
              <span>Budget measure</span>
              <SelectControl
                aria-label="Budget measure"
                value={unitDraft}
                onChange={(event) => setUnitDraft(event.target.value as BudgetUnit)}
              >
                <option value="tokens">Token allowance</option>
                <option value="usd">Dollar amount (USD)</option>
              </SelectControl>
              <small>
                {unitDraft === "tokens"
                  ? "Counts token totals reported by your AI providers."
                  : "Counts cost reported by your AI providers; replies without reported cost are tracked separately."}
              </small>
            </label>
            <label className="budget-field">
              <span>Reset period</span>
              <SelectControl
                aria-label="Budget reset period"
                value={periodDraft}
                onChange={(event) => setPeriodDraft(event.target.value as BudgetPeriod)}
              >
                <option value="day">Every day</option>
                <option value="week">Every week</option>
                <option value="month">Every month</option>
              </SelectControl>
              <small>Resets on UTC calendar dates (weeks start on Monday).</small>
            </label>
            <label className="budget-field budget-amount-field">
              <span>{unitDraft === "usd" ? "Dollar limit" : "Token limit"}</span>
              <div className="budget-amount-control">
                {unitDraft === "usd" && <span aria-hidden="true">$</span>}
                <input
                  aria-label={unitDraft === "usd" ? "Dollar budget limit" : "Token budget limit"}
                  inputMode={unitDraft === "usd" ? "decimal" : "numeric"}
                  placeholder="0"
                  value={limitDraft}
                  onChange={(event) => setLimitDraft(event.target.value)}
                />
                <span>{unitDraft === "usd" ? "USD" : "tokens"}</span>
              </div>
              <small>Enter 0 for no workspace limit.</small>
            </label>
          </div>
          <div className="budget-usage-card" aria-live="polite">
            <span>{BUDGET_PERIOD_LABELS[budget.budget_period]} usage</span>
            <strong>
              {budget.budget_unit === "usd"
                ? new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(budget.reported_cost_usd)
                : `${budget.reported_tokens.toLocaleString()} tokens`}
            </strong>
            <small>
              UTC {budget.period_start} – {budget.period_end} ·{" "}
              {budget.budget_unit === "usd"
                ? `${budget.cost_metered_completions.toLocaleString()} replies with cost reported · ${budget.cost_unmetered_completions.toLocaleString()} without`
                : `${budget.metered_completions.toLocaleString()} replies with tokens reported · ${budget.unmetered_completions.toLocaleString()} without`}
            </small>
          </div>
          <button
            className="primary-button budget-save-button"
            type="button"
            data-tooltip="Save this usage limit and reset schedule"
            disabled={saving}
            onClick={() => void saveLimit()}
          >
            {saving ? "Saving…" : "Save budget policy"}
          </button>
          {notice && <p className="form-hint" role="status">{notice}</p>}
        </div>
      ) : (
        !budgetError && <p className="form-hint">Loading the workspace budget…</p>
      )}
    </Panel>
  );
}
