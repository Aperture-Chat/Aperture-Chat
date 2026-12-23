"""Joining or leaving a group takes effect at once and signs nobody out."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.main import app
from app.repositories.deps import get_store
from app.repositories.seed import SeedStore

client = TestClient(app)
PERSON = "user-jane"
ADMIN = {"x-aperture-user": "user-admin"}


@pytest.fixture(autouse=True)
def store():
    get_store.cache_clear()
    yield get_store()
    get_store.cache_clear()


@pytest.fixture
def session(store: SeedStore) -> dict[str, str]:
    token, _ = store.issue_session_token_for_user(store.users[PERSON], get_settings().secret_key, 3600)
    return {"x-aperture-session": token}


def signed_in(session: dict[str, str]) -> bool:
    return client.get("/api/auth/session", headers=session).status_code == 200


def usable_models(session: dict[str, str]) -> set[str]:
    bootstrap = client.get("/api/bootstrap", headers=session)
    assert bootstrap.status_code == 200, bootstrap.text
    return {model["id"] for model in bootstrap.json()["models"]}


def change_person(**changes):
    response = client.patch(f"/api/admin/users/{PERSON}", headers=ADMIN, json=changes)
    assert response.status_code == 200, response.text


def test_a_group_change_reaches_the_open_session_without_ending_it(store: SeedStore, session) -> None:
    store.models["gpt-4o"].group_ids = ["group-finance"]
    assert "gpt-4o" not in usable_models(session)

    change_person(group_ids=["group-litigation", "group-finance"])
    assert "gpt-4o" in usable_models(session)

    change_person(group_ids=["group-litigation"])
    assert "gpt-4o" not in usable_models(session)
    assert signed_in(session)


def test_saving_the_edit_form_with_nothing_else_changed_does_not_sign_the_person_out(
    store: SeedStore, session
) -> None:
    person = store.users[PERSON]

    change_person(
        email=person.email, auth_method=person.auth_method, role=person.role, group_ids=["group-finance"]
    )

    assert signed_in(session)


@pytest.mark.parametrize(
    "changes",
    [
        {"email": "jane.renamed@example.test"},
        {"entra_object_id": "entra-other"},
        {"role": "TENANT_ADMIN"},
        {"active": False},
    ],
)
def test_changes_to_who_the_person_is_still_sign_them_out(
    store: SeedStore, session, changes: dict[str, object]
) -> None:
    store.platform_settings.tenant_admins_can_create_admins = True

    change_person(**changes)

    assert not signed_in(session)


def test_a_new_password_still_signs_the_person_out(session) -> None:
    client.post(f"/api/admin/users/{PERSON}/password", headers=ADMIN, json={"password": "temporary-password-1"})

    assert not signed_in(session)


def test_approving_a_model_request_does_not_sign_the_person_out(store: SeedStore, session) -> None:
    store.models["gpt-4o"].group_ids = []
    asked = client.post("/api/me/model-access-requests", headers=session, json={"model_id": "gpt-4o"})
    assert asked.status_code == 202, asked.text
    request_id = asked.json()["open_request"]["id"]

    approved = client.post(
        f"/api/admin/model-access-requests/{request_id}/approve", headers=ADMIN, json={"group_id": "group-finance"}
    )

    assert approved.status_code == 200, approved.text
    assert signed_in(session)
    assert "gpt-4o" in usable_models(session)
