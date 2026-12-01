"""A failed platform web search no longer fails a chat or Drafts reply.

The search engine is a real ``WebSearchClient`` on a transport that refuses
the connection with a private address in its error text, so each test can
prove that the address reaches neither the person, the model, nor the audit
trail. The model provider is mocked the same way. All data is synthetic.
"""

from __future__ import annotations

import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.chat_run_replies import reply_outcome
from app.core.chat_runs import transcript_of
from app.core.model_gateway import ModelGatewayClient
from app.core.web_search import WebSearchClient
from app.main import app
from app.repositories.deps import get_store

client = TestClient(app)

PRIVATE_ADDRESS = "10.20.30.40"
FAILED_FACT = {"kind": "web", "failed": True, "engine": "duckduckgo", "reason": "could not be reached"}
FAILURE = {"engine": "duckduckgo", "reason": "could not be reached"}


@pytest.fixture(autouse=True)
def reset_store() -> None:
    get_store.cache_clear()
    yield
    get_store.cache_clear()


def headers(user_id: str = "user-admin") -> dict[str, str]:
    values = {"x-aperture-user": user_id}
    if user_id == "user-owner":
        values["x-aperture-tenant"] = "example"
    return values


def activate_openai() -> None:
    store = get_store()
    provider = store.providers["provider-openai"]
    provider.connected = True
    store.create_provider_key(
        key_id="key-provider-openai-web-failure",
        provider=provider,
        name="OpenAI synthetic",
        environment="Test",
        status="Active",
        expires="Not set",
        secret_value="synthetic-openai-key",
    )


def break_the_search_engine(monkeypatch: pytest.MonkeyPatch) -> None:
    def refuse(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError(f"connection refused by http://{PRIVATE_ADDRESS}:8080/search")

    monkeypatch.setattr(
        "app.routes.chat.web_search_client_from_config",
        lambda _settings: WebSearchClient(engine="duckduckgo", transport=httpx.MockTransport(refuse)),
    )


def answer_with(monkeypatch: pytest.MonkeyPatch, sent: list[dict]) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.read().decode())
        sent.append(body)
        if body.get("stream"):
            frames = [
                {"choices": [{"index": 0, "delta": {"content": "From what I know."}}]},
                {"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]},
            ]
            text = "".join(f"data: {json.dumps(frame)}\n\n" for frame in frames) + "data: [DONE]\n\n"
            return httpx.Response(200, text=text, headers={"content-type": "text/event-stream"})
        return httpx.Response(
            200,
            json={
                "id": "gen-web-failure",
                "choices": [
                    {"index": 0, "message": {"role": "assistant", "content": "From what I know."}, "finish_reason": "stop"}
                ],
                "usage": {"prompt_tokens": 20, "completion_tokens": 5, "total_tokens": 25},
            },
        )

    monkeypatch.setattr(
        "app.routes.chat.get_model_gateway_client",
        lambda: ModelGatewayClient(transport=httpx.MockTransport(handler)),
    )


def ask(**overrides: object) -> httpx.Response:
    return client.post(
        "/api/chat/complete",
        json={
            "model": "gpt-4.1",
            "messages": [{"role": "user", "content": "What changed with the filing deadline today?"}],
            "web_enabled": True,
            "citations_enabled": True,
            "thread_id": "thread-web-failure",
            **overrides,
        },
        headers=headers("user-admin"),
    )


def audit_rows(action: str) -> list:
    return [event for event in get_store().audit_events if event.action == action]


@pytest.mark.parametrize("surface", ["chat", "draft"])
def test_a_reply_is_still_written_when_the_web_search_fails(monkeypatch: pytest.MonkeyPatch, surface: str) -> None:
    activate_openai()
    break_the_search_engine(monkeypatch)
    sent: list[dict] = []
    answer_with(monkeypatch, sent)

    response = ask(surface=surface)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["choices"][0]["message"]["content"] == "From what I know."
    # The failure is the first thing the reply reports, and nothing is cited from the web.
    assert body["activity"][0] == FAILED_FACT
    assert [item for item in body["citations"] if item["source_type"] == "web"] == []

    # The model is told the truth: no results, and no claim of having looked.
    instructions = sent[0]["messages"][0]["content"]
    assert "Web search: the live web search for this turn failed" in instructions
    assert "No web results are included" in instructions
    assert "Do not say or imply that you looked anything up online" in instructions
    assert "do not cite online sources" in instructions
    assert "Answer from your own knowledge" in instructions
    assert "no live web results were available this time" in instructions
    assert "Today is " in instructions
    assert "are included below" not in instructions
    assert "provider-hosted public web search" not in instructions
    assert "[W1]" not in instructions
    assert "Live web search results" not in instructions

    # The failure has its own audit row, and the completion row records it too.
    (failed,) = audit_rows("chat.web_search_failed")
    assert failed.actor_id == "user-admin"
    assert failed.target == "gpt-4.1"
    assert failed.metadata == {**FAILURE, "surface": surface, "thread_id": "thread-web-failure"}
    (completion,) = audit_rows("chat.completion")
    assert completion.metadata["runtime_context"]["web_search_failure"] == FAILURE
    assert "web_results" not in completion.metadata["runtime_context"]

    # The engine's own error text, with its internal address, went nowhere.
    for text in (response.text, json.dumps(sent), failed.model_dump_json(), completion.model_dump_json()):
        assert PRIVATE_ADDRESS not in text


def test_a_streamed_reply_reports_the_failed_search_once_in_place_of_the_web_fact(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    activate_openai()
    break_the_search_engine(monkeypatch)
    answer_with(monkeypatch, [])

    response = ask(stream=True)

    assert response.status_code == 200, response.text
    events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: {")]
    first_delta = next(index for index, event in enumerate(events) if "delta" in event)
    opening = [event["activity"] for event in events[:first_delta] if "activity" in event]
    assert [fact for fact in opening if fact["kind"] == "web"] == [FAILED_FACT]
    assert [event["activity"] for event in events if event.get("activity", {}).get("kind") == "web"] == [FAILED_FACT]
    assert "".join(event.get("delta", "") for event in events) == "From what I know."
    assert PRIVATE_ADDRESS not in response.text
    assert len(audit_rows("chat.web_search_failed")) == 1


def test_a_reply_the_server_finishes_keeps_the_failed_search_in_its_recorded_activity(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    activate_openai()
    break_the_search_engine(monkeypatch)
    answer_with(monkeypatch, [])
    frames = [line[len("data: ") :] for line in ask(stream=True).text.splitlines() if line.startswith("data: ")]

    outcome = reply_outcome(transcript_of(frames), base_text="", cancelled=False)

    assert outcome.status == "ok"
    assert [fact for fact in outcome.activities if fact["kind"] == "web"] == [FAILED_FACT]


def test_a_reply_without_web_keeps_its_instructions_and_reports_no_web_fact(monkeypatch: pytest.MonkeyPatch) -> None:
    activate_openai()
    break_the_search_engine(monkeypatch)
    sent: list[dict] = []
    answer_with(monkeypatch, sent)

    response = ask(web_enabled=False)

    assert response.status_code == 200, response.text
    assert response.json()["activity"] == []
    assert "Web search" not in sent[0]["messages"][0]["content"]
    assert audit_rows("chat.web_search_failed") == []


def expect_unavailable(response: httpx.Response) -> None:
    assert response.status_code == 503, response.text
    assert response.json()["detail"] == (
        "Web search (duckduckgo) is unavailable: it could not be reached. "
        "Turn off Web for this reply to continue without it."
    )
    assert response.headers["x-aperture-retryable"] == "false"
    assert PRIVATE_ADDRESS not in response.text
    assert audit_rows("chat.web_search_failed") == []


@pytest.mark.parametrize("path", ["/v1/chat/completions", "/v1/responses"])
def test_a_gateway_client_is_still_told_the_search_is_unavailable(monkeypatch: pytest.MonkeyPatch, path: str) -> None:
    activate_openai()
    break_the_search_engine(monkeypatch)
    answer_with(monkeypatch, [])
    store = get_store()
    store.platform_settings.downstream_api_enabled = True
    next(iter(store.groups.values())).permissions["api_access"] = True

    response = client.post(
        path,
        json={
            "model": "gpt-4.1",
            "messages": [{"role": "user", "content": "Search the web."}],
            "web_enabled": True,
        },
        headers=headers("user-owner"),
    )

    expect_unavailable(response)


@pytest.mark.parametrize("surface", ["agent", "automation", "gateway", "Chat", ""])
def test_any_other_surface_on_the_chat_route_is_still_told_the_search_is_unavailable(
    monkeypatch: pytest.MonkeyPatch, surface: str
) -> None:
    activate_openai()
    break_the_search_engine(monkeypatch)
    answer_with(monkeypatch, [])

    expect_unavailable(ask(surface=surface))
