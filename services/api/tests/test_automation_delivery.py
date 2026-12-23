"""What a finished automation run hands over: working citations in a chat, plain
ones in a draft, and a record of whose chats or drafts hold the result."""

from __future__ import annotations

import json
from datetime import UTC, datetime

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core import scheduler
from app.core.config import Settings
from app.core.model_gateway import ModelGatewayClient
from app.main import app
from app.models.schemas import (
    Automation,
    AutomationRunRecord,
    ContentFilter,
    ContentFilterRule,
    KnowledgeChunk,
    ModelConfig,
)
from app.repositories.deps import get_store
from app.repositories.identity_config_sql import IdentityConfigCorruptionError, _model_from_payload
from app.repositories.matters import MatterDraftRepository

client = TestClient(app)
PASSAGE = "Either party may terminate this lease on ninety days written notice."
REPLY = f"{PASSAGE} [K1]"


@pytest.fixture(autouse=True)
def reset_store():
    get_store.cache_clear()
    yield
    get_store.cache_clear()


def headers(user_id: str = "user-admin") -> dict[str, str]:
    return {"x-aperture-user": user_id}


def _hit(chunk_id: str, name: str, page: int, text: str = PASSAGE) -> KnowledgeChunk:
    return KnowledgeChunk(
        id=chunk_id,
        knowledge_config_id="knowledge-policy-library",
        document_id=f"doc-{chunk_id}",
        tenant_id="tenant-example",
        source_name=name,
        source_uri=f"kb://{chunk_id}",
        source_type="file",
        text=text,
        page_start=page,
        page_end=page,
        updated_at="2026-07-01T00:00:00+00:00",
    )


def _gateway(*replies: str, status: int = 200) -> ModelGatewayClient:
    remaining = list(replies)

    def handler(_request: httpx.Request) -> httpx.Response:
        if status != 200:
            return httpx.Response(status, json={"error": "upstream boom"})
        reply = remaining.pop(0) if len(remaining) > 1 else remaining[0]
        choice = {"index": 0, "message": {"role": "assistant", "content": reply}, "finish_reason": "stop"}
        return httpx.Response(200, json={"id": "gen", "choices": [choice]})

    return ModelGatewayClient(transport=httpx.MockTransport(handler))


@pytest.fixture
def knowledge_agent(monkeypatch) -> str:
    """An agent with a two-document knowledge base, on a connected provider."""
    store = get_store()
    provider = store.providers["provider-openrouter"]
    provider.connected = True
    store.create_provider_key(
        key_id="key-delivery-test",
        provider=provider,
        name="Delivery test",
        environment="Test",
        status="Active",
        expires="Not set",
        secret_value="openrouter-test-key",
    )
    store.models["agent-delivery"] = ModelConfig(
        id="agent-delivery",
        tenant_id="tenant-example",
        provider_id="provider-openrouter",
        provider_name="OpenRouter",
        name="Lease Analyst",
        upstream_model_id="openai/gpt-4o-mini",
        system_prompt="You read leases.",
        knowledge_config_ids=["knowledge-policy-library"],
        platform_enabled=True,
        is_custom=True,
        created_by="user-admin",
        visibility="tenant",
    )
    hits = [_hit("lease", "Harbor_lease.pdf", 12), _hit("menu", "Menu.pdf", 1, "Lunch is at noon.")]
    monkeypatch.setattr(store, "retrieve_knowledge", lambda *_a, **_k: hits)
    return "agent-delivery"


def _create(model_id: str, *, user: str = "user-admin", steps: int = 1, **overrides: object) -> str:
    payload = {
        "name": "Lease watch",
        "surface": "chat",
        "trigger_type": "daily",
        "time_of_day": "09:00",
        "prompt": "How can the lease end?",
        "steps": [{"model_id": model_id, "instruction": ""}] * steps,
        "enabled": True,
        **overrides,
    }
    created = client.post("/api/automations", json=payload, headers=headers(user))
    assert created.status_code == 201, created.text
    return created.json()["id"]


def _run(monkeypatch, automation_id: str, gateway: ModelGatewayClient, user: str = "user-admin") -> dict:
    monkeypatch.setattr("app.routes.automations.get_model_gateway_client", lambda: gateway)
    run = client.post(f"/api/automations/{automation_id}/run", json={"deliver": True}, headers=headers(user))
    assert run.status_code == 200, run.text
    return run.json()


def _delivered_message(run: dict):
    return get_store().chat_threads[run["thread_id"]].messages[-1]


def _draft_text(draft_id: str, owner: str = "user-admin") -> str:
    repository = MatterDraftRepository(get_store().application_state_repository.engine)
    return repository.get_draft(draft_id, tenant_id="tenant-example", owner_user_id=owner).revision.content


# --- Citations ----------------------------------------------------------------


def test_a_delivered_chat_opens_its_sources_at_the_page(monkeypatch, knowledge_agent) -> None:
    run = _run(monkeypatch, _create(knowledge_agent), _gateway(REPLY))
    message = _delivered_message(run)
    assert message.content == REPLY
    [citation] = message.citations
    assert (citation.k_index, citation.source_name, citation.cited) == (1, "Harbor_lease.pdf", True)
    assert (citation.document_id, citation.knowledge_config_id) == ("doc-lease", "knowledge-policy-library")
    assert (citation.page_start, citation.passage) == (12, PASSAGE)
    # The person's own message cites nothing.
    assert get_store().chat_threads[run["thread_id"]].messages[0].citations == []


def test_a_delivered_chat_goes_on_with_the_agent_that_answered(monkeypatch, knowledge_agent) -> None:
    by_agent = _run(monkeypatch, _create(knowledge_agent), _gateway("Ninety days [K1]."))
    assert get_store().chat_threads[by_agent["thread_id"]].agent_id == knowledge_agent

    store = get_store()
    store.models["plain-model"] = store.models[knowledge_agent].model_copy(
        update={
            "id": "plain-model",
            "is_custom": False,
            "created_by": None,
            "group_ids": store.users["user-admin"].group_ids,
        }
    )
    by_model = _run(monkeypatch, _create("plain-model"), _gateway("Ninety days."))
    assert get_store().chat_threads[by_model["thread_id"]].agent_id is None


def test_the_run_output_shown_in_the_console_carries_the_same_citations(monkeypatch, knowledge_agent) -> None:
    run = _run(monkeypatch, _create(knowledge_agent), _gateway(REPLY))
    [step] = run["transcript"]
    assert [item["document_id"] for item in step["citations"]] == ["doc-lease"]


def _screen(model_id: str, *, action: str, applies_to: str, pattern: str) -> None:
    store = get_store()
    rule = ContentFilterRule(id="rule-1", label="Notice", pattern=pattern, action=action, applies_to=applies_to)
    store.content_filters["filter-1"] = ContentFilter(id="filter-1", name="House rules", rules=[rule])
    store.models[model_id].content_filter_ids = ["filter-1"]


def test_an_automation_keeps_to_its_models_content_filters(monkeypatch, knowledge_agent) -> None:
    _screen(knowledge_agent, action="redact", applies_to="both", pattern="ninety days")
    sent: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(request.read().decode())
        choice = {"index": 0, "message": {"role": "assistant", "content": REPLY}, "finish_reason": "stop"}
        return httpx.Response(200, json={"id": "gen", "choices": [choice]})

    run = _run(monkeypatch, _create(knowledge_agent), ModelGatewayClient(transport=httpx.MockTransport(handler)))

    assert sent and "ninety days" not in "".join(sent)
    assert "ninety days" not in _delivered_message(run).content


def test_an_automation_a_filter_refuses_says_which_one(monkeypatch, knowledge_agent) -> None:
    _screen(knowledge_agent, action="block", applies_to="input", pattern="lease")
    automation_id = _create(knowledge_agent)
    monkeypatch.setattr("app.routes.automations.get_model_gateway_client", lambda: _gateway(REPLY))

    refused = client.post(f"/api/automations/{automation_id}/run", json={"deliver": True}, headers=headers())

    assert refused.status_code == 502
    assert "content filter 'House rules' stopped this request: Notice detected" in refused.json()["detail"]


def test_a_delivered_draft_names_its_sources_in_words(monkeypatch, knowledge_agent) -> None:
    run = _run(monkeypatch, _create(knowledge_agent, surface="draft"), _gateway(f"# Memo\n\n{REPLY} See also [K7]."))
    content = _draft_text(run["draft_id"])
    assert "written notice. (Harbor lease, p. 12) See also." in content
    assert "<h2>Sources</h2>" in content and "<li>Harbor lease, p. 12</li>" in content
    assert "[K" not in content


def test_only_the_last_steps_sources_travel_with_the_result(monkeypatch, knowledge_agent) -> None:
    gateway = _gateway("Lunch is at noon [K2].", REPLY)
    run = _run(monkeypatch, _create(knowledge_agent, steps=2), gateway)
    assert [item.source_name for item in _delivered_message(run).citations] == ["Harbor_lease.pdf"]


def test_a_delivered_citation_hides_what_the_reply_had_to_hide(monkeypatch, knowledge_agent) -> None:
    store = get_store()
    text = "Tenant SSN 123-45-6789 is on file."
    monkeypatch.setattr(store, "retrieve_knowledge", lambda *_a, **_k: [_hit("lease", "Lease.pdf", 2, text)])
    enabled = client.patch("/api/admin/privacy/policy", json={"enabled": True}, headers=headers())
    assert enabled.status_code == 200
    run = _run(monkeypatch, _create(knowledge_agent), _gateway(f"{text} [K1]"))
    assert "123-45-6789" not in store.chat_threads[run["thread_id"]].model_dump_json()
    assert "123-45-6789" not in json.dumps(run["transcript"])


def test_a_blocked_term_in_a_passage_is_withheld_from_the_citation(monkeypatch, knowledge_agent) -> None:
    store = get_store()
    rule = ContentFilterRule(id="rule-1", label="Notice", pattern="ninety", action="block", applies_to="output")
    store.content_filters["filter-1"] = ContentFilter(
        id="filter-1", tenant_id="tenant-example", name="Notice terms", rules=[rule]
    )
    store.models[knowledge_agent].content_filter_ids = ["filter-1"]
    run = _run(monkeypatch, _create(knowledge_agent), _gateway("It can end on notice [K1]."))
    [citation] = _delivered_message(run).citations
    assert "ninety" not in citation.model_dump_json()


# --- A real scheduled fire -----------------------------------------------------


def _tick(monkeypatch, at: datetime, gateway: ModelGatewayClient) -> None:
    """One scheduler pass at a chosen moment."""
    monkeypatch.setattr(scheduler.clock, "now", lambda: at)
    monkeypatch.setattr(scheduler, "get_model_gateway_client", lambda: gateway)
    scheduler.scheduler_pass(get_store(), Settings())


def _at(day: int, hour: int, minute: int = 0) -> datetime:
    return datetime(2026, 7, day, hour, minute, tzinfo=UTC)


def test_a_scheduled_fire_delivers_a_cited_chat_at_the_chosen_local_time(monkeypatch, knowledge_agent) -> None:
    monkeypatch.setattr(scheduler.clock, "now", lambda: _at(6, 12))
    key = _create(knowledge_agent, timezone="America/Chicago")  # 09:00 Chicago is 14:00 UTC
    store = get_store()

    _tick(monkeypatch, _at(6, 13, 59), _gateway(REPLY))
    assert store.automations[key].run_history == []

    _tick(monkeypatch, _at(6, 14, 0), _gateway(REPLY))
    _tick(monkeypatch, _at(6, 14, 1), _gateway(REPLY))
    [record] = store.automations[key].run_history
    assert (record.status, record.trigger, record.run_by) == ("succeeded", "scheduled", "user-admin")
    thread = store.chat_threads[record.thread_id]
    assert thread.owner_user_id == "user-admin"
    assert thread.title == "Lease watch — Jul 06, 2026 09:00 CDT"
    assert thread.messages[-1].citations[0].document_id == "doc-lease"

    _tick(monkeypatch, _at(7, 14, 0), _gateway(REPLY))
    assert len(store.automations[key].run_history) == 2


def test_three_scheduled_failures_pause_and_a_success_in_between_starts_over(monkeypatch, knowledge_agent) -> None:
    monkeypatch.setattr(scheduler.clock, "now", lambda: _at(1, 0))
    key = _create(knowledge_agent)
    store = get_store()
    broken = _gateway(status=500)
    for day, gateway in ((1, broken), (2, broken), (3, _gateway(REPLY)), (4, broken), (5, broken)):
        _tick(monkeypatch, _at(day, 9), gateway)
    assert store.automations[key].enabled is True
    assert store.automations[key].consecutive_failures == 2

    _tick(monkeypatch, _at(6, 9), broken)
    paused = store.automations[key]
    assert (paused.enabled, paused.consecutive_failures) == (False, 3)
    assert "paused after 3 failed scheduled runs" in paused.last_run_status
    actions = [event.action for event in store.audit_events if event.target == key]
    assert actions.count("automation.auto_paused") == 1

    _tick(monkeypatch, _at(7, 9), broken)
    assert len(store.automations[key].run_history) == 6


# --- Whose chats hold the result -------------------------------------------------


def test_the_history_says_who_ran_it_and_so_who_holds_the_result(monkeypatch, knowledge_agent) -> None:
    store = get_store()
    monkeypatch.setattr("app.routes.automations.assert_model_access", lambda *_a, **_k: None)
    key = _create(knowledge_agent, user="user-jane")
    run = _run(monkeypatch, key, _gateway(REPLY), user="user-admin")
    assert store.chat_threads[run["thread_id"]].owner_user_id == "user-admin"
    seen_by_creator = client.get("/api/automations", headers=headers("user-jane")).json()
    assert seen_by_creator[0]["run_history"][0]["run_by"] == "user-admin"


def test_a_failed_run_also_says_who_ran_it(monkeypatch, knowledge_agent) -> None:
    key = _create(knowledge_agent)
    monkeypatch.setattr("app.routes.automations.get_model_gateway_client", lambda: _gateway(status=500))
    assert client.post(f"/api/automations/{key}/run", json={"deliver": True}, headers=headers()).status_code == 502
    assert get_store().automations[key].run_history[0].run_by == "user-admin"


def test_run_history_stored_before_the_runner_was_recorded_still_loads() -> None:
    stored = Automation(
        id="automation-old",
        tenant_id="tenant-example",
        name="Old",
        run_history=[AutomationRunRecord(at="2026-07-01T00:00:00+00:00", status="succeeded")],
    ).model_dump(mode="json")
    del stored["run_history"][0]["run_by"]
    loaded = _model_from_payload(Automation, stored, "automations")
    assert loaded.run_history[0].run_by is None

    stored["run_history"][0]["unknown"] = "value"
    with pytest.raises(IdentityConfigCorruptionError):
        _model_from_payload(Automation, stored, "automations")
