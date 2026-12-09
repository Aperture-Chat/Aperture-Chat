"""Faster knowledge retrieval that ranks and scores exactly as before.

- A query's dense embedding is remembered, so a review grid asking the same
  question of many documents embeds it once.
- A one-document search scores only that document's passages.
- File databases run in WAL mode with sized caches; in-memory ones are left alone.

``_legacy_search`` is the scoring loop as it was (kept verbatim against the
store's cached index), so the synthetic corpus below proves identical results.
"""

from __future__ import annotations

import hashlib
import heapq
import random
import sqlite3

import pytest

from app.core import vector_store as vector_module
from app.core.policy import knowledge_chunk_visible_to_user
from app.core.review_store import ReviewStore
from app.core.sparse_vectors import sparse_text_vector
from app.core.vector_store import LocalVectorStore, _lexical_score, _norm, _passage_weight, _sparse_cosine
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


def _legacy_dense_scores(index, query_vector):
    np = vector_module.np
    count = len(index.chunks)
    if not query_vector:
        return [0.0] * count
    dense, norms = index.dense, index.dense_norms
    if dense is None or norms is None or dense.shape[1] != len(query_vector):
        return [0.0] * count
    query = np.asarray(query_vector, dtype=np.float32)
    query_norm = float(np.linalg.norm(query))
    if query_norm == 0:
        return [0.0] * count
    dots = dense @ query
    denominators = norms * query_norm
    with np.errstate(divide="ignore", invalid="ignore"):
        scores = np.where((dots > 0) & (denominators > 0), dots / denominators, 0.0)
    return [float(value) for value in scores]


def _legacy_search(store, actor, config_ids, query, *, limit, document_id=None, dense_query_vector=None):
    query_vector = sparse_text_vector(query)
    query_terms = set(query_vector)
    normalized_query = " ".join(query.lower().split())
    query_norm = _norm(query_vector.values())
    scored = []
    for config_id in dict.fromkeys(config_ids):
        index = store._search_index(config_id)
        dense_scores = _legacy_dense_scores(index, dense_query_vector)
        for row, chunk in enumerate(index.chunks):
            if document_id is not None and chunk.document_id != document_id:
                continue
            if not knowledge_chunk_visible_to_user(actor, chunk):
                continue
            searchable = index.searchable[row]
            lexical_score = _lexical_score(searchable, query_terms)
            exact_score = 4.0 if normalized_query and normalized_query in searchable else 0.0
            sparse_score = _sparse_cosine(query_vector, query_norm, index.sparse[row], index.sparse_norms[row])
            score = exact_score + lexical_score + sparse_score + 2.0 * dense_scores[row]
            score *= _passage_weight(chunk)
            scored.append((score if score > 0 else 0.1, chunk))
    ranked = [item for item in scored if item[0] > 0.1] or scored
    best = heapq.nsmallest(
        max(0, limit), ranked, key=lambda item: (-item[0], item[1].source_name.lower(), item[1].ordinal)
    )
    return [(chunk.id, score) for score, chunk in best]


_QUERIES = ("renewal deadline", "lease tenant notice", "culvert", "nothing matches xyzzy", "contract", "  ")


@pytest.mark.parametrize("dense", [True, False])
def test_search_and_document_search_rank_and_score_exactly_as_before(dense: bool) -> None:
    store, embedder = _store(dense=dense)
    documents, _chunks = _corpus(CONFIG_ID, 1)
    for actor in (_actor(), _actor(["group-legal"])):
        for query in _QUERIES:
            query_vector = HashEmbedder._vector(query) if dense and query.strip() else None
            for limit in (1, 3, 50):
                expected = _legacy_search(
                    store, actor, [CONFIG_ID, OTHER_CONFIG_ID], query, limit=limit, dense_query_vector=query_vector
                )
                found = store.search(actor, [CONFIG_ID, OTHER_CONFIG_ID], query, limit=limit)
                assert [(chunk.id, chunk.score) for chunk in found] == expected
                for document in [*documents, None]:
                    document_id = document.id if document else "doc-missing"
                    expected = _legacy_search(
                        store,
                        actor,
                        [CONFIG_ID, OTHER_CONFIG_ID],
                        query,
                        limit=limit,
                        document_id=document_id,
                        dense_query_vector=query_vector,
                    )
                    found = store.search_document(
                        actor, [CONFIG_ID, OTHER_CONFIG_ID], query, document_id=document_id, limit=limit
                    )
                    assert [(chunk.id, chunk.score) for chunk in found] == expected


def test_a_document_search_scores_only_that_documents_passages(monkeypatch: pytest.MonkeyPatch) -> None:
    store, _embedder = _store()
    documents, chunks = _corpus(CONFIG_ID, 1)
    target = max(documents, key=lambda document: sum(chunk.document_id == document.id for chunk in chunks))
    store.search(_actor(), [CONFIG_ID], "warm the cache", limit=1)
    checked: list[str] = []

    def counting(actor, chunk):
        checked.append(chunk.document_id)
        return knowledge_chunk_visible_to_user(actor, chunk)

    class CountingRows(list):
        read = 0

        def __iter__(self):
            for item in super().__iter__():
                CountingRows.read += 1
                yield item

        def __getitem__(self, position):
            CountingRows.read += 1
            return super().__getitem__(position)

    index = store._search_index(CONFIG_ID)
    index.chunks = CountingRows(index.chunks)
    monkeypatch.setattr(vector_module, "knowledge_chunk_visible_to_user", counting)
    store.search_document(_actor(), [CONFIG_ID], "renewal", document_id=target.id, limit=5)
    in_document = sum(chunk.document_id == target.id for chunk in chunks)
    assert checked and set(checked) == {target.id}
    assert len(checked) == in_document
    # Only the document's own passages are even read, not every passage in the base.
    assert CountingRows.read == in_document < len(index.chunks)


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
