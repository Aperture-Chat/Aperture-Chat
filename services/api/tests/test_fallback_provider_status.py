"""The hand-over audit event says what the failing model's provider answered.

When a model fails, another answers and the person still gets a reply, so
nobody notices. The audit event for the hand-over carries the provider's HTTP
status, so an administrator can tell a passing rate limit (429) from a
deployment that no longer exists (404). A cause with no status (a dropped
connection, a timeout, an empty reply, a withheld reply) records none.
"""

from __future__ import annotations

import httpx
import pytest

from app.core.provider_filter import STAND_IN_REPLY
from app.repositories.deps import get_store
from app.routes.chat import PROVIDER_STATUS_AUDIT_ENTRY
from tests.test_chat_provider_filter import _draft_turns, _turns
from tests.test_upstream_unavailable import (  # noqa: F401 - reset_store is an autouse fixture
    IN_STREAM_REFUSAL,
    _ask,
    _draft,
    _fallback_audit,
    _only_models,
    _serve,
    _sse,
    _text,
    _whole,
    _words,
    client,
    reset_store,
)

ANSWER = _sse(_words("May it please "), _words("the court.", "stop"))
DRAFT = "<h1>The Hundred Years' War</h1><p>It began in 1337.</p>"


def _the_hand_over(reason: str) -> dict:
    """The one hand-over event's metadata, after checking what it always says."""
    audit = _fallback_audit()
    assert [event.target_name for event in audit] == ["gpt-4.1"]
    metadata = audit[0].metadata
    assert metadata["fallback_from"] == "gpt-4o-mini"
    assert metadata["reason"] == reason
    return metadata


def _whole_chat() -> httpx.Response:
    return client.post(
        "/api/chat/complete",
        json={
            "model": "gpt-4o-mini",
            "messages": [{"role": "user", "content": "Draft the oral argument."}],
            "stream": False,
        },
        headers={"x-aperture-user": "user-jane"},
    )


def test_the_entry_name_survives_audit_redaction() -> None:
    store = get_store()
    event = store.record_audit(store.users["user-jane"], "chat.completion_fallback", "gpt-4.1", {PROVIDER_STATUS_AUDIT_ENTRY: 404})
    assert event.metadata[PROVIDER_STATUS_AUDIT_ENTRY] == 404
    assert PROVIDER_STATUS_AUDIT_ENTRY == "provider_http_status"


# --- A failure that carries a status ----------------------------------------------


@pytest.mark.parametrize(
    ("failure", "status_code"),
    [
        (httpx.Response(404, content=b"no such deployment"), 404),
        (httpx.Response(429, content=b"slow down"), 429),
        (httpx.Response(500, content=b"upstream exploded"), 500),
        (_sse({"choices": [], "error": {"code": 503, "message": "Overloaded."}}), 503),
    ],
    ids=["http-404", "http-429", "http-500", "error-in-stream-503"],
)
def test_a_streamed_reply_handed_over_records_the_providers_status(
    monkeypatch: pytest.MonkeyPatch, failure: httpx.Response, status_code: int
) -> None:
    _only_models("gpt-4o-mini", "gpt-4.1")
    _serve(monkeypatch, {"gpt-4o-mini": [failure], "gpt-4.1": [ANSWER]})

    assert _text(_ask()) == "May it please the court."

    assert _the_hand_over("model_failed")[PROVIDER_STATUS_AUDIT_ENTRY] == status_code


def test_an_upstream_that_turns_the_reply_away_records_its_status_too(monkeypatch: pytest.MonkeyPatch) -> None:
    _only_models("gpt-4o-mini", "gpt-4.1")
    _serve(monkeypatch, {"gpt-4o-mini": [_sse(IN_STREAM_REFUSAL)], "gpt-4.1": [ANSWER]})

    _ask()

    assert _the_hand_over("provider_unavailable")[PROVIDER_STATUS_AUDIT_ENTRY] == 502


def test_a_whole_chat_reply_handed_over_records_the_providers_status(monkeypatch: pytest.MonkeyPatch) -> None:
    _only_models("gpt-4o-mini", "gpt-4.1")
    _serve(
        monkeypatch,
        {"gpt-4o-mini": [httpx.Response(404, content=b"no such deployment")], "gpt-4.1": [_whole("May it please the court.")]},
    )

    response = _whole_chat()

    assert response.status_code == 200, response.text
    assert "May it please the court." in response.json()["choices"][0]["message"]["content"]
    assert _the_hand_over("model_failed")[PROVIDER_STATUS_AUDIT_ENTRY] == 404


def test_a_draft_handed_over_records_the_providers_status(monkeypatch: pytest.MonkeyPatch) -> None:
    _only_models("gpt-4o-mini", "gpt-4.1")
    _serve(
        monkeypatch,
        {"gpt-4o-mini": [httpx.Response(404, content=b"no such deployment")], "gpt-4.1": [_whole(DRAFT)]},
    )

    response = _draft()

    assert response.status_code == 200, response.text
    metadata = _the_hand_over("model_failed")
    assert metadata[PROVIDER_STATUS_AUDIT_ENTRY] == 404
    assert metadata["stream"] is False


# --- A cause with no status: the entry is absent, not null --------------------------


@pytest.mark.parametrize(
    "failure",
    [httpx.ConnectError("All connection attempts failed"), httpx.ReadTimeout("The read operation timed out")],
    ids=["dropped", "timed-out"],
)
def test_a_connection_that_fails_records_no_status(monkeypatch: pytest.MonkeyPatch, failure: Exception) -> None:
    _only_models("gpt-4o-mini", "gpt-4.1")
    _serve(monkeypatch, {"gpt-4o-mini": [failure], "gpt-4.1": [ANSWER]})

    assert _text(_ask()) == "May it please the court."

    assert PROVIDER_STATUS_AUDIT_ENTRY not in _the_hand_over("model_failed")


def test_a_draft_whose_connection_fails_records_no_status(monkeypatch: pytest.MonkeyPatch) -> None:
    _only_models("gpt-4o-mini", "gpt-4.1")
    _serve(
        monkeypatch,
        {"gpt-4o-mini": [httpx.ConnectError("All connection attempts failed")], "gpt-4.1": [_whole(DRAFT)]},
    )

    assert _draft().status_code == 200

    assert PROVIDER_STATUS_AUDIT_ENTRY not in _the_hand_over("model_failed")


def test_an_empty_streamed_reply_records_no_status(monkeypatch: pytest.MonkeyPatch) -> None:
    _only_models("gpt-4o-mini", "gpt-4.1")
    _serve(monkeypatch, {"gpt-4o-mini": [_sse(_words("", "stop"))], "gpt-4.1": [ANSWER]})

    assert _text(_ask()) == "May it please the court."

    assert PROVIDER_STATUS_AUDIT_ENTRY not in _the_hand_over("empty_reply")


def test_an_empty_draft_records_no_status(monkeypatch: pytest.MonkeyPatch) -> None:
    _only_models("gpt-4o-mini", "gpt-4.1")
    _serve(monkeypatch, {"gpt-4o-mini": [_whole("")], "gpt-4.1": [_whole(DRAFT)]})

    assert _draft().status_code == 200

    assert PROVIDER_STATUS_AUDIT_ENTRY not in _the_hand_over("empty_reply")


def test_a_streamed_reply_a_safety_filter_keeps_withholding_records_no_status(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _only_models("gpt-4o-mini", "gpt-4.1")
    _turns(
        monkeypatch,
        [([STAND_IN_REPLY], "content_filter")],
        by_model={"gpt-4.1": [(["May it please the court."], "stop")]},
    )

    assert _text(_ask()) == "May it please the court."

    assert PROVIDER_STATUS_AUDIT_ENTRY not in _the_hand_over("provider_content_filter")


def test_a_draft_a_safety_filter_keeps_withholding_records_no_status(monkeypatch: pytest.MonkeyPatch) -> None:
    _only_models("gpt-4o-mini", "gpt-4.1")
    _draft_turns(
        monkeypatch,
        {"gpt-4o-mini": [(STAND_IN_REPLY, "content_filter")], "gpt-4.1": [(DRAFT, "stop")]},
    )

    assert _draft().status_code == 200

    assert PROVIDER_STATUS_AUDIT_ENTRY not in _the_hand_over("provider_content_filter")
