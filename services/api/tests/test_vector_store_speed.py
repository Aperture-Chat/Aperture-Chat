"""Work knowledge retrieval avoids repeating.

- A query's dense embedding is remembered, so a review grid asking the same
  question of many documents embeds it once.
- A one-document search scores only that document's passages.
- File databases run in WAL mode with sized caches; in-memory ones are left alone.

What the ranking itself finds is judged in ``test_knowledge_search_quality``.
"""

from __future__ import annotations

import hashlib
import random
import sqlite3

import pytest

from app.core import vector_store as vector_module
from app.core.policy import knowledge_chunk_visible_to_user
from app.core.review_store import ReviewStore
from app.core.vector_store import LocalVectorStore
from app.models.schemas import KnowledgeChunk, KnowledgeDocument, Role, User

CONFIG_ID = "knowledge-speed"
OTHER_CONFIG_ID = "knowledge-speed-other"
TENANT_ID = "tenant-speed"


class HashEmbedder:
    """Deterministic eight-dimensional vectors; counts query embeddings."""

    def __init__(self) -> None:
        self.queries: list[str] = []

    @staticmethod
    def _vector(text: str) -> list[float]:
        digest = hashlib.sha256(text.lower().encode()).digest()
        return [(byte - 128) / 128 for byte in digest[:8]]

    def passage_embed(self, texts: list[str], *, batch_size: int):
        del batch_size
        for text in texts:
            yield self._vector(text)

    def query_embed(self, query: str):
        self.queries.append(query)
        yield self._vector(query)


def _actor(group_ids: list[str] | None = None) -> User:
    return User(
        id="user-speed",
        tenant_id=TENANT_ID,
        email="speed@example.test",
        display_name="Speed Test",
        role=Role.USER,
        group_ids=group_ids or [],
    )


_WORDS = (
    "renewal deadline contract lease tenant landlord payment notice termination clause "
    "indemnity warranty survey boundary culvert county repair invoice quarterly arrears"
).split()


def _corpus(config_id: str, seed: int) -> tuple[list[KnowledgeDocument], list[KnowledgeChunk]]:
    rng = random.Random(seed)
    documents: list[KnowledgeDocument] = []
    chunks: list[KnowledgeChunk] = []
    for doc_index in range(12):
        name = rng.choice(["Lease", "Contract", "Survey", "Invoice"]) + f" {doc_index % 5}"
        document = KnowledgeDocument(
            id=f"{config_id}-doc-{doc_index}",
            knowledge_config_id=config_id,
            tenant_id=TENANT_ID,
            name=name,
            source_uri=f"upload://{config_id}-{doc_index}.txt",
            source_type="upload",
            chunk_count=0,
            updated_at="2026-07-19T12:00:00+00:00",
        )
        documents.append(document)
        for ordinal in range(rng.randint(0, 14)):
            if ordinal and rng.random() < 0.2:
                # A tie: the same words again, in this document or another.
                text = chunks[-1].text
            else:
                text = " ".join(rng.choice(_WORDS) for _ in range(rng.randint(3, 25)))
            chunks.append(
                KnowledgeChunk(
                    id=f"{document.id}-chunk-{ordinal}",
                    knowledge_config_id=config_id,
                    document_id=document.id,
                    tenant_id=TENANT_ID,
                    source_name=document.name,
                    source_uri=document.source_uri,
                    source_type="upload",
                    text=text,
                    ordinal=ordinal,
                    acl_group_ids=["group-legal"] if rng.random() < 0.15 else [],
                    updated_at=document.updated_at,
                )
            )
    return documents, chunks


def _store(path: str = ":memory:", *, dense: bool = True) -> tuple[LocalVectorStore, HashEmbedder]:
    embedder = HashEmbedder()
    store = LocalVectorStore(path, dense_embeddings_enabled=dense, dense_embedder=embedder)
    for config_id, seed in ((CONFIG_ID, 1), (OTHER_CONFIG_ID, 2)):
        documents, chunks = _corpus(config_id, seed)
        store.upsert_sources(documents, chunks)
    return store, embedder


def test_a_document_search_scores_only_that_documents_passages(monkeypatch: pytest.MonkeyPatch) -> None:
    store, _embedder = _store()
    documents, chunks = _corpus(CONFIG_ID, 1)
    target = max(documents, key=lambda document: sum(chunk.document_id == document.id for chunk in chunks))
    store.search(_actor(), [CONFIG_ID], "warm the cache", limit=1)
    checked: list[str] = []

    def counting(actor, chunk):
        checked.append(chunk.document_id)
        return knowledge_chunk_visible_to_user(actor, chunk)

    read: list[str] = []

    class RecordingRows(list):
        def __iter__(self):
            for item in super().__iter__():
                read.append(item.document_id)
                yield item

        def __getitem__(self, position):
            item = super().__getitem__(position)
            read.append(item.document_id)
            return item

    index = store._search_index(CONFIG_ID)
    index.chunks = RecordingRows(index.chunks)
    monkeypatch.setattr(vector_module, "knowledge_chunk_visible_to_user", counting)
    store.search_document(_actor(), [CONFIG_ID], "renewal", document_id=target.id, limit=5)
    # Only the document's own passages are even read, not every passage in the base.
    assert checked and set(checked) == {target.id}
    assert read and set(read) == {target.id}


def test_a_repeated_query_is_embedded_once_until_the_embedder_changes() -> None:
    store, embedder = _store()
    for _ in range(5):
        store.search(_actor(), [CONFIG_ID], "renewal deadline", limit=3)
    store.search(_actor(), [CONFIG_ID], "culvert", limit=3)
    assert embedder.queries == ["renewal deadline", "culvert"]
    replacement = HashEmbedder()
    store._dense_embedder = replacement
    store.search(_actor(), [CONFIG_ID], "renewal deadline", limit=3)
    assert replacement.queries == ["renewal deadline"]


def test_the_query_cache_keeps_only_the_most_recently_used_queries(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(vector_module, "QUERY_EMBED_CACHE_SIZE", 3)
    store, embedder = _store()
    for query in ("alpha", "bravo", "charlie"):
        store._embed_query(query)
    store._embed_query("alpha")  # Used again, so "bravo" is now the oldest.
    store._embed_query("delta")
    assert list(store._query_vectors) == ["charlie", "alpha", "delta"]
    embedder.queries.clear()
    for query in ("charlie", "alpha", "delta", "bravo"):
        store._embed_query(query)
    assert embedder.queries == ["bravo"]


def test_a_remembered_query_vector_is_a_copy_the_caller_cannot_spoil() -> None:
    store, _embedder = _store()
    first = store._embed_query("renewal deadline")
    assert first is not None
    first[0] = 99.0
    assert store._embed_query("renewal deadline") == HashEmbedder._vector("renewal deadline")


def test_a_failed_embedding_is_not_remembered() -> None:
    class FlakyEmbedder(HashEmbedder):
        def query_embed(self, query: str):
            self.queries.append(query)
            raise RuntimeError("model unavailable")

    store = LocalVectorStore(":memory:", dense_embeddings_enabled=True, dense_embedder=FlakyEmbedder())
    assert store._embed_query("renewal") is None
    assert store._embed_query("renewal") is None
    assert store._dense_embedder.queries == ["renewal"]  # Disabled after the failure, as before.


def _pragmas(connection: sqlite3.Connection) -> dict[str, object]:
    return {
        name: connection.execute(f"pragma {name}").fetchone()[0]
        for name in ("journal_mode", "synchronous", "busy_timeout", "cache_size", "temp_store", "foreign_keys")
    }


def test_file_databases_run_in_wal_with_sized_caches_and_memory_ones_are_left_alone(tmp_path) -> None:
    vectors = LocalVectorStore(str(tmp_path / "vectors.sqlite3"))
    assert _pragmas(vectors._connection) == {
        "journal_mode": "wal",
        "synchronous": 1,
        "busy_timeout": 30000,
        "cache_size": -32000,
        "temp_store": 2,
        "foreign_keys": 0,
    }
    reviews = ReviewStore(str(tmp_path / "reviews.sqlite3"))
    assert _pragmas(reviews._connection) == {
        "journal_mode": "wal",
        "synchronous": 1,
        "busy_timeout": 30000,
        "cache_size": -16000,
        "temp_store": 2,
        "foreign_keys": 1,
    }
    memory = LocalVectorStore(":memory:")
    assert _pragmas(memory._connection)["journal_mode"] == "memory"
    assert _pragmas(memory._connection)["synchronous"] == 2
    memory_reviews = ReviewStore(":memory:")
    assert _pragmas(memory_reviews._connection)["synchronous"] == 2
    reviews.close()


def test_a_reopened_wal_vector_store_keeps_every_passage(tmp_path) -> None:
    path = str(tmp_path / "vectors.sqlite3")
    store, _embedder = _store(path)
    expected = [(chunk.id, chunk.score) for chunk in store.search(_actor(), [CONFIG_ID], "renewal", limit=10)]
    reopened = LocalVectorStore(path, dense_embeddings_enabled=True, dense_embedder=HashEmbedder())
    assert [(chunk.id, chunk.score) for chunk in reopened.search(_actor(), [CONFIG_ID], "renewal", limit=10)] == (
        expected
    )


def test_reopening_a_clean_vector_store_rewrites_nothing_and_a_legacy_row_is_still_repaired(tmp_path) -> None:
    path = tmp_path / "vectors.sqlite3"
    store, _embedder = _store(str(path))
    store._connection.close()
    reopened = LocalVectorStore(str(path))
    assert reopened._connection.total_changes == 0
    assert (tmp_path / "vectors.sqlite3-wal").stat().st_size == 0
    reopened._connection.execute("update knowledge_chunks set dense_vector_json = '' where rowid = 1")
    reopened._connection.commit()
    reopened._connection.close()
    repaired = LocalVectorStore(str(path))
    assert repaired._connection.total_changes == 1
    assert repaired._connection.execute(
        "select count(*) from knowledge_chunks where dense_vector_json = ''"
    ).fetchone()[0] == 0
