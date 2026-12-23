"""Names people give things are trimmed, never blank, and of a readable length."""

from __future__ import annotations

from typing import Any, NamedTuple

import pytest
from app.main import app
from app.repositories.deps import get_store
from fastapi.testclient import TestClient

client = TestClient(app)

NAME_LIMIT = 160
PERSON_LIMIT = 120


class Kind(NamedTuple):
    """How one kind of record is created, and which stored collection holds it."""

    path: str
    body: dict[str, Any]
    collection: str
    user_id: str = "user-admin"
    field: str = "name"
    limit: int = NAME_LIMIT


KINDS = {
    "knowledge base": Kind("/api/admin/knowledge-configs", {"source_type": "upload"}, "knowledge_configs"),
    "automation": Kind(
        "/api/automations",
        {
            "surface": "chat",
            "trigger_type": "weekly",
            "weekly_day": "monday",
            "time_of_day": "09:00",
            "steps": [{"model_id": "gpt-4o-mini", "instruction": "Be brief."}],
        },
        "automations",
    ),
    "agent": Kind(
        "/api/admin/agent-profiles",
        {"provider_id": "provider-openrouter", "upstream_model_id": "openai/gpt-4o-mini"},
        "models",
    ),
    "group": Kind("/api/admin/groups", {}, "groups"),
    "connection": Kind(
        "/api/admin/tool-configs",
        {"tool_type": "mcp", "endpoint_url": "https://mcp.example.com/mcp", "settings": {"transport": "http"}},
        "tool_configs",
    ),
    "prompt": Kind("/api/admin/prompt-templates", {"content": "Summarize the file."}, "prompt_templates"),
    "skill": Kind("/api/admin/skill-files", {"content": "Check every citation."}, "skill_files"),
    "person": Kind(
        "/api/admin/users",
        {"email": "new.person@example.com", "group_ids": ["group-litigation"]},
        "users",
        field="display_name",
        limit=PERSON_LIMIT,
    ),
    "provider": Kind(
        "/api/platform/providers", {"kind": "openai-compatible", "region": "Local"}, "providers", "user-owner"
    ),
    "model": Kind(
        "/api/platform/models",
        {"provider_id": "provider-openrouter", "tenant_id": "tenant-example"},
        "models",
        "user-owner",
    ),
}


@pytest.fixture(autouse=True)
def reset_store():
    get_store.cache_clear()
    yield
    get_store.cache_clear()


@pytest.fixture(params=KINDS, ids=lambda name: name.replace(" ", "-"))
def kind(request: pytest.FixtureRequest) -> Kind:
    return KINDS[request.param]


def _create(kind: Kind, name: str):
    return client.post(kind.path, headers=_as(kind), json={**kind.body, kind.field: name})


def _rename(kind: Kind, record_id: str, name: str):
    return client.patch(f"{kind.path}/{record_id}", headers=_as(kind), json={kind.field: name})


def _as(kind: Kind) -> dict[str, str]:
    return {"x-aperture-user": kind.user_id}


def _records(kind: Kind) -> dict[str, Any]:
    return getattr(get_store(), kind.collection)


def test_a_blank_or_endless_name_creates_nothing(kind: Kind) -> None:
    before = set(_records(kind))

    refused = [_create(kind, name).status_code for name in ("", " \n ", "x" * (kind.limit + 1))]

    assert refused == [422, 422, 422]
    assert set(_records(kind)) == before


def test_a_name_is_saved_without_the_spaces_around_it(kind: Kind) -> None:
    longest = "x" * kind.limit

    created = _create(kind, f"  {longest} ")

    assert created.status_code == 201, created.text
    record = _records(kind)[created.json()["id"]]
    assert getattr(record, kind.field) == longest
    assert [_rename(kind, record.id, name).status_code for name in ("  ", longest + "x")] == [422, 422]
    assert _rename(kind, record.id, " Shorter ").status_code == 200
    assert getattr(_records(kind)[record.id], kind.field) == "Shorter"


def test_a_long_name_saved_before_the_limit_still_loads_and_can_be_changed(kind: Kind) -> None:
    created = _create(kind, "First name").json()
    setattr(_records(kind)[created["id"]], kind.field, "x" * 3000)
    get_store().save_runtime_state()

    assert client.get("/api/bootstrap", headers=_as(kind)).status_code == 200
    renamed = _rename(kind, created["id"], "Readable name")

    assert renamed.status_code == 200, renamed.text
    assert getattr(_records(kind)[created["id"]], kind.field) == "Readable name"


def test_groups_made_together_follow_the_same_rule() -> None:
    before = set(get_store().groups)

    response = client.post(
        "/api/admin/groups/bulk",
        headers={"x-aperture-user": "user-admin"},
        json={"groups": [{"name": "Appeals"}, {"name": "   "}]},
    )

    assert response.status_code == 422
    assert set(get_store().groups) == before


def test_a_page_added_without_a_name_is_named_after_its_address() -> None:
    created = client.post(
        "/api/knowledge/knowledge-box-matters/web-sources",
        headers={"x-aperture-user": "user-admin"},
        json={"name": "  ", "url": "https://court.example.test/rules", "text": "Rule 1. File on time."},
    )

    assert created.status_code == 200, created.text
    assert "https://court.example.test/rules" in {item["name"] for item in created.json()["documents"]}


def test_an_endless_name_for_a_page_is_refused() -> None:
    refused = client.post(
        "/api/knowledge/knowledge-box-matters/web-sources",
        headers={"x-aperture-user": "user-admin"},
        json={"name": "x" * 3000, "url": "https://court.example.test/rules", "text": "Rule 1."},
    )

    assert refused.status_code == 422
