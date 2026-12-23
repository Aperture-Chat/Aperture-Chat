"""Records are read page by page, oldest reachable, each row exactly once."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from urllib.parse import urlencode

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models.schemas import (
    AlertNotification,
    AuditEvent,
    ChatFeedbackRecord,
    ChatMessage,
    ChatThread,
    Role,
    Tenant,
    UsageRecord,
    User,
)
from app.repositories.deps import get_store
from app.repositories.seed import SeedStore

client = TestClient(app)
OWNER, ADMIN, PERSON, OUTSIDER = "user-owner", "user-admin", "user-jane", "user-outsider"
HOME, ELSEWHERE = "tenant-example", "tenant-elsewhere"
START = datetime(2026, 12, 1, 9, 0, 0, 123456, tzinfo=UTC)
AHEAD = "2999-01-01T00:00:00+00:00"
# Rows are written in this order. Three share one time, and the last was
# written later than its time says, as imported usage is.
MINUTES = (0, 1, 2, 2, 2, 3, 1)


def _audit(store: SeedStore, row_id: str, at: datetime, tenant_id: str, user_id: str) -> None:
    store.application_state_repository.append_audit(
        AuditEvent(id=row_id, tenant_id=tenant_id, actor_id=user_id, actor_role="USER",
                   action="chat.sent", target=row_id, created_at=at)
    )


def _usage(store: SeedStore, row_id: str, at: datetime, tenant_id: str, user_id: str) -> None:
    store.application_state_repository.append_usage_unbounded(
        UsageRecord(id=row_id, tenant_id=tenant_id, user_id=user_id, model_id="model", created_at=at)
    )


def _notification(store: SeedStore, row_id: str, at: datetime, tenant_id: str, _user_id: str) -> None:
    store.application_state_repository.insert_alert_notification(
        AlertNotification(id=row_id, rule_id="rule", rule_name="Rule", scope="tenant", tenant_id=tenant_id,
                          event_id=row_id, event_action="chat.sent", created_at=at)
    )


def _feedback(store: SeedStore, row_id: str, at: datetime, tenant_id: str, user_id: str) -> None:
    store.application_state_repository.upsert_chat_feedback(
        ChatFeedbackRecord(id=row_id, tenant_id=tenant_id, user_id=user_id, thread_id=f"thread-{row_id}",
                           message_id=row_id, rating="positive", created_at=START, updated_at=at),
        update_comment=True,
    )


def _prompt(store: SeedStore, row_id: str, at: datetime, tenant_id: str, user_id: str) -> None:
    store.chat_threads[f"thread-{row_id}"] = ChatThread(
        id=f"thread-{row_id}", tenant_id=tenant_id, owner_user_id=user_id, title="Chat", model_id="model",
        group_id="group-litigation", updated_at="Just now",
        messages=[ChatMessage(id=row_id, role="user", author="Someone", content="Hello", createdAt="9:00 AM",
                              createdAtIso=at.isoformat())],
    )


WRITERS: dict[str, Callable[[SeedStore, str, datetime, str, str], None]] = {
    "audit-events": _audit,
    "usage-records": _usage,
    "alert-notifications": _notification,
    "chat-feedback": _feedback,
    "prompt-activity": _prompt,
}
TIME_FIELDS = {"chat-feedback": "updated_at", "prompt-activity": "created_at_iso"}
ROUTES = [("admin", name) for name in WRITERS] + [
    ("platform", name) for name in WRITERS if name != "chat-feedback"
]


@pytest.fixture(autouse=True)
def store():
    get_store.cache_clear()
    current = get_store()
    current.chat_threads.clear()
    current.tenants[ELSEWHERE] = Tenant(id=ELSEWHERE, name="Elsewhere", slug="elsewhere")
    current.users[OUTSIDER] = User(
        id=OUTSIDER, tenant_id=ELSEWHERE, email="outsider@elsewhere.test", display_name="Outsider", role=Role.USER
    )
    yield current
    get_store.cache_clear()


def fill(store: SeedStore, name: str) -> tuple[set[str], set[str]]:
    """The same rows for this workspace and for another one, side by side."""
    here, elsewhere = set(), set()
    for number, minute in enumerate(MINUTES):
        at = START + timedelta(minutes=minute)
        WRITERS[name](store, f"here-{number}", at, HOME, PERSON)
        WRITERS[name](store, f"elsewhere-{number}", at, ELSEWHERE, OUTSIDER)
        here.add(f"here-{number}")
        elsewhere.add(f"elsewhere-{number}")
    return here, elsewhere


def read(scope: str, name: str, **query: object) -> list[dict]:
    user = OWNER if scope == "platform" else ADMIN
    response = client.get(f"/api/{scope}/{name}?{urlencode(query)}", headers={"x-aperture-user": user})
    assert response.status_code == 200, response.text
    return response.json()


def walk(scope: str, name: str, limit: int) -> list[str]:
    """Every row, read the way the screens read them for a file."""
    ids: list[str] = []
    page = read(scope, name, limit=limit, before=AHEAD)
    while page:
        ids += [row["id"] for row in page]
        assert len(ids) < 200, "the walk does not end"
        last = page[-1]
        page = read(scope, name, limit=limit, before=last[TIME_FIELDS.get(name, "created_at")], before_id=last["id"])
    return ids


@pytest.mark.parametrize("limit", [1, 2, 3, 50])
@pytest.mark.parametrize(("scope", "name"), ROUTES)
def test_walking_every_page_returns_each_row_once(store: SeedStore, scope: str, name: str, limit: int) -> None:
    here, elsewhere = fill(store, name)

    ids = walk(scope, name, limit)

    assert len(ids) == len(set(ids))
    if scope == "admin":
        assert here <= set(ids)
        assert not elsewhere & set(ids)
    else:
        assert here | elsewhere <= set(ids)
    # The pages are the ordinary list, cut up: same rows, same order.
    assert ids == [row["id"] for row in read(scope, name, limit=500)]


@pytest.mark.parametrize(("scope", "name"), ROUTES)
def test_a_time_on_its_own_gives_only_earlier_rows(store: SeedStore, scope: str, name: str) -> None:
    fill(store, name)
    field = TIME_FIELDS.get(name, "created_at")
    moment = START + timedelta(minutes=2)

    rows = read(scope, name, before=moment.isoformat())

    assert {row["id"] for row in rows} >= {"here-0", "here-1", "here-6"}
    assert all(datetime.fromisoformat(row[field]) < moment for row in rows)


@pytest.mark.parametrize(("scope", "name"), ROUTES)
@pytest.mark.parametrize(
    ("query", "sentence"),
    [
        ({"before": "last Tuesday"}, "The date in 'before' could not be read. Use one like 2026-12-21T09:30:00Z."),
        ({"before": ""}, "The date in 'before' could not be read. Use one like 2026-12-21T09:30:00Z."),
        ({"before": "0001-01-01T00:00:00+05:00"},
         "The date in 'before' could not be read. Use one like 2026-12-21T09:30:00Z."),
        ({"before_id": "here-1"}, "'before_id' needs 'before' as well: send the time of that same row."),
    ],
)
def test_a_place_that_cannot_be_read_is_refused_in_plain_words(
    scope: str, name: str, query: dict[str, str], sentence: str
) -> None:
    user = OWNER if scope == "platform" else ADMIN
    response = client.get(f"/api/{scope}/{name}?{urlencode(query)}", headers={"x-aperture-user": user})

    assert (response.status_code, response.json()["detail"]) == (422, sentence)


@pytest.mark.parametrize("before", ["2026-12-01T09:02:00.123456Z", "2026-12-01T09:02:00.123456",
                                    "2026-12-01T04:02:00.123456-05:00"])
def test_the_same_moment_may_be_written_in_any_time_zone(store: SeedStore, before: str) -> None:
    fill(store, "usage-records")

    ids = [row["id"] for row in read("admin", "usage-records", before=before) if row["id"].startswith("here")]

    assert ids == ["here-6", "here-1", "here-0"]


def test_a_page_goes_on_when_the_row_it_starts_from_is_gone(store: SeedStore) -> None:
    fill(store, "usage-records")

    ids = {row["id"] for row in read("admin", "usage-records", before=(START + timedelta(minutes=2)).isoformat(),
                                     before_id="cleaned-away")}

    assert ids >= {"here-0", "here-1", "here-6"}
    assert not ids & {"here-2", "here-3", "here-4", "here-5"}


def test_hidden_audit_events_never_end_the_walk_early(store: SeedStore) -> None:
    """A long run of events about someone else's Only me item is stepped over."""
    _audit(store, "here-oldest", START, HOME, PERSON)
    for number in range(60):
        store.application_state_repository.append_audit(
            AuditEvent(id=f"hidden-{number}", tenant_id=HOME, actor_id="user-b", actor_role="TENANT_ADMIN",
                       action="admin.skill_file_updated", target="skill-gone", created_at=START,
                       metadata={"only_me": True, "owner_user_id": "user-b"})
        )

    ids = walk("admin", "audit-events", 1)

    assert "here-oldest" in ids
    assert not [row_id for row_id in ids if row_id.startswith("hidden")]


def test_feedback_from_people_the_admin_cannot_see_does_not_shorten_a_page(store: SeedStore) -> None:
    _feedback(store, "here-old", START, HOME, PERSON)
    for number in range(3):
        _feedback(store, f"owner-{number}", START + timedelta(hours=1), HOME, OWNER)

    assert [row["id"] for row in read("admin", "chat-feedback", limit=1)] == ["here-old"]


def test_prompts_saved_without_an_exact_time_come_last_and_can_still_be_walked(store: SeedStore) -> None:
    fill(store, "prompt-activity")
    for number in range(3):
        _prompt(store, f"undated-{number}", START, HOME, PERSON)
        thread = store.chat_threads[f"thread-undated-{number}"]
        thread.messages[0].createdAtIso = None
        store.chat_threads[thread.id] = thread

    everything = [row["id"] for row in read("admin", "prompt-activity", limit=500)]
    first = read("admin", "prompt-activity", limit=1, before="0001-01-01T00:00:00Z", before_id=everything[-3])

    assert {row_id[:7] for row_id in everything[-3:]} == {"undated"}
    assert [row["id"] for row in first] == [everything[-2]]
