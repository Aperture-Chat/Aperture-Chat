"""A sign-in saved on an "Only me" connection is its owner's own.

It must not pass to other people: not when someone else opens the connection
to the workspace, and not when the owner's account is deleted and the
connection is left to platform owners.
"""

from __future__ import annotations

import json

import pytest

from app.core.security import SecretVault
from app.models.schemas import ToolConfig
from app.repositories.deps import get_store
from app.repositories.seed import SeedStore
from tests.test_tool_only_me import (  # noqa: F401 - reset_store is an autouse fixture
    ADMIN_A,
    ADMIN_B,
    OWNER,
    _create,
    _create_only_me,
    client,
    headers,
    reset_store,
)

PASTED_SECRET = "synthetic-personal-access-value"
OAUTH_SIGN_IN = json.dumps({"access_token": "synthetic-oauth-value", "token_type": "Bearer"})
SIGNED_IN_SETTINGS = {
    "oauth_token_status": "stored",
    "oauth_token_type": "Bearer",
    "oauth_scope": "notes.read",
    "oauth_connected_at": "2026-01-05T10:00:00Z",
}
SIGN_IN_SETUP = {
    "client_id": "client-synthetic",
    "oauth_authorization_url": "https://id.example.com/authorize",
    "oauth_token_url": "https://id.example.com/token",
    "scope": "notes.read",
}


def _patch(tool_id: str, user_id: str, **changes: object):
    return client.patch(f"/api/admin/tool-configs/{tool_id}", headers=headers(user_id), json=changes)


def _sign_in(tool_id: str, user_id: str = ADMIN_A) -> None:
    """Save a secret the way the editor does and store an OAuth sign-in the way
    the provider's return does."""
    saved = _patch(tool_id, user_id, secret_value=PASTED_SECRET, settings=SIGN_IN_SETUP)
    assert saved.status_code == 200, saved.text
    assert saved.json()["secret_set"] is True
    store = get_store()
    store.set_configuration_secret("tool-oauth-token", tool_id, OAUTH_SIGN_IN)
    tool = store.tool_configs[tool_id]
    tool.settings = {**tool.settings, **SIGNED_IN_SETTINGS}


def _signed_in_only_me_tool() -> str:
    tool_id = _create_only_me(ADMIN_A)["id"]
    _sign_in(tool_id)
    return tool_id


def _vault(tool_id: str, store: SeedStore | None = None) -> tuple[str | None, str | None]:
    store = store or get_store()
    return (
        store.configuration_secret("tool", tool_id),
        store.configuration_secret("tool-oauth-token", tool_id),
    )


def _newest_event(tool_id: str):
    return next(event for event in get_store().audit_events_newest_first() if event.target == tool_id)


def _assert_no_sign_in(tool: ToolConfig) -> None:
    assert (tool.secret_set, tool.masked_secret) == (False, None)
    assert not set(SIGNED_IN_SETTINGS) & set(tool.settings)


# --- Someone else opens the connection --------------------------------------------


def test_a_platform_owner_opening_it_removes_the_owners_sign_in() -> None:
    tool_id = _signed_in_only_me_tool()

    opened = _patch(tool_id, OWNER, only_me=False)

    assert opened.status_code == 200, opened.text
    body = opened.json()
    assert (body["only_me"], body["secret_set"], body["masked_secret"]) == (False, False, None)
    assert _vault(tool_id) == (None, None)
    tool = get_store().tool_configs[tool_id]
    _assert_no_sign_in(tool)
    event = _newest_event(tool_id)
    assert (event.action, event.actor_id) == ("admin.tool_config_updated", OWNER)
    assert event.metadata["credentials_removed"] is True
    assert PASTED_SECRET not in json.dumps(event.metadata)


def test_settings_the_editor_sends_back_do_not_leave_it_looking_signed_in() -> None:
    tool_id = _signed_in_only_me_tool()
    echoed = dict(get_store().tool_configs[tool_id].settings)
    assert echoed["oauth_token_status"] == "stored"

    opened = _patch(tool_id, OWNER, only_me=False, settings=echoed)

    assert opened.status_code == 200, opened.text
    assert not set(SIGNED_IN_SETTINGS) & set(opened.json()["settings"])
    assert _vault(tool_id) == (None, None)


def test_opening_it_keeps_everything_that_is_not_a_credential() -> None:
    tool_id = _signed_in_only_me_tool()
    before = get_store().tool_configs[tool_id].model_copy(deep=True)

    assert _patch(tool_id, OWNER, only_me=False).status_code == 200

    tool = get_store().tool_configs[tool_id]
    assert {name: tool.settings[name] for name in SIGN_IN_SETUP} == SIGN_IN_SETUP
    assert tool.settings["transport"] == "http"
    for field in ("name", "endpoint_url", "enabled", "approval_required", "allowed_group_ids"):
        assert getattr(tool, field) == getattr(before, field)
    # A former administrator's connection would stay theirs; an administrator's
    # goes back to the workspace, as it did before this rule.
    assert tool.owner_user_id is None


@pytest.mark.parametrize(
    ("actor", "changes", "only_me_after"),
    [(ADMIN_A, {"only_me": False}, False), (OWNER, {"name": "Renamed notes"}, True)],
    ids=["the-owner-opens-their-own", "a-platform-owner-renames-it"],
)
def test_an_update_that_does_not_open_someone_elses_connection_keeps_the_sign_in(
    actor: str, changes: dict, only_me_after: bool
) -> None:
    tool_id = _signed_in_only_me_tool()

    updated = _patch(tool_id, actor, **changes)

    assert updated.status_code == 200, updated.text
    assert (updated.json()["only_me"], updated.json()["secret_set"]) == (only_me_after, True)
    assert _vault(tool_id) == (PASTED_SECRET, OAUTH_SIGN_IN)
    assert get_store().tool_configs[tool_id].settings["oauth_token_status"] == "stored"
    assert "credentials_removed" not in _newest_event(tool_id).metadata


def test_a_new_secret_sent_while_opening_replaces_the_old_sign_in() -> None:
    tool_id = _signed_in_only_me_tool()

    opened = _patch(tool_id, OWNER, only_me=False, secret_value="synthetic-replacement-value")

    assert opened.status_code == 200, opened.text
    assert opened.json()["secret_set"] is True
    assert opened.json()["masked_secret"]
    assert _vault(tool_id) == ("synthetic-replacement-value", None)
    assert "oauth_token_status" not in get_store().tool_configs[tool_id].settings
    assert _newest_event(tool_id).metadata["credentials_removed"] is True


def test_turning_only_me_on_keeps_the_sign_in() -> None:
    tool_id = _create(ADMIN_A, only_me=False).json()["id"]
    _sign_in(tool_id)

    closed = _patch(tool_id, OWNER, only_me=True)

    assert closed.status_code == 200, closed.text
    assert closed.json()["only_me"] is True
    assert _vault(tool_id) == (PASTED_SECRET, OAUTH_SIGN_IN)
    assert "credentials_removed" not in _newest_event(tool_id).metadata


def test_editing_a_shared_connection_keeps_its_sign_in() -> None:
    tool_id = _create(ADMIN_A, only_me=False).json()["id"]
    _sign_in(tool_id)

    edited = _patch(tool_id, OWNER, only_me=False, name="Shared notes")

    assert edited.status_code == 200, edited.text
    assert _vault(tool_id) == (PASTED_SECRET, OAUTH_SIGN_IN)
    assert "credentials_removed" not in _newest_event(tool_id).metadata


def test_opening_a_connection_that_has_no_owner_keeps_what_it_holds() -> None:
    tool_id = _signed_in_only_me_tool()
    get_store().tool_configs[tool_id].owner_user_id = None

    opened = _patch(tool_id, OWNER, only_me=False)

    assert opened.status_code == 200, opened.text
    assert _vault(tool_id) == (PASTED_SECRET, OAUTH_SIGN_IN)
    assert "credentials_removed" not in _newest_event(tool_id).metadata


def test_opening_a_connection_stranded_with_a_former_admin_removes_their_sign_in() -> None:
    from app.models.schemas import Role

    tool_id = _signed_in_only_me_tool()
    # A connection left Only me by a demotion made before demotions opened them.
    get_store().users[ADMIN_A].role = Role.USER

    opened = _patch(tool_id, OWNER, only_me=False)

    assert opened.status_code == 200, opened.text
    assert (opened.json()["only_me"], opened.json()["owner_user_id"]) == (False, ADMIN_A)
    assert _vault(tool_id) == (None, None)
    assert _newest_event(tool_id).metadata["credentials_removed"] is True


# --- The owner stops being an administrator ----------------------------------------


def test_a_demotion_that_opens_the_connection_removes_the_owners_sign_in() -> None:
    from app.core.policy import tool_access_allowed
    from tests.test_only_me_owner_standing import _demote_admin_a

    tool_id = _signed_in_only_me_tool()

    _demote_admin_a()

    store = get_store()
    tool = store.tool_configs[tool_id]
    assert (tool.only_me, tool.owner_user_id, tool.enabled) == (False, ADMIN_A, True)
    # Another administrator can reach the connection now, so nothing is left on
    # it that would let them act as the person who signed it in.
    assert tool_access_allowed(store.users[ADMIN_B], tool) is True
    _assert_no_sign_in(tool)
    assert _vault(tool_id) == (None, None)
    assert {name: tool.settings[name] for name in SIGN_IN_SETUP} == SIGN_IN_SETUP
    event = _newest_event(tool_id)
    assert event.metadata["reason"] == "owner_no_longer_workspace_admin"
    assert event.metadata["credentials_removed"] is True


def test_a_demotion_keeps_the_sign_in_on_the_persons_shared_connection() -> None:
    from tests.test_only_me_owner_standing import _demote_admin_a

    shared_id = _create(ADMIN_A, only_me=False).json()["id"]
    _sign_in(shared_id)

    _demote_admin_a()

    assert _vault(shared_id) == (PASTED_SECRET, OAUTH_SIGN_IN)
    assert get_store().tool_configs[shared_id].secret_set is True


def test_a_sign_in_removed_by_a_demotion_stays_removed_after_a_restart(tmp_path) -> None:
    from app.models.schemas import Role

    store = _file_backed_store(tmp_path / "runtime_state.json")
    tool = _stored_signed_in_tool(store)
    owner = store.users[tool.owner_user_id]
    store.transition_user_access_scope(
        owner,
        expected_role=owner.role,
        expected_tenant_id=owner.tenant_id,
        expected_group_ids=tuple(owner.group_ids),
        expected_active=owner.active,
        role=Role.USER,
        tenant_id=owner.tenant_id,
        group_ids=list(owner.group_ids),
        active=owner.active,
        reason="test-scope-change",
        updated_by=OWNER,
    )
    store.save_runtime_state(urgent=True)

    restarted = _file_backed_store(tmp_path / "runtime_state.json")

    reloaded = restarted.tool_configs[tool.id]
    assert reloaded.only_me is False
    _assert_no_sign_in(reloaded)
    assert _vault(tool.id, restarted) == (None, None)


# --- The owner's account is deleted ------------------------------------------------


def test_deleting_the_owner_removes_the_sign_in_from_their_only_me_connection() -> None:
    tool_id = _signed_in_only_me_tool()

    deleted = client.delete(f"/api/admin/users/{ADMIN_A}", headers=headers(OWNER))

    assert deleted.status_code == 200, deleted.text
    orphan = get_store().tool_configs[tool_id]
    assert (orphan.only_me, orphan.owner_user_id, orphan.enabled) == (True, None, False)
    _assert_no_sign_in(orphan)
    assert _vault(tool_id) == (None, None)
    assert {name: orphan.settings[name] for name in SIGN_IN_SETUP} == SIGN_IN_SETUP


def test_deleting_the_owner_keeps_the_sign_in_on_their_shared_connection() -> None:
    shared_id = _create(ADMIN_A, only_me=False).json()["id"]
    _sign_in(shared_id)
    others_id = _create_only_me(ADMIN_B)["id"]
    _sign_in(others_id, ADMIN_B)

    deleted = client.delete(f"/api/admin/users/{ADMIN_A}", headers=headers(OWNER))

    assert deleted.status_code == 200, deleted.text
    store = get_store()
    shared = store.tool_configs[shared_id]
    assert (shared.secret_set, shared.created_by_user_id) == (True, None)
    assert shared.settings["oauth_token_status"] == "stored"
    assert _vault(shared_id) == (PASTED_SECRET, OAUTH_SIGN_IN)
    assert _vault(others_id) == (PASTED_SECRET, OAUTH_SIGN_IN)
    assert store.tool_configs[others_id].secret_set is True


def test_declining_an_access_request_removes_the_sign_in_the_same_way() -> None:
    store = get_store()
    requester = store.users[ADMIN_A].model_copy(
        update={
            "id": "user-pending",
            "email": "pending.person@example.com",
            "entra_object_id": None,
            "active": False,
            "access_request_status": "pending",
        }
    )
    store.users[requester.id] = requester
    tool_id = _create_only_me(ADMIN_A)["id"]
    _sign_in(tool_id)
    store.tool_configs[tool_id].owner_user_id = requester.id

    declined = client.delete(f"/api/admin/access-requests/{requester.id}", headers=headers(OWNER))

    assert declined.status_code == 200, declined.text
    _assert_no_sign_in(store.tool_configs[tool_id])
    assert _vault(tool_id) == (None, None)


# --- Restarts -----------------------------------------------------------------------


def _file_backed_store(state_path) -> SeedStore:
    return SeedStore(SecretVault("test-secret"), runtime_state_path=str(state_path))


def _stored_signed_in_tool(store: SeedStore) -> ToolConfig:
    tool = ToolConfig(
        id="tool-private-notes",
        tenant_id="tenant-example",
        name="Private notes",
        tool_type="mcp",
        only_me=True,
        owner_user_id=ADMIN_A,
        created_by_user_id=ADMIN_A,
        settings={"transport": "http", **SIGN_IN_SETUP, **SIGNED_IN_SETTINGS},
    )
    store.tool_configs[tool.id] = tool
    tool.masked_secret = store.set_configuration_secret("tool", tool.id, PASTED_SECRET)
    tool.secret_set = True
    store.set_configuration_secret("tool-oauth-token", tool.id, OAUTH_SIGN_IN)
    return tool


def test_a_removed_sign_in_stays_removed_after_a_restart(tmp_path) -> None:
    state_path = tmp_path / "runtime_state.json"
    store = _file_backed_store(state_path)
    tool = _stored_signed_in_tool(store)
    store.forget_tool_credentials(tool)
    store.close()

    restarted = _file_backed_store(state_path)
    try:
        reloaded = restarted.tool_configs[tool.id]
        _assert_no_sign_in(reloaded)
        assert _vault(tool.id, restarted) == (None, None)
    finally:
        restarted.close()


def test_a_deleted_owners_sign_in_stays_removed_after_a_restart(tmp_path) -> None:
    state_path = tmp_path / "runtime_state.json"
    store = _file_backed_store(state_path)
    tool = _stored_signed_in_tool(store)
    store.delete_user_account(ADMIN_A, updated_by=OWNER)
    store.save_runtime_state()
    store.close()

    restarted = _file_backed_store(state_path)
    try:
        reloaded = restarted.tool_configs[tool.id]
        assert (reloaded.only_me, reloaded.owner_user_id, reloaded.enabled) == (True, None, False)
        _assert_no_sign_in(reloaded)
        assert _vault(tool.id, restarted) == (None, None)
    finally:
        restarted.close()
