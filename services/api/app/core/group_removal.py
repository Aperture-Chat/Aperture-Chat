"""Take a deleted group off everything that names it, without opening anything.

For prompts, skills, and connections an empty group list means "everyone in
the workspace". When the deleted group was the last one, the item is turned
off and made Only me instead, and the administrator is told.

Records not handled here need nothing: they are never opened by a group that
no longer exists (shared drafts, budgets, past access requests), or the group
stays in them as a filter that can only match less (training datasets).
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping

from pydantic import BaseModel

from app.core import clock
from app.core.knowledge_walls import DOCUMENT_WALLS_SETTING
from app.core.model_delegation import forget_group
from app.models.schemas import (
    Group,
    KnowledgeConfig,
    PromptTemplate,
    Role,
    SkillFile,
    SsoConfig,
    ToolConfig,
    User,
)
from app.repositories.seed import SeedStore


class TurnedOffItem(BaseModel):
    """Something a group deletion turned off because only that group had it."""

    kind: str
    id: str
    name: str


class GroupDeletionResponse(BaseModel):
    status: str = "deleted"
    id: str
    turned_off: list[TurnedOffItem]


class GroupBulkDeletionResponse(BaseModel):
    deleted_group_ids: list[str]
    turned_off: list[TurnedOffItem]


def remove_group_everywhere(store: SeedStore, group: Group, actor: User) -> list[TurnedOffItem]:
    """Remove ``group`` and every use of it. Returns what had to be turned off.

    The caller holds the store lock and records the audit event that saves it.
    """
    # First, because it is saved apart from the rest: stopping it needlessly is
    # safe if the deletion then fails, and going on collecting is not.
    capture_paused = _pause_training_capture(store, group, actor)
    del store.groups[group.id]
    for user in store.users.values():
        user.group_ids = _without(user.group_ids, group.id)
    for model in store.models.values():
        forget_group(model, group, store.groups)
    for config in store.knowledge_configs.values():
        _remove_from_knowledge(store, config, group.id)
    for config in store.sso_configs.values():
        _remove_from_sign_in(config, group.id)
    return [
        *capture_paused,
        *_remove_from_connections(store, group.id, actor),
        *_remove_from_library(store, "prompt", store.prompt_templates.values(), group.id, actor),
        *_remove_from_library(store, "skill", store.skill_files.values(), group.id, actor),
    ]


def _remove_from_connections(store: SeedStore, group_id: str, actor: User) -> list[TurnedOffItem]:
    turned_off = []
    for tool in store.tool_configs.values():
        if group_id not in tool.allowed_group_ids:
            continue
        tool.allowed_group_ids = _without(tool.allowed_group_ids, group_id)
        if not tool.allowed_group_ids and not tool.owner_user_id:
            turned_off.append(_turn_off(store.users, "connection", tool, tool.created_by_user_id, actor))
    return turned_off


def _remove_from_library(
    store: SeedStore,
    kind: str,
    items: Iterable[PromptTemplate | SkillFile],
    group_id: str,
    actor: User,
) -> list[TurnedOffItem]:
    turned_off = []
    for item in items:
        if group_id not in item.group_ids:
            continue
        item.group_ids = _without(item.group_ids, group_id)
        if not item.group_ids:
            turned_off.append(_turn_off(store.users, kind, item, item.owner_user_id, actor))
    return turned_off


def _without(group_ids: Iterable[str], group_id: str) -> list[str]:
    return [item for item in group_ids if item != group_id]


def _turn_off(
    users: Mapping[str, User],
    kind: str,
    item: PromptTemplate | SkillFile | ToolConfig,
    creator_id: str | None,
    actor: User,
) -> TurnedOffItem:
    creator = users.get(creator_id or "")
    item.owner_user_id = creator.id if creator and _can_keep(creator, item.tenant_id) else actor.id
    item.only_me = True
    item.enabled = False
    return TurnedOffItem(kind=kind, id=item.id, name=item.name)


def _can_keep(person: User, tenant_id: str) -> bool:
    """Whether an Only me item left to this person can still be found and shared again."""
    if not person.active:
        return False
    return person.role == Role.PLATFORM_OWNER or (
        person.role == Role.TENANT_ADMIN and person.tenant_id == tenant_id
    )


def _remove_from_knowledge(store: SeedStore, config: KnowledgeConfig, group_id: str) -> None:
    """With no group left a base is its owner's and the administrators', and a
    document behind an ethical wall is shut to everyone."""
    if group_id in config.acl_group_ids:
        config.acl_group_ids = _without(config.acl_group_ids, group_id)
        store.update_knowledge_acl(config)
    _remove_from_wall_settings(config, group_id)
    if any(
        document.wall is not None and group_id in document.wall.group_ids
        for document in store.knowledge_documents_for(config.id)
    ):
        store.reapply_knowledge_walls(config)


def _remove_from_wall_settings(config: KnowledgeConfig, group_id: str) -> None:
    walls = config.settings.get(DOCUMENT_WALLS_SETTING)
    if not isinstance(walls, dict):
        return
    kept = {
        document_id: {**wall, "group_ids": _without(wall["group_ids"], group_id)}
        if isinstance(wall, dict) and isinstance(wall.get("group_ids"), list)
        else wall
        for document_id, wall in walls.items()
    }
    config.settings = {**config.settings, DOCUMENT_WALLS_SETTING: kept}


def _remove_from_sign_in(config: SsoConfig, group_id: str) -> None:
    # mapped_groups reads sign-in claim -> workspace group id.
    config.mapped_groups = {
        claim: mapped_group_id
        for claim, mapped_group_id in config.mapped_groups.items()
        if mapped_group_id != group_id
    }
    default_group_ids = config.settings.get("default_group_ids")
    if isinstance(default_group_ids, list) and group_id in default_group_ids:
        config.settings = {**config.settings, "default_group_ids": _without(default_group_ids, group_id)}


def _pause_training_capture(store: SeedStore, group: Group, actor: User) -> list[TurnedOffItem]:
    """The group's members were kept out of training capture. With it gone
    nothing would keep them out, so capture stops until someone decides."""
    repository = store.data_protection_repository
    policy = repository.training_policy(group.tenant_id)
    if group.id not in policy.excluded_group_ids:
        return []
    repository.save_training_policy(
        policy.model_copy(
            update={
                "enabled": False,
                "excluded_group_ids": _without(policy.excluded_group_ids, group.id),
                "updated_at": clock.now_iso(),
                "updated_by": actor.id,
            }
        )
    )
    if not policy.enabled:
        return []
    return [TurnedOffItem(kind="training_capture", id=group.tenant_id, name="Training capture")]
