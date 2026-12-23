"""When someone was last here is a real time, renewed sparingly."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.core import clock
from app.core.last_active import has_signed_in, is_due_for_renewal, last_active_at
from app.main import app
from app.repositories.deps import get_store
from app.repositories.seed import SeedStore

client = TestClient(app)
PERSON, PASSWORD = "user-jane", "local-password-123"
START = datetime(2026, 12, 21, 9, 0, tzinfo=UTC)


@pytest.fixture(autouse=True)
def store():
    get_store.cache_clear()
    current = get_store()
    current.users[PERSON].auth_method = "local"
    current.set_password_credential(PERSON, PASSWORD)
    yield current
    get_store.cache_clear()


@pytest.fixture
def time(monkeypatch: pytest.MonkeyPatch):
    """Moves only the clock that stamps records; session tokens keep real time."""

    def set_to(moment: datetime) -> None:
        monkeypatch.setattr(clock, "now", lambda: moment)

    set_to(START)
    return set_to


def sign_in(store: SeedStore) -> dict[str, str]:
    body = {"email": store.users[PERSON].email, "auth_method": "local", "password": PASSWORD}
    response = client.post("/api/auth/login", json=body)
    assert response.status_code == 200, response.text
    return {"x-aperture-session": response.json()["session"]["token"]}


def resume(session: dict[str, str]) -> dict[str, str]:
    response = client.get("/api/auth/session", headers=session)
    assert response.status_code == 200, response.text
    return {"x-aperture-session": response.json()["session"]["token"]}


def test_signing_in_stores_the_time(store: SeedStore, time) -> None:
    sign_in(store)

    assert store.users[PERSON].last_active == START.isoformat()


def test_coming_back_renews_the_time_at_most_once_an_hour(store: SeedStore, time, monkeypatch) -> None:
    session = sign_in(store)
    saves: list[int] = []
    save = store.save_runtime_state
    monkeypatch.setattr(store, "save_runtime_state", lambda *args, **kw: saves.append(1) or save(*args, **kw))

    time(START + timedelta(minutes=59))
    session = resume(resume(session))
    assert store.users[PERSON].last_active == START.isoformat()
    assert saves == []

    later = START + timedelta(hours=1)
    time(later)
    resume(resume(session))
    assert store.users[PERSON].last_active == later.isoformat()
    assert saves == [1]


def test_a_failure_to_save_the_time_does_not_refuse_the_session(store: SeedStore, time, monkeypatch) -> None:
    session = sign_in(store)
    time(START + timedelta(hours=2))

    def broken(*_args: object, **_kwargs: object) -> None:
        raise RuntimeError("database is away")

    monkeypatch.setattr(store, "save_runtime_state", broken)

    resume(session)


@pytest.mark.parametrize(
    ("stored", "signed_in", "recorded"),
    [
        ("Now", True, None),
        ("2h ago", True, None),
        ("Never", False, None),
        ("Pending", False, None),
        ("Provisioned via SCIM", False, None),
        ("", False, None),
        ("2026-12-21T09:00:00+00:00", True, START),
        ("2026-12-21T09:00:00", True, START),
    ],
)
def test_older_words_are_still_understood(
    store: SeedStore, stored: str, signed_in: bool, recorded: datetime | None
) -> None:
    person = store.users[PERSON]
    person.last_active = stored

    assert has_signed_in(person) is signed_in
    assert last_active_at(person) == recorded
    assert is_due_for_renewal(person, START + timedelta(minutes=5)) is (recorded is None)


def test_an_old_word_is_replaced_the_next_time_the_person_comes_back(store: SeedStore, time) -> None:
    session = sign_in(store)
    store.users[PERSON].last_active = "Now"

    resume(session)

    assert store.users[PERSON].last_active == START.isoformat()
