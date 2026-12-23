"""The start-up payload tells each person only about what they may use."""

from __future__ import annotations

import json
from typing import Any

import pytest
from app.core.policy import knowledge_managed_by, tool_listed_for
from app.main import app
from app.models.schemas import (
    ConnectorConfig,
    KnowledgeChunk,
    KnowledgeConfig,
    KnowledgeDocument,
    SsoConfig,
    ToolConfig,
)
from app.repositories.deps import get_store
from fastapi.testclient import TestClient

client = TestClient(app)

TENANT = "tenant-example"
BASE = "knowledge-matters"
READER = "user-jane"  # in group-litigation
OUTSIDER = "user-maya"  # not in group-litigation
MANAGERS = ["user-admin", "user-owner"]
HIDDEN_FILE = "Falcon merger terms.pdf"
TOKEN = "Bearer synthetic-header-token"


@pytest.fixture(autouse=True)
def reset_store():
    get_store.cache_clear()
    yield
    get_store.cache_clear()


def _payload(user_id: str) -> dict[str, Any]:
    response = client.get("/api/bootstrap", headers={"x-aperture-user": user_id})
    assert response.status_code == 200, response.text
    return response.json()


def _settings(user_id: str) -> dict[str, Any]:
    return next(item for item in _payload(user_id)["knowledgeConfigs"] if item["id"] == BASE)["settings"]


def _document(document_id: str, name: str) -> KnowledgeDocument:
    return KnowledgeDocument(
        id=document_id,
        knowledge_config_id=BASE,
        tenant_id=TENANT,
        name=name,
        source_type="upload",
        source_uri=f"upload://{name}",
        updated_at="Now",
        acl_group_ids=["group-litigation"],
    )


def _source(document_id: str | None, name: str, **fields: Any) -> dict[str, Any]:
    return {"document_id": document_id, "name": name, "refresh": True, **fields}


@pytest.fixture
def base() -> KnowledgeConfig:
    """A shared base with an open page, an API, and a file only finance may see."""
    store = get_store()
    config = KnowledgeConfig(
        id=BASE,
        tenant_id=TENANT,
        name="Matters",
        source_type="upload",
        acl_group_ids=["group-litigation"],
        owner_user_id="user-admin",
        masked_secret="abc••••wxyz",
        settings={
            "description": "Shared research.",
            "source": "Manual upload",
            "vision_ocr": True,
            "wall_fields": ["Client"],
            "document_walls": {"doc-hidden": {"mode": "restricted", "group_ids": ["group-finance"]}},
            "folder_removed_paths": ["Falcon/Old terms.pdf"],
            "api_source_oauth": {"client_id": "synthetic-client", "token_url": "https://login.example.test"},
            "linked_sources": [
                _source("doc-page", "Court rules", kind="web", url="https://court.example.test", page_count=3),
                _source(
                    "doc-hidden",
                    HIDDEN_FILE,
                    kind="api",
                    method="POST",
                    auth_type="api-key",
                    base_url="https://person:synthetic-password@api.example.test",
                    path="/falcon",
                    headers={"Authorization": TOKEN},
                    body='{"key": "synthetic-body-key"}',
                    secret_ref=f"{BASE}:doc-hidden",
                ),
            ],
        },
    )
    store.knowledge_configs[BASE] = config
    documents = [_document("doc-page", "Court rules"), _document("doc-hidden", HIDDEN_FILE)]
    chunks = [
        KnowledgeChunk(
            id=f"chunk-{document.id}",
            knowledge_config_id=BASE,
            document_id=document.id,
            tenant_id=TENANT,
            source_name=document.name,
            source_uri=document.source_uri,
            source_type="upload",
            text="Synthetic text.",
            acl_group_ids=["group-litigation"],
            updated_at="Now",
        )
        for document in documents
    ]
    store.append_knowledge_sources(
        config,
        documents,
        chunks,
        synced_at="Dec 21, 2026",
        provider_status="live",
        provider_message=f"Indexed {HIDDEN_FILE}.",
    )
    return config


def test_a_reader_learns_nothing_about_a_file_behind_a_wall(base: KnowledgeConfig) -> None:
    text = json.dumps(_payload(READER)["knowledgeConfigs"], ensure_ascii=False)

    for private in (HIDDEN_FILE, "doc-hidden", "document_walls", "Falcon", "synthetic-", "wxyz"):
        assert private not in text
    assert _settings(READER)["document_count"] == 1


def test_a_reader_still_gets_what_the_library_shows(base: KnowledgeConfig) -> None:
    settings = _settings(READER)

    assert settings["description"] == "Shared research."
    assert settings["source"] == "Manual upload"
    assert (settings["status"], settings["last_sync"]) == ("synced", "Dec 21, 2026")
    [page] = settings["linked_sources"]
    assert (page["document_id"], page["kind"], page["name"], page["page_count"]) == (
        "doc-page", "web", "Court rules", 3,
    )


def test_a_base_holding_only_walled_files_looks_empty_to_a_reader(base: KnowledgeConfig) -> None:
    wall = {"mode": "restricted", "group_ids": ["group-finance"]}
    base.settings = {**base.settings, "document_walls": {"doc-page": wall, "doc-hidden": wall}}
    get_store().reapply_knowledge_walls(base)

    assert (_settings(READER)["document_count"], _settings(READER)["linked_sources"]) == (0, [])


def test_a_base_nothing_was_ever_added_to_has_no_files(base: KnowledgeConfig) -> None:
    get_store().knowledge_documents[BASE] = []
    base.settings = {}

    assert _settings(READER) == {"document_count": 0, "linked_sources": []}


def test_a_reader_inside_the_wall_counts_every_file(base: KnowledgeConfig) -> None:
    get_store().users[READER].group_ids.append("group-finance")

    settings = _settings(READER)

    assert settings["document_count"] == 2
    assert [source["name"] for source in settings["linked_sources"]] == ["Court rules", HIDDEN_FILE]
    assert "synthetic-" not in json.dumps(settings)


@pytest.mark.parametrize("user_id", MANAGERS)
def test_the_people_who_manage_a_base_see_its_settings_but_no_credential(
    base: KnowledgeConfig, user_id: str
) -> None:
    settings = _settings(user_id)

    for kept in ("wall_fields", "document_walls", "vision_ocr", "provider_message", "folder_removed_paths"):
        assert settings[kept] == base.settings[kept]
    assert settings["document_count"] == 2
    text = json.dumps(settings)
    assert not [secret for secret in (TOKEN, "synthetic-body-key", "synthetic-password", "secret_ref") if secret in text]
    api = settings["linked_sources"][1]
    assert list(api["headers"]) == ["Authorization"]
    assert api["base_url"].endswith("@api.example.test")
    assert base.settings["linked_sources"][1]["headers"] == {"Authorization": TOKEN}


def test_an_author_manages_their_base_only_while_they_hold_the_permission(base: KnowledgeConfig) -> None:
    store = get_store()
    base.owner_user_id = READER
    store.groups["group-litigation"].permissions["knowledge_authoring"] = True
    assert _settings(READER)["wall_fields"] == ["Client"]

    store.groups["group-litigation"].permissions["knowledge_authoring"] = False

    assert "wall_fields" not in _settings(READER)


def _tool(tool_id: str, **fields: Any) -> ToolConfig:
    tool = ToolConfig(
        id=tool_id,
        tenant_id=TENANT,
        name=tool_id,
        tool_type="custom_script",
        endpoint_url="https://tools.example.test",
        settings={"script": "print('synthetic source')"},
        **fields,
    )
    get_store().tool_configs[tool_id] = tool
    return tool


def _tools(user_id: str) -> set[str]:
    return {item["id"] for item in _payload(user_id)["toolConfigs"]}


def test_a_connection_shared_with_a_group_reaches_only_that_group() -> None:
    _tool("tool-litigation", allowed_group_ids=["group-litigation"])
    _tool("tool-everyone")

    assert {"tool-litigation", "tool-everyone"} <= _tools(READER)
    assert "tool-litigation" not in _tools(OUTSIDER)
    assert "tool-everyone" in _tools(OUTSIDER)
    assert "tool-litigation" in _tools("user-admin")


def test_an_author_keeps_their_own_connection_after_it_is_shared_elsewhere() -> None:
    _tool("tool-mine", owner_user_id=OUTSIDER, allowed_group_ids=["group-litigation"], enabled=False)

    assert "tool-mine" in _tools(OUTSIDER)


def test_a_person_waiting_for_a_group_gets_no_connections() -> None:
    _tool("tool-everyone")
    get_store().users[OUTSIDER].group_ids = []

    assert _tools(OUTSIDER) == set()


def test_sign_in_and_connector_setup_stay_with_administrators() -> None:
    store = get_store()
    store.connector_configs["connector-drive"] = ConnectorConfig(
        id="connector-drive",
        tenant_id=TENANT,
        connector_id="google-drive",
        secret_set=True,
        masked_secret="abc••••wxyz",
        settings={
            "client_id": "synthetic-client",
            "service_username": "svc@example.test",
            "description": "Firm files.",
            "last_sync": "Today",
        },
    )
    store.sso_configs["sso-firm"] = SsoConfig(
        id="sso-firm", tenant_id=TENANT, provider="oidc", issuer_url="https://login.example.test", client_id="firm"
    )

    reader, admin = _payload(READER), _payload("user-admin")

    [drive] = [item for item in reader["connectorConfigs"] if item["id"] == "connector-drive"]
    assert drive["settings"] == {"description": "Firm files.", "last_sync": "Today"}
    assert (drive["secret_set"], drive["masked_secret"]) == (True, None)
    assert reader["ssoConfigs"] == []
    [managed] = [item for item in admin["connectorConfigs"] if item["id"] == "connector-drive"]
    assert managed["settings"]["client_id"] == "synthetic-client"
    assert "sso-firm" in {item["id"] for item in admin["ssoConfigs"]}


def test_another_workspaces_administrator_manages_neither_base_nor_connection(base: KnowledgeConfig) -> None:
    store = get_store()
    outsider = store.users["user-admin"].model_copy(update={"tenant_id": "tenant-other"})
    tool = _tool("tool-litigation", allowed_group_ids=["group-litigation"])

    assert knowledge_managed_by(outsider, base, store.groups) is False
    assert tool_listed_for(outsider, tool) is False
    assert tool_listed_for(store.users["user-owner"], tool) is True
