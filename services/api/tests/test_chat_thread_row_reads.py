"""A stored thread's messages are checked once on the way out, as strictly as before.

Reading a row already parses its messages strictly (unknown fields dropped,
non-finite numbers and non-JSON values refused). Converting the row to a
thread used to run that whole check a second time. These tests pin the read
contract and that the check now runs once per read. Synthetic data only.
"""

from __future__ import annotations

import json
from collections.abc import Iterator

import pytest
from sqlalchemy import text

from app.db import orm
from app.db.engine import create_application_engine, upgrade_database
from app.models.schemas import ChatMessage, ChatThread
from app.repositories.application_state import ApplicationStateRepository


@pytest.fixture
def repository() -> Iterator[ApplicationStateRepository]:
    engine = create_application_engine("sqlite+pysqlite:///:memory:")
    upgrade_database(engine)
    repository = ApplicationStateRepository(engine)
    try:
        yield repository
    finally:
        repository.close()


def _thread(thread_id: str = "thread-read") -> ChatThread:
    return ChatThread(
        id=thread_id,
        tenant_id="tenant-one",
        owner_user_id="user-one",
        title="Read checks",
        model_id="model-a",
        group_id="group-a",
        updated_at="Now",
        messages=[
            ChatMessage(
                id="message-1",
                role="assistant",
                content="Synthetic reply.",
                createdAt="Now",
                metadata={"nested": {"list": [1, 2.5, True, None, "x"]}, "count": 3},
                usage={"prompt_tokens": 4},
            )
        ],
    )


def _store_raw(repository: ApplicationStateRepository, thread_id: str, raw: str) -> None:
    with repository.engine.begin() as connection:
        connection.execute(
            text("update chat_threads set messages = :messages where id = :thread_id"),
            {"messages": raw, "thread_id": thread_id},
        )


def test_canonical_messages_are_plain_detached_json() -> None:
    nested = {"list": [1, {"deep": [2]}]}
    source = [
        {
            "id": "message-1",
            "role": "user",
            "content": "Hello",
            "createdAt": "Now",
            "metadata": {"nested": nested, "again": [nested]},
        }
    ]

    canonical = orm._canonical_chat_messages(source)

    assert canonical == json.loads(json.dumps(canonical, allow_nan=False))
    nested["list"].append("changed after the fact")
    assert canonical[0]["metadata"]["nested"] == {"list": [1, {"deep": [2]}]}
    assert canonical[0]["metadata"]["again"][0] is not canonical[0]["metadata"]["nested"]


@pytest.mark.parametrize(
    "bad",
    [
        [{"id": "m", "role": "user", "content": "x", "createdAt": "n", "metadata": {"v": float("nan")}}],
        [{"id": "m", "role": "user", "content": "x", "createdAt": "n", "metadata": {"v": (1, 2)}}],
        [{"id": "m", "role": "user", "content": "x", "createdAt": "n", "unknown": 1}],
        [{"id": "m", "role": "user", "content": 7, "createdAt": "n"}],
        {"id": "m"},
    ],
)
def test_canonical_messages_still_refuse_what_they_refused(bad: object) -> None:
    with pytest.raises(ValueError):
        orm._canonical_chat_messages(bad)


def test_a_read_thread_equals_what_was_saved(repository: ApplicationStateRepository) -> None:
    saved = repository.upsert_chat_thread(_thread())

    loaded = repository.get_chat_thread("thread-read")

    assert loaded == saved
    assert loaded.messages[0].metadata == {"nested": {"list": [1, 2.5, True, None, "x"]}, "count": 3}
    assert repository.list_chat_threads() == [saved]


def test_stored_rows_are_still_checked_on_read(repository: ApplicationStateRepository) -> None:
    repository.upsert_chat_thread(_thread())
    message = _thread().messages[0].model_dump(mode="json")

    _store_raw(repository, "thread-read", json.dumps([{**message, "added_later": "dropped"}]))
    loaded = repository.get_chat_thread("thread-read")
    assert loaded is not None
    assert "added_later" not in loaded.messages[0].model_dump()

    _store_raw(repository, "thread-read", json.dumps([{**message, "metadata": {"v": float("nan")}}]))
    with pytest.raises(Exception, match="finite"):
        repository.get_chat_thread("thread-read")

    _store_raw(repository, "thread-read", json.dumps([{**message, "content": 7}]))
    with pytest.raises(Exception, match="ChatMessage schema"):
        repository.get_chat_thread("thread-read")


def test_each_read_checks_the_messages_once(
    repository: ApplicationStateRepository, monkeypatch: pytest.MonkeyPatch
) -> None:
    repository.upsert_chat_thread(_thread())
    original = orm._canonical_chat_messages
    calls: list[int] = []

    def counted(value: object) -> list[dict[str, object]]:
        calls.append(1)
        return original(value)

    monkeypatch.setattr(orm, "_canonical_chat_messages", counted)

    assert repository.get_chat_thread("thread-read") is not None
    assert len(calls) == 1


def test_read_threads_are_frozen_and_equal_a_plain_thread(
    repository: ApplicationStateRepository,
) -> None:
    saved = repository.upsert_chat_thread(_thread())
    loaded = repository.get_chat_thread("thread-read")
    assert loaded is not None

    with pytest.raises(Exception, match="frozen"):
        loaded.title = "Changed"
    plain = ChatThread.model_validate(loaded.model_dump(mode="python"))
    assert plain.model_dump(mode="json") == loaded.model_dump(mode="json") == saved.model_dump(mode="json")
    assert loaded.model_fields_set == plain.model_fields_set
    assert loaded.messages[0].model_fields_set == plain.messages[0].model_fields_set
