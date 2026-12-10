"""Knowledge document and passage reads hand back objects nobody else holds.

The vector store parses each read fresh from SQLite, so copying its result
again only doubled the work. The in-memory fallback still returns copies of
its cached lists. Either way, a caller that edits what it got can never
change stored knowledge. Synthetic data only.
"""

from __future__ import annotations

from collections.abc import Iterator

import pytest

from app.models.schemas import KnowledgeChunk, KnowledgeConfig, KnowledgeDocument
from app.repositories import seed
from app.repositories.deps import get_store

BASE = "knowledge-detached-reads"


@pytest.fixture
def store() -> Iterator[seed.SeedStore]:
    get_store.cache_clear()
    seeded = get_store()
    config = KnowledgeConfig(
        id=BASE,
        tenant_id="tenant-example",
        name="Detached reads",
        source_type="upload",
        enabled=True,
    )
    seeded.knowledge_configs[BASE] = config
    document = KnowledgeDocument(
        id="doc-detached",
        knowledge_config_id=BASE,
        tenant_id="tenant-example",
        name="Engagement letter",
        source_uri="upload://engagement.txt",
        source_type="upload",
        updated_at="Now",
    )
    chunk = KnowledgeChunk(
        id="chunk-detached",
        knowledge_config_id=BASE,
        document_id="doc-detached",
        tenant_id="tenant-example",
        source_name="engagement.txt",
        source_uri="upload://engagement.txt",
        source_type="upload",
        ordinal=0,
        text="The engagement covers synthetic matter work.",
        updated_at="Now",
    )
    seeded.append_knowledge_sources(
        config,
        [document],
        [chunk],
        synced_at="Now",
        provider_status="live",
        provider_message="ok",
    )
    yield seeded
    get_store.cache_clear()


def test_edits_to_returned_documents_and_chunks_never_reach_storage(store: seed.SeedStore) -> None:
    documents = store.knowledge_documents_for(BASE)
    chunks = store.knowledge_chunks_for(BASE)
    documents[0].name = "Edited by a caller"
    chunks[0].text = "Edited by a caller"

    assert store.knowledge_documents_for(BASE)[0].name == "Engagement letter"
    assert store.knowledge_chunks_for(BASE)[0].text.startswith("The engagement")
    assert store.knowledge_documents_for(BASE)[0] is not store.knowledge_documents_for(BASE)[0]


def test_vector_store_reads_are_not_copied_twice(
    store: seed.SeedStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    copies: list[object] = []
    real_deepcopy = seed.deepcopy

    def counted(value: object, *args: object) -> object:
        copies.append(value)
        return real_deepcopy(value, *args)

    monkeypatch.setattr(seed, "deepcopy", counted)

    assert [document.id for document in store.knowledge_documents_for(BASE)] == ["doc-detached"]
    assert [chunk.id for chunk in store.knowledge_chunks_for(BASE)] == ["chunk-detached"]
    assert copies == []


def test_in_memory_fallback_still_returns_copies(
    store: seed.SeedStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(store.vector_store, "documents_for", lambda _config_id: [])
    monkeypatch.setattr(store.vector_store, "chunks_for", lambda _config_id: [])
    cached_document = store.knowledge_documents[BASE][0]
    cached_chunk = store.knowledge_chunks[BASE][0]

    document = store.knowledge_documents_for(BASE)[0]
    chunk = store.knowledge_chunks_for(BASE)[0]

    assert document == cached_document and document is not cached_document
    assert chunk == cached_chunk and chunk is not cached_chunk
