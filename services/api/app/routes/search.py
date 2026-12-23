"""Actor-scoped global search across Aperture workspace records.

Chat threads and drafts are found through the relational search index
(``search_index_entries``) once a tenant's backfill has completed; every
candidate is then loaded through the actor's own owner-scoped repository call
and re-checked with the same policy functions the scan path uses, so the
index never decides authorization. Until the backfill finishes (or when the
index is disabled) the original per-request scans run and the response says
``index_state="backfilling"``. Agents, automations, matters, review grids, and
knowledge keep their existing checks. Personal chat search includes archived
conversations and matches titles and message text.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.core.privacy import conceal_thread, privacy_policy_for
from app.core.config import get_settings
from app.core.policy import (
    group_permission_allowed,
    is_platform_owner,
    is_tenant_admin,
    is_workspace_agent_profile,
    knowledge_access_allowed,
    model_access_allowed,
)
from app.core.review_access import readable_review_documents
from app.core.review_store import ReviewStore
from app.core.search_index import draft_plain_text
from app.core.text_relevance import excerpt, names_everything, needles, relevance
from app.models.matters import MAX_DRAFT_LIST_LIMIT, DraftSnapshot
from app.models.schemas import (
    Automation,
    ChatThread,
    KnowledgeChunk,
    KnowledgeConfig,
    ModelConfig,
    User,
)
from app.repositories.deps import get_store
from app.repositories.matters import (
    MatterAccessDenied,
    MatterDraftRepository,
    MatterNotFound,
    MatterRepositoryError,
    PrivateResourceNotFound,
)
from app.repositories.review_deps import get_review_store
from app.repositories.search_index import SearchIndexCandidate, SearchIndexUnavailable
from app.repositories.seed import SeedStore
from app.routes.dependencies import current_user
from app.routes.matters import (
    MatterActorScope,
    current_matter_scope,
    get_matter_draft_repository,
)

router = APIRouter(prefix="/api/search", tags=["search"])

SearchKind = Literal[
    "chat",
    "knowledge",
    "review",
    "agent",
    "automation",
    "matter",
    "draft",
]
_SECTION_TITLES: dict[SearchKind, str] = {
    "chat": "Previous chats",
    "knowledge": "Documents & knowledge",
    "review": "Reviews",
    "agent": "Agents",
    "automation": "Automations",
    "matter": "Matters",
    "draft": "Drafts",
}
# Knowledge hits are filtered for a literal word match and shown once per
# document, so far more passages are asked for than documents are listed.
_KNOWLEDGE_CANDIDATES = 200


class GlobalSearchHit(BaseModel):
    id: str
    kind: SearchKind
    title: str
    snippet: str = ""
    score: float = 0
    navigation: dict[str, str] = Field(default_factory=dict)
    metadata: dict[str, object] = Field(default_factory=dict)


class GlobalSearchSection(BaseModel):
    kind: SearchKind
    title: str
    results: list[GlobalSearchHit] = Field(default_factory=list)


IndexState = Literal["ready", "backfilling", "disabled"]


class GlobalSearchResponse(BaseModel):
    query: str
    sections: list[GlobalSearchSection]
    # "ready": chat/draft sections came from the relational index (re-verified).
    # "backfilling": the index is not complete for this tenant yet; scans ran.
    index_state: IndexState = "disabled"


def _parse_kinds(raw: str | None) -> set[str] | None:
    if raw is None:
        return None
    kinds = {part.strip() for part in raw.split(",") if part.strip()}
    unknown = kinds - _SECTION_TITLES.keys()
    if unknown:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Unknown search kinds: {', '.join(sorted(unknown))}.",
        )
    return kinds or None


def _index_ready(store: SeedStore, tenant_id: str) -> bool:
    if not get_settings().search_index_enabled:
        return False
    repository = getattr(store, "search_index_repository", None)
    if repository is None:
        return False
    try:
        state = repository.state(tenant_id)
    except SearchIndexUnavailable:
        return False
    return state is not None and state.ready


@router.get("")
def global_search(
    q: str = Query(min_length=1, max_length=200),
    limit: int = Query(default=8, ge=1, le=25),
    kinds: str | None = Query(default=None, max_length=120),
    actor: User = Depends(current_user),
    store: SeedStore = Depends(get_store),
    review_store: ReviewStore = Depends(get_review_store),
    matter_scope: MatterActorScope = Depends(current_matter_scope),
    matter_repository: MatterDraftRepository = Depends(get_matter_draft_repository),
) -> GlobalSearchResponse:
    query = " ".join(q.split())
    if not query:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Search query must not be blank.",
        )
    wanted = _parse_kinds(kinds)
    use_index = _index_ready(store, matter_scope.tenant_id)
    # What is asked for, in the order it is listed.
    searches: dict[SearchKind, Callable[[], list[GlobalSearchHit]]] = {
        "chat": lambda: _search_chats(store, actor, matter_scope.tenant_id, query, limit, use_index),
        "knowledge": lambda: _search_knowledge(store, actor, query, limit),
        "review": lambda: _search_review_matrices(review_store, store, actor, query, limit),
        "agent": lambda: _search_agent_profiles(store, actor, query, limit),
        "automation": lambda: _search_automations(store, actor, query, limit),
        "matter": lambda: _search_matters(matter_repository, matter_scope, query, limit),
        "draft": lambda: _search_saved_drafts(store, matter_repository, matter_scope, query, limit, use_index),
    }
    try:
        sections = [
            GlobalSearchSection(
                kind=kind,
                title=_SECTION_TITLES[kind],
                results=search() if wanted is None or kind in wanted else [],
            )
            for kind, search in searches.items()
        ]
    except MatterRepositoryError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Matter and draft search is temporarily unavailable.",
        ) from exc
    # Previous chats lead, unless something else is called what was typed.
    sections.sort(key=lambda section: not any(names_everything(hit.title, query) for hit in section.results))
    return GlobalSearchResponse(query=query, sections=sections, index_state=_index_state(use_index))


def _index_state(use_index: bool) -> IndexState:
    if use_index:
        return "ready"
    return "backfilling" if get_settings().search_index_enabled else "disabled"


def _search_chats(
    store: SeedStore, actor: User, tenant_id: str, query: str, limit: int, use_index: bool
) -> list[GlobalSearchHit]:
    if use_index:
        return _search_threads_indexed(store, actor, tenant_id, query, limit)
    return _search_threads(store.chat_threads_for(actor), query, limit)


def _search_saved_drafts(
    store: SeedStore,
    repository: MatterDraftRepository,
    scope: MatterActorScope,
    query: str,
    limit: int,
    use_index: bool,
) -> list[GlobalSearchHit]:
    if use_index:
        return _search_drafts_indexed(store, repository, scope, query, limit)
    return _search_drafts(repository, scope, query, limit)


def _index_candidates(
    store: SeedStore,
    *,
    tenant_id: str,
    kind: str,
    owner_user_id: str,
    query: str,
    limit: int,
) -> list[SearchIndexCandidate] | None:
    """Bounded candidates for one owner-private kind, or None to fall back to a scan."""

    try:
        return store.search_index_repository.query(
            tenant_id=tenant_id,
            text=query,
            kinds=[kind],
            owner_user_id=owner_user_id,
            limit=max(limit * 4, 25),
        )
    except SearchIndexUnavailable:
        return None


def _search_threads_indexed(
    store: SeedStore,
    actor: User,
    tenant_id: str,
    query: str,
    limit: int,
) -> list[GlobalSearchHit]:
    candidates = _index_candidates(
        store, tenant_id=tenant_id, kind="chat", owner_user_id=actor.id, query=query, limit=limit
    )
    if candidates is None:
        return _search_threads(store.chat_threads_for(actor), query, limit)
    application = store.application_state_repository
    live: list[ChatThread] = []
    for candidate in candidates:
        # Only ever load a thread under the actor's own id: a stale or
        # mis-tagged index row can never surface someone else's chat.
        thread = application.get_chat_thread_for_owner(
            candidate.resource_id,
            owner_user_id=actor.id,
            tenant_id=tenant_id,
            allow_cross_tenant=is_platform_owner(actor),
        )
        if thread is not None:
            # Scored against the concealed copy, so a raw identifier can
            # never be used to probe history saved before protection.
            live.append(conceal_thread(thread, privacy_policy_for(store, thread.tenant_id))[0])
    return _search_threads(live, query, limit)


def _search_drafts_indexed(
    store: SeedStore,
    repository: MatterDraftRepository,
    scope: MatterActorScope,
    query: str,
    limit: int,
) -> list[GlobalSearchHit]:
    candidates = _index_candidates(
        store,
        tenant_id=scope.tenant_id,
        kind="draft",
        owner_user_id=scope.actor.id,
        query=query,
        limit=limit,
    )
    if candidates is None:
        return _search_drafts(repository, scope, query, limit)
    snapshots: list[DraftSnapshot] = []
    for candidate in candidates:
        try:
            snapshots.append(
                repository.get_draft(
                    candidate.resource_id,
                    tenant_id=scope.tenant_id,
                    owner_user_id=scope.actor.id,
                )
            )
        except (MatterNotFound, MatterAccessDenied, PrivateResourceNotFound):
            continue
    return _draft_hits(repository, scope, snapshots, query, limit)


def _search_threads(threads: Iterable[ChatThread], query: str, limit: int) -> list[GlobalSearchHit]:
    if not needles(query):
        return []
    found: list[tuple[float, ChatThread, str]] = []
    for thread in threads:
        text = "\n".join(message.content for message in thread.messages)
        score = relevance(thread.title, text, query)
        if score > 0:
            found.append((score, thread, text))
    found.sort(key=lambda item: (-item[0], item[1].title.casefold(), item[1].id))
    return [
        GlobalSearchHit(
            id=thread.id,
            kind="chat",
            title=thread.title,
            snippet=excerpt(text, query) or thread.title,
            score=score,
            navigation={"view": "chat", "thread_id": thread.id},
            metadata={
                "model_id": thread.model_id,
                "updated_at": thread.updated_at,
                "archived": thread.archived,
            },
        )
        for score, thread, text in found[:limit]
    ]


def _search_matters(
    repository: MatterDraftRepository,
    scope: MatterActorScope,
    query: str,
    limit: int,
) -> list[GlobalSearchHit]:
    """Search only matter metadata admitted by explicit membership."""

    results: list[GlobalSearchHit] = []
    for matter in repository.list_matters(
        tenant_id=scope.tenant_id,
        actor_user_id=scope.actor.id,
        limit=MAX_DRAFT_LIST_LIMIT,
    ):
        score = relevance(matter.name, "", query)
        if score <= 0:
            continue
        results.append(
            GlobalSearchHit(
                id=matter.id,
                kind="matter",
                title=matter.name,
                snippet=excerpt(matter.name, query),
                score=score,
                navigation={"view": "matters", "matter_id": matter.id},
                metadata={
                    "retention_days": matter.retention_days,
                    "version": matter.version,
                    "updated_at": matter.updated_at,
                },
            )
        )
    return _rank(results, limit)


def _search_drafts(
    repository: MatterDraftRepository,
    scope: MatterActorScope,
    query: str,
    limit: int,
) -> list[GlobalSearchHit]:
    """Search current owner-private drafts and recheck linked matter access."""

    snapshots = repository.search_drafts(
        query,
        tenant_id=scope.tenant_id,
        owner_user_id=scope.actor.id,
        limit=MAX_DRAFT_LIST_LIMIT,
    )
    return _draft_hits(repository, scope, snapshots, query, limit)


def _draft_hits(
    repository: MatterDraftRepository,
    scope: MatterActorScope,
    snapshots: Iterable[DraftSnapshot],
    query: str,
    limit: int,
) -> list[GlobalSearchHit]:
    results: list[GlobalSearchHit] = []
    for snapshot in snapshots:
        document = snapshot.document
        if document.matter_id is not None and not _matter_membership_allows_draft(
            repository,
            scope,
            document.matter_id,
        ):
            continue
        plain_content = _draft_plain_text(snapshot)
        score = relevance(document.title, plain_content, query)
        if score <= 0:
            continue
        navigation = {"view": "drafts", "draft_id": document.id, "kind": document.kind}
        if document.matter_id is not None:
            navigation["matter_id"] = document.matter_id
        results.append(
            GlobalSearchHit(
                id=document.id,
                kind="draft",
                title=document.title,
                snippet=(
                    excerpt(plain_content, query)
                    if relevance("", plain_content, query) > 0
                    else document.title
                ),
                score=score,
                navigation=navigation,
                metadata={
                    "matter_id": document.matter_id,
                    "current_revision": document.current_revision,
                    "updated_at": document.updated_at,
                },
            )
        )
    return _rank(results, limit)


def _matter_membership_allows_draft(
    repository: MatterDraftRepository,
    scope: MatterActorScope,
    matter_id: str,
) -> bool:
    try:
        repository.get_matter(
            matter_id,
            tenant_id=scope.tenant_id,
            actor_user_id=scope.actor.id,
        )
    except (MatterAccessDenied, MatterNotFound):
        return False
    return True


def _draft_plain_text(snapshot: DraftSnapshot) -> str:
    return draft_plain_text(snapshot.document, snapshot.revision)


def _search_review_matrices(
    review_store: ReviewStore,
    store: SeedStore,
    actor: User,
    query: str,
    limit: int,
) -> list[GlobalSearchHit]:
    results: list[GlobalSearchHit] = []
    for matrix in review_store.list_matrices(owner_user_id=actor.id):
        if not readable_review_documents(
            actor,
            store,
            tenant_id=matrix.tenant_id,
            config_ids=matrix.knowledge_config_ids,
            document_ids=matrix.document_ids,
        ):
            continue
        questions = " · ".join(
            [*(column.label for column in matrix.columns), *(column.question for column in matrix.columns)]
        )
        score = relevance(matrix.name, questions, query)
        if score <= 0:
            continue
        results.append(
            GlobalSearchHit(
                id=matrix.id,
                kind="review",
                title=matrix.name,
                snippet=excerpt(questions, query),
                score=score,
                navigation={"view": "review", "matrix_id": matrix.id},
                metadata={
                    "status": matrix.status,
                    "model_id": matrix.model_id,
                    "document_count": len(matrix.document_ids),
                    "column_count": len(matrix.columns),
                    "updated_at": matrix.updated_at,
                },
            )
        )
    return _rank(results, limit)


def _search_knowledge(
    store: SeedStore,
    actor: User,
    query: str,
    limit: int,
) -> list[GlobalSearchHit]:
    if not needles(query) or not group_permission_allowed(actor, store.groups, "knowledge_access"):
        return []
    configs = [config for config in store.knowledge_configs.values() if knowledge_access_allowed(actor, config)]
    if not configs:
        return []
    bases = [_knowledge_base_hit(config, query) for config in configs if names_everything(config.name, query)]
    names = {config.id: config.name for config in configs}
    return [*_rank(bases, limit), *_search_documents(store, actor, names, query)][:limit]


def _knowledge_base_hit(config: KnowledgeConfig, query: str) -> GlobalSearchHit:
    return GlobalSearchHit(
        id=config.id,
        kind="knowledge",
        title=config.name,
        snippet="Knowledge base",
        score=relevance(config.name, "", query),
        navigation={"view": "library", "knowledge_config_id": config.id},
        metadata={"knowledge_config_id": config.id, "source_type": config.source_type},
    )


def _search_documents(
    store: SeedStore,
    actor: User,
    base_names: dict[str, str],
    query: str,
) -> list[GlobalSearchHit]:
    """Each document once, at its best passage. Documents named for what was
    typed come first, then the order retrieval gave."""

    hits: dict[str, GlobalSearchHit] = {}
    # Dense retrieval always returns nearest neighbours, and its similarity
    # score does not separate relevant from irrelevant: a nonsense query scores
    # higher than a real one against the same corpus. Grounding a chat answer
    # still wants those neighbours, but a search box must not pad every query
    # with unrelated documents, so a hit has to contain something the user
    # typed. Because that test is applied after retrieval, and because one
    # document can hold many of the best passages, ask for the widest pool.
    chunks = store.retrieve_knowledge(actor, sorted(base_names), query, limit=_KNOWLEDGE_CANDIDATES)
    for chunk in sorted(chunks, key=lambda item: -item.score):
        # SeedStore intentionally retains a 0.1 deterministic fallback for chat
        # grounding. Global search must not present that as a real match.
        if chunk.score <= 0.1 or chunk.document_id in hits:
            continue
        if relevance(chunk.source_name, chunk.text, query) <= 0:
            continue
        hits[chunk.document_id] = _document_hit(chunk, base_names[chunk.knowledge_config_id], query)
    return sorted(hits.values(), key=lambda hit: not names_everything(hit.title, query))


def _document_hit(chunk: KnowledgeChunk, base_name: str, query: str) -> GlobalSearchHit:
    navigation = {
        "view": "library",
        "knowledge_config_id": chunk.knowledge_config_id,
        "document_id": chunk.document_id,
    }
    # When the name is what matched, no passage in it is the one looked for.
    by_name = names_everything(chunk.source_name, query) and not names_everything(chunk.text, query)
    if not by_name:
        navigation["chunk_id"] = chunk.id
        if chunk.page_start is not None:
            navigation["page"] = str(chunk.page_start)
    return GlobalSearchHit(
        id=chunk.id,
        kind="knowledge",
        title=chunk.source_name,
        snippet=f"In {base_name}" if by_name else excerpt(chunk.text, query),
        score=chunk.score,
        navigation=navigation,
        metadata={
            "knowledge_config_id": chunk.knowledge_config_id,
            "document_id": chunk.document_id,
            "source_uri": chunk.source_uri,
            "source_type": chunk.source_type,
            "page_start": chunk.page_start,
            "page_end": chunk.page_end,
            "locator": None if by_name else chunk.locator,
        },
    )


def _search_agent_profiles(
    store: SeedStore,
    actor: User,
    query: str,
    limit: int,
) -> list[GlobalSearchHit]:
    results: list[GlobalSearchHit] = []
    for model in store.models.values():
        if not is_workspace_agent_profile(model) or not model_access_allowed(
            actor, model, groups=store.groups
        ):
            continue
        score = relevance(model.name, f"{model.notes or ''}\n{model.meta_prompt or ''}", query)
        if score <= 0:
            continue
        results.append(_agent_hit(model, score))
    return _rank(results, limit)


def _agent_hit(model: ModelConfig, score: float) -> GlobalSearchHit:
    return GlobalSearchHit(
        id=model.id,
        kind="agent",
        title=model.name,
        snippet=_clip(model.notes or model.meta_prompt or ""),
        score=score,
        navigation={"view": "agents", "agent_profile_id": model.id},
        metadata={
            "visibility": model.visibility,
            "created_by": model.created_by,
        },
    )


def _search_automations(
    store: SeedStore,
    actor: User,
    query: str,
    limit: int,
) -> list[GlobalSearchHit]:
    results: list[GlobalSearchHit] = []
    for automation in _visible_automations(store, actor):
        instructions = "\n".join([automation.prompt, *(step.instruction for step in automation.steps)])
        score = relevance(automation.name, instructions, query)
        if score <= 0:
            continue
        results.append(_automation_hit(automation, score))
    return _rank(results, limit)


def _visible_automations(store: SeedStore, actor: User) -> list[Automation]:
    if is_platform_owner(actor):
        return list(store.automations.values())
    same_tenant = [
        automation
        for automation in store.automations.values()
        if automation.tenant_id == actor.tenant_id
    ]
    if is_tenant_admin(actor):
        return same_tenant
    return [automation for automation in same_tenant if automation.created_by == actor.id]


def _automation_hit(automation: Automation, score: float) -> GlobalSearchHit:
    return GlobalSearchHit(
        id=automation.id,
        kind="automation",
        title=automation.name,
        snippet=_clip(automation.prompt),
        score=score,
        navigation={"view": "automations", "automation_id": automation.id},
        metadata={
            "surface": automation.surface,
            "enabled": automation.enabled,
            "updated_at": automation.updated_at,
        },
    )


def _rank(results: list[GlobalSearchHit], limit: int) -> list[GlobalSearchHit]:
    results.sort(key=lambda item: (-item.score, item.title.casefold(), item.id))
    return results[:limit]


def _clip(value: str, limit: int = 300) -> str:
    normalized = " ".join(value.split())
    if len(normalized) <= limit:
        return normalized
    return f"{normalized[: limit - 3].rstrip()}..."
