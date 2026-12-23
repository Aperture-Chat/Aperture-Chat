"""When a save fails, the workspace keeps running on what was last saved.

A change that never reached the database must not stay in memory: people would
act on it, a retry would make a second copy, and it would be gone after a
restart.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import httpx
import pytest
from app.main import app
from app.repositories.deps import get_store
from app.repositories.identity_config_sql import IdentityConfigSnapshotConflict
from app.repositories.seed import SeedStore
from fastapi.testclient import TestClient

client = TestClient(app, raise_server_exceptions=False)

TENANT = "tenant-example"
OWNER = {"x-aperture-user": "user-owner"}


class DatabaseDown(RuntimeError):
    pass


@pytest.fixture(autouse=True)
def reset_store():
    get_store.cache_clear()
    yield
    get_store.cache_clear()


def _fail_saves(monkeypatch: pytest.MonkeyPatch, store: SeedStore, *, reads_too: bool = False) -> None:
    def down(*_args: Any, **_kwargs: Any) -> Any:
        raise DatabaseDown

    repository = store.identity_config_repository
    monkeypatch.setattr(repository, "replace_active_snapshot", down)
    monkeypatch.setattr(repository, "replace_active_snapshot_with_cleanup_job", down)
    if reads_too:
        monkeypatch.setattr(repository, "load_active_snapshot", down)


def _knowledge_base(**fields: Any) -> str:
    response = client.post(
        "/api/admin/knowledge-configs",
        headers=OWNER,
        json={"tenant_id": TENANT, "name": "Research", "source_type": "upload", **fields},
    )
    assert response.status_code == 201, response.text
    config_id = response.json()["id"]
    added = client.post(
        f"/api/knowledge/{config_id}/web-sources",
        headers=OWNER,
        json={"url": "https://example.com/a", "name": "Page", "text": "Retainer terms and fees."},
    )
    assert added.status_code == 200, added.text
    return config_id


def _rename_profile(_: str) -> httpx.Response:
    return client.patch("/api/auth/profile", headers=OWNER, json={"bio": "never saved"})


def _add_prompt(_: str) -> httpx.Response:
    return client.post(
        "/api/admin/prompt-templates",
        headers=OWNER,
        json={"tenant_id": TENANT, "name": "Prompt", "content": "text"},
    )


def _add_group(_: str) -> httpx.Response:
    return client.post("/api/admin/groups", headers=OWNER, json={"tenant_id": TENANT, "name": "Tax"})


def _delete_group(_: str) -> httpx.Response:
    return client.delete("/api/admin/groups/group-litigation", headers=OWNER)


def _delete_user(_: str) -> httpx.Response:
    return client.delete("/api/admin/users/user-casey", headers=OWNER)


def _share_base(config_id: str) -> httpx.Response:
    return client.patch(
        f"/api/admin/knowledge-configs/{config_id}",
        headers=OWNER,
        json={"acl_group_ids": ["group-hr"]},
    )


def _delete_base(config_id: str) -> httpx.Response:
    return client.delete(f"/api/admin/knowledge-configs/{config_id}", headers=OWNER)


def _change_policy(_: str) -> httpx.Response:
    return client.patch(
        "/api/platform/settings", headers=OWNER, json={"tenant_admins_can_create_admins": True}
    )


CHANGES = [
    _rename_profile,
    _add_prompt,
    _add_group,
    _delete_group,
    _delete_user,
    _share_base,
    _delete_base,
    _change_policy,
]


@pytest.mark.parametrize("database_readable", [True, False])
@pytest.mark.parametrize("change", CHANGES)
def test_a_change_the_database_refused_is_not_kept(
    monkeypatch: pytest.MonkeyPatch,
    change: Callable[[str], httpx.Response],
    database_readable: bool,
) -> None:
    store = get_store()
    config_id = _knowledge_base(acl_group_ids=["group-litigation"])
    before = store._identity_config_v4_payload()
    with monkeypatch.context() as outage:
        _fail_saves(outage, store, reads_too=not database_readable)
        failed = change(config_id)

    assert failed.status_code >= 500
    assert store._identity_config_v4_payload() == before

    # Once the database is back, the same change goes through and lasts.
    assert change(config_id).status_code in {200, 201}
    snapshot = store.identity_config_repository.load_active_snapshot()
    assert snapshot is not None
    assert {user.id for user in snapshot.collections["users"]} == set(store.users)
    assert {item.id for item in snapshot.collections["prompt_templates"]} == set(
        store.prompt_templates
    )


def test_a_refused_record_can_be_retried_without_leaving_a_copy() -> None:
    store = get_store()
    before = set(store.prompt_templates)
    body = {"tenant_id": TENANT, "name": "Prompt", "content": "text"}

    # An id this long cannot be stored, so the save itself refuses it.
    refused = client.post("/api/admin/prompt-templates", headers=OWNER, json={**body, "id": "x" * 400})
    retried = client.post("/api/admin/prompt-templates", headers=OWNER, json=body)

    assert refused.status_code >= 400
    assert retried.status_code == 201, retried.text
    assert set(store.prompt_templates) - before == {retried.json()["id"]}


def test_records_in_use_stay_the_same_objects(monkeypatch: pytest.MonkeyPatch) -> None:
    """Requests running at that moment check they still hold the current record."""
    store = get_store()
    owner, settings = store.users["user-owner"], store.platform_settings
    with monkeypatch.context() as outage:
        _fail_saves(outage, store)
        _rename_profile("")

    assert store.users["user-owner"] is owner
    assert store.platform_settings is settings
    assert owner.bio != "never saved"
    # The restored record is live: changing it must not alter what was saved.
    owner.bio = "changed later"
    with monkeypatch.context() as outage:
        _fail_saves(outage, store)
        _rename_profile("")
    assert owner.bio not in {"changed later", "never saved"}


def test_a_failed_unwall_leaves_the_document_walled(monkeypatch: pytest.MonkeyPatch) -> None:
    store = get_store()
    config_id = _knowledge_base(acl_group_ids=["group-litigation", "group-hr"])
    document = store.knowledge_documents_for(config_id)[0]
    path = f"/api/knowledge/{config_id}/documents/{document.id}/access"
    walled = client.put(path, headers=OWNER, json={"mode": "restricted", "group_ids": ["group-hr"]})
    assert walled.status_code == 200, walled.text

    with monkeypatch.context() as outage:
        _fail_saves(outage, store)
        opened = client.put(path, headers=OWNER, json={"mode": "open", "group_ids": []})

    assert opened.status_code >= 500
    indexed = store.vector_store.chunks_for(config_id)
    assert indexed
    assert [chunk.wall_group_ids for chunk in indexed] == [["group-hr"]] * len(indexed)
    assert store.knowledge_documents_for(config_id)[0].wall is not None


def test_a_group_that_could_not_be_deleted_still_opens_the_files_that_name_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    store = get_store()
    config_id = _knowledge_base()
    config = store.knowledge_configs[config_id]
    document = store.knowledge_documents_for(config_id)[0].model_copy(
        update={"metadata": {"Ethical wall": "group-litigation"}}
    )
    store.append_knowledge_sources(
        config,
        [document],
        store.knowledge_chunks_for(config_id),
        synced_at="now",
        provider_status="live",
        provider_message="Added",
    )
    walled = [chunk.wall_group_ids for chunk in store.vector_store.chunks_for(config_id)]
    assert walled == [["group-litigation"]]

    with monkeypatch.context() as outage:
        _fail_saves(outage, store)
        assert _delete_group("").status_code >= 500

    assert "group-litigation" in store.groups
    assert [chunk.wall_group_ids for chunk in store.vector_store.chunks_for(config_id)] == walled


def test_a_failed_share_leaves_the_index_unshared(monkeypatch: pytest.MonkeyPatch) -> None:
    store = get_store()
    config_id = _knowledge_base(acl_group_ids=["group-litigation"])
    with monkeypatch.context() as outage:
        _fail_saves(outage, store)
        assert _share_base(config_id).status_code >= 500

    assert store.knowledge_configs[config_id].acl_group_ids == ["group-litigation"]
    indexed = store.vector_store.chunks_for(config_id)
    assert [chunk.acl_group_ids for chunk in indexed] == [["group-litigation"]] * len(indexed)


def test_the_trail_says_a_recorded_change_was_not_saved(monkeypatch: pytest.MonkeyPatch) -> None:
    store = get_store()
    with monkeypatch.context() as outage:
        _fail_saves(outage, store)
        _delete_group("")

    events = {event.action: event for event in store.audit_events}
    correction = events["audit.change_not_saved"]
    assert correction.actor_id == "user-owner"
    assert correction.metadata["audit_event_id"] == events["admin.group_deleted"].id
    assert correction.metadata["action"] == "admin.group_deleted"


def test_losing_a_race_still_loads_the_winner(monkeypatch: pytest.MonkeyPatch) -> None:
    store = get_store()

    def lost(*_args: Any, **_kwargs: Any) -> Any:
        raise IdentityConfigSnapshotConflict("another process saved first")

    with monkeypatch.context() as race:
        race.setattr(store.identity_config_repository, "replace_active_snapshot", lost)
        assert _rename_profile("").status_code >= 400

    assert store.users["user-owner"].bio != "never saved"
    assert _rename_profile("").status_code == 200
