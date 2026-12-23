import { SelectControl } from "./SelectControl";
import { ConnectorsPanel, type ConnectorsPanelApi } from "./ConnectorsPanel";
import * as Tabs from "@radix-ui/react-tabs";
import {
  Ban,
  BarChart3,
  BookOpen,
  Bot,
  Brain,
  Bug,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock3,
  DatabaseZap,
  Download,
  Eye,
  Filter,
  FolderPlus,
  KeyRound,
  LineChart,
  ListChecks,
  Lock,
  MessageSquareText,
  MessageSquare,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ServerCog,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Upload,
  Users,
  UserX,
  Wrench,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Fragment, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AdminSection } from "../lib/appRoute";
import { ModelAccessRequestsPanel } from "./ModelAccessRequestsPanel";
import { UserModelAccessTrace } from "./UserModelAccessTrace";
import {
  deactivatePeopleQuestion,
  deletePersonQuestion,
  removeGroupsQuestion,
  resetTwoStepQuestion,
  sharedOnlyWith,
  signOutEverywhereQuestion,
} from "./accountQuestions";
import { useConfirmDialog } from "./ConfirmDialog";
import { consoleExports } from "./consoleExports";
import { matchesPerson, NobodyMatches, PeopleSearch, PersonMenu, TwoStepStatus, type PersonActions } from "./PeopleControls";
import { TwoStepPolicyPanel, type TwoStepPolicy } from "./TwoStepPolicyPanel";
import { withoutKnowledgeGroups } from "../lib/knowledgeGroups";
import { describeLastActive } from "../lib/lastActive";
import type { ApprovedAccessRequest, ModelAccessPatch } from "../lib/api/admin";
import type { RecordPage } from "../lib/exportRows";

import { LazyChunkBoundary, lazyWithReload } from "../lib/lazyChunk";
import { useOpenedSections } from "../lib/useOpenedSections";

const AdminDocumentationModal = lazyWithReload("admin-documentation", () =>
  import("./AdminTrainingVideos").then((module) => ({ default: module.AdminDocumentationModal })),
);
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
import { useThreadTitles } from "../lib/threadTitles";
import { ActivityPersonCard } from "./ActivityPersonCard";
import { DataExportControl } from "./DataExportControl";
import { RuntimeRecordList } from "./RuntimeRecordList";
import { FeedbackConversationPreview, PromptActivityList } from "./PromptActivityList";
import { renderConcealed } from "./ConcealedText";
import { IssueReportPreview } from "./IssueReportPreview";
import { modelNameLookup, previewTextByItem } from "../lib/consoleLookups";
import { RetentionPanel, RetentionTagsView } from "./RetentionPanel";
import { PersonalDataProtectionPanel } from "./PersonalDataProtectionPanel";
import { TrainingDatasetsConsole } from "./TrainingDatasetsConsole";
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
  failedOperationsSignal,
  neverSignedInSignal,
  pendingApprovalsSignal,
  roleChangesSignal,
} from "./auditSignals";
import { ModelFilterDialog, type ModelFilterDialogApi } from "./ModelFilterDialog";
import { CustomToolBuilder, type CustomToolBuilderApi } from "./CustomToolBuilder";

import type {
  AdminContentFilterCreateRequest,
  AdminContentFilterUpdateRequest,
  AdminSsoConfigCreateRequest,
  AdminSsoConfigUpdateRequest,
  AdminToolConfigCreateRequest,
  AdminToolConfigUpdateRequest,
  AuditEvent,
  BootstrapData,
  ContentFilter,
  ContentFilterPreviewResult,
  ContentFilterRule,
  CustomScriptRunResult,
  Group,
  MemoryUserStat,
  ModelConfig,
  Role,
  SecurityAlert,
  SsoConfig,
  TenantMemoryPolicy,
  TenantMemoryPolicyUpdateRequest,
  TenantRetentionPolicy,
  TenantRetentionPolicyUpdateRequest,
  ChatFeedbackRecord,
  IssueReportRecord,
  RetentionBatchRequest,
  RetentionBatchResult,
  RetentionTaggedThread,
  ToolConfig,
  ToolConfigRecord,
  User,
  AlertEmailStatus,
  AlertNotification,
  AlertRule,
  AlertRuleCreateRequest,
  AlertRuleUpdateRequest,
  UsageRecord,
  UsageSummary,
  UserPromptRecord,
} from "../lib/types";
import { flaggedIn } from "../lib/securityAlerts";
import type { SsoTestResult, TenantUsageBudgetSnapshot } from "../lib/api";
import {
  deleteAdminUsageAllocation,
  getAdminUsageAllocations,
  getAdminUsageBudget,
  setAdminUsageAllocation,
  type UsageAllocationsSnapshot,
  mapToolConfigRecordToDisplay,
  matterTenantSlug,
  ssoInitiateLoginUri,
  ssoRedirectUri,
  UsageBudgetRequestError,
} from "../lib/api";
import {
  NO_TENANT_IN_SCOPE_DETAIL,
  NO_TENANT_IN_SCOPE_TITLE,
  scopedTenantId,
  tenantScopeMissing,
} from "../lib/tenantScope";
import {
  CHAT_FEEDBACK_UPDATED_EVENT,
  loadChatFeedback,
  type ChatFeedbackEvent,
} from "../lib/chatFeedback";
import { Panel, Pill, StableLabel, Toggle } from "./Primitives";
import { userIdentityTooltip } from "../lib/userIdentity";
import { modelLabLabel } from "../lib/modelAccess";
import {
  canJoinOwnGroup,
  groupMemberToggleCopy,
  membershipGroupIds,
  withMembershipChange,
  withUpdatedUser,
} from "../lib/groupSelfMembership";
import { startProviderSignIn, type ProviderSignInStart } from "../lib/providerSignIn";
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

const ROLE_ORDER: Role[] = ["USER", "TEMP_USER", "POWER_USER", "AUDITOR", "AGENT_APPROVER"];
const PLATFORM_OWNER_ASSIGNABLE_ROLES: Role[] = ["TENANT_ADMIN", ...ROLE_ORDER];
const ROLE_LABELS: Record<Role, string> = {
  PLATFORM_OWNER: "Platform Owner",
  TENANT_ADMIN: "Admin",
  TEMP_USER: "Temp User",
  POWER_USER: "Power User",
  AUDITOR: "Auditor",
  AGENT_APPROVER: "Agent Approver",
  USER: "User",
};

type ModelStatusFilter = "all" | "enabled" | "disabled";

const MODEL_STATUS_FILTER_OPTIONS: Array<{ value: ModelStatusFilter; label: string; tooltip: string }> = [
  { value: "all", label: "All", tooltip: "Show every model, enabled and disabled" },
  { value: "enabled", label: "Enabled", tooltip: "Show only models currently turned on for the organization" },
  { value: "disabled", label: "Disabled", tooltip: "Show only models that are turned off for the organization" },
];

type GroupPermission = {
  key: string;
  label: string;
  description: string;
  icon: LucideIcon;
};

const GROUP_PERMISSION_SECTIONS: Array<{ title: string; permissions: GroupPermission[] }> = [
  {
    title: "Workspace permissions",
    permissions: [
      {
        key: "chat_access",
        icon: MessageSquare,
        label: "Can use chat",
        description: "Start conversations and use assigned models.",
      },
      {
        key: "knowledge_access",
        icon: BookOpen,
        label: "Can use knowledge",
        description: "Search approved knowledge bases.",
      },
      {
        key: "agents_access",
        icon: Bot,
        label: "Can use agents",
        description: "Use approved agents.",
      },
      {
        key: "tools_access",
        icon: Wrench,
        label: "Can use tools",
        description: "Use approved tools and connected apps.",
      },
      {
        key: "api_access",
        icon: KeyRound,
        label: "Can use API",
        description: "Create a personal API key to use approved models from external tools and apps.",
      },
      {
        key: "hermes_companion",
        icon: ServerCog,
        label: "Can use Hermes companion",
        description:
          "Use Hermes agents and connections, and build agent profiles with the Hermes companion (which saves memories and skills and suggests automations). Off until you turn it on.",
      },
      {
        key: "agent_authoring",
        icon: Bot,
        label: "Can build agents",
        description:
          "Create and edit their own private agents from available models. Sharing with the organization stays admin-only. Requires user-built agents to be allowed by your service policy.",
      },
      {
        key: "knowledge_authoring",
        icon: BookOpen,
        label: "Can build knowledge bases",
        description:
          "Create and maintain their own private knowledge bases. Sharing with groups and organization-wide management stay admin-only.",
      },
      {
        key: "api_source_authoring",
        icon: KeyRound,
        label: "Can add API sources",
        description:
          "Connect external API sources (using a key or provider sign-in) to their own knowledge bases. Aperture checks them on every sync. Off until you turn it on; requires \"Can build knowledge bases\".",
      },
      {
        key: "tool_authoring",
        icon: Wrench,
        label: "Can build tools",
        description:
          "Add their own private external tools (MCP). Off until you turn it on. Connections you share stay usable through \"Can use tools\"; sharing with groups and running local command-line tools stay admin-only.",
      },
      {
        key: "memory_access",
        icon: Brain,
        label: "Can use memory",
        description: "Let the assistant learn and reuse this group's personal preferences.",
      },
    ],
  },
];

function modelNameMatchesSearch(model: ModelConfig, searchTerm: string) {
  return !searchTerm || model.name.toLowerCase().includes(searchTerm);
}

/** A chat output action can be authorized once it has both the provider's
 * sign-in address and a client ID. The address itself always comes from the
 * server, which signs the state its return handler accepts. */
function toolOffersSignIn(tool: ToolConfig): boolean {
  return Boolean(tool.oauth_authorization_url?.trim() && tool.client_id?.trim());
}

const DEFAULT_GROUP_PERMISSIONS = Object.fromEntries(
  GROUP_PERMISSION_SECTIONS.flatMap((section) =>
    section.permissions.map((permission) => [
      permission.key,
      ![
        "api_access",
        "hermes_companion",
        "agent_authoring",
        "knowledge_authoring",
        "api_source_authoring",
        "tool_authoring",
      ].includes(permission.key),
    ]),
  ),
) as Record<string, boolean>;

type AdminUserCreateInput = Pick<User, "email" | "display_name" | "role" | "group_ids" | "active"> & {
  id?: string;
  tenant_id?: string | null;
};
type AdminUserUpdateInput = Partial<Pick<User, "email" | "display_name" | "role" | "group_ids" | "active" | "tenant_id">>;
type AdminGroupCreateInput = Pick<
  Group,
  "name" | "distinguished_name" | "entra_object_id" | "synced" | "user_count" | "permissions"
> & {
  id?: string;
  tenant_id?: string | null;
  add_me?: boolean;
};
type AdminGroupUpdateInput = Partial<
  Pick<Group, "name" | "distinguished_name" | "entra_object_id" | "synced" | "user_count" | "permissions">
>;
/** `tenantSlug` names the tenant an owner previews; undefined for tenant admins and when none is in scope. */
type AdminMutationContext = { actor: User; tenantId: string; tenantSlug?: string };
type ActionTone = "info" | "success" | "warning" | "danger";
type ActionStatus = { tone: ActionTone; message: string };
type AdminMutationOptions<T> = {
  pendingKey: string;
  helper?: () => Promise<T | void>;
  optimistic: () => void;
  reconcile?: (result: T) => void;
  localMessage: string;
  syncMessage: string;
  successMessage: string | ((result: T | void) => string);
  failureMessage: string;
};

const ACTION_TONE_LABELS: Record<ActionTone, string> = {
  info: "Working",
  success: "Done",
  warning: "Notice",
  danger: "Error",
};

export type AdminConsoleApi = {
  listAuditEvents?: (
    actorUserId: string,
    context: AdminMutationContext,
    page?: RecordPage,
  ) => Promise<AuditEvent[] | void>;
  listPromptActivity?: (
    actorUserId: string,
    targetUserId: string | undefined,
    context: AdminMutationContext,
    /** An export asks for more than the page a screen shows; so below. */
    page?: RecordPage,
  ) => Promise<UserPromptRecord[] | void> | UserPromptRecord[] | void;
  /** Loads every saved exchange of one chat thread so the audit preview can
   * show the full conversation, not just the clicked record. */
  listThreadTitles?: (
    actorUserId: string,
    threadIds: string[],
    context: AdminMutationContext,
  ) => Promise<Record<string, string> | void> | Record<string, string> | void;
  listThreadPromptActivity?: (
    actorUserId: string,
    threadId: string,
    context: AdminMutationContext,
  ) => Promise<UserPromptRecord[] | void> | UserPromptRecord[] | void;
  listSecurityAlerts?: (
    actorUserId: string,
    targetUserId: string | undefined,
    context: AdminMutationContext,
  ) => Promise<SecurityAlert[] | void> | SecurityAlert[] | void;
  acknowledgeSecurityAlert?: (
    actorUserId: string,
    alertId: string,
    acknowledged: boolean,
    context: AdminMutationContext,
  ) => Promise<SecurityAlert | void> | SecurityAlert | void;
  getUsageSummary?: (
    actorUserId: string,
    options: { targetUserIds?: string[]; fromDate?: string; throughDate?: string },
    context: AdminMutationContext,
  ) => Promise<UsageSummary | void> | UsageSummary | void;
  listUsageRecords?: (
    actorUserId: string,
    targetUserIds: string[] | undefined,
    context: AdminMutationContext,
    page?: RecordPage,
  ) => Promise<UsageRecord[] | void> | UsageRecord[] | void;
  listAlertRules?: (actorUserId: string, context: AdminMutationContext) => Promise<AlertRule[] | void>;
  createAlertRule?: (
    actorUserId: string,
    payload: AlertRuleCreateRequest,
    context: AdminMutationContext,
  ) => Promise<AlertRule | void>;
  updateAlertRule?: (
    actorUserId: string,
    ruleId: string,
    patch: AlertRuleUpdateRequest,
    context: AdminMutationContext,
  ) => Promise<AlertRule | void>;
  deleteAlertRule?: (actorUserId: string, ruleId: string, context: AdminMutationContext) => Promise<void>;
  listAlertNotifications?: (
    actorUserId: string,
    context: AdminMutationContext,
    page?: RecordPage,
  ) => Promise<AlertNotification[] | void>;
  setAlertNotificationArchived?: (
    actorUserId: string,
    notificationId: string,
    archived: boolean,
    context: AdminMutationContext,
  ) => Promise<AlertNotification | void>;
  getAlertEmailStatus?: (
    actorUserId: string,
    context: AdminMutationContext,
  ) => Promise<AlertEmailStatus | void>;
  createUser?: (actorUserId: string, payload: AdminUserCreateInput, context: AdminMutationContext) => Promise<User | void>;
  approveAccessRequest?: (
    actorUserId: string,
    userId: string,
    role: "USER" | "TEMP_USER" | "TENANT_ADMIN",
    context: AdminMutationContext,
  ) => Promise<ApprovedAccessRequest | void>;
  declineAccessRequest?: (actorUserId: string, userId: string, context: AdminMutationContext) => Promise<void>;
  updateUser?: (actorUserId: string, userId: string, patch: AdminUserUpdateInput, context: AdminMutationContext) => Promise<User | void>;
  deactivateUser?: (actorUserId: string, userId: string, context: AdminMutationContext) => Promise<User | void>;
  deleteUser?: (actorUserId: string, userId: string, context: AdminMutationContext) => Promise<void>;
  resetUserPassword?: (
    actorUserId: string,
    userId: string,
    payload: { password: string; temporary: boolean },
    context: AdminMutationContext,
  ) => Promise<void>;
  createGroup?: (actorUserId: string, payload: AdminGroupCreateInput, context: AdminMutationContext) => Promise<Group | void>;
  createGroups?: (
    actorUserId: string,
    payload: { groups: AdminGroupCreateInput[] },
    context: AdminMutationContext,
  ) => Promise<Group[] | void>;
  updateGroup?: (
    actorUserId: string,
    groupId: string,
    patch: AdminGroupUpdateInput,
    context: AdminMutationContext,
  ) => Promise<Group | void>;
  /** Resolves to the names of what was turned off because only this group had it. */
  deleteGroup?: (actorUserId: string, groupId: string, context: AdminMutationContext) => Promise<string[] | void>;
  setOwnGroupMembership?: (
    actorUserId: string,
    groupId: string,
    member: boolean,
    context: AdminMutationContext,
  ) => Promise<User | void>;
  deleteGroups?: (
    actorUserId: string,
    groupIds: string[],
    context: AdminMutationContext,
  ) => Promise<{ deletedGroupIds: string[]; turnedOff: string[] } | void>;
  /** The people of this workspace with how each one signs in. */
  listUsers?: (actorUserId: string, context: AdminMutationContext) => Promise<User[]>;
  resetUserTwoStep?: (actorUserId: string, userId: string, context: AdminMutationContext) => Promise<void>;
  signOutUser?: (actorUserId: string, userId: string, context: AdminMutationContext) => Promise<void>;
  getTwoStepPolicy?: (actorUserId: string, context: AdminMutationContext) => Promise<TwoStepPolicy>;
  setTwoStepPolicy?: (
    actorUserId: string,
    required: boolean,
    /** The version of the setting the change is based on; a newer one refuses it. */
    generation: number,
    context: AdminMutationContext,
  ) => Promise<TwoStepPolicy>;
  updateModelAccess?: (
    actorUserId: string,
    modelId: string,
    patch: ModelAccessPatch,
    context: AdminMutationContext & { model: ModelConfig },
  ) => Promise<ModelConfig | void>;
  listModelAccess?: (actorUserId: string, context: AdminMutationContext) => Promise<ModelConfig[] | void>;
  syncModelAccess?: (actorUserId: string, context: AdminMutationContext) => Promise<ModelConfig[] | void>;
  setToolEnabled?: (
    actorUserId: string,
    toolId: string,
    enabled: boolean,
    context: AdminMutationContext & { tool: ToolConfig },
  ) => Promise<Partial<ToolConfig> | void>;
  /** The provider sign-in address for a chat output action, with state the server signed. */
  getToolSignInUrl?: (actorUserId: string, toolId: string) => Promise<string>;
  setSsoEnforced?: (
    actorUserId: string,
    configId: string,
    enforced: boolean,
    context: AdminMutationContext & { config: SsoConfig },
  ) => Promise<Partial<SsoConfig> | void>;
  createSsoConfig?: (
    actorUserId: string,
    payload: AdminSsoConfigCreateRequest,
    context: AdminMutationContext,
  ) => Promise<SsoConfig | void>;
  updateSsoConfig?: (
    actorUserId: string,
    configId: string,
    payload: AdminSsoConfigUpdateRequest,
    context: AdminMutationContext & { config: SsoConfig },
  ) => Promise<SsoConfig | void>;
  deleteSsoConfig?: (actorUserId: string, configId: string, context: AdminMutationContext) => Promise<void>;
  testSsoConfig?: (actorUserId: string, configId: string, context: AdminMutationContext) => Promise<SsoTestResult | void>;
  listContentFilters?: (actorUserId: string, context: AdminMutationContext) => Promise<ContentFilter[] | void>;
  createContentFilter?: (
    actorUserId: string,
    payload: AdminContentFilterCreateRequest,
    context: AdminMutationContext,
  ) => Promise<ContentFilter | void>;
  updateContentFilter?: (
    actorUserId: string,
    filterId: string,
    payload: AdminContentFilterUpdateRequest,
    context: AdminMutationContext,
  ) => Promise<ContentFilter | void>;
  deleteContentFilter?: (actorUserId: string, filterId: string, context: AdminMutationContext) => Promise<void>;
  previewContentFilter?: (
    actorUserId: string,
    payload: { rules: ContentFilterRule[]; sample: string },
    context: AdminMutationContext,
  ) => Promise<ContentFilterPreviewResult | void>;
  setModelContentFilters?: (
    actorUserId: string,
    modelId: string,
    contentFilterIds: string[],
    context: AdminMutationContext,
  ) => Promise<ModelConfig | void>;
  createToolConfig?: (
    actorUserId: string,
    payload: AdminToolConfigCreateRequest,
    context: AdminMutationContext,
  ) => Promise<ToolConfigRecord | void>;
  updateToolConfig?: (
    actorUserId: string,
    toolId: string,
    payload: AdminToolConfigUpdateRequest,
    context: AdminMutationContext,
  ) => Promise<ToolConfigRecord | void>;
  deleteToolConfig?: (actorUserId: string, toolId: string, context: AdminMutationContext) => Promise<void>;
  previewToolScript?: (
    actorUserId: string,
    payload: { script: string; input: string; timeout_seconds: number },
    context: AdminMutationContext,
  ) => Promise<CustomScriptRunResult | void>;
  // Memory administration is governance only. Nothing here returns memory text.
  getMemoryPolicy?: (actorUserId: string, context: AdminMutationContext) => Promise<TenantMemoryPolicy | void>;
  updateMemoryPolicy?: (
    actorUserId: string,
    patch: TenantMemoryPolicyUpdateRequest,
    context: AdminMutationContext,
  ) => Promise<TenantMemoryPolicy | void>;
  getMemoryStats?: (actorUserId: string, context: AdminMutationContext) => Promise<MemoryUserStat[] | void>;
  purgeUserMemories?: (
    actorUserId: string,
    userId: string,
    context: AdminMutationContext,
  ) => Promise<{ removed: number } | void>;
  // Data retention governance. Policy plus a content-free tagged-thread list.
  getRetentionPolicy?: (
    actorUserId: string,
    context: AdminMutationContext,
  ) => Promise<TenantRetentionPolicy | void>;
  updateRetentionPolicy?: (
    actorUserId: string,
    patch: TenantRetentionPolicyUpdateRequest,
    context: AdminMutationContext,
  ) => Promise<TenantRetentionPolicy | void>;
  listRetentionThreads?: (
    actorUserId: string,
    context: AdminMutationContext,
  ) => Promise<RetentionTaggedThread[] | void>;
  runRetentionBatch?: (
    actorUserId: string,
    payload: RetentionBatchRequest,
    context: AdminMutationContext,
  ) => Promise<RetentionBatchResult | void>;
  /** Server-side response sentiment with user notes. */
  listChatFeedback?: (
    actorUserId: string,
    context: AdminMutationContext,
    page?: RecordPage,
  ) => Promise<ChatFeedbackRecord[] | void>;
  listIssueReports?: (
    actorUserId: string,
    context: AdminMutationContext,
  ) => Promise<IssueReportRecord[] | void>;
  loadIssueReportScreenshot?: (
    actorUserId: string,
    reportId: string,
  ) => Promise<Blob>;
};

export function AdminConsole({
  data,
  onDataChange,
  adminApi,
  connectorApi,
  supportApi,
  openDocumentationRequestKey,
  section,
  onSectionChange,
}: {
  data: BootstrapData;
  onDataChange: (updater: (current: BootstrapData) => BootstrapData) => void;
  adminApi?: AdminConsoleApi;
  /** Support tickets people send from Help › Report a problem. */
  supportApi?: SupportTicketsApi;
  /** Workspace connector switches, visibility, and credentials. */
  connectorApi?: ConnectorsPanelApi;
  openDocumentationRequestKey?: number;
  /** Route-driven section; when provided the tabs are controlled by the URL. */
  section?: AdminSection;
  onSectionChange?: (section: AdminSection) => void;
}) {
  const [localSection, setLocalSection] = useState<AdminSection>(section ?? "users");
  const activeSection: AdminSection = section ?? localSection;
  // Analytics, Audit, and Policies read their lists the first time they open,
  // then keep them fresh the same way as before.
  const openedSections = useOpenedSections(activeSection);
  const analyticsOpened = openedSections.has("analytics");
  const auditOpened = openedSections.has("audit");
  const activityOpened = analyticsOpened || auditOpened;
  const policiesOpened = openedSections.has("policies");
  /** User whose per-model access trace is open, if any. */
  const [traceUser, setTraceUser] = useState<{ id: string; name: string } | null>(null);
  // Mirrors the committed data so a mutation can capture the pre-optimistic
  // state synchronously and put it back when the server refuses the change.
  const dataRef = useRef(data);
  dataRef.current = data;
  const [selectedGroupId, setSelectedGroupId] = useState(defaultGroupFor(data)?.id ?? data.groups[0]?.id ?? "");
  const [userGroupFilter, setUserGroupFilter] = useState("all");
  const [userSearch, setUserSearch] = useState("");
  const [twoStepByUser, setTwoStepByUser] = useState<ReadonlyMap<string, boolean | null | undefined>>(new Map());
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [selectedGroupIdsForRemoval, setSelectedGroupIdsForRemoval] = useState<string[]>([]);
  const [showInvite, setShowInvite] = useState(false);
  const [showGroupCreate, setShowGroupCreate] = useState(false);
  const [invite, setInvite] = useState({ name: "", email: "", role: "USER" as Role });
  const [accessReviewRoles, setAccessReviewRoles] = useState<Record<string, "USER" | "TEMP_USER" | "TENANT_ADMIN">>({});
  const [groupDraft, setGroupDraft] = useState(emptyGroupDraft(data.currentTenant.id));
  const [bulkUserText, setBulkUserText] = useState("");
  const [modelAccessSearch, setModelAccessSearch] = useState("");
  const [modelStatusFilter, setModelStatusFilter] = useState<ModelStatusFilter>("all");
  const [modelProviderFilter, setModelProviderFilter] = useState<string[]>([]);
  const [modelLabFilter, setModelLabFilter] = useState<string[]>([]);
  const [modelRouteFilter, setModelRouteFilter] = useState("");
  const [openModelColumnFilter, setOpenModelColumnFilter] = useState<"provider" | "lab" | "route" | null>(null);
  const [openModelGroupId, setOpenModelGroupId] = useState<string | null>(null);
  const [actionStatus, setActionStatus] = useState<ActionStatus | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [ssoTestResults, setSsoTestResults] = useState<Record<string, SsoTestResult>>({});
  const [showSsoCreate, setShowSsoCreate] = useState(false);
  const [showDocumentation, setShowDocumentation] = useState(false);
  const [passwordTarget, setPasswordTarget] = useState<{ user: User; reason?: string } | null>(null);
  const [approvedAccessUser, setApprovedAccessUser] = useState<User | null>(null);
  const { ask, confirmDialog } = useConfirmDialog();
  const [filterModelId, setFilterModelId] = useState<string | null>(null);
  const [toolBuilder, setToolBuilder] = useState<{ open: boolean; tool: ToolConfig | null }>({
    open: false,
    tool: null,
  });

  const [auditTrail, setAuditTrail] = useState<AuditEvent[] | null>(null);
  const [auditTrailError, setAuditTrailError] = useState<string | null>(null);
  const [auditTrailRefreshToken, setAuditTrailRefreshToken] = useState(0);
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
  const [chatFeedback, setChatFeedback] = useState<ChatFeedbackEvent[]>(() => loadChatFeedback());
  const [serverFeedback, setServerFeedback] = useState<ChatFeedbackRecord[] | null>(null);
  const [feedbackRefreshTick, setFeedbackRefreshTick] = useState(0);
  const [feedbackPreview, setFeedbackPreview] = useState<FeedbackDisplayItem | null>(null);
  const [issueReports, setIssueReports] = useState<IssueReportRecord[]>([]);
  const [issueReportPreview, setIssueReportPreview] = useState<IssueReportRecord | null>(null);

  const [memoryPolicy, setMemoryPolicy] = useState<TenantMemoryPolicy | null>(data.memoryPolicy ?? null);
  const [memoryStats, setMemoryStats] = useState<MemoryUserStat[] | null>(null);
  const [memoryError, setMemoryError] = useState<string | null>(null);
  const [memoryRefreshToken, setMemoryRefreshToken] = useState(0);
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
  // The full governance panels stay hidden when service policy has not made
  // memory available, so admins are never offered a control that cannot act.
  const memoryTabVisible = Boolean(data.platformSettings?.memory_enabled);

  const previewTenantSlug = matterTenantSlug(data);
  const mutationContext = useMemo<AdminMutationContext>(
    () => ({ actor: data.me, tenantId: data.currentTenant.id, tenantSlug: previewTenantSlug }),
    [data.currentTenant.id, data.me, previewTenantSlug],
  );
  // An owner who has not picked a workspace has no setting to change.
  const twoStepPolicyApi = useMemo(() => {
    const { getTwoStepPolicy, setTwoStepPolicy } = adminApi ?? {};
    if (!getTwoStepPolicy || !setTwoStepPolicy || data.noTenantInScope) return null;
    return {
      load: () => getTwoStepPolicy(mutationContext.actor.id, mutationContext),
      save: (required: boolean, generation: number) =>
        setTwoStepPolicy(mutationContext.actor.id, required, generation, mutationContext),
    };
  }, [adminApi, data.noTenantInScope, mutationContext]);
  const filterDialogApi = useMemo<ModelFilterDialogApi | null>(() => {
    const api = adminApi;
    if (
      !api?.listContentFilters ||
      !api.createContentFilter ||
      !api.updateContentFilter ||
      !api.deleteContentFilter ||
      !api.previewContentFilter ||
      !api.setModelContentFilters
    ) {
      return null;
    }
    const requireResult = <T,>(result: T | void, what: string): T => {
      if (result === undefined) throw new Error(`The admin API did not return ${what}.`);
      return result;
    };
    return {
      listFilters: async () => (await api.listContentFilters!(data.me.id, mutationContext)) ?? [],
      createFilter: async (payload) =>
        requireResult(await api.createContentFilter!(data.me.id, payload, mutationContext), "the saved filter"),
      updateFilter: async (filterId, payload) =>
        requireResult(
          await api.updateContentFilter!(data.me.id, filterId, payload, mutationContext),
          "the saved filter",
        ),
      deleteFilter: async (filterId) => {
        await api.deleteContentFilter!(data.me.id, filterId, mutationContext);
      },
      previewFilter: async (rules, sample) =>
        requireResult(
          await api.previewContentFilter!(data.me.id, { rules, sample }, mutationContext),
          "the test result",
        ),
      setModelFilters: async (modelId, filterIds) =>
        requireResult(
          await api.setModelContentFilters!(data.me.id, modelId, filterIds, mutationContext),
          "the updated model",
        ),
    };
  }, [adminApi, data.me.id, mutationContext]);
  const toolBuilderApi = useMemo<CustomToolBuilderApi | null>(() => {
    const api = adminApi;
    if (!api?.createToolConfig || !api.updateToolConfig || !api.previewToolScript) return null;
    const requireResult = <T,>(result: T | void, what: string): T => {
      if (result === undefined) throw new Error(`The admin API did not return ${what}.`);
      return result;
    };
    return {
      createTool: async (payload) =>
        requireResult(await api.createToolConfig!(data.me.id, payload, mutationContext), "the saved tool"),
      updateTool: async (toolId, payload) =>
        requireResult(await api.updateToolConfig!(data.me.id, toolId, payload, mutationContext), "the saved tool"),
      previewScript: async (payload) =>
        requireResult(await api.previewToolScript!(data.me.id, payload, mutationContext), "the test result"),
    };
  }, [adminApi, data.me.id, mutationContext]);
  const filterDialogModel = filterModelId
    ? (data.models.find((model) => model.id === filterModelId) ?? null)
    : null;
  const listPromptActivity = adminApi?.listPromptActivity;
  const listThreadPromptActivity = adminApi?.listThreadPromptActivity;
  const listSecurityAlerts = adminApi?.listSecurityAlerts;
  const loadedModelCatalogKey = useRef<string | null>(null);
  const selectedGroup = data.groups.find((group) => group.id === selectedGroupId) ?? defaultGroupFor(data) ?? data.groups[0];
  const defaultGroup = defaultGroupFor(data);
  const roleOptions = assignableRoles(data.me);
  const pendingAccessRequests = useMemo(
    () => data.visibleUsers.filter((user) => user.access_request_status === "pending" && !user.active),
    [data.visibleUsers],
  );
  const accessApprovalRoles = useMemo<Array<"USER" | "TEMP_USER" | "TENANT_ADMIN">>(
    () => [
      "USER",
      "TEMP_USER",
      ...(data.me.role === "PLATFORM_OWNER" || data.platformSettings?.tenant_admins_can_create_admins
        ? (["TENANT_ADMIN"] as const)
        : []),
    ],
    [data.me.role, data.platformSettings?.tenant_admins_can_create_admins],
  );
  const pendingUserCount = useMemo(
    () => data.visibleUsers.filter((user) => user.access_request_status !== "pending" && isPendingPlatformUser(user)).length,
    [data.visibleUsers],
  );
  const adminVisibleModels = useMemo(() => data.models.filter((model) => model.platform_enabled), [data.models]);
  const modelAccessSearchTerm = modelAccessSearch.trim().toLowerCase();
  const activeModelCount = useMemo(
    () => adminVisibleModels.filter((model) => model.group_ids.length > 0).length,
    [adminVisibleModels],
  );
  const modelRouteTerm = modelRouteFilter.trim().toLowerCase();
  const modelAccessFacetBaseModels = useMemo(() => {
    const statusModels =
      modelStatusFilter === "all"
        ? adminVisibleModels
        : adminVisibleModels.filter((model) => (model.group_ids.length > 0) === (modelStatusFilter === "enabled"));
    const matchingModels = modelAccessSearchTerm
      ? statusModels.filter((model) => modelNameMatchesSearch(model, modelAccessSearchTerm))
      : statusModels;
    return modelRouteTerm
      ? matchingModels.filter((model) =>
          (model.upstream_model_id ?? model.name).toLowerCase().includes(modelRouteTerm),
        )
      : matchingModels;
  }, [adminVisibleModels, modelAccessSearchTerm, modelRouteTerm, modelStatusFilter]);
  const modelProviderOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const model of modelAccessFacetBaseModels) {
      if (modelLabFilter.length > 0 && !modelLabFilter.includes(modelLabLabel(model))) continue;
      counts.set(model.provider_name, (counts.get(model.provider_name) ?? 0) + 1);
    }
    for (const value of modelProviderFilter) {
      if (!counts.has(value)) counts.set(value, 0);
    }
    return [...counts.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  }, [modelAccessFacetBaseModels, modelLabFilter, modelProviderFilter]);
  const modelLabOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const model of modelAccessFacetBaseModels) {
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
  }, [modelAccessFacetBaseModels, modelProviderFilter, modelLabFilter]);
  const filteredAdminVisibleModels = useMemo(
    () =>
      modelAccessFacetBaseModels.filter(
        (model) =>
          (modelProviderFilter.length === 0 || modelProviderFilter.includes(model.provider_name)) &&
          (modelLabFilter.length === 0 || modelLabFilter.includes(modelLabLabel(model))),
      ),
    [modelAccessFacetBaseModels, modelProviderFilter, modelLabFilter],
  );
  const hasModelAccessGroups = data.groups.length > 0;
  const displayedUsers = useMemo(() => {
    // Defense in depth: platform owners are filtered server-side, but never render
    // them in the tenant user list even if a stale payload includes one.
    const tenantUsers = data.visibleUsers.filter(
      (user) => user.role !== "PLATFORM_OWNER" && user.access_request_status !== "pending",
    );
    return tenantUsers.filter(
      (user) =>
        (userGroupFilter === "all" || user.group_ids.includes(userGroupFilter)) && matchesPerson(user, userSearch),
    );
  }, [data.visibleUsers, userGroupFilter, userSearch]);
  const adminTabs = useMemo(
    () => [
      "Users",
      "Groups",
      "Model Access",
      "Connections",
      "SSO",
      "Analytics",
      ...(supportApi ? ["Reports"] : []),
      "Policies",
      "Datasets",
      "Audit",
      "Alerts",
    ],
    [supportApi],
  );
  const adminAuditUsers = useMemo(
    () =>
      [...data.visibleUsers]
        .filter(
          (user) =>
            user.role !== "PLATFORM_OWNER" &&
            (data.me.role === "PLATFORM_OWNER" || user.id === data.me.id || user.role !== "TENANT_ADMIN"),
        )
        .sort((a, b) => a.display_name.localeCompare(b.display_name) || a.email.localeCompare(b.email)),
    [data.me.id, data.me.role, data.visibleUsers],
  );
  const adminVisibleUserIds = useMemo(() => new Set(adminAuditUsers.map((user) => user.id)), [adminAuditUsers]);
  const adminAuditUserOptions = useMemo(
    () => adminAuditUsers.map((user) => ({ id: user.id, label: user.display_name || user.email })),
    [adminAuditUsers],
  );
  const promptScopeUser =
    promptScope.userIds.length === 1
      ? (adminAuditUsers.find((user) => user.id === promptScope.userIds[0]) ?? null)
      : null;
  const usageScopeUser =
    usageScope.userIds.length === 1
      ? (adminAuditUsers.find((user) => user.id === usageScope.userIds[0]) ?? null)
      : null;
  const selectedUsageUserIds = usageScope.userIds;
  const adminVisibleAuditTrailRows = useMemo(
    () => (auditTrail ?? []).filter((item) => item.actor_role !== "PLATFORM_OWNER"),
    [auditTrail],
  );
  const runtimeThreadList = useMemo(
    () => (activeSection === "analytics" ? runtimeThreadIds(adminVisibleAuditTrailRows) : []),
    [activeSection, adminVisibleAuditTrailRows],
  );
  const listRuntimeThreadTitles = useMemo(() => {
    const listThreadTitles = adminApi?.listThreadTitles;
    if (!listThreadTitles) return undefined;
    return (threadIds: string[]) => listThreadTitles(data.me.id, threadIds, mutationContext);
  }, [adminApi?.listThreadTitles, data.me.id, mutationContext]);
  const runtimeThreadTitles = useThreadTitles(runtimeThreadList, listRuntimeThreadTitles);
  const modelName = useMemo(() => modelNameLookup(data.models), [data.models]);
  const runtimeAuditRows = useMemo(
    () =>
      runtimeRecordsFromAudit(adminVisibleAuditTrailRows, {
        threadTitles: runtimeThreadTitles,
        modelName,
        formatTime: formatAdminAuditTimestamp,
      }),
    [adminVisibleAuditTrailRows, modelName, runtimeThreadTitles],
  );
  const filteredRuntimeAuditRows = useMemo(
    () => runtimeAuditRows.filter((item) => sectionScopeMatch(runtimeScope, item.executedAt, item.actorId)),
    [runtimeScope, runtimeAuditRows],
  );
  // Server records (every user and device) win; the browser-local trail is
  // a fallback when the endpoint is not connected.
  const feedbackSource: FeedbackDisplayItem[] = serverFeedback ?? chatFeedback;
  const feedbackPreviewText = useMemo(() => previewTextByItem(feedbackSource), [feedbackSource]);
  const scopedChatFeedback = useMemo(
    () => feedbackSource.filter((item) => adminVisibleUserIds.has(item.user_id)),
    [adminVisibleUserIds, feedbackSource],
  );
  const filteredChatFeedback = useMemo(
    () => scopedChatFeedback.filter((item) => sectionScopeMatch(feedbackScope, item.created_at, item.user_id)),
    [feedbackScope, scopedChatFeedback],
  );
  const positiveFeedback = filteredChatFeedback.filter((item) => item.rating === "positive");
  const negativeFeedback = filteredChatFeedback.filter((item) => item.rating === "negative");
  const scopedIssueReports = useMemo(
    () => issueReports.filter((item) => adminVisibleUserIds.has(item.user_id)),
    [adminVisibleUserIds, issueReports],
  );
  const filteredIssueReports = useMemo(
    () => scopedIssueReports.filter((item) => sectionScopeMatch(feedbackScope, item.created_at, item.user_id)),
    [feedbackScope, scopedIssueReports],
  );
  const chatRuntimeRows = filteredRuntimeAuditRows.filter((item) => item.surface === "chat");
  const draftRuntimeRows = filteredRuntimeAuditRows.filter((item) => item.surface === "draft");
  const promptActivityRows = useMemo(
    () => (promptActivity ?? []).filter((item) => adminVisibleUserIds.has(item.user_id)),
    [adminVisibleUserIds, promptActivity],
  );
  const securityAlertRows = useMemo(
    () => (securityAlerts ?? []).filter((item) => adminVisibleUserIds.has(item.user_id)),
    [adminVisibleUserIds, securityAlerts],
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
    () => securityAlertRows.filter((item) => sectionScopeMatch(securityScope, item.created_at, item.user_id)),
    [securityScope, securityAlertRows],
  );
  const auditTrailRows = useMemo(
    () => adminVisibleAuditTrailRows.filter((item) => sectionScopeMatch(trailScope, item.created_at, item.actor_id)),
    [adminVisibleAuditTrailRows, trailScope],
  );
  const usageRecordsInScope = useMemo(
    () =>
      usageRecords.filter((record) =>
        timestampInDateRange(record.created_at, usageScope.fromDate, usageScope.throughDate),
      ),
    [usageRecords, usageScope],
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
    const api = adminApi;
    if (
      !api?.listAlertRules ||
      !api.createAlertRule ||
      !api.updateAlertRule ||
      !api.deleteAlertRule ||
      !api.listAlertNotifications
    ) {
      return undefined;
    }
    return {
      listRules: () => api.listAlertRules!(data.me.id, mutationContext),
      createRule: (payload: AlertRuleCreateRequest) => api.createAlertRule!(data.me.id, payload, mutationContext),
      updateRule: (ruleId: string, patch: AlertRuleUpdateRequest) =>
        api.updateAlertRule!(data.me.id, ruleId, patch, mutationContext),
      deleteRule: (ruleId: string) => api.deleteAlertRule!(data.me.id, ruleId, mutationContext),
      listNotifications: (page) => api.listAlertNotifications!(data.me.id, mutationContext, page),
      setNotificationArchived: api.setAlertNotificationArchived
        ? (notificationId: string, archived: boolean) =>
            api.setAlertNotificationArchived!(data.me.id, notificationId, archived, mutationContext)
        : undefined,
      getEmailStatus: api.getAlertEmailStatus
        ? () => api.getAlertEmailStatus!(data.me.id, mutationContext)
        : undefined,
    };
  }, [adminApi, data.me.id, mutationContext]);
  const alertActorOptions = useMemo(
    () => adminAuditUsers.map((user) => ({ id: user.id, label: user.display_name || user.email })),
    [adminAuditUsers],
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
  const exports = consoleExports({
    lists: {
      auditEvents: adminApi?.listAuditEvents && ((page) => adminApi.listAuditEvents!(data.me.id, mutationContext, page)),
      promptActivity:
        adminApi?.listPromptActivity &&
        ((userId, page) => adminApi.listPromptActivity!(data.me.id, userId, mutationContext, page)),
      usageRecords:
        adminApi?.listUsageRecords &&
        ((page) => adminApi.listUsageRecords!(data.me.id, selectedUsageUserIds, mutationContext, page)),
      chatFeedback:
        adminApi?.listChatFeedback && ((page) => adminApi.listChatFeedback!(data.me.id, mutationContext, page)),
    },
    scopes: { trail: trailScope, runtime: runtimeScope, prompts: promptScope, usage: usageScope, feedback: feedbackScope },
    showsEvent: (event) => event.actor_role !== "PLATFORM_OWNER",
    showsPerson: (userId) => adminVisibleUserIds.has(userId),
    matchesTrail: matchesTrailFilters,
    toRuntimeRows: (events) =>
      runtimeRecordsFromAudit(events, {
        threadTitles: runtimeThreadTitles,
        modelName,
        formatTime: formatAdminAuditTimestamp,
      }),
  });
  const promptActivityExportLabel = promptScopeUser
    ? `${promptScopeUser.display_name} prompt activity`
    : promptScope.userIds.length > 1
      ? "selected users prompt activity"
    : "all admin and user prompt activity";
  const promptActivityFilename = `aperture-admin-prompt-activity-${
    scopeFilenamePart(promptScope, adminAuditUserOptions) || "all-admin-users"
  }`;
  const modelActivityRows = useMemo(() => buildPromptModelActivityRows(analyticsPromptActivityRows), [analyticsPromptActivityRows]);
  const promptUsageTrendRows = useMemo(() => buildPromptUsageTrendRows(analyticsPromptActivityRows), [analyticsPromptActivityRows]);
  const promptUserRows = useMemo(() => buildPromptUserRows(analyticsPromptActivityRows), [analyticsPromptActivityRows]);
  const modelActivityLinePoints = useMemo(
    () => promptUsageTrendPoints(promptUsageTrendRows),
    [promptUsageTrendRows],
  );
  const unacknowledgedSecurityAlerts = auditSecurityAlerts.filter((alert) => !alert.acknowledged);
  const adminAuditSummary = useMemo(
    () => adminAuditSummaryCards(data, securityAlertRows, adminVisibleAuditTrailRows, promptActivityRows),
    [securityAlertRows, adminVisibleAuditTrailRows, data, promptActivityRows],
  );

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

  useEffect(() => {
    const listChatFeedback = adminApi?.listChatFeedback;
    if (!listChatFeedback || !analyticsOpened) return;
    let active = true;
    Promise.resolve(listChatFeedback(data.me.id, mutationContext))
      .then((records) => {
        if (active && records) setServerFeedback(records);
      })
      .catch(() => {
        // Server sentiment is additive; the browser-local view still renders.
      });
    return () => {
      active = false;
    };
  }, [adminApi?.listChatFeedback, analyticsOpened, auditTrailRefreshToken, data.me, feedbackRefreshTick, mutationContext]);

  useEffect(() => {
    const listUsers = adminApi?.listUsers;
    if (!listUsers || activeSection !== "users") return;
    let active = true;
    listUsers(data.me.id, mutationContext)
      .then((users) => {
        if (active) setTwoStepByUser(new Map(users.map((user) => [user.id, user.two_step_verification])));
      })
      .catch(() => {
        // The list of people is already on screen; it only says less about each.
      });
    return () => {
      active = false;
    };
  }, [activeSection, adminApi?.listUsers, data.me, mutationContext]);

  useEffect(() => {
    const listIssueReports = adminApi?.listIssueReports;
    if (!listIssueReports || !analyticsOpened) return;
    let active = true;
    Promise.resolve(listIssueReports(data.me.id, mutationContext))
      .then((records) => {
        if (active && records) setIssueReports(records);
      })
      .catch(() => {
        // Issue reporting is additive to analytics; other panels stay usable.
      });
    return () => {
      active = false;
    };
  }, [adminApi?.listIssueReports, analyticsOpened, auditTrailRefreshToken, data.me, mutationContext]);

  useEffect(() => {
    const listAuditEvents = adminApi?.listAuditEvents;
    if (!listAuditEvents || !activityOpened) return;
    let active = true;
    listAuditEvents(data.me.id, { actor: data.me, tenantId: data.currentTenant.id })
      .then((events) => {
        if (!active || !events) return;
        setAuditTrail(events);
        setAuditTrailError(null);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setAuditTrailError(errorMessage(error));
      });
    return () => {
      active = false;
    };
  }, [activityOpened, adminApi?.listAuditEvents, data.currentTenant.id, data.me, auditTrailRefreshToken]);

  useEffect(() => {
    const listPromptActivity = adminApi?.listPromptActivity;
    if (!listPromptActivity || !activityOpened) return;
    let active = true;
    Promise.resolve(listPromptActivity(data.me.id, undefined, mutationContext))
      .then((records) => {
        if (!active || !records) return;
        setPromptActivity(records);
        setPromptActivityError(null);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setPromptActivityError(errorMessage(error));
      });
    return () => {
      active = false;
    };
  }, [activityOpened, adminApi?.listPromptActivity, auditTrailRefreshToken, data.me, mutationContext]);

  useEffect(() => {
    const listSecurityAlerts = adminApi?.listSecurityAlerts;
    if (!listSecurityAlerts || !auditOpened) return;
    let active = true;
    Promise.resolve(listSecurityAlerts(data.me.id, undefined, mutationContext))
      .then((alerts) => {
        if (!active || !alerts) return;
        setSecurityAlerts(alerts);
        setSecurityAlertsError(null);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setSecurityAlertsError(errorMessage(error));
      });
    return () => {
      active = false;
    };
  }, [adminApi?.listSecurityAlerts, auditOpened, auditTrailRefreshToken, data.me, mutationContext]);

  useEffect(() => {
    const getUsageSummary = adminApi?.getUsageSummary;
    if (!getUsageSummary || !analyticsOpened) return;
    let active = true;
    Promise.resolve(
      getUsageSummary(
        data.me.id,
        {
          targetUserIds: selectedUsageUserIds,
          fromDate: usageScope.fromDate || undefined,
          throughDate: usageScope.throughDate || undefined,
        },
        mutationContext,
      ),
    )
      .then((summary) => {
        if (!active || !summary) return;
        setUsageSummary(summary);
        setUsageError(null);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setUsageError(errorMessage(error));
      });
    return () => {
      active = false;
    };
  }, [
    adminApi?.getUsageSummary,
    analyticsOpened,
    auditTrailRefreshToken,
    data.me,
    mutationContext,
    selectedUsageUserIds,
    usageScope,
  ]);

  useEffect(() => {
    const listUsageRecords = adminApi?.listUsageRecords;
    if (!listUsageRecords || !analyticsOpened) return;
    let active = true;
    Promise.resolve(listUsageRecords(data.me.id, selectedUsageUserIds, mutationContext))
      .then((records) => {
        if (!active || !records) return;
        setUsageRecords(records);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setUsageError(errorMessage(error));
      });
    return () => {
      active = false;
    };
  }, [adminApi?.listUsageRecords, analyticsOpened, auditTrailRefreshToken, data.me, mutationContext, selectedUsageUserIds]);

  useEffect(() => {
    if (!memoryTabVisible || !policiesOpened) return;
    const getMemoryPolicy = adminApi?.getMemoryPolicy;
    const getMemoryStats = adminApi?.getMemoryStats;
    if (!getMemoryPolicy && !getMemoryStats) return;
    let active = true;
    Promise.all([
      getMemoryPolicy ? getMemoryPolicy(data.me.id, mutationContext) : Promise.resolve(undefined),
      getMemoryStats ? getMemoryStats(data.me.id, mutationContext) : Promise.resolve(undefined),
    ])
      .then(([policy, stats]) => {
        if (!active) return;
        if (policy) setMemoryPolicy(policy);
        if (stats) setMemoryStats(stats);
        setMemoryError(null);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setMemoryError(errorMessage(error));
      });
    return () => {
      active = false;
    };
  }, [
    adminApi?.getMemoryPolicy,
    adminApi?.getMemoryStats,
    data.me,
    memoryRefreshToken,
    memoryTabVisible,
    mutationContext,
    policiesOpened,
  ]);

  useEffect(() => {
    const getRetentionPolicy = adminApi?.getRetentionPolicy;
    const listRetentionThreads = adminApi?.listRetentionThreads;
    if ((!getRetentionPolicy && !listRetentionThreads) || !auditOpened) return;
    let active = true;
    Promise.all([
      getRetentionPolicy ? getRetentionPolicy(data.me.id, mutationContext) : Promise.resolve(undefined),
      listRetentionThreads
        ? listRetentionThreads(data.me.id, mutationContext)
        : Promise.resolve(undefined),
    ])
      .then(([policy, tagged]) => {
        if (!active) return;
        if (policy) setRetentionPolicy(policy);
        if (tagged) setRetentionTagged(tagged);
        setRetentionError(null);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setRetentionError(errorMessage(error));
      });
    return () => {
      active = false;
    };
  }, [
    adminApi?.getRetentionPolicy,
    adminApi?.listRetentionThreads,
    auditOpened,
    data.me,
    retentionRefreshToken,
    mutationContext,
  ]);

  useEffect(() => {
    const listModelAccess = adminApi?.listModelAccess;
    const loadKey = `${data.me.id}:${data.currentTenant.id}`;
    if (!listModelAccess || loadedModelCatalogKey.current === loadKey) return;
    loadedModelCatalogKey.current = loadKey;
    let active = true;
    listModelAccess(data.me.id, { actor: data.me, tenantId: data.currentTenant.id })
      .then((models) => {
        if (!active || !models) return;
        onDataChange((current) => ({
          ...current,
          models: mergeSyncedModelCatalog(current.models, models),
        }));
      })
      .catch(() => {
        loadedModelCatalogKey.current = null;
      });
    return () => {
      active = false;
    };
  }, [adminApi?.listModelAccess, data.currentTenant.id, data.me, onDataChange]);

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

  async function runAdminMutation<T>({
    pendingKey,
    helper,
    optimistic,
    reconcile,
    localMessage,
    syncMessage,
    successMessage,
    failureMessage,
  }: AdminMutationOptions<T>) {
    // These controls govern real access. A toggle that stays flipped after the
    // server refused the change tells an administrator that a permission was
    // granted when it was not, so every failure path restores what the server
    // actually holds.
    const snapshot = dataRef.current;
    const revert = () => onDataChange(() => snapshot);

    optimistic();
    if (!helper) {
      revert();
      setActionStatus({ tone: "danger", message: localMessage });
      return;
    }

    setPendingAction(pendingKey);
    setActionStatus({ tone: "info", message: syncMessage });
    try {
      const result = await helper();
      if (result) reconcile?.(result);
      setActionStatus({
        tone: "success",
        message: typeof successMessage === "function" ? successMessage(result) : successMessage,
      });
    } catch (error) {
      revert();
      setActionStatus({
        tone: "danger",
        message: `${failureMessage} ${errorMessage(error)} Nothing was changed.`,
      });
    } finally {
      setPendingAction((current) => (current === pendingKey ? null : current));
    }
  }

  function applyUserPatch(userId: string, patch: Partial<User>) {
    onDataChange((current) => ({
      ...current,
      users: current.users.map((user) => (user.id === userId ? { ...user, ...patch } : user)),
      visibleUsers: current.visibleUsers.map((user) => (user.id === userId ? { ...user, ...patch } : user)),
    }));
  }

  function applyGroupPatch(groupId: string, patch: Partial<Group>) {
    onDataChange((current) => ({
      ...current,
      groups: current.groups.map((group) => (group.id === groupId ? { ...group, ...patch } : group)),
    }));
  }

  function applyToolPatch(toolId: string, patch: Partial<ToolConfig>) {
    onDataChange((current) => ({
      ...current,
      tools: current.tools.map((tool) => (tool.id === toolId ? { ...tool, ...patch } : tool)),
    }));
  }

  function applySsoPatch(configId: string, patch: Partial<SsoConfig>) {
    onDataChange((current) => ({
      ...current,
      ssoConfigs: current.ssoConfigs.map((config) => (config.id === configId ? { ...config, ...patch } : config)),
    }));
  }

  async function addUser() {
    const email = invite.email.trim();
    const name = invite.name.trim() || email.split("@")[0] || "New User";
    if (!email) return;
    if (!selectedGroup) {
      setActionStatus({
        tone: "warning",
        message: "Pick a starting group first — create one on the Groups tab if none exist yet.",
      });
      return;
    }
    const payload: AdminUserCreateInput = {
      tenant_id: scopedTenantId(data),
      email,
      display_name: name,
      role: invite.role,
      group_ids: [selectedGroup.id],
      active: true,
    };
    const createUser = adminApi?.createUser;

    if (!createUser) {
      setActionStatus({ tone: "danger", message: "Unable to create accounts right now because the service is unavailable." });
      return;
    }

    setPendingAction("add-user");
    setActionStatus({ tone: "info", message: "Creating account..." });
    try {
      const createdUser = await createUser(data.me.id, payload, mutationContext);
      if (!createdUser) throw new Error("The server did not return the new account. Please refresh and try again.");
      onDataChange((current) => ({
        ...current,
        users: upsertUsers(current.users, createdUser),
        visibleUsers: upsertUsers(current.visibleUsers, createdUser),
        groups: current.groups.map((group) =>
          group.id === selectedGroup.id ? { ...group, user_count: group.user_count + 1 } : group,
        ),
      }));
      setInvite({ name: "", email: "", role: "USER" });
      setShowInvite(false);
      setActionStatus({ tone: "success", message: `${createdUser.display_name} was created through the admin API.` });
    } catch (error) {
      setActionStatus({
        tone: "danger",
        message: `User was not created. ${errorMessage(error)}`,
      });
    } finally {
      setPendingAction(null);
    }
  }

  async function approveAccessRequest(target: User) {
    const approve = adminApi?.approveAccessRequest;
    if (!approve) {
      setActionStatus({ tone: "danger", message: "Unable to approve access requests right now because the service is unavailable." });
      return;
    }
    const role = accessReviewRoles[target.id] ?? "USER";
    setPendingAction(`approve-access-${target.id}`);
    setActionStatus({ tone: "info", message: `Approving ${target.display_name}'s access request...` });
    try {
      const approved = await approve(data.me.id, target.id, role, mutationContext);
      if (!approved) throw new Error("The server did not return the approved account. Please refresh and try again.");
      onDataChange((current) => ({
        ...current,
        users: upsertUsers(current.users, approved),
        visibleUsers: upsertUsers(current.visibleUsers, approved),
        groups: current.groups.map((group) =>
          approved.group_ids.includes(group.id) ? { ...group, user_count: group.user_count + 1 } : group,
        ),
      }));
      setActionStatus({
        tone: "success",
        message:
          role === "TEMP_USER"
            ? `${approved.display_name} was approved as a Temp User with Luna-only access and a 30,000-token grant.`
            : `${approved.display_name} was approved as ${ROLE_LABELS[role]}.`,
      });
      setApprovedAccessUser(approved);
      if (passwordResetAllowed(approved) && adminApi?.resetUserPassword && approved.temporary_password_needed !== false) {
        setPasswordTarget({ user: approved, reason: signInNeededReason(approved, data.ssoConfigs) });
      }
    } catch (error) {
      setActionStatus({ tone: "danger", message: `Access was not approved. ${errorMessage(error)}` });
    } finally {
      setPendingAction(null);
    }
  }

  async function declineAccessRequest(target: User) {
    const decline = adminApi?.declineAccessRequest;
    if (!decline) {
      setActionStatus({ tone: "danger", message: "Unable to decline access requests right now because the service is unavailable." });
      return;
    }
    setPendingAction(`decline-access-${target.id}`);
    try {
      await decline(data.me.id, target.id, mutationContext);
      onDataChange((current) => ({
        ...current,
        users: current.users.filter((user) => user.id !== target.id),
        visibleUsers: current.visibleUsers.filter((user) => user.id !== target.id),
      }));
      setActionStatus({ tone: "success", message: `${target.display_name}'s access request was declined.` });
    } catch (error) {
      setActionStatus({ tone: "danger", message: `The request was not declined. ${errorMessage(error)}` });
    } finally {
      setPendingAction(null);
    }
  }

  /* Mirrors the API's scoping: owners may set any non-owner password; admins
   * only regular users' — never other admins, owners, or themselves. */
  function passwordResetAllowed(target: User): boolean {
    if (target.id === data.me.id || target.role === "PLATFORM_OWNER" || !target.active) return false;
    if (data.me.role === "PLATFORM_OWNER") return true;
    return data.me.role === "TENANT_ADMIN" && ROLE_ORDER.includes(target.role);
  }

  async function resetPassword(target: User, password: string, temporary: boolean) {
    const resetUserPassword = adminApi?.resetUserPassword;
    if (!resetUserPassword) {
      throw new Error("Password changes are not available right now.");
    }
    await resetUserPassword(data.me.id, target.id, { password, temporary }, mutationContext);
    // The API flips the account to local sign-in so the password is usable.
    onDataChange((current) => ({
      ...current,
      users: current.users.map((user) => (user.id === target.id ? { ...user, auth_method: "local" } : user)),
      visibleUsers: current.visibleUsers.map((user) =>
        user.id === target.id ? { ...user, auth_method: "local" } : user,
      ),
    }));
    setApprovedAccessUser((current) => (current?.id === target.id ? null : current));
    setActionStatus({
      tone: "success",
      message: `${target.display_name}'s ${temporary ? "temporary " : ""}password was set through the admin API.`,
    });
  }

  function withSignInState(user: User): User {
    return { ...user, two_step_verification: twoStepByUser.get(user.id) };
  }

  /** What this administrator may do about how a person signs in. */
  function personActions(user: User): PersonActions {
    const resetTwoStep = adminApi?.resetUserTwoStep;
    const signOut = adminApi?.signOutUser;
    return {
      onSignOut:
        signOut && user.active && user.id !== data.me.id && canModifyUser(data.me, user)
          ? () => ask(signOutEverywhereQuestion(user, () => signOutEverywhere(user, signOut)))
          : undefined,
      onResetTwoStep:
        resetTwoStep && passwordResetAllowed(user)
          ? () => ask(resetTwoStepQuestion(user, () => resetTwoStepFor(user, resetTwoStep)))
          : undefined,
    };
  }

  async function signOutEverywhere(user: User, signOut: NonNullable<AdminConsoleApi["signOutUser"]>) {
    await signOut(data.me.id, user.id, mutationContext);
    setActionStatus({ tone: "success", message: `${user.display_name} is signed out everywhere.` });
  }

  async function resetTwoStepFor(user: User, reset: NonNullable<AdminConsoleApi["resetUserTwoStep"]>) {
    await reset(data.me.id, user.id, mutationContext);
    setTwoStepByUser((current) => new Map(current).set(user.id, false));
    setActionStatus({
      tone: "success",
      message: `Two-step verification was reset for ${user.display_name}. They can sign in again without a code.`,
    });
  }

  function askDeactivateSelected() {
    // Only people on screen: a search or group filter must not hide who this changes.
    const targetUsers = displayedUsers.filter(
      (user) => selectedUserIds.includes(user.id) && user.active && canModifyUser(data.me, user),
    );
    if (targetUsers.length) ask(deactivatePeopleQuestion(targetUsers, () => deactivateUsers(targetUsers)));
  }

  async function deactivateUsers(targetUsers: User[]) {
    const deactivateUser = adminApi?.deactivateUser;

    if (!deactivateUser) {
      setActionStatus({ tone: "danger", message: "Unable to deactivate accounts right now because the service is unavailable." });
      return;
    }

    setPendingAction("deactivate-users");
    setActionStatus({ tone: "info", message: "Deactivating selected accounts..." });
    try {
      // Each request commits independently; a rejected request cannot undo the
      // other users' changes. Keep those successes visible and retry only failures.
      const results = await Promise.allSettled(
        targetUsers.map(async (user) => deactivateUser(data.me.id, user.id, mutationContext)),
      );
      const updates = new Map<string, Partial<User>>();
      const failures: string[] = [];
      results.forEach((result, index) => {
        const user = targetUsers[index];
        if (result.status === "fulfilled") {
          updates.set(user.id, result.value ?? { active: false });
        } else {
          failures.push(`${user.display_name}: ${errorMessage(result.reason)}`);
        }
      });
      if (updates.size) {
        onDataChange((current) => ({
          ...current,
          users: current.users.map((user) => updates.has(user.id) ? { ...user, ...updates.get(user.id) } : user),
          visibleUsers: current.visibleUsers.map((user) => updates.has(user.id) ? { ...user, ...updates.get(user.id) } : user),
        }));
        setSelectedUserIds((current) => current.filter((id) => !updates.has(id)));
      }
      setActionStatus({
        tone: failures.length ? (updates.size ? "warning" : "danger") : "success",
        message: failures.length
          ? `Deactivated ${updates.size} of ${targetUsers.length} selected accounts. Could not deactivate: ${failures.join("; ")}. They remain selected so you can try again.`
          : `Deactivated ${updates.size} ${updates.size === 1 ? "account" : "accounts"}.`,
      });
    } catch (error) {
      setActionStatus({
        tone: "danger",
        message: `Selected users were not deactivated. ${errorMessage(error)}`,
      });
    } finally {
      setPendingAction(null);
    }
  }

  /** Resolves to the reason when the change was refused. */
  async function updateUser(user: User, patch: AdminUserUpdateInput): Promise<string | undefined> {
    const updateUserRecord = adminApi?.updateUser;
    if (!updateUserRecord) {
      const reason = "Unable to update accounts right now because the service is unavailable.";
      setActionStatus({ tone: "danger", message: reason });
      return reason;
    }
    setPendingAction(`user-${user.id}`);
    setActionStatus({ tone: "info", message: "Saving account changes..." });
    try {
      const remoteUser = await updateUserRecord(data.me.id, user.id, patch, mutationContext);
      applyUserPatch(user.id, remoteUser ?? patch);
      setActionStatus({ tone: "success", message: `${user.display_name} was updated through the admin API.` });
    } catch (error) {
      setActionStatus({
        tone: "danger",
        message: `${user.display_name} was not updated. ${errorMessage(error)}`,
      });
      return errorMessage(error);
    } finally {
      setPendingAction(null);
    }
  }

  async function deactivateUser(user: User) {
    const refusal = await updateUser(user, { active: false });
    if (refusal) throw new Error(refusal);
  }

  function askDeleteUser(user: User) {
    const canDeactivate = user.active && adminApi?.updateUser !== undefined;
    ask(deletePersonQuestion(user, () => deleteUserAccount(user), canDeactivate ? () => deactivateUser(user) : undefined));
  }

  async function deleteUserAccount(user: User) {
    const deleteUser = adminApi?.deleteUser;
    if (!deleteUser) throw new Error("Unable to delete accounts right now because the service is unavailable.");
    setPendingAction(`user-${user.id}`);
    setActionStatus({ tone: "info", message: `Deleting ${user.display_name} through the admin API...` });
    try {
      await deleteUser(data.me.id, user.id, mutationContext);
      onDataChange((current) => ({
        ...current,
        users: current.users.filter((item) => item.id !== user.id),
        visibleUsers: current.visibleUsers.filter((item) => item.id !== user.id),
      }));
      setSelectedUserIds((current) => current.filter((id) => id !== user.id));
      setActionStatus({ tone: "success", message: `${user.display_name} was permanently deleted.` });
    } catch (error) {
      setActionStatus({
        tone: "danger",
        message: `${user.display_name} was not deleted. ${errorMessage(error)}`,
      });
      throw error;
    } finally {
      setPendingAction(null);
    }
  }

  async function addGroup() {
    const name = groupDraft.name.trim();
    if (!name) {
      setActionStatus({ tone: "warning", message: "Enter a group name first." });
      return;
    }
    const createGroup = adminApi?.createGroup;
    if (!createGroup) {
      setActionStatus({ tone: "danger", message: "Unable to create groups right now because the service is unavailable." });
      return;
    }
    setPendingAction("create-group");
    setActionStatus({ tone: "info", message: "Creating group..." });
    const addMe = data.me.role === "TENANT_ADMIN" && Boolean(groupDraft.add_me);
    try {
      const createdGroup = await createGroup(
        data.me.id,
        { ...groupDraft, name, tenant_id: scopedTenantId(data), add_me: addMe },
        mutationContext,
      );
      if (!createdGroup) throw new Error("The server did not return the new group. Please refresh and try again.");
      onDataChange((current) => {
        const next = { ...current, groups: upsertGroups(current.groups, createdGroup) };
        return addMe
          ? withUpdatedUser(next, { ...current.me, group_ids: membershipGroupIds(current.me, createdGroup.id, true) })
          : next;
      });
      setSelectedGroupId(createdGroup.id);
      setGroupDraft(emptyGroupDraft(data.currentTenant.id));
      setShowGroupCreate(false);
      setActionStatus({
        tone: "success",
        message: addMe
          ? `${createdGroup.name} was created, and you are a member.`
          : `${createdGroup.name} was added as a platform group.`,
      });
    } catch (error) {
      setActionStatus({ tone: "danger", message: `Group was not created. ${errorMessage(error)}` });
    } finally {
      setPendingAction(null);
    }
  }

  function askRemoveGroup(groupId: string) {
    const group = data.groups.find((item) => item.id === groupId);
    if (group?.default_group) {
      setActionStatus({
        tone: "warning",
        message: "Default Users is protected by organization policy and cannot be removed.",
      });
      return;
    }
    const deleteGroup = adminApi?.deleteGroup;
    if (!group || !deleteGroup) {
      setActionStatus({ tone: "danger", message: "Unable to remove groups right now because the service is unavailable." });
      return;
    }
    ask(removeGroupsQuestion(data, [group], () => removeGroup(group, deleteGroup)));
  }

  async function removeGroup(group: Group, deleteGroup: NonNullable<AdminConsoleApi["deleteGroup"]>) {
    setPendingAction(`delete-group-${group.id}`);
    setActionStatus({ tone: "info", message: `Removing ${group.name} through the admin API...` });
    try {
      const turnedOff = await deleteGroup(data.me.id, group.id, mutationContext);
      removeGroupsFromState([group.id]);
      setActionStatus({ tone: "success", message: `${group.name} was removed.${turnedOffNote(turnedOff)}` });
    } catch (error) {
      setActionStatus({ tone: "danger", message: `${group.name} was not removed. ${errorMessage(error)}` });
      throw error;
    } finally {
      setPendingAction(null);
    }
  }

  function askRemoveSelectedGroups() {
    const groups = data.groups.filter((group) => selectedGroupIdsForRemoval.includes(group.id) && !group.default_group);
    if (!groups.length) return;
    const deleteGroups = adminApi?.deleteGroups;
    if (!deleteGroups) {
      setActionStatus({ tone: "danger", message: "Unable to remove groups right now because the service is unavailable." });
      return;
    }
    ask(removeGroupsQuestion(data, groups, () => removeSelectedGroups(groups.map((group) => group.id), deleteGroups)));
  }

  async function removeSelectedGroups(groupIds: string[], deleteGroups: NonNullable<AdminConsoleApi["deleteGroups"]>) {
    setPendingAction("delete-groups");
    setActionStatus({ tone: "info", message: `Removing ${groupIds.length} selected groups through the admin API...` });
    try {
      const result = await deleteGroups(data.me.id, groupIds, mutationContext);
      removeGroupsFromState(result?.deletedGroupIds.length ? result.deletedGroupIds : groupIds);
      setActionStatus({
        tone: "success",
        message: `Removed ${groupIds.length} group${groupIds.length === 1 ? "" : "s"}.${turnedOffNote(result?.turnedOff)}`,
      });
    } catch (error) {
      setActionStatus({ tone: "danger", message: `Selected groups were not removed. ${errorMessage(error)}` });
      throw error;
    } finally {
      setPendingAction(null);
    }
  }

  function removeGroupsFromState(groupIds: string[]) {
    const groupIdSet = new Set(groupIds);
    onDataChange((current) => removeGroupsFromBootstrap(current, groupIdSet));
    setSelectedGroupIdsForRemoval((current) => current.filter((groupId) => !groupIdSet.has(groupId)));
    if (groupIdSet.has(selectedGroupId)) {
      const nextGroup = data.groups.find((group) => !groupIdSet.has(group.id));
      setSelectedGroupId(nextGroup?.id ?? "");
    }
    if (userGroupFilter !== "all" && groupIdSet.has(userGroupFilter)) {
      setUserGroupFilter("all");
    }
  }

  function toggleGroupSelectionForRemoval(groupId: string, selected: boolean) {
    const group = data.groups.find((item) => item.id === groupId);
    if (group?.default_group) return;
    setSelectedGroupIdsForRemoval((current) => {
      if (selected) return current.includes(groupId) ? current : [...current, groupId];
      return current.filter((id) => id !== groupId);
    });
  }

  function toggleGroupPermission(key: string, next: boolean) {
    if (!selectedGroup) return;
    const updateGroup = adminApi?.updateGroup;
    const permissions = permissionsForGroup(selectedGroup, { [key]: next });
    void runAdminMutation<Group>({
      pendingKey: `group-permission-${selectedGroup.id}-${key}`,
      optimistic: () => applyGroupPatch(selectedGroup.id, { permissions }),
      helper: updateGroup ? () => updateGroup(data.me.id, selectedGroup.id, { permissions }, mutationContext) : undefined,
      reconcile: (remoteGroup) => applyGroupPatch(selectedGroup.id, remoteGroup),
      localMessage: `Unable to update permissions for ${selectedGroup.name} right now because the service is unavailable.`,
      syncMessage: `Saving permissions for ${selectedGroup.name}...`,
      successMessage: `Saved permissions for ${selectedGroup.name}.`,
      failureMessage: `Could not save permissions for ${selectedGroup.name}.`,
    });
  }

  function toggleDefaultGroupPolicyPermission(key: string, next: boolean) {
    if (!defaultGroup) {
      setActionStatus({
        tone: "warning",
        message: "Default user access was not changed because this organization has no Default Users group.",
      });
      return;
    }
    const updateGroup = adminApi?.updateGroup;
    const permissions = permissionsForGroup(defaultGroup, { [key]: next });
    void runAdminMutation<Group>({
      pendingKey: `policy-default-group-${key}`,
      optimistic: () => applyGroupPatch(defaultGroup.id, { permissions }),
      helper: updateGroup
        ? () => updateGroup(data.me.id, defaultGroup.id, { permissions }, mutationContext)
        : undefined,
      reconcile: (remoteGroup) => applyGroupPatch(defaultGroup.id, remoteGroup),
      localMessage: "Unable to update default user permissions right now because the service is unavailable.",
      syncMessage: "Saving default user policy...",
      successMessage: "Default user policy saved.",
      failureMessage: "Default user policy could not be saved.",
    });
  }

  /* A tenant admin's own row in a group they created goes through the
   * self-membership route; every other row is a user record update. */
  function groupMembershipRequest(user: User, group: Group, nextGroupIds: string[], next: boolean) {
    if (user.id === data.me.id && canJoinOwnGroup(data.me, group)) {
      const setOwn = adminApi?.setOwnGroupMembership;
      return setOwn && (() => setOwn(data.me.id, group.id, next, mutationContext));
    }
    const updateUserRecord = adminApi?.updateUser;
    return updateUserRecord && (() => updateUserRecord(data.me.id, user.id, { group_ids: nextGroupIds }, mutationContext));
  }

  async function setUserGroupMembership(user: User, group: Group, next: boolean) {
    const currentMembership = user.group_ids.includes(group.id);
    if (currentMembership === next) return;
    const nextGroupIds = membershipGroupIds(user, group.id, next);
    const request = groupMembershipRequest(user, group, nextGroupIds, next);
    if (!request) {
      setActionStatus({ tone: "danger", message: "Unable to update group membership right now because the service is unavailable." });
      return;
    }
    const self = user.id === data.me.id;
    const pendingKey = `group-user-${group.id}-${user.id}`;
    setPendingAction(pendingKey);
    setActionStatus({ tone: "info", message: `Syncing ${user.display_name} group membership...` });
    try {
      const remoteUser = await request();
      const updatedUser = remoteUser ?? { ...user, group_ids: nextGroupIds };
      onDataChange((current) => withMembershipChange(current, updatedUser, group.id, currentMembership));
      setActionStatus({
        tone: "success",
        message: self ? ownMembershipMessage(group, next) : `${user.display_name} group membership synced with the admin API.`,
      });
    } catch (error) {
      setActionStatus({ tone: "danger", message: `${user.display_name} group membership could not sync. ${errorMessage(error)}` });
    } finally {
      setPendingAction((current) => (current === pendingKey ? null : current));
    }
  }

  async function importUsersToGroup(group: Group) {
    const submittedText = bulkUserText;
    const emails = parseBulkUserEmails(submittedText);
    if (!emails.length) {
      setActionStatus({ tone: "warning", message: "Paste at least one email address to add people to this group." });
      return;
    }

    const emailSet = new Set(emails.map((email) => email.toLowerCase()));
    const matchingUsers = data.visibleUsers.filter(
      (user) => user.role !== "PLATFORM_OWNER" && emailSet.has(user.email.toLowerCase()) && canModifyUser(data.me, user),
    );
    const usersToAdd = matchingUsers.filter((user) => !user.group_ids.includes(group.id));
    const matchedEmails = new Set(matchingUsers.map((user) => user.email.toLowerCase()));
    const missingEmails = emails.filter((email) => !matchedEmails.has(email.toLowerCase()));

    if (!usersToAdd.length) {
      setActionStatus({
        tone: missingEmails.length ? "warning" : "info",
        message: missingEmails.length
          ? `No one was added to ${group.name}. No eligible workspace accounts were found for ${missingEmails.join(", ")}.${matchingUsers.length ? " Everyone else you pasted is already a member." : ""}`
          : `Everyone you pasted is already in ${group.name}.`,
      });
      return;
    }

    const updateUserRecord = adminApi?.updateUser;
    if (!updateUserRecord) {
      setActionStatus({ tone: "danger", message: "Unable to add people right now because the service is unavailable." });
      return;
    }

    const pendingKey = `group-import-${group.id}`;
    setPendingAction(pendingKey);
    setActionStatus({ tone: "info", message: `Adding ${usersToAdd.length} user${usersToAdd.length === 1 ? "" : "s"} to ${group.name}...` });
    try {
      const results = await Promise.allSettled(
        usersToAdd.map(async (user) => {
          const groupIds = Array.from(new Set([...user.group_ids, group.id]));
          const remoteUser = await updateUserRecord(data.me.id, user.id, { group_ids: groupIds }, mutationContext);
          return remoteUser ?? { ...user, group_ids: groupIds };
        }),
      );
      const updatedUsers: User[] = [];
      const failedEmails: string[] = [];
      const failures: string[] = [];
      results.forEach((result, index) => {
        if (result.status === "fulfilled") {
          updatedUsers.push(result.value);
        } else {
          const user = usersToAdd[index];
          failedEmails.push(user.email.toLowerCase());
          failures.push(`${user.email}: ${errorMessage(result.reason)}`);
        }
      });
      const updatedById = new Map(updatedUsers.map((user) => [user.id, user]));
      if (updatedUsers.length) onDataChange((current) => {
        const nextUsers = current.users.map((user) => {
          const updatedUser = updatedById.get(user.id);
          return updatedUser ? { ...user, ...updatedUser } : user;
        });
        const nextVisibleUsers = current.visibleUsers.map((user) => {
          const updatedUser = updatedById.get(user.id);
          return updatedUser ? { ...user, ...updatedUser } : user;
        });
        // The visible directory may contain only part of the group. Apply the
        // confirmed membership delta without replacing its server-reported total.
        const memberDelta = updatedUsers.reduce((total, updatedUser) => {
          const previousUser = current.visibleUsers.find((user) => user.id === updatedUser.id)
            ?? current.users.find((user) => user.id === updatedUser.id);
          return total + Number(updatedUser.group_ids.includes(group.id)) - Number(previousUser?.group_ids.includes(group.id) ?? false);
        }, 0);
        return {
          ...current,
          users: nextUsers,
          visibleUsers: nextVisibleUsers,
          groups: current.groups.map((item) => (item.id === group.id ? { ...item, user_count: Math.max(0, item.user_count + memberDelta) } : item)),
        };
      });
      const unresolvedEmails = new Set([...failedEmails, ...missingEmails]);
      setBulkUserText((current) => {
        const remaining = emails.filter((email) => unresolvedEmails.has(email.toLowerCase()));
        if (current === submittedText) return remaining.join("\n");
        // Keep edits made while importing and restore any failed targets that
        // would otherwise disappear from the retry form.
        const currentEmails = new Set(parseBulkUserEmails(current));
        const retryEmails = remaining.filter((email) => !currentEmails.has(email));
        return retryEmails.length ? [current.trimEnd(), ...retryEmails].filter(Boolean).join("\n") : current;
      });
      const skipped = missingEmails.length ? ` No eligible workspace accounts found for ${missingEmails.join(", ")}.` : "";
      const failed = failures.length ? ` Could not add: ${failures.join("; ")}. Those emails stayed in the box so you can try again.` : "";
      setActionStatus({
        tone: failures.length ? (updatedUsers.length ? "warning" : "danger") : missingEmails.length ? "warning" : "success",
        message: `Added ${updatedUsers.length} user${updatedUsers.length === 1 ? "" : "s"} to ${group.name}.${failed}${skipped}`,
      });
    } catch (error) {
      setActionStatus({ tone: "danger", message: `Users were not imported into ${group.name}. ${errorMessage(error)}` });
    } finally {
      setPendingAction((current) => (current === pendingKey ? null : current));
    }
  }

  function updateModelGroups(
    model: ModelConfig,
    nextGroupIds: string[],
    messages: { sync: string; success: AdminMutationOptions<ModelConfig>["successMessage"]; failure: string },
    turningOn = false,
  ) {
    const updateModelAccess = adminApi?.updateModelAccess;
    // A model can serve other workspaces too. Their groups come back with it and
    // would make a model that is off here look as if it were on.
    const ownGroupIds = (ids: string[]) => [...new Set(ids)].filter((id) => data.groups.some((group) => group.id === id));
    const groupIds = ownGroupIds(nextGroupIds);

    void runAdminMutation<ModelConfig>({
      pendingKey: `model-access-${model.id}`,
      optimistic: () =>
        onDataChange((current) => ({
          ...current,
          models: current.models.map((item) =>
            item.id === model.id ? { ...item, group_ids: groupIds, tenant_restricted: true } : item,
          ),
        })),
      helper: updateModelAccess
        ? async () => {
            const patch = turningOn ? { group_ids: groupIds, restore_previous_groups: true } : { group_ids: groupIds };
            const updated = await updateModelAccess(data.me.id, model.id, patch, { ...mutationContext, model });
            return updated && { ...updated, group_ids: ownGroupIds(updated.group_ids) };
          }
        : undefined,
      reconcile: (remoteModel) =>
        onDataChange((current) => ({
          ...current,
          models: current.models.map((item) => (item.id === remoteModel.id ? { ...item, ...remoteModel } : item)),
        })),
      localMessage: `${model.name} grant was not changed: the model access API is unavailable in this build.`,
      syncMessage: messages.sync,
      successMessage: messages.success,
      failureMessage: messages.failure,
    });
  }

  function toggleModelUserAccess(model: ModelConfig, next: boolean) {
    if (next && !hasModelAccessGroups) {
      setActionStatus({
        tone: "warning",
        message: `Create a tenant group before enabling ${model.name}. Model access is granted through group membership.`,
      });
      return;
    }
    const groupIds = next ? [defaultGroup?.id ?? data.groups[0]?.id].filter((groupId): groupId is string => Boolean(groupId)) : [];
    updateModelGroups(
      model,
      groupIds,
      {
        sync: `Turning ${model.name} ${next ? "on" : "off"}...`,
        success: (saved) =>
          next
            ? `${model.name} is on for ${(saved?.group_ids ?? groupIds).map((id) => groupName(data, id)).join(", ")}.`
            : `${model.name} is off. Turning it on again gives it back to the same groups.`,
        failure: `${model.name} could not be turned ${next ? "on" : "off"}.`,
      },
      next,
    );
  }

  function setModelGroupGrant(model: ModelConfig, groupId: string, next: boolean) {
    const grants = new Set(model.group_ids);
    if (next) grants.add(groupId);
    else grants.delete(groupId);
    updateModelGroups(model, Array.from(grants), {
      sync: `Saving group access for ${model.name}...`,
      success: `Saved group access for ${model.name}.`,
      failure: `Could not save group access for ${model.name}.`,
    });
  }

  async function syncModelAccess() {
    const syncCatalog = adminApi?.syncModelAccess;
    if (!syncCatalog) {
      setActionStatus({ tone: "danger", message: "Unable to refresh the model list right now because the service is unavailable." });
      return;
    }
    setPendingAction("sync-model-access");
    setActionStatus({ tone: "info", message: "Refreshing available models..." });
    try {
      const syncedModels = await syncCatalog(data.me.id, mutationContext);
      if (!syncedModels) throw new Error("The server did not return the model list. Please try again.");
      onDataChange((current) => ({
        ...current,
        models: mergeSyncedModelCatalog(current.models, syncedModels),
      }));
      setActionStatus({
        tone: "success",
        message: `Synced ${syncedModels.length} model${syncedModels.length === 1 ? "" : "s"} into Model Access.`,
      });
    } catch (error) {
      setActionStatus({ tone: "danger", message: `Model catalog did not sync. ${errorMessage(error)}` });
    } finally {
      setPendingAction(null);
    }
  }

  function handleFilterModelUpdated(updated: ModelConfig) {
    onDataChange((current) => ({
      ...current,
      models: current.models.map((item) =>
        item.id === updated.id ? { ...item, content_filter_ids: updated.content_filter_ids ?? [] } : item,
      ),
    }));
  }

  function handleCustomToolSaved(record: ToolConfigRecord) {
    const display = mapToolConfigRecordToDisplay(record);
    onDataChange((current) => {
      const exists = current.tools.some((tool) => tool.id === display.id);
      return {
        ...current,
        tools: exists
          ? current.tools.map((tool) => (tool.id === display.id ? display : tool))
          : [...current.tools, display],
      };
    });
    setActionStatus({ tone: "success", message: `${display.name} saved and available to models and chat.` });
  }

  function askDeleteCustomTool(tool: ToolConfig) {
    ask({
      kicker: "Permanent deletion",
      title: `Delete ${tool.name}?`,
      children: (
        <p>
          The response action and its script are erased for the whole workspace. This cannot be undone. To keep it for
          later, cancel and switch it off.
        </p>
      ),
      confirmLabel: "Delete response action",
      busyLabel: "Deleting...",
      onConfirm: () => deleteCustomTool(tool),
    });
  }

  async function deleteCustomTool(tool: ToolConfig) {
    const deleteTool = adminApi?.deleteToolConfig;
    if (!deleteTool) throw new Error("Unable to delete response actions right now because the service is unavailable.");
    setPendingAction(`tool-delete-${tool.id}`);
    try {
      await deleteTool(data.me.id, tool.id, mutationContext);
      onDataChange((current) => ({ ...current, tools: current.tools.filter((item) => item.id !== tool.id) }));
      setActionStatus({ tone: "success", message: `${tool.name} deleted.` });
    } catch (error) {
      setActionStatus({ tone: "danger", message: `${tool.name} could not be deleted. ${errorMessage(error)}` });
      throw error;
    } finally {
      setPendingAction(null);
    }
  }

  function toggleTool(tool: ToolConfig, next: boolean) {
    const setToolEnabled = adminApi?.setToolEnabled;
    void runAdminMutation<Partial<ToolConfig>>({
      pendingKey: `tool-${tool.id}`,
      optimistic: () => applyToolPatch(tool.id, { enabled: next, status: next ? "ready" : "draft" }),
      helper: setToolEnabled ? () => setToolEnabled(data.me.id, tool.id, next, { ...mutationContext, tool }) : undefined,
      reconcile: (remoteTool) => applyToolPatch(tool.id, remoteTool),
      localMessage: `Unable to update ${tool.name} right now because the service is unavailable.`,
      syncMessage: `Updating ${tool.name}...`,
      successMessage: `Updated ${tool.name}.`,
      failureMessage: `Could not update ${tool.name}.`,
    });
  }

  const getToolSignInUrl = adminApi?.getToolSignInUrl;

  async function authorizeTool(tool: ToolConfig) {
    if (!getToolSignInUrl) return;
    const pendingKey = `tool-authorize-${tool.id}`;
    setPendingAction(pendingKey);
    const start = await startProviderSignIn(() => getToolSignInUrl(data.me.id, tool.id));
    setPendingAction((current) => (current === pendingKey ? null : current));
    setActionStatus(signInStatus(tool, start));
  }

  function toggleSsoEnforcement(config: SsoConfig, next: boolean) {
    const setSsoEnforced = adminApi?.setSsoEnforced;
    void runAdminMutation<Partial<SsoConfig>>({
      pendingKey: `sso-${config.id}`,
      optimistic: () => applySsoPatch(config.id, { enforced: next, status: next ? "enforced" : "ready" }),
      helper: setSsoEnforced ? () => setSsoEnforced(data.me.id, config.id, next, { ...mutationContext, config }) : undefined,
      reconcile: (remoteConfig) => applySsoPatch(config.id, remoteConfig),
      localMessage: `Unable to update SSO sign-in settings for ${config.name} right now because the service is unavailable.`,
      syncMessage: `Saving SSO sign-in settings for ${config.name}...`,
      successMessage: `Saved SSO sign-in settings for ${config.name}.`,
      failureMessage: `Could not save SSO sign-in settings for ${config.name}.`,
    });
  }

  // Owner-first waterfall: identity configuration is owner-only unless the
  // owner has explicitly delegated it in platform settings.
  const canManageSso =
    data.me.role === "PLATFORM_OWNER" || (data.platformSettings?.tenant_admins_can_manage_sso ?? false);

  function createSsoConfiguration(draft: SsoCreateDraft) {
    const createSsoConfig = adminApi?.createSsoConfig;
    const domains = draft.domains
      .split(/[\s,]+/)
      .map((domain) => domain.trim())
      .filter(Boolean);
    const localId = `sso-local-${data.ssoConfigs.length + 1}`;
    const protocolFields = ssoDraftProtocolFields(draft);
    const localConfig: SsoConfig = {
      id: localId,
      name: draft.name,
      protocol: draft.protocol,
      status: "ready",
      enforced: false,
      issuer: protocolFields.issuer,
      client_id: draft.clientId,
      client_secret_set: Boolean(draft.clientSecret),
      domains: domains.length ? domains : ["workspace domain"],
      jit_provisioning: draft.jit,
      mapped_groups: {},
      workos_organization_id: protocolFields.organizationId,
      last_tested: "Not tested yet",
      admin_notes: "Created from the Admin Console.",
    };
    void runAdminMutation<SsoConfig>({
      pendingKey: "sso:create",
      optimistic: () => {
        onDataChange((current) => ({ ...current, ssoConfigs: [...current.ssoConfigs, localConfig] }));
        setShowSsoCreate(false);
      },
      helper: createSsoConfig
        ? () =>
            createSsoConfig(
              data.me.id,
              {
                tenant_id: scopedTenantId(data),
                provider: draft.provider,
                issuer_url: protocolFields.issuer,
                client_id: draft.clientId.trim(),
                client_secret: draft.clientSecret || null,
                enabled: true,
                settings: {
                  protocol: draft.protocol,
                  display_name: draft.name.trim(),
                  status: "ready",
                  // Enforcement always starts off so a misconfigured provider
                  // can never lock the tenant out before a passing test.
                  enforced: false,
                  domains,
                  jit_provisioning: draft.jit,
                  admin_notes: "Created from the Admin Console.",
                  ...protocolFields.settings,
                },
              },
              mutationContext,
            )
        : undefined,
      reconcile: (config) => {
        if (!config) return;
        onDataChange((current) => ({
          ...current,
          ssoConfigs: current.ssoConfigs.map((item) => (item.id === localId ? config : item)),
        }));
      },
      localMessage: `Unable to save ${draft.name} right now because the service is unavailable.`,
      syncMessage: `Creating ${draft.name} SSO connection...`,
      successMessage: `Created ${draft.name}. Run a connection test before requiring everyone to use it.`,
      failureMessage: `Could not create ${draft.name}.`,
    });
  }

  function saveSsoGroupMappings(config: SsoConfig, mappedGroups: Record<string, string>) {
    const updateSsoConfig = adminApi?.updateSsoConfig;
    void runAdminMutation<SsoConfig>({
      pendingKey: `sso-mappings-${config.id}`,
      optimistic: () => applySsoPatch(config.id, { mapped_groups: mappedGroups }),
      helper: updateSsoConfig
        ? () => updateSsoConfig(data.me.id, config.id, { mapped_groups: mappedGroups }, { ...mutationContext, config })
        : undefined,
      reconcile: (remote) => remote && applySsoPatch(config.id, remote),
      localMessage: `${config.name} group mappings were not saved: the SSO API is unavailable in this build.`,
      syncMessage: `Saving ${config.name} group mappings...`,
      successMessage: `${config.name} group mappings saved.`,
      failureMessage: `${config.name} group mappings could not be saved.`,
    });
  }

  function askRemoveSsoConfiguration(config: SsoConfig) {
    ask({
      kicker: "Permanent deletion",
      title: `Remove ${config.name}?`,
      children: (
        <>
          <p>
            People who sign in with {config.name} cannot sign in until it is set up again or you give them a password.
            Its saved settings and secret are erased.
          </p>
          <p>Their accounts and chats stay.</p>
        </>
      ),
      confirmLabel: "Remove sign-in",
      busyLabel: "Removing...",
      onConfirm: () => removeSsoConfiguration(config),
    });
  }

  function removeSsoConfiguration(config: SsoConfig) {
    const deleteSsoConfig = adminApi?.deleteSsoConfig;
    return runAdminMutation<void>({
      pendingKey: `sso-delete-${config.id}`,
      optimistic: () =>
        onDataChange((current) => ({
          ...current,
          ssoConfigs: current.ssoConfigs.filter((item) => item.id !== config.id),
        })),
      helper: deleteSsoConfig ? () => deleteSsoConfig(data.me.id, config.id, mutationContext) : undefined,
      localMessage: `Unable to remove ${config.name} right now because the service is unavailable.`,
      syncMessage: `Removing ${config.name}...`,
      successMessage: `Removed ${config.name}.`,
      failureMessage: `Could not remove ${config.name}.`,
    });
  }

  async function runSsoConnectionTest(config: SsoConfig) {
    const testSsoConfig = adminApi?.testSsoConfig;
    if (!testSsoConfig) {
      setActionStatus({
        tone: "warning",
        message: "Live SSO connection testing is not available right now.",
      });
      return;
    }
    setPendingAction(`sso-test-${config.id}`);
    setActionStatus({ tone: "info", message: `Testing ${config.name} against the identity provider...` });
    try {
      const result = await testSsoConfig(data.me.id, config.id, mutationContext);
      if (result) {
        setSsoTestResults((current) => ({ ...current, [config.id]: result }));
        setActionStatus({
          tone: result.status === "ok" ? "success" : "warning",
          message:
            result.status === "ok"
              ? `${config.name} connection test passed.`
              : `${config.name} connection test returned ${result.status}.`,
        });
        if (result.status === "ok") applySsoPatch(config.id, { last_tested: "Just now" });
      }
    } catch (error) {
      setActionStatus({ tone: "danger", message: `${config.name} connection test failed. ${errorMessage(error)}` });
    } finally {
      setPendingAction((current) => (current === `sso-test-${config.id}` ? null : current));
    }
  }

  async function setSecurityAlertAcknowledged(alert: SecurityAlert, acknowledged: boolean) {
    const actionKey = `security-alert:${alert.id}`;
    const action = adminApi?.acknowledgeSecurityAlert;
    if (!action) {
      setActionStatus({
        tone: "warning",
        message: "Unable to update security alerts right now because the service is unavailable.",
      });
      return;
    }
    setPendingAction(actionKey);
    try {
      const saved = await action(data.me.id, alert.id, acknowledged, mutationContext);
      setSecurityAlerts((current) =>
        current?.map((item) => (item.id === alert.id ? saved ?? { ...item, acknowledged } : item)) ?? current,
      );
      setAuditTrailRefreshToken((token) => token + 1);
      setActionStatus({
        tone: "success",
        message: acknowledged
          ? `${alert.rule_label} alert acknowledged.`
          : `${alert.rule_label} alert returned to active review.`,
      });
    } catch (error) {
      setActionStatus({
        tone: "warning",
        message: `Security alert was not updated: ${errorMessage(error)}`,
      });
    } finally {
      setPendingAction((current) => (current === actionKey ? null : current));
    }
  }

  async function saveMemoryPolicy(patch: TenantMemoryPolicyUpdateRequest) {
    const updateMemoryPolicy = adminApi?.updateMemoryPolicy;
    if (!updateMemoryPolicy) {
      setActionStatus({ tone: "warning", message: "Unable to save memory settings right now because the service is unavailable." });
      return;
    }
    const previous = memoryPolicy;
    setMemoryPolicy((current) => (current ? { ...current, ...patch } : current));
    setPendingAction("memory-policy");
    try {
      const saved = await updateMemoryPolicy(data.me.id, patch, mutationContext);
      if (saved) setMemoryPolicy(saved);
      setActionStatus({ tone: "success", message: "Memory policy saved." });
      setMemoryError(null);
    } catch (error) {
      setMemoryPolicy(previous);
      setActionStatus({ tone: "danger", message: `Memory policy was not saved. ${errorMessage(error)}` });
    } finally {
      setPendingAction((current) => (current === "memory-policy" ? null : current));
    }
  }

  async function saveRetentionPolicy(patch: TenantRetentionPolicyUpdateRequest) {
    const updateRetentionPolicy = adminApi?.updateRetentionPolicy;
    if (!updateRetentionPolicy) {
      setActionStatus({
        tone: "warning",
        message: "Unable to save retention settings right now because the service is unavailable.",
      });
      return;
    }
    const previous = retentionPolicy;
    setRetentionPolicy((current) => (current ? { ...current, ...patch } : current));
    setPendingAction("retention-policy");
    try {
      const saved = await updateRetentionPolicy(data.me.id, patch, mutationContext);
      if (saved) setRetentionPolicy(saved);
      setActionStatus({ tone: "success", message: "Retention policy saved." });
      setRetentionError(null);
    } catch (error) {
      setRetentionPolicy(previous);
      setActionStatus({
        tone: "danger",
        message: `Retention policy was not saved. ${errorMessage(error)}`,
      });
    } finally {
      setPendingAction((current) => (current === "retention-policy" ? null : current));
    }
  }

  async function runRetentionBatchAction(
    action: "delete" | "archive",
    threadIds: string[],
  ): Promise<boolean> {
    const runRetentionBatch = adminApi?.runRetentionBatch;
    if (!runRetentionBatch) {
      setActionStatus({
        tone: "warning",
        message: "Unable to update these chats right now because the service is unavailable.",
      });
      return false;
    }
    setPendingAction("retention-batch");
    try {
      const result = await runRetentionBatch(
        data.me.id,
        { action, thread_ids: threadIds },
        mutationContext,
      );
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
        tone: "danger",
        message: `The batch ${action} failed. ${errorMessage(error)}`,
      });
      return false;
    } finally {
      setPendingAction((current) => (current === "retention-batch" ? null : current));
    }
  }

  async function purgeMemoriesForUser(stat: MemoryUserStat) {
    const purgeUserMemories = adminApi?.purgeUserMemories;
    if (!purgeUserMemories) {
      setActionStatus({ tone: "warning", message: "Unable to delete memories right now because the service is unavailable." });
      return;
    }
    setPendingAction(`memory-purge-${stat.user_id}`);
    try {
      const result = await purgeUserMemories(data.me.id, stat.user_id, mutationContext);
      const removed = result?.removed ?? stat.count;
      setMemoryStats((current) =>
        current
          ? current.map((row) =>
              row.user_id === stat.user_id ? { ...row, count: 0, last_updated: null } : row,
            )
          : current,
      );
      setActionStatus({
        tone: "success",
        message: `Deleted ${removed} ${removed === 1 ? "memory" : "memories"} for ${stat.display_name}.`,
      });
    } catch (error) {
      setActionStatus({ tone: "danger", message: `Memory was not purged. ${errorMessage(error)}` });
    } finally {
      setPendingAction((current) => (current === `memory-purge-${stat.user_id}` ? null : current));
    }
  }

  return (
    <div className="console-page">
      <header className="console-header">
        <div>
          <h1>Admin Console</h1>
          <p>Manage people, groups, policies, model access, SSO, connections, and workspace audit records.</p>
        </div>
        <button
          className="text-icon-button owner-doc-button"
          type="button"
          data-tooltip="Open the admin training videos covering every console tab"
          onClick={() => setShowDocumentation(true)}
        >
          <BookOpen size={16} /> Documentation
        </button>
      </header>
      {showDocumentation && (
        <LazyChunkBoundary label="The admin documentation">
          <Suspense fallback={null}>
            <AdminDocumentationModal onClose={() => setShowDocumentation(false)} />
          </Suspense>
        </LazyChunkBoundary>
      )}
      {confirmDialog}
      {passwordTarget && (
        <PasswordResetDialog
          userName={passwordTarget.user.display_name}
          userEmail={passwordTarget.user.email}
          reason={passwordTarget.reason}
          onClose={() => setPasswordTarget(null)}
          onSubmit={(password, temporary) => resetPassword(passwordTarget.user, password, temporary)}
        />
      )}
      {filterDialogModel && filterDialogApi && (
        <ModelFilterDialog
          model={filterDialogModel}
          api={filterDialogApi}
          onClose={() => setFilterModelId(null)}
          onModelUpdated={handleFilterModelUpdated}
        />
      )}
      {toolBuilder.open && toolBuilderApi && (
        <CustomToolBuilder
          tool={toolBuilder.tool}
          groups={data.groups}
          api={toolBuilderApi}
          onClose={() => setToolBuilder({ open: false, tool: null })}
          onSaved={handleCustomToolSaved}
          brandName={data.currentTenant.chat_brand_name ?? undefined}
        />
      )}

      {actionStatus && (
        <div className="inline-warning action-status-toast" role={actionStatus.tone === "danger" ? "alert" : "status"}>
          <Pill tone={actionStatus.tone}>{ACTION_TONE_LABELS[actionStatus.tone]}</Pill>
          <span className="action-status-message">{actionStatus.message}</span>
          <button
            className="icon-button action-status-close"
            type="button"
            aria-label="Dismiss notification"
            data-tooltip="Dismiss this message"
            onClick={() => setActionStatus(null)}
          >
            <X size={14} />
          </button>
        </div>
      )}

      <Tabs.Root
        value={activeSection}
        onValueChange={(value) => {
          setLocalSection(value as AdminSection);
          onSectionChange?.(value as AdminSection);
        }}
        className="tabs-root"
      >
        <Tabs.List className="tabs-list management-console-tabs" aria-label="Admin sections">
          {adminTabs.map((tab) => (
            <Tabs.Trigger
              key={tab}
              className="tab-trigger"
              value={tab === "Connections" ? "tools" : tab.toLowerCase().replaceAll(" ", "-")}
              data-tooltip={`Open the ${tab} section of the admin console`}
            >
              {tab}
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        <Tabs.Content value="users" className="tab-content">
          <Panel
            className="users-panel user-management-panel"
            title={`Users (${displayedUsers.length})`}
            subtitle={
              pendingAccessRequests.length > 0
                ? `${pendingAccessRequests.length} access request${pendingAccessRequests.length === 1 ? "" : "s"} waiting for review.`
                : pendingUserCount > 0
                ? `${pendingUserCount} ${pendingUserCount === 1 ? "person needs" : "people need"} to be added to a group before they can use models and tools.`
                : "New accounts start in Default Users, which provides your workspace's baseline access."
            }
            actions={
              <>
                <PeopleSearch value={userSearch} onChange={setUserSearch} />
                <label className="compact-select-field">
                  <Filter size={14} />
                  <SelectControl
                    aria-label="Filter users by group"
                    value={userGroupFilter}
                    onChange={(event) => {
                      setUserGroupFilter(event.target.value);
                      if (event.target.value !== "all") setSelectedGroupId(event.target.value);
                    }}
                  >
                    <option value="all">All groups</option>
                    {data.groups.map((group) => (
                      <option key={group.id} value={group.id}>
                        {group.name}
                      </option>
                    ))}
                  </SelectControl>
                </label>
                <button
                  className="primary-button"
                  type="button"
                  data-tooltip={showInvite ? "Close the new user form without creating an account" : "Open a form to create a new user account in this workspace"}
                  onClick={() => setShowInvite((value) => !value)}
                >
                  <Plus size={17} /> Add User
                </button>
                <button
                  className="secondary-button"
                  type="button"
                  data-tooltip="Deactivate the selected users so they can no longer sign in"
                  onClick={askDeactivateSelected}
                  disabled={!displayedUsers.some((user) => selectedUserIds.includes(user.id)) || pendingAction === "deactivate-users"}
                >
                  <UserX size={16} /> Deactivate
                </button>
              </>
            }
          >
            {approvedAccessUser && (
              <section className="access-handoff" aria-label="New account sign-in setup">
                <div>
                  <h3>Finish sign-in setup for {approvedAccessUser.display_name}</h3>
                  <p>Access is approved. Share this workspace's sign-in address and confirm how they will sign in. No email has been sent.</p>
                  <p><strong>Organization SSO:</strong> confirm this account exists with your identity provider. <strong>Email and password:</strong> set a temporary password and share it securely.</p>
                </div>
                <div className="access-handoff-actions">
                  {passwordResetAllowed(approvedAccessUser) && adminApi?.resetUserPassword && (
                    <button className="primary-button compact" type="button" onClick={() => setPasswordTarget({ user: approvedAccessUser })}>
                      <KeyRound size={15} /> Set temporary password
                    </button>
                  )}
                  <button className="secondary-button compact" type="button" onClick={() => setApprovedAccessUser(null)}>Done</button>
                </div>
              </section>
            )}
            {pendingAccessRequests.length > 0 && (
              <section className="access-request-queue" aria-labelledby="access-request-queue-title">
                <header className="access-request-queue-header">
                  <span className="access-request-queue-icon"><Clock3 size={18} /></span>
                  <div>
                    <h3 id="access-request-queue-title">Access requests</h3>
                    <span>{pendingAccessRequests.length} waiting for review</span>
                  </div>
                </header>
                <div className="access-request-list">
                  {pendingAccessRequests.map((request) => {
                    const reviewRole = accessReviewRoles[request.id] ?? "USER";
                    const approving = pendingAction === `approve-access-${request.id}`;
                    const declining = pendingAction === `decline-access-${request.id}`;
                    return (
                      <article className="access-request-card" key={request.id}>
                        <div className="access-request-person">
                          <UserAvatar user={request} className="mini-avatar" />
                          <div>
                            <strong>{request.display_name}</strong>
                            <span>{request.email}</span>
                            <small>{formatAccessRequestedAt(request.access_requested_at)}</small>
                          </div>
                        </div>
                        <label className="access-request-role">
                          <span>Approve as</span>
                          <SelectControl
                            aria-label={`Access level for ${request.display_name}`}
                            value={reviewRole}
                            disabled={approving || declining}
                            onChange={(event) =>
                              setAccessReviewRoles((current) => ({
                                ...current,
                                [request.id]: event.target.value as "USER" | "TEMP_USER" | "TENANT_ADMIN",
                              }))
                            }
                          >
                            {accessApprovalRoles.map((role) => (
                              <option key={role} value={role}>
                                {role === "TEMP_USER" ? "Temp User · Luna + 30K tokens" : ROLE_LABELS[role]}
                              </option>
                            ))}
                          </SelectControl>
                          <small>
                            {reviewRole === "TEMP_USER"
                              ? "Luna access only; stops after 30,000 tokens."
                              : reviewRole === "TENANT_ADMIN"
                                ? "Can manage workspace users, access, and settings."
                                : "Receives the workspace's standard group-based access."}
                          </small>
                        </label>
                        <div className="access-request-actions">
                          <button
                            className="primary-button compact"
                            type="button"
                            disabled={approving || declining}
                            onClick={() => void approveAccessRequest(request)}
                          >
                            {approving ? <RefreshCw className="spin" size={14} /> : <Check size={14} />}
                            {approving ? "Approving…" : "Approve"}
                          </button>
                          <button
                            className="secondary-button compact"
                            type="button"
                            disabled={approving || declining}
                            onClick={() => void declineAccessRequest(request)}
                          >
                            <X size={14} /> {declining ? "Declining…" : "Decline"}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}
            {showInvite && (
              <div className="inline-form user-create-form">
                <label>
                  Name
                  <input value={invite.name} onChange={(event) => setInvite((state) => ({ ...state, name: event.target.value }))} />
                </label>
                <label>
                  Email
                  <input
                    value={invite.email}
                    type="email"
                    onChange={(event) => setInvite((state) => ({ ...state, email: event.target.value }))}
                  />
                </label>
                <label>
                  Role
                  <SelectControl
                    value={invite.role}
                    onChange={(event) => setInvite((state) => ({ ...state, role: event.target.value as Role }))}
                  >
                    {roleOptions.map((role) => (
                      <option key={role} value={role}>
                        {ROLE_LABELS[role]}
                      </option>
                    ))}
                  </SelectControl>
                </label>
                <label>
                  Starting group
                  <SelectControl
                    value={selectedGroup?.id ?? ""}
                    onChange={(event) => setSelectedGroupId(event.target.value)}
                    aria-label="Starting group"
                  >
                    {data.groups.map((group) => (
                      <option key={group.id} value={group.id}>
                        {group.name}
                      </option>
                    ))}
                  </SelectControl>
                </label>
                <button
                  className="primary-button form-submit-button"
                  type="button"
                  data-tooltip="Create this account and add the user to the starting group"
                  onClick={() => void addUser()}
                  disabled={!invite.email.trim() || pendingAction === "add-user"}
                >
                  Create Account
                </button>
              </div>
            )}

            {userSearch.trim() && displayedUsers.length === 0 && (
              <NobodyMatches search={userSearch} onClear={() => setUserSearch("")} />
            )}
            <div className="console-table-fit">
            <div className="table-scroll user-table-scroll">
              <table className="data-table user-table user-management-table">
                <colgroup>
                  <col className="user-table-select-col" />
                  <col className="user-table-name-col" />
                  <col className="user-table-role-col" />
                  <col className="user-table-groups-col" />
                  <col className="user-table-auth-col" />
                  <col className="user-table-status-col" />
                  <col className="user-table-active-col" />
                  <col className="user-table-actions-col" />
                </colgroup>
                <thead>
                  <tr>
                    <th />
                    <th>Name</th>
                    <th>Role</th>
                    <th>Groups</th>
                    <th>Sign-in</th>
                    <th>Status</th>
                    <th>Last Active</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {displayedUsers.map((user) => {
                    const editable = canModifyUser(data.me, user);
                    const selected = selectedUserIds.includes(user.id);
                    const rowRoleOptions = roleOptions.includes(user.role) ? roleOptions : [user.role, ...roleOptions];
                    const accessStatus = userAccessStatus(user);
                    const userGroupNames = user.group_ids.map((groupId) => groupName(data, groupId));
                    const visibleGroupNames = userGroupNames.slice(0, 1);
                    const hiddenGroupCount = Math.max(0, userGroupNames.length - visibleGroupNames.length);
                    return (
                      <tr key={user.id} className={!editable ? "locked-row" : ""}>
                        <td data-label="Select">
                          <input
                            type="checkbox"
                            aria-label={`Select ${user.display_name}`}
                            checked={selected}
                            disabled={!editable || !user.active || pendingAction === "deactivate-users"}
                            onChange={(event) =>
                              setSelectedUserIds((current) =>
                                event.target.checked ? [...current, user.id] : current.filter((id) => id !== user.id),
                              )
                            }
                          />
                        </td>
                        <td data-label="Name">
                          <span
                            className="person-cell user-identity-cell"
                            tabIndex={0}
                            data-tooltip={userIdentityTooltip(user)}
                          >
                            <UserAvatar user={user} className="mini-avatar" />
                            <span>
                              <strong>{user.display_name}</strong>
                              <small className="table-email">{user.email}</small>
                              {user.firm_name && <small>{user.firm_name}</small>}
                            </span>
                          </span>
                        </td>
                        <td data-label="Role">
                          <SelectControl
                            className="role-select"
                            value={user.role}
                            disabled={!editable}
                            aria-label={`Role for ${user.display_name}`}
                            onChange={(event) => void updateUser(user, { role: event.target.value as Role })}
                          >
                            {rowRoleOptions.map((role) => (
                              <option key={role} value={role}>
                                {ROLE_LABELS[role]}
                              </option>
                            ))}
                          </SelectControl>
                        </td>
                        <td data-label="Groups">
                          <span className="group-chip-list" title={userGroupNames.join(", ") || "No groups"}>
                            {visibleGroupNames.length ? (
                              <>
                                {visibleGroupNames.map((group) => (
                                  <span className="group-chip" key={group}>
                                    {group}
                                  </span>
                                ))}
                                {hiddenGroupCount > 0 && (
                                  <span className="group-chip group-chip-count" aria-label={`${hiddenGroupCount} more groups`}>
                                    +{hiddenGroupCount}
                                  </span>
                                )}
                              </>
                            ) : (
                              <span className="muted-value">None</span>
                            )}
                          </span>
                        </td>
                        <td data-label="Sign-in">
                          {user.auth_method === "local" ? "Password" : !user.auth_method || user.auth_method === "sso" ? "SSO" : user.auth_method}
                          <TwoStepStatus user={withSignInState(user)} />
                        </td>
                        <td data-label="Status">
                          <span className="status-enabled">
                            <span className={`dot ${accessStatus.dotClass}`} /> {accessStatus.label}
                          </span>
                        </td>
                        <td data-label="Last Active">{describeLastActive(user.last_active)}</td>
                        <td data-label="Actions">
                          <span className="user-row-actions">
                            <button
                              className="secondary-button compact"
                              type="button"
                              aria-label={`Model access for ${user.display_name}`}
                              data-tooltip={`See which models ${user.display_name} can use and why`}
                              onClick={() => setTraceUser({ id: user.id, name: user.display_name })}
                            >
                              <ShieldCheck size={14} />
                              Access
                            </button>
                            <button
                              className="secondary-button compact"
                              type="button"
                              aria-label={`Password for ${user.display_name}`}
                              data-tooltip={
                                user.id === data.me.id
                                  ? "Change your own password from your account panel"
                                  : user.role === "PLATFORM_OWNER"
                                    ? "Platform owner passwords can only be changed by the owner themselves"
                                    : passwordResetAllowed(user)
                                      ? `Set a new or temporary password for ${user.display_name}`
                                      : "Administrator password resets are managed outside this console"
                              }
                              disabled={!passwordResetAllowed(user) || !adminApi?.resetUserPassword}
                              onClick={() => setPasswordTarget({ user })}
                            >
                              <KeyRound size={14} />
                              Password
                            </button>
                            <button
                              className="secondary-button compact"
                              type="button"
                              aria-label={`${user.active ? "Deactivate" : "Activate"} ${user.display_name}`}
                              data-tooltip={
                                user.active
                                  ? `Deactivate ${user.display_name} and block their sign-in access`
                                  : `Reactivate ${user.display_name} so they can sign in again`
                              }
                              disabled={!editable || pendingAction === `user-${user.id}`}
                              onClick={() =>
                                user.active
                                  ? ask(deactivatePeopleQuestion([user], () => deactivateUser(user)))
                                  : void updateUser(user, { active: true })
                              }
                            >
                              {user.active ? <Ban size={14} /> : <CheckCircle2 size={14} />}
                              {user.active ? "Deactivate" : "Activate"}
                            </button>
                            <button
                              className="icon-button danger-lite-button"
                              type="button"
                              aria-label={`Delete ${user.display_name}`}
                              data-tooltip={
                                user.id === data.me.id
                                  ? "You cannot delete your own account"
                                  : user.role === "PLATFORM_OWNER"
                                    ? "Platform owner accounts cannot be deleted; deactivate them instead"
                                    : canDeleteUser(data.me, user)
                                      ? `Permanently delete ${user.display_name} and their chat history`
                                      : "Administrator account deletion is managed outside this console"
                              }
                              disabled={
                                !canDeleteUser(data.me, user) ||
                                !adminApi?.deleteUser ||
                                pendingAction === `user-${user.id}`
                              }
                              onClick={() => askDeleteUser(user)}
                            >
                              <Trash2 size={14} />
                            </button>
                            <PersonMenu user={withSignInState(user)} {...personActions(user)} />
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </div>
          </Panel>
        </Tabs.Content>

        <Tabs.Content value="groups" className="tab-content">
          <div className="admin-groups-grid">
            <GroupManagementPanel
              data={data}
              selectedGroupId={selectedGroup?.id}
              selectedGroupIdsForRemoval={selectedGroupIdsForRemoval}
              pendingAction={pendingAction}
              showCreate={showGroupCreate}
              groupDraft={groupDraft}
              bulkUserText={bulkUserText}
              onSelect={setSelectedGroupId}
              onToggleCreate={() => setShowGroupCreate((value) => !value)}
              onDraftChange={setGroupDraft}
              onBulkUserTextChange={setBulkUserText}
              onCreate={() => void addGroup()}
              onImportUsers={(group) => void importUsersToGroup(group)}
              onDelete={askRemoveGroup}
              onDeleteSelected={askRemoveSelectedGroups}
              onToggleRemoval={toggleGroupSelectionForRemoval}
              onPermissionChange={toggleGroupPermission}
              onUserMembershipChange={(user, group, next) => void setUserGroupMembership(user, group, next)}
            />
          </div>
        </Tabs.Content>

        <Tabs.Content value="model-access" className="tab-content">
          <ModelAccessRequestsPanel
            actorUserId={data.me.id}
            groups={data.groups}
            tenantSlug={matterTenantSlug(data)}
            onResolved={() =>
              onDataChange((current) => ({
                ...current,
                modelAccessRequestCount: Math.max(0, (current.modelAccessRequestCount ?? 0) - 1),
              }))
            }
          />
          <Panel
            className="model-access-panel"
            title="Model Access"
            subtitle="Available models for this workspace. Turn models on and choose which groups can use each one."
            actions={
              <div className="model-list-controls">
                <div className="status-filter" role="radiogroup" aria-label="Filter models by status">
                  {MODEL_STATUS_FILTER_OPTIONS.map((option) => {
                    const count =
                      option.value === "all"
                        ? adminVisibleModels.length
                        : option.value === "enabled"
                          ? activeModelCount
                          : adminVisibleModels.length - activeModelCount;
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
                <button
                  className="secondary-button"
                  type="button"
                  data-tooltip="Refresh the list of models available to this workspace"
                  onClick={() => void syncModelAccess()}
                  disabled={pendingAction === "sync-model-access"}
                >
                  <RefreshCw size={16} /> Sync models
                </button>
              </div>
            }
          >
            <div className="model-access-toolbar model-access-summary-toolbar">
              <dl className="model-access-metrics">
                <div>
                  <dt>Synced models</dt>
                  <dd>{adminVisibleModels.length}</dd>
                </div>
                <div>
                  <dt>Visible to users</dt>
                  <dd>{activeModelCount}</dd>
                </div>
                <div>
                  <dt>Available groups</dt>
                  <dd>{data.groups.length}</dd>
                </div>
              </dl>
              <label className="search-box model-access-search">
                <Search size={16} />
                <input
                  aria-label="Search model names"
                  value={modelAccessSearch}
                  onChange={(event) => setModelAccessSearch(event.target.value)}
                  placeholder="Search model names"
                />
              </label>
            </div>
            {!hasModelAccessGroups && (
              <div className="inline-warning model-access-empty-groups" role="note">
                <ShieldCheck size={16} />
                <span>
                  <strong>Create a group before enabling models.</strong>
                  <small>
                    People get access to models through their groups. Create at least one group first before turning
                    models on.
                  </small>
                </span>
              </div>
            )}

            <div className="console-table-fit">
            <div className="table-scroll">
              <table className="data-table model-access-table">
                <thead>
                  <tr>
                    <th>
                      <span className="model-column-header">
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
                    </th>
                    <th>
                      <span className="model-column-header">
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
                    </th>
                    <th>
                      <span className="model-column-header">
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
                    </th>
                    <th>User Access</th>
                    <th>Groups</th>
                    <th>Filters</th>
                    <th>Knowledge</th>
                    <th>Tools</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAdminVisibleModels.map((model) => {
                    const enabledForUsers = model.group_ids.length > 0;
                    const groupEditorOpen = openModelGroupId === model.id;
                    const pendingModelAccess = pendingAction === `model-access-${model.id}`;
                    const requiresGroupBeforeGrant = !enabledForUsers && !hasModelAccessGroups;
                    return (
                      <Fragment key={model.id}>
                        <tr>
                          <td data-label="Model">
                            <strong>{model.name}</strong>
                            <small className="table-subtext">{model.upstream_model_id ?? model.visibility ?? "workspace"}</small>
                          </td>
                          <td data-label="Provider">{model.provider_name}</td>
                          <td data-label="Runtime Route">{model.upstream_model_id ?? model.name}</td>
                          <td data-label="User Access">
                            <span className="model-grant-cell">
                              <Toggle
                                checked={enabledForUsers}
                                disabled={pendingModelAccess || requiresGroupBeforeGrant}
                                label={`Enable ${model.name} for users`}
                                tooltip={
                                  requiresGroupBeforeGrant
                                    ? `Create at least one group before turning on ${model.name}`
                                    : enabledForUsers
                                      ? `Hide ${model.name} from everyone in this workspace`
                                      : `Turn ${model.name} on for the groups that had it before, or for the default group`
                                }
                                onChange={(next) => toggleModelUserAccess(model, next)}
                              />
                              <em className={enabledForUsers ? "" : "restricted"}>
                                {pendingModelAccess
                                  ? "Saving..."
                                  : enabledForUsers
                                  ? `Visible to ${model.group_ids.length} group${model.group_ids.length === 1 ? "" : "s"}`
                                  : hasModelAccessGroups
                                    ? "Hidden from users"
                                    : "Create a group first"}
                              </em>
                            </span>
                          </td>
                          <td data-label="Groups">
                            <span className="model-groups-cell">
                              <button
                                className="secondary-button compact model-groups-button"
                                type="button"
                                aria-label={
                                  hasModelAccessGroups
                                    ? `Edit groups for ${model.name}`
                                    : `No groups available for ${model.name}`
                                }
                                data-tooltip={
                                  hasModelAccessGroups
                                    ? `Choose which groups can see and use ${model.name}`
                                    : `Create a tenant group before choosing access for ${model.name}`
                                }
                                aria-expanded={groupEditorOpen}
                                aria-controls={`model-groups-${model.id}`}
                                disabled={!hasModelAccessGroups}
                                onClick={() => setOpenModelGroupId((current) => (current === model.id ? null : model.id))}
                              >
                                <Users size={14} />
                                {model.group_ids.length
                                  ? `${model.group_ids.length} groups`
                                  : hasModelAccessGroups
                                    ? "Choose groups"
                                    : "No groups yet"}
                                <ChevronDown size={14} />
                              </button>
                            </span>
                          </td>
                          <td data-label="Filters">
                            <button
                              className="secondary-button compact model-filters-button"
                              type="button"
                              aria-label={`Configure content filters for ${model.name}`}
                              data-tooltip={
                                filterDialogApi
                                  ? `Choose which security and data-protection filters run on every ${model.name} conversation`
                                  : "Content filters are not available right now"
                              }
                              disabled={!filterDialogApi}
                              onClick={() => setFilterModelId(model.id)}
                            >
                              <SlidersHorizontal size={14} />
                              {model.content_filter_ids?.length
                                ? `${model.content_filter_ids.length} filter${model.content_filter_ids.length === 1 ? "" : "s"}`
                                : "Add filters"}
                            </button>
                          </td>
                          <td data-label="Knowledge">{model.knowledge_base_ids?.length ?? model.knowledge_config_ids?.length ?? 0} bases</td>
                          <td data-label="Tools">{model.tool_ids?.length ?? model.tool_config_ids?.length ?? 0} tools</td>
                        </tr>
                        {groupEditorOpen && (
                          <tr className="model-group-editor-row">
                            <td colSpan={8}>
                              <div className="model-group-editor" id={`model-groups-${model.id}`}>
                                <strong>Groups that can use {model.name}</strong>
                                <div className="model-group-check-grid">
                                  {data.groups.map((group) => (
                                    <label className="model-group-check" key={group.id}>
                                      <input
                                        type="checkbox"
                                        checked={model.group_ids.includes(group.id)}
                                        disabled={pendingAction === `model-access-${model.id}`}
                                        aria-label={`Allow ${model.name} for ${group.name}`}
                                        onChange={(event) => setModelGroupGrant(model, group.id, event.target.checked)}
                                      />
                                      <span>
                                        <strong>{group.name}</strong>
                                        <small>
                                          {groupMemberCount(data, group.id)} member
                                          {groupMemberCount(data, group.id) === 1 ? "" : "s"}
                                        </small>
                                      </span>
                                    </label>
                                  ))}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                  {filteredAdminVisibleModels.length === 0 && (
                    <tr>
                      <td colSpan={8}>
                        <span className="table-empty-state">
                          {modelProviderFilter.length > 0 || modelLabFilter.length > 0 || modelRouteTerm
                            ? "No models match the current column filters."
                            : modelStatusFilter === "all"
                              ? `No models match "${modelAccessSearch.trim()}".`
                              : `No ${modelStatusFilter} models match the current search.`}
                        </span>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            </div>
          </Panel>
        </Tabs.Content>

        <Tabs.Content value="tools" className="tab-content">
          <div className="admin-tools-stack">
            <ConnectorsPanel
              data={data}
              onDataChange={onDataChange}
              api={connectorApi}
              onStatus={setActionStatus}
            />
            <Panel
              title="Chat output actions"
              subtitle="Add approved buttons to assistant replies, such as export, formatting, or handoff actions. These are buttons for people to click—they do not add connected apps (MCP) or tools the AI runs on its own."
              actions={
                <button
                  className="secondary-button compact"
                  type="button"
                  data-tooltip={
                    toolBuilderApi
                      ? "Create a response action that appears on assistant messages"
                      : "Response actions are not available right now"
                  }
                  disabled={!toolBuilderApi}
                  onClick={() => setToolBuilder({ open: true, tool: null })}
                >
                  <Plus size={14} /> New response action
                </button>
              }
            >
              {data.tools.map((tool) => {
                return (
                  <div className="permission-row" key={tool.id}>
                    <span>
                      <Wrench size={15} />
                      {tool.name}
                      {tool.type === "custom_script" && <Pill tone="info">Response action</Pill>}
                    </span>
                    <span className="row-actions">
                      {tool.type === "custom_script" && (
                        <>
                          <button
                            className="secondary-button compact"
                            type="button"
                            aria-label={`Edit ${tool.name}`}
                            data-tooltip={`Edit the response action and script for ${tool.name}`}
                            disabled={!toolBuilderApi}
                            onClick={() => setToolBuilder({ open: true, tool })}
                          >
                            <Pencil size={14} /> Edit
                          </button>
                          <button
                            className="icon-button"
                            type="button"
                            aria-label={`Delete ${tool.name}`}
                            data-tooltip={`Delete the response action ${tool.name} for the whole workspace`}
                            disabled={pendingAction === `tool-delete-${tool.id}`}
                            onClick={() => askDeleteCustomTool(tool)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </>
                      )}
                      {toolOffersSignIn(tool) && (
                        <button
                          className="secondary-button compact"
                          type="button"
                          aria-label={`Authorize ${tool.name}`}
                          data-tooltip={
                            getToolSignInUrl
                              ? `Open the ${tool.name} sign-in screen in a new window to grant access`
                              : "Provider sign-in is not available right now"
                          }
                          disabled={!getToolSignInUrl || pendingAction === `tool-authorize-${tool.id}`}
                          onClick={() => void authorizeTool(tool)}
                        >
                          <KeyRound size={14} /> Authorize
                        </button>
                      )}
                      <Pill tone={tool.enabled ? "success" : "warning"}>{tool.enabled ? "Enabled" : "Draft"}</Pill>
                      <Toggle
                        checked={tool.enabled}
                        disabled={pendingAction === `tool-${tool.id}`}
                        label={`Enable ${tool.name}`}
                        tooltip={
                          tool.enabled
                            ? `Turn off ${tool.name} so people and agents can no longer use it`
                            : `Turn on ${tool.name} for this workspace`
                        }
                        onChange={(next) => toggleTool(tool, next)}
                      />
                    </span>
                  </div>
                );
              })}
            </Panel>
          </div>
        </Tabs.Content>

        <Tabs.Content value="sso" className="tab-content">
          <Panel
            title="SSO and Provisioning"
            subtitle="Connect your organization's Single Sign-On (SSO) provider, test the connection, create accounts automatically on first sign-in, and map provider groups. Secrets are encrypted and stored safely on the server."
            actions={
              canManageSso ? (
                <button
                  className="secondary-button compact"
                  type="button"
                  data-tooltip="Connect an SSO identity provider for this workspace"
                  onClick={() => setShowSsoCreate((open) => !open)}
                >
                  <Plus size={14} />{" "}
                  <StableLabel
                    label={showSsoCreate ? "Close form" : "Add SSO configuration"}
                    reserve={["Close form", "Add SSO configuration"]}
                  />
                </button>
              ) : undefined
            }
          >
            {!canManageSso && (
              <div className="inline-warning" role="note">
                <Pill tone="warning">Policy</Pill>
                <span>
                  Organization policy makes SSO configuration read-only in this console.
                </span>
              </div>
            )}
            {showSsoCreate && canManageSso && (
              <SsoCreateForm
                pending={pendingAction === "sso:create"}
                onCancel={() => setShowSsoCreate(false)}
                onCreate={createSsoConfiguration}
              />
            )}
            {data.ssoConfigs.length === 0 && !showSsoCreate ? (
              <div className="audit-empty-state">
                <ShieldCheck size={20} />
                <span>
                  <strong>No SSO providers connected yet</strong>
                  <small>
                    {canManageSso
                      ? "Connect an identity provider so people in this workspace can sign in with SSO, get accounts created automatically, and join the right groups."
                      : "SSO connections are managed by your service team under your current policy."}
                  </small>
                </span>
              </div>
            ) : (
              <div className="settings-grid">
                {data.ssoConfigs.map((config) => (
                  <SsoConfigCard
                    key={config.id}
                    config={config}
                    groups={data.groups}
                    canManage={canManageSso}
                    pendingAction={pendingAction}
                    testResult={ssoTestResults[config.id]}
                    onToggleEnforce={(next) => toggleSsoEnforcement(config, next)}
                    onSaveMappings={(mappings) => saveSsoGroupMappings(config, mappings)}
                    onDelete={() => askRemoveSsoConfiguration(config)}
                    onTest={() => void runSsoConnectionTest(config)}
                  />
                ))}
              </div>
            )}
          </Panel>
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
              subtitle="The server's own record of every AI run in this organization: who ran it, which model answered, and exactly when. Use it to confirm activity at a given time. Open a chat run to read that conversation. Draft text stays with its author."
              actions={
                <DataExportControl
                  label="AI activity log"
                  filenameBase={["aperture-admin-runtime-analytics", scopeFilenamePart(runtimeScope, adminAuditUserOptions)]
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
                label="Activity log filter"
                scope={runtimeScope}
                onChange={setRuntimeScope}
                users={adminAuditUserOptions}
                allUsersLabel="All admins and users"
                selectedCount={filteredRuntimeAuditRows.length}
                totalCount={runtimeAuditRows.length}
              />
              <div className="feedback-summary-grid">
                <div className="feedback-summary-card">
                    <span>Total runs</span>
                    <strong>{filteredRuntimeAuditRows.length}</strong>
                    <small>Chat and Draft runs by admins and users.</small>
                  </div>
                  <div className="feedback-summary-card">
                    <span>Chat</span>
                    <strong>{chatRuntimeRows.length}</strong>
                    <small>Responses in Chat.</small>
                  </div>
                  <div className="feedback-summary-card">
                    <span>Drafts</span>
                    <strong>{draftRuntimeRows.length}</strong>
                    <small>Draft creation and revision runs.</small>
                </div>
              </div>

              {auditTrailError ? (
                <div className="audit-empty-state">
                  <ShieldAlert size={20} />
                  <span>
                    <strong>Activity log could not be loaded</strong>
                    <small>{auditTrailError}</small>
                  </span>
                </div>
              ) : filteredRuntimeAuditRows.length > 0 ? (
                <RuntimeRecordList
                  records={filteredRuntimeAuditRows}
                  ariaLabel="Workspace AI activity log"
                  formatTime={formatAdminAuditTimestamp}
                  loadThreadRecords={
                    listThreadPromptActivity
                      ? (threadId) => listThreadPromptActivity(data.me.id, threadId, mutationContext)
                      : undefined
                  }
                />
              ) : (
                <div className="audit-empty-state">
                  <Clock3 size={20} />
                  <span>
                    <strong>No AI runs recorded yet</strong>
                    <small>Chat and Draft activity will appear here once people start using AI.</small>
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
                  ? "Thumbs ratings, written notes, and issue reports from people in this workspace."
                  : "Thumbs ratings recorded in this browser. Workspace-wide feedback and issue reports appear when the service is connected."
              }
              actions={
                <DataExportControl
                  label="chat feedback"
                  filenameBase="aperture-admin-chat-feedback"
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
                users={adminAuditUserOptions}
                allUsersLabel="All admins and users"
                selectedCount={filteredChatFeedback.length + filteredIssueReports.length}
                totalCount={scopedChatFeedback.length + scopedIssueReports.length}
              />
              <div className="feedback-summary-grid">
                <div className="feedback-summary-card">
                  <span>Total feedback</span>
                  <strong>{filteredChatFeedback.length}</strong>
                  <small>Ratings on assistant replies.</small>
                </div>
                <div className="feedback-summary-card">
                  <span>Positive</span>
                  <strong>{positiveFeedback.length}</strong>
                  <small>Thumbs up responses.</small>
                </div>
                <div className="feedback-summary-card">
                  <span>Negative</span>
                  <strong>{negativeFeedback.length}</strong>
                  <small>Thumbs down responses for review.</small>
                </div>
                <div className="feedback-summary-card">
                  <span>Issue reports</span>
                  <strong>{filteredIssueReports.length}</strong>
                  <small>Problems reported through Help.</small>
                </div>
              </div>

              {filteredChatFeedback.length > 0 && (
                <div className="feedback-event-list scrollable-log-list" aria-label="Admin chat feedback events">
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
                          <small>
                            {item.thread_title} · {item.model_id} · {item.user_name}
                          </small>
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
                      <button className="link-button" type="button" onClick={() => {
                          setLocalSection("reports");
                          onSectionChange?.("reports");
                        }}>
                        Manage in Reports
                      </button>
                    )}
                  </div>
                  <div className="feedback-event-list scrollable-log-list" aria-label="Admin platform issue reports">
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
                    <small>Response ratings and issue reports will appear here.</small>
                  </span>
                </div>
              )}
            </Panel>

            {feedbackPreview && (
              <FeedbackConversationPreview
                item={feedbackPreview}
                sentLabel={formatFeedbackTimestamp(feedbackPreview.created_at)}
                loadThreadRecords={
                  adminApi?.listThreadPromptActivity
                    ? (threadId) =>
                        Promise.resolve(
                          adminApi.listThreadPromptActivity!(data.me.id, threadId, mutationContext),
                        )
                    : undefined
                }
                onClose={() => setFeedbackPreview(null)}
              />
            )}
            {issueReportPreview && (
              <IssueReportPreview
                item={issueReportPreview}
                sentLabel={formatFeedbackTimestamp(issueReportPreview.created_at)}
                loadScreenshot={
                  adminApi?.loadIssueReportScreenshot
                    ? (reportId) => adminApi.loadIssueReportScreenshot!(data.me.id, reportId)
                    : undefined
                }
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
              subtitle="Saved prompt counts by model, date, and person for the selected range."
              actions={
                <button
                  className="secondary-button compact"
                  type="button"
                  data-tooltip="Reload model activity from saved prompts"
                  onClick={() => setAuditTrailRefreshToken((token) => token + 1)}
                >
                  <RefreshCw size={14} /> Refresh
                </button>
              }
              defaultCollapsed
            >
              <SectionScopeFilter
                label="Model activity filter"
                scope={activityScope}
                onChange={setActivityScope}
                users={adminAuditUserOptions}
                allUsersLabel="All admins and users"
                selectedCount={analyticsPromptActivityRows.length}
                totalCount={promptActivityRows.length}
              />
              {promptActivityError ? (
                <div className="audit-empty-state">
                  <ShieldAlert size={20} />
                  <span>
                    <strong>Model activity could not be loaded</strong>
                    <small>{promptActivityError}</small>
                  </span>
                </div>
              ) : !listPromptActivity ? (
                <div className="audit-empty-state">
                  <BarChart3 size={20} />
                  <span>
                    <strong>Model activity is unavailable</strong>
                    <small>Usage charts appear here when the activity service is connected.</small>
                  </span>
                </div>
              ) : promptActivity === null ? (
                <div className="audit-empty-state">
                  <LineChart size={20} />
                  <span>
                    <strong>Model activity is loading</strong>
                    <small>Reading saved prompts for admins and users.</small>
                  </span>
                </div>
              ) : promptActivityRows.length === 0 ? (
                <div className="audit-empty-state">
                  <BarChart3 size={20} />
                  <span>
                    <strong>No model activity yet</strong>
                    <small>Model and user charts will fill in as people send prompts in this workspace.</small>
                  </span>
                </div>
              ) : analyticsPromptActivityRows.length === 0 ? (
                <div className="audit-empty-state">
                  <BarChart3 size={20} />
                  <span>
                    <strong>No model activity matches this filter</strong>
                    <small>Adjust this section's user or date filter to review older or newer prompt activity.</small>
                  </span>
                </div>
              ) : (
                <>
                  <div className="model-activity-chart-grid">
                    <section className="model-activity-card" aria-label="Admin model activity bar chart">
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
                                {row.userCount} user{row.userCount === 1 ? "" : "s"} · latest{" "}
                                {formatAdminAuditTimestamp(row.latestAt)}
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

                    <section className="model-activity-card" aria-label="Admin model usage line chart">
                      <div className="model-activity-chart-header">
                        <span>
                          <LineChart size={16} />
                          <strong>Prompt trend</strong>
                        </span>
                        <small>
                          {promptUsageTrendRows.length} day{promptUsageTrendRows.length === 1 ? "" : "s"}
                        </small>
                      </div>
                      <div className="model-activity-line-chart">
                        <svg viewBox="0 0 320 140" role="img" aria-label="Admin prompt usage trend by day">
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

                  <section className="model-user-activity" aria-label="Admin users by prompt activity">
                    <div className="model-activity-chart-header">
                      <span>
                        <Users size={16} />
                        <strong>Users by prompt activity</strong>
                      </span>
                      <small>
                        {promptUserRows.length} active user{promptUserRows.length === 1 ? "" : "s"}
                      </small>
                    </div>
                    <div className="model-user-activity-list" role="list">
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
              subtitle="Recorded usage across chat, drafts, agents, automations, and the API. Token counts come directly from each model provider and stay blank when a provider doesn't report them."
              actions={
                <>
                  <DataExportControl
                    label="usage records"
                    filenameBase="aperture-admin-usage-records"
                    items={usageRecordsInScope}
                    loadRows={exports.usage}
                    getTimestamp={(item) => item.created_at}
                    columns={USAGE_RECORD_EXPORT_COLUMNS}
                  />
                  <button
                    className="secondary-button compact"
                    type="button"
                    data-tooltip="Reload usage records"
                    onClick={() => setAuditTrailRefreshToken((token) => token + 1)}
                  >
                    <RefreshCw size={14} /> Refresh monitor
                  </button>
                </>
              }
              defaultCollapsed
            >
              <SectionScopeFilter
                label="Usage filter"
                scope={usageScope}
                onChange={setUsageScope}
                users={adminAuditUserOptions}
                allUsersLabel="All admins and users"
                selectedCount={usageRecordsInScope.length}
                totalCount={usageRecords.length}
              />
              {usageError ? (
                <div className="audit-empty-state">
                  <ShieldAlert size={20} />
                  <span>
                    <strong>Usage analytics could not be loaded</strong>
                    <small>{usageError}</small>
                  </span>
                </div>
              ) : !adminApi?.getUsageSummary ? (
                <div className="audit-empty-state">
                  <BarChart3 size={20} />
                  <span>
                    <strong>Usage analytics are unavailable</strong>
                    <small>Per-user usage appears here when the usage service is connected.</small>
                  </span>
                </div>
              ) : usageSummary === null ? (
                <div className="audit-empty-state">
                  <LineChart size={20} />
                  <span>
                    <strong>Usage analytics are loading</strong>
                    <small>Reading recorded AI usage for this workspace.</small>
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
                          Usage appears here as people send messages. Older chats saved before usage tracking was
                          turned on show message counts only.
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
                            <small>{usageSummary.totals.prompt_tokens == null ? "not reported" : "reported by provider"}</small>
                          </div>
                          <div className="feedback-summary-card">
                            <span>Completion tokens</span>
                            <strong>{formatTokenCount(usageSummary.totals.completion_tokens)}</strong>
                            <small>{usageSummary.totals.completion_tokens == null ? "not reported" : "reported by provider"}</small>
                        </div>
                        <div className="feedback-summary-card">
                          <span>Total tokens</span>
                          <strong>{formatTokenCount(usageSummary.totals.total_tokens)}</strong>
                          <small>
                            {usageSummary.totals.tokens_reported_messages.toLocaleString()} of{" "}
                            {usageSummary.totals.messages.toLocaleString()} messages reported tokens
                          </small>
                        </div>
                        <div className="feedback-summary-card">
                          <span>Models used</span>
                          <strong>{usageSummary.totals.models_used.toLocaleString()}</strong>
                          <small>distinct models in range</small>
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
                          <small>
                            {usageSummary.by_user.length.toLocaleString()} user
                            {usageSummary.by_user.length === 1 ? "" : "s"} · click a row to add or remove that person
                          </small>
                        </div>
                        <div className="model-user-activity-list scrollable-log-list usage-user-list" role="list">
                          {usageSummary.by_user.map((row) => (
                            <ActivityPersonCard
                              key={row.user_id}
                              name={row.user_name || row.user_id}
                              detail={`${formatAdminAuditRole(row.user_role)} · ${row.model_count} model${
                                row.model_count === 1 ? "" : "s"
                              } · ${row.surfaces.join(", ")} · last active ${formatAdminAuditTimestamp(row.last_active_at)}`}
                              count={row.message_count}
                              countLabel={row.message_count === 1 ? "message" : "messages"}
                              tokensLabel={`${formatTokenCount(row.total_tokens)} tokens`}
                              onSelect={() => setUsageScope((scope) => toggleScopeUser(scope, row.user_id))}
                              selected={usageScope.userIds.includes(row.user_id)}
                              tooltip={`Add or remove ${row.user_name || row.user_id} from the filter`}
                            />
                          ))}
                        </div>
                      </section>
                      {usageSummary.backfilled_record_count > 0 ? (
                        <p className="usage-token-muted">
                          {usageSummary.backfilled_record_count.toLocaleString()} older record
                          {usageSummary.backfilled_record_count === 1 ? "" : "s"} in range came from chat history saved
                          before usage tracking began and may show message counts only.
                        </p>
                      ) : null}
                    </>
                  )}
                </>
              )}
            </Panel>

            <UsageBudgetPanels data={data} />
          </div>
        </Tabs.Content>

        <Tabs.Content value="policies" className="tab-content">
          <div className="admin-memory-stack">
            <AdminPolicyOverviewPanel
              data={data}
              defaultGroup={defaultGroup}
              memoryPolicy={memoryPolicy}
              pendingAction={pendingAction}
              onDefaultPermissionChange={toggleDefaultGroupPolicyPermission}
            />
            {twoStepPolicyApi && (
              <TwoStepPolicyPanel
                workspaceName={data.currentTenant.name}
                includesYou={data.me.tenant_id === data.currentTenant.id}
                ask={ask}
                {...twoStepPolicyApi}
              />
            )}
            <PersonalDataProtectionPanel actorUserId={data.me.id} />
            {memoryTabVisible ? (
              <MemoryAdminPanel
                policy={memoryPolicy}
                stats={memoryStats}
                error={memoryError}
                pendingAction={pendingAction}
                onPolicyChange={(patch) => void saveMemoryPolicy(patch)}
                onPurgeUser={(stat) => void purgeMemoriesForUser(stat)}
                onRefresh={() => setMemoryRefreshToken((token) => token + 1)}
              />
            ) : (
              <Panel
                title={<><Brain size={18} /> Memory governance</>}
                subtitle="Memory duration, automatic learning, and compliance deletion controls become available when personalization memory is turned on for your service."
                defaultCollapsed
              >
                <div className="policy-callout">
                  <Lock size={15} />
                  <span>Personalization memory is turned off under your current service policy. Any settings you previously saved are preserved.</span>
                </div>
              </Panel>
            )}

          </div>
        </Tabs.Content>

        <Tabs.Content value="datasets" className="tab-content">
          {activeSection === "datasets" && (
            <TrainingDatasetsConsole actorUserId={data.me.id} groups={data.groups} models={data.models} />
          )}
        </Tabs.Content>

        <Tabs.Content value="audit" className="tab-content">
          <div className="audit-console-grid">
            <Panel
              title="Admin Audit"
              subtitle="Security and governance highlights for your workspace's users, prompts, connections, SSO, models, and audit events."
            >
              <AuditSummaryBoard items={adminAuditSummary} groups={ADMIN_AUDIT_GROUPS} />
            </Panel>

            <Panel
              title={
                <>
                  <BarChart3 size={18} /> Audit Insights
                </>
              }
              subtitle="Trends behind the signals above for this organization: severity by day, security alerts, who is acting, which areas are changing, and when."
            >
              <AuditInsights
                events={adminVisibleAuditTrailRows}
                alerts={securityAlertRows}
                formatTimestamp={formatAdminAuditTimestamp}
                formatRole={formatAdminAuditRole}
                modelName={modelName}
                eventLimit={AUDIT_EVENT_PAGE_SIZE}
                alertLimit={AUDIT_ALERT_PAGE_SIZE}
              />
            </Panel>

            <Panel
              title="Recent Governance Activity"
              subtitle="A quick snapshot of your workspace's sign-in, user, model, and connector status."
              defaultCollapsed
            >
              <div className="audit-row">
                <ListChecks size={17} />
                <span>
                  <strong>Identity</strong>
                  <small>{data.ssoConfigs.filter((config) => config.enforced).length} required SSO provider{data.ssoConfigs.filter((config) => config.enforced).length === 1 ? "" : "s"}</small>
                </span>
                <time>Now</time>
              </div>
              <div className="audit-row">
                <Users size={17} />
                <span>
                  <strong>Users</strong>
                  <small>{adminAuditUsers.filter((user) => user.active).length} active admins and users</small>
                </span>
                <time>Now</time>
              </div>
              <div className="audit-row">
                <Bot size={17} />
                <span>
                  <strong>Models</strong>
                  <small>{activeModelCount} model{activeModelCount === 1 ? "" : "s"} shared with groups</small>
                </span>
                <time>Now</time>
              </div>
              <div className="audit-row">
                <Wrench size={17} />
                <span>
                  <strong>Connectors</strong>
                  <small>{data.connectors.filter((connector) => connector.tenant_enabled).length} enabled connector{data.connectors.filter((connector) => connector.tenant_enabled).length === 1 ? "" : "s"}</small>
                </span>
                <time>Now</time>
              </div>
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
                  adminApi?.listThreadPromptActivity
                    ? (threadId) =>
                        Promise.resolve(
                          adminApi.listThreadPromptActivity!(
                            data.me.id,
                            threadId,
                            mutationContext,
                          ),
                        )
                    : undefined
                }
                onBatchAction={
                  adminApi?.runRetentionBatch
                    ? (action, threadIds) => runRetentionBatchAction(action, threadIds)
                    : undefined
                }
              />
            </RetentionPanel>

            <Panel
              title="User Prompt Activity"
              subtitle="Review saved prompts from people in this workspace by person, conversation, model, and time."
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
                    data-tooltip="Reload prompt activity for the selected scope"
                    onClick={() => setAuditTrailRefreshToken((token) => token + 1)}
                  >
                    <RefreshCw size={14} /> Refresh monitor
                  </button>
                </>
              }
              defaultCollapsed
            >
              <SectionScopeFilter
                label="Prompt activity filter"
                scope={promptScope}
                onChange={setPromptScope}
                users={adminAuditUserOptions}
                allUsersLabel="All admins and users"
                selectedCount={auditPromptActivityRows.length}
                totalCount={promptActivityRows.length}
              />
              {promptActivityError ? (
                <div className="audit-empty-state">
                  <ShieldAlert size={20} />
                  <span>
                    <strong>Prompt activity could not be loaded</strong>
                    <small>{promptActivityError}</small>
                  </span>
                </div>
              ) : !listPromptActivity ? (
                <div className="audit-empty-state">
                  <MessageSquareText size={20} />
                  <span>
                    <strong>Prompt activity is unavailable</strong>
                    <small>Saved prompts appear here when the activity service is connected.</small>
                  </span>
                </div>
              ) : promptActivity === null ? (
                <div className="audit-empty-state">
                  <MessageSquareText size={20} />
                  <span>
                    <strong>Prompt activity is loading</strong>
                    <small>Loading saved chat prompts for this workspace.</small>
                  </span>
                </div>
              ) : promptActivityRows.length === 0 ? (
                <div className="audit-empty-state">
                  <MessageSquareText size={20} />
                  <span>
                    <strong>No saved prompts found</strong>
                    <small>Prompts appear here after an admin or user sends and saves chat activity.</small>
                  </span>
                </div>
              ) : auditPromptActivityRows.length === 0 ? (
                <div className="audit-empty-state">
                  <MessageSquareText size={20} />
                  <span>
                    <strong>No prompts match this filter</strong>
                    <small>Adjust this section's user or date filter to review older or newer prompt activity.</small>
                  </span>
                </div>
              ) : (
                <PromptActivityList
                  records={auditPromptActivityRows}
                  ariaLabel="Admin user prompt activity"
                  formatTimestamp={formatPromptRecordTimestamp}
                  extraThreadSearchText={promptSearchExtras}
                  loadThreadRecords={
                    listThreadPromptActivity
                      ? (threadId) => listThreadPromptActivity(data.me.id, threadId, mutationContext)
                      : undefined
                  }
                />
              )}

            </Panel>

            <Panel
              title="Security Alerts"
              subtitle="Data-protection and suspicious-activity alerts triggered by prompts, with sensitive details hidden in the preview snippets."
              defaultCollapsed
            >
              <SectionScopeFilter
                label="Security alert filter"
                scope={securityScope}
                onChange={setSecurityScope}
                users={adminAuditUserOptions}
                allUsersLabel="All admins and users"
                selectedCount={auditSecurityAlerts.length}
                totalCount={securityAlertRows.length}
              />
              <div className="audit-alert-summary">
                <Pill tone={unacknowledgedSecurityAlerts.length ? "warning" : "success"}>
                  {unacknowledgedSecurityAlerts.length} active
                </Pill>
                <Pill tone="neutral">
                  {auditSecurityAlerts.filter((alert) => alert.acknowledged).length} acknowledged
                </Pill>
              </div>

              {securityAlertsError ? (
                <div className="audit-empty-state">
                  <ShieldAlert size={20} />
                  <span>
                    <strong>Security alerts could not be loaded</strong>
                    <small>{securityAlertsError}</small>
                  </span>
                </div>
              ) : !listSecurityAlerts ? (
                <div className="audit-empty-state">
                  <ShieldAlert size={20} />
                  <span>
                    <strong>Security alerts are unavailable</strong>
                    <small>Data-protection and activity alerts appear here when the alert service is connected.</small>
                  </span>
                </div>
              ) : securityAlerts === null ? (
                <div className="audit-empty-state">
                  <ShieldAlert size={20} />
                  <span>
                    <strong>Security alerts are loading</strong>
                    <small>Loading data-protection and suspicious-activity alerts.</small>
                  </span>
                </div>
              ) : securityAlertRows.length === 0 ? (
                <div className="audit-empty-state">
                  <ShieldCheck size={20} />
                  <span>
                    <strong>No security alerts yet</strong>
                    <small>Prompts that trigger data-protection or safety rules will appear here with sensitive details hidden.</small>
                  </span>
                </div>
              ) : auditSecurityAlerts.length === 0 ? (
                <div className="audit-empty-state">
                  <ShieldCheck size={20} />
                  <span>
                    <strong>No security alerts match this filter</strong>
                    <small>Adjust this section's user or date filter to review older or newer alert activity.</small>
                  </span>
                </div>
              ) : (
                <div className="security-alert-list scrollable-log-list" role="list" aria-label="Admin security alerts">
                  {auditSecurityAlerts.map((alert) => {
                    const actionKey = `security-alert:${alert.id}`;
                    return (
                      <div className={`security-alert-row${alert.acknowledged ? " is-acknowledged" : ""}`} role="listitem" key={alert.id}>
                        {alert.acknowledged ? <ShieldCheck size={17} /> : <ShieldAlert size={17} />}
                        <span>
                          <strong>{alert.rule_label}</strong>
                          <small>
                            {alert.user_name || alert.user_id} · {flaggedIn(alert)} ·{" "}
                            {formatSecurityAlertTimestamp(alert.created_at)}
                          </small>
                          <p>{alert.snippet || "No snippet available."}</p>
                        </span>
                        <div className="security-alert-actions">
                          <Pill tone={alert.acknowledged ? "neutral" : securityAlertPillTone(alert)}>
                            {alert.acknowledged ? "Acknowledged" : alert.severity}
                          </Pill>
                          <button
                            className="secondary-button compact"
                            type="button"
                            disabled={!adminApi?.acknowledgeSecurityAlert || pendingAction === actionKey}
                            onClick={() => void setSecurityAlertAcknowledged(alert, !alert.acknowledged)}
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
              subtitle="A permanent, chronological log of admin, user, chat, and knowledge-base activity in this workspace, newest first."
              defaultCollapsed
              actions={
                <>
                  <DataExportControl
                    label="admin audit trail"
                    filenameBase="aperture-admin-audit-trail"
                    items={visibleAuditTrailRows}
                    loadRows={exports.trail}
                    getTimestamp={(item) => item.created_at}
                    columns={AUDIT_TRAIL_EXPORT_COLUMNS}
                  />
                  <button
                    className="secondary-button compact"
                    type="button"
                    data-tooltip="Reload the audit trail to show the latest workspace events"
                    onClick={() => setAuditTrailRefreshToken((token) => token + 1)}
                  >
                    <RefreshCw size={14} /> Refresh monitor
                  </button>
                </>
              }
            >
              <SectionScopeFilter
                label="Audit trail filter"
                scope={trailScope}
                onChange={setTrailScope}
                users={adminAuditUserOptions}
                allUsersLabel="All admins and users"
                selectedCount={auditTrailRows.length}
                totalCount={adminVisibleAuditTrailRows.length}
              />
              {auditTrailError ? (
                <div className="audit-empty-state">
                  <ShieldAlert size={20} />
                  <span>
                    <strong>Audit trail could not be loaded</strong>
                    <small>{auditTrailError}</small>
                  </span>
                </div>
              ) : auditTrail === null ? (
                <div className="audit-empty-state">
                  <ListChecks size={20} />
                  <span>
                    <strong>Audit trail is unavailable</strong>
                    <small>Workspace events appear here when the audit service is connected.</small>
                  </span>
                </div>
              ) : auditTrail.length === 0 ? (
                <div className="audit-empty-state">
                  <ListChecks size={20} />
                  <span>
                    <strong>No audit events recorded yet</strong>
                    <small>Account, group, access, knowledge-base, and chat activity will appear here as it happens.</small>
                  </span>
                </div>
              ) : auditTrailRows.length === 0 ? (
                <div className="audit-empty-state">
                  <ListChecks size={20} />
                  <span>
                    <strong>No audit events match this filter</strong>
                    <small>Adjust the person or date filter above to see other workspace events.</small>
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
                    <div className="audit-trail-list scrollable-log-list" role="list" aria-label="Workspace audit events">
                      {visibleAuditTrailRows.map((event) => {
                        const severity = auditEventSeverity(event);
                        return (
                          <div className="audit-row audit-event-row" role="listitem" key={event.id}>
                            <ListChecks size={17} />
                            <span>
                              <strong>{event.action_type || event.action}</strong>
                              <small>
                                {event.actor_name} ({formatAdminAuditRole(event.actor_role)}) · {event.target_type}:{" "}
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
                            <time dateTime={event.created_at}>{formatAdminAuditTimestamp(event.created_at)}</time>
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
            <SupportTicketsConsole variant="admin" api={supportApi} />
          </Tabs.Content>
        )}

        <Tabs.Content value="alerts" className="tab-content">
          <AlertsConsole variant="admin" api={alertsApi} actorOptions={alertActorOptions} />
        </Tabs.Content>
      </Tabs.Root>
      {traceUser && (
        <UserModelAccessTrace
          actorUserId={data.me.id}
          targetUserId={traceUser.id}
          targetName={traceUser.name}
          groups={data.groups}
          onClose={() => setTraceUser(null)}
        />
      )}
    </div>
  );
}

function GroupManagementPanel({
  data,
  selectedGroupId,
  selectedGroupIdsForRemoval,
  pendingAction,
  showCreate,
  groupDraft,
  bulkUserText,
  onSelect,
  onToggleCreate,
  onDraftChange,
  onBulkUserTextChange,
  onCreate,
  onImportUsers,
  onDelete,
  onDeleteSelected,
  onToggleRemoval,
  onPermissionChange,
  onUserMembershipChange,
}: {
  data: BootstrapData;
  selectedGroupId?: string;
  selectedGroupIdsForRemoval: string[];
  pendingAction: string | null;
  showCreate: boolean;
  groupDraft: AdminGroupCreateInput;
  bulkUserText: string;
  onSelect: (groupId: string) => void;
  onToggleCreate: () => void;
  onDraftChange: (draft: AdminGroupCreateInput) => void;
  onBulkUserTextChange: (text: string) => void;
  onCreate: () => void;
  onImportUsers: (group: Group) => void;
  onDelete: (groupId: string) => void;
  onDeleteSelected: () => void;
  onToggleRemoval: (groupId: string, selected: boolean) => void;
  onPermissionChange: (key: string, next: boolean) => void;
  onUserMembershipChange: (user: User, group: Group, next: boolean) => void;
}) {
  const selectedGroup = data.groups.find((group) => group.id === selectedGroupId) ?? defaultGroupFor(data) ?? data.groups[0];
  const [groupDetailTab, setGroupDetailTab] = useState("users");
  const selectedPermissions = selectedGroup ? permissionsForGroup(selectedGroup) : defaultGroupPermissions();
  const selectedPlatformUsers = selectedGroup ? groupMemberCount(data, selectedGroup.id) : 0;
  const pendingUsers = data.visibleUsers.filter((user) => isPendingPlatformUser(user)).length;
  const removableSelectedCount = selectedGroupIdsForRemoval.filter((groupId) =>
    data.groups.some((group) => group.id === groupId && !group.default_group),
  ).length;

  return (
    <Panel
      className="group-list group-management-panel"
      title="Groups"
      subtitle="Create groups, manage members, and choose what each group can access. Default Users stays protected as your baseline group."
      actions={
        <button
          className="secondary-button compact"
          type="button"
          data-tooltip={showCreate ? "Close the new group form without saving" : "Create a new group"}
          onClick={onToggleCreate}
        >
          {showCreate ? <X size={15} /> : <FolderPlus size={15} />}
          <StableLabel label={showCreate ? "Close" : "Add Group"} reserve={["Close", "Add Group"]} />
        </button>
      }
    >
      <div className="group-workspace">
        {showCreate && (
          <div className="group-section-panel">
            <div className="inline-form group-create-form">
              <label>
                Group name
                <input value={groupDraft.name} onChange={(event) => onDraftChange({ ...groupDraft, name: event.target.value })} />
              </label>
              <label>
                Optional SSO group ID
                <input
                  value={groupDraft.entra_object_id}
                  onChange={(event) => onDraftChange({ ...groupDraft, entra_object_id: event.target.value })}
                />
              </label>
              <GroupCreateAddMeRow
                actor={data.me}
                checked={Boolean(groupDraft.add_me)}
                onChange={(next) => onDraftChange({ ...groupDraft, add_me: next })}
              />
              <button
                className="primary-button form-submit-button"
                type="button"
                data-tooltip="Create this group so you can assign users and permissions"
                onClick={onCreate}
                disabled={pendingAction === "create-group"}
              >
                <FolderPlus size={16} /> Create group
              </button>
            </div>
          </div>
        )}

        <div className="group-section-panel group-catalog-panel">
          <div className="group-toolbar">
            <span>
              {data.groups.length} group{data.groups.length === 1 ? "" : "s"} · {pendingUsers} unassigned user{pendingUsers === 1 ? "" : "s"}
            </span>
            <button
              className="secondary-button compact danger-lite-button"
              type="button"
              data-tooltip="Permanently delete the checked groups and their member assignments"
              onClick={onDeleteSelected}
              disabled={removableSelectedCount === 0 || pendingAction === "delete-groups"}
            >
              <Trash2 size={14} /> Remove selected
            </button>
          </div>

          <div className="managed-group-list">
            {data.groups.map((group) => {
              const markedForRemoval = selectedGroupIdsForRemoval.includes(group.id);
              const memberCount = groupMemberCount(data, group.id);
              const protectedDefault = Boolean(group.default_group);
              return (
                <div key={group.id} className={`group-card managed-group-card ${group.id === selectedGroupId ? "is-active" : ""}`}>
                  <input
                    type="checkbox"
                    aria-label={`Select ${group.name} for removal`}
                    checked={markedForRemoval}
                    disabled={protectedDefault}
                    onChange={(event) => onToggleRemoval(group.id, event.target.checked)}
                  />
                  <button
                    className="group-card-main"
                    type="button"
                    data-tooltip={`Select ${group.name} to review its members and permissions`}
                    onClick={() => onSelect(group.id)}
                  >
                    <Users size={22} />
                    <span>
                      <strong>{group.name}</strong>
                      <small>{memberCount} member{memberCount === 1 ? "" : "s"}</small>
                    </span>
                    <Pill tone={protectedDefault ? "success" : "info"}>
                      {protectedDefault ? "Default group" : "Custom group"}
                    </Pill>
                  </button>
                  <button
                    className="secondary-button compact"
                    type="button"
                    data-tooltip={`Open ${group.name} settings to manage users, permissions, and imports`}
                    onClick={() => {
                      onSelect(group.id);
                      setGroupDetailTab("users");
                    }}
                  >
                    Manage
                  </button>
                  <button
                    className="icon-button danger-lite-button"
                    type="button"
                    aria-label={`Remove ${group.name}`}
                    data-tooltip={
                      protectedDefault
                        ? `${group.name} is the protected default group and cannot be deleted`
                        : `Permanently delete ${group.name} and its member assignments`
                    }
                    onClick={() => onDelete(group.id)}
                    disabled={protectedDefault || pendingAction === `delete-group-${group.id}`}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {selectedGroup ? (
          <section className="group-section-panel selected-group-panel" aria-label={`${selectedGroup.name} group settings`}>
            <header className="group-workspace-summary">
              <span>
                <strong>{selectedGroup.name}</strong>
                <small>
                  {selectedGroup.default_group
                    ? "Protected baseline group for new accounts. You can still adjust its permissions and model access."
                    : "Managed in this console. Optional SSO mappings only place people into pending access."}
                </small>
              </span>
              <dl>
                <div>
                  <dt>Members</dt>
                  <dd>{selectedPlatformUsers}</dd>
                </div>
                <div>
                  <dt>Unassigned users</dt>
                  <dd>{pendingUsers}</dd>
                </div>
                <div>
                  <dt>Permissions on</dt>
                  <dd>{Object.values(selectedPermissions).filter(Boolean).length}</dd>
                </div>
              </dl>
              <Pill tone="success">{selectedGroup.default_group ? "Protected" : "Active"}</Pill>
            </header>

            <Tabs.Root value={groupDetailTab} onValueChange={setGroupDetailTab} className="group-section-tabs">
              <Tabs.List className="section-tabs-list" aria-label={`${selectedGroup.name} group controls`}>
                {["Users", "Permissions", "Import"].map((tab) => (
                  <Tabs.Trigger
                    key={tab}
                    className="section-tab-trigger"
                    value={tab.toLowerCase()}
                    data-tooltip={`Open the ${tab} settings for ${selectedGroup.name}`}
                  >
                    {tab}
                  </Tabs.Trigger>
                ))}
              </Tabs.List>

              <Tabs.Content value="users" className="section-tab-content">
                <GroupUsersSection
                  data={data}
                  group={selectedGroup}
                  pendingAction={pendingAction}
                  onUserMembershipChange={onUserMembershipChange}
                />
              </Tabs.Content>

              <Tabs.Content value="permissions" className="section-tab-content">
                <GroupPermissionsSection
                  group={selectedGroup}
                  pendingAction={pendingAction}
                  downstreamApiEnabled={Boolean(data.platformSettings?.downstream_api_enabled)}
                  onPermissionChange={onPermissionChange}
                />
              </Tabs.Content>

              <Tabs.Content value="import" className="section-tab-content">
                <GroupImportSection
                  group={selectedGroup}
                  bulkUserText={bulkUserText}
                  pendingAction={pendingAction}
                  onBulkUserTextChange={onBulkUserTextChange}
                  onImportUsers={onImportUsers}
                />
              </Tabs.Content>
            </Tabs.Root>
          </section>
        ) : (
          <section className="group-section-panel group-editor-empty">
            <strong>No group selected</strong>
            <span>Create a group to assign users and permissions.</span>
          </section>
        )}
      </div>
    </Panel>
  );
}

/* Platform owners hold no group membership, so only tenant admins get this switch. */
function GroupCreateAddMeRow({
  actor,
  checked,
  onChange,
}: {
  actor: User;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  if (actor.role !== "TENANT_ADMIN") return null;
  return (
    <div className="permission-row group-create-add-me">
      <span>Add me to this group</span>
      <Toggle
        checked={checked}
        label="Add me to this group"
        tooltip={
          checked ? "You will be a member of the new group and get the access it grants" : "You will not be a member of the new group"
        }
        onChange={onChange}
      />
    </div>
  );
}

function GroupImportSection({
  group,
  bulkUserText,
  pendingAction,
  onBulkUserTextChange,
  onImportUsers,
}: {
  group: Group;
  bulkUserText: string;
  pendingAction: string | null;
  onBulkUserTextChange: (text: string) => void;
  onImportUsers: (group: Group) => void;
}) {
  return (
    <section className="group-section-panel group-import-panel" aria-label={`${group.name} import users`}>
      <div className="group-editor-section">
        <header>
          <strong>Import Users to {group.name}</strong>
          <small>Paste email addresses for existing workspace accounts. People keep their current groups and are added to this one.</small>
        </header>
        <div className="bulk-group-import">
          <label>
            User emails
            <textarea
              value={bulkUserText}
              onChange={(event) => onBulkUserTextChange(event.target.value)}
              placeholder="One email per line, or paste comma-separated emails"
              rows={4}
            />
          </label>
          <button
            className="secondary-button"
            type="button"
            data-tooltip={`Add every pasted email address as a member of ${group.name}`}
            onClick={() => onImportUsers(group)}
            disabled={pendingAction === `group-import-${group.id}`}
          >
            <Upload size={15} /> Add users to group
          </button>
        </div>
      </div>
    </section>
  );
}

function GroupUsersSection({
  data,
  group,
  pendingAction,
  onUserMembershipChange,
}: {
  data: BootstrapData;
  group?: Group;
  pendingAction: string | null;
  onUserMembershipChange: (user: User, group: Group, next: boolean) => void;
}) {
  if (!group) {
    return (
      <section className="group-section-panel group-editor-empty">
        <strong>No group selected</strong>
        <span>Create a group to manage its members.</span>
      </section>
    );
  }

  const canJoin = canJoinOwnGroup(data.me, group);
  const groupEditorUsers = data.visibleUsers
    .filter((user) => user.role !== "PLATFORM_OWNER")
    .sort((a, b) => Number(canJoin && b.id === data.me.id) - Number(canJoin && a.id === data.me.id));

  return (
    <section className="group-section-panel" aria-label={`${group.name} users`}>
      <div className="group-editor-section">
        <header>
          <strong>Workspace members</strong>
          <small>{groupUsersHint(data.me, canJoin)}</small>
        </header>
        <div className="table-scroll group-user-table-scroll">
          <table className="data-table group-user-table">
            <thead>
              <tr>
                <th>User</th>
                <th>Role</th>
                <th>Status</th>
                <th>Member</th>
              </tr>
            </thead>
            <tbody>
              {groupEditorUsers.map((user) => (
                <GroupUserRow
                  key={user.id}
                  actor={data.me}
                  user={user}
                  group={group}
                  pendingAction={pendingAction}
                  onUserMembershipChange={onUserMembershipChange}
                />
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

function GroupUserRow({
  actor,
  user,
  group,
  pendingAction,
  onUserMembershipChange,
}: {
  actor: User;
  user: User;
  group: Group;
  pendingAction: string | null;
  onUserMembershipChange: (user: User, group: Group, next: boolean) => void;
}) {
  const isMember = user.group_ids.includes(group.id);
  const pending = isPendingPlatformUser(user);
  const isMe = user.id === actor.id;
  const editable = canModifyUser(actor, user) || (isMe && canJoinOwnGroup(actor, group));
  const pendingKey = `group-user-${group.id}-${user.id}`;
  const toggleCopy = groupMemberToggleCopy(actor, user, group, isMember);
  return (
    <tr>
      <td data-label="User">
        <span className="person-cell compact-person-cell user-identity-cell" tabIndex={0} data-tooltip={userIdentityTooltip(user)}>
          <UserAvatar user={user} className="mini-avatar" />
          <span>
            <strong>{user.display_name}</strong>
            <small>{user.email}</small>
          </span>
          {isMe && <Pill tone="info">You</Pill>}
        </span>
      </td>
      <td data-label="Role">{ROLE_LABELS[user.role]}</td>
      <td data-label="Status">
        <Pill tone={isMember ? "success" : pending ? "warning" : "neutral"}>
          {isMember ? "In group" : pending ? "Pending" : "Not in group"}
        </Pill>
      </td>
      <td data-label="Member">
        <Toggle
          checked={isMember}
          disabled={!editable || pendingAction === pendingKey}
          label={toggleCopy.label}
          tooltip={toggleCopy.tooltip}
          onChange={(next) => onUserMembershipChange(user, group, next)}
        />
      </td>
    </tr>
  );
}

function GroupPermissionsSection({
  group,
  pendingAction,
  downstreamApiEnabled,
  onPermissionChange,
}: {
  group?: Group;
  pendingAction: string | null;
  downstreamApiEnabled: boolean;
  onPermissionChange: (key: string, next: boolean) => void;
}) {
  if (!group) {
    return (
      <section className="group-section-panel group-editor-empty">
        <strong>No group selected</strong>
        <span>Create a group to edit permissions.</span>
      </section>
    );
  }

  const permissions = permissionsForGroup(group);

  return (
    <section className="group-section-panel" aria-label={`${group.name} permissions`}>
      <div className="group-editor-section">
        <header>
          <strong>Group Permissions</strong>
          <small>Everyday permissions start on. API keys, connected apps (MCP), API sources, Hermes, and builder tools stay off until you turn them on.</small>
        </header>
        <div className="group-permission-grid">
          {GROUP_PERMISSION_SECTIONS.map((section) => (
            <section className="permission-section" key={section.title}>
              <strong>{section.title}</strong>
              {section.permissions.map((permission) => {
                const Icon = permission.icon;
                const checked = Boolean(permissions[permission.key]);
                const blockedByServicePolicy =
                  permission.key === "api_access" && !downstreamApiEnabled && !checked;
                return (
                  <div className="permission-row detailed-permission-row" key={permission.key}>
                    <span>
                      <span className="perm-icon">
                        <Icon size={14} />
                      </span>
                      <span>
                        <strong>{permission.label}</strong>
                        <small>
                          {blockedByServicePolicy
                            ? "Personal API keys are turned off under your current service policy."
                            : permission.description}
                        </small>
                      </span>
                    </span>
                    <Toggle
                      checked={checked}
                      disabled={
                        blockedByServicePolicy ||
                        pendingAction === `group-permission-${group.id}-${permission.key}`
                      }
                      label={permission.label}
                      tooltip={
                        blockedByServicePolicy
                          ? "Personal API keys are turned off under your current service policy"
                          : checked
                          ? `Turn off "${permission.label}" to restrict ${group.name}`
                          : `Turn on "${permission.label}" for ${group.name}`
                      }
                      onChange={(next) => onPermissionChange(permission.key, next)}
                    />
                  </div>
                );
              })}
            </section>
          ))}
        </div>
      </div>
    </section>
  );
}

function groupUsersHint(actor: User, canJoin: boolean) {
  if (actor.role !== "TENANT_ADMIN") return "Turn switches on or off to manage who belongs to this group.";
  const self = canJoin ? "You created this group, so you can add yourself." : "You can only add yourself to groups you created.";
  return `Turn switches on or off to manage who belongs to this group. Only your service team can add or remove other administrators. ${self}`;
}

/** Approval opens the door but hands over no key, and nobody is told by email. */
function signInNeededReason(approved: ApprovedAccessRequest, ssoConfigs: SsoConfig[]): string {
  // A server that says so has already looked at the organization's own sign-in.
  const sso =
    !approved.temporary_password_needed &&
    ssoConfigs.find((config) => config.status === "ready" || config.status === "enforced");
  const base = `${approved.display_name} is approved, but cannot sign in until you give them a password. No email has been sent.`;
  return sso ? `${base} If they will sign in with ${sso.name}, close this instead.` : base;
}

function canModifyUser(actor: User, target: User) {
  if (actor.role === "PLATFORM_OWNER") return true;
  if (actor.role !== "TENANT_ADMIN") return false;
  return target.tenant_id === actor.tenant_id && target.role !== "TENANT_ADMIN" && target.role !== "PLATFORM_OWNER";
}

/* Owners may delete admins and users; tenant admins may delete regular users
 * in their own tenant. Nobody deletes owners or their own account. The API
 * enforces the same boundary server-side. */
function canDeleteUser(actor: User, target: User) {
  if (target.id === actor.id || target.role === "PLATFORM_OWNER") return false;
  return canModifyUser(actor, target);
}

const ADMIN_AUDIT_GROUPS: AuditSummaryGroup[] = [
  { id: "security", label: "Security signals" },
  { id: "identity", label: "Identity & access" },
  { id: "operations", label: "Models & workspace" },
];

function adminAuditSummaryCards(
  data: BootstrapData,
  securityAlerts: SecurityAlert[],
  auditTrailRows: AuditEvent[],
  promptRows: UserPromptRecord[],
): AuditSummaryItem[] {
  const activeVisibleUsers = data.visibleUsers.filter((user) => user.active && user.role !== "PLATFORM_OWNER");
  const adminUsers = activeVisibleUsers.filter((user) => user.role === "TENANT_ADMIN");
  const regularUsers = activeVisibleUsers.filter((user) => user.role !== "TENANT_ADMIN");
  const connectorIssueRecords = data.connectors.filter((connector) => connector.tenant_enabled && connector.auth_status === "error");
  const ungroupedModelRecords = data.models.filter((model) => model.platform_enabled && model.group_ids.length === 0);
  const activePromptAlerts = securityAlerts.filter((alert) => !alert.acknowledged);
  const criticalEvents = auditTrailRows.filter((event) => auditEventSeverity(event) === "critical");
  const tenantUsers = data.visibleUsers.filter((user) => user.role !== "PLATFORM_OWNER");
  const unassignedUserRecords = activeVisibleUsers.filter((user) => user.group_ids.length === 0);

  return [
    {
      group: "security",
      label: "Audit events",
      value: String(auditTrailRows.length),
      detail: auditTrailRows.length === 1 ? "workspace event in range" : "workspace events in range",
      issue: false,
      description: "Audit events currently loaded for admin and user activity in this workspace.",
      sections: [
        {
          label: "Audit events",
          emptyText: "No audit events were recorded in this date range.",
          items: auditTrailRows.map((event) => ({
            label: event.action_type || event.action,
            detail: `${event.actor_name || event.actor_id} · ${event.target_name || event.target || "No target"} · ${formatAdminAuditTimestamp(event.created_at)}${event.detail ? ` · ${event.detail}` : ""}`,
          })),
        },
      ],
    },
    {
      group: "security",
      label: "Critical events",
      value: String(criticalEvents.length),
      detail: "high-severity audit events",
      issue: criticalEvents.length > 0,
      description: "High-severity audit events in this workspace for the loaded range.",
      sections: [
        {
          label: "Critical audit events",
          emptyText: "No critical audit events in this period.",
          items: criticalEvents.map((event) => ({
            label: event.action_type || event.action,
            detail: `${event.actor_name || event.actor_id} · ${event.target_name || event.target || "No target"} · ${formatAdminAuditTimestamp(event.created_at)}${event.detail ? ` · ${event.detail}` : ""}`,
          })),
        },
      ],
    },
    {
      group: "security",
      label: "Prompt watchlist",
      value: String(activePromptAlerts.length),
      detail: activePromptAlerts.length === 1 ? "active data-protection or safety alert" : "active data-protection or safety alerts",
      issue: activePromptAlerts.length > 0,
      description: "Unreviewed data-protection and suspicious-activity alerts for people in this workspace.",
      sections: [
        {
          label: "Active prompt alerts",
          emptyText: "No active data-protection or safety alerts right now.",
          items: activePromptAlerts.map((alert) => ({
            label: alert.rule_label,
            detail: `${alert.user_name || alert.user_id} · ${flaggedIn(alert)} · ${alert.severity} ${alert.category} · ${alert.surface} · ${formatSecurityAlertTimestamp(alert.created_at)}${alert.snippet ? ` · ${alert.snippet}` : ""}`,
          })),
        },
      ],
    },
    {
      group: "operations",
      label: "Prompt volume",
      value: String(promptRows.length),
      detail: "saved prompts in scope",
      issue: false,
      description: "Saved prompts in this workspace, showing who sent them, the conversation, model, and any alerts.",
      sections: [
        {
          label: "Saved prompt records",
          emptyText: "No saved prompts found yet.",
          items: promptRows.map((record) => ({
            label: record.thread_title,
            detail: `${record.user_name || record.user_id} · ${record.model_id} · ${formatPromptRecordTimestamp(record)} · ${record.alert_count} alert${record.alert_count === 1 ? "" : "s"}`,
          })),
        },
      ],
    },
    {
      group: "identity",
      label: "Active admins",
      value: String(adminUsers.length),
      detail: "workspace admin accounts",
      issue: adminUsers.length === 0,
      description: "Active administrator accounts in this workspace.",
      sections: [
        {
          label: "Active workspace administrators",
          emptyText: "No active administrator accounts were found.",
          items: adminUsers.map((user) => ({
            label: user.display_name || user.email,
            detail: `${user.email} · ${user.auth_method || "sign-in method not recorded"} · last active: ${describeLastActive(user.last_active)}`,
          })),
        },
      ],
    },
    {
      group: "identity",
      label: "Active users",
      value: String(regularUsers.length),
      detail: "active member accounts",
      issue: false,
      description: "Active member accounts in this workspace.",
      sections: [
        {
          label: "Active members",
          emptyText: "No active member accounts were found.",
          items: regularUsers.map((user) => ({
            label: user.display_name || user.email,
            detail: `${user.email} · ${formatAdminAuditRole(user.role)} · ${user.group_ids.length} group${user.group_ids.length === 1 ? "" : "s"} · last active: ${describeLastActive(user.last_active)}`,
          })),
        },
      ],
    },
    {
      group: "operations",
      label: "Connector issues",
      value: String(connectorIssueRecords.length),
      detail: "connectors with sign-in errors",
      issue: connectorIssueRecords.length > 0,
      description: "Enabled workspace connectors currently reporting a sign-in or authentication error.",
      sections: [
        {
          label: "Connector sign-in errors",
          emptyText: "All enabled connectors are healthy.",
          items: connectorIssueRecords.map((connector) => ({
            label: connector.name,
            detail: `${connector.category} · ${connector.description || "Authentication error"} · last sync ${connector.last_sync || "not recorded"}`,
          })),
        },
      ],
    },
    {
      group: "operations",
      label: "Ungrouped models",
      value: String(ungroupedModelRecords.length),
      detail: "enabled models without groups",
      issue: ungroupedModelRecords.length > 0,
      description: "Available models that have not been assigned to any group yet.",
      sections: [
        {
          label: "Models without group assignments",
          emptyText: "Every available model is assigned to at least one group.",
          items: ungroupedModelRecords.map((model) => ({
            label: model.name,
            detail: `${model.provider_name || model.provider_id} · no groups assigned`,
          })),
        },
      ],
    },
    alertResponseSignal(securityAlerts, tenantUsers, formatAdminAuditTimestamp),
    afterHoursSignal(auditTrailRows, formatAdminAuditTimestamp),
    failedOperationsSignal(auditTrailRows, formatAdminAuditTimestamp),
    accessRequestsSignal(tenantUsers, formatAdminAuditTimestamp),
    neverSignedInSignal(tenantUsers, formatAdminAuditRole),
    roleChangesSignal(auditTrailRows, formatAdminAuditTimestamp, formatAdminAuditRole),
    credentialChangesSignal(auditTrailRows, formatAdminAuditTimestamp),
    {
      group: "operations",
      label: "Unassigned users",
      value: String(unassignedUserRecords.length),
      detail: "active users without a group",
      issue: false,
      description:
        "Active users who aren't in a group yet, so they can't use models until an administrator assigns them to one.",
      sections: [
        {
          label: "Active users without a group",
          emptyText: "Every active user belongs to at least one group.",
          items: unassignedUserRecords.map((user) => ({
            label: user.display_name || user.email,
            detail: `${user.email} · ${formatAdminAuditRole(user.role)} · last active: ${describeLastActive(user.last_active)}`,
          })),
        },
      ],
    },
    pendingApprovalsSignal(data.agentRuns, formatAdminAuditTimestamp),
    automationFailuresSignal(data.automations, formatAdminAuditTimestamp),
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

function formatPromptRecordTimestamp(record: UserPromptRecord) {
  return formatAdminAuditTimestamp(record.created_at_iso || record.created_at);
}

function formatSecurityAlertTimestamp(value: string) {
  return formatAdminAuditTimestamp(value);
}

function securityAlertPillTone(alert: SecurityAlert): "warning" | "danger" | "info" {
  if (alert.severity.toLowerCase() === "high") return "danger";
  if (alert.category.toLowerCase() === "behavior") return "warning";
  return "info";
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
    const dateKey = new Date(timestamp).toISOString().slice(0, 10);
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

function promptUsageTrendPoint(count: number, index: number, rows: Array<{ count: number }>) {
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

function formatAdminAuditTimestamp(value: string) {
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

function formatAccessRequestedAt(value?: string | null) {
  if (!value) return "Requested recently";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Requested recently";
  return `Requested ${new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date)}`;
}

function formatAdminAuditRole(role: string) {
  return ROLE_LABELS[role as Role] ?? role;
}

function assignableRoles(actor: User): Role[] {
  return actor.role === "PLATFORM_OWNER" ? PLATFORM_OWNER_ASSIGNABLE_ROLES : ROLE_ORDER;
}

function upsertUsers(users: User[], nextUser: User) {
  if (users.some((user) => user.id === nextUser.id)) {
    return users.map((user) => (user.id === nextUser.id ? { ...user, ...nextUser } : user));
  }
  return [...users, nextUser];
}

function upsertGroups(groups: Group[], nextGroup: Group) {
  return upsertGroupReducer(groups, nextGroup);
}

function upsertGroupReducer(groups: Group[], nextGroup: Group) {
  if (groups.some((group) => group.id === nextGroup.id)) {
    return groups.map((group) => (group.id === nextGroup.id ? { ...group, ...nextGroup } : group));
  }
  return [...groups, nextGroup];
}

function removeGroupsFromBootstrap(data: BootstrapData, groupIds: Set<string>): BootstrapData {
  return {
    ...data,
    groups: data.groups.filter((group) => !groupIds.has(group.id)),
    users: data.users.map((user) => removeGroupsFromUser(user, groupIds)),
    visibleUsers: data.visibleUsers.map((user) => removeGroupsFromUser(user, groupIds)),
    models: data.models.map((model) => ({
      ...model,
      group_ids: model.group_ids.filter((groupId) => !groupIds.has(groupId)),
    })),
    knowledgeBases: data.knowledgeBases.map((base) => withoutKnowledgeGroups(base, groupIds, data.groups)),
    promptTemplates: data.promptTemplates.map((item) => withoutSharedGroups(item, "group_ids", groupIds)),
    skillFiles: data.skillFiles.map((item) => withoutSharedGroups(item, "group_ids", groupIds)),
    tools: data.tools.map((item) => withoutSharedGroups(item, "allowed_group_ids", groupIds)),
  };
}

/* What only the removed groups could use is turned off, as the server does:
 * with no group left it would otherwise be open to the whole workspace. */
function withoutSharedGroups<K extends string, T extends { enabled: boolean; only_me?: boolean } & Record<K, string[]>>(
  item: T,
  key: K,
  groupIds: Set<string>,
): T {
  return {
    ...item,
    [key]: item[key].filter((groupId) => !groupIds.has(groupId)),
    ...(sharedOnlyWith(item[key], groupIds) ? { enabled: false, only_me: true } : {}),
  };
}

function turnedOffNote(names: string[] | void): string {
  return names?.length ? ` These were turned off: ${names.join(", ")}.` : "";
}

function removeGroupsFromUser(user: User, groupIds: Set<string>): User {
  return { ...user, group_ids: user.group_ids.filter((groupId) => !groupIds.has(groupId)) };
}

function defaultGroupPermissions() {
  return { ...DEFAULT_GROUP_PERMISSIONS };
}

function permissionsForGroup(group: Group, patch: Record<string, boolean> = {}) {
  return { ...DEFAULT_GROUP_PERMISSIONS, ...group.permissions, ...patch };
}

function mergeSyncedModelCatalog(currentModels: ModelConfig[], syncedModels: ModelConfig[]): ModelConfig[] {
  const syncedById = new Map(syncedModels.map((model) => [model.id, model]));
  const currentIds = new Set(currentModels.map((model) => model.id));
  const mergedCurrent = currentModels.map((model) => {
    const syncedModel = syncedById.get(model.id);
    if (syncedModel) return { ...model, ...syncedModel, platform_enabled: true };
    return model.platform_enabled ? { ...model, platform_enabled: false, group_ids: [] } : model;
  });
  const newModels = syncedModels.filter((model) => !currentIds.has(model.id)).map((model) => ({ ...model, platform_enabled: true }));
  return [...mergedCurrent, ...newModels];
}

function ownMembershipMessage(group: Group, member: boolean) {
  return member ? `You are now a member of ${group.name}.` : `You are no longer a member of ${group.name}.`;
}

/* add_me starts on: a tenant admin who makes a group usually means to work
 * in it, and it only takes effect for tenant admins (owners hold no groups). */
function emptyGroupDraft(tenantId: string): AdminGroupCreateInput {
  return {
    tenant_id: tenantId,
    add_me: true,
    name: "",
    distinguished_name: "Platform-managed group",
    entra_object_id: "",
    synced: true,
    user_count: 0,
    permissions: defaultGroupPermissions(),
  };
}

function defaultGroupFor(data: BootstrapData) {
  return data.groups.find((group) => group.default_group);
}

function groupName(data: BootstrapData, groupId: string) {
  return data.groups.find((group) => group.id === groupId)?.name ?? groupId;
}

function groupMemberCount(data: BootstrapData, groupId: string) {
  return data.visibleUsers.filter((user) => user.role !== "PLATFORM_OWNER" && user.group_ids.includes(groupId)).length;
}

function isPendingPlatformUser(user: User) {
  return user.active && user.role !== "PLATFORM_OWNER" && user.group_ids.length === 0;
}

function userAccessStatus(user: User) {
  if (!user.active) return { label: "Inactive", dotClass: "red" };
  if (isPendingPlatformUser(user)) return { label: "Pending", dotClass: "yellow" };
  return { label: "Active", dotClass: "green" };
}

function parseBulkUserEmails(text: string) {
  return Array.from(
    new Set(
      text
        .split(/[\s,;]+/)
        .map((item) => item.trim().toLowerCase())
        .filter((item) => item.includes("@")),
    ),
  );
}

function errorMessage(error: unknown) {
  if (error instanceof Error && error.message) return error.message;
  return "Unknown error.";
}

/** What the console says after an attempt to start a provider's sign-in. */
function signInStatus(tool: ToolConfig, start: ProviderSignInStart): ActionStatus {
  if (start.outcome === "started") {
    return { tone: "info", message: `Finish signing in to ${tool.name} in the window that just opened.` };
  }
  if (start.outcome === "blocked") {
    return {
      tone: "danger",
      message:
        "Your browser stopped the sign-in window from opening. Allow pop-ups for this site, then choose Authorize again.",
    };
  }
  return { tone: "danger", message: `Couldn't start sign-in for ${tool.name}: ${start.reason}` };
}

/**
 * Budget failures keep the backend's exact detail; a 429 rejection surfaces
 * its real Retry-After wait. Nothing here retries automatically.
 */
function budgetErrorMessage(error: unknown): string {
  if (error instanceof UsageBudgetRequestError) {
    const base =
      error.status === 429
        ? `The backend rejected the request with HTTP 429: ${error.message}`
        : error.message;
    if (error.retryAfterSeconds !== null) {
      const seconds = error.retryAfterSeconds;
      const hours = Math.floor(seconds / 3600);
      const minutes = Math.floor((seconds % 3600) / 60);
      const wait = seconds < 60 ? `${seconds}s` : hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
      return `${base} The backend accepts new work after ${wait} (next UTC day); nothing is retried automatically.`;
    }
    return base;
  }
  return errorMessage(error);
}

const TENANT_BUDGET_TITLE = (
  <>
    <DatabaseZap size={18} /> Workspace Usage Budget
  </>
);
const TENANT_BUDGET_SUBTITLE =
  "View-only summary of your workspace's overall usage limit and current UTC period.";
const ALLOCATIONS_TITLE = (
  <>
    <DatabaseZap size={18} /> Token Allocations
  </>
);
const ALLOCATIONS_SUBTITLE =
  "Set daily, weekly, or monthly token caps for specific people or groups (reset on UTC time). If more than one cap applies, the lowest cap is used.";

/** Analytics' budget and allocations for the tenant in scope. Budgets belong
 * to one organization: an owner on a service with several has none in scope,
 * so nothing is read and each panel says why. */
function UsageBudgetPanels({ data }: { data: BootstrapData }) {
  if (!tenantScopeMissing(data)) {
    return (
      <>
        <TenantDailyBudgetPanel userId={data.me.id} tenantSlug={matterTenantSlug(data)} />
        <UsageAllocationsPanel data={data} />
      </>
    );
  }
  return (
    <>
      {[
        { className: "tenant-budget-panel", title: TENANT_BUDGET_TITLE, subtitle: TENANT_BUDGET_SUBTITLE },
        { className: "usage-allocations-panel", title: ALLOCATIONS_TITLE, subtitle: ALLOCATIONS_SUBTITLE },
      ].map((panel) => (
        <Panel
          key={panel.className}
          className={`model-activity-panel ${panel.className}`}
          title={panel.title}
          subtitle={panel.subtitle}
          defaultCollapsed
        >
          <div className="audit-empty-state">
            <DatabaseZap size={20} />
            <span>
              <strong>{NO_TENANT_IN_SCOPE_TITLE}</strong>
              <small>{NO_TENANT_IN_SCOPE_DETAIL}</small>
            </span>
          </div>
        </Panel>
      ))}
    </>
  );
}

/**
 * Read-only view of this tenant's live UTC token-budget state from
 * `GET /api/admin/usage-budget`. Tenant admins cannot change the limit here —
 * only platform owners can, so no edit control is rendered. A platform owner
 * passes `tenantSlug` for the tenant whose console it is previewing.
 */
function TenantDailyBudgetPanel({ userId, tenantSlug }: { userId: string; tenantSlug: string | undefined }) {
  const [budget, setBudget] = useState<TenantUsageBudgetSnapshot | null>(null);
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);

  useEffect(() => {
    let active = true;
    setBudgetError(null);
    getAdminUsageBudget(userId, { tenantSlug })
      .then((snapshot) => {
        if (!active) return;
        setBudget(snapshot);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setBudget(null);
        setBudgetError(budgetErrorMessage(error));
      });
    return () => {
      active = false;
    };
  }, [userId, tenantSlug, refreshToken]);

  return (
    <Panel
      className="model-activity-panel tenant-budget-panel"
      title={TENANT_BUDGET_TITLE}
      subtitle={TENANT_BUDGET_SUBTITLE}
      defaultCollapsed
      actions={
        <button
          className="secondary-button compact"
          type="button"
          data-tooltip="Reload current budget usage"
          onClick={() => setRefreshToken((token) => token + 1)}
        >
          <RefreshCw size={14} /> Refresh
        </button>
      }
    >
      {budgetError ? (
        <div className="audit-empty-state">
          <ShieldAlert size={20} />
          <span>
            <strong>Budget state could not be loaded</strong>
            <small>{budgetError}</small>
          </span>
        </div>
      ) : budget === null ? (
        <div className="audit-empty-state">
          <DatabaseZap size={20} />
          <span>
            <strong>Loading budget state</strong>
            <small>Loading current workspace usage.</small>
          </span>
        </div>
      ) : (
        <>
          <div className="feedback-summary-grid">
            <div className="feedback-summary-card">
              <span>{budget.budget_period === "day" ? "Daily" : budget.budget_period === "week" ? "Weekly" : "Monthly"} limit</span>
              <strong>
                {budget.limit_value === 0
                  ? "Unlimited"
                  : budget.budget_unit === "usd"
                    ? new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(budget.limit_value)
                    : `${budget.limit_value.toLocaleString()} tokens`}
              </strong>
              <small>A limit of 0 means unlimited.</small>
            </div>
            <div className="feedback-summary-card">
              <span>{budget.budget_unit === "usd" ? "Reported spend" : "Reported tokens"}</span>
              <strong>
                {budget.budget_unit === "usd"
                  ? new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 6 }).format(budget.reported_cost_usd)
                  : budget.reported_tokens.toLocaleString()}
              </strong>
              <small>UTC {budget.period_start} – {budget.period_end}.</small>
            </div>
            <div className="feedback-summary-card">
                  <span>Counted responses</span>
                  <strong>{(budget.budget_unit === "usd" ? budget.cost_metered_completions : budget.metered_completions).toLocaleString()}</strong>
                  <small>Responses where the provider reported exact {budget.budget_unit === "usd" ? "cost" : "token"} usage.</small>
                </div>
                <div className="feedback-summary-card">
                  <span>Unreported responses</span>
                  <strong>{(budget.budget_unit === "usd" ? budget.cost_unmetered_completions : budget.unmetered_completions).toLocaleString()}</strong>
                  <small>Responses where the provider did not report {budget.budget_unit === "usd" ? "cost" : "token"} usage; never estimated.</small>
                </div>
              </div>
              {(budget.budget_unit === "usd" ? budget.reported_cost_overflowed : budget.reported_tokens_overflowed) && (
                <p className="inline-warning" role="alert">
                  <ShieldAlert size={14} /> This period's {budget.budget_unit === "usd" ? "spend" : "token"} total exceeded the counter's maximum displayable value; actual usage is at least the amount shown.
                </p>
          )}
          <p className="usage-token-muted">
            Limit last changed {formatAdminAuditTimestamp(budget.updated_at)}
            {budget.updated_by ? ` by ${budget.updated_by}` : ""}. Your organization's overall usage limit is
            managed by your service team.
          </p>
        </>
      )}
    </Panel>
  );
}

type SsoCreateDraft = {
  provider: string;
  protocol: "OIDC" | "WORKOS";
  name: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
  workosOrganizationId: string;
  domains: string;
  jit: boolean;
};

const SSO_PROVIDER_PRESETS: Array<{
  value: string;
  label: string;
  issuer: string;
  hint?: string;
  protocol?: "WORKOS";
}> = [
  {
    value: "entra-id",
    label: "Microsoft Entra ID",
    issuer: "https://login.microsoftonline.com/{tenant-id}/v2.0",
    hint: "Replace {tenant-id} with your Microsoft Entra directory (tenant) ID.",
  },
  { value: "google-workspace", label: "Google Workspace", issuer: "https://accounts.google.com" },
  { value: "okta", label: "Okta", issuer: "https://{your-domain}.okta.com" },
  { value: "custom-oidc", label: "Custom OIDC provider", issuer: "" },
  {
    value: "workos",
    label: "WorkOS (AuthKit)",
    issuer: "",
    protocol: "WORKOS",
    hint: "Uses your own WorkOS account. WorkOS runs the sign-in page and your organization's SSO connection.",
  },
];

/** Display label for a stored protocol value. */
function ssoProtocolLabel(protocol: SsoConfig["protocol"]): string {
  return protocol === "WORKOS" ? "WorkOS AuthKit" : protocol;
}

function SsoCreateForm({
  pending,
  onCancel,
  onCreate,
}: {
  pending: boolean;
  onCancel: () => void;
  onCreate: (draft: SsoCreateDraft) => void;
}) {
  const [preset, setPreset] = useState(SSO_PROVIDER_PRESETS[0]);
  const [draft, setDraft] = useState<SsoCreateDraft>({
    provider: SSO_PROVIDER_PRESETS[0].value,
    protocol: "OIDC",
    name: SSO_PROVIDER_PRESETS[0].label,
    issuer: SSO_PROVIDER_PRESETS[0].issuer,
    clientId: "",
    clientSecret: "",
    workosOrganizationId: "",
    domains: "",
    jit: true,
  });
  const isWorkos = draft.protocol === "WORKOS";
  const setField = (field: SsoDraftTextField, value: string) =>
    setDraft((current) => ({ ...current, [field]: value }));

  function applyPreset(value: string) {
    const next = SSO_PROVIDER_PRESETS.find((option) => option.value === value) ?? SSO_PROVIDER_PRESETS[3];
    setPreset(next);
    setDraft((current) => withSsoPreset(current, next));
  }

  return (
    <div className="connector-config-form sso-create-form" data-testid="sso-create-form">
      <label className="connector-config-selector">
        <span className="connector-field-label">Identity provider</span>
        <SelectControl
          value={preset.value}
          aria-label="Identity provider preset"
          onChange={(event) => applyPreset(event.target.value)}
        >
          {SSO_PROVIDER_PRESETS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectControl>
        {preset.hint && <small className="field-hint">{preset.hint}</small>}
      </label>
      <div className="connector-config-grid">
        <label>
          <span className="connector-field-label">Display name</span>
          <input
            value={draft.name}
            aria-label="SSO display name"
            onChange={(event) => setField("name", event.target.value)}
          />
        </label>
        {isWorkos ? (
          <WorkosCredentialFields draft={draft} setField={setField} />
        ) : (
          <OidcCredentialFields draft={draft} setField={setField} />
        )}
        <label>
          <span className="connector-field-label">Allowed email domains</span>
          <input
            value={draft.domains}
            aria-label="Allowed email domains"
            placeholder="example.com, example.co.uk"
            onChange={(event) => setField("domains", event.target.value)}
          />
          <small className="field-hint">Only people with email addresses on these domains can sign in through this provider.</small>
        </label>
      </div>
      <div className="permission-row">
        <span>Provision new users on first sign-in (JIT)</span>
        <Toggle
          checked={draft.jit}
          label="Provision new users on first sign-in"
          tooltip={
            draft.jit
              ? "Stop creating accounts automatically on first SSO sign-in"
              : "Automatically create a standard User account the first time someone on an allowed domain signs in"
          }
          onChange={(next) => setDraft((current) => ({ ...current, jit: next }))}
        />
      </div>
      <small className="field-hint sso-redirect-hint">
        {SSO_REDIRECT_HINTS[draft.protocol]}
        <code>{ssoRedirectUri()}</code>
      </small>
      <div className="connector-config-actions">
        <button
          className="primary-button form-submit-button"
          type="button"
          disabled={!ssoDraftReady(draft) || pending}
          data-tooltip="Save this SSO provider; requiring SSO stays off until you turn it on"
          onClick={() => onCreate(draft)}
        >
          {pending ? "Creating…" : "Create SSO configuration"}
        </button>
        <button
          className="secondary-button compact"
          type="button"
          data-tooltip="Discard this form without creating a configuration"
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

type SsoDraftTextField = "name" | "issuer" | "clientId" | "clientSecret" | "workosOrganizationId" | "domains";
type SsoCredentialFieldsProps = {
  draft: SsoCreateDraft;
  setField: (field: SsoDraftTextField, value: string) => void;
};

const SSO_REDIRECT_HINTS: Record<SsoCreateDraft["protocol"], string> = {
  OIDC: "Copy this redirect URI into your identity provider's app settings: ",
  WORKOS: "In the WorkOS dashboard, open Redirects and add this redirect URI: ",
};

/** The draft after choosing a preset: WorkOS has no issuer and its own name. */
function withSsoPreset(current: SsoCreateDraft, next: (typeof SSO_PROVIDER_PRESETS)[number]): SsoCreateDraft {
  if (next.protocol === "WORKOS") {
    return { ...current, provider: next.value, protocol: "WORKOS", name: "WorkOS", issuer: "" };
  }
  return {
    ...current,
    provider: next.value,
    protocol: "OIDC",
    name: next.label === "Custom OIDC provider" ? current.name : next.label,
    issuer: next.issuer || current.issuer,
  };
}

/** What a draft stores that depends on its protocol. */
function ssoDraftProtocolFields(draft: SsoCreateDraft): {
  issuer: string;
  organizationId: string | null;
  settings: { workos_organization_id?: string; group_claim?: string };
} {
  if (draft.protocol !== "WORKOS") return { issuer: draft.issuer, organizationId: null, settings: {} };
  // WorkOS has one fixed API host, so it stores no issuer. WorkOS can assign
  // roles from the identity provider's groups, so role slugs are what admins map.
  const organizationId = draft.workosOrganizationId.trim();
  return {
    issuer: "",
    organizationId: organizationId || null,
    settings: { workos_organization_id: organizationId, group_claim: "roles" },
  };
}

/** OIDC needs an issuer; WorkOS has one fixed API host and needs its API key. */
function ssoDraftReady(draft: SsoCreateDraft): boolean {
  const credential = draft.protocol === "WORKOS" ? draft.clientSecret : draft.issuer;
  return credential.trim().length > 0 && draft.clientId.trim().length > 0;
}

function OidcCredentialFields({ draft, setField }: SsoCredentialFieldsProps) {
  return (
    <>
      <label>
        <span className="connector-field-label">
          Issuer URL<span className="required-mark"> *</span>
        </span>
        <input
          value={draft.issuer}
          aria-label="Issuer URL"
          placeholder="https://accounts.google.com"
          onChange={(event) => setField("issuer", event.target.value)}
        />
        <small className="field-hint">
          Aperture automatically reads your OIDC settings from {"{issuer}"}/.well-known/openid-configuration.
        </small>
      </label>
      <label>
        <span className="connector-field-label">
          Client ID
          <span className="required-mark"> *</span>
        </span>
        <input
          value={draft.clientId}
          aria-label="Client ID"
          onChange={(event) => setField("clientId", event.target.value)}
        />
      </label>
      <label>
        <span className="connector-field-label">Client secret</span>
        <input
          type="password"
          value={draft.clientSecret}
          aria-label="Client secret"
          placeholder="Encrypted on the server and never shown again"
          onChange={(event) => setField("clientSecret", event.target.value)}
        />
      </label>
    </>
  );
}

function WorkosCredentialFields({ draft, setField }: SsoCredentialFieldsProps) {
  return (
    <>
      <label>
        <span className="connector-field-label">
          WorkOS client ID
          <span className="required-mark"> *</span>
        </span>
        <input
          value={draft.clientId}
          aria-label="WorkOS client ID"
          placeholder="client_..."
          onChange={(event) => setField("clientId", event.target.value)}
        />
        <small className="field-hint">WorkOS dashboard → API Keys</small>
      </label>
      <label>
        <span className="connector-field-label">
          WorkOS API key
          <span className="required-mark"> *</span>
        </span>
        <input
          type="password"
          value={draft.clientSecret}
          aria-label="WorkOS API key"
            placeholder="sk_..."
            onChange={(event) => setField("clientSecret", event.target.value)}
          />
          <small className="field-hint">Encrypted on the server and never shown again.</small>
      </label>
      <label>
        <span className="connector-field-label">WorkOS organization ID</span>
        <input
          value={draft.workosOrganizationId}
          aria-label="WorkOS organization ID"
          placeholder="org_... (optional)"
          onChange={(event) => setField("workosOrganizationId", event.target.value)}
        />
        <small className="field-hint">
          Optional. Sends everyone straight to this organization&apos;s sign-in. Leave blank to let WorkOS
          find the organization from each email.
        </small>
      </label>
    </>
  );
}

/** Card wording that differs between OIDC providers and WorkOS. */
const SSO_CARD_COPY = {
  OIDC: {
    sourceLabel: "Issuer",
    source: (config: SsoConfig) => config.issuer,
      mappingTitle: "Provider group mapping",
      mappingHint:
        "Match group or role names from your identity provider to workspace groups so new people start with the right access.",
      claimPlaceholder: "Provider group name or ID (e.g. legal-team)",
      testTooltip: (name: string) => `Run a live connection and key check against ${name}`,
    },
    WORKOS: {
      sourceLabel: "WorkOS organization",
      source: (config: SsoConfig) => config.workos_organization_id || "Found from each email",
      mappingTitle: "WorkOS role mapping",
      mappingHint: "Match WorkOS role slugs to workspace groups. WorkOS can assign roles automatically from your identity provider's groups.",
      claimPlaceholder: "WorkOS role slug (e.g. member)",
    testTooltip: () => "Check the API key, client ID, and organization with WorkOS",
  },
} as const;

function ssoCardCopy(protocol: SsoConfig["protocol"]) {
  return SSO_CARD_COPY[protocol === "WORKOS" ? "WORKOS" : "OIDC"];
}

/** The two addresses the WorkOS dashboard's Redirects page needs. */
function WorkosRedirectUris({ config }: { config: SsoConfig }) {
  if (config.protocol !== "WORKOS") return null;
  return (
    <div className="field-hint sso-redirect-hint sso-workos-uris">
      <span>In the WorkOS dashboard under Redirects, add:</span>
      <span>
        Redirect URI <code>{ssoRedirectUri()}</code>
      </span>
      <span>
        Initiate login URI <code>{ssoInitiateLoginUri(config.id)}</code>
      </span>
    </div>
  );
}

function SsoConfigCard({
  config,
  groups,
  canManage,
  pendingAction,
  testResult,
  onToggleEnforce,
  onSaveMappings,
  onDelete,
  onTest,
}: {
  config: SsoConfig;
  groups: Group[];
  canManage: boolean;
  pendingAction: string | null;
  testResult?: SsoTestResult;
  onToggleEnforce: (next: boolean) => void;
  onSaveMappings: (mappings: Record<string, string>) => void;
  onDelete: () => void;
  onTest: () => void;
}) {
  const [mappingRows, setMappingRows] = useState<Array<{ claim: string; groupId: string }>>(() =>
    Object.entries(config.mapped_groups ?? {}).map(([claim, groupId]) => ({ claim, groupId })),
  );
  const testing = pendingAction === `sso-test-${config.id}`;
  const savingMappings = pendingAction === `sso-mappings-${config.id}`;
  const copy = ssoCardCopy(config.protocol);

  function mappingsToRecord(): Record<string, string> {
    const record: Record<string, string> = {};
    for (const row of mappingRows) {
      const claim = row.claim.trim();
      if (claim && row.groupId) record[claim] = row.groupId;
    }
    return record;
  }

  return (
    <div className="settings-card" key={config.id}>
      <header>
        <strong>{config.name}</strong>
        <Pill tone={config.status === "ready" || config.status === "enforced" ? "success" : "warning"}>
          {config.status}
        </Pill>
      </header>
      <dl className="meta-list stacked">
        <div>
          <dt>Protocol</dt>
          <dd>{ssoProtocolLabel(config.protocol)}</dd>
        </div>
        <div>
          <dt>{copy.sourceLabel}</dt>
          <dd>{copy.source(config)}</dd>
        </div>
        <div>
          <dt>Domains</dt>
          <dd>{config.domains.join(", ")}</dd>
        </div>
        <div>
          <dt>Auto-create accounts (JIT)</dt>
          <dd>{config.jit_provisioning ? "On — new accounts start with the User role" : "Off"}</dd>
        </div>
        <div>
          <dt>Last tested</dt>
          <dd>{config.last_tested}</dd>
        </div>
      </dl>
      <div className="sso-mapping-editor">
        <strong className="sso-mapping-title">{copy.mappingTitle}</strong>
        <small className="field-hint">{copy.mappingHint}</small>
        {mappingRows.length === 0 && <small className="field-hint">No mappings yet.</small>}
        {mappingRows.map((row, index) => (
          <div className="sso-mapping-row" key={index}>
            <input
              value={row.claim}
              placeholder={copy.claimPlaceholder}
              aria-label={`IdP group value ${index + 1}`}
              disabled={!canManage}
              onChange={(event) =>
                setMappingRows((current) =>
                  current.map((item, i) => (i === index ? { ...item, claim: event.target.value } : item)),
                )
              }
            />
            <SelectControl
              value={row.groupId}
              aria-label={`Tenant group for mapping ${index + 1}`}
              disabled={!canManage}
              onChange={(event) =>
                setMappingRows((current) =>
                  current.map((item, i) => (i === index ? { ...item, groupId: event.target.value } : item)),
                )
              }
            >
              <option value="">Choose a workspace group</option>
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </SelectControl>
            {canManage && (
              <button
                className="icon-button"
                type="button"
                aria-label={`Remove mapping ${index + 1}`}
                data-tooltip="Remove this group mapping row"
                onClick={() => setMappingRows((current) => current.filter((_, i) => i !== index))}
              >
                <X size={14} />
              </button>
            )}
          </div>
        ))}
        {canManage && (
          <div className="connector-config-actions">
            <button
              className="secondary-button compact"
              type="button"
              data-tooltip="Add a row matching a provider group to a workspace group"
              onClick={() => setMappingRows((current) => [...current, { claim: "", groupId: "" }])}
            >
              <Plus size={14} /> Add mapping
            </button>
            <button
              className="secondary-button compact"
              type="button"
              disabled={savingMappings}
              data-tooltip="Save these group mappings to the SSO configuration"
              onClick={() => onSaveMappings(mappingsToRecord())}
            >
              <StableLabel
                label={savingMappings ? "Saving…" : "Save mappings"}
                reserve={["Saving…", "Save mappings"]}
              />
            </button>
          </div>
        )}
      </div>
      <div className="permission-row">
        <span>Enforce for tenant sign-in</span>
        <Toggle
          checked={config.enforced}
          disabled={!canManage || pendingAction === `sso-${config.id}`}
          label={`Require ${config.name}`}
          tooltip={
            !canManage
              ? "Organization policy makes SSO configuration read-only in this console"
              : config.enforced
                ? `Stop requiring ${config.name} to sign in to this workspace`
                : `Require everyone in this workspace to sign in through ${config.name} (test the connection first)`
          }
          onChange={onToggleEnforce}
        />
      </div>
      {canManage && (
        <div className="connector-config-actions">
          <button
            className="secondary-button compact"
            type="button"
            disabled={testing}
            data-tooltip={copy.testTooltip(config.name)}
            onClick={onTest}
          >
            <RefreshCw size={14} /> {testing ? "Testing…" : "Test connection"}
          </button>
          <button
            className="secondary-button compact"
            type="button"
            disabled={pendingAction === `sso-delete-${config.id}`}
            aria-label={`Remove ${config.name}`}
            data-tooltip={`Delete the ${config.name} configuration for this tenant`}
            onClick={onDelete}
          >
            <Trash2 size={14} /> Remove
          </button>
        </div>
      )}
      {testResult && (
        <div className={`sso-test-result sso-test-${testResult.status}`} role="status">
          <span className="sso-test-headline">
            {testResult.status === "ok" ? <ShieldCheck size={15} /> : <X size={15} />}
            {testResult.message}
          </span>
          {testResult.checks?.map((check) => (
            <span key={check.name} className={`sso-test-check sso-test-check-${check.status}`}>
              <strong>{check.name}:</strong> {check.detail}
            </span>
          ))}
        </div>
      )}
      <WorkosRedirectUris config={config} />
      <p className="muted-note">{config.mfa_notes || config.admin_notes}</p>
    </div>
  );
}


/** Admin-managed per-user/per-group token allocations inside the workspace
 * ceiling. Meters show exact reported usage for each UTC period; the
 * most restrictive applicable cap denies requests at admission time. */
function UsageAllocationsPanel({ data }: { data: BootstrapData }) {
  const userId = data.me.id;
  const tenantSlug = matterTenantSlug(data);
  const [snapshot, setSnapshot] = useState<UsageAllocationsSnapshot | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [principalKey, setPrincipalKey] = useState("");
  const [limitDraft, setLimitDraft] = useState("");
  const [periodDraft, setPeriodDraft] = useState<"day" | "week" | "month">("day");
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    setLoadError(null);
    getAdminUsageAllocations(userId, { tenantSlug })
      .then((next) => {
        if (active) setSnapshot(next);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setSnapshot(null);
        setLoadError(budgetErrorMessage(error));
      });
    return () => {
      active = false;
    };
  }, [userId, tenantSlug, refreshToken]);

  const memberUsers = data.users.filter((user) => user.role !== "PLATFORM_OWNER");
  const allocationKeys = new Set(
    (snapshot?.allocations ?? []).map(
      (allocation) => `${allocation.principal_type}:${allocation.principal_id}`,
    ),
  );
  const candidateOptions: Array<{ key: string; label: string }> = [
    ...data.groups.map((group) => ({ key: `group:${group.id}`, label: `Group · ${group.name}` })),
    ...memberUsers.map((user) => ({ key: `user:${user.id}`, label: `User · ${user.display_name}` })),
  ].filter((option) => !allocationKeys.has(option.key));

  const finiteSum = (snapshot?.allocations ?? [])
    .filter(
      (allocation) =>
        allocation.daily_token_limit > 0 && allocation.budget_period === snapshot?.budget_period,
    )
    .reduce((sum, allocation) => sum + allocation.daily_token_limit, 0);
  const oversubscribed =
    snapshot !== null &&
    snapshot.budget_unit === "tokens" &&
    snapshot.daily_token_limit > 0 &&
    finiteSum > snapshot.daily_token_limit;

  async function saveAllocation() {
    const [principalType, principalId] = principalKey.split(":", 2) as [
      "user" | "group",
      string,
    ];
    const parsed = Number(limitDraft.trim());
    if (!principalId) {
      setFormError("Choose a user or group first.");
      return;
    }
    if (!Number.isInteger(parsed) || parsed < 0) {
      setFormError("Enter a whole number of tokens (0 means no cap).");
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      await setAdminUsageAllocation(userId, {
        principal_type: principalType,
        principal_id: principalId,
        budget_period: periodDraft,
        daily_token_limit: parsed,
      }, { tenantSlug });
      setPrincipalKey("");
      setLimitDraft("");
      setPeriodDraft("day");
      setRefreshToken((token) => token + 1);
    } catch (error) {
      setFormError(budgetErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  async function removeAllocation(principalType: "user" | "group", principalId: string) {
    try {
      await deleteAdminUsageAllocation(userId, principalType, principalId, { tenantSlug });
      setRefreshToken((token) => token + 1);
    } catch (error) {
      setLoadError(budgetErrorMessage(error));
    }
  }

  return (
    <Panel
      className="model-activity-panel usage-allocations-panel"
      title={ALLOCATIONS_TITLE}
      subtitle={ALLOCATIONS_SUBTITLE}
      defaultCollapsed
      actions={
        <button
          className="secondary-button compact"
          type="button"
          data-tooltip="Reload allocations and today's usage"
          onClick={() => setRefreshToken((token) => token + 1)}
        >
          <RefreshCw size={14} /> Refresh
        </button>
      }
    >
      {loadError && (
        <p className="inline-warning" role="alert">
          <ShieldAlert size={14} /> {loadError}
        </p>
      )}
      {snapshot && (
        <>
          {oversubscribed && (
            <p className="inline-warning" role="alert">
              <ShieldAlert size={14} /> Individual caps add up to {finiteSum.toLocaleString()} tokens,
              which is above your workspace's {snapshot.daily_token_limit.toLocaleString()}-token limit.
              The workspace limit still applies overall, and the usage bars below show exact usage.
            </p>
          )}
          <div className="table-scroll">
            <table className="usage-allocations-table">
              <thead>
                <tr>
                  <th>Who</th>
                  <th>Token cap</th>
                  <th>Used in current period</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {snapshot.allocations.length === 0 && (
                  <tr>
                    <td colSpan={4} className="usage-token-muted">
                      No individual caps yet. Everyone shares the overall workspace limit.
                    </td>
                  </tr>
                )}
                {snapshot.allocations.map((allocation) => {
                  const capped = allocation.daily_token_limit > 0;
                  const ratio = capped
                    ? Math.min(1, allocation.reported_tokens / allocation.daily_token_limit)
                    : 0;
                  return (
                    <tr key={`${allocation.principal_type}:${allocation.principal_id}`}>
                      <td data-label="Who">
                        <strong>{allocation.display_name}</strong>{" "}
                        <small>{allocation.principal_type === "group" ? "group" : "user"}</small>
                      </td>
                      <td data-label="Token Cap">
                        {capped ? allocation.daily_token_limit.toLocaleString() : "No cap"}{" "}
                        <small>per {allocation.budget_period}</small>
                      </td>
                      <td data-label="Used">
                        <span className="allocation-meter" aria-hidden="true">
                          <span
                            className={`allocation-meter-fill ${ratio >= 1 ? "is-exhausted" : ""}`}
                            style={{ width: `${Math.round(ratio * 100)}%` }}
                          />
                        </span>{" "}
                        {allocation.reported_tokens.toLocaleString()}
                        {capped ? ` / ${allocation.daily_token_limit.toLocaleString()}` : ""}
                        <small className="allocation-period-dates">
                          UTC {allocation.period_start} – {allocation.period_end}
                        </small>
                      </td>
                      <td data-label="Actions">
                        <button
                          className="secondary-button compact"
                          type="button"
                          aria-label={`Remove allocation for ${allocation.display_name}`}
                          data-tooltip="Remove this cap so this person or group uses the shared workspace limit"
                          onClick={() =>
                            void removeAllocation(
                              allocation.principal_type,
                              allocation.principal_id,
                            )
                          }
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="allocation-add-row">
            <SelectControl
              aria-label="Person or group"
              value={principalKey}
              onChange={(event) => setPrincipalKey(event.target.value)}
            >
              <option value="">Choose a user or group…</option>
              {candidateOptions.map((option) => (
                <option key={option.key} value={option.key}>
                  {option.label}
                </option>
              ))}
            </SelectControl>
            <input
              aria-label="Token cap"
              inputMode="numeric"
              placeholder="Token cap"
              value={limitDraft}
              onChange={(event) => setLimitDraft(event.target.value)}
            />
            <SelectControl
              aria-label="Reset period"
              value={periodDraft}
              onChange={(event) => setPeriodDraft(event.target.value as "day" | "week" | "month")}
            >
              <option value="day">Per day</option>
              <option value="week">Per week</option>
              <option value="month">Per month</option>
            </SelectControl>
            <button
              className="primary-button compact"
              type="button"
              data-tooltip="Save this token cap and UTC reset schedule; it takes effect right away"
              disabled={saving || !principalKey}
              onClick={() => void saveAllocation()}
            >
              {saving ? "Saving..." : "Set cap"}
            </button>
          </div>
          {formError && (
            <p className="inline-warning" role="alert">
              <ShieldAlert size={14} /> {formError}
            </p>
          )}
        </>
      )}
    </Panel>
  );
}

function AdminPolicyOverviewPanel({
  data,
  defaultGroup,
  memoryPolicy,
  pendingAction,
  onDefaultPermissionChange,
}: {
  data: BootstrapData;
  defaultGroup?: Group;
  memoryPolicy: TenantMemoryPolicy | null;
  pendingAction: string | null;
  onDefaultPermissionChange: (key: string, next: boolean) => void;
}) {
  const settings = data.platformSettings;
  const downstreamApiEnabled = Boolean(settings?.downstream_api_enabled);
  const agentAuthoringEnabled = Boolean(settings?.users_can_create_models);
  const platformMemoryEnabled = Boolean(settings?.memory_enabled);
  const tenantMemoryEnabled = Boolean(memoryPolicy?.enabled);
  const defaultPermissions = defaultGroup ? permissionsForGroup(defaultGroup) : defaultGroupPermissions();
  // Service-wide settings admins cannot change here. Only the ones that limit
  // this organization are worth a line; SSO editability already shows on the
  // SSO tab, and an unrestricted service needs no note at all.
  const serviceLimits = [
    !settings?.tenant_admins_can_create_admins && "Administrator accounts are created by your service team.",
    settings?.require_sso_for_admins && "Administrators must sign in with SSO.",
    settings &&
      !settings.default_user_group_enabled &&
      "Newly available models start without access until you grant a group in Model Access.",
  ].filter((limit): limit is string => Boolean(limit));

  return (
    <Panel
      className="tenant-policy-panel"
      title={<><SlidersHorizontal size={18} /> Policy Controls</>}
      subtitle="Organization-wide defaults for everyday features, within your service policy."
      defaultCollapsed
    >
      <div className="policy-callout">
        <ShieldCheck size={15} />
        <span>These switches apply to everyone in the protected Default Users group. Use Groups for exceptions.</span>
      </div>

      <div className="policy-toggle-stack">
        <AdminDefaultPolicyToggleRow
          title="Default users can create personal API keys"
          detail={
            downstreamApiEnabled
              ? "Allow people in Default Users to create personal API keys for their approved models."
              : "Turned off under your current service policy. Your saved group setting is preserved."
          }
          checked={Boolean(defaultPermissions.api_access)}
          disabled={!defaultGroup || !downstreamApiEnabled || pendingAction === "policy-default-group-api_access"}
          label="Default users can create personal API keys"
          onChange={(next) => onDefaultPermissionChange("api_access", next)}
        />
        <AdminDefaultPolicyToggleRow
          title="Default users can build agents"
          detail={
            agentAuthoringEnabled
              ? "Allow people in Default Users to build private agents from available models. Sharing with the organization stays admin-only."
              : "Turned off under your current service policy. Your saved group setting is preserved."
          }
          checked={Boolean(defaultPermissions.agent_authoring)}
          disabled={!defaultGroup || !agentAuthoringEnabled || pendingAction === "policy-default-group-agent_authoring"}
          label="Default users can build agents"
          onChange={(next) => onDefaultPermissionChange("agent_authoring", next)}
        />
        <AdminDefaultPolicyToggleRow
          title="Default users can build knowledge bases"
          detail="Allow people in Default Users to create and maintain their own private knowledge bases. Sharing with groups stays admin-only."
          checked={Boolean(defaultPermissions.knowledge_authoring)}
          disabled={!defaultGroup || pendingAction === "policy-default-group-knowledge_authoring"}
          label="Default users can build knowledge bases"
          onChange={(next) => onDefaultPermissionChange("knowledge_authoring", next)}
        />
        <AdminDefaultPolicyToggleRow
          title="Default users can add API sources"
          detail={
            defaultPermissions.knowledge_authoring
              ? "Allow people in Default Users to connect external API sources (using a key or provider sign-in) to their own knowledge bases. Aperture checks them on every sync."
              : "Turn on knowledge bases above first; API sources live inside a person's own knowledge base."
          }
          checked={Boolean(defaultPermissions.api_source_authoring)}
          disabled={
            !defaultGroup ||
            (!defaultPermissions.knowledge_authoring && !defaultPermissions.api_source_authoring) ||
            pendingAction === "policy-default-group-api_source_authoring"
          }
          label="Default users can add API sources"
          onChange={(next) => onDefaultPermissionChange("api_source_authoring", next)}
        />
        <AdminDefaultPolicyToggleRow
          title="Default users can build tools"
          detail="Allow people in Default Users to add their own private external tools (MCP). Connections you share still work either way; group sharing and local command-line tools stay admin-only."
          checked={Boolean(defaultPermissions.tool_authoring)}
          disabled={!defaultGroup || pendingAction === "policy-default-group-tool_authoring"}
          label="Default users can build tools"
          onChange={(next) => onDefaultPermissionChange("tool_authoring", next)}
        />
        <AdminDefaultPolicyToggleRow
          title="Default users can use Hermes agents"
          detail="Allow people in Default Users to use Hermes agents and connections. When off, they appear locked and cannot run."
          checked={Boolean(defaultPermissions.hermes_companion)}
          disabled={!defaultGroup || pendingAction === "policy-default-group-hermes_companion"}
          label="Default users can use Hermes agents"
          onChange={(next) => onDefaultPermissionChange("hermes_companion", next)}
        />
        <AdminDefaultPolicyToggleRow
          title="Default users can use memory"
          detail={
            !platformMemoryEnabled
              ? "Turned off under your current service policy. Your saved group setting is preserved."
              : !tenantMemoryEnabled
                ? "Turn on Personalization Memory below before enabling it for Default Users."
                : "Allow people in Default Users to save and recall private personalization memory."
          }
          checked={Boolean(defaultPermissions.memory_access)}
          disabled={
            !defaultGroup ||
            !platformMemoryEnabled ||
            !tenantMemoryEnabled ||
            pendingAction === "policy-default-group-memory_access"
          }
          label="Default users can use memory"
          onChange={(next) => onDefaultPermissionChange("memory_access", next)}
        />
      </div>
      {serviceLimits.length > 0 && (
        <p className="policy-service-note">
          <Lock size={13} aria-hidden="true" />
          <span>Service policy: {serviceLimits.join(" ")}</span>
        </p>
      )}
    </Panel>
  );
}

function AdminDefaultPolicyToggleRow({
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
  disabled: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="permission-row policy-toggle-row">
      <span>
        <strong>{title}</strong>
        <small>{detail}</small>
      </span>
      <Toggle checked={checked} disabled={disabled} label={label} tooltip={detail} onChange={onChange} />
    </div>
  );
}

function MemoryAdminPanel({
  policy,
  stats,
  error,
  pendingAction,
  onPolicyChange,
  onPurgeUser,
  onRefresh,
}: {
  policy: TenantMemoryPolicy | null;
  stats: MemoryUserStat[] | null;
  error: string | null;
  pendingAction: string | null;
  onPolicyChange: (patch: TenantMemoryPolicyUpdateRequest) => void;
  onPurgeUser: (stat: MemoryUserStat) => void;
  onRefresh: () => void;
}) {
  const enabled = Boolean(policy?.enabled);
  const savingPolicy = pendingAction === "memory-policy";
  const withMemories = (stats ?? []).filter((stat) => stat.count > 0);
  const [confirmingPurgeId, setConfirmingPurgeId] = useState<string | null>(null);
  // Drafts hold in-progress typing so transient values like "3" while typing
  // "30" are never persisted; the policy PATCH only fires on blur or Enter.
  const [retentionDraft, setRetentionDraft] = useState<string | null>(null);
  const [maxMemoriesDraft, setMaxMemoriesDraft] = useState<string | null>(null);

  function commitRetention() {
    if (retentionDraft === null) return;
    const next = Number(retentionDraft);
    setRetentionDraft(null);
    if (Number.isFinite(next) && next >= 1 && next <= 3650 && next !== (policy?.retention_days ?? 365)) {
      onPolicyChange({ retention_days: next });
    }
  }

  function commitMaxMemories() {
    if (maxMemoriesDraft === null) return;
    const next = Number(maxMemoriesDraft);
    setMaxMemoriesDraft(null);
    if (Number.isFinite(next) && next >= 1 && next <= 2000 && next !== (policy?.max_memories_per_user ?? 200)) {
      onPolicyChange({ max_memories_per_user: next });
    }
  }

  return (
    <div className="admin-memory-stack">
      <Panel
        title={<><Brain size={18} /> Personalization Memory</>}
        subtitle="Let the assistant remember each person's preferences and apply them in future chats."
        defaultCollapsed
      >
        <div className="permission-row policy-toggle-row">
          <span>
            <strong>Memory for this organization</strong>
            <small>
              {enabled
                ? "People can save their own private preferences, and the assistant uses them in future chats."
                : "No new memories are saved or used. Existing memories stay stored, paused until you turn this back on."}
            </small>
          </span>
          <Toggle
            checked={enabled}
            disabled={savingPolicy}
            label="Memory for this organization"
            tooltip="Turn personalization memory on or off for everyone in this organization"
            onChange={(next) => onPolicyChange({ enabled: next })}
          />
        </div>
        <div className="permission-row policy-toggle-row">
          <span>
            <strong>Learn from conversations automatically</strong>
            <small>
              {policy?.auto_capture_enabled
                ? "The assistant can automatically pick up helpful preferences from conversations. People can still turn this off for themselves."
                : "Only preferences a user states outright (\"remember that ...\") are saved."}
            </small>
          </span>
          <Toggle
            checked={Boolean(policy?.auto_capture_enabled)}
            disabled={savingPolicy || !enabled}
            label="Learn from conversations automatically"
            tooltip="Allow the assistant to learn preferences automatically from chats, not only when asked directly"
            onChange={(next) => onPolicyChange({ auto_capture_enabled: next })}
          />
        </div>
        <div className="memory-policy-numbers">
          <label>
            <span>Keep memories for (days)</span>
            <input
              type="number"
              min={1}
              max={3650}
              value={retentionDraft ?? policy?.retention_days ?? 365}
              data-tooltip="Memories older than this are removed automatically"
              onChange={(event) => setRetentionDraft(event.target.value)}
              onBlur={commitRetention}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
            />
          </label>
          <label>
            <span>Maximum memories per user</span>
            <input
              type="number"
              min={1}
              max={2000}
              value={maxMemoriesDraft ?? policy?.max_memories_per_user ?? 200}
              data-tooltip="Once someone reaches this limit, their least useful unpinned memories are removed automatically"
              onChange={(event) => setMaxMemoriesDraft(event.target.value)}
              onBlur={commitMaxMemories}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
            />
          </label>
        </div>
        <div className="policy-callout">
          <Lock size={15} />
          <span>
            Memory content is private to the person it belongs to. You can see how many memories each user has and delete
            them for compliance, but administrators cannot read what any memory says.
          </span>
        </div>
      </Panel>

      <Panel
        title="Memory by User"
        subtitle="Counts only. Opening this list never reveals what any individual memory says."
        defaultCollapsed
        actions={
          <button
            className="secondary-button compact"
            type="button"
            data-tooltip="Reload memory counts for this organization"
            onClick={onRefresh}
          >
            <RefreshCw size={14} /> Refresh
          </button>
        }
      >
        {error ? (
          <div className="audit-empty-state">
            <ShieldCheck size={20} />
            <span>
              <strong>Memory data could not be loaded</strong>
              <small>{error}</small>
            </span>
          </div>
        ) : stats === null ? (
          <div className="audit-empty-state">
            <Brain size={20} />
            <span>
              <strong>Memory counts are unavailable</strong>
              <small>Per-user memory counts appear here when the memory service is connected.</small>
            </span>
          </div>
        ) : withMemories.length === 0 ? (
          <div className="audit-empty-state">
            <Brain size={20} />
            <span>
              <strong>No memories stored yet</strong>
              <small>Counts appear here as people use the assistant.</small>
            </span>
          </div>
        ) : (
          <div className="memory-stats-list" role="list" aria-label="Memory counts by user">
            {withMemories.map((stat) => (
              <div className="audit-row memory-stat-row" role="listitem" key={stat.user_id}>
                <Brain size={17} />
                <span>
                  <strong>{stat.display_name}</strong>
                  <small>
                    {stat.email} · {stat.count} {stat.count === 1 ? "memory" : "memories"}
                  </small>
                </span>
                {confirmingPurgeId === stat.user_id ? (
                  <span className="memory-purge-confirm">
                    <span>Permanently delete all {stat.count}? This cannot be undone.</span>
                    <button
                      className="secondary-button compact"
                      type="button"
                      disabled={pendingAction === `memory-purge-${stat.user_id}`}
                      onClick={() => {
                        setConfirmingPurgeId(null);
                        onPurgeUser(stat);
                      }}
                    >
                      <Check size={14} /> Yes, delete
                    </button>
                    <button className="secondary-button compact" type="button" onClick={() => setConfirmingPurgeId(null)}>
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button
                    className="secondary-button compact"
                    type="button"
                    disabled={pendingAction === `memory-purge-${stat.user_id}`}
                    data-tooltip={`Delete every memory belonging to ${stat.display_name} without reading them`}
                    onClick={() => setConfirmingPurgeId(stat.user_id)}
                  >
                    <Trash2 size={14} /> Delete all
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}
