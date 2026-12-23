from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass

from fastapi import HTTPException, status

from app.models.schemas import (
    Group,
    KnowledgeChunk,
    KnowledgeConfig,
    KnowledgeDocument,
    ModelConfig,
    PlatformSettings,
    PromptTemplate,
    Provider,
    Role,
    SkillFile,
    TENANT_ADMIN_ASSIGNABLE_ROLES,
    ToolConfig,
    User,
)


def is_platform_owner(user: User) -> bool:
    return user.role == Role.PLATFORM_OWNER


def is_tenant_admin(user: User) -> bool:
    return user.role == Role.TENANT_ADMIN


def is_pending_platform_user(user: User) -> bool:
    return user.active and user.role not in {Role.PLATFORM_OWNER, Role.TENANT_ADMIN} and not user.group_ids


def is_temp_user(user: User) -> bool:
    return user.role == Role.TEMP_USER


def is_temp_user_model(model: ModelConfig) -> bool:
    """The deliberately narrow model contract for temporary accounts.

    Luna is matched against stable catalog identifiers as well as its display
    name because provider syncs may prefix either value. Word boundaries avoid
    granting an unrelated model whose identifier merely contains the letters.
    """

    candidates = (model.id, model.upstream_model_id or "", model.name)
    return any("luna" in {part for part in re.split(r"[^a-z0-9]+", value.casefold()) if part} for value in candidates)


def require_platform_owner(user: User) -> None:
    if not is_platform_owner(user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This action requires service-level privileges.",
        )


def require_admin_or_owner(user: User) -> None:
    if user.role not in {Role.PLATFORM_OWNER, Role.TENANT_ADMIN}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin privileges are required.",
        )


def same_tenant(actor: User, target: User) -> bool:
    return actor.tenant_id is not None and actor.tenant_id == target.tenant_id


def can_view_user(actor: User, target: User) -> bool:
    if is_platform_owner(actor):
        return True
    if is_tenant_admin(actor):
        return same_tenant(actor, target) and target.role != Role.PLATFORM_OWNER
    return actor.id == target.id


def tenant_admin_assignable_roles(tenant_admins_can_create_admins: bool = False) -> set[Role]:
    roles = set(TENANT_ADMIN_ASSIGNABLE_ROLES)
    if tenant_admins_can_create_admins:
        roles.add(Role.TENANT_ADMIN)
    return roles


def can_create_role(actor: User, role: Role, *, tenant_admins_can_create_admins: bool = False) -> bool:
    if is_platform_owner(actor):
        return True
    if is_tenant_admin(actor):
        return role in tenant_admin_assignable_roles(tenant_admins_can_create_admins)
    return False


def assert_can_create_role(actor: User, role: Role, *, tenant_admins_can_create_admins: bool = False) -> None:
    if not can_create_role(actor, role, tenant_admins_can_create_admins=tenant_admins_can_create_admins):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot assign the requested role.",
        )


def can_modify_user(actor: User, target: User, *, tenant_admins_can_create_admins: bool = False) -> bool:
    if is_platform_owner(actor):
        return True
    if is_tenant_admin(actor):
        return same_tenant(actor, target) and target.role in tenant_admin_assignable_roles(tenant_admins_can_create_admins)
    return False


def can_self_join_group(actor: User, group: Group) -> bool:
    """A tenant admin may add or remove only themselves, and only in groups they created.

    Placing any other administrator in a group stays with ``can_modify_user``.
    """
    return (
        is_tenant_admin(actor)
        and group.created_by_user_id == actor.id
        and group.tenant_id == actor.tenant_id
    )


def assert_can_modify_user(actor: User, target: User, *, tenant_admins_can_create_admins: bool = False) -> None:
    if not can_modify_user(actor, target, tenant_admins_can_create_admins=tenant_admins_can_create_admins):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot modify this account under the current service policy.",
        )


@dataclass(frozen=True, slots=True)
class ModelAccessGate:
    """One evaluated step of the model-access decision, in evaluation order."""

    key: str
    passed: bool
    detail: str


@dataclass(frozen=True, slots=True)
class ModelAccessDecision:
    """Explainable model-access outcome shared by the policy and both consoles.

    ``allowed`` is the :func:`model_access_allowed` verdict. ``usable``
    additionally requires the provider behind the model to
    be connected; that gate is informational and never changes ``allowed``.
    ``reason_code`` names the first failing gate (or ``provider_connected``
    when everything else passed but the model cannot run right now).
    """

    allowed: bool
    usable: bool
    reason_code: str | None
    reason: str
    gates: tuple[ModelAccessGate, ...]

    def as_dict(self) -> dict[str, object]:
        return {
            "allowed": self.allowed,
            "usable": self.usable,
            "reason_code": self.reason_code,
            "reason": self.reason,
            "gates": [
                {"key": gate.key, "passed": gate.passed, "detail": gate.detail} for gate in self.gates
            ],
        }


# Stable gate keys; both consoles render these, so renaming one is a contract change.
GATE_EXPLICIT_DENY = "explicit_deny"
GATE_TENANT_SCOPE = "tenant_scope"
GATE_TEMP_USER_CONTRACT = "temp_user_contract"
GATE_AGENT_PROFILE_VISIBILITY = "agent_profile_visibility"
GATE_AGENTS_ACCESS = "agents_access"
GATE_PLATFORM_ENABLED = "platform_enabled"
GATE_ACCOUNT_PENDING = "account_pending"
GATE_GROUP_GRANT = "group_grant"
GATE_PROVIDER_CONNECTED = "provider_connected"

# Server-owned, tenant-neutral wording shown to the person who cannot use the model.
MODEL_ACCESS_REASONS: dict[str, str] = {
    GATE_EXPLICIT_DENY: "Access to this model has been explicitly denied for your account.",
    GATE_GROUP_GRANT: (
        "Not granted to any of your groups. An administrator can add you to a group that has this model."
    ),
    GATE_PLATFORM_ENABLED: "Disabled by the platform owner for the whole organization.",
    GATE_ACCOUNT_PENDING: (
        "Your account has no group yet. An administrator needs to finish your access setup."
    ),
    GATE_TENANT_SCOPE: "This model belongs to another organization.",
    GATE_TEMP_USER_CONTRACT: "Temporary accounts can use only the designated temporary-access models.",
    GATE_AGENT_PROFILE_VISIBILITY: "This agent is private or shared with groups you are not in.",
    GATE_AGENTS_ACCESS: "Agent access is disabled for your platform groups by tenant policy.",
    GATE_PROVIDER_CONNECTED: "The provider behind this model is not connected right now.",
}

# Gates a person can ask an administrator to change; the rest are structural.
REQUESTABLE_REASON_CODES = frozenset({GATE_GROUP_GRANT, GATE_ACCOUNT_PENDING, GATE_PLATFORM_ENABLED})


def _agent_gates(
    user: User, model: ModelConfig, groups: Mapping[str, Group]
) -> tuple[ModelAccessGate, ...]:
    # Sharing the profile and granting the ability to run agents are
    # separate decisions. Check visibility first, as for the catalog.
    visible = agent_profile_access_allowed(user, model)
    sharing = ModelAccessGate(
        GATE_AGENT_PROFILE_VISIBILITY,
        visible,
        "Agent is shared with you." if visible else "Agent visibility excludes your account.",
    )
    if not visible:
        return (sharing,)
    granted = group_permission_allowed(user, groups, GATE_AGENTS_ACCESS)
    access = ModelAccessGate(
        GATE_AGENTS_ACCESS,
        granted,
        "Agent access is enabled." if granted else MODEL_ACCESS_REASONS[GATE_AGENTS_ACCESS],
    )
    return sharing, access


def explain_model_access(
    user: User,
    model: ModelConfig,
    *,
    provider: Provider | None = None,
    explicit_deny: bool = False,
    groups: Mapping[str, Group] | None = None,
) -> ModelAccessDecision:
    """Evaluate every model-access gate in the historical order and say why.

    This is the single evaluator: :func:`model_access_allowed` delegates here,
    and a parity test pins the two together. Evaluation stops at the first
    failing gate exactly like the boolean version did, so later gates are not
    reported for a model the person could never reach.
    """

    gates: list[ModelAccessGate] = []

    def record(key: str, passed: bool, detail: str) -> bool:
        gates.append(ModelAccessGate(key=key, passed=passed, detail=detail))
        return passed

    def finish(allowed: bool, failing: str | None) -> ModelAccessDecision:
        connected = provider.connected if provider is not None else True
        if allowed:
            record(
                GATE_PROVIDER_CONNECTED,
                connected,
                "Provider is connected." if connected else "Provider is not connected.",
            )
        usable = allowed and connected
        if failing is None and not usable:
            failing = GATE_PROVIDER_CONNECTED
        reason = MODEL_ACCESS_REASONS[failing] if failing else "You can use this model."
        return ModelAccessDecision(
            allowed=allowed,
            usable=usable,
            reason_code=failing,
            reason=reason,
            gates=tuple(gates),
        )

    if not record(
        GATE_EXPLICIT_DENY,
        not explicit_deny,
        "An explicit deny applies." if explicit_deny else "No explicit deny is recorded.",
    ):
        return finish(False, GATE_EXPLICIT_DENY)

    tenant_ok = model.tenant_id is None or is_platform_owner(user) or user.tenant_id == model.tenant_id
    if not record(
        GATE_TENANT_SCOPE,
        tenant_ok,
        "Model is available to your organization." if tenant_ok else "Model is restricted to another organization.",
    ):
        return finish(False, GATE_TENANT_SCOPE)

    if is_temp_user(user):
        temp_ok = model.platform_enabled and not is_workspace_agent_profile(model) and is_temp_user_model(model)
        record(
            GATE_TEMP_USER_CONTRACT,
            temp_ok,
            "Designated temporary-access model." if temp_ok else "Not a designated temporary-access model.",
        )
        return finish(temp_ok, None if temp_ok else GATE_TEMP_USER_CONTRACT)

    if is_workspace_agent_profile(model):
        # Without group data a regular user's grant cannot be established.
        gates.extend(_agent_gates(user, model, groups or {}))
        last = gates[-1]
        return finish(last.passed, None if last.passed else last.key)

    if not record(
        GATE_PLATFORM_ENABLED,
        model.platform_enabled,
        # Read by tenant administrators, who do not know the owner role by name.
        "Available across the whole service."
        if model.platform_enabled
        else "Switched off across the whole service.",
    ):
        return finish(False, GATE_PLATFORM_ENABLED)

    if is_platform_owner(user):
        record(GATE_GROUP_GRANT, True, "Platform owners are not gated by group grants.")
        return finish(True, None)

    pending = is_pending_platform_user(user)
    if not record(
        GATE_ACCOUNT_PENDING,
        not pending,
        "Account has group membership." if not pending else "Account has no group yet.",
    ):
        return finish(False, GATE_ACCOUNT_PENDING)

    granted = bool(set(user.group_ids).intersection(model.group_ids))
    record(
        GATE_GROUP_GRANT,
        granted,
        "One of your groups grants this model." if granted else "None of your groups grant this model.",
    )
    return finish(granted, None if granted else GATE_GROUP_GRANT)


def model_access_allowed(
    user: User,
    model: ModelConfig,
    explicit_deny: bool = False,
    *,
    groups: Mapping[str, Group] | None = None,
) -> bool:
    return explain_model_access(user, model, explicit_deny=explicit_deny, groups=groups).allowed


def assert_model_access(
    user: User, model: ModelConfig, explicit_deny: bool = False, *, groups: Mapping[str, Group]
) -> None:
    decision = explain_model_access(user, model, explicit_deny=explicit_deny, groups=groups)
    if not decision.allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                decision.reason
                if decision.reason_code == GATE_AGENTS_ACCESS
                else "Model access is restricted by platform, tenant, group, or explicit deny policy."
            ),
        )


def is_workspace_agent_profile(model: ModelConfig) -> bool:
    if model.agentic_companion:
        return True
    return bool(
        model.is_custom
        and (
            model.created_by
            or model.meta_prompt
            or model.knowledge_config_ids
            or model.tool_config_ids
            or model.prompt_template_ids
            or model.skill_file_ids
        )
    )


def agent_profile_access_allowed(user: User, model: ModelConfig) -> bool:
    if not is_workspace_agent_profile(model):
        return False
    if is_platform_owner(user):
        return True
    if model.tenant_id is None or user.tenant_id != model.tenant_id:
        return False
    if is_tenant_admin(user):
        return True
    if is_pending_platform_user(user):
        return False
    visibility = (model.visibility or "tenant").lower()
    if visibility in {"organization", "tenant"}:
        return user.tenant_id is not None
    if visibility == "private":
        return agent_profile_authored_by(user, model)
    return bool(set(user.group_ids).intersection(model.group_ids))


def assert_agent_profile_access(
    user: User, model: ModelConfig, *, groups: Mapping[str, Group]
) -> None:
    if not is_workspace_agent_profile(model):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Agent profile access is restricted by tenant, group, or private visibility policy.",
        )
    assert_model_access(user, model, groups=groups)


def agent_profile_authored_by(user: User, model: ModelConfig) -> bool:
    """Whether `user` is the recorded creator of `model`.

    Only the account id counts. People choose their own display name, so a
    name could be taken by someone else to open a private agent. Authoring
    routes use this to keep a granted user inside their own profiles, and
    private visibility relies on the same match.
    """
    return bool(model.created_by) and model.created_by == user.id


def knowledge_config_visible_to_user(user: User, config: KnowledgeConfig) -> bool:
    if is_platform_owner(user):
        return True
    if user.tenant_id != config.tenant_id:
        return False
    if is_tenant_admin(user):
        return True
    if is_pending_platform_user(user):
        return False
    if config.acl_group_ids and not set(user.group_ids).intersection(config.acl_group_ids):
        return False
    if config.acl_group_ids:
        return True
    return config.owner_user_id == user.id


def knowledge_access_allowed(user: User, config: KnowledgeConfig) -> bool:
    if not config.enabled:
        return False
    if not knowledge_config_visible_to_user(user, config):
        return False
    return True


def knowledge_wall_allows(user: User, wall_group_ids: list[str] | None) -> bool:
    """Whether an ethical wall lets ``user`` through.

    ``None`` is no wall. Otherwise only members of a listed group pass; an
    empty list is a closed wall. No role is exempt: a wall screens tenant
    admins and the platform owner too, who get in only by joining a group.
    """
    if wall_group_ids is None:
        return True
    return bool(set(user.group_ids).intersection(wall_group_ids))


def _knowledge_source_visible_to_user(
    user: User,
    *,
    tenant_id: str,
    acl_group_ids: list[str],
    wall_group_ids: list[str] | None,
) -> bool:
    """One source's own rules: its ethical wall, then its sharing."""
    if not knowledge_wall_allows(user, wall_group_ids):
        return False
    if is_platform_owner(user):
        return True
    if user.tenant_id != tenant_id:
        return False
    # Tenant admins may read every knowledge base in their tenant (see
    # knowledge_config_visible_to_user); a source's sharing must agree.
    if is_tenant_admin(user):
        return True
    return not acl_group_ids or bool(set(user.group_ids).intersection(acl_group_ids))


def knowledge_chunk_visible_to_user(user: User, chunk: KnowledgeChunk) -> bool:
    """Per-passage retrieval check: the document's wall, then its sharing."""
    return _knowledge_source_visible_to_user(
        user,
        tenant_id=chunk.tenant_id,
        acl_group_ids=chunk.acl_group_ids,
        wall_group_ids=chunk.wall_group_ids,
    )


def knowledge_document_visible_to_user(user: User, document: KnowledgeDocument) -> bool:
    """Whether the user may read a document whose knowledge base they can open."""
    return _knowledge_source_visible_to_user(
        user,
        tenant_id=document.tenant_id,
        acl_group_ids=document.acl_group_ids,
        wall_group_ids=None if document.wall is None else document.wall.group_ids,
    )


def knowledge_managed_by(user: User, config: KnowledgeConfig, groups: Mapping[str, Group]) -> bool:
    """Whether ``user`` manages the base's content and settings, not only reads it.

    Administrators manage every base in their workspace. An author manages
    their own while a group of theirs grants knowledge authoring.
    """
    if is_platform_owner(user):
        return True
    if user.tenant_id != config.tenant_id:
        return False
    return is_tenant_admin(user) or (
        config.owner_user_id == user.id and knowledge_authoring_allowed(user, groups)
    )


def assert_knowledge_access(user: User, config: KnowledgeConfig) -> None:
    if not knowledge_access_allowed(user, config):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Knowledge access is restricted by tenant, group, or source ACL policy.",
        )


def group_permission_allowed(user: User, groups: Mapping[str, Group], permission: str) -> bool:
    """Group permissions are additive: any of the user's groups can grant a capability.

    Admins and platform owners are not gated by tenant group permissions. Users
    without any platform group have no grants (matching the pending-user model).
    """
    if user.role in {Role.PLATFORM_OWNER, Role.TENANT_ADMIN}:
        return True
    for group_id in user.group_ids:
        group = groups.get(group_id)
        if group is not None and bool(group.permissions.get(permission, True)):
            return True
    return False


def api_access_allowed(
    user: User,
    groups: Mapping[str, Group],
    platform_settings: PlatformSettings,
) -> bool:
    """Apply the owner policy ceiling before any downstream user grant.

    The organization master switch is off by default. Once a platform owner
    enables it, platform owners and tenant admins receive API-key access
    automatically. Regular users still require an explicit group grant from
    an administrator.
    """
    if not platform_settings.downstream_api_enabled:
        return False
    if user.role in {Role.PLATFORM_OWNER, Role.TENANT_ADMIN}:
        return True
    return any(
        bool(groups[group_id].permissions.get("api_access", False))
        for group_id in user.group_ids
        if group_id in groups
    )


def hermes_companion_allowed(user: User, groups: Mapping[str, Group]) -> bool:
    """The Hermes learning companion is opt-in, mirroring api_access.

    The admin team grants the capability per group; it is off by default and
    never requires platform-owner involvement. Owners are covered when any
    managed group enables it; everyone else needs the grant on one of their
    own groups.
    """
    if user.role == Role.PLATFORM_OWNER:
        return any(
            bool(group.permissions.get("hermes_companion", False)) for group in groups.values()
        )
    return any(
        bool(groups[group_id].permissions.get("hermes_companion", False))
        for group_id in user.group_ids
        if group_id in groups
    )


def is_hermes_agent(model: ModelConfig) -> bool:
    return (model.agentic_companion or "").strip().lower() == "hermes"


def is_hermes_tool(config: ToolConfig) -> bool:
    """A connection to the Hermes agent server, not an ordinary MCP tool."""
    return (
        config.settings.get("hermes_companion") is True
        or config.settings.get("mcp_server") == "hermes-agent"
    )


def hermes_locked_for(user: User, groups: Mapping[str, Group]) -> bool:
    """Standard users without the hermes_companion grant can't use Hermes at all.

    Their agents, chats, and automations refuse Hermes agent profiles and skip
    Hermes connections instead of running them with the companion switched
    off. Administrators keep access so they can build and test a profile
    before granting it; for them an ungranted companion stays inert.
    """
    if user.role in {Role.PLATFORM_OWNER, Role.TENANT_ADMIN}:
        return False
    return not hermes_companion_allowed(user, groups)


def assert_hermes_agent_unlocked(user: User, groups: Mapping[str, Group], model: ModelConfig) -> None:
    if is_hermes_agent(model) and hermes_locked_for(user, groups):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                f"{model.name} uses the Hermes companion, which your administrator "
                "hasn't turned on for your groups."
            ),
        )


def assert_api_access(
    user: User,
    groups: Mapping[str, Group],
    platform_settings: PlatformSettings,
) -> None:
    if not api_access_allowed(user, groups, platform_settings):
        detail = (
            "Downstream API access is unavailable under the current service policy."
            if not platform_settings.downstream_api_enabled
            else "API access is disabled for your platform groups by tenant policy."
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=detail,
        )


def agent_authoring_allowed(
    user: User,
    groups: Mapping[str, Group],
    platform_settings: PlatformSettings,
) -> bool:
    """Apply the owner policy ceiling before any downstream user grant.

    Platform owners and tenant admins always author agent profiles. A standard
    user needs the organization master switch on *and* an explicit
    agent_authoring group grant, which is off by default. Granted users author
    private agents for themselves; the routes keep tenant-wide publication,
    group sharing, and platform enablement on the admin side.
    """
    if user.role in {Role.PLATFORM_OWNER, Role.TENANT_ADMIN}:
        return True
    if not platform_settings.users_can_create_models:
        return False
    if is_pending_platform_user(user):
        return False
    return any(
        bool(groups[group_id].permissions.get("agent_authoring", False))
        for group_id in user.group_ids
        if group_id in groups
    )


def knowledge_authoring_allowed(user: User, groups: Mapping[str, Group]) -> bool:
    """Tenant admins control user-created knowledge bases via a group grant.

    Admins and platform owners always author knowledge bases. A standard user
    needs an explicit knowledge_authoring group grant, off by default. Granted
    users author private, self-owned knowledge bases; group sharing and
    tenant-wide management stay on the admin side.
    """
    if user.role in {Role.PLATFORM_OWNER, Role.TENANT_ADMIN}:
        return True
    if is_pending_platform_user(user):
        return False
    return any(
        bool(groups[group_id].permissions.get("knowledge_authoring", False))
        for group_id in user.group_ids
        if group_id in groups
    )


def assert_knowledge_authoring(user: User, groups: Mapping[str, Group]) -> None:
    if knowledge_authoring_allowed(user, groups):
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="User-created knowledge bases are disabled for your platform groups by tenant policy.",
    )


def api_source_authoring_allowed(user: User, groups: Mapping[str, Group]) -> bool:
    """API sources need their own grant on top of knowledge authoring.

    An API source sends a request, often carrying a stored key or OAuth token,
    to an endpoint the user picks, and again on every sync. Admins and
    platform owners always add them. A standard user needs knowledge_authoring
    plus an explicit api_source_authoring group grant, both off by default.
    """
    if user.role in {Role.PLATFORM_OWNER, Role.TENANT_ADMIN}:
        return True
    if not knowledge_authoring_allowed(user, groups):
        return False
    return any(
        bool(groups[group_id].permissions.get("api_source_authoring", False))
        for group_id in user.group_ids
        if group_id in groups
    )


def assert_api_source_authoring(user: User, groups: Mapping[str, Group]) -> None:
    if api_source_authoring_allowed(user, groups):
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="API sources are disabled for your platform groups by tenant policy.",
    )


def tool_authoring_allowed(user: User, groups: Mapping[str, Group]) -> bool:
    """Tenant admins control user-created tools via a group grant.

    Admins and platform owners always author tools. A standard user needs an
    explicit tool_authoring group grant, off by default. Granted users author
    private, self-owned tools; group sharing, stdio commands, and tenant-wide
    management stay on the admin/service side.
    """
    if user.role in {Role.PLATFORM_OWNER, Role.TENANT_ADMIN}:
        return True
    if is_pending_platform_user(user):
        return False
    return any(
        bool(groups[group_id].permissions.get("tool_authoring", False))
        for group_id in user.group_ids
        if group_id in groups
    )


def assert_tool_authoring(user: User, groups: Mapping[str, Group]) -> None:
    if tool_authoring_allowed(user, groups):
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="User-created tools are disabled for your platform groups by tenant policy.",
    )


def assert_agent_authoring(
    user: User,
    groups: Mapping[str, Group],
    platform_settings: PlatformSettings,
) -> None:
    if agent_authoring_allowed(user, groups, platform_settings):
        return
    detail = (
        "User-created agent profiles are unavailable under the current service policy."
        if not platform_settings.users_can_create_models
        else "Agent authoring is disabled for your platform groups by tenant policy."
    )
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)


def assert_group_permission(user: User, groups: Mapping[str, Group], permission: str, capability: str) -> None:
    if not group_permission_allowed(user, groups, permission):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"{capability} is disabled for your platform groups by tenant policy.",
        )


def tool_config_visible_to(user: User, config: ToolConfig) -> bool:
    """Whether ``config`` exists for ``user`` at all: listed, managed, or run.

    Platform owners see every tool. Everyone else sees their own tenant's
    tools, except another person's "Only me" connection, which stays hidden
    even from tenant admins.
    """
    if is_platform_owner(user):
        return True
    if user.tenant_id != config.tenant_id:
        return False
    return not config.only_me or user.id == config.owner_user_id


def library_item_shared_with(user: User, item: PromptTemplate | SkillFile) -> bool:
    """Whether the audience of a prompt or skill includes ``user``.

    This is who gets the item: in the / menu, and in a chat with an agent it
    is attached to. An Only me item reaches its owner alone, a group share
    reaches those groups, and anything else reaches the whole workspace.
    Platform owners get everything.
    """
    if is_platform_owner(user):
        return True
    if user.tenant_id != item.tenant_id:
        return False
    if item.only_me:
        return user.id == item.owner_user_id
    return not item.group_ids or bool(set(user.group_ids).intersection(item.group_ids))


def library_item_visible_to(user: User, item: PromptTemplate | SkillFile) -> bool:
    """Whether a prompt or skill exists for ``user`` at all: listed, opened, or managed.

    Everyone it is shared with sees it. Tenant admins also see what their
    workspace shares with groups they are not in, because they manage the
    Library, but never another person's Only me item.
    """
    if library_item_shared_with(user, item):
        return True
    return is_tenant_admin(user) and user.tenant_id == item.tenant_id and not item.only_me


def tool_access_allowed(user: User, config: ToolConfig) -> bool:
    if not config.enabled:
        return False
    if is_platform_owner(user):
        return True
    return (
        tool_config_visible_to(user, config)
        and not is_pending_platform_user(user)
        and _tool_shared_with(user, config)
    )


def _tool_shared_with(user: User, config: ToolConfig) -> bool:
    if config.allowed_group_ids:
        return bool(set(user.group_ids).intersection(config.allowed_group_ids))
    if config.owner_user_id:
        # A user-authored tool with no group shares is private to its author;
        # tenant admins keep management access. (An Only me tool never gets
        # here for anyone but its owner: tool_config_visible_to hides it.)
        return user.id == config.owner_user_id or is_tenant_admin(user)
    return True


def tool_listed_for(user: User, config: ToolConfig) -> bool:
    """Whether ``config`` and how it is set up are sent to ``user`` at all.

    Administrators and a tool's author manage it. Everyone else gets only the
    tools shared with them, including one that is turned off, so an agent that
    uses it can say why it answers without it.
    """
    if not tool_config_visible_to(user, config):
        return False
    if is_platform_owner(user) or is_tenant_admin(user) or user.id == config.owner_user_id:
        return True
    return not is_pending_platform_user(user) and _tool_shared_with(user, config)


TOOL_ACCESS_DENIED = "Tool access is restricted by tenant, group, or tool policy."


def assert_tool_access(user: User, config: ToolConfig) -> None:
    if not tool_access_allowed(user, config):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=TOOL_ACCESS_DENIED)


def tool_use_allowed(user: User, groups: Mapping[str, Group], config: ToolConfig) -> bool:
    """Whether ``user`` may run ``config`` now.

    The tenant's tools policy for the user's groups, the tool's own access
    rules, and the Hermes grant all have to allow it. Approving a tool never
    changes this answer: an approval is the user's consent to a run, not
    permission to use the tool.
    """
    return (
        group_permission_allowed(user, groups, "tools_access")
        and tool_access_allowed(user, config)
        and not (is_hermes_tool(config) and hermes_locked_for(user, groups))
    )
