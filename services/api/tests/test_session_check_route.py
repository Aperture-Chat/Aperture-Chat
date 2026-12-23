"""`/api/me` is what the web app asks to learn whether a session is over.

It has to be a route that needs a live session. `/api/time` is open to anyone, so
asking it made every ended session look alive and nobody was told to sign in again.
"""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.main import app
from app.repositories.deps import get_store

client = TestClient(app)


@pytest.fixture(autouse=True)
def fresh_store() -> Iterator[None]:
    get_settings.cache_clear()
    get_store.cache_clear()
    yield
    get_store.cache_clear()
    get_settings.cache_clear()


def test_the_session_check_route_answers_only_a_live_session() -> None:
    store = get_store()
    user = store.users["user-jane"]
    token, _ = store.issue_session_token_for_user(user, get_settings().secret_key, 3600)
    # Exactly the two headers the web app sends.
    headers = {"x-aperture-user": user.id, "x-aperture-session": token}
    assert client.get("/api/me", headers=headers).status_code == 200

    revoked = client.post(
        f"/api/admin/users/{user.id}/sessions/revoke", headers={"x-aperture-user": "user-admin"}
    )
    assert revoked.status_code == 200
    assert client.get("/api/me", headers=headers).status_code == 401
