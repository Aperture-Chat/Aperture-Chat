"""A search that found nothing says so, to the model and to the person."""

from __future__ import annotations

from typing import Any

import pytest

from app.core import automation_runner
from app.core.knowledge_matches import NO_CLOSE_MATCH, close_matches, none_matches
from app.core.vector_store import NO_MATCH_SCORE
from app.models.schemas import KnowledgeChunk, ModelConfig
from app.repositories.deps import get_store
from app.routes import chat as chat_route

BASE = "knowledge-box-matters"


@pytest.fixture(autouse=True)
def reset_store():
    get_store.cache_clear()
    yield
    get_store.cache_clear()


def _passage(name: str, score: float) -> KnowledgeChunk:
    return KnowledgeChunk(
        id=f"chunk-{name}", knowledge_config_id=BASE, document_id=f"doc-{name}", tenant_id="tenant-example",
        source_name=f"{name}.txt", source_uri=f"box://files/{name}", source_type="box", text=f"The {name} passage.",
        ordinal=0, acl_group_ids=[], updated_at="2026-12-21T00:00:00Z", score=score,
    )


FOUND, FILLER = _passage("found", 4.2), _passage("filler", NO_MATCH_SCORE)


def test_what_a_search_only_filled_up_with_is_not_a_match() -> None:
    assert close_matches([FOUND, FILLER]) == [FOUND]
    assert close_matches([FILLER]) == []


def test_only_a_search_without_any_match_is_called_one() -> None:
    assert none_matches([NO_MATCH_SCORE, NO_MATCH_SCORE])
    assert not none_matches([NO_MATCH_SCORE, 4.2])
    assert not none_matches([])


@pytest.mark.parametrize(("found", "told"), [([FOUND, FILLER], False), ([FILLER], True)])
def test_the_model_is_told_when_no_excerpt_matches(found: list[KnowledgeChunk], told: bool) -> None:
    hits = [chat_route._runtime_knowledge_hit(hit, k_index=index) for index, hit in enumerate(found, start=1)]
    model = ModelConfig(id="m", provider_id="p", provider_name="P", name="M")
    prompt = chat_route._runtime_prompt(model, {"knowledge_hits": hits})
    assert "The filler passage." in prompt
    assert (NO_CLOSE_MATCH in prompt) is told


def _searching(monkeypatch: pytest.MonkeyPatch, *found: KnowledgeChunk) -> None:
    monkeypatch.setattr(type(get_store()), "retrieve_knowledge", lambda *_args, **_kwargs: list(found))


def test_a_search_the_model_asks_for_finds_nothing_instead_of_filler(monkeypatch: pytest.MonkeyPatch) -> None:
    store = get_store()
    context: dict[str, object] = {"knowledge_config_ids": [BASE], "knowledge_hits": []}
    _searching(monkeypatch, FILLER)
    result = chat_route._search_knowledge_step(store, store.users["user-jane"], context, "vaccine")
    assert (result.found, result.lines, context["knowledge_hits"]) == (0, (), [])
    _searching(monkeypatch, FOUND, FILLER)
    result = chat_route._search_knowledge_step(store, store.users["user-jane"], context, "found")
    assert result.found == 1


def test_an_automation_is_told_too(monkeypatch: pytest.MonkeyPatch) -> None:
    store = get_store()
    model = store.models["agent-client-update"].model_copy(update={"knowledge_config_ids": [BASE]})

    def sections(*found: KnowledgeChunk) -> tuple[str, list[Any]]:
        _searching(monkeypatch, *found)
        text, passages = automation_runner._step_context(store, store.users["user-admin"], model, "Weekly summary", step_label="Step 1")
        return "\n".join(text), passages

    text, passages = sections(FILLER)
    assert NO_CLOSE_MATCH in text and passages == [FILLER]
    text, passages = sections(FOUND, FILLER)
    assert NO_CLOSE_MATCH not in text and passages == [FOUND, FILLER]
