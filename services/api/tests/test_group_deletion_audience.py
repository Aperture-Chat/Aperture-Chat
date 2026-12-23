"""Deleting a group never opens what was limited to it.

An empty group list means "everyone" for prompts, skills, and connections, so
taking the last group away has to turn the item off and make it Only me.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.core.policy import assert_tool_access, knowledge_access_allowed, library_item_shared_with
from app.main import app
from app.models.schemas import (
    Group,
    KnowledgeChunk,
    KnowledgeConfig,
    KnowledgeDocument,
    KnowledgeDocumentWall,
    ModelConfig,
    PromptTemplate,
    SkillFile,
    ToolConfig,
    User,
)
from app.repositories.deps import get_store
from app.repositories.seed import SeedStore

client = TestClient(app)
TENANT = "tenant-example"
SEALED, OTHER = "group-sealed", "group-second"
OUTSIDER = "user-jane"


@pytest.fixture(autouse=True)
def store():
    get_store.cache_clear()
    current = get_store()
    for group_id in (SEALED, OTHER):
        current.groups[group_id] = Group(
            id=group_id,
            tenant_id=TENANT,
            name=group_id.title(),
            distinguished_name=f"cn={group_id}",
            entra_object_id=f"entra-{group_id}",
        )
    yield current
    get_store.cache_clear()


def seed_tenant(store: SeedStore, tenant_id: str) -> None:
    store.tenants[tenant_id] = store.tenants[TENANT].model_copy(
        update={"id": tenant_id, "slug": tenant_id, "custom_domain": None}
    )


def headers(user_id: str) -> dict[str, str]:
    return {"x-aperture-user": user_id}


def delete_one(*group_ids: str) -> list[dict[str, Any]]:
    turned_off: list[dict[str, Any]] = []
    for group_id in group_ids:
        response = client.delete(f"/api/admin/groups/{group_id}", headers=headers("user-admin"))
        assert response.status_code == 200, response.text
        turned_off += response.json()["turned_off"]
    return turned_off


def delete_in_bulk(*group_ids: str) -> list[dict[str, Any]]:
    response = client.post(
        "/api/admin/groups/bulk-delete",
        headers=headers("user-admin"),
        json={"group_ids": list(group_ids)},
    )
    assert response.status_code == 200, response.text
    assert response.json()["deleted_group_ids"] == list(group_ids)
    return response.json()["turned_off"]


both_ways = pytest.mark.parametrize("delete_groups", [delete_one, delete_in_bulk])


def prompt(groups: list[str], owner: str | None) -> PromptTemplate:
    return PromptTemplate(
        id="item-sealed", tenant_id=TENANT, name="Sealed", content="words", group_ids=groups, owner_user_id=owner
    )


def skill(groups: list[str], owner: str | None) -> SkillFile:
    return SkillFile(
        id="item-sealed", tenant_id=TENANT, name="Sealed", content="words", group_ids=groups, owner_user_id=owner
    )


def connection(groups: list[str], owner: str | None) -> ToolConfig:
    return ToolConfig(
        id="item-sealed",
        tenant_id=TENANT,
        name="Sealed",
        tool_type="mcp",
        enabled=True,
        allowed_group_ids=groups,
        created_by_user_id=owner,
    )


SHARED_KINDS: list[tuple[str, str, str, Callable[..., Any]]] = [
    ("prompt", "prompt_templates", "promptTemplates", prompt),
    ("skill", "skill_files", "skillFiles", skill),
    ("connection", "tool_configs", "toolConfigs", connection),
]
each_kind = pytest.mark.parametrize(
    ("kind", "collection", "payload_key", "build"), SHARED_KINDS, ids=[kind for kind, *_ in SHARED_KINDS]
)


def seen_by(user_id: str, payload_key: str) -> set[str]:
    bootstrap = client.get("/api/bootstrap", headers=headers(user_id))
    assert bootstrap.status_code == 200
    return {item["id"] for item in bootstrap.json()[payload_key]}


def may_use(user: User, item: Any) -> bool:
    if not isinstance(item, ToolConfig):
        return library_item_shared_with(user, item)
    try:
        assert_tool_access(user, item)
    except HTTPException:
        return False
    return True


@both_ways
@each_kind
def test_an_item_shared_only_with_the_group_is_turned_off_for_everyone_else(
    store: SeedStore, delete_groups, kind: str, collection: str, payload_key: str, build
) -> None:
    item = build([SEALED], "user-drew")
    getattr(store, collection)[item.id] = item
    outsider = store.users[OUTSIDER]
    assert not may_use(outsider, item)

    turned_off = delete_groups(SEALED)

    assert not may_use(outsider, item)
    assert item.id not in seen_by(OUTSIDER, payload_key)
    assert item.id not in seen_by("user-admin", payload_key)
    assert item.id in seen_by("user-drew", payload_key)
    assert (item.only_me, item.owner_user_id, item.enabled) == (True, "user-drew", False)
    expected = {"kind": kind, "id": item.id, "name": "Sealed"}
    assert turned_off == [expected]
    audited = store.audit_events[-1]
    assert audited.action == "admin.group_deleted"
    assert audited.metadata["turned_off"] == [expected]


@both_ways
@each_kind
def test_the_item_stays_shared_until_its_last_group_goes(
    store: SeedStore, delete_groups, kind: str, collection: str, payload_key: str, build
) -> None:
    item = build([SEALED, OTHER], "user-admin")
    getattr(store, collection)[item.id] = item

    assert delete_groups(SEALED) == []
    assert (item.only_me, item.enabled) == (False, True)
    assert [entry["id"] for entry in delete_groups(OTHER)] == [item.id]
    assert (item.only_me, item.enabled) == (True, False)


@each_kind
def test_deleting_every_group_of_an_item_at_once_turns_it_off(
    store: SeedStore, kind: str, collection: str, payload_key: str, build
) -> None:
    item = build([SEALED, OTHER], "user-admin")
    getattr(store, collection)[item.id] = item

    assert [entry["id"] for entry in delete_in_bulk(SEALED, OTHER)] == [item.id]
    assert (item.only_me, item.enabled) == (True, False)


@pytest.mark.parametrize("creator", [None, "user-gone", "user-jane", "user-elsewhere", "user-inactive"])
@each_kind
def test_an_item_nobody_can_keep_goes_to_the_administrator_who_deleted_the_group(
    store: SeedStore, creator: str | None, kind: str, collection: str, payload_key: str, build
) -> None:
    drew = store.users["user-drew"]
    seed_tenant(store, "tenant-other")
    for change in ({"id": "user-inactive", "active": False}, {"id": "user-elsewhere", "tenant_id": "tenant-other"}):
        store.users[change["id"]] = drew.model_copy(update={**change, "email": f"{change['id']}@example.test", "group_ids": []})
    item = build([SEALED], creator)
    getattr(store, collection)[item.id] = item

    delete_one(SEALED)

    assert item.owner_user_id == "user-admin"
    assert item.id in seen_by("user-admin", payload_key)


@both_ways
def test_a_connection_someone_added_for_themselves_goes_back_to_being_theirs(
    store: SeedStore, delete_groups
) -> None:
    tool = connection([SEALED], None)
    tool.owner_user_id = "user-casey"
    store.tool_configs[tool.id] = tool

    assert delete_groups(SEALED) == []

    assert (tool.only_me, tool.enabled) == (False, True)
    assert tool.id not in seen_by(OUTSIDER, "toolConfigs")
    assert tool.id in seen_by("user-casey", "toolConfigs")


@both_ways
def test_a_knowledge_base_and_its_passages_stay_closed(store: SeedStore, delete_groups) -> None:
    config = KnowledgeConfig(
        id="kb-sealed",
        tenant_id=TENANT,
        name="Sealed base",
        source_type="local",
        enabled=True,
        acl_group_ids=[SEALED],
    )
    document = KnowledgeDocument(
        id="doc-sealed",
        knowledge_config_id=config.id,
        tenant_id=TENANT,
        name="sealed.txt",
        source_uri="upload://sealed.txt",
        source_type="local",
        acl_group_ids=[SEALED],
        updated_at="now",
        wall=KnowledgeDocumentWall(source="manual", group_ids=[SEALED]),
    )
    chunk = KnowledgeChunk(
        id="chunk-sealed",
        knowledge_config_id=config.id,
        document_id=document.id,
        tenant_id=TENANT,
        source_name="sealed.txt",
        source_uri="upload://sealed.txt",
        source_type="local",
        text="The sealed merger price is forty dollars.",
        acl_group_ids=[SEALED],
        updated_at="now",
        wall_group_ids=[SEALED],
    )
    # The second entry is for a document whose wall was taken down by hand.
    config.settings = {
        "document_walls": {
            document.id: {"mode": "restricted", "group_ids": [SEALED]},
            "doc-open": {"mode": "open"},
        }
    }
    store.knowledge_configs[config.id] = config
    store.knowledge_documents[config.id] = [document]
    store.knowledge_chunks[config.id] = [chunk]

    assert delete_groups(SEALED) == []

    outsider = store.users[OUTSIDER]
    assert not knowledge_access_allowed(outsider, config)
    assert store.retrieve_knowledge(outsider, [config.id], "sealed merger price") == []
    assert config.id not in seen_by(OUTSIDER, "knowledgeConfigs")
    listed = client.get(f"/api/admin/knowledge-configs/{config.id}/documents", headers=headers(OUTSIDER))
    assert listed.status_code in {403, 404}
    # An ethical wall with no group left is shut, not gone: it screens
    # administrators and the platform owner as well.
    for reader in ("user-admin", "user-owner"):
        assert store.retrieve_knowledge(store.users[reader], [config.id], "sealed merger price") == []
    assert store.knowledge_documents[config.id][0].wall.group_ids == []
    assert store.knowledge_chunks[config.id][0].wall_group_ids == []
    assert config.settings["document_walls"] == {
        document.id: {"mode": "restricted", "group_ids": []},
        "doc-open": {"mode": "open"},
    }


@both_ways
def test_an_agent_and_a_model_shared_with_the_group_reach_nobody_new(store: SeedStore, delete_groups) -> None:
    template = store.models["gpt-4o"]
    agent = template.model_copy(
        update={
            "id": "agent-sealed",
            "tenant_id": TENANT,
            "is_custom": True,
            "created_by": "user-admin",
            "visibility": "group",
            "group_ids": [SEALED],
        }
    )
    model = ModelConfig(
        id="model-sealed",
        provider_id=template.provider_id,
        provider_name=template.provider_name,
        name="Sealed model",
        group_ids=[SEALED],
    )
    store.models[agent.id], store.models[model.id] = agent, model

    assert delete_groups(SEALED) == []

    assert not {agent.id, model.id} & seen_by(OUTSIDER, "models")
    assert agent.group_ids == model.group_ids == []


@both_ways
def test_training_capture_pauses_when_a_group_kept_out_of_it_is_deleted(
    store: SeedStore, delete_groups
) -> None:
    repository = store.data_protection_repository
    policy = repository.training_policy(TENANT)
    repository.save_training_policy(
        policy.model_copy(update={"enabled": True, "excluded_group_ids": [SEALED, OTHER]})
    )

    turned_off = delete_groups(SEALED)

    after = repository.training_policy(TENANT)
    assert after.enabled is False
    assert after.excluded_group_ids == [OTHER]
    assert [entry["kind"] for entry in turned_off] == ["training_capture"]


def test_training_capture_keeps_running_when_the_group_was_never_kept_out(store: SeedStore) -> None:
    repository = store.data_protection_repository
    repository.save_training_policy(
        repository.training_policy(TENANT).model_copy(update={"enabled": True, "excluded_group_ids": [OTHER]})
    )

    assert delete_one(SEALED) == []

    assert repository.training_policy(TENANT).enabled is True


@both_ways
def test_members_of_a_deleted_group_stay_signed_in(store: SeedStore, delete_groups) -> None:
    store.users[OUTSIDER].group_ids.append(SEALED)
    before = dict(store.session_issued_before_ms.items())

    delete_groups(SEALED)

    assert SEALED not in store.users[OUTSIDER].group_ids
    assert dict(store.session_issued_before_ms.items()) == before
