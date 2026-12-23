// Signal cards shared by the owner and admin audit dashboards. Each builder
// takes records the console already loaded, so a card never claims more than
// the current snapshot shows.
import type { AgentRun, AuditEvent, Automation, Provider, ProviderKey, SecurityAlert, User } from "../lib/types";
import { describeLastActive, hasSignedIn } from "../lib/lastActive";
import type { AuditSummaryItem } from "./AuditSummaryCard";
import { eventSeverity, isAfterHours, isGovernanceChange } from "./AuditInsights";

type Format = (value: string) => string;

/** Page sizes the consoles load audit data with. Audit Insights charts trends
 * across days, so events use the API maximum rather than its 200 default. */
export const AUDIT_EVENT_PAGE_SIZE = 1000;
export const AUDIT_ALERT_PAGE_SIZE = 150;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const KEY_EXPIRY_WINDOW_DAYS = 30;
const CREDENTIAL_ACTIONS = new Set([
  "auth.mfa_enabled",
  "auth.mfa_disabled",
  "auth.mfa_recovery_codes_regenerated",
  "auth.password_updated",
  "auth.api_key_created",
  "auth.api_key_rotated",
  "auth.api_key_revoked",
  "admin.password_reset",
  "admin.user_mfa_reset",
  "admin.user_sessions_revoked",
]);

function describeEvent(event: AuditEvent, format: Format) {
  return `${event.actor_name || event.actor_id} · ${event.target_name || event.target || "No target"} · ${format(event.created_at)}${event.detail ? ` · ${event.detail}` : ""}`;
}

function eventRow(event: AuditEvent, format: Format) {
  return { label: event.action_type || event.action, detail: describeEvent(event, format) };
}

export function formatElapsed(ms: number) {
  if (ms < HOUR_MS) return `${Math.max(1, Math.round(ms / 60_000))}m`;
  if (ms < 2 * DAY_MS) return `${(ms / HOUR_MS).toFixed(ms < 10 * HOUR_MS ? 1 : 0)}h`;
  return `${Math.round(ms / DAY_MS)}d`;
}

export function warningEventsSignal(events: AuditEvent[], format: Format): AuditSummaryItem {
  const records = events.filter((event) => eventSeverity(event) === "warning");
  return {
    group: "security",
    label: "Warning events",
    value: String(records.length),
    detail: "warning events in loaded history",
    issue: false,
    description:
      "Notable workspace events in the loaded audit history, including deletions, failed syncs, settings changes, account deactivations, and API key updates.",
    sections: [
      {
        label: "Warning audit events",
        emptyText: "No warning events found.",
        items: records.map((event) => eventRow(event, format)),
      },
    ],
  };
}

export function alertResponseSignal(alerts: SecurityAlert[], users: User[], format: Format): AuditSummaryItem {
  const now = Date.now();
  const names = new Map(users.map((user) => [user.id, user.display_name || user.email]));
  const acknowledged = alerts
    .filter((alert) => alert.acknowledged && alert.acknowledged_at)
    .map((alert) => ({ alert, elapsed: Date.parse(alert.acknowledged_at!) - Date.parse(alert.created_at) }))
    .filter((row) => Number.isFinite(row.elapsed) && row.elapsed >= 0)
    .sort((a, b) => a.elapsed - b.elapsed);
  const median = acknowledged.length ? acknowledged[Math.floor((acknowledged.length - 1) / 2)].elapsed : null;
  const staleOpen = alerts
    .filter((alert) => !alert.acknowledged)
    .map((alert) => ({ alert, age: now - Date.parse(alert.created_at) }))
    .filter((row) => Number.isFinite(row.age) && row.age > DAY_MS)
    .sort((a, b) => b.age - a.age);
  return {
    group: "security",
    label: "Alert response",
    value: median === null ? "—" : formatElapsed(median),
    detail: median === null ? "no alerts acknowledged yet" : "median time to acknowledge",
    issue: staleOpen.length > 0,
    description:
      "How quickly security alerts are reviewed. Alerts left open for more than 24 hours are highlighted so nothing gets missed.",
    sections: [
      {
        label: "Open longer than 24 hours",
        emptyText: "No open alerts are older than 24 hours.",
        items: staleOpen.map(({ alert, age }) => ({
          label: alert.rule_label,
          detail: `${alert.user_name || alert.user_id} · open ${formatElapsed(age)} · raised ${format(alert.created_at)}`,
        })),
      },
      {
        label: "Acknowledged alerts",
        emptyText: "No alerts have been acknowledged yet.",
        items: acknowledged.map(({ alert, elapsed }) => ({
          label: alert.rule_label,
          detail: `${alert.user_name || alert.user_id} · acknowledged by ${
            (alert.acknowledged_by && names.get(alert.acknowledged_by)) || alert.acknowledged_by || "unknown reviewer"
          } after ${formatElapsed(elapsed)}`,
        })),
      },
    ],
  };
}

export function afterHoursSignal(events: AuditEvent[], format: Format): AuditSummaryItem {
  const records = events.filter((event) => isGovernanceChange(event) && isAfterHours(event.created_at));
  const critical = records.filter((event) => eventSeverity(event) === "critical");
  return {
    group: "security",
    label: "After-hours changes",
    value: String(records.length),
    detail: "changes outside 7 AM–7 PM or on weekends",
    issue: critical.length > 0,
    description:
      "Settings, access, and security changes made outside 7 AM–7 PM or on weekends (in your local time). Regular chat, sign-ins, and knowledge lookups are excluded.",
    sections: [
      {
        label: "Critical after-hours changes",
        emptyText: "No critical changes were made after hours.",
        items: critical.map((event) => eventRow(event, format)),
      },
      {
        label: "Other after-hours changes",
        emptyText: "No other changes were made after hours.",
        items: records.filter((event) => eventSeverity(event) !== "critical").map((event) => eventRow(event, format)),
      },
    ],
  };
}

export function failedOperationsSignal(events: AuditEvent[], format: Format): AuditSummaryItem {
  const records = events.filter((event) => /(^|[._])failed$/.test(event.action));
  return {
    group: "security",
    label: "Failed operations",
    value: String(records.length),
    detail: "failed syncs, tests, and runs",
    issue: records.length > 0,
    description:
      "Recent operations that didn't succeed, such as provider syncs, connection tests, test emails, and automation runs.",
    sections: [
      {
        label: "Failed operations",
        emptyText: "No failed operations found.",
        items: records.map((event) => eventRow(event, format)),
      },
    ],
  };
}

export function roleChangesSignal(events: AuditEvent[], format: Format, formatRole: Format): AuditSummaryItem {
  const records = events.filter((event) => {
    const changed = event.metadata?.changed;
    return event.action === "admin.user_updated" && Array.isArray(changed) && changed.includes("role");
  });
  return {
    group: "identity",
    label: "Role changes",
    value: String(records.length),
    detail: "role changes in loaded history",
    issue: false,
    description:
      "Recent changes to people's roles. Because higher roles grant broader access, verify that each change was expected.",
    sections: [
      {
        label: "Role changes",
        emptyText: "No role changes found.",
        items: records.map((event) => {
          const role = typeof event.metadata?.role === "string" ? formatRole(event.metadata.role) : "";
          return {
            label: event.target_name || event.target || "Unknown user",
            detail: `${role ? `now ${role} · ` : ""}changed by ${event.actor_name || event.actor_id} · ${format(event.created_at)}`,
          };
        }),
      },
    ],
  };
}

export function credentialChangesSignal(events: AuditEvent[], format: Format): AuditSummaryItem {
  const records = events.filter((event) => CREDENTIAL_ACTIONS.has(event.action));
  const mfaRemoved = records.filter((event) => event.action === "auth.mfa_disabled" || event.action === "admin.user_mfa_reset");
  return {
    group: "identity",
    label: "Credential changes",
    value: String(records.length),
    detail: "MFA, password, session, and API key events",
    issue: mfaRemoved.length > 0,
    description:
      "Account security changes, including MFA setup or removal, password updates, signed-out sessions, and personal API keys. Removing MFA is highlighted for review.",
    sections: [
      {
        label: "MFA removed or reset",
        emptyText: "No accounts removed or reset MFA.",
        items: mfaRemoved.map((event) => eventRow(event, format)),
      },
      {
        label: "Other credential events",
        emptyText: "No other credential changes found.",
        items: records.filter((event) => !mfaRemoved.includes(event)).map((event) => eventRow(event, format)),
      },
    ],
  };
}

export function accessRequestsSignal(users: User[], format: Format): AuditSummaryItem {
  const records = users.filter((user) => user.access_request_status === "pending" && !user.active);
  return {
    group: "identity",
    label: "Access requests",
    value: String(records.length),
    detail: "sign-up requests awaiting review",
    issue: records.length > 0,
    description: "People who requested an account from the sign-in page and are waiting for an admin to review their request.",
    sections: [
      {
        label: "Pending access requests",
        emptyText: "No access requests are waiting for review.",
        items: records.map((user) => ({
          label: user.display_name || user.email,
          detail: `${user.email}${user.access_requested_at ? ` · requested ${format(user.access_requested_at)}` : ""}`,
        })),
      },
    ],
  };
}

export function passwordAdminsSignal(users: User[], requireSsoForAdmins: boolean): AuditSummaryItem {
  const active = users.filter((user) => user.active && user.auth_method === "local");
  const admins = active.filter((user) => user.role === "TENANT_ADMIN");
  const owners = active.filter((user) => user.role === "PLATFORM_OWNER");
  return {
    group: "identity",
    label: "Password-only admins",
    value: String(admins.length),
    detail: "tenant admins not using SSO",
    issue: requireSsoForAdmins && admins.length > 0,
    description: `Active admins who sign in with a password instead of single sign-on. The "Require SSO for admins" policy is currently ${
      requireSsoForAdmins ? "on, so these accounts need to be switched to SSO" : "off"
    }.`,
    sections: [
      {
        label: "Tenant admins on password sign-in",
        emptyText: "All active tenant admins sign in through SSO.",
        items: admins.map((user) => ({ label: user.display_name || user.email, detail: `${user.email} · last active: ${describeLastActive(user.last_active)}` })),
      },
      ...(owners.length
        ? [
            {
              label: "Platform owners on password sign-in",
              emptyText: "",
              items: owners.map((user) => ({ label: user.display_name || user.email, detail: `${user.email} · last active: ${describeLastActive(user.last_active)}` })),
            },
          ]
        : []),
    ],
  };
}

export function neverSignedInSignal(users: User[], formatRole: Format): AuditSummaryItem {
  const records = users.filter(
    (user) => user.active && !hasSignedIn(user.last_active),
  );
  return {
    group: "identity",
    label: "Never signed in",
    value: String(records.length),
    detail: "active accounts with no sign-in",
    issue: false,
    description:
      "Active accounts that have never signed in. Consider deactivating accounts that are no longer needed.",
    sections: [
      {
        label: "Active accounts without a sign-in",
        emptyText: "Every active account has signed in at least once.",
        items: records.map((user) => ({
          label: user.display_name || user.email,
          detail: `${user.email} · ${formatRole(user.role)} · ${user.auth_method || "sign-in method not recorded"} · ${describeLastActive(user.last_active)}`,
        })),
      },
    ],
  };
}

export function expiringKeysSignal(keys: ProviderKey[]): AuditSummaryItem {
  const now = Date.now();
  const records = keys
    .map((key) => {
      const normalized = key.expires.trim().toLowerCase();
      if (!normalized || normalized === "not set" || normalized === "never") return null;
      const parsed = Date.parse(key.expires);
      if (Number.isNaN(parsed)) return null;
      const expiresAt = new Date(parsed);
      expiresAt.setHours(23, 59, 59, 999);
      const remaining = expiresAt.getTime() - now;
      return remaining >= 0 && remaining <= KEY_EXPIRY_WINDOW_DAYS * DAY_MS ? { key, remaining } : null;
    })
    .filter((row): row is { key: ProviderKey; remaining: number } => row !== null)
    .sort((a, b) => a.remaining - b.remaining);
  return {
    group: "providers",
    label: "Keys expiring soon",
    value: String(records.length),
    detail: `provider keys expiring within ${KEY_EXPIRY_WINDOW_DAYS} days`,
    issue: records.length > 0,
    description:
      "Provider API keys set to expire within the next 30 days, so you can replace them before chat is interrupted. Secret values are never shown here.",
    sections: [
      {
        label: "Keys expiring within 30 days",
        emptyText: `No provider API keys expire in the next ${KEY_EXPIRY_WINDOW_DAYS} days.`,
        items: records.map(({ key, remaining }) => ({
          label: key.name,
          detail: `${key.provider_name} · ${key.environment} · expires ${key.expires} (${formatElapsed(remaining)} left) · ${key.masked_value}`,
        })),
      },
    ],
  };
}

export function failedValidationsSignal(providers: Provider[], format: Format): AuditSummaryItem {
  const records = providers.filter(
    (provider) => provider.last_validation_status === "failed" || provider.last_validation_status === "auth_failed",
  );
  return {
    group: "providers",
    label: "Failed provider checks",
    value: String(records.length),
    detail: "providers failing connection check",
    issue: records.length > 0,
    description: "AI providers whose latest connection test failed, including rejected or expired API keys.",
    sections: [
      {
        label: "Providers failing connection check",
        emptyText: "All tested providers passed their latest connection check.",
        items: records.map((provider) => ({
          label: provider.name,
          detail: `${provider.kind} · ${provider.last_validation_status === "auth_failed" ? "authentication failed" : "connection test failed"}${
            provider.last_validated_at ? ` · tested ${format(provider.last_validated_at)}` : ""
          }${provider.last_validation_model_id ? ` · ${provider.last_validation_model_id}` : ""}`,
        })),
      },
    ],
  };
}

export function pendingApprovalsSignal(agentRuns: AgentRun[], format: Format, group = "operations"): AuditSummaryItem {
  const records = agentRuns.flatMap((run) =>
    run.approvals.filter((approval) => approval.status === "Pending").map((approval) => ({ run, approval })),
  );
  return {
    group,
    label: "Approvals",
    value: String(records.length),
    detail: "agent actions awaiting review",
    issue: records.length > 0,
    description: "Agent actions waiting for someone to approve them before continuing.",
    sections: [
      {
        label: "Pending approvals",
        emptyText: "No agent actions are currently waiting for approval.",
        items: records.map(({ run, approval }) => ({
          label: approval.title,
          detail: `${run.name} · requested by ${approval.requested_by} · ${format(approval.requested_at)}`,
        })),
      },
    ],
  };
}

export function automationFailuresSignal(automations: Automation[], format: Format, group = "operations"): AuditSummaryItem {
  const records = automations.filter((automation) => (automation.last_run_status || "").toLowerCase() === "failed");
  return {
    group,
    label: "Automation failures",
    value: String(records.length),
    detail: "automations whose last run failed",
    issue: records.length > 0,
    description: "Automations whose most recent run didn't complete, along with the error details when available.",
    sections: [
      {
        label: "Failing automations",
        emptyText: "No automations failed on their latest run.",
        items: records.map((automation) => {
          const lastRun = automation.run_history?.find((run) => run.at === automation.last_run_at);
          return {
            label: automation.name,
            detail: [
              automation.enabled ? "enabled" : "paused",
              automation.last_run_at ? `failed ${format(automation.last_run_at)}` : "",
              automation.consecutive_failures ? `${automation.consecutive_failures} consecutive failure${automation.consecutive_failures === 1 ? "" : "s"}` : "",
              lastRun?.detail ?? "",
            ]
              .filter(Boolean)
              .join(" · "),
          };
        }),
      },
    ],
  };
}
