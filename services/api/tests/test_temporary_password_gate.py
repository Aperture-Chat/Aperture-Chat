"""A temporary password opens the change-password screen and nothing else."""

from __future__ import annotations

import hashlib

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models.schemas import Role, User
from app.repositories.deps import get_store
from app.repositories.seed import SeedStore
from app.routes import auth as auth_routes

client = TestClient(app)
ADMIN = {"x-aperture-user": "user-admin"}
PERSON = "user-newcomer"
EMAIL = "newcomer@firm.test"
STARTER, CHOSEN = "starter-password-123", "my-own-password-456"


@pytest.fixture(autouse=True)
def store():
    get_store.cache_clear()
    auth_routes._LOGIN_FAILURE_BUCKETS._buckets.clear()
    current = get_store()
    current.users[PERSON] = User(
        id=PERSON,
        tenant_id="tenant-example",
        email=EMAIL,
        display_name="New Comer",
        role=Role.USER,
        group_ids=["group-litigation"],
    )
    yield current
    get_store.cache_clear()


def give_temporary_password() -> None:
    response = client.post(f"/api/admin/users/{PERSON}/password", headers=ADMIN, json={"password": STARTER})
    assert response.status_code == 200, response.text


def sign_in(password: str = STARTER, email: str = EMAIL):
    return client.post("/api/auth/login", json={"email": email, "auth_method": "local", "password": password})


def session_of(response) -> dict[str, str]:
    assert response.status_code == 200, response.text
    return {"x-aperture-session": response.json()["session"]["token"]}


def lists_in(bootstrap: dict) -> dict[str, list]:
    return {key: value for key, value in bootstrap.items() if isinstance(value, list)}


REFUSED = {
    "code": "password_change_required",
    "message": "Choose your own password to continue. You are signed in with a temporary one.",
}


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/api/bootstrap"),
        ("GET", "/api/chat/threads"),
        ("PATCH", "/api/auth/profile"),
        ("POST", "/api/auth/api-key"),
        ("POST", "/api/auth/mfa/enroll"),
        ("GET", "/v1/models"),
    ],
)
def test_every_other_request_is_refused_until_the_password_is_changed(method: str, path: str) -> None:
    give_temporary_password()
    session = session_of(sign_in())

    response = client.request(method, path, headers=session, json={} if method != "GET" else None)

    assert response.status_code == 403, (path, response.text)
    assert response.json()["detail"] == REFUSED


def test_the_change_password_screen_has_what_it_needs_and_no_workspace_data(store: SeedStore) -> None:
    give_temporary_password()
    signed_in = sign_in()
    resumed = client.get("/api/auth/session", headers=session_of(signed_in))

    for response in (signed_in, resumed):
        body = response.json()
        assert body["must_change_password"] is True
        assert body["bootstrap"]["me"]["id"] == PERSON
        assert body["bootstrap"]["currentTenant"]["id"] == "tenant-example"
        lists = lists_in(body["bootstrap"])
        assert {"models", "users", "groups", "chatSessions"} <= set(lists)
        assert not any(lists.values())


def test_choosing_a_password_opens_everything(store: SeedStore) -> None:
    give_temporary_password()

    changed = client.post(
        "/api/auth/password",
        headers=session_of(sign_in()),
        json={"current_password": STARTER, "new_password": CHOSEN},
    )

    session = session_of(changed)
    assert client.get("/api/bootstrap", headers=session).json()["models"]
    resumed = client.get("/api/auth/session", headers=session).json()
    assert resumed["must_change_password"] is False
    assert resumed["bootstrap"]["models"]


def test_signing_out_with_a_temporary_password_works() -> None:
    give_temporary_password()
    session = session_of(sign_in())

    assert client.post("/api/auth/logout", headers=session).status_code == 200
    assert client.get("/api/auth/session", headers=session).status_code == 401


def test_a_password_an_administrator_meant_to_be_kept_is_not_held_up() -> None:
    client.post(
        f"/api/admin/users/{PERSON}/password", headers=ADMIN, json={"password": STARTER, "temporary": False}
    )

    assert client.get("/api/bootstrap", headers=session_of(sign_in())).status_code == 200


def test_an_unused_temporary_password_does_not_stop_someone_who_uses_sso(store: SeedStore) -> None:
    give_temporary_password()
    # What signing in through the provider does.
    store.users[PERSON].auth_method = "sso"

    assert client.get("/api/bootstrap", headers={"x-aperture-user": PERSON}).status_code == 200


def test_sign_in_never_says_whether_the_account_exists(store: SeedStore, monkeypatch) -> None:
    give_temporary_password()
    rounds: list[int] = []
    derive = hashlib.pbkdf2_hmac
    monkeypatch.setattr(hashlib, "pbkdf2_hmac", lambda *args: rounds.append(args[3]) or derive(*args))
    store.users["user-pending"] = store.users[PERSON].model_copy(
        update={"id": "user-pending", "email": "pending@firm.test", "active": False}
    )
    store.users["user-sso"] = store.users[PERSON].model_copy(
        update={"id": "user-sso", "email": "sso@firm.test", "auth_method": "sso"}
    )
    store.users["user-empty"] = store.users[PERSON].model_copy(
        update={"id": "user-empty", "email": "empty@firm.test"}
    )
    attempts = [EMAIL, "nobody@firm.test", "pending@firm.test", "sso@firm.test", "empty@firm.test"]

    answers = [sign_in("wrong-password-999", email) for email in attempts]

    assert {(answer.status_code, answer.text) for answer in answers} == {(401, answers[0].text)}
    # The slow step runs once and equally long for every address, so the time
    # tells nothing either.
    assert len(rounds) == len(attempts)
    assert len(set(rounds)) == 1


def test_the_hash_that_stands_in_for_a_missing_account_costs_the_same_and_matches_nothing(
    store: SeedStore,
) -> None:
    give_temporary_password()
    stand_in = auth_routes.NO_ACCOUNT_PASSWORD_HASH

    assert stand_in.split("$")[:2] == store.password_credentials[PERSON].split("$")[:2]
    assert not auth_routes.verify_password("", stand_in)
