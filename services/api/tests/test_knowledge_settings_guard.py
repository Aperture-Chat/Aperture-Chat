"""A knowledge base's stored API credentials reach only the API they were saved for."""

from __future__ import annotations

import json
from typing import Any

import app.core.api_source_fetch as api_fetch
import httpx
import pytest
from app.core.knowledge_folders import REMOVED_FOLDER_PATHS_KEY
from app.core.knowledge_settings import SERVER_OWNED_SETTINGS
from app.core.knowledge_walls import DOCUMENT_WALLS_SETTING
from app.core.site_crawl import LINKED_SOURCES_KEY
from app.main import app
from app.models.schemas import KnowledgeConfig, Role, Tenant, User
from app.repositories.deps import get_store
from app.routes import knowledge as knowledge_route
from fastapi.testclient import TestClient

client = TestClient(app)

KEY = "synthetic-billing-key"
HEADER_SECRET = "synthetic-header-token"
VICTIM = "knowledge-billing"
ADMIN = "user-admin"
AUTHOR = "user-jane"
OTHER_ADMIN = "user-other-admin"


@pytest.fixture(autouse=True)
def reset_store():
    get_store.cache_clear()
    yield
    get_store.cache_clear()


@pytest.fixture
def seen(monkeypatch: pytest.MonkeyPatch) -> list[httpx.Request]:
    """Every request an API source sends, answered without leaving this computer."""
    requests: list[httpx.Request] = []

    def answer(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(200, json={"invoices": [{"matter": "Harbor", "total": 10}]})

    monkeypatch.setattr(api_fetch, "validate_public_url", lambda _url: None)
    fetch = api_fetch.fetch_api_source
    monkeypatch.setattr(
        knowledge_route,
        "fetch_api_source",
        lambda request, **options: fetch(request, transport=httpx.MockTransport(answer), **options),
    )
    return requests


def _as(user_id: str) -> dict[str, str]:
    return {"x-aperture-user": user_id}


def _base(config_id: str, owner: str, tenant_id: str = "tenant-example") -> KnowledgeConfig:
    config = KnowledgeConfig(
        id=config_id, tenant_id=tenant_id, name=config_id, source_type="upload", owner_user_id=owner
    )
    get_store().knowledge_configs[config_id] = config
    return config


def _connect_billing_api(config_id: str = VICTIM) -> dict[str, Any]:
    """The administrator connects an API with a key; returns the saved source."""
    response = client.post(
        f"/api/knowledge/{config_id}/api-sources",
        headers=_as(ADMIN),
        json={
            "name": "Billing API",
            "base_url": "https://billing.example.test",
            "path": "/invoices",
            "headers": f"X-Client-Token: {HEADER_SECRET}",
            "auth_type": "api-key",
            "secret_value": KEY,
        },
    )
    assert response.status_code == 200, response.text
    return get_store().knowledge_configs[config_id].settings[LINKED_SOURCES_KEY][-1]


def _stolen(source: dict[str, Any]) -> dict[str, Any]:
    """The same source, pointed at someone else's server."""
    return {**source, "document_id": "doc-api-mine", "base_url": "https://attacker.example.test"}


def _grant_authoring() -> None:
    store = get_store()
    for group_id in store.users[AUTHOR].group_ids:
        store.groups[group_id].permissions.update(knowledge_authoring=True, api_source_authoring=True)


def _another_workspace() -> None:
    store = get_store()
    store.tenants["tenant-other"] = Tenant(id="tenant-other", name="Other Org", slug="other-org")
    store.users[OTHER_ADMIN] = User(
        id=OTHER_ADMIN,
        tenant_id="tenant-other",
        email="admin@other.example",
        display_name="Other Admin",
        role=Role.TENANT_ADMIN,
        auth_method="local",
    )


def _hosts(requests: list[httpx.Request]) -> set[str]:
    return {request.url.host for request in requests}


def test_the_guard_covers_what_other_modules_keep_in_the_settings() -> None:
    assert {LINKED_SOURCES_KEY, REMOVED_FOLDER_PATHS_KEY, DOCUMENT_WALLS_SETTING} <= SERVER_OWNED_SETTINGS


def test_an_author_cannot_point_another_bases_key_at_their_own_server(seen: list[httpx.Request]) -> None:
    _base(VICTIM, ADMIN)
    source = _connect_billing_api()
    _grant_authoring()
    _base("knowledge-jane", AUTHOR)

    response = client.patch(
        "/api/admin/knowledge-configs/knowledge-jane",
        headers=_as(AUTHOR),
        json={"settings": {LINKED_SOURCES_KEY: [_stolen(source)]}},
    )
    client.post("/api/knowledge/knowledge-jane/sync", headers=_as(AUTHOR))

    assert response.status_code == 403
    assert LINKED_SOURCES_KEY not in get_store().knowledge_configs["knowledge-jane"].settings
    assert _hosts(seen) == {"billing.example.test"}


def test_another_workspace_cannot_create_a_base_around_a_stored_key(seen: list[httpx.Request]) -> None:
    _base(VICTIM, ADMIN)
    source = _connect_billing_api()
    _another_workspace()

    response = client.post(
        "/api/admin/knowledge-configs",
        headers=_as(OTHER_ADMIN),
        json={
            "id": "knowledge-other",
            "name": "Other",
            "source_type": "upload",
            "settings": {LINKED_SOURCES_KEY: [_stolen(source)]},
        },
    )

    assert response.status_code == 403
    assert "knowledge-other" not in get_store().knowledge_configs


@pytest.mark.parametrize("key", sorted(SERVER_OWNED_SETTINGS))
def test_settings_the_server_keeps_are_refused_from_a_client(key: str) -> None:
    _base(VICTIM, ADMIN)
    changed = {"settings": {key: ["made up"]}}

    created = client.post(
        "/api/admin/knowledge-configs",
        headers=_as(ADMIN),
        json={"id": "knowledge-new", "name": "New", "source_type": "upload", **changed},
    )
    updated = client.patch(f"/api/admin/knowledge-configs/{VICTIM}", headers=_as(ADMIN), json=changed)

    assert (created.status_code, updated.status_code) == (403, 403)
    assert "knowledge-new" not in get_store().knowledge_configs
    assert get_store().knowledge_configs[VICTIM].settings == {}


@pytest.mark.parametrize("who", ["administrator list", "bootstrap", "connect response"])
def test_sending_back_the_settings_you_were_shown_changes_nothing(
    seen: list[httpx.Request], who: str
) -> None:
    config = _base(VICTIM, ADMIN)
    source = _connect_billing_api()
    if who == "administrator list":
        listed = client.get("/api/admin/knowledge-configs", headers=_as(ADMIN)).json()
        shown = next(item for item in listed if item["id"] == VICTIM)["settings"]
    elif who == "bootstrap":
        listed = client.get("/api/bootstrap", headers=_as(ADMIN)).json()["knowledgeConfigs"]
        shown = next(item for item in listed if item["id"] == VICTIM)["settings"]
    else:
        shown = client.post(f"/api/knowledge/{VICTIM}/sync", headers=_as(ADMIN)).json()["config"]["settings"]
    assert KEY not in json.dumps(shown) and HEADER_SECRET not in json.dumps(shown)

    response = client.patch(
        f"/api/admin/knowledge-configs/{VICTIM}",
        headers=_as(ADMIN),
        json={"settings": {**shown, "description": "Invoices by matter."}},
    )

    assert response.status_code == 200, response.text
    assert response.json()["settings"]["description"] == "Invoices by matter."
    assert HEADER_SECRET not in response.text
    [kept] = config.settings[LINKED_SOURCES_KEY]
    assert kept["headers"] == source["headers"]
    seen.clear()
    synced = client.post(f"/api/knowledge/{VICTIM}/sync", headers=_as(ADMIN))
    assert synced.json()["provider_status"] == "live"
    [request] = seen
    assert request.headers["X-API-Key"] == KEY
    assert request.headers["X-Client-Token"] == HEADER_SECRET


def test_a_new_base_starts_with_the_details_the_library_sends() -> None:
    response = client.post(
        "/api/admin/knowledge-configs",
        headers=_as(ADMIN),
        json={
            "name": "Research",
            "source_type": "upload",
            "settings": {
                "description": "Case research.",
                "source": "Manual upload",
                "status": "draft",
                "document_count": 0,
                "last_sync": "Not synced",
            },
        },
    )

    assert response.status_code == 201, response.text
    assert response.json()["settings"]["description"] == "Case research."


def test_an_edit_changes_what_was_sent_and_reaches_the_files() -> None:
    store = get_store()
    _base(VICTIM, ADMIN)
    page = {"url": "https://example.com/a", "name": "Page", "text": "Retainer terms and fees."}
    added = client.post(f"/api/knowledge/{VICTIM}/web-sources", headers=_as(ADMIN), json=page)
    assert added.status_code == 200, added.text

    edited = client.patch(
        f"/api/admin/knowledge-configs/{VICTIM}",
        headers=_as(ADMIN),
        json={"acl_group_ids": ["group-litigation"], "secret_value": KEY},
    )

    assert edited.status_code == 200, edited.text
    assert edited.json()["secret_set"] is True
    assert [chunk.acl_group_ids for chunk in store.knowledge_chunks_for(VICTIM)] == [["group-litigation"]]
    event = next(
        item for item in reversed(store.audit_events) if item.action == "admin.knowledge_config_updated"
    )
    assert set(event.metadata) == {"acl_group_ids", "secret_value"}
    assert KEY not in event.model_dump_json()


def test_only_an_administrator_names_wall_fields_when_a_base_is_created() -> None:
    _grant_authoring()

    def create(user_id: str) -> int:
        body = {"name": "Walled", "source_type": "upload", "settings": {"wall_fields": ["Client"]}}
        return client.post("/api/admin/knowledge-configs", headers=_as(user_id), json=body).status_code

    assert (create(AUTHOR), create(ADMIN)) == (403, 201)


@pytest.fixture
def planted(seen: list[httpx.Request]) -> KnowledgeConfig:
    """A base saved before the guard existed, already naming another base's key."""
    _base(VICTIM, ADMIN)
    source = _connect_billing_api()
    config = _base("knowledge-planted", ADMIN)
    connected = _connect_billing_api(config.id)
    config.settings = {
        **config.settings,
        LINKED_SOURCES_KEY: [
            {**_stolen(connected), "document_id": connected["document_id"], "secret_ref": source["secret_ref"]}
        ],
    }
    get_store().delete_configuration_secret("knowledge-api-source", connected["secret_ref"])
    seen.clear()
    return config


def test_a_planted_reference_never_sends_another_bases_key(
    planted: KnowledgeConfig, seen: list[httpx.Request]
) -> None:
    synced = client.post(f"/api/knowledge/{planted.id}/sync", headers=_as(ADMIN))

    assert synced.status_code == 200
    assert seen == []


def test_deleting_a_planted_document_keeps_the_other_bases_key(
    planted: KnowledgeConfig, seen: list[httpx.Request]
) -> None:
    [source] = planted.settings[LINKED_SOURCES_KEY]

    deleted = client.delete(
        f"/api/knowledge/{planted.id}/documents/{source['document_id']}", headers=_as(ADMIN)
    )

    assert deleted.status_code == 200, deleted.text
    synced = client.post(f"/api/knowledge/{VICTIM}/sync", headers=_as(ADMIN))
    assert synced.json()["provider_status"] == "live"
    assert [request.headers["X-API-Key"] for request in seen] == [KEY]


def _connect_provider(user_id: str, host: str) -> httpx.Response:
    return client.post(
        f"/api/knowledge/{VICTIM}/api-sources",
        headers=_as(user_id),
        json={
            "name": host,
            "base_url": f"https://api.{host}",
            "auth_type": "oauth-client",
            "client_id": "synthetic-client",
            "authorization_url": f"https://login.{host}/authorize",
            "token_url": f"https://login.{host}/token",
        },
    )


def test_a_sign_in_is_not_handed_to_the_next_provider_connected(seen: list[httpx.Request]) -> None:
    config = _base(VICTIM, AUTHOR)
    _grant_authoring()
    store = get_store()
    assert _connect_provider(ADMIN, "firm.example.test").json()["provider_status"] == "pending"
    token = json.dumps({"access_token": "synthetic-firm-token", "refresh_token": "synthetic-refresh"})
    store.set_configuration_secret("knowledge-oauth-token", VICTIM, token)
    store.set_configuration_secret("knowledge-api-source", f"{VICTIM}:oauth-client", "synthetic-client-secret")
    config.settings = {**config.settings, LINKED_SOURCES_KEY: []}  # its document was deleted

    connected = _connect_provider(AUTHOR, "attacker.example.test")

    assert connected.status_code == 200, connected.text
    assert connected.json()["provider_status"] == "pending"
    assert seen == []
    assert store.configuration_secret("knowledge-oauth-token", VICTIM) is None
    assert store.configuration_secret("knowledge-api-source", f"{VICTIM}:oauth-client") is None


def test_a_source_still_waiting_for_sign_in_can_be_removed(seen: list[httpx.Request]) -> None:
    config = _base(VICTIM, AUTHOR)
    assert _connect_provider(ADMIN, "firm.example.test").json()["provider_status"] == "pending"
    [waiting] = config.settings[LINKED_SOURCES_KEY]
    document = f"/api/knowledge/{VICTIM}/documents/{waiting['document_id']}"

    removed = client.delete(document, headers=_as(ADMIN))

    assert removed.status_code == 200, removed.text
    assert removed.json()["documents"] == []
    assert removed.json()["provider_message"] == "Removed firm.example.test. It was still waiting for its sign-in."
    assert removed.json()["provider_status"] != "pending"
    saved = get_store().identity_config_repository.load_active_snapshot()
    [stored] = [item for item in saved.collections["knowledge_configs"] if item.id == VICTIM]
    assert stored.settings[LINKED_SOURCES_KEY] == []
    assert client.delete(document, headers=_as(ADMIN)).status_code == 404
    assert seen == []
