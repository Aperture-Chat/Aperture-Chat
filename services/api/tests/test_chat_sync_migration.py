"""0032 lets a chat remember its agent, a folder its parent, and a deletion its person.

Three nullable columns are added in place. Chats, folders and retention
deletions stored before the upgrade keep loading and saving, and the
downgrade removes only the new columns, so the previous release can open the
database again with every chat in it. Synthetic data only.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic import command
from sqlalchemy import Engine, inspect, text

from app.db.engine import (
    HEAD_REVISION,
    alembic_config,
    create_application_engine,
    upgrade_database,
)
from app.repositories.application_state import ApplicationStateRepository, RetentionDeletedError

BEFORE = "20261209_0031"
AFTER = "20261221_0032"
NEW_COLUMNS = {
    "chat_threads": "agent_id",
    "chat_folders": "parent_id",
    "chat_retention_tombstones": "deleted_by_user_id",
}
MESSAGES = [
    {"id": "m1", "role": "user", "content": "Who is the client?", "createdAt": "9:00 AM"},
    {"id": "m2", "role": "assistant", "content": "Northwind Foods.", "createdAt": "9:01 AM"},
]


@pytest.fixture
def engine(tmp_path: Path) -> Iterator[Engine]:
    created = create_application_engine(f"sqlite:///{tmp_path / 'chats.sqlite3'}")
    try:
        upgrade_database(created, BEFORE)
        _seed(created)
        yield created
    finally:
        created.dispose()


def _seed(engine: Engine) -> None:
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO chat_threads (id, tenant_id, owner_user_id, title, model_id, group_id,"
                " pinned, archived, folder_id, used_agent, updated_at, messages)"
                " VALUES ('thread-old', 'tenant-a', 'user-one', 'Client', 'model-a', 'group-a',"
                " 0, 0, 'folder-old', 0, 'Dec 1, 9:01 AM', :messages)"
            ),
            {"messages": json.dumps(MESSAGES)},
        )
        connection.execute(
            text(
                "INSERT INTO chat_folders (id, tenant_id, owner_user_id, name, created_at)"
                " VALUES ('folder-old', 'tenant-a', 'user-one', 'Smith v Jones', '2026-12-01T00:00:00Z')"
            )
        )
        connection.execute(
            text(
                "INSERT INTO chat_retention_tombstones (thread_id, tenant_id, deleted_at, policy_revision)"
                " VALUES ('thread-purged', 'tenant-a', '2026-12-01 00:00:00', 'rev-1')"
            )
        )


def _columns(engine: Engine, table: str) -> set[str]:
    return {column["name"] for column in inspect(engine).get_columns(table)}


def _rows(engine: Engine, table: str, columns: set[str]) -> list[tuple[object, ...]]:
    names = ", ".join(sorted(columns))
    with engine.connect() as connection:
        return [tuple(row) for row in connection.execute(text(f"SELECT {names} FROM {table}"))]


def test_this_migration_is_the_head_the_app_expects() -> None:
    assert HEAD_REVISION >= AFTER


def test_records_stored_before_the_upgrade_still_load_and_save(engine: Engine) -> None:
    upgrade_database(engine, "head")
    repository = ApplicationStateRepository(engine)

    chat = repository.get_chat_thread("thread-old")
    folder = repository.list_chat_folders_for_owner(owner_user_id="user-one", tenant_id="tenant-a")[0]
    assert chat is not None
    assert (chat.agent_id, [message.content for message in chat.messages]) == (
        None,
        ["Who is the client?", "Northwind Foods."],
    )
    assert (folder.name, folder.parent_id) == ("Smith v Jones", None)

    repository.upsert_chat_thread(chat.model_copy(update={"agent_id": "agent-research"}))
    repository.upsert_chat_folder(folder.model_copy(update={"id": "folder-new", "parent_id": "folder-old"}))
    saved = repository.get_chat_thread("thread-old")
    assert saved is not None and saved.agent_id == "agent-research"
    assert [session.agent_id for session in repository.list_chat_sessions_for_owner(owner_user_id="user-one", tenant_id="tenant-a")] == ["agent-research"]
    parents = {
        item.id: item.parent_id
        for item in repository.list_chat_folders_for_owner(owner_user_id="user-one", tenant_id="tenant-a")
    }
    assert parents == {"folder-old": None, "folder-new": "folder-old"}

    # A chat retention purged before the upgrade stays gone.
    with pytest.raises(RetentionDeletedError):
        repository.upsert_chat_thread(chat.model_copy(update={"id": "thread-purged"}))


def test_downgrade_keeps_every_chat_folder_and_deletion(engine: Engine) -> None:
    before = {table: _columns(engine, table) for table in NEW_COLUMNS}
    rows = {table: _rows(engine, table, columns) for table, columns in before.items()}

    upgrade_database(engine, AFTER)
    for table, column in NEW_COLUMNS.items():
        assert _columns(engine, table) == before[table] | {column}
        assert _rows(engine, table, before[table]) == rows[table]

    config = alembic_config()
    with engine.begin() as connection:
        config.attributes["connection"] = connection
        command.downgrade(config, BEFORE)
    for table, columns in before.items():
        assert _columns(engine, table) == columns
        assert _rows(engine, table, columns) == rows[table]
