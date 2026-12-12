from fastapi import APIRouter, Depends

from app.core import clock
from app.core.connector_availability import connector_enabled_for_tenant
from app.core.memory import memory_state_for
from app.core.policy import (
    api_source_authoring_allowed,
    group_permission_allowed,
    hermes_locked_for,
    is_platform_owner,
    is_tenant_admin,
    knowledge_authoring_allowed,
    knowledge_config_visible_to_user,
    library_item_visible_to,
    model_access_allowed,
    tool_authoring_allowed,
    tool_config_visible_to,
)
from app.models.schemas import KnowledgeConfig, Role, ToolConfig, User
from app.repositories.deps import get_store
from app.repositories.seed import SeedStore
from app.routes.dependencies import current_user

router = APIRouter(prefix="/api", tags=["bootstrap"])


@router.get("/me")
def me(actor: User = Depends(current_user)) -> User:
    return actor


@router.get("/bootstrap")
def bootstrap(
    actor: User = Depends(current_user),
    store: SeedStore = Depends(get_store),
) -> dict[str, object]:
    return bootstrap_payload(actor, store)


def bootstrap_payload(actor: User, store: SeedStore) -> dict[str, object]:
    # Every user's sessions are never needed here: the actor's own list
    # replaces that slot below, so the snapshot leaves it empty in place.
    snapshot = store.snapshot(current_tenant_id=actor.tenant_id, include_chat_sessions=False)
    snapshot["me"] = actor
    # "users" is the actor-visible directory (owner console needs owner accounts);
    # "visibleUsers" backs tenant-scoped admin surfaces and never lists platform owners.
    snapshot["users"] = store.visible_users_for(actor)
    snapshot["visibleUsers"] = _without_platform_owners(snapshot["users"])
    snapshot["providerKeys"] = store.provider_key_records() if actor.role == "PLATFORM_OWNER" else []
    # Read-only policy booleans: admin surfaces gate their management UI on
    # these instead of discovering restrictions through 403s.
    snapshot["platformSettings"] = store.platform_settings
    # Chat history is a personal workspace boundary. Tenant administration and
    # platform governance do not grant access to another user's chat titles.
    snapshot["chatSessions"] = store.chat_sessions_for(actor)
    # Memory availability and the caller's own preference, never memory
    # content: the manager fetches that lazily and only for its owner.
    memory_state = memory_state_for(store, actor)
    snapshot["memoryState"] = memory_state.as_response()
    snapshot["memorySettings"] = store.user_memory_settings_for(actor.id)
    snapshot["memoryPolicy"] = memory_state.policy
    # Whether the caller's organization conceals personal data and captures
    # training signals, so chat can explain a ⟦SSN⟧ token and the feedback
    # note can disclose capture. Policy flags only, never content.
    snapshot["dataProtection"] = _data_protection_state(actor, store)
    # Resolved authoring capabilities so the workspace can show real create
    # controls instead of discovering the tenant grants through 403s.
    snapshot["authoringState"] = {
        "knowledge_enabled": knowledge_authoring_allowed(actor, store.groups),
        "tools_enabled": tool_authoring_allowed(actor, store.groups),
        "api_sources_enabled": api_source_authoring_allowed(actor, store.groups),
        "hermes_enabled": not hermes_locked_for(actor, store.groups),
    }
    if actor.role in {Role.PLATFORM_OWNER, Role.TENANT_ADMIN}:
        # Pending per-model access requests the actor may review; users never
        # receive this count. Owners see the whole deployment.
        try:
            snapshot["modelAccessRequestCount"] = (
                store.model_access_request_repository.count_pending(
                    tenant_id=None if is_platform_owner(actor) else actor.tenant_id
                )
            )
        except Exception:  # noqa: BLE001 - a badge must never block sign-in
            snapshot["modelAccessRequestCount"] = None
    if actor.role != Role.PLATFORM_OWNER:
        tenant = store.tenants.get(actor.tenant_id or "")
        snapshot["tenants"] = [tenant] if tenant is not None else []
        snapshot["currentTenant"] = tenant
        # The snapshot's groups already carry live member counts; only the
        # tenant filter is applied here, so a sharing choice shows real numbers.
        snapshot["groups"] = [group for group in snapshot["groups"] if group.tenant_id == actor.tenant_id]
        snapshot["models"] = [
            model for model in store.models.values()
            if model_access_allowed(actor, model, groups=store.groups)
        ]
    if actor.role != "PLATFORM_OWNER":
        snapshot["agentRuns"] = (
            [run for run in store.agent_runs.values() if run.tenant_id == actor.tenant_id]
            if group_permission_allowed(actor, store.groups, "agents_access") else []
        )
        snapshot["connectorConfigs"] = [
            record for record in store.connector_configs.values() if record.tenant_id == actor.tenant_id
        ]
        snapshot["ssoConfigs"] = [
            record for record in store.sso_configs.values() if record.tenant_id == actor.tenant_id
        ]
        snapshot["knowledgeConfigs"] = [
            record
            for record in store.knowledge_configs.values()
            if knowledge_config_visible_to_user(actor, record)
        ]
        snapshot["toolConfigs"] = [
            record for record in store.tool_configs.values() if _tool_in_workspace_payload(actor, record)
        ]
        snapshot["promptTemplates"] = [
            record for record in store.prompt_templates.values() if library_item_visible_to(actor, record)
        ]
        if not is_tenant_admin(actor):
            # The Connections tab switches are workspace kill switches: a
            # disabled connector removes the capability from user payloads
            # entirely — off is off, not merely hidden. Admins keep the
            # records so they can manage and re-enable them.
            if not connector_enabled_for_tenant(store, "mcp", actor.tenant_id):
                snapshot["toolConfigs"] = [
                    record for record in snapshot["toolConfigs"] if record.tool_type != "mcp"
                ]
            if not connector_enabled_for_tenant(store, "prompt-library", actor.tenant_id):
                snapshot["promptTemplates"] = []
        snapshot["skillFiles"] = [
            record for record in store.skill_files.values() if library_item_visible_to(actor, record)
        ]
    # Every role goes through the same visibility filter so each automation
    # carries its computed next run (owners see all of them).
    snapshot["automations"] = visible_automations_for(actor, store)
    snapshot["knowledgeConfigs"] = _with_matter_labels(store, snapshot.get("knowledgeConfigs", []))
    return snapshot


def _without_platform_owners(users: list[User]) -> list[User]:
    """What ``tenant_visible_users_for`` returns, from the list already built."""
    return [user for user in users if user.role != Role.PLATFORM_OWNER]


class KnowledgeConfigView(KnowledgeConfig):
    """A knowledge base as the workspace shows it, with its matter's name."""

    matter_label: str | None = None


def _tool_in_workspace_payload(actor: User, record: ToolConfig) -> bool:
    """Another user's private (owner-scoped, unshared) tool stays out of the
    payload, and so does another admin's Only me connection; admins otherwise
    keep the full tenant catalog."""
    return (
        record.tenant_id == actor.tenant_id
        and tool_config_visible_to(actor, record)
        and bool(
            is_tenant_admin(actor)
            or not record.owner_user_id
            or record.allowed_group_ids
            or record.owner_user_id == actor.id
        )
    )


def _with_matter_labels(store: SeedStore, records: list[KnowledgeConfig]) -> list[KnowledgeConfigView]:
    """Name the matter each visible base is filed under.

    Only bases the actor can already see reach this point, so the label adds
    nothing beyond what that base belongs to. It lets the owner see the tag and
    lets records staff find a matter's bases by its client-matter number, while
    the matter's members and settings stay behind the matter router's gate.
    """

    labels_by_tenant: dict[str, dict[str, str]] = {}
    views: list[KnowledgeConfigView] = []
    for record in records:
        label = None
        if record.matter_id:
            if record.tenant_id not in labels_by_tenant:
                labels_by_tenant[record.tenant_id] = (
                    store.application_state_repository.matter_labels_for_tenant(record.tenant_id)
                )
            label = labels_by_tenant[record.tenant_id].get(record.matter_id)
        views.append(KnowledgeConfigView.model_validate({**record.model_dump(), "matter_label": label}))
    return views


def _data_protection_state(actor: User, store: SeedStore) -> dict[str, object]:
    tenant_id = actor.tenant_id or next(iter(store.tenants), None)
    state: dict[str, object] = {
        "privacy_enabled": False,
        "privacy_categories": [],
        "conceal_from_model": False,
        "training_capture_enabled": False,
    }
    if tenant_id is None:
        return state
    try:
        privacy = store.data_protection_repository.privacy_policy(tenant_id)
        training = store.data_protection_repository.training_policy(tenant_id)
    except Exception:  # noqa: BLE001 - a status hint must never block sign-in
        return state
    state.update(
        privacy_enabled=privacy.enabled,
        privacy_categories=list(privacy.categories) if privacy.enabled else [],
        conceal_from_model=privacy.enabled and privacy.conceal_from_model,
        training_capture_enabled=training.enabled,
    )
    return state


def visible_automations_for(actor: User, store: SeedStore) -> list[object]:
    # Late import keeps bootstrap from loading the chain runner at import time.
    from app.core.automation_runner import with_next_run

    if is_platform_owner(actor):
        visible = list(store.automations.values())
    else:
        same_tenant = [
            record for record in store.automations.values() if record.tenant_id == actor.tenant_id
        ]
        visible = (
            same_tenant
            if is_tenant_admin(actor)
            else [record for record in same_tenant if record.created_by == actor.id]
        )
    now = clock.now()
    return [with_next_run(record, now) for record in visible]
