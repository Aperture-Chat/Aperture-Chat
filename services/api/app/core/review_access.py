"""Which of a review table's documents a person may read right now.

A table outlives the access it was built with: a document can be deleted, moved
behind an ethical wall, or its knowledge base switched off. Every reading of a
table (its rows, its export, search, a new run) asks here first, so an answer
is never shown for a document the reader could not open themselves.
"""

from __future__ import annotations

from collections.abc import Iterable

from app.core.policy import (
    group_permission_allowed,
    knowledge_access_allowed,
    knowledge_document_visible_to_user,
)
from app.models.schemas import KnowledgeConfig, KnowledgeDocument, User
from app.repositories.seed import SeedStore


def _readable_configs(
    actor: User, store: SeedStore, tenant_id: str, config_ids: Iterable[str]
) -> list[KnowledgeConfig]:
    known = (store.knowledge_configs.get(config_id) for config_id in config_ids)
    return [
        config
        for config in known
        if config is not None and config.tenant_id == tenant_id and knowledge_access_allowed(actor, config)
    ]


def readable_review_documents(
    actor: User,
    store: SeedStore,
    *,
    tenant_id: str,
    config_ids: Iterable[str],
    document_ids: Iterable[str],
) -> dict[str, KnowledgeDocument]:
    """The documents the actor may read, by id, in the table's order."""
    if not group_permission_allowed(actor, store.groups, "knowledge_access"):
        return {}
    wanted = list(document_ids)
    found = {
        document.id: document
        for config in _readable_configs(actor, store, tenant_id, config_ids)
        for document in store.knowledge_documents_for(config.id)
        if document.id in wanted
        and document.tenant_id == tenant_id
        and knowledge_document_visible_to_user(actor, document)
    }
    return {document_id: found[document_id] for document_id in wanted if document_id in found}
