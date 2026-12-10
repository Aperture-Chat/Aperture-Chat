"""Activity audits do not rewrite identity/config state they did not change.

A chat turn's audit entry is application state; saving the whole identity
snapshot after it only re-read every table to find no difference. These tests
pin two things at once: a plain turn makes no snapshot write at all, and every
change a turn does make (security alerts) is still durable when it returns.
Synthetic data only.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from unittest.mock import Mock

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.model_gateway import ModelGatewayClient
from app.main import app
from app.repositories.deps import get_store

client = TestClient(app)
SSN = "123-45-6789"


@pytest.fixture(autouse=True)
def reset_store() -> Iterator[None]:
    get_store.cache_clear()
    yield
    get_store.cache_clear()


def headers(user_id: str) -> dict[str, str]:
    return {"x-aperture-user": user_id}


@pytest.fixture
def provider(monkeypatch: pytest.MonkeyPatch) -> None:
    store = get_store()
    record = store.providers["provider-azure"]
    record.connected = True
    store.create_provider_key(
        key_id="key-provider-azure-audit",
        provider=record,
        name="Azure Audit",
        environment="Test",
        status="Active",
        expires="Not set",
        secret_value="azure-test-key",
    )

    def handler(request: httpx.Request) -> httpx.Response:
        json.loads(request.content.decode("utf-8"))
        return httpx.Response(
            200,
            json={
                "id": "gen-audit-test",
                "choices": [
                    {
                        "index": 0,
                        "message": {"role": "assistant", "content": "Done."},
                        "finish_reason": "stop",
                    }
                ],
            },
        )

    monkeypatch.setattr(
        "app.routes.chat.get_model_gateway_client",
        lambda: ModelGatewayClient(transport=httpx.MockTransport(handler)),
    )


@pytest.fixture
def snapshot_writes(monkeypatch: pytest.MonkeyPatch) -> Mock:
    """Each identity/config compare-and-set the store attempts."""
    repository = get_store().identity_config_repository
    spy = Mock(wraps=repository.replace_active_snapshot)
    monkeypatch.setattr(repository, "replace_active_snapshot", spy)
    return spy


def _complete(content: str) -> httpx.Response:
    return client.post(
        "/api/chat/complete",
        headers=headers("user-jane"),
        json={"model": "gpt-4o", "messages": [{"role": "user", "content": content}]},
    )


def _assert_memory_matches_storage() -> None:
    """Nothing the request changed is still waiting to be written."""
    store = get_store()
    durable = store.identity_config_repository.load_active_snapshot()
    assert durable is not None
    assert store._identity_config_live_digest == durable.relational_digest
    generation = store._identity_config_live_digest
    store.save_runtime_state()
    assert store._identity_config_live_digest == generation


@pytest.mark.usefixtures("provider")
def test_plain_chat_turn_is_audited_without_a_snapshot_write(snapshot_writes: Mock) -> None:
    response = _complete("Draft a short thank-you note.")

    assert response.status_code == 200, response.text
    actions = [event.action for event in get_store().audit_events]
    assert "chat.completion" in actions
    assert snapshot_writes.call_count == 0
    _assert_memory_matches_storage()


@pytest.mark.usefixtures("provider")
def test_flagged_prompt_alerts_stay_durable_with_one_snapshot_write(
    snapshot_writes: Mock,
) -> None:
    response = _complete(f"Look up the account for SSN {SSN}.")

    assert response.status_code == 200, response.text
    store = get_store()
    flagged = [event for event in store.audit_events if event.action == "security.prompt_flagged"]
    assert flagged
    durable = store.identity_config_repository.load_active_snapshot()
    assert durable is not None
    durable_alert_ids = {alert.id for alert in durable.collections["security_alerts"]}
    assert {event.metadata["alert_id"] for event in flagged} <= durable_alert_ids
    assert snapshot_writes.call_count == 1
    _assert_memory_matches_storage()
