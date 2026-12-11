"""In-process background scheduler for automations and Elastic delivery.

Runs as an asyncio task inside the API process: runtime state is a
single-process, file-backed store, so a separate worker container cannot
safely share it. Every pass fires due automation schedules through the same
execution path as the "Run now" route, delivers each scheduled run's output
into a chat thread owned by the automation's creator, and exports audit
events, usage, chats, documents, and users to Elastic when configured.

Schedule times are wall-clock times in each automation's time zone (UTC when
none is set); the math lives in app/core/automation_schedule.py.
"""

from __future__ import annotations

import asyncio
import logging
import time
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException

from app.core import automation_schedule, clock, mailer
from app.core.automation_runner import (
    deliver_run_output,
    execute_chain,
    persist_automation_fields,
    record_run_failure,
    record_run_skipped,
    record_run_success,
)
from app.core.config import Settings, get_settings
from app.core.elastic_export import run_elastic_export
from app.core.search_index import search_index_pass
from app.core.support_hub import support_hub_pass
from app.core.support_upstream import support_upstream_pass
from app.core.model_gateway import ModelGatewayError, get_model_gateway_client
from app.core.platform_updates import reconcile_updater_outcome, refresh_platform_update_check
from app.models.schemas import Automation, PlatformSettings, User
from app.repositories.application_state import ApplicationStateRepository
from app.repositories.deps import get_usage_budget_orchestrator
from app.repositories.seed import SeedStore

logger = logging.getLogger("aperture.scheduler")

ALERT_DELIVERY_BATCH_LIMIT = 50
# Minutes to wait after failed attempt 1, 2, 3, 4 before the next try, so a
# short SMTP outage (about 50 minutes in total) does not exhaust the retries.
ALERT_RETRY_BACKOFF_MINUTES = (1, 5, 15, 30)
REVOKED_SESSION_PURGE_BATCH_LIMIT = 500
MFA_STATE_PURGE_BATCH_LIMIT = 500
RETENTION_PURGE_BATCH_LIMIT = 500
MAX_DELIVERY_ATTEMPTS = 5
NOT_CONFIGURED_DETAIL = (
    "Email delivery is not configured. This alert stays logged in-app; a platform "
    "owner can configure SMTP in the Platform console → Alerts tab."
)

WEEKDAY_INDEX = automation_schedule.WEEKDAY_INDEX


def _parse_iso(value: str | None) -> datetime | None:
    return automation_schedule.parse_instant(value, UTC)


def is_due(automation: Automation, now: datetime) -> bool:
    """Whether an enabled automation's trigger has a fire pending at `now`.

    Fires at most once per occurrence: `last_scheduled_fire_at` is the marker,
    so restarts and long passes never double-fire, and missed occurrences
    collapse into a single catch-up run rather than a storm.
    """
    if not automation.enabled or not automation.steps:
        return False
    last_fire = _parse_iso(automation.last_scheduled_fire_at)
    edited = _parse_iso(automation.updated_at) or _parse_iso(automation.created_at)
    baseline = max((stamp for stamp in (edited, last_fire) if stamp is not None), default=None)
    return automation_schedule.is_due(
        automation_schedule.Schedule.of(automation),
        now,
        last_fire=last_fire,
        baseline=baseline,
    )


def _claim_fire(current: Automation, now: datetime) -> dict[str, object] | None:
    # Re-evaluate the winning record on every snapshot retry. Someone may
    # have paused, rescheduled, or already claimed this occurrence.
    if not is_due(current, now):
        return None
    fields: dict[str, object] = {"last_scheduled_fire_at": now.isoformat()}
    if current.trigger_type == "once":
        fields["enabled"] = False
    return fields


def run_scheduled_automation(store: SeedStore, automation: Automation) -> None:
    """Fire one due automation with the creator as the acting identity."""
    # Stamp the fire before executing so a crash mid-run cannot double-fire.
    now = clock.now()
    stamped = persist_automation_fields(store, automation.id, lambda current: _claim_fire(current, now))
    if stamped is None:
        return
    automation = stamped

    creator = store.users.get(automation.created_by or "")
    if creator is None or not creator.active:
        record_run_skipped(store, automation, "creator is inactive or missing")
        if creator is not None:
            store.record_audit(
                creator,
                "automation.run_skipped",
                automation.id,
                {"reason": "creator_inactive", "scheduled": True},
            )
        logger.warning(
            "Skipped scheduled automation %s: creator %r is inactive or missing.",
            automation.id,
            automation.created_by,
        )
        return

    started = time.monotonic()
    try:
        client = get_model_gateway_client()
        transcript, final_output = execute_chain(
            store,
            automation,
            creator,
            client,
            get_usage_budget_orchestrator(),
        )
        thread_id, draft_id = deliver_run_output(
            store, automation, creator, transcript, final_output, scheduled=True
        )
        record_run_success(
            store,
            automation,
            creator,
            scheduled=True,
            duration_ms=int((time.monotonic() - started) * 1000),
            thread_id=thread_id,
            draft_id=draft_id,
        )
    except (HTTPException, ModelGatewayError) as exc:
        detail = str(getattr(exc, "detail", None) or exc)
        _record_scheduled_run_failure_without_masking(
            store, automation, creator, detail, started=started
        )
        logger.warning("Scheduled automation %s failed: %s", automation.id, detail)
        return
    except Exception as exc:  # noqa: BLE001 - persist an honest terminal state
        detail = f"unexpected {type(exc).__name__}"
        _record_scheduled_run_failure_without_masking(
            store, automation, creator, detail, started=started
        )
        logger.exception("Scheduled automation %s failed unexpectedly", automation.id)
        return
    logger.info(
        "Scheduled automation %s ran successfully (%d steps).", automation.id, len(transcript)
    )


def _record_scheduled_run_failure_without_masking(
    store: SeedStore,
    automation: Automation,
    creator: User,
    error: str,
    *,
    started: float | None = None,
) -> None:
    """Best-effort failure bookkeeping that preserves the execution error."""

    duration_ms = int((time.monotonic() - started) * 1000) if started is not None else None
    try:
        record_run_failure(
            store, automation, creator, error, scheduled=True, duration_ms=duration_ms
        )
    except Exception:  # noqa: BLE001 - scheduler must survive persistence failure
        logger.exception(
            "Could not persist failure status for scheduled automation %s",
            automation.id,
        )


def _retry_not_before(store: SeedStore) -> dict[str, datetime]:
    # Process-local on purpose: a restart only makes the next retry earlier.
    retry_map = getattr(store, "_alert_retry_not_before", None)
    if retry_map is None:
        retry_map = {}
        store._alert_retry_not_before = retry_map
    return retry_map


_PROMPT_FLAG_ACTION = "security.prompt_flagged"


def _utc_text(value: datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(UTC).strftime("%Y-%m-%d %H:%M:%S UTC")


def _alert_email(store: SeedStore, notification) -> tuple[str, str]:
    """Subject and plain-text body for one alert notification.

    Only the already-redacted notification fields are used; a prompt flag
    names the detection but never carries the flagged text.
    """

    brand = store.brand_name(notification.tenant_id)
    is_prompt_flag = notification.event_action == _PROMPT_FLAG_ACTION
    headline = notification.event_action
    if is_prompt_flag and notification.summary:
        headline = notification.summary.split(" · ", 1)[0]
    if notification.scope == "tenant":
        tenant = getattr(store, "tenants", {}).get(notification.tenant_id or "")
        scope_line = f"Organization rule ({tenant.name if tenant else notification.tenant_id})"
        console = "Admin console"
    else:
        scope_line = "Platform-wide rule"
        console = "Platform console"
    lines = [
        f"Alert rule: {notification.rule_name}",
        f"Scope: {scope_line}",
        f"What happened: {notification.summary or notification.event_action}",
        f"Event: {notification.event_action} (severity: {notification.event_severity})",
        f"Who: {notification.actor_name or notification.actor_id or 'unknown'}",
        f"When: {_utc_text(notification.created_at)}",
    ]
    if notification.matched_count > 1:
        lines.append(f"Matched events in window: {notification.matched_count}")
    lines.append("")
    if is_prompt_flag:
        lines.append(
            "The flagged text is not included in this email. To review the redacted "
            f"snippet and the conversation, open the {brand} {console} → Audit → "
            "Security Alerts, then acknowledge the alert there."
        )
    else:
        lines.append(
            f"To review the full event, open the {brand} {console} → Audit. "
            "Delivery history for this alert is under Alerts → Alert Deliveries."
        )
    lines.append("")
    lines.append(
        "You received this because you are a recipient of this alert rule. "
        f"Rule recipients are managed in the {console} → Alerts."
    )
    subject = f"[{brand} alert] {notification.rule_name}: {headline}"
    return subject, "\n".join(lines)


def deliver_alert_notifications(store: SeedStore) -> int:
    """Deliver queued alert emails with retry; returns how many were sent.

    Runs on the scheduler thread (blocking SMTP is fine here). Honest status
    transitions only: unconfigured SMTP marks notifications
    ``not_configured`` (terminal — no silent infinite queue), a send failure
    keeps ``queued`` with the real error text and backs off before the next
    try, until MAX_DELIVERY_ATTEMPTS, then ``failed``.
    """

    repository = _application_state_repository(store)
    now = clock.now()
    retry_not_before = _retry_not_before(store)
    queued = [
        notification
        for notification in repository.queued_alert_notifications()
        if retry_not_before.get(notification.id, now) <= now
    ][:ALERT_DELIVERY_BATCH_LIMIT]
    if not queued:
        return 0

    settings = store.email_settings
    if not mailer.email_configured(settings):
        for notification in queued:
            repository.update_alert_notification(
                notification.model_copy(
                    update={
                        "status": "not_configured",
                        "status_detail": NOT_CONFIGURED_DETAIL,
                    }
                )
            )
        return 0

    password = store.configuration_secret("smtp", "primary")
    sent = 0
    for notification in queued:
        notification = notification.model_copy(update={"attempts": notification.attempts + 1})
        subject, body_text = _alert_email(store, notification)
        try:
            mailer.send_email(
                host=settings.host,
                port=settings.port,
                security=settings.security,
                username=settings.username,
                password=password,
                from_address=settings.from_address,
                recipients=notification.recipients,
                subject=subject,
                body_text=body_text,
            )
            retry_not_before.pop(notification.id, None)
            repository.update_alert_notification(
                notification.model_copy(
                    update={
                        "status": "sent",
                        "status_detail": "",
                        "delivered_at": clock.now(),
                    }
                )
            )
            sent += 1
        except mailer.MailerError as exc:
            status = notification.status
            detail = str(exc)
            if notification.attempts >= MAX_DELIVERY_ATTEMPTS:
                status = "failed"
                retry_not_before.pop(notification.id, None)
                logger.warning(
                    "Alert email %s failed permanently after %d attempts: %s",
                    notification.id,
                    notification.attempts,
                    exc,
                )
            else:
                backoff = ALERT_RETRY_BACKOFF_MINUTES[
                    min(notification.attempts, len(ALERT_RETRY_BACKOFF_MINUTES)) - 1
                ]
                retry_not_before[notification.id] = now + timedelta(minutes=backoff)
                detail = (
                    f"{detail} (attempt {notification.attempts} of "
                    f"{MAX_DELIVERY_ATTEMPTS}; retrying in {backoff} min)"
                )
            repository.update_alert_notification(
                notification.model_copy(update={"status": status, "status_detail": detail})
            )
    return sent


def _application_state_repository(store: SeedStore) -> ApplicationStateRepository:
    repository = getattr(store, "application_state_repository", None)
    if not isinstance(repository, ApplicationStateRepository):
        raise RuntimeError("Application SQL state repository is not initialized.")
    return repository


def purge_expired_revoked_sessions(
    store: SeedStore,
    now: datetime,
    *,
    limit: int = REVOKED_SESSION_PURGE_BATCH_LIMIT,
) -> int:
    """Remove at most one bounded batch of expired revocation markers."""
    return _application_state_repository(store).purge_expired_sessions(
        int(now.timestamp()),
        limit=limit,
    )


def purge_expired_mfa_state(
    store: SeedStore,
    now: datetime,
    *,
    limit: int = MFA_STATE_PURGE_BATCH_LIMIT,
) -> int:
    """Remove at most one bounded mixed batch of expired MFA flows."""

    return _application_state_repository(store).purge_expired_mfa_state(
        now,
        limit=limit,
    )


def _active_retention_settings(store: SeedStore) -> PlatformSettings:
    """Read retention policy from SQL on every pass, never from stale cache."""

    repository = getattr(store, "identity_config_repository", None)
    if repository is None:
        raise RuntimeError("Identity/config SQL repository is not initialized.")
    settings = repository.load_active_platform_settings()
    if settings is None:
        raise RuntimeError("Identity/config SQL authority is not active.")
    return settings


def _retention_cutoff(now: datetime, retention_days: int) -> datetime | None:
    if type(retention_days) is not int or retention_days < 0:
        raise ValueError("retention days must be a nonnegative integer")
    if now.tzinfo is None or now.utcoffset() is None:
        raise ValueError("retention time must be timezone-aware")
    if retention_days == 0:
        return None
    return now.astimezone(UTC) - timedelta(days=retention_days)


def purge_retained_audit_history(
    store: SeedStore,
    now: datetime,
    *,
    retention_days: int,
    limit: int = RETENTION_PURGE_BATCH_LIMIT,
) -> int:
    """Delete one bounded audit batch; zero days explicitly disables purge."""

    cutoff = _retention_cutoff(now, retention_days)
    if cutoff is None:
        return 0
    return _application_state_repository(store).purge_audit_before(cutoff, limit=limit)


def purge_retained_usage_history(
    store: SeedStore,
    now: datetime,
    *,
    retention_days: int,
    limit: int = RETENTION_PURGE_BATCH_LIMIT,
) -> int:
    """Delete one bounded usage batch; zero days explicitly disables purge."""

    cutoff = _retention_cutoff(now, retention_days)
    if cutoff is None:
        return 0
    return _application_state_repository(store).purge_usage_before(cutoff, limit=limit)


def scheduler_pass(store: SeedStore, settings: Settings) -> None:
    """One synchronous pass: fire due automations, flush Elastic, send alerts."""
    now = clock.now()
    for automation in list(store.automations.values()):
        try:
            if is_due(automation, now):
                run_scheduled_automation(store, automation)
        except Exception:  # noqa: BLE001 - one bad automation must not stall the rest
            logger.exception("Scheduler failed while processing automation %s", automation.id)
    try:
        run_elastic_export(store, settings)
    except Exception:  # noqa: BLE001
        logger.exception("Elastic export failed")
    try:
        deliver_alert_notifications(store)
    except Exception:  # noqa: BLE001
        logger.exception("Alert email delivery failed")
    try:
        purge_expired_revoked_sessions(store, now)
    except Exception:  # noqa: BLE001
        logger.exception("Expired session revocation purge failed")
    try:
        purge_expired_mfa_state(store, now)
    except Exception:  # noqa: BLE001
        logger.exception("Expired MFA state purge failed")
    try:
        retention = _active_retention_settings(store)
    except Exception:  # noqa: BLE001
        logger.exception("Retention policy refresh failed")
    else:
        try:
            purge_retained_audit_history(
                store,
                now,
                retention_days=retention.audit_retention_days,
            )
        except Exception:  # noqa: BLE001
            logger.exception("Audit retention purge failed")
        try:
            purge_retained_usage_history(
                store,
                now,
                retention_days=retention.usage_retention_days,
            )
        except Exception:  # noqa: BLE001
            logger.exception("Usage retention purge failed")
    try:
        from app.core.retention_governance import retention_pass
        retention_pass(store, now)
    except Exception:  # noqa: BLE001 - failure must stop disposition, not the scheduler
        logger.exception("Chat retention sweep failed")
    # Release checks are cached for hours; this call is a no-op until stale.
    try:
        refresh_platform_update_check(settings)
    except Exception:  # noqa: BLE001
        logger.exception("Platform update check failed")
    try:
        reconcile_updater_outcome(store, settings)
    except Exception:  # noqa: BLE001
        logger.exception("Updater outcome reconciliation failed")
    if settings.search_index_enabled:
        try:
            search_index_pass(store)
        except Exception:  # noqa: BLE001
            logger.exception("Search index maintenance failed")
    # Shared support tickets: send queued ones, refresh stale hub statuses.
    try:
        support_upstream_pass(store, settings)
    except Exception:  # noqa: BLE001
        logger.exception("Support hub sharing failed")
    # Hub side (no-op unless this deployment is the community intake hub).
    try:
        support_hub_pass(store, settings)
    except Exception:  # noqa: BLE001
        logger.exception("Community hub maintenance failed")


async def scheduler_loop() -> None:
    # Late import so the pass always sees the current store singleton (tests
    # clear the lru_cache between cases).
    from app.repositories.deps import get_store

    settings = get_settings()
    interval = max(5.0, settings.scheduler_interval_seconds)
    logger.info("Automation scheduler online (every %.0fs; schedule times are UTC).", interval)
    while True:
        try:
            await asyncio.to_thread(scheduler_pass, get_store(), settings)
        except Exception:  # noqa: BLE001 - the loop must survive any pass
            logger.exception("Scheduler pass crashed; continuing")
        await asyncio.sleep(interval)
