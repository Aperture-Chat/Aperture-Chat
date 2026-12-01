"""Memory notes ("personalized from N memories", "saved to memory") stay on the saved reply."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.dialects import sqlite

from app.core.security import SecretVault
from app.db import create_application_engine, session_scope, upgrade_database
from app.db.orm import ChatThreadRow, StrictChatMessagesJSON
from app.models.schemas import ChatMessage, ChatThread
from app.repositories.application_state import ApplicationStateRepository
from app.repositories.deps import get_store
from app.repositories.seed import SeedStore
from app.routes import chat
from app.routes.dependencies import current_user

SAVED_NOTE = {"id": "memory-1", "kind": "preference", "content": "Prefers short summaries."}


def _reply(**extra: Any) -> dict[str, Any]:
    return {
        "id": "msg-reply",
        "role": "assistant",
        "content": "Here is the short version.",
        "createdAt": "10:00 AM",
        "status": "ok",
        **extra,
    }


def _persistent_store(root: Path) -> SeedStore:
    return SeedStore(
        SecretVault("memory-notes-test-secret"),
        seed_demo_data_enabled=True,
        runtime_state_path=str(root / "runtime_state.json"),
    )


def _save_through_the_route(store: SeedStore, messages: list[dict[str, Any]]) -> Any:
    route_app = FastAPI()
    route_app.include_router(chat.router)
    route_app.dependency_overrides[get_store] = lambda: store
    route_app.dependency_overrides[current_user] = lambda: store.users["user-jane"]
    with TestClient(route_app) as client:
        return client.put(
            "/api/chat/threads/thread-memory-notes",
            json={"title": "Memory notes", "model_id": "gpt-4o-mini", "messages": messages},
        )


def test_memory_notes_saved_with_a_chat_are_returned_and_survive_a_restart(tmp_path: Path) -> None:
    store = _persistent_store(tmp_path)
    try:
        saved = _save_through_the_route(store, [_reply(memoryUsed=2, memorySaved=[SAVED_NOTE])])
        assert saved.status_code == 200, saved.text
        returned = saved.json()["messages"][0]
        assert returned["memoryUsed"] == 2
        assert returned["memorySaved"] == [SAVED_NOTE]
    finally:
        store.close()

    restarted = _persistent_store(tmp_path)
    try:
        reply = restarted.chat_threads["thread-memory-notes"].messages[0]
        assert reply.memoryUsed == 2
        assert [note.model_dump() for note in reply.memorySaved] == [SAVED_NOTE]
    finally:
        restarted.close()


def test_a_reply_saved_before_memory_notes_existed_loads_as_not_reported() -> None:
    loaded = StrictChatMessagesJSON().process_result_value([_reply()], sqlite.dialect())

    assert loaded is not None
    assert loaded[0]["memoryUsed"] is None
    assert loaded[0]["memorySaved"] == []
    reply = ChatMessage.model_validate(loaded[0])
    assert reply.memoryUsed is None and reply.memorySaved == []


def test_a_saved_memory_written_by_a_newer_version_loads_with_the_parts_this_version_knows() -> None:
    row = [_reply(memoryUsed=1, memorySaved=[{**SAVED_NOTE, "field_from_the_future": True}])]

    loaded = StrictChatMessagesJSON().process_result_value(row, sqlite.dialect())

    assert loaded is not None
    assert loaded[0]["memorySaved"] == [SAVED_NOTE]
    assert loaded[0]["memoryUsed"] == 1


def test_writing_a_saved_memory_with_an_unknown_field_is_refused() -> None:
    row = [_reply(memorySaved=[{**SAVED_NOTE, "field_from_the_future": True}])]

    with pytest.raises(ValueError, match="unknown ChatMemoryNote fields"):
        StrictChatMessagesJSON().process_bind_param(row, sqlite.dialect())


@pytest.mark.parametrize("count", [-1, "2", 1.5, True])
def test_writing_a_memory_count_that_is_not_a_whole_number_of_zero_or_more_is_refused(count: object) -> None:
    with pytest.raises(ValueError, match="does not match the ChatMessage schema"):
        StrictChatMessagesJSON().process_bind_param([_reply(memoryUsed=count)], sqlite.dialect())


@pytest.mark.parametrize("count", [0, 7])
def test_a_whole_memory_count_is_written_as_sent(count: int) -> None:
    bound = StrictChatMessagesJSON().process_bind_param(
        [_reply(memoryUsed=count, memorySaved=[SAVED_NOTE])], sqlite.dialect()
    )

    assert bound is not None
    assert bound[0]["memoryUsed"] == count
    assert bound[0]["memorySaved"] == [SAVED_NOTE]


def test_a_saved_memory_kind_is_stored_as_plain_text() -> None:
    """Stored messages are validated strictly, which refuses text for an enumeration."""
    bound = StrictChatMessagesJSON().process_bind_param(
        [_reply(memorySaved=[{**SAVED_NOTE, "kind": "a kind a later version adds"}])], sqlite.dialect()
    )

    assert bound is not None
    assert bound[0]["memorySaved"][0]["kind"] == "a kind a later version adds"


def test_the_save_route_refuses_a_malformed_memory_count(tmp_path: Path) -> None:
    store = _persistent_store(tmp_path)
    try:
        refused = _save_through_the_route(store, [_reply(memoryUsed=-1)])
        assert refused.status_code == 422
        assert "thread-memory-notes" not in store.chat_threads
    finally:
        store.close()


def test_a_chat_stored_by_an_earlier_release_loads_and_resaving_it_is_not_a_change(tmp_path: Path) -> None:
    """Rows written before memory notes existed hold neither field."""
    engine = create_application_engine(f"sqlite+pysqlite:///{(tmp_path / 'earlier.sqlite3').as_posix()}")
    upgrade_database(engine)
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO chat_threads (id, tenant_id, owner_user_id, title, model_id, group_id, pinned, "
                "archived, used_agent, updated_at, last_activity_at, messages) VALUES ('thread-earlier', "
                "'tenant-example', 'user-jane', 'Earlier', 'gpt-4o-mini', 'group-litigation', 0, 0, 0, 'Earlier', "
                "'2026-01-05 09:00:00.000000', :messages)"
            ),
            {
                "messages": '[{"id":"a1","role":"assistant","content":"A","createdAt":"9:01 AM","status":"ok",'
                '"metadata":{},"citations":[],"activityTrace":[]}]'
            },
        )
    repository = ApplicationStateRepository(engine)
    try:
        loaded = repository.get_chat_thread("thread-earlier")
        assert loaded is not None
        assert loaded.messages[0].memoryUsed is None
        assert loaded.messages[0].memorySaved == []

        resaved = repository.upsert_chat_thread(ChatThread.model_validate(loaded.model_dump()))

        assert resaved.messages[0].memorySaved == []
        with session_scope(repository.session_factory) as session:
            row = session.scalar(select(ChatThreadRow).where(ChatThreadRow.id == "thread-earlier"))
            # The same messages saved again are not new activity for retention.
            assert row is not None and row.last_activity_at is not None
            assert row.last_activity_at.isoformat().startswith("2026-01-05T09:00:00")
    finally:
        engine.dispose()
