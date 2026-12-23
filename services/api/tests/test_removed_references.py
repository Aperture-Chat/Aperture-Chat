"""Removing a record must never leave the workspace unable to save.

Every save writes the whole configuration and checks every reference in it, so
one automation, agent, or sign-in rule that still pointed at a removed record
used to stop saves for everyone, in every workspace.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import httpx
import pytest
from app.core.model_discovery import DiscoveredModel
from app.main import app
from app.models.schemas import (
    Automation,
    AutomationStep,
    CompanionMemory,
    ModelConfig,
    Tenant,
)
from app.repositories.deps import get_store
from app.repositories.seed import SeedStore
from fastapi.testclient import TestClient

client = TestClient(app, raise_server_exceptions=False)

TENANT = "tenant-example"
OTHER_TENANT = "tenant-two"
AGENT = "agent-contract-helper"


@pytest.fixture(autouse=True)
def reset_store():
    get_store.cache_clear()
    yield
    get_store.cache_clear()


def _as(user_id: str) -> dict[str, str]:
    return {"x-aperture-user": user_id}


def _assert_everyone_can_save() -> None:
    owner = client.patch("/api/auth/profile", json={"bio": "saved"}, headers=_as("user-owner"))
    member = client.patch("/api/auth/profile", json={"bio": "saved"}, headers=_as("user-jane"))
    assert (owner.status_code, member.status_code) == (200, 200)
    store = get_store()
    snapshot = store.identity_config_repository.load_active_snapshot()
    assert snapshot is not None
    saved = {user.id: user.bio for user in snapshot.collections["users"]}
    assert (saved["user-owner"], saved["user-jane"]) == ("saved", "saved")


def _created(path: str, body: dict[str, Any], user_id: str = "user-owner") -> dict[str, Any]:
    response = client.post(path, headers=_as(user_id), json=body)
    assert response.status_code == 201, response.text
    return response.json()


def _add_agent(store: SeedStore, **fields: Any) -> ModelConfig:
    _created(
        "/api/admin/agent-profiles",
        {
            "id": AGENT,
            "tenant_id": TENANT,
            "provider_id": "provider-openai",
            "name": "Contract helper",
            "upstream_model_id": "gpt-4o-mini",
            "visibility": "organization",
            "platform_enabled": True,
            **fields,
        },
    )
    return store.models[AGENT]


def _add_automation(
    store: SeedStore,
    model_id: str,
    *,
    automation_id: str = "automation-weekly",
    enabled: bool = True,
    created_by: str = "user-jane",
) -> Automation:
    automation = Automation(
        id=automation_id,
        tenant_id=TENANT,
        name="Weekly summary",
        weekly_day="monday",
        time_of_day="09:00",
        prompt="Summarize the week.",
        steps=[AutomationStep(model_id=model_id, instruction="Summarize")],
        enabled=enabled,
        created_by=created_by,
    )
    store.automations[automation.id] = automation
    store.save_runtime_state()
    return automation


def _add_other_tenant(store: SeedStore) -> None:
    store.tenants[OTHER_TENANT] = Tenant(id=OTHER_TENANT, name="Second Firm", slug="second-firm")
    store.save_runtime_state()


def _add_member(user_id: str = "user-leaver") -> str:
    _created(
        "/api/admin/users",
        {
            "id": user_id,
            "email": f"{user_id}@example.com",
            "display_name": "Lee Leaver",
            "role": "USER",
            "tenant_id": TENANT,
        },
    )
    return user_id


def _delete_agent_as_admin() -> httpx.Response:
    return client.delete(f"/api/admin/agent-profiles/{AGENT}", headers=_as("user-owner"))


def _delete_agent_as_owner() -> httpx.Response:
    return client.delete(f"/api/platform/models/{AGENT}", headers=_as("user-owner"))


@pytest.mark.parametrize("delete_agent", [_delete_agent_as_admin, _delete_agent_as_owner])
def test_deleting_an_agent_pauses_the_automations_that_used_it(
    delete_agent: Callable[[], httpx.Response],
) -> None:
    store = get_store()
    _add_agent(store)
    _add_automation(store, AGENT)
    untouched = _add_automation(store, "gpt-4o-mini", automation_id="automation-other")

    provider = store.providers["provider-openai"]
    counts = (provider.model_count, provider.enabled_model_count)

    response = delete_agent()

    assert response.status_code == 200, response.text
    assert AGENT not in store.models
    assert (provider.model_count, provider.enabled_model_count) == (counts[0] - 1, counts[1] - 1)
    listed = client.get("/api/automations", headers=_as("user-jane")).json()
    paused = next(item for item in listed if item["id"] == "automation-weekly")
    assert paused["enabled"] is False
    assert paused["next_run_at"] is None
    # The person who made it is told what happened, by name, and what to do.
    assert "Contract helper" in paused["last_run_status"]
    assert "Contract helper" in paused["run_history"][0]["detail"]
    assert store.automations[untouched.id].enabled is True
    events = [item for item in store.audit_events if item.action == "automation.auto_paused"]
    assert [(event.target, event.actor_id) for event in events] == [
        ("automation-weekly", "user-owner")
    ]
    _assert_everyone_can_save()


def test_a_paused_automation_can_be_repointed_and_turned_back_on() -> None:
    store = get_store()
    _add_agent(store)
    _add_automation(store, AGENT, created_by="user-owner")
    _delete_agent_as_admin()

    still_broken = client.patch(
        "/api/automations/automation-weekly", headers=_as("user-owner"), json={"enabled": True}
    )
    repaired = client.patch(
        "/api/automations/automation-weekly",
        headers=_as("user-owner"),
        json={"enabled": True, "steps": [{"model_id": "gpt-4o-mini", "instruction": "Go"}]},
    )

    assert 400 <= still_broken.status_code < 500
    assert repaired.status_code == 200, repaired.text
    assert repaired.json()["enabled"] is True


def test_deleting_an_agent_leaves_an_already_paused_automation_as_it_was() -> None:
    store = get_store()
    _add_agent(store)
    _add_automation(store, AGENT, enabled=False)

    assert _delete_agent_as_admin().status_code == 200

    automation = store.automations["automation-weekly"]
    assert (automation.enabled, automation.last_run_status, automation.run_history) == (
        False,
        None,
        [],
    )
    _assert_everyone_can_save()


@pytest.mark.parametrize("delete_agent", [_delete_agent_as_admin, _delete_agent_as_owner])
def test_deleting_an_agent_forgets_what_its_companion_remembered(
    delete_agent: Callable[[], httpx.Response],
) -> None:
    store = get_store()
    _add_agent(store)
    store.companion_memories["memory-1"] = CompanionMemory(
        id="memory-1",
        tenant_id=TENANT,
        profile_id=AGENT,
        content="Prefers short answers.",
        created_by="user-jane",
        created_at="2026-12-01T00:00:00Z",
    )
    store.save_runtime_state()

    assert delete_agent().status_code == 200
    assert store.companion_memories == {}
    _assert_everyone_can_save()


@pytest.mark.parametrize(
    ("surface", "sync_path"),
    [
        ("platform", "/api/platform/providers/provider-openrouter/sync-models"),
        ("admin", "/api/admin/model-access-sync"),
    ],
)
def test_a_model_sync_that_drops_a_model_pauses_its_automations(
    monkeypatch: pytest.MonkeyPatch, surface: str, sync_path: str
) -> None:
    store = get_store()
    store.create_provider_key(
        key_id="key-openrouter",
        provider=store.providers["provider-openrouter"],
        name="OpenRouter",
        environment="Production",
        status="Active",
        expires="Not set",
        secret_value="placeholder-value",
    )
    store.models["model-retired"] = ModelConfig(
        id="model-retired",
        provider_id="provider-openrouter",
        provider_name="OpenRouter",
        name="Retired Model",
        upstream_model_id="vendor/retired",
        platform_enabled=True,
    )
    _add_automation(store, "model-retired")
    monkeypatch.setattr(
        f"app.routes.{surface}.discover_provider_models",
        lambda provider, secret: ([DiscoveredModel("openai/gpt-5.5", "GPT-5.5", 1000, "")], "models"),
    )
    monkeypatch.setattr(
        "app.routes.platform._validate_provider_runtime",
        lambda store, provider, **_: store.models["gpt-4o-mini"],
    )

    response = client.post(sync_path, headers=_as("user-owner"))

    assert response.status_code == 200, response.text
    assert "model-retired" not in store.models
    automation = store.automations["automation-weekly"]
    assert automation.enabled is False
    assert "Retired Model" in (automation.last_run_status or "")
    _assert_everyone_can_save()


@pytest.mark.parametrize(
    "path", [f"/api/admin/agent-profiles/{AGENT}", f"/api/platform/models/{AGENT}"]
)
def test_moving_an_agent_names_what_still_needs_it(path: str) -> None:
    store = get_store()
    _add_other_tenant(store)
    _add_agent(store)
    _add_automation(store, AGENT)

    response = client.patch(
        path, headers=_as("user-owner"), json={"tenant_id": OTHER_TENANT, "group_ids": []}
    )

    assert response.status_code == 409
    assert "Weekly summary" in response.json()["detail"]
    assert store.models[AGENT].tenant_id == TENANT
    assert store.automations["automation-weekly"].enabled is True
    _assert_everyone_can_save()


def test_an_agent_nobody_depends_on_can_be_moved() -> None:
    store = get_store()
    _add_other_tenant(store)
    _add_agent(store)
    _add_automation(store, "gpt-4o-mini")

    response = client.patch(
        f"/api/admin/agent-profiles/{AGENT}",
        headers=_as("user-owner"),
        json={"tenant_id": OTHER_TENANT, "group_ids": []},
    )

    assert response.status_code == 200, response.text
    assert store.models[AGENT].tenant_id == OTHER_TENANT
    _assert_everyone_can_save()


def _remember(store: SeedStore) -> None:
    store.companion_memories["memory-1"] = CompanionMemory(
        id="memory-1",
        tenant_id=TENANT,
        profile_id=AGENT,
        content="Prefers short answers.",
        created_by="user-jane",
        created_at="2026-12-01T00:00:00Z",
    )
    store.save_runtime_state()


@pytest.mark.parametrize(
    "path", [f"/api/admin/agent-profiles/{AGENT}", f"/api/platform/models/{AGENT}"]
)
def test_an_agent_in_use_can_still_be_edited_where_it_is(path: str) -> None:
    store = get_store()
    _add_agent(store)
    _add_automation(store, AGENT)
    _remember(store)

    response = client.patch(
        path, headers=_as("user-owner"), json={"tenant_id": TENANT, "name": "Contract reader"}
    )

    assert response.status_code == 200, response.text
    assert store.models[AGENT].name == "Contract reader"


@pytest.mark.parametrize(
    "path", [f"/api/admin/agent-profiles/{AGENT}", f"/api/platform/models/{AGENT}"]
)
def test_moving_an_agent_never_carries_companion_memory_to_another_firm(path: str) -> None:
    store = get_store()
    _add_other_tenant(store)
    _add_agent(store)
    _remember(store)

    response = client.patch(
        path, headers=_as("user-owner"), json={"tenant_id": OTHER_TENANT, "group_ids": []}
    )

    assert response.status_code == 409
    assert "remember" in response.json()["detail"]
    _assert_everyone_can_save()


def test_deleting_a_group_removes_it_from_sign_in_rules() -> None:
    store = get_store()
    group = _created("/api/admin/groups", {"name": "Tax"}, "user-admin")
    config = _created(
        "/api/admin/sso-configs",
        {
            "tenant_id": TENANT,
            "provider": "generic",
            "issuer_url": "https://login.example.com",
            "client_id": "client",
            "mapped_groups": {"claim-tax": group["id"], "claim-hr": "group-hr"},
        },
    )

    response = client.delete(f"/api/admin/groups/{group['id']}", headers=_as("user-admin"))

    assert response.status_code == 200, response.text
    assert store.sso_configs[config["id"]].mapped_groups == {"claim-hr": "group-hr"}
    _assert_everyone_can_save()


def test_a_sign_in_rule_cannot_name_a_group_that_does_not_exist() -> None:
    store = get_store()
    before = set(store.sso_configs)
    body = {
        "tenant_id": TENANT,
        "provider": "generic",
        "issuer_url": "https://login.example.com",
        "client_id": "client",
        "mapped_groups": {"claim": "group-missing"},
    }

    created = client.post("/api/admin/sso-configs", headers=_as("user-owner"), json=body)
    updated = client.patch(
        "/api/admin/sso-configs/sso-entra-example",
        headers=_as("user-owner"),
        json={"mapped_groups": {"claim": "group-missing"}},
    )

    assert 400 <= created.status_code < 500
    assert 400 <= updated.status_code < 500
    assert set(store.sso_configs) == before
    _assert_everyone_can_save()


def _own_a_knowledge_base(store: SeedStore, user_id: str) -> str:
    return _created(
        "/api/admin/knowledge-configs",
        {
            "tenant_id": TENANT,
            "name": "Lee's research",
            "source_type": "upload",
            "owner_user_id": user_id,
        },
    )["id"]


def _sign_in_to_a_connector(store: SeedStore, user_id: str) -> str:
    config_id = next(
        item.id for item in store.connector_configs.values() if item.tenant_id == TENANT
    )
    record_id = f"{config_id}:{user_id}"
    store.set_configuration_secret("connector-user-oauth", record_id, "sign-in-token")
    return record_id


def _delete_member(user_id: str) -> httpx.Response:
    return client.delete(f"/api/admin/users/{user_id}", headers=_as("user-owner"))


def _move_member(user_id: str) -> httpx.Response:
    return client.patch(
        f"/api/admin/users/{user_id}",
        headers=_as("user-owner"),
        json={"tenant_id": OTHER_TENANT, "group_ids": []},
    )


@pytest.mark.parametrize("leave", [_delete_member, _move_member])
def test_a_person_who_leaves_hands_their_knowledge_to_administrators(
    leave: Callable[[str], httpx.Response],
) -> None:
    store = get_store()
    _add_other_tenant(store)
    member = _add_member()
    base_id = _own_a_knowledge_base(store, member)
    colleagues_base = _own_a_knowledge_base(store, "user-jane")

    response = leave(member)

    assert response.status_code == 200, response.text
    base = store.knowledge_configs[base_id]
    assert (base.owner_user_id, base.acl_group_ids) == (None, [])
    assert store.knowledge_configs[colleagues_base].owner_user_id == "user-jane"

    def sees_it(user_id: str) -> bool:
        payload = client.get("/api/bootstrap", headers=_as(user_id)).json()
        return base_id in {item["id"] for item in payload["knowledgeConfigs"]}

    assert sees_it("user-admin") is True
    assert sees_it("user-jane") is False
    _assert_everyone_can_save()


@pytest.mark.parametrize("leave", [_delete_member, _move_member])
def test_a_person_who_leaves_takes_their_connector_sign_ins_with_them(
    leave: Callable[[str], httpx.Response],
) -> None:
    store = get_store()
    _add_other_tenant(store)
    member = _add_member()
    theirs = _sign_in_to_a_connector(store, member)
    someone_elses = _sign_in_to_a_connector(store, "user-jane")

    response = leave(member)

    assert response.status_code == 200, response.text
    assert store.configuration_secret("connector-user-oauth", theirs) is None
    assert store.configuration_secret("connector-user-oauth", someone_elses) == "sign-in-token"
    _assert_everyone_can_save()


@pytest.mark.parametrize(
    ("path", "agent_field", "body"),
    [
        ("/api/admin/knowledge-configs", "knowledge_config_ids", {"name": "K", "source_type": "upload"}),
        (
            "/api/admin/tool-configs",
            "tool_config_ids",
            {"name": "T", "tool_type": "mcp", "settings": {"transport": "http"}},
        ),
        ("/api/admin/prompt-templates", "prompt_template_ids", {"name": "P", "content": "text"}),
        ("/api/admin/skill-files", "skill_file_ids", {"name": "S", "content": "text"}),
        (
            "/api/admin/content-filters",
            "content_filter_ids",
            {
                "name": "F",
                "rules": [{"id": "r", "label": "l", "pattern": "abc", "action": "redact"}],
            },
        ),
        ("/api/admin/groups", "group_ids", {"name": "G"}),
    ],
)
def test_removing_something_attached_to_an_agent_detaches_it(
    path: str, agent_field: str, body: dict[str, Any]
) -> None:
    store = get_store()
    attached = _created(path, {**body, "tenant_id": TENANT})["id"]
    agent = _add_agent(store, **{agent_field: [attached]})
    assert getattr(agent, agent_field) == [attached]

    response = client.delete(f"{path}/{attached}", headers=_as("user-owner"))

    assert response.status_code == 200, response.text
    assert getattr(store.models[AGENT], agent_field) == []
    _assert_everyone_can_save()
