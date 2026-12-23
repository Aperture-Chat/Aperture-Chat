"""A model's content filters hold for everything sent to it, whichever feature asked."""

from __future__ import annotations

import json
from dataclasses import replace

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.content_filters import screen_answer
from app.core.model_gateway import (
    ModelContentFiltered,
    ModelGatewayClient,
    ModelGatewayRoute,
    resolve_model_route,
)
from app.core.security import SecretVault
from app.main import app
from app.models.schemas import ContentFilter
from app.repositories.deps import get_store
from app.repositories.seed import SeedStore


def _filter(*, action: str = "redact", applies_to: str = "both", pattern: str = r"Falcon") -> ContentFilter:
    return ContentFilter(
        id="filter-house",
        name="House rules",
        rules=[{"id": "r1", "label": "Project name", "pattern": pattern, "action": action, "applies_to": applies_to}],
    )


def _route(*filters: ContentFilter, kind: str = "openai") -> ModelGatewayRoute:
    return ModelGatewayRoute(
        provider_id="provider-test",
        provider_name="Test",
        provider_kind=kind,
        auth_type="api-key",
        upstream_model="model-test",
        base_url="https://models.example.test/v1",
        configured=True,
        status_message="ready",
        secret_value="test-key",
        content_filters=filters,
    )


class _Provider:
    """Records what reached the provider and answers with fixed words."""

    def __init__(self, answer: str = "All good.") -> None:
        self.sent: list[dict] = []
        self.answer = answer
        self.client = ModelGatewayClient(transport=httpx.MockTransport(self._reply))

    def _reply(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.read().decode())
        self.sent.append(body)
        if body.get("stream"):
            chunk = {"choices": [{"index": 0, "delta": {"content": self.answer}}]}
            return httpx.Response(200, text=f"data: {json.dumps(chunk)}\n\ndata: [DONE]\n\n")
        return httpx.Response(
            200, json={"choices": [{"message": {"role": "assistant", "content": self.answer}}], "usage": {}}
        )


def _said(text: str, role: str = "user") -> list[dict]:
    return [{"role": role, "content": text}]


def _answer(payload: dict) -> str:
    return payload["choices"][0]["message"]["content"]


def test_words_a_filter_hides_never_reach_the_provider_from_any_part_of_a_request() -> None:
    provider = _Provider()
    messages = [
        {"role": "system", "content": "Passage: Falcon closes in May."},
        {"role": "assistant", "content": "Falcon it is."},
        {"role": "tool", "tool_call_id": "t1", "content": "Falcon"},
        {"role": "user", "content": [{"type": "text", "text": "What is Falcon?"}, {"type": "image_url", "image_url": {"url": "data:,"}}]},
    ]

    provider.client.complete(route=_route(_filter()), messages=messages)

    assert "Falcon" not in json.dumps(provider.sent)
    assert "[REDACTED · Project name]" in json.dumps(provider.sent, ensure_ascii=False)
    # The caller's own copy, which may be what gets saved, is left alone.
    assert "Falcon" in messages[0]["content"]


def test_a_blocked_request_is_refused_in_words_before_anything_is_sent() -> None:
    provider = _Provider()

    with pytest.raises(ModelContentFiltered) as refused:
        provider.client.complete(route=_route(_filter(action="block")), messages=_said("Tell me about Falcon"))

    assert str(refused.value) == (
        "The content filter 'House rules' stopped this request: Project name detected. Nothing was sent to the model."
    )
    assert not refused.value.retryable
    assert provider.sent == []


def test_an_instruction_that_names_a_blocked_word_does_not_stop_every_request() -> None:
    provider = _Provider()

    provider.client.complete(
        route=_route(_filter(action="block")), messages=[*_said("Never mention Falcon.", "system"), *_said("Hello")]
    )

    assert len(provider.sent) == 1


def test_an_answer_is_screened_too() -> None:
    provider = _Provider("Falcon closes in May.")

    hidden = provider.client.complete(route=_route(_filter()), messages=_said("When?"))
    withheld = provider.client.complete(route=_route(_filter(action="block")), messages=_said("When?"))

    assert _answer(hidden) == "[REDACTED · Project name] closes in May."
    assert _answer(withheld) == (
        "[Response withheld by content filter 'House rules': Project name detected in the model output.]"
    )
    # Said the way providers say it, so nothing takes the notice for an answer.
    assert withheld["choices"][0]["finish_reason"] == "content_filter"
    assert "finish_reason" not in hidden["choices"][0]


def test_a_rule_for_one_direction_leaves_the_other_alone() -> None:
    provider = _Provider("Falcon")

    kept = provider.client.complete(route=_route(_filter(applies_to="input")), messages=_said("Hello"))
    provider.client.complete(route=_route(_filter(applies_to="output")), messages=_said("Falcon"))

    assert _answer(kept) == "Falcon"
    assert provider.sent[1]["messages"][0]["content"] == "Falcon"


def test_a_caller_that_screens_answers_itself_gets_them_as_written() -> None:
    provider = _Provider("Falcon")
    route = replace(_route(_filter()), screens_answers=False)

    assert _answer(provider.client.complete(route=route, messages=_said("Falcon"))) == "Falcon"
    assert "Falcon" not in json.dumps(provider.sent)


@pytest.mark.parametrize("ask", ["stream", "stream_events", "generate_images"])
def test_every_way_of_asking_a_model_screens_what_is_sent(ask: str) -> None:
    provider = _Provider()

    reply = getattr(provider.client, ask)(route=_route(_filter()), messages=_said("Draw Falcon"))
    if ask != "generate_images":
        list(reply)

    assert len(provider.sent) == 1
    assert "Falcon" not in json.dumps(provider.sent)


def test_an_answer_without_words_is_passed_on_as_it_is() -> None:
    client = ModelGatewayClient(transport=httpx.MockTransport(lambda _request: httpx.Response(200, json={"choices": [
        {"message": {"role": "assistant", "content": None, "tool_calls": [{"id": "t1"}]}}, {"message": None}, "stray"]})))

    payload = client.complete(route=_route(_filter()), messages=_said("Hello"))

    assert payload["choices"][0]["message"]["tool_calls"] == [{"id": "t1"}]


@pytest.mark.parametrize("payload", [{"id": "gen-1"}, {"choices": None}, {"choices": ["text"]}, "not a reply", None])
def test_a_reply_in_an_unexpected_shape_is_left_for_the_caller_to_judge(payload) -> None:
    assert screen_answer([_filter()], payload) == payload


def test_a_route_carries_the_filters_of_its_model() -> None:
    store = SeedStore(SecretVault("test-secret"))
    store.content_filters["filter-house"] = _filter()
    model = store.models["gpt-4o-mini"].model_copy(update={"content_filter_ids": ["filter-house", "cf-preset-pii-hipaa"]})

    route = resolve_model_route(store, model, tenant_id="tenant-example")

    assert [content_filter.id for content_filter in route.content_filters] == ["filter-house", "cf-preset-pii-hipaa"]
    assert route.screens_answers


def test_a_chat_keeps_its_name_when_a_filter_withholds_the_new_one(monkeypatch) -> None:
    client, jane = TestClient(app), {"x-aperture-user": "user-jane"}
    get_store.cache_clear()
    said = [
        {"id": f"m{index}", "role": role, "content": "Hello.", "createdAt": "10:00 AM", "status": "ok"}
        for index, role in enumerate(("user", "assistant"))
    ]
    chat = {"title": "Lease questions", "model_id": "gpt-4o-mini", "group_id": "group-litigation", "messages": said}
    assert client.put("/api/chat/threads/thread-name", json=chat, headers=jane).status_code == 200
    route = replace(_route(_filter(action="block")), screens_answers=False)
    monkeypatch.setattr("app.routes.chat._resolve_gateway_route", lambda *_args, **_kwargs: route)
    monkeypatch.setattr("app.routes.chat.get_model_gateway_client", lambda: _Provider("Falcon closing").client)

    kept = client.post("/api/chat/threads/thread-name/title/generate", headers=jane)

    assert kept.status_code == 503
    assert get_store().chat_threads["thread-name"].title == "Lease questions"
    get_store.cache_clear()


@pytest.mark.parametrize("role", ["developer", "assistant", "tool"])
def test_a_blocked_word_in_a_non_system_message_is_refused_before_sending(role: str) -> None:
    provider = _Provider()

    with pytest.raises(ModelContentFiltered):
        provider.client.complete(
            route=_route(_filter(action="block")),
            messages=[{"role": role, "content": "Tell me about Falcon"}],
        )

    assert provider.sent == []


@pytest.mark.parametrize("role", ["user", "system", "developer", "assistant", "tool"])
def test_chat_endpoint_refuses_blocked_words_in_any_caller_message_role(monkeypatch, role: str) -> None:
    client, jane = TestClient(app), {"x-aperture-user": "user-jane"}
    get_store.cache_clear()
    store = get_store()
    store.content_filters["filter-house"] = _filter(action="block")
    store.models["gpt-4o-mini"].content_filter_ids = ["filter-house"]
    provider = _Provider()
    monkeypatch.setattr("app.routes.chat._resolve_gateway_route", lambda *_args, **_kwargs: _route(_filter(action="block")))
    monkeypatch.setattr("app.routes.chat.get_model_gateway_client", lambda: provider.client)

    response = client.post(
        "/api/chat/complete",
        headers=jane,
        json={"model": "gpt-4o-mini", "messages": [{"role": role, "content": "About Falcon."}]},
    )

    assert response.status_code == 400
    assert "House rules" in response.json()["detail"]
    assert provider.sent == []
    get_store.cache_clear()


def test_a_content_filter_refusal_never_switches_to_another_model() -> None:
    from app.core.model_fallback import reason_to_switch

    assert reason_to_switch(ModelContentFiltered("Stopped by filter.")) is None


def test_a_content_filter_refusal_during_a_stream_continuation_reports_an_error(monkeypatch) -> None:
    from app.routes import chat as chat_route

    client, jane = TestClient(app), {"x-aperture-user": "user-jane"}
    get_store.cache_clear()
    calls = 0

    def fake_stream(_client, **_kwargs):
        nonlocal calls
        calls += 1
        if calls == 1:
            _kwargs["usage_sink"]["finish_reason"] = "length"
            yield "Opening paragraph."
            return
        raise ModelContentFiltered("The content filter 'House rules' stopped this request.")

    route = replace(_route(_filter(action="block")), screens_answers=False)
    monkeypatch.setattr(chat_route, "_resolve_gateway_route", lambda *_args, **_kwargs: route)
    monkeypatch.setattr(chat_route, "_gateway_stream", fake_stream)
    monkeypatch.setattr(chat_route, "get_model_gateway_client", lambda: _Provider().client)

    response = client.post(
        "/api/chat/complete",
        headers=jane,
        json={"model": "gpt-4o-mini", "stream": True, "messages": [{"role": "user", "content": "Write long."}]},
    )

    assert response.status_code == 200
    assert "House rules" in response.text
    assert '"error"' in response.text
    get_store.cache_clear()
