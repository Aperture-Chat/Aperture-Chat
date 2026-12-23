"""Who may offer a model to a workspace, kept apart from who has it now.

A model with no groups is off for a workspace. That used to look the same as a
model the workspace was never given, so an administrator who turned a model
off could not turn it back on. ``delegated_tenant_ids`` records whose decision
it is, and ``groups_before_off`` the groups to give it back to.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping

from app.models.schemas import Group, ModelConfig


def may_offer_model(model: ModelConfig, tenant_id: str, groups: Mapping[str, Group]) -> bool:
    """Whether the workspace's administrators may choose this model's groups."""
    return (
        not model.tenant_restricted
        or tenant_id in model.delegated_tenant_ids
        or tenant_id in _tenants(model.group_ids, groups)
    )


def offer_model(
    model: ModelConfig, group_ids: Iterable[str], groups: Mapping[str, Group], *, by_tenant_id: str | None
) -> None:
    """Give the model to exactly ``group_ids``, remembering any groups turned off.

    ``by_tenant_id`` is the workspace whose administrator decided, or None for
    the platform owner. A workspace that turns a model off keeps the right to
    turn it on again; one the platform owner turned it off for does not.
    """
    before = list(model.group_ids)
    model.group_ids = list(dict.fromkeys(group_ids))
    model.tenant_restricted = True
    now_on = _tenants(model.group_ids, groups)
    model.groups_before_off = [
        group_id
        for group_id in dict.fromkeys([*model.groups_before_off, *before])
        if group_id in groups and groups[group_id].tenant_id not in now_on
    ]
    if by_tenant_id is not None:
        _delegate(model, by_tenant_id)
        return
    turned_off = _tenants(before, groups) - now_on
    model.delegated_tenant_ids = [
        tenant_id for tenant_id in model.delegated_tenant_ids if tenant_id not in turned_off
    ]


def groups_to_restore(
    model: ModelConfig, tenant_id: str, groups: Mapping[str, Group], *, every_workspace: bool
) -> list[str]:
    """The groups turning the model on again gives it back to.

    With ``every_workspace`` (the platform owner's switch) that also covers
    other workspaces, except those whose own administrators turned it off.
    """
    return [
        group_id
        for group_id in model.groups_before_off
        if group_id in groups
        and (
            groups[group_id].tenant_id == tenant_id
            or (every_workspace and groups[group_id].tenant_id not in model.delegated_tenant_ids)
        )
    ]


def forget_group(model: ModelConfig, group: Group, groups: Mapping[str, Group]) -> None:
    """Take a deleted group off the model without taking the model's workspace off it."""
    model.groups_before_off = [item for item in model.groups_before_off if item != group.id]
    if group.id not in model.group_ids:
        return
    model.group_ids = [item for item in model.group_ids if item != group.id]
    if group.tenant_id not in _tenants(model.group_ids, groups):
        _delegate(model, group.tenant_id)


def forget_tenant(model: ModelConfig, tenant_id: str, group_ids: set[str]) -> None:
    """Take a deleted workspace and its groups off a model other workspaces share."""
    model.group_ids = [item for item in model.group_ids if item not in group_ids]
    model.groups_before_off = [item for item in model.groups_before_off if item not in group_ids]
    model.delegated_tenant_ids = [item for item in model.delegated_tenant_ids if item != tenant_id]


def _delegate(model: ModelConfig, tenant_id: str) -> None:
    model.delegated_tenant_ids = list(dict.fromkeys([*model.delegated_tenant_ids, tenant_id]))


def _tenants(group_ids: Iterable[str], groups: Mapping[str, Group]) -> set[str]:
    return {groups[group_id].tenant_id for group_id in group_ids if group_id in groups}
