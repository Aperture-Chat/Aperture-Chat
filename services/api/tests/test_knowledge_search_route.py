"""Asking a knowledge base a question directly returns answers or nothing, never filler."""

from __future__ import annotations

from collections.abc import Iterator
from io import BytesIO

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models.schemas import KnowledgeConfig
from app.repositories.deps import get_store
from app.repositories.seed import SeedStore

client = TestClient(app)

BASE = "knowledge-search-route"
ADMIN = {"x-aperture-user": "user-admin"}


@pytest.fixture(autouse=True)
def store() -> Iterator[SeedStore]:
    get_store.cache_clear()
    seeded = get_store()
    seeded.knowledge_configs[BASE] = KnowledgeConfig(
        id=BASE, tenant_id="tenant-example", name="Leases", source_type="upload", enabled=True
    )
    files = {
        "lease.txt": b"The landlord repairs the roof. The tenant repairs the plumbing.",
        "menu.txt": b"Soup is served on Mondays.",
    }
    response = client.post(
        f"/api/knowledge/{BASE}/documents",
        headers=ADMIN,
        files=[("files", (name, BytesIO(text), "text/plain")) for name, text in files.items()],
    )
    assert response.status_code == 200, response.text
    yield seeded
    get_store.cache_clear()


def _ask(question: str) -> list[str]:
    response = client.post(
        "/api/knowledge/search",
        headers=ADMIN,
        json={"query": question, "knowledge_config_ids": [BASE]},
    )
    assert response.status_code == 200, response.text
    return [hit["source_name"] for hit in response.json()["hits"]]


def test_a_question_the_base_answers_returns_only_what_answers_it() -> None:
    assert _ask("Who repairs the roof?") == ["lease.txt"]


def test_a_question_the_base_cannot_answer_returns_nothing(store: SeedStore) -> None:
    assert _ask("What is the statute of limitations in Ohio?") == []

    event = store.audit_events[-1]
    assert (event.action, event.metadata["hit_count"]) == ("knowledge.vector_search", 0)
