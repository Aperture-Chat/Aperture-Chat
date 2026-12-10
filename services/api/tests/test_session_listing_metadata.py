"""Chat session lists are read from thread metadata, never message bodies.

Bootstrap and ``GET /api/chat/sessions`` show titles only. These tests pin
their exact output against the full-thread derivation they replaced, and
prove the listing no longer reads the ``messages`` column. Synthetic data.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event

from app.main import app
from app.models.schemas import ChatMessage, ChatSession, ChatThread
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


def _thread(thread_id: str, owner: str, title: str, **fields: object) -> ChatThread:
    return ChatThread(
        id=thread_id,
        tenant_id=str(fields.pop("tenant_id", "tenant-example")),
        owner_user_id=owner,
        title=title,
        model_id="gpt-4o",
        group_id="group-litigation",
        updated_at="Earlier",
        messages=[
            ChatMessage(id=f"{thread_id}-1", role="user", content=f"Note {SSN}", createdAt="Earlier"),
            ChatMessage(id=f"{thread_id}-2", role="assistant", content="Reply", createdAt="Earlier"),
        ],
        **fields,
    )


def _seed_threads() -> None:
    store = get_store()
    store.save_chat_thread(_thread("thread-meta-a", "user-jane", f"Call {SSN} back", pinned=True))
    store.save_chat_thread(_thread("thread-meta-b", "user-jane", "Archived", archived=True))
    store.save_chat_thread(_thread("thread-meta-c", "user-jane", "", used_agent=True))
    store.save_chat_thread(_thread("thread-meta-casey", "user-casey", "Casey private"))
    store.save_chat_thread(_thread("thread-meta-owner", "user-owner", "Owner own"))
    # Re-saving moves a thread to the newest position.
    store.save_chat_thread(_thread("thread-meta-a", "user-jane", f"Call {SSN} back", pinned=True))


def _expected_sessions(user_id: str) -> list[dict[str, object]]:
    store = get_store()
    actor = store.users[user_id]
    return [
        ChatSession(**thread.model_dump(exclude={"messages"})).model_dump(mode="json")
        for thread in store.chat_threads_for(actor)
    ]


@contextmanager
def _captured_statements() -> Iterator[list[str]]:
    engine = get_store().application_state_repository.engine
    statements: list[str] = []

    def capture(_conn, _cursor, statement, _params, _context, _executemany) -> None:  # noqa: ANN001
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", capture)
    try:
        yield statements
    finally:
        event.remove(engine, "before_cursor_execute", capture)


def _reads_messages(statements: list[str]) -> list[str]:
    return [statement for statement in statements if "chat_threads.messages" in statement]


@pytest.mark.parametrize("privacy", [False, True])
@pytest.mark.parametrize("user_id", ["user-jane", "user-casey", "user-admin", "user-owner"])
def test_session_lists_match_the_full_thread_derivation(privacy: bool, user_id: str) -> None:
    _seed_threads()
    if privacy:
        response = client.patch(
            "/api/admin/privacy/policy", json={"enabled": True}, headers=headers("user-admin")
        )
        assert response.status_code == 200, response.text
    expected = _expected_sessions(user_id)

    sessions = client.get("/api/chat/sessions", headers=headers(user_id))
    bootstrap = client.get("/api/bootstrap", headers=headers(user_id))

    assert sessions.status_code == bootstrap.status_code == 200
    assert sessions.json() == expected
    assert bootstrap.json()["chatSessions"] == expected
    if user_id == "user-jane":
        assert [item["id"] for item in expected] == [
            "thread-meta-a",
            "thread-meta-c",
            "thread-meta-b",
        ]
        assert (SSN in expected[0]["title"]) is not privacy


def test_bootstrap_keeps_its_field_order() -> None:
    keys = list(client.get("/api/bootstrap", headers=headers("user-jane")).json())
    assert keys.index("chatSessions") == keys.index("skillFiles") + 1
    assert keys.index("agentRuns") == keys.index("chatSessions") + 1


@pytest.mark.parametrize("path", ["/api/bootstrap", "/api/chat/sessions"])
def test_session_lists_never_read_message_bodies(path: str) -> None:
    _seed_threads()
    with _captured_statements() as statements:
        response = client.get(path, headers=headers("user-jane"))

    assert response.status_code == 200
    assert statements, "the capture saw no SQL at all"
    assert _reads_messages(statements) == []


def test_thread_audit_names_come_from_the_title_alone() -> None:
    _seed_threads()
    store = get_store()
    jane = store.users["user-jane"]

    with _captured_statements() as statements:
        named = store.record_audit(jane, "chat.thread_saved", "thread-meta-b", {}, runtime_state_changed=False)
        untitled = store.record_audit(jane, "chat.thread_saved", "thread-meta-c", {}, runtime_state_changed=False)
        unknown = store.record_audit(jane, "chat.thread_saved", "thread-missing", {}, runtime_state_changed=False)

    assert named.target_name == "Archived"
    assert untitled.target_name == "thread-meta-c"
    assert unknown.target_name == "thread-missing"
    assert _reads_messages(statements) == []
