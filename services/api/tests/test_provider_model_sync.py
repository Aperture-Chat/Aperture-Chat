"""Refreshing a provider's model list must not take working models away by mistake."""

from __future__ import annotations

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core import model_discovery
from app.core.model_discovery import ModelDiscoveryError, discover_provider_models
from app.main import app
from app.models.schemas import Provider
from app.repositories.deps import get_store

client = TestClient(app)
PROVIDER = "provider-openrouter"
OWNER = {"x-aperture-user": "user-owner"}


@pytest.fixture(autouse=True)
def store():
    get_store.cache_clear()
    current = get_store()
    provider = current.providers[PROVIDER]
    provider.connected = True
    current.create_provider_key(
        key_id="key-sync",
        provider=provider,
        name="Sync",
        environment="Test",
        status="Active",
        expires="Not set",
        secret_value="placeholder-value",
    )
    yield current
    get_store.cache_clear()


def _upstream(monkeypatch, respond) -> None:
    real = model_discovery._fetch_model_payload
    monkeypatch.setattr(
        model_discovery,
        "_fetch_model_payload",
        lambda url, **options: real(url, **{**options, "transport": httpx.MockTransport(respond)}),
    )


def _provider_models(store) -> set[str]:
    return {model.id for model in store.models.values() if model.provider_id == PROVIDER}


@pytest.mark.parametrize("kind", ["openrouter", "openai", "anthropic"])
def test_an_empty_model_list_is_an_error_not_an_answer(kind: str) -> None:
    provider = Provider(id="p", name="Harbor AI", kind=kind, region="Global", base_url="https://models.test/v1")
    transport = httpx.MockTransport(lambda _request: httpx.Response(200, json={"data": []}))

    with pytest.raises(ModelDiscoveryError, match="Harbor AI returned an empty model list") as refused:
        discover_provider_models(provider, "placeholder-value", transport=transport)

    assert refused.value.status_code == 502


@pytest.mark.parametrize("path", [f"/api/platform/providers/{PROVIDER}/sync-models", "/api/admin/model-access-sync"])
def test_an_empty_list_leaves_the_models_people_are_using(monkeypatch, store, path: str) -> None:
    before = _provider_models(store)
    assert before
    _upstream(monkeypatch, lambda _request: httpx.Response(200, json={"data": []}))

    client.post(path, headers=OWNER)

    assert _provider_models(store) == before
    assert store.providers[PROVIDER].connected is True
    assert "empty model list" in store.providers[PROVIDER].status_message


@pytest.mark.parametrize(
    ("upstream_status", "still_connected"),
    [(503, True), (429, True), (401, False), (403, False)],
)
def test_only_a_refused_key_switches_a_working_provider_off(
    monkeypatch, store, upstream_status: int, still_connected: bool
) -> None:
    _upstream(monkeypatch, lambda _request: httpx.Response(upstream_status))

    response = client.post(f"/api/platform/providers/{PROVIDER}/sync-models", headers=OWNER)

    assert response.status_code >= 400
    assert store.providers[PROVIDER].connected is still_connected


def test_a_provider_that_was_off_stays_off_when_its_list_cannot_be_read(monkeypatch, store) -> None:
    store.providers[PROVIDER].connected = False
    _upstream(monkeypatch, lambda _request: httpx.Response(503))

    client.post(f"/api/platform/providers/{PROVIDER}/sync-models", headers=OWNER)

    assert store.providers[PROVIDER].connected is False
