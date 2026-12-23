"""What the user list and an approval say about how a person gets in."""

from __future__ import annotations

import pyotp
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models.schemas import Role, User
from app.repositories.deps import get_store
from app.repositories.seed import SeedStore

client = TestClient(app)
ADMIN = {"x-aperture-user": "user-admin"}
PERSON, PASSWORD = "user-jane", "local-password-123"


@pytest.fixture(autouse=True)
def store():
    get_store.cache_clear()
    yield get_store()
    get_store.cache_clear()


def listed() -> dict[str, dict]:
    response = client.get("/api/admin/users", headers=ADMIN)
    assert response.status_code == 200
    return {user["id"]: user for user in response.json()}


def turn_on_two_step_verification(store: SeedStore) -> str:
    person = store.users[PERSON]
    person.auth_method = "local"
    store.set_password_credential(PERSON, PASSWORD)
    body = {"email": person.email, "auth_method": "local", "password": PASSWORD}
    session = {"x-aperture-session": client.post("/api/auth/login", json=body).json()["session"]["token"]}
    enrollment = client.post("/api/auth/mfa/enroll", headers=session, json={"current_password": PASSWORD}).json()
    secret = enrollment["secret"]
    confirmed = client.post(
        "/api/auth/mfa/enroll/confirm",
        headers=session,
        json={"enrollment_token": enrollment["enrollment_token"], "code": pyotp.TOTP(secret).now()},
    )
    assert confirmed.status_code == 200, confirmed.text
    return secret


def test_the_user_list_says_who_has_two_step_verification_and_no_secret(store: SeedStore) -> None:
    assert {user["two_step_verification"] for user in listed().values()} == {False}

    secret = turn_on_two_step_verification(store)

    response = client.get("/api/admin/users", headers=ADMIN)
    assert secret not in response.text and "ciphertext" not in response.text
    rows = {user["id"]: user["two_step_verification"] for user in response.json()}
    assert rows.pop(PERSON) is True
    assert set(rows.values()) == {False}


def test_the_user_list_still_loads_when_that_cannot_be_read(store: SeedStore, monkeypatch) -> None:
    def broken(_repository: object) -> set[str]:
        raise RuntimeError("database is away")

    monkeypatch.setattr("app.routes.admin_user_views.users_with_two_step_verification", broken)

    assert {user["two_step_verification"] for user in listed().values()} == {None}


def approve(store: SeedStore, email: str) -> dict:
    store.users["user-new"] = User(
        id="user-new",
        tenant_id="tenant-example",
        email=email,
        display_name="New Person",
        role=Role.USER,
        active=False,
        access_request_status="pending",
    )
    response = client.post("/api/admin/access-requests/user-new/approve", headers=ADMIN, json={"role": "USER"})
    assert response.status_code == 200, response.text
    return response.json()


def test_an_approval_says_a_temporary_password_is_still_needed(store: SeedStore) -> None:
    approved = approve(store, "new@elsewhere.test")

    assert approved["temporary_password_needed"] is True
    assert (approved["id"], approved["active"]) == ("user-new", True)


@pytest.mark.parametrize(("sso_works", "needed"), [(True, False), (False, True)])
def test_no_password_is_needed_when_the_persons_address_signs_in_through_working_sso(
    store: SeedStore, sso_works: bool, needed: bool
) -> None:
    store.sso_configs["sso-entra-example"].sign_in_proven = sso_works

    assert approve(store, "new@example.com")["temporary_password_needed"] is needed
