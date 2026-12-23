import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useThemeSchedule } from "./lib/useThemeSchedule";
import { AppShell, type ViewKey } from "./components/AppShell";
import type { AdminConsoleApi } from "./components/AdminConsole";
import { AUDIT_ALERT_PAGE_SIZE, AUDIT_EVENT_PAGE_SIZE } from "./components/auditSignals";
import { AuthScreen, ForcedPasswordScreen } from "./components/AuthScreen";
import { ChatWorkspace } from "./components/ChatWorkspace";
import type { MemoryManagerApi } from "./components/MemoryManager";
import type { MyReportsApi } from "./components/MyReportsPanel";
import type { SupportTicketsApi } from "./components/SupportTicketsConsole";
import type { DraftImportPayload } from "./components/DocumentAssistantWorkspace";
import type { PlatformConsoleActions } from "./components/PlatformConsole";
import { PwaInstallPrompt } from "./components/PwaInstallPrompt";
import { SessionGuard } from "./components/SessionGuard";
import { SessionRestoreScreen } from "./components/SessionRestoreScreen";
import { FirstRunWelcome } from "./components/FirstRunWelcome";
import { GitHubStarPrompt } from "./components/GitHubStarPrompt";
import { ModelAccessExplainer } from "./components/ModelAccessExplainer";
import {
  createAdminConnectorConfig,
  bulkCreateAdminGroups,
  bulkDeleteAdminGroups,
  createAdminGroup,
  setAdminOwnGroupMembership,
  createAdminToolConfig,
  createAdminContentFilter,
  updateAdminContentFilter,
  deleteAdminContentFilter,
  listAdminContentFilters,
  previewAdminContentFilter,
  updateAdminModelContentFilters,
  previewAdminToolScript,
  createAdminUser,
  approveAdminAccessRequest,
  declineAdminAccessRequest,
  bootstrapPlatformOwner,
  deleteAdminGroup,
  createProviderKey,
  createPlatformProvider,
  deleteAdminToolConfig,
  deletePlatformProvider,
  deleteProviderKey,
  demoFallbackEnabled,
  loadBootstrap,
  loadAuthOptions,
  listAdminAuditEvents,
  getAdminTwoStepPolicy,
  listAdminModelAccess,
  listAdminUsers,
  listAdminPromptActivity,
  listAdminThreadTitles,
  listAdminSecurityAlerts,
  getAdminUsageSummary,
  listAdminUsageRecords,
  listAdminAlertRules,
  createAdminAlertRule,
  updateAdminAlertRule,
  deleteAdminAlertRule,
  listAdminAlertNotifications,
  setAdminAlertNotificationArchived,
  getAdminAlertEmailStatus,
  listPlatformAuditEvents,
  listPlatformPromptActivity,
  listPlatformThreadTitles,
  listPlatformSecurityAlerts,
  getPlatformUsageSummary,
  listPlatformUsageRecords,
  listPlatformAlertRules,
  createPlatformAlertRule,
  updatePlatformAlertRule,
  deletePlatformAlertRule,
  listPlatformAlertNotifications,
  setPlatformAlertNotificationArchived,
  getPlatformEmailSettings,
  updatePlatformEmailSettings,
  sendPlatformEmailTest,
  getPlatformElasticStatus,
  updatePlatformElasticSettings,
  testPlatformElasticConnection,
  syncPlatformElastic,
  getPlatformSettings,
  updatePlatformSecurityAlert,
  updateAdminSecurityAlert,
  createMemory,
  deleteMemory,
  getAdminRetentionPolicy,
  listAdminChatFeedback,
  listAdminIssueReports,
  getAdminIssueReportScreenshot,
  getMemoryPolicy,
  getMemoryStats,
  listAdminRetentionThreads,
  runAdminRetentionBatch,
  updateAdminRetentionPolicy,
  listMemories,
  purgeMemories,
  purgeUserMemories,
  updateMemory,
  updateMemoryPolicy,
  updateMemorySettings,
  updatePlatformSettings,
  updatePlatformTenantBranding,
  loginWithAuth,
  completePresessionMfaChallenge,
  markFirstRunGuideSeen,
  resetAdminUserPassword,
  resetAdminUserTwoStep,
  signOutAdminUser,
  turnedOffNames,
  resumeSession,
  revokeSession,
  getSessionToken,
  setSessionToken,
  mapConnectorConfigRecordToConnector,
  mapSsoConfigRecordToDisplay,
  mapToolConfigRecordToDisplay,
  updateAdminConnectorConfig,
  testAdminConnectorConfig,
  connectorOAuthStartUrl,
  updateAdminGroup,
  updateAdminModelAccess,
  updateAdminSsoConfig,
  createAdminSsoConfig,
  deleteAdminSsoConfig,
  testAdminSsoConfig,
  getToolOAuthAuthorizeUrl,
  updateAdminToolConfig,
  updateAdminTwoStepPolicy,
  updateAdminUser,
  ChatRequestError,
  updatePlatformModel,
  updatePlatformProvider,
  updatePlatformConnector,
  deactivateAdminUser,
  deleteAdminUser,
  revealProviderKey,
  rotateProviderKey,
  syncAdminModelAccess,
  syncProviderModels,
  updateAccountPassword,
  updateAccountProfile,
  loadAccountApiKey,
  createAccountApiKey,
  revokeAccountApiKey,
  submitIssueReport,
  listMyIssueReports,
  getMyIssueReport,
  markMyIssueReportSeen,
  replyToMyIssueReport,
  reopenMyIssueReport,
  getMyIssueReportScreenshot,
  getAdminIssueReportQueue,
  getAdminIssueReport,
  updateAdminIssueReport,
  commentOnAdminIssueReport,
  draftIssueReportUpstream,
  shareIssueReportUpstream,
  refreshIssueReportUpstream,
  getSupportSettings,
  updateSupportSettings,
  getSupportHubStatus,
  listSupportHubReports,
  previewSupportHubReport,
  publishSupportHubReport,
  linkSupportHubReport,
  declineSupportHubReport,
  requeueSupportHubReport,
  triageSupportHubReport,
  syncSupportHubReports,
  checkSupportHubGitHub,
} from "./lib/api";
import { isBlankNewChat, useChatStore } from "./lib/chatStore";
import { markdownToPlainText } from "./lib/markdown";
import {
  DEFAULT_ROUTE,
  defaultRouteForView,
  parsePath,
  routeForRole,
  routeLabel,
  routesEqual,
  viewKeyForRoute,
  type AppRoute,
} from "./lib/appRoute";
import { useAppRoute, type PopInterceptor } from "./lib/useAppRoute";
import { useGlobalTooltip } from "./lib/useGlobalTooltip";
import { useSignOut } from "./lib/useSignOut";
import {
  detectMobilePlatform,
  getCapturedInstallPrompt,
  isRunningStandalone,
  subscribeToInstallPrompt,
  type MobilePlatform,
} from "./lib/pwa";
import type {
  AdminConnectorConfigUpdateRequest,
  AccountPasswordUpdateRequest,
  AccountProfileUpdateRequest,
  AccountApiKeyCreateResponse,
  AccountApiKeyStatus,
  AuthBootstrapOwnerRequest,
  AuthLoginRequest,
  AuthOptionsResponse,
  BootstrapData,
  ChatMessage,
  Connector,
  ModelConfig,
  PlatformModelUpdateRequest,
  Role,
  User,
} from "./lib/types";
import { ConnectorUpdateError, type ConnectorsPanelApi } from "./components/ConnectorsPanel";
import { useFolderSyncWatcher } from "./components/KnowledgeFolders";
import { useReplyNotices } from "./lib/awayNotice";
import { applyBrandTheme, cacheBrandBoot, type BrandBootCache } from "./lib/brandTheme";
import {
  DEFAULT_BRAND_NAME,
  applyBrandFavicon,
  brandDisplayName,
  compactBrandSources,
  type BrandAssets,
} from "./lib/brandIcon";
import { appendChatCitationsForDraft } from "./lib/draftCitations";
import type { DraftNavigationGuard, DraftNavigationOptions } from "./lib/draftNavigation";
import {
  keptDraftSlots,
  returnsToHeldDraft,
  showingNow,
  slotOnScreen,
  syncedDraftSlots,
  withShowing,
  type DraftSlot,
} from "./lib/draftSlots";
import type { DraftHandoffRequest } from "./lib/draftHandoff";
import type { DraftTransferFormat } from "./lib/draftTransfer";
import { sampleData } from "./data/sampleData";
import { scopedTenantId } from "./lib/tenantScope";
import {
  AdminConsole,
  AgentWorkspaceConsole,
  AutomationsConsole,
  KeptDraftWorkspace,
  LibraryConsole,
  ReviewConsole,
  PlatformConsole,
  ViewChunk,
} from "./lib/viewChunks";

const SESSION_STORAGE_KEY = "aperture-session-user-id";
const PWA_INSTALL_DISMISSED_KEY = "aperture-pwa-install-dismissed";
const PERSONA_ALIASES: Record<string, string> = {
  owner: "user-owner",
  "platform-owner": "user-owner",
  admin: "user-admin",
};

/* Every role lands on the default chat view after sign-in. The first-run
 * request only records the durable seen marker; guides stay manual via the
 * Help and Documentation controls. */
type FirstRunGuideRequest = {
  userId: string;
};

export function App() {
  useGlobalTooltip();
  const [sessionUserId, setSessionUserId] = useState<string | null>(() =>
    readInitialSessionUserId(),
  );
  const [data, setData] = useState<BootstrapData>(sampleData);
  const [draftSessionKey, setDraftSessionKey] = useState(0);
  const [draftImport, setDraftImport] = useState<DraftImportPayload | null>(null);
  // A chat request the user chose to build in Drafts; Drafts starts it once.
  const [draftHandoff, setDraftHandoff] = useState<DraftHandoffRequest | null>(null);
  const draftNavigationGuardRef = useRef<DraftNavigationGuard | null>(null);
  const registerDraftNavigationGuard = useCallback((guard: DraftNavigationGuard | null) => {
    draftNavigationGuardRef.current = guard;
  }, []);
  const clearDraftHandoff = useCallback(() => setDraftHandoff(null), []);
  // A transfer from chat opens once: a workspace mounted later (the browser's
  // Back button, signing in again) must not make its account draft again.
  const clearDraftImport = useCallback(() => setDraftImport(null), []);
  // Only voluntary navigation uses this guard. Session invalidation and
  // security-driven sign-out must never depend on saving a local document.
  const requestWorkspaceNavigation = useCallback((label: string, proceed: () => void, options?: DraftNavigationOptions) => {
    const guard = draftNavigationGuardRef.current;
    if (guard) guard(label, proceed, options);
    else proceed();
  }, []);
  // Browser back/forward runs through the same drafts guard as rail clicks.
  const interceptPop = useCallback<PopInterceptor>((next, proceed) => {
    requestWorkspaceNavigation(routeLabel(next), proceed);
  }, [requestWorkspaceNavigation]);
  const router = useAppRoute(interceptPop);
  const { route, navigate } = router;
  // A Drafts workspace the assistant is working in stays mounted when the
  // person goes elsewhere, so its reply is never thrown away (lib/draftSlots).
  const [keptDrafts, setKeptDrafts] = useState<DraftSlot[]>([]);
  const [workingDrafts, setWorkingDrafts] = useState<ReadonlySet<string>>(() => new Set());
  const draftOnScreen =
    route.kind === "drafts" ? slotOnScreen(keptDrafts, draftSessionKey, route.draftId ?? null) : null;
  // Signing out ends every workspace: none is carried into the next session.
  const draftSlots = sessionUserId ? keptDraftSlots(keptDrafts, draftOnScreen, workingDrafts) : [];
  useEffect(() => {
    setKeptDrafts((current) => syncedDraftSlots(current, draftSlots));
  });
  const setDraftShowing = useCallback((slotKey: string, draftId: string) => {
    setKeptDrafts((current) => withShowing(current, slotKey, draftId));
  }, []);
  // The address bar names the draft on screen once the account holds it, in
  // place, as a new chat's does: reloading reopens it, and Back does not
  // return to a blank draft.
  const draftShownOnScreen = showingNow(draftOnScreen);
  useEffect(() => {
    if (route.kind !== "drafts" || !draftShownOnScreen || route.draftId === draftShownOnScreen) return;
    navigate({ kind: "drafts", draftId: draftShownOnScreen }, { replace: true });
  }, [draftShownOnScreen, navigate, route]);
  const draftReturnRef = useRef({ slots: draftSlots, session: draftSessionKey });
  draftReturnRef.current = { slots: draftSlots, session: draftSessionKey };
  const closeDraft = useCallback(() => navigate(DEFAULT_ROUTE), [navigate]);
  const setDraftWorking = useCallback((slotKey: string, working: boolean) => {
    setWorkingDrafts((current) => {
      if (current.has(slotKey) === working) return current;
      const next = new Set(current);
      if (working) next.add(slotKey);
      else next.delete(slotKey);
      return next;
    });
  }, []);
  const view = viewKeyForRoute(route);
  /* A deep link opened while signed out is remembered (as a parsed route,
   * never a raw string) and restored after sign-in through the role gate. */
  const returnToRef = useRef<AppRoute | null>(
    sessionUserId ? null : parsePath(window.location.pathname),
  );
  const unknownPathNoticeRef = useRef(router.unknownPath);
  /* Where a fresh sign-in lands: the remembered deep link when there is one,
   * otherwise the caller's default, always passed through the role gate. */
  const landAfterSignIn = useCallback((role: Role, fallback: AppRoute = DEFAULT_ROUTE) => {
    const pending = returnToRef.current;
    returnToRef.current = null;
    const target = pending && !routesEqual(pending, DEFAULT_ROUTE) ? pending : fallback;
    navigate(routeForRole(target, role), { replace: true });
  }, [navigate]);
  const [requestedAgentId, setRequestedAgentId] = useState<string | null>(null);
  const [helpDrawerRequestKey, setHelpDrawerRequestKey] = useState(0);
  const [adminDocumentationRequestKey, setAdminDocumentationRequestKey] = useState(0);
  const [ownerDocumentationRequestKey, setOwnerDocumentationRequestKey] = useState(0);
  const [modelAccessExplainerOpen, setModelAccessExplainerOpen] = useState(false);
  const [firstRunGuideRequest, setFirstRunGuideRequest] = useState<FirstRunGuideRequest | null>(null);
  const [pwaInstallPlatform, setPwaInstallPlatform] = useState<MobilePlatform | null>(null);
  /* Which mobile OS this browser tab runs on, or null on desktop and inside
   * the installed app. Gates the persistent sidebar install entry point. */
  const [mobileInstallTarget] = useState<MobilePlatform | null>(() =>
    isRunningStandalone() ? null : detectMobilePlatform(),
  );
  const [viewAsRole, setViewAsRole] = useState<Role | null>(null);
  const { darkMode, schedule, saveSchedule, toggleDarkMode: handleToggleDarkMode } = useThemeSchedule();
  const [loading, setLoading] = useState(false);
  /* True once the signed-in account's real bootstrap data is in `data`. Until
   * then `data` still holds the bundled sample workspace, whose placeholder
   * identity must never be painted as the active account. */
  const [sessionHydrated, setSessionHydrated] = useState(false);
  const [bootstrapAttempt, setBootstrapAttempt] = useState(0);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [appNotice, setAppNotice] = useState<{ tone: "success" | "warning"; message: string } | null>(null);
  const [authOptions, setAuthOptions] = useState<AuthOptionsResponse | null>(
    null,
  );
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signOutNotice, setSignOutNotice] = useState<string | null>(null);
  const [authOptionsAttempt, setAuthOptionsAttempt] = useState(0);
  /* Set when a temporary-password sign-in succeeded and the account must
   * choose its own password before the workspace loads. */
  const [pendingPasswordChange, setPendingPasswordChange] = useState<{
    result: Awaited<ReturnType<typeof loginWithAuth>>;
    currentPassword: string;
  } | null>(null);

  const effectiveRole = viewAsRole ?? data.me.role;
  const effectiveData = useMemo(
    () => dataForRolePreview(data, effectiveRole),
    [data, effectiveRole],
  );
  const chat = useChatStore(sessionUserId ?? "signed-out", effectiveData, {
    enabled: Boolean(sessionUserId),
    // Until bootstrap loads, `data` is the bundled sample workspace.
    ready: sessionHydrated,
    onNotice: (message) => setAppNotice({ tone: "warning", message }),
  });
  // Folders kept in sync from Library > Knowledge keep adding new files while Aperture is open.
  useFolderSyncWatcher(sessionUserId && sessionHydrated ? data.me.id : null);

  const queueFirstRunGuide = useCallback((user: User) => {
    if (user.first_run_guide_seen_at) return;
    setFirstRunGuideRequest({ userId: user.id });
  }, []);

  useEffect(() => {
    /* Theme the document root as well as AppShell. SelectControl menus and
     * other fixed overlays are portaled to <body>, outside the shell, and
     * native form popups read color-scheme from the document tree. */
    document.documentElement.classList.toggle("theme-dark", darkMode);
    return () => document.documentElement.classList.remove("theme-dark");
  }, [darkMode]);

  useEffect(() => {
    const tenant = effectiveData.currentTenant;
    const brandName = brandDisplayName(tenant);
    document.title = brandName;

    const themeColor = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    if (themeColor) {
      themeColor.content = tenant.primary_color;
    }

    /* iOS reads this meta (not the manifest) for the home-screen label. */
    const appTitle = document.querySelector<HTMLMetaElement>(
      'meta[name="apple-mobile-web-app-title"]',
    );
    if (appTitle) {
      appTitle.content = brandName;
    }

    applyBrandTheme(tenant);
    const bootCache: BrandBootCache = {
      name: brandName,
      displayName: tenant.chat_brand_name ?? DEFAULT_BRAND_NAME,
      logo: tenant.logo_url,
      primary_color: tenant.primary_color,
      gradient_start: tenant.gradient_start,
      gradient_end: tenant.gradient_end,
      text_color: tenant.text_color,
    };
    // Only an icon that passed the square check is cached for the next boot.
    return applyBrandFavicon(compactBrandSources(tenant), (favicon) =>
      cacheBrandBoot({ ...bootCache, favicon, faviconVerified: true }),
    );
  }, [
    effectiveData.currentTenant.chat_brand_name,
    effectiveData.currentTenant.icon_url,
    effectiveData.currentTenant.logo_url,
    effectiveData.currentTenant.primary_color,
    effectiveData.currentTenant.gradient_start,
    effectiveData.currentTenant.gradient_end,
    effectiveData.currentTenant.text_color,
  ]);

  useEffect(() => {
    if (sessionUserId) return;
    let active = true;
    setAuthLoading(true);
    setAuthError(null);
    loadAuthOptions()
      .then((options) => {
        if (!active) return;
        setAuthOptions(options);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setAuthError(
          error instanceof Error
            ? error.message
            : "Could not load sign-in configuration.",
        );
        setAuthOptions(null);
      })
      .finally(() => {
        if (active) setAuthLoading(false);
      });
    return () => {
      active = false;
    };
  }, [sessionUserId, authOptionsAttempt]);

  /* The server no longer accepts this session. What the person was writing stays
   * stored on this device, and signing in brings them back to the same page. */
  const returnToSignIn = useCallback(() => {
    clearSessionUserId();
    setSessionToken(null);
    clearPersonaQueryParam();
    setSessionUserId(null);
    setData(sampleData);
    setSessionHydrated(false);
    returnToRef.current = parsePath(window.location.pathname);
    navigate(DEFAULT_ROUTE, { replace: true });
    setViewAsRole(null);
    setAuthError(null);
    setBootstrapError(null);
  }, [navigate]);

  useEffect(() => {
    if (!sessionUserId) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setBootstrapError(null);
    persistSessionUserId(sessionUserId);
    // When a signed session token is stored, resume through /api/auth/session
    // so the API rotates it: each visit inside the TTL extends the session
    // instead of counting down to the original login's absolute expiry.
    const storedSessionToken = getSessionToken();
    const bootstrapLoad = storedSessionToken
      ? resumeSession(storedSessionToken).then((result) => {
          if (active && result.session?.token) {
            setSessionToken(result.session.token);
          }
          return result.bootstrap;
        })
      : loadBootstrap(sessionUserId);
    bootstrapLoad
      .then((loaded) => {
        if (!active) return;
        setData(loaded);
        setSessionHydrated(true);
        setBootstrapError(null);
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (isInactiveSessionError(error)) {
          returnToSignIn();
          return;
        }
        setBootstrapError(
          error instanceof Error
            ? error.message
            : "Could not load platform configuration.",
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [sessionUserId, bootstrapAttempt, returnToSignIn]);

  // Finish an SSO sign-in when the OIDC callback redirected back with a session
  // token (or an honest error) in the URL fragment.
  useEffect(() => {
    const connectorReturn = consumeConnectorOAuthReturn();
    if (connectorReturn) {
      setAppNotice({
        tone: connectorReturn.success ? "success" : "warning",
        message: connectorReturn.message,
      });
    }
    const ssoReturn = consumeSsoReturnFragment();
    if (!ssoReturn) return;
    if (ssoReturn.error) {
      setAuthError(ssoReturn.error);
      return;
    }
    if (ssoReturn.mfaChallengeToken) {
      // The OIDC callback finished primary sign-in but left a pre-session MFA
      // challenge (#sso_mfa=...). The fragment is already stripped from the
      // URL; restore the server's challenge state through the AuthScreen
      // challenge view. Only the verified login response ever reaches the
      // session store below.
      let mfaActive = true;
      setAuthLoading(true);
      setAuthError(null);
      completePresessionMfaChallenge(ssoReturn.mfaChallengeToken)
        .then((result) => {
          if (!mfaActive) return;
          setSessionToken(result.session?.token ?? null);
          persistSessionUserId(result.user.id);
          setSessionUserId(result.user.id);
          setData(result.bootstrap);
          setSessionHydrated(true);
          setViewAsRole(null);
          landAfterSignIn(result.bootstrap.me.role);
          setBootstrapError(null);
          queueFirstRunGuide(result.bootstrap.me);
        })
        .catch((error: unknown) => {
          if (!mfaActive) return;
          setAuthError(
            error instanceof Error ? error.message : "Multi-factor sign-in could not be completed.",
          );
        })
        .finally(() => {
          if (mfaActive) setAuthLoading(false);
        });
      return () => {
        mfaActive = false;
      };
    }
    if (!ssoReturn.token) return;
    let active = true;
    setAuthLoading(true);
    setAuthError(null);
    setSessionToken(ssoReturn.token);
    resumeSession(ssoReturn.token)
      .then((result) => {
        if (!active) return;
        persistSessionUserId(result.user.id);
        setSessionUserId(result.user.id);
        setData(result.bootstrap);
        setSessionHydrated(true);
        setViewAsRole(null);
        landAfterSignIn(result.bootstrap.me.role);
        setBootstrapError(null);
        queueFirstRunGuide(result.bootstrap.me);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setSessionToken(null);
        setAuthError(error instanceof Error ? error.message : "SSO sign-in could not be completed.");
      })
      .finally(() => {
        if (active) setAuthLoading(false);
      });
    return () => {
      active = false;
    };
  }, [queueFirstRunGuide, landAfterSignIn]);

  const handleAuthLogin = useCallback(async (payload: AuthLoginRequest) => {
    setAuthLoading(true);
    setAuthError(null);
    setSignOutNotice(null);
    try {
      const result = await loginWithAuth(payload);
      setSessionToken(result.session?.token ?? null);
      if (result.must_change_password && payload.password) {
        /* Temporary password: hold the sign-in until the account sets its own.
         * Nothing is persisted yet, so a reload honestly lands back at sign-in. */
        setPendingPasswordChange({ result, currentPassword: payload.password });
        return;
      }
      persistSessionUserId(result.user.id);
      setSessionUserId(result.user.id);
      setData(result.bootstrap);
      setSessionHydrated(true);
      setViewAsRole(null);
      landAfterSignIn(result.bootstrap.me.role);
      setBootstrapError(null);
      queueFirstRunGuide(result.bootstrap.me);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Sign-in failed.");
    } finally {
      setAuthLoading(false);
    }
  }, [queueFirstRunGuide, landAfterSignIn]);

  const completeForcedPasswordChange = useCallback(
    async (newPassword: string) => {
      if (!pendingPasswordChange) return;
      const { result, currentPassword } = pendingPasswordChange;
      await updateAccountPassword(result.user.id, {
        current_password: currentPassword,
        new_password: newPassword,
      });
      persistSessionUserId(result.user.id);
      setSessionUserId(result.user.id);
      setData(result.bootstrap);
      setSessionHydrated(true);
      setViewAsRole(null);
      landAfterSignIn(result.bootstrap.me.role);
      setBootstrapError(null);
      setPendingPasswordChange(null);
      queueFirstRunGuide(result.bootstrap.me);
    },
    [pendingPasswordChange, queueFirstRunGuide, landAfterSignIn],
  );

  const cancelForcedPasswordChange = useCallback(() => {
    setPendingPasswordChange(null);
    setSessionToken(null);
  }, []);

  const handleBootstrapOwner = useCallback(async (payload: AuthBootstrapOwnerRequest) => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const result = await bootstrapPlatformOwner(payload);
      setSessionToken(result.session?.token ?? null);
      persistSessionUserId(result.user.id);
      setSessionUserId(result.user.id);
      setData(result.bootstrap);
      setSessionHydrated(true);
      setViewAsRole(null);
      landAfterSignIn(result.bootstrap.me.role, { kind: "platform", section: "org-settings" });
      setBootstrapError(null);
      queueFirstRunGuide(result.bootstrap.me);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "First-owner setup failed.");
    } finally {
      setAuthLoading(false);
    }
  }, [queueFirstRunGuide, landAfterSignIn]);


  const endSession = useCallback((notice: string | null) => {
    const endedToken = getSessionToken();
    clearSessionUserId();
    setSessionToken(null);
    setSessionUserId(null);
    setData(sampleData);
    setSessionHydrated(false);
    returnToRef.current = null;
    navigate(DEFAULT_ROUTE, { replace: true });
    setViewAsRole(null);
    setBootstrapError(null);
    setAuthError(null);
    setSignOutNotice(notice);
    setLoading(false);
    // Local cleanup must succeed offline. A captured token lets the server
    // revoke this family without touching a later sign-in or MFA replacement.
    if (endedToken) {
      void revokeSession(endedToken).catch(() => {
        if (getSessionToken() === null) {
          setSignOutNotice([
            "Signed out on this device. The server could not confirm that the session was revoked.",
            notice,
          ].filter(Boolean).join(" "));
        }
      });
    }
  }, [navigate]);

  const { signOut: handleSignOut, requestSignOut: sendAndSignOut, signOutQuestion } = useSignOut({
    userId: sessionUserId,
    confirmed: sessionHydrated,
    tenantId: data.currentTenant.id,
    chat,
    endSession,
    onNotice: (message) => setAppNotice(message ? { tone: "warning", message } : null),
  });

  const requestSignOut = useCallback(() => {
    requestWorkspaceNavigation("sign out", () => void sendAndSignOut());
  }, [requestWorkspaceNavigation, sendAndSignOut]);

  const handleAccountProfileUpdate = useCallback(
    async (payload: AccountProfileUpdateRequest) => {
      if (!sessionUserId) throw new Error("Sign in before updating your profile.");
      const updatedUser = await updateAccountProfile(sessionUserId, payload);
      setData((current) => replaceBootstrapUser(current, updatedUser));
      return updatedUser;
    },
    [sessionUserId],
  );

  const handleAccountPasswordUpdate = useCallback(
    async (payload: AccountPasswordUpdateRequest) => {
      if (!sessionUserId) throw new Error("Sign in before updating your password.");
      await updateAccountPassword(sessionUserId, payload);
    },
    [sessionUserId],
  );

  const handleAccountApiKeyLoad = useCallback(async (): Promise<AccountApiKeyStatus> => {
    if (!sessionUserId) throw new Error("Sign in before managing an API key.");
    return loadAccountApiKey(sessionUserId);
  }, [sessionUserId]);

  const handleAccountApiKeyCreate = useCallback(async (options: { replace: boolean }): Promise<AccountApiKeyCreateResponse> => {
    if (!sessionUserId) throw new Error("Sign in before creating an API key.");
    return createAccountApiKey(sessionUserId, options);
  }, [sessionUserId]);

  const handleAccountApiKeyRevoke = useCallback(async (): Promise<AccountApiKeyStatus> => {
    if (!sessionUserId) throw new Error("Sign in before revoking an API key.");
    return revokeAccountApiKey(sessionUserId);
  }, [sessionUserId]);

  useEffect(() => {
    setViewAsRole((current) => {
      if (!current) return null;
      if (current === data.me.role) return null;
      return previewRolesFor(data.me.role).includes(current) ? current : null;
    });
  }, [data.me.role]);

  /* The URL never grants access: once the real account is known, any route
   * outside its role is replaced and the person is told so honestly. Also
   * covers the View-as-role preview moving off an owner-only screen. */
  useEffect(() => {
    if (!sessionHydrated) return;
    const gated = routeForRole(route, effectiveData.me.role);
    if (routesEqual(gated, route)) return;
    navigate(gated, { replace: true });
    if (!viewAsRole) {
      setAppNotice({
        tone: "warning",
        message: "That area is not available to your account, so you were returned to your workspace.",
      });
    }
  }, [effectiveData.me.role, navigate, route, sessionHydrated, viewAsRole]);

  useEffect(() => {
    if (!sessionHydrated || !unknownPathNoticeRef.current) return;
    unknownPathNoticeRef.current = false;
    navigate(DEFAULT_ROUTE, { replace: true });
    setAppNotice({ tone: "warning", message: "That page does not exist in this workspace." });
  }, [navigate, sessionHydrated]);

  const reportChatNotOpened = useCallback((lookup: "gone" | "unreachable") => {
    setAppNotice({
      tone: "warning",
      message: lookup === "gone"
        ? "That chat is not available. It may have been deleted, or it belongs to someone else."
        : "That chat could not be opened. Check your connection, then try again.",
    });
  }, []);

  /* Deep link to a specific chat: select it once the personal thread list has
   * loaded, or once the server has handed over a chat the list did not have. */
  const chatThreadIds = useMemo(() => chat.threads.map((thread) => thread.id).join("\u0000"), [chat.threads]);
  const activeChatIsBlank = chat.activeThread ? isBlankNewChat(chat.activeThread) : true;
  /* The thread id most recently reconciled between URL and store. A route
   * whose id matches it carries no new request, so store-driven changes (a
   * branch, a first message) never get reverted by the URL. */
  const reconciledChatThreadRef = useRef<string | null>(null);
  const linkBeingFetchedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!sessionHydrated || route.kind !== "chat") return;
    const linked = route.threadId ?? null;
    if (linked === reconciledChatThreadRef.current) return;
    if (!linked) {
      // `/chat` returns to whatever conversation is open; only the explicit
      // New chat action blanks it. Reflect the open thread in the URL.
      const current = activeChatIsBlank ? null : chat.activeId;
      reconciledChatThreadRef.current = current;
      if (current) navigate({ kind: "chat", threadId: current }, { replace: true });
      return;
    }
    if (linked === chat.activeId) {
      reconciledChatThreadRef.current = linked;
      return;
    }
    if (!chat.hydrated) return;
    if (chatThreadIds.split("\u0000").includes(linked)) {
      reconciledChatThreadRef.current = linked;
      chat.selectThread(linked);
      return;
    }
    if (linkBeingFetchedRef.current === linked) return;
    linkBeingFetchedRef.current = linked;
    void chat.findThread(linked).then((lookup) => {
      // A found chat joins the list, which brings this effect round again.
      if (linkBeingFetchedRef.current !== linked) return;
      linkBeingFetchedRef.current = null;
      if (lookup === "found") return;
      reconciledChatThreadRef.current = null;
      navigate(DEFAULT_ROUTE, { replace: true });
      reportChatNotOpened(lookup);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, chat.hydrated, chatThreadIds, sessionHydrated, navigate]);

  /* Keep the address bar on the open thread when the store changes it (new
   * chat, first message in a blank chat, branch, thread deleted). */
  useEffect(() => {
    if (!sessionHydrated || route.kind !== "chat") return;
    if (route.threadId && route.threadId !== chat.activeId && route.threadId !== reconciledChatThreadRef.current) {
      // A linked thread is still being resolved by the effect above.
      return;
    }
    const desired: AppRoute = activeChatIsBlank ? { kind: "chat" } : { kind: "chat", threadId: chat.activeId };
    reconciledChatThreadRef.current = desired.threadId ?? null;
    if (!routesEqual(desired, route)) navigate(desired, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.activeId, activeChatIsBlank, sessionHydrated]);

  const acknowledgeFirstRun = useCallback(() => {
    if (!sessionUserId || !firstRunGuideRequest) return;
    if (firstRunGuideRequest.userId !== data.me.id) return;
    if (data.me.first_run_guide_seen_at) {
      setFirstRunGuideRequest(null);
      return;
    }

    void markFirstRunGuideSeen(firstRunGuideRequest.userId)
      .then((updatedUser) => {
        setData((current) => replaceBootstrapUser(current, updatedUser));
      })
      .catch(() => {
        // Keep the current visit unobstructed; the server will offer the
        // welcome again next sign-in if this preference could not be saved.
      });

    setFirstRunGuideRequest(null);
  }, [data.me.first_run_guide_seen_at, data.me.id, firstRunGuideRequest, sessionUserId]);

  useEffect(() => {
    /* Offer a home-screen install to signed-in phone users. iOS can show its
     * guidance immediately; Android waits for the browser to confirm the app
     * is genuinely installable (beforeinstallprompt), so the Install button
     * always triggers a real native install sheet. */
    if (!sessionUserId) {
      setPwaInstallPlatform(null);
      return;
    }
    if (readBooleanPreference(PWA_INSTALL_DISMISSED_KEY, false)) return;
    if (isRunningStandalone()) return;
    const platform = detectMobilePlatform();
    if (!platform) return;
    if (platform === "ios") {
      setPwaInstallPlatform("ios");
      return;
    }
    if (getCapturedInstallPrompt()) {
      setPwaInstallPlatform("android");
      return;
    }
    return subscribeToInstallPrompt(() => {
      setPwaInstallPlatform(getCapturedInstallPrompt() ? "android" : null);
    });
  }, [sessionUserId]);

  const dismissPwaInstallPrompt = useCallback(() => {
    persistBooleanPreference(PWA_INSTALL_DISMISSED_KEY, true);
    setPwaInstallPlatform(null);
  }, []);

  /* Manual reopen from the sidebar — deliberately ignores the dismissed flag
   * so users can come back to install weeks later. */
  const openPwaInstallPrompt = useCallback(() => {
    if (mobileInstallTarget) setPwaInstallPlatform(mobileInstallTarget);
  }, [mobileInstallTarget]);

  /* The chat asked for last, while this browser does not have it yet. */
  const [chatBeingOpened, setChatBeingOpened] = useState<string | null>(null);
  const chatBeingOpenedRef = useRef<string | null>(null);
  const openChat = useCallback(
    (id: string) => {
      const waitFor = (chatId: string | null) => {
        chatBeingOpenedRef.current = chatId;
        setChatBeingOpened(chatId);
      };
      const show = () => requestWorkspaceNavigation("open another chat", () => {
        chat.selectThread(id);
        navigate({ kind: "chat", threadId: id });
      });
      if (chat.threads.some((thread) => thread.id === id)) {
        waitFor(null);
        show();
        return;
      }
      // Fetched before anything on screen changes: if it is gone, they stay.
      waitFor(id);
      void chat.findThread(id).then((lookup) => {
        if (chatBeingOpenedRef.current !== id) return;
        waitFor(null);
        if (lookup === "found") show();
        else reportChatNotOpened(lookup);
      });
    },
    [chat, navigate, reportChatNotOpened, requestWorkspaceNavigation],
  );

  useReplyNotices(chat.threads, sessionUserId, openChat);

  const startNewChat = useCallback((folderId?: string) => {
    requestWorkspaceNavigation("start a new chat", () => {
      chat.newChat(folderId);
      navigate(DEFAULT_ROUTE);
    });
  }, [chat, navigate, requestWorkspaceNavigation]);

  /* Every voluntary route change funnels through here so the drafts guard
   * runs. Entering Drafts starts from a fresh workspace instance, unless the
   * assistant was left working in one: then it goes back to that one. */
  const navigateTo = useCallback((nextRoute: AppRoute, options: { replace?: boolean } = {}) => {
    const label = nextRoute.kind === "drafts" ? routeLabel(nextRoute) : "leave Drafts";
    requestWorkspaceNavigation(label, () => {
      if (nextRoute.kind === "drafts") {
        setDraftImport(null);
        setDraftHandoff(null);
        const { slots, session } = draftReturnRef.current;
        if (!returnsToHeldDraft(slots, session, nextRoute.draftId ?? null)) {
          setDraftSessionKey((current) => current + 1);
        }
      }
      navigate(nextRoute, options);
    });
  }, [navigate, requestWorkspaceNavigation]);

  const handleViewChange = useCallback((nextView: ViewKey) => {
    navigateTo(defaultRouteForView(nextView));
  }, [navigateTo]);

  /** A draft search hit opens that document loaded, not a blank workspace. */
  const handleOpenDraftFromSearch = useCallback((draftId: string) => {
    navigateTo({ kind: "drafts", draftId });
  }, [navigateTo]);

  const openHelpDrawer = useCallback(() => {
    setHelpDrawerRequestKey((current) => current + 1);
  }, []);

  const openAdminDocumentation = useCallback(() => {
    requestWorkspaceNavigation("open the administrator guide", () => {
      navigate({ kind: "admin", section: "users" });
      setAdminDocumentationRequestKey((current) => current + 1);
    });
  }, [navigate, requestWorkspaceNavigation]);

  const handleTransferToDraft = useCallback(
    (message: ChatMessage, format: DraftTransferFormat = "document") => {
      const threadTitle = chat.activeThread?.title ?? "Chat response";
      const title = transferredDraftTitle(threadTitle, message.content);
      setDraftImport({
        id: `${message.id}-${Date.now()}`,
        title,
        content: appendChatCitationsForDraft(message.content, message.citations),
        sourceLabel: threadTitle === "New chat" ? "Chat response" : threadTitle,
        createdAt: message.createdAt,
        createdAtIso: message.completedAt || message.createdAtIso || message.executedAt,
        format,
      });
      setDraftHandoff(null);
      setDraftSessionKey((current) => current + 1);
      navigate({ kind: "drafts" });
    },
    [chat.activeThread?.title, navigate],
  );

  const handleSendToDrafts = useCallback(
    (request: DraftHandoffRequest) => {
      setDraftImport(null);
      setDraftHandoff(request);
      setDraftSessionKey((current) => current + 1);
      navigate({ kind: "drafts" });
    },
    [navigate],
  );

  const adminApi = useMemo<AdminConsoleApi>(
    () => ({
      createUser: (actorUserId, payload) =>
        createAdminUser(actorUserId, payload),
      approveAccessRequest: (actorUserId, userId, role) =>
        approveAdminAccessRequest(actorUserId, userId, role),
      declineAccessRequest: (actorUserId, userId) =>
        declineAdminAccessRequest(actorUserId, userId),
      updateUser: (actorUserId, userId, patch) =>
        updateAdminUser(actorUserId, userId, patch),
      deactivateUser: async (actorUserId, userId) => {
        await deactivateAdminUser(actorUserId, userId);
      },
      deleteUser: async (actorUserId, userId) => {
        await deleteAdminUser(actorUserId, userId);
      },
      resetUserPassword: async (actorUserId, userId, payload) => {
        await resetAdminUserPassword(actorUserId, userId, payload);
      },
      listUsers: (actorUserId) => listAdminUsers(actorUserId),
      resetUserTwoStep: (actorUserId, userId) => resetAdminUserTwoStep(actorUserId, userId),
      signOutUser: (actorUserId, userId) => signOutAdminUser(actorUserId, userId),
      getTwoStepPolicy: (actorUserId, { tenantId }) => getAdminTwoStepPolicy(actorUserId, tenantId),
      setTwoStepPolicy: (actorUserId, required, generation, { tenantId }) =>
        updateAdminTwoStepPolicy(actorUserId, tenantId, { required, expected_generation: generation }),
      createGroup: (actorUserId, payload) =>
        createAdminGroup(actorUserId, payload),
      createGroups: (actorUserId, payload) =>
        bulkCreateAdminGroups(actorUserId, payload),
      updateGroup: (actorUserId, groupId, patch) =>
        updateAdminGroup(actorUserId, groupId, patch),
      deleteGroup: async (actorUserId, groupId) => turnedOffNames(await deleteAdminGroup(actorUserId, groupId)),
      setOwnGroupMembership: (actorUserId, groupId, member) =>
        setAdminOwnGroupMembership(actorUserId, groupId, member),
      deleteGroups: async (actorUserId, groupIds) => {
        const result = await bulkDeleteAdminGroups(actorUserId, {
          group_ids: groupIds,
        });
        return { deletedGroupIds: result.deleted_group_ids, turnedOff: turnedOffNames(result) };
      },
      updateModelAccess: (actorUserId, modelId, patch) =>
        updateAdminModelAccess(actorUserId, modelId, patch),
      listModelAccess: (actorUserId) => listAdminModelAccess(actorUserId),
      syncModelAccess: (actorUserId) => syncAdminModelAccess(actorUserId),
      listContentFilters: (actorUserId) => listAdminContentFilters(actorUserId),
      createContentFilter: (actorUserId, payload) => createAdminContentFilter(actorUserId, payload),
      updateContentFilter: (actorUserId, filterId, payload) =>
        updateAdminContentFilter(actorUserId, filterId, payload),
      deleteContentFilter: async (actorUserId, filterId) => {
        await deleteAdminContentFilter(actorUserId, filterId);
      },
      previewContentFilter: (actorUserId, payload) => previewAdminContentFilter(actorUserId, payload),
      setModelContentFilters: (actorUserId, modelId, contentFilterIds) =>
        updateAdminModelContentFilters(actorUserId, modelId, contentFilterIds),
      createToolConfig: (actorUserId, payload) => createAdminToolConfig(actorUserId, payload),
      updateToolConfig: (actorUserId, toolId, payload) => updateAdminToolConfig(actorUserId, toolId, payload),
      deleteToolConfig: async (actorUserId, toolId) => {
        await deleteAdminToolConfig(actorUserId, toolId);
      },
      previewToolScript: (actorUserId, payload) => previewAdminToolScript(actorUserId, payload),
      getToolSignInUrl: async (actorUserId, toolId) =>
        (await getToolOAuthAuthorizeUrl(actorUserId, toolId)).authorize_url,
      setToolEnabled: async (actorUserId, _toolId, enabled, context) => {
        const record = await updateAdminToolConfig(
          actorUserId,
          context.tool.id,
          {
            enabled,
            endpoint_url: context.tool.endpoint,
            settings: {
              description: context.tool.description,
              scopes: context.tool.scopes,
              connected_model_ids: context.tool.connected_model_ids,
              status: enabled ? "ready" : "draft",
            },
          },
        );
        return mapToolConfigRecordToDisplay(record);
      },
      setSsoEnforced: async (actorUserId, configId, enforced, context) => {
        // "Enforce" only flips settings.enforced. The provider stays enabled so
        // SSO sign-in keeps working; disabling enforcement re-allows local login.
        const record = await updateAdminSsoConfig(actorUserId, configId, {
          enabled: true,
          settings: {
            enforced,
            status: enforced ? "enforced" : "ready",
            domains: context.config.domains,
            last_tested: "Saved now",
            admin_notes: context.config.admin_notes,
          },
        });
        return mapSsoConfigRecordToDisplay(record);
      },
      createSsoConfig: async (actorUserId, payload) => {
        const record = await createAdminSsoConfig(actorUserId, payload);
        return mapSsoConfigRecordToDisplay(record);
      },
      updateSsoConfig: async (actorUserId, configId, payload) => {
        const record = await updateAdminSsoConfig(actorUserId, configId, payload);
        return mapSsoConfigRecordToDisplay(record);
      },
      deleteSsoConfig: async (actorUserId, configId) => {
        await deleteAdminSsoConfig(actorUserId, configId);
      },
      testSsoConfig: (actorUserId, configId) => testAdminSsoConfig(actorUserId, configId),
      // The page each list shows on screen; an export passes a larger one.
      listAuditEvents: (actorUserId, _context, page = { limit: AUDIT_EVENT_PAGE_SIZE }) =>
        listAdminAuditEvents(actorUserId, page),
      listPromptActivity: (actorUserId, targetUserId, _context, page = { limit: 150 }) =>
        listAdminPromptActivity(actorUserId, { targetUserId, ...page }),
      // Fetches one thread's full conversation for the audit preview; 500 is
      // the server-side maximum page size.
      listThreadPromptActivity: (actorUserId, threadId) =>
        listAdminPromptActivity(actorUserId, { threadId, limit: 500 }),
      listThreadTitles: (actorUserId, threadIds) => listAdminThreadTitles(actorUserId, threadIds),
      listSecurityAlerts: (actorUserId, targetUserId) =>
        listAdminSecurityAlerts(actorUserId, {
          targetUserId,
          includeAcknowledged: true,
          limit: AUDIT_ALERT_PAGE_SIZE,
        }),
      acknowledgeSecurityAlert: (actorUserId, alertId, acknowledged) =>
        updateAdminSecurityAlert(actorUserId, alertId, { acknowledged }),
      getUsageSummary: (actorUserId, options) => getAdminUsageSummary(actorUserId, options),
      listUsageRecords: (actorUserId, targetUserIds, _context, page = { limit: 500 }) =>
        listAdminUsageRecords(actorUserId, { targetUserIds, ...page }),
      listAlertRules: (actorUserId) => listAdminAlertRules(actorUserId),
      createAlertRule: (actorUserId, payload, context) =>
        createAdminAlertRule(actorUserId, payload, { tenantSlug: context.tenantSlug }),
      updateAlertRule: (actorUserId, ruleId, patch) =>
        updateAdminAlertRule(actorUserId, ruleId, patch),
      deleteAlertRule: (actorUserId, ruleId) => deleteAdminAlertRule(actorUserId, ruleId),
      listAlertNotifications: (actorUserId, _context, page = { limit: 200 }) =>
        listAdminAlertNotifications(actorUserId, page),
      setAlertNotificationArchived: (actorUserId, notificationId, archived) =>
        setAdminAlertNotificationArchived(actorUserId, notificationId, archived),
      getAlertEmailStatus: (actorUserId) => getAdminAlertEmailStatus(actorUserId),
      getMemoryPolicy: (actorUserId) => getMemoryPolicy(actorUserId),
      updateMemoryPolicy: (actorUserId, patch) => updateMemoryPolicy(actorUserId, patch),
      getMemoryStats: (actorUserId) => getMemoryStats(actorUserId),
      purgeUserMemories: (actorUserId, userId) => purgeUserMemories(actorUserId, userId),
      listChatFeedback: (actorUserId, _context, page = { limit: 500 }) => listAdminChatFeedback(actorUserId, page),
      listIssueReports: (actorUserId) => listAdminIssueReports(actorUserId, { limit: 500 }),
      loadIssueReportScreenshot: (actorUserId, reportId) =>
        getAdminIssueReportScreenshot(actorUserId, reportId),
      getRetentionPolicy: (actorUserId) => getAdminRetentionPolicy(actorUserId),
      updateRetentionPolicy: (actorUserId, patch) => updateAdminRetentionPolicy(actorUserId, patch),
      listRetentionThreads: (actorUserId) => listAdminRetentionThreads(actorUserId, { limit: 500 }),
      runRetentionBatch: (actorUserId, payload) => runAdminRetentionBatch(actorUserId, payload),
    }),
    [],
  );

  // Memory content is fetched lazily and only for the signed-in user; it never
  // rides along in the bootstrap payload.
  // The reporter's own tickets (Help › My reports).
  const myReportsApi = useMemo<MyReportsApi>(
    () => ({
      list: () => listMyIssueReports(data.me.id),
      get: (reportId) => getMyIssueReport(data.me.id, reportId),
      markSeen: (reportId) => markMyIssueReportSeen(data.me.id, reportId),
      reply: (reportId, body) => replyToMyIssueReport(data.me.id, reportId, body),
      reopen: (reportId, body) => reopenMyIssueReport(data.me.id, reportId, body),
      loadScreenshot: (reportId) => getMyIssueReportScreenshot(data.me.id, reportId),
    }),
    [data.me.id],
  );

  // Admin and owner ticket triage. Sharing, settings, and the community hub
  // are owner-only; the API enforces the same boundary.
  const supportApi = useMemo<SupportTicketsApi>(() => {
    const userId = data.me.id;
    const base: SupportTicketsApi = {
      queue: () => getAdminIssueReportQueue(userId),
      get: (reportId) => getAdminIssueReport(userId, reportId),
      update: (reportId, patch) => updateAdminIssueReport(userId, reportId, patch),
      comment: (reportId, payload) => commentOnAdminIssueReport(userId, reportId, payload),
      loadScreenshot: (reportId) => getAdminIssueReportScreenshot(userId, reportId),
    };
    if (data.me.role !== "PLATFORM_OWNER") return base;
    return {
      ...base,
      draftUpstream: (reportId, payload) => draftIssueReportUpstream(userId, reportId, payload),
      shareUpstream: (reportId, payload) => shareIssueReportUpstream(userId, reportId, payload),
      refreshUpstream: (reportId) => refreshIssueReportUpstream(userId, reportId),
      getSettings: () => getSupportSettings(userId),
      updateSettings: (patch) => updateSupportSettings(userId, patch),
      hubStatus: () => getSupportHubStatus(userId),
      hub: {
        list: () => listSupportHubReports(userId),
        preview: (reportId) => previewSupportHubReport(userId, reportId),
        publish: (reportId, payload) => publishSupportHubReport(userId, reportId, payload),
        link: (reportId, payload) => linkSupportHubReport(userId, reportId, payload),
        decline: (reportId, payload) => declineSupportHubReport(userId, reportId, payload),
        requeue: (reportId) => requeueSupportHubReport(userId, reportId),
        triage: (reportId) => triageSupportHubReport(userId, reportId),
        sync: () => syncSupportHubReports(userId),
        check: () => checkSupportHubGitHub(userId),
      },
    };
  }, [data.me.id, data.me.role]);

  const memoryApi = useMemo<MemoryManagerApi>(
    () => ({
      list: () => listMemories(data.me.id),
      create: (payload) => createMemory(data.me.id, payload),
      update: (memoryId, patch) => updateMemory(data.me.id, memoryId, patch),
      remove: (memoryId) => deleteMemory(data.me.id, memoryId),
      purge: () => purgeMemories(data.me.id),
      updateSettings: (patch) => updateMemorySettings(data.me.id, patch),
    }),
    [data.me.id],
  );

  // Connectors belong to the workspace: every write lands on the current
  // tenant's own connector record, created on first use. The catalog flags
  // stay the platform owner's ceiling, and an owner turning a connector on
  // reopens it for the deployment.
  // A connector record belongs to the tenant the server named; with none
  // named (an owner on a service with several) the record names none.
  const connectorTenantId = scopedTenantId(data);
  const connectorActions = useMemo<ConnectorsPanelApi>(() => {
    const tenantId = connectorTenantId;
    const isOwner = data.me.role === "PLATFORM_OWNER";
    const saveWorkspaceRecord = (connector: Connector, patch: AdminConnectorConfigUpdateRequest) =>
      connector.tenant_config_id
        ? updateAdminConnectorConfig(data.me.id, connector.tenant_config_id, patch)
        : createAdminConnectorConfig(data.me.id, {
            connector_id: connector.id,
            tenant_id: tenantId,
            enabled: patch.enabled ?? connector.tenant_enabled,
            hidden: patch.hidden ?? false,
            auth_type: "oauth",
            scopes: connector.scopes,
            settings: { description: connector.description, ...(patch.settings ?? {}) },
          });
    return {
      setConnectorEnabled: async (connector, enabled) => {
        let ceiling: Partial<Connector> = {};
        const ceilingClosed = !(connector.deployment_enabled ?? (connector.platform_enabled && connector.tenant_enabled));
        if (enabled && isOwner && ceilingClosed) {
          const saved = await updatePlatformConnector(data.me.id, connector.id, {
            platform_enabled: true,
            tenant_enabled: true,
          });
          ceiling = {
            platform_enabled: saved.platform_enabled,
            deployment_enabled: saved.platform_enabled && saved.tenant_enabled,
          };
        }
        try {
          const record = await saveWorkspaceRecord(connector, {
            enabled,
            settings: { last_sync: enabled ? "Saved now" : "Disabled now" },
          });
          return { ...mapConnectorConfigRecordToConnector(record, { ...connector, ...ceiling }), ...ceiling };
        } catch (error) {
          if (!ceiling.deployment_enabled) throw error;
          // The ceiling write already committed; show it even though the
          // workspace switch failed, so a retry can finish the change.
          throw new ConnectorUpdateError(
            `${connector.name} is allowed across the deployment again, but this workspace's switch could not be saved. ${error instanceof Error ? error.message : "Retry the change to finish saving."}`,
            ceiling,
          );
        }
      },
      setConnectorHidden: async (connector, hidden) => {
        const record = await saveWorkspaceRecord(connector, { hidden });
        return mapConnectorConfigRecordToConnector(record, connector);
      },
      setConnectorCeiling: async (connector, allowed) => {
        const saved = await updatePlatformConnector(
          data.me.id,
          connector.id,
          allowed ? { platform_enabled: true, tenant_enabled: true } : { platform_enabled: false },
        );
        // Only the ceiling changes; this workspace's own switch stays as saved.
        return {
          platform_enabled: saved.platform_enabled,
          deployment_enabled: saved.platform_enabled && saved.tenant_enabled,
        };
      },
      saveConnectorConfig: async (connector, payload) => {
        const record = connector.tenant_config_id
          ? await updateAdminConnectorConfig(data.me.id, connector.tenant_config_id, payload)
          : await createAdminConnectorConfig(data.me.id, {
              connector_id: connector.id,
              tenant_id: tenantId,
              enabled: payload.enabled ?? connector.tenant_enabled,
              auth_type: payload.auth_type ?? undefined,
              settings: payload.settings ?? undefined,
              secret_value: payload.secret_value ?? undefined,
              service_password: payload.service_password ?? undefined,
            });
        return {
          connector: mapConnectorConfigRecordToConnector(record, connector),
          record,
        };
      },
      testConnectorConfig: (configId) => testAdminConnectorConfig(data.me.id, configId),
      connectorOAuthUrl: async (configId) => {
        const result = await connectorOAuthStartUrl(data.me.id, configId);
        return result.url;
      },
    };
  }, [data.me.id, data.me.role, connectorTenantId]);

  const platformActions = useMemo<PlatformConsoleActions>(
    () => ({
      createProvider: (provider) =>
        createPlatformProvider(data.me.id, {
          id: provider.id,
          name: provider.name,
          kind: provider.kind,
          region: provider.region,
          base_url: provider.base_url ?? undefined,
          auth_type: provider.auth_type ?? undefined,
          auth_metadata: provider.auth_metadata,
          connected: provider.connected,
          model_count: provider.model_count,
          enabled_model_count: provider.enabled_model_count,
          last_sync: provider.last_sync,
          status_message: provider.status_message,
        }),
      updateProvider: (providerId, patch) =>
        updatePlatformProvider(data.me.id, providerId, patch),
      createProviderKey: (payload) => createProviderKey(data.me.id, payload),
      syncProviderModels: (providerId) =>
        syncProviderModels(data.me.id, providerId),
      updateModel: (modelId, patch) =>
        updatePlatformModel(
          data.me.id,
          modelId,
          modelPatchToUpdateRequest(patch),
        ),
      revealProviderKey: (keyId) => revealProviderKey(data.me.id, keyId),
      rotateProviderKey: (keyId) => rotateProviderKey(data.me.id, keyId),
      deleteProviderKey: (keyId) => deleteProviderKey(data.me.id, keyId),
      deleteProvider: (providerId, confirm) => deletePlatformProvider(data.me.id, providerId, confirm),
      createUser: (payload) => createAdminUser(data.me.id, payload),
      updateUser: (userId, patch) => updateAdminUser(data.me.id, userId, patch),
      deactivateUser: async (userId) => {
        await deactivateAdminUser(data.me.id, userId);
      },
      deleteUser: async (userId) => {
        await deleteAdminUser(data.me.id, userId);
      },
      resetUserPassword: async (userId, payload) => {
        await resetAdminUserPassword(data.me.id, userId, payload);
      },
      // The page each list shows on screen; an export passes a larger one.
      listAuditEvents: (page = { limit: AUDIT_EVENT_PAGE_SIZE }) => listPlatformAuditEvents(data.me.id, page),
      listPromptActivity: (targetUserId, page = { limit: 150 }) =>
        listPlatformPromptActivity(data.me.id, { targetUserId, ...page }),
      // Fetches one thread's full conversation for the audit preview; 500 is
      // the server-side maximum page size.
      listThreadPromptActivity: (threadId) =>
        listPlatformPromptActivity(data.me.id, { threadId, limit: 500 }),
      listThreadTitles: (threadIds) => listPlatformThreadTitles(data.me.id, threadIds),
      // Retention governance rides the admin endpoints, which already admit
      // platform owners and scope them to the deployment's sole tenant.
      listChatFeedback: (page = { limit: 500 }) => listAdminChatFeedback(data.me.id, page),
      listIssueReports: () => listAdminIssueReports(data.me.id, { limit: 500 }),
      loadIssueReportScreenshot: (reportId) =>
        getAdminIssueReportScreenshot(data.me.id, reportId),
      getRetentionPolicy: () => getAdminRetentionPolicy(data.me.id),
      updateRetentionPolicy: (patch) => updateAdminRetentionPolicy(data.me.id, patch),
      listRetentionThreads: () => listAdminRetentionThreads(data.me.id, { limit: 500 }),
      runRetentionBatch: (payload) => runAdminRetentionBatch(data.me.id, payload),
      listSecurityAlerts: (targetUserId) =>
        listPlatformSecurityAlerts(data.me.id, {
          targetUserId,
          includeAcknowledged: true,
          limit: AUDIT_ALERT_PAGE_SIZE,
        }),
      acknowledgeSecurityAlert: (alertId, acknowledged) =>
        updatePlatformSecurityAlert(data.me.id, alertId, { acknowledged }),
      getUsageSummary: (options) => getPlatformUsageSummary(data.me.id, options),
      listUsageRecords: (targetUserIds, page = { limit: 500 }) =>
        listPlatformUsageRecords(data.me.id, { targetUserIds, ...page }),
      listAlertRules: () => listPlatformAlertRules(data.me.id),
      createAlertRule: (payload) => createPlatformAlertRule(data.me.id, payload),
      updateAlertRule: (ruleId, patch) => updatePlatformAlertRule(data.me.id, ruleId, patch),
      deleteAlertRule: (ruleId) => deletePlatformAlertRule(data.me.id, ruleId),
      listAlertNotifications: (page = { limit: 200 }) => listPlatformAlertNotifications(data.me.id, page),
      setAlertNotificationArchived: (notificationId, archived) =>
        setPlatformAlertNotificationArchived(data.me.id, notificationId, archived),
      getEmailSettings: () => getPlatformEmailSettings(data.me.id),
      updateEmailSettings: (patch) => updatePlatformEmailSettings(data.me.id, patch),
      sendEmailTest: (recipient) => sendPlatformEmailTest(data.me.id, { recipient }),
      updateSsoConfig: async (configId, patch) => {
        const record = await updateAdminSsoConfig(data.me.id, configId, patch);
        return mapSsoConfigRecordToDisplay(record);
      },
      createSsoConfig: async (payload) => {
        const record = await createAdminSsoConfig(data.me.id, payload);
        return mapSsoConfigRecordToDisplay(record);
      },
      testSsoConfig: (configId) => testAdminSsoConfig(data.me.id, configId),
      getPlatformSettings: () => getPlatformSettings(data.me.id),
      updatePlatformSettings: (patch) => updatePlatformSettings(data.me.id, patch),
      updateTenantBranding: (tenantId, patch) =>
        updatePlatformTenantBranding(data.me.id, tenantId, patch),
      getElasticStatus: () => getPlatformElasticStatus(data.me.id),
      updateElasticSettings: (patch) => updatePlatformElasticSettings(data.me.id, patch),
      testElasticConnection: (payload) => testPlatformElasticConnection(data.me.id, payload),
      syncElastic: (payload) => syncPlatformElastic(data.me.id, payload),
    }),
    [data.me.id],
  );

  const chatBrandName = brandDisplayName(effectiveData.currentTenant);
  // Empty for image-only branding; replies then show the icon without a name.
  const chatBrandDisplayName = (effectiveData.currentTenant.chat_brand_name ?? DEFAULT_BRAND_NAME).trim();
  const chatBrandIconSources = compactBrandSources(effectiveData.currentTenant);
  const authBranding = !sessionUserId ? authOptions?.tenant_branding : null;
  const authBrand: BrandAssets = authBranding ?? effectiveData.currentTenant;
  // An empty brand name is image-only branding, so text falls back to the
  // product name; only a tenant with no brand name at all uses its org name.
  const authBrandName =
    authBranding?.chat_brand_name?.trim() ||
    (authBranding?.chat_brand_name == null ? authBranding?.name?.trim() : "") ||
    chatBrandName;

  useEffect(() => {
    if (sessionUserId || !authBranding) return;
    document.title = authBrandName;

    const themeColor = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    if (themeColor && authBranding.primary_color) {
      themeColor.content = authBranding.primary_color;
    }

    const appTitle = document.querySelector<HTMLMetaElement>(
      'meta[name="apple-mobile-web-app-title"]',
    );
    if (appTitle) {
      appTitle.content = authBrandName;
    }

    applyBrandTheme(authBranding);
    const bootCache: BrandBootCache = {
      name: authBrandName,
      displayName: authBranding.chat_brand_name ?? authBrandName,
      logo: authBranding.logo_url,
      primary_color: authBranding.primary_color,
      gradient_start: authBranding.gradient_start,
      gradient_end: authBranding.gradient_end,
      text_color: authBranding.text_color,
    };
    return applyBrandFavicon(compactBrandSources(authBranding), (favicon) =>
      cacheBrandBoot({ ...bootCache, favicon, faviconVerified: true }),
    );
  }, [authBrandName, authBranding, sessionUserId]);

  const content = useMemo(() => {
    if (route.kind === "chat") {
      return (
        <ChatWorkspace
          data={effectiveData}
          chat={chat}
          brandName={chatBrandDisplayName}
          requestedAgentId={requestedAgentId}
          onRequestedAgentConsumed={() => setRequestedAgentId(null)}
          onTransferToDraft={handleTransferToDraft}
          onSendToDrafts={handleSendToDrafts}
          onExplainModelAccess={() => setModelAccessExplainerOpen(true)}
        />
      );
    }
    // Drafts workspaces are rendered beside this view, so one can stay
    // mounted while another view is on screen.
    if (route.kind === "drafts") return null;
    if (route.kind === "platform" && effectiveData.me.role === "PLATFORM_OWNER") {
      return (
        <ViewChunk label="The platform console">
        <PlatformConsole
          openDocumentationRequestKey={ownerDocumentationRequestKey}
          section={route.section}
          onSectionChange={(section) => navigate({ kind: "platform", section })}
          data={effectiveData}
          onDataChange={setData}
          platformActions={platformActions}
          onOpenAdminDocumentation={openAdminDocumentation}
          onOpenUserHelp={openHelpDrawer}
          supportApi={supportApi}
        />
        </ViewChunk>
      );
    }
    if (
      route.kind === "admin" &&
      ["PLATFORM_OWNER", "TENANT_ADMIN"].includes(effectiveData.me.role)
    ) {
      return (
        <ViewChunk label="The admin console">
        <AdminConsole
          data={effectiveData}
          onDataChange={setData}
          adminApi={adminApi}
          connectorApi={connectorActions}
          supportApi={supportApi}
          section={route.section}
          onSectionChange={(section) => navigate({ kind: "admin", section })}
          openDocumentationRequestKey={adminDocumentationRequestKey}
        />
        </ViewChunk>
      );
    }
    if (route.kind === "agents") {
      const agentsSection = route.section;
      const agentTabs = (
        <SectionTabs
          ariaLabel="Agent workspace sections"
          tabs={[
            { key: "agents", label: "Agents" },
            { key: "automations", label: "Automations" },
          ]}
          active={agentsSection}
          onSelect={(key) => navigate({ kind: "agents", section: key as "agents" | "automations" })}
        />
      );
      return (
        <div className="console-page agent-workspace-shell">
          <div className="console-section-controls">{agentTabs}</div>
          {agentsSection === "automations" ? (
          <ViewChunk label="Automations">
          <AutomationsConsole
            data={effectiveData}
            actorUserId={data.me.id}
            onDataChange={setData}
            onOpenThread={(threadId) => navigate({ kind: "chat", threadId })}
            onOpenDraft={(draftId) => navigate({ kind: "drafts", draftId })}
            openAutomationId={route.itemId}
          />
          </ViewChunk>
          ) : (
        <ViewChunk label="Agents">
        <AgentWorkspaceConsole
          data={effectiveData}
          onDataChange={setData}
          onUseInChat={(modelId) => {
            chat.setModel(modelId);
            setRequestedAgentId(modelId);
            navigate(DEFAULT_ROUTE);
          }}
          openAgentId={route.itemId}
          onOpenAutomations={(id) => navigate({ kind: "agents", section: "automations", itemId: id })}
        />
        </ViewChunk>
          )}
        </div>
      );
    }
    if (route.kind === "review") {
      return (
        <ViewChunk label="Review">
          <ReviewConsole
            data={effectiveData}
            reviewId={route.reviewId}
            onOpenReview={(reviewId) => navigate({ kind: "review", reviewId: reviewId ?? undefined })}
            onDataChange={setData}
          />
        </ViewChunk>
      );
    }
    const libraryTab = route.kind === "library" ? route.section : "knowledge";
    return (
      <ViewChunk label="The library">
      <LibraryConsole
        data={effectiveData}
        view={libraryTab}
        onDataChange={setData}
        openKnowledgeId={route.kind === "library" ? route.itemId : undefined}
        onOpenKnowledgeChange={(configId) => navigate({ kind: "library", section: "knowledge", itemId: configId ?? undefined })}
        sectionTabs={
          <SectionTabs
            ariaLabel="Library sections"
            tabs={[
              { key: "knowledge", label: "Knowledge" },
              { key: "tools", label: "Tools" },
            ]}
            active={libraryTab}
            onSelect={(key) => navigate({ kind: "library", section: key as "knowledge" | "tools" })}
          />
        }
      />
      </ViewChunk>
    );
  }, [
    adminApi,
    connectorActions,
    effectiveData,
    platformActions,
    route,
    navigate,
    chat,
    chatBrandName,
    chatBrandDisplayName,
    handleTransferToDraft,
    handleSendToDrafts,
    openAdminDocumentation,
    openHelpDrawer,
    adminDocumentationRequestKey,
    ownerDocumentationRequestKey,
    requestedAgentId,
    data.me.id,
  ]);

  if (!sessionUserId && pendingPasswordChange) {
    return (
      <ForcedPasswordScreen
        displayName={pendingPasswordChange.result.user.display_name}
        onSubmit={completeForcedPasswordChange}
        onCancel={cancelForcedPasswordChange}
      />
    );
  }

  if (!sessionUserId) {
    return (
      <AuthScreen
        authOptions={authOptions}
        tenantName={authBrandName}
        tenantBrand={authBrand}
        isLoading={authLoading && !authOptions}
        isSubmitting={authLoading && Boolean(authOptions)}
        error={authError ?? signOutNotice}
        onRetry={() => setAuthOptionsAttempt((attempt) => attempt + 1)}
        onSubmit={(payload) => void handleAuthLogin(payload)}
        onLocalLogin={(payload) => {
          if (payload) void handleAuthLogin(payload);
        }}
        onBootstrapOwner={(payload) => void handleBootstrapOwner(payload)}
      />
    );
  }

  if (!sessionHydrated) {
    /* A stored session exists but its real bootstrap data has not arrived, so
     * `data` still holds the bundled sample workspace. Rendering the shell now
     * would flash its placeholder account ("Alex Morgan") in place of the real
     * signed-in identity, so hold on a neutral branded screen instead. */
    if (!bootstrapError) {
      return <SessionRestoreScreen />;
    }
    if (!demoFallbackEnabled()) {
      return (
        <>
          {signOutQuestion}
          <SessionRestoreScreen
            error={bootstrapError}
            onRetry={() => {
              setBootstrapError(null);
              setBootstrapAttempt((attempt) => attempt + 1);
            }}
            onSignOut={() => void sendAndSignOut()}
          />
        </>
      );
    }
    /* Dev and demo builds fall through to the sample-data preview; the
     * offline banner below labels it honestly as a local preview. */
  }

  return (
    <AppShell
      data={effectiveData}
      actualRole={data.me.role}
      viewAsRole={viewAsRole}
      onViewAsRoleChange={setViewAsRole}
      currentView={view}
      onViewChange={handleViewChange}
      onNavigate={navigateTo}
      openHelpRequestKey={helpDrawerRequestKey}
      darkMode={darkMode}
      onToggleDarkMode={handleToggleDarkMode}
      themeSchedule={schedule}
      onSaveThemeSchedule={saveSchedule}
      pwaInstallTarget={mobileInstallTarget}
      onOpenPwaInstall={openPwaInstallPrompt}
      threads={chat.threads}
      activeChatId={chat.activeId}
      onOpenChat={openChat}
      onNewChat={startNewChat}
      onOpenDraft={handleOpenDraftFromSearch}
      unsyncedWork={chat}
      onTogglePin={chat.togglePin}
      onArchiveThread={chat.archiveThread}
      onRestoreThread={chat.restoreThread}
      onDeleteThread={chat.deleteThread}
      onMoveThreadToFolder={chat.moveThreadToFolder}
      onMarkThreadRead={chat.markThreadRead}
      onSignOut={handleSignOut}
      onRequestSignOut={requestSignOut}
      onProfileUpdate={handleAccountProfileUpdate}
      onPasswordUpdate={handleAccountPasswordUpdate}
      onApiKeyLoad={handleAccountApiKeyLoad}
      onApiKeyCreate={handleAccountApiKeyCreate}
      onApiKeyRevoke={handleAccountApiKeyRevoke}
      onSubmitIssueReport={(payload) => submitIssueReport(data.me.id, payload)}
      myReportsApi={myReportsApi}
      memoryApi={memoryApi}
    >
      {loading && (
        <div className="sr-status">Syncing {chatBrandName} controls...</div>
      )}
      <SessionGuard userId={sessionUserId} onSignIn={() => requestWorkspaceNavigation("sign in again", returnToSignIn, { sessionEnded: true })} />
      {bootstrapError && (
        <div className="offline-banner" role="status">
          {bootstrapError} Local configuration preview is visible; changes made
          here are session-only.
        </div>
      )}
      {signOutQuestion}
      {chatBeingOpened && (
        <div className="app-notice" role="status"><span>Opening the chat…</span></div>
      )}
      {appNotice && (
        <div className={`app-notice app-notice-${appNotice.tone}`} role="status">
          <span>{appNotice.message}</span>
          <button
            type="button"
            aria-label="Dismiss notification"
            data-tooltip="Hide this notification message from the screen"
            onClick={() => setAppNotice(null)}
          >
            ×
          </button>
        </div>
      )}
      {pwaInstallPlatform && (
        <PwaInstallPrompt
          platform={pwaInstallPlatform}
          brandName={chatBrandName}
          brandIconSources={chatBrandIconSources}
          onDismiss={dismissPwaInstallPrompt}
        />
      )}
      {sessionHydrated && !viewAsRole && firstRunGuideRequest?.userId === data.me.id && !data.me.first_run_guide_seen_at && (
        <FirstRunWelcome
          data={data}
          onDismiss={acknowledgeFirstRun}
          onNavigate={(next) => {
            acknowledgeFirstRun();
            // The welcome action carries its destination section.
            navigateTo(next);
          }}
          onOpenModelCatalog={() => {
            acknowledgeFirstRun();
            setModelAccessExplainerOpen(true);
          }}
          onGuide={() => {
            acknowledgeFirstRun();
            if (data.me.role === "PLATFORM_OWNER") {
              navigateTo({ kind: "platform", section: "org-settings" });
              setOwnerDocumentationRequestKey((key) => key + 1);
            } else if (data.me.role === "TENANT_ADMIN") {
              navigateTo({ kind: "admin", section: "users" });
              setAdminDocumentationRequestKey((key) => key + 1);
            } else {
              setHelpDrawerRequestKey((key) => key + 1);
            }
          }}
        />
      )}
      {sessionHydrated && sessionUserId && !viewAsRole && (
        <GitHubStarPrompt
          userId={data.me.id}
          brandName={chatBrandName}
          held={firstRunGuideRequest !== null || Boolean(pwaInstallPlatform)}
        />
      )}
      {content}
      {draftSlots.map((slot) => (
        <ViewChunk key={slot.key} label="Drafts">
        <KeptDraftWorkspace
          slot={slot}
          parked={slot.key !== draftOnScreen?.key}
          data={effectiveData}
          brandName={chatBrandName}
          initialDraft={draftImport}
          onInitialDraftOpened={clearDraftImport}
          initialRequest={draftHandoff}
          onInitialRequestStarted={clearDraftHandoff}
          actorUserId={effectiveData.me.id}
          onCloseDraft={closeDraft}
          onNavigationGuardChange={registerDraftNavigationGuard}
          onWorkingChange={setDraftWorking}
          onShowingDraftChange={setDraftShowing}
        />
        </ViewChunk>
      ))}
      {modelAccessExplainerOpen && sessionHydrated && (
        <ModelAccessExplainer
          userId={effectiveData.me.id}
          viewerRole={effectiveData.me.role}
          onClose={() => setModelAccessExplainerOpen(false)}
        />
      )}
    </AppShell>
  );
}

/** Segmented switch shown in a console header when one rail destination
 * hosts multiple sections (Library: Knowledge/Tools; Agents: Agents/Automations). */
function SectionTabs({
  tabs,
  active,
  onSelect,
  ariaLabel,
}: {
  tabs: { key: string; label: string }[];
  active: string;
  onSelect: (key: string) => void;
  ariaLabel: string;
}) {
  const dragStart = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const activeIndex = Math.max(0, tabs.findIndex(tab => tab.key === active));
  return (
    <div className="section-switch" role="group" aria-label={ariaLabel}
      data-active-index={activeIndex}
      onPointerDown={event => {
        if (event.button !== 0) return;
        dragStart.current = event.clientX;
        suppressClick.current = false;
        // Capture on the pressed button so a normal click keeps its target,
        // while a drag can finish beyond the edge of the track.
        const button = event.target instanceof Element ? event.target.closest("button") : null;
        button?.setPointerCapture?.(event.pointerId);
      }}
      onPointerUp={event => {
        const start = dragStart.current;
        dragStart.current = null;
        if (start !== null && Math.abs(event.clientX - start) > 24) {
          suppressClick.current = true;
          onSelect(tabs[event.clientX > start ? tabs.length - 1 : 0].key);
        }
      }}
      onPointerCancel={() => { dragStart.current = null; }}
      onKeyDown={event => {
        const index = event.key === "ArrowRight" || event.key === "End" ? tabs.length - 1
          : event.key === "ArrowLeft" || event.key === "Home" ? 0 : null;
        if (index === null) return;
        event.preventDefault();
        onSelect(tabs[index].key);
        event.currentTarget.querySelectorAll("button")[index]?.focus();
      }}>
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          aria-pressed={active === tab.key}
          className={`section-switch-tab${active === tab.key ? " is-active" : ""}`}
          data-tooltip={`Switch to the ${tab.label} section`}
          onClick={() => {
            if (suppressClick.current) { suppressClick.current = false; return; }
            onSelect(tab.key);
          }}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

function previewRolesFor(role: Role): Role[] {
  if (role === "PLATFORM_OWNER")
    return ["PLATFORM_OWNER", "TENANT_ADMIN", "USER"];
  if (role === "TENANT_ADMIN") return ["TENANT_ADMIN", "USER"];
  return [role];
}

function transferredDraftTitle(threadTitle: string, content: string) {
  const plainText = markdownToPlainText(content);
  const firstLine = plainText
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .find(Boolean);
  const base =
    threadTitle && threadTitle !== "New chat"
      ? threadTitle
      : firstLine ?? "Transferred Chat Draft";
  const cleaned = base.replace(/\s+/g, " ").trim() || "Transferred Chat Draft";
  return cleaned.length > 80 ? `${cleaned.slice(0, 77).trimEnd()}...` : cleaned;
}

function dataForRolePreview(data: BootstrapData, role: Role): BootstrapData {
  if (role === data.me.role) return data;

  // Platform owners hold no tenant group memberships, so previewing a tenant
  // role simulates a fully granted tenant member: grant-based model, knowledge,
  // and tool access stays visible instead of collapsing to an ungranted account.
  const previewGroupIds =
    data.me.group_ids.length > 0
      ? data.me.group_ids
      : data.groups.map((group) => group.id);

  return {
    ...data,
    me: { ...data.me, role, group_ids: previewGroupIds },
    // Tenant-scoped user lists never include platform owners (see README).
    visibleUsers:
      role === "TENANT_ADMIN" || role === "PLATFORM_OWNER"
        ? data.users.filter((user) => user.role !== "PLATFORM_OWNER")
        : [],
    providerKeys: role === "PLATFORM_OWNER" ? data.providerKeys : [],
  };
}

function replaceBootstrapUser(data: BootstrapData, updatedUser: User): BootstrapData {
  const replaceUser = (user: User) => (user.id === updatedUser.id ? updatedUser : user);
  return {
    ...data,
    me: data.me.id === updatedUser.id ? updatedUser : data.me,
    users: data.users.map(replaceUser),
    visibleUsers: data.visibleUsers.map(replaceUser),
  };
}

function readInitialSessionUserId() {
  try {
    // An SSO redirect return (#sso_session=...) owns session setup; skip restores.
    if (window.location.hash.startsWith("#sso_")) return null;
    const params = new URLSearchParams(window.location.search);
    const persona = params.get("persona");
    if (persona) return resolvePersonaAlias(persona);
    const savedPersona = window.localStorage.getItem(SESSION_STORAGE_KEY);
    return savedPersona ? resolvePersonaAlias(savedPersona) : null;
  } catch {
    return null;
  }
}

/** Read and consume the ?connector_oauth=success|error query left by the Google Drive OAuth callback. */
function consumeConnectorOAuthReturn(): { success: boolean; message: string } | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const outcome = params.get("connector_oauth");
    if (!outcome) return null;
    const message = params.get("message") ?? "";
    params.delete("connector_oauth");
    params.delete("message");
    const query = params.toString();
    window.history.replaceState(
      {},
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
    );
    return {
      success: outcome === "success",
      message:
        outcome === "success"
          ? "Google Drive is connected. A refresh token is stored server-side; run Test connection on the connector to verify access."
          : message || "The Google Drive OAuth flow did not complete.",
    };
  } catch {
    return null;
  }
}

/** Read and consume the #sso_session / #sso_error / #sso_mfa fragment left by
 * the OIDC callback. The fragment is stripped from the URL immediately so the
 * session token or pre-session MFA challenge token never lingers in history. */
function consumeSsoReturnFragment(): { token?: string; error?: string; mfaChallengeToken?: string } | null {
  try {
    const hash = window.location.hash;
    if (!hash.startsWith("#sso_")) return null;
    const params = new URLSearchParams(hash.slice(1));
    const token = params.get("sso_session") ?? undefined;
    const error = params.get("sso_error") ?? undefined;
    const mfaChallengeToken = params.get("sso_mfa") ?? undefined;
    window.history.replaceState({}, "", `${window.location.pathname}${window.location.search}`);
    if (!token && !error && !mfaChallengeToken) return null;
    return { token, error, mfaChallengeToken };
  } catch {
    return null;
  }
}

function resolvePersonaAlias(persona: string) {
  return PERSONA_ALIASES[persona] ?? persona;
}

function persistSessionUserId(userId: string) {
  try {
    window.localStorage.setItem(SESSION_STORAGE_KEY, userId);
  } catch {
    // Session persistence is a convenience; the active React session still owns access.
  }
}

function clearSessionUserId() {
  try {
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage failures on sign out.
  }
}

function readBooleanPreference(storageKey: string, fallback: boolean) {
  try {
    const savedValue = window.localStorage.getItem(storageKey);
    if (savedValue === "true") return true;
    if (savedValue === "false") return false;
  } catch {
    // Keep the default when localStorage is unavailable.
  }
  return fallback;
}

function persistBooleanPreference(storageKey: string, value: boolean) {
  try {
    window.localStorage.setItem(storageKey, value ? "true" : "false");
  } catch {
    // Theme persistence is a convenience layer; the active React state still updates.
  }
}

function clearPersonaQueryParam() {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("persona")) return;
    url.searchParams.delete("persona");
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // Session recovery can still continue without URL mutation.
  }
}

function isInactiveSessionError(error: unknown) {
  return error instanceof ChatRequestError && error.status === 401;
}

function modelPatchToUpdateRequest(
  patch: Partial<ModelConfig>,
): PlatformModelUpdateRequest {
  return {
    provider_id: patch.provider_id,
    name: patch.name,
    upstream_model_id: patch.upstream_model_id,
    system_prompt: patch.system_prompt,
    meta_prompt: patch.meta_prompt ?? patch.system_prompt,
    knowledge_config_ids:
      patch.knowledge_base_ids ?? patch.knowledge_config_ids,
    tool_config_ids: patch.tool_ids ?? patch.tool_config_ids,
    platform_enabled: patch.platform_enabled,
    tenant_restricted: patch.tenant_restricted,
    group_ids: patch.group_ids,
    notes: patch.notes,
    is_custom: patch.is_custom,
    created_by: patch.created_by,
    context_window: patch.context_window,
    visibility: patch.visibility,
    agentic_companion: patch.agentic_companion,
    prompt_template_ids: patch.prompt_template_ids,
    skill_file_ids: patch.skill_file_ids,
  };
}
