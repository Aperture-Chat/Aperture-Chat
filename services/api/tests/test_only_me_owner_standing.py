"""An "Only me" connection whose owner stops administering its workspace.

Only me hides a connection from every other administrator. If its owner is
demoted, or moved to another workspace, the connection would be out of every
workspace administrator's reach while a regular user kept running it. So the
moment the owner's role or workspace changes, a connection they may no longer
keep to themselves goes back to being an ordinary private connection: still
theirs, and visible to the workspace's administrators.
"""

from __future__ import annotations

import pytest

from app.core.policy import tool_access_allowed
from app.core.security import SecretVault
from app.models.schemas import Role, ToolConfig, User
from app.repositories.deps import get_store
from app.repositories.seed import SeedStore, SessionUserStateError
from tests.test_tool_only_me import (  # noqa: F401 - reset_store is an autouse fixture
    ADMIN_A,
    ADMIN_B,
    OWNER,
    USER,
    _bootstrap_tool_ids,
    _create,
    _create_only_me,
    _listed_ids,
    client,
    headers,
    reset_store,
)

OTHER_WORKSPACE = "tenant-second"


def _change_user(user_id: str, **changes: object):
    return client.patch(f"/api/admin/users/{user_id}", headers=headers(OWNER), json=changes)


def _demote_admin_a() -> None:
    response = _change_user(ADMIN_A, role="USER")
    assert response.status_code == 200, response.text
    assert response.json()["role"] == "USER"


def _add_second_workspace() -> None:
    store = get_store()
    store.tenants[OTHER_WORKSPACE] = store.tenants["tenant-example"].model_copy(
        update={
            "id": OTHER_WORKSPACE,
            "name": "Second Workspace",
            "slug": "second-workspace",
            "custom_domain": None,
        }
    )


def _tool_update_events(tool_id: str) -> list:
    return [
        event
        for event in get_store().audit_events_newest_first()
        if event.target == tool_id and event.action == "admin.tool_config_updated"
    ]


def _transition(store: SeedStore, user: User, **overrides: object) -> int:
    arguments: dict[str, object] = {
        "expected_role": user.role,
        "expected_tenant_id": user.tenant_id,
        "expected_group_ids": tuple(user.group_ids),
        "expected_active": user.active,
        "role": Role.USER,
        "tenant_id": user.tenant_id,
        "group_ids": list(user.group_ids),
        "active": user.active,
        "reason": "test-scope-change",
        "updated_by": OWNER,
    }
    arguments.update(overrides)
    return store.transition_user_access_scope(user, **arguments)


# --- Demotion -------------------------------------------------------------------


def test_a_demoted_admins_only_me_connection_returns_to_the_workspaces_admins() -> None:
    tool_id = _create_only_me(ADMIN_A)["id"]
    kept_id = _create_only_me(ADMIN_B)["id"]
    assert tool_id not in _listed_ids(ADMIN_B)

    _demote_admin_a()

    store = get_store()
    tool = store.tool_configs[tool_id]
    assert (tool.only_me, tool.owner_user_id, tool.enabled) == (False, ADMIN_A, True)
    assert tool.allowed_group_ids == []
    assert tool.created_by_user_id == ADMIN_A
    assert tool_id in _listed_ids(ADMIN_B)
    assert tool_id in _bootstrap_tool_ids(ADMIN_B)
    assert tool_access_allowed(store.users[ADMIN_A], tool) is True
    assert tool_access_allowed(store.users[USER], tool) is False
    # Another administrator's Only me connection is not touched.
    assert store.tool_configs[kept_id].only_me is True


def test_a_demotion_leaves_the_persons_other_connections_as_they_were() -> None:
    shared_id = _create(ADMIN_A, only_me=False).json()["id"]
    before = get_store().tool_configs[shared_id].model_dump()
    _demote_admin_a()
    assert get_store().tool_configs[shared_id].model_dump() == before
    assert _tool_update_events(shared_id) == []


def test_the_change_is_recorded_once_with_who_did_it_and_why() -> None:
    tool_id = _create_only_me(ADMIN_A)["id"]
    _demote_admin_a()
    events = _tool_update_events(tool_id)
    assert len(events) == 1
    event = events[0]
    assert event.actor_id == OWNER
    assert event.metadata["only_me"] is False
    assert event.metadata["owner_user_id"] == ADMIN_A
    assert event.metadata["reason"] == "owner_no_longer_workspace_admin"


def test_the_affected_person_is_the_actor_when_nobody_else_is_known() -> None:
    tool_id = _create_only_me(ADMIN_A)["id"]
    store = get_store()
    _transition(store, store.users[ADMIN_A], updated_by="user-gone")
    assert [event.actor_id for event in _tool_update_events(tool_id)] == [ADMIN_A]
    other_id = _create_only_me(ADMIN_B)["id"]
    _transition(store, store.users[ADMIN_B], updated_by=None)
    assert [event.actor_id for event in _tool_update_events(other_id)] == [ADMIN_B]


def test_other_admins_now_see_the_connections_earlier_events() -> None:
    tool_id = _create_only_me(ADMIN_A)["id"]

    def targets() -> set[str]:
        response = client.get("/api/admin/audit-events?limit=1000", headers=headers(ADMIN_B))
        assert response.status_code == 200, response.text
        return {event["target"] for event in response.json()}

    assert tool_id not in targets()
    _demote_admin_a()
    assert tool_id in targets()


# --- Changes that keep it Only me ------------------------------------------------


def test_a_promotion_to_platform_owner_keeps_it_only_me() -> None:
    tool_id = _create_only_me(ADMIN_A)["id"]
    promoted = _change_user(ADMIN_A, role="PLATFORM_OWNER")
    assert promoted.status_code == 200, promoted.text
    tool = get_store().tool_configs[tool_id]
    assert (tool.only_me, tool.owner_user_id) == (True, ADMIN_A)
    assert tool_id not in _listed_ids(ADMIN_B)
    assert _tool_update_events(tool_id) == []


def test_a_platform_owner_who_becomes_that_workspaces_admin_keeps_it_only_me() -> None:
    created = _create(OWNER, tenant_id="tenant-example")
    assert created.status_code == 201, created.text
    tool_id = created.json()["id"]
    store = get_store()
    assert _change_user(ADMIN_A, role="PLATFORM_OWNER").status_code == 200
    _transition(
        store,
        store.users[OWNER],
        role=Role.TENANT_ADMIN,
        tenant_id="tenant-example",
        updated_by=ADMIN_A,
    )
    assert store.users[OWNER].role == Role.TENANT_ADMIN
    assert store.tool_configs[tool_id].only_me is True
    assert _tool_update_events(tool_id) == []


def test_deactivating_or_regrouping_the_owner_keeps_it_only_me() -> None:
    tool_id = _create_only_me(ADMIN_A)["id"]
    assert _change_user(ADMIN_A, group_ids=["group-litigation"]).status_code == 200
    assert _change_user(ADMIN_A, active=False).status_code == 200
    assert get_store().tool_configs[tool_id].only_me is True
    assert _tool_update_events(tool_id) == []


# --- Moving between workspaces ---------------------------------------------------


def test_moving_the_owner_to_another_workspace_opens_it_where_it_lives() -> None:
    tool_id = _create_only_me(ADMIN_A)["id"]
    _add_second_workspace()
    moved = _change_user(ADMIN_A, tenant_id=OTHER_WORKSPACE)
    assert moved.status_code == 200, moved.text
    assert (moved.json()["role"], moved.json()["tenant_id"]) == ("TENANT_ADMIN", OTHER_WORKSPACE)
    tool = get_store().tool_configs[tool_id]
    assert (tool.only_me, tool.owner_user_id) == (False, ADMIN_A)
    # The connection itself never changes workspace.
    assert tool.tenant_id == "tenant-example"
    assert tool_id in _listed_ids(ADMIN_B)
    assert tool_id not in _listed_ids(ADMIN_A)


def test_a_former_platform_owner_administering_a_different_workspace_loses_only_me() -> None:
    created = _create(OWNER, tenant_id="tenant-example")
    tool_id = created.json()["id"]
    _add_second_workspace()
    store = get_store()
    assert _change_user(ADMIN_A, role="PLATFORM_OWNER").status_code == 200
    _transition(
        store,
        store.users[OWNER],
        role=Role.TENANT_ADMIN,
        tenant_id=OTHER_WORKSPACE,
        updated_by=ADMIN_A,
    )
    assert store.tool_configs[tool_id].only_me is False
    assert tool_id in _listed_ids(ADMIN_B)


# --- Refused changes and restarts ------------------------------------------------


@pytest.mark.parametrize(
    ("overrides", "error"),
    [
        ({"expected_role": Role.USER}, SessionUserStateError),
        ({"role": Role.TENANT_ADMIN}, ValueError),
    ],
)
def test_a_refused_change_leaves_the_connection_alone(overrides: dict, error: type[Exception]) -> None:
    tool_id = _create_only_me(ADMIN_A)["id"]
    store = get_store()
    with pytest.raises(error):
        _transition(store, store.users[ADMIN_A], **overrides)
    assert store.tool_configs[tool_id].only_me is True
    assert _tool_update_events(tool_id) == []


def test_the_last_administrator_protection_leaves_the_connection_alone() -> None:
    created = _create(OWNER, tenant_id="tenant-example")
    tool_id = created.json()["id"]
    refused = _change_user(OWNER, role="USER", tenant_id="tenant-example")
    assert refused.status_code == 409, refused.text
    assert get_store().tool_configs[tool_id].only_me is True
    assert _tool_update_events(tool_id) == []


def test_the_opened_connection_survives_a_restart(tmp_path) -> None:
    state_path = tmp_path / "runtime_state.json"
    store = SeedStore(SecretVault("test-secret"), runtime_state_path=str(state_path))
    store.tool_configs["tool-private-notes"] = ToolConfig(
        id="tool-private-notes",
        tenant_id="tenant-example",
        name="Private notes",
        tool_type="mcp",
        only_me=True,
        owner_user_id=ADMIN_A,
        created_by_user_id=ADMIN_A,
    )
    _transition(store, store.users[ADMIN_A])
    # The route that changes a role saves once, after the change.
    store.save_runtime_state()
    store.close()

    restarted = SeedStore(SecretVault("test-secret"), runtime_state_path=str(state_path))
    try:
        assert restarted.users[ADMIN_A].role == Role.USER
        reloaded = restarted.tool_configs["tool-private-notes"]
        assert (reloaded.only_me, reloaded.owner_user_id) == (False, ADMIN_A)
    finally:
        restarted.close()
