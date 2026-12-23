"""0034 lets a chat folder hold standing notes and knowledge bases.

Two columns are added in place. Folders, chats and the marks of deleted chats
stored before the upgrade keep loading and saving, and the downgrade removes
only the new columns. Synthetic data only.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic import command
from sqlalchemy import Engine, inspect, text

from app.db.engine import HEAD_REVISION, alembic_config, create_application_engine, upgrade_database
from app.repositories.application_state import ApplicationStateRepository, ChatDeletedError

BEFORE = "20261221_0033"
AFTER = "20261221_0034"
TABLES = ("chat_folders", "chat_threads", "chat_retention_tombstones")
MESSAGES = [{"id": "m1", "role": "user", "content": "Who is the client?", "createdAt": "9:00 AM"}]


@pytest.fixture
def engine(tmp_path: Path) -> Iterator[Engine]:
    created = create_application_engine(f"sqlite:///{tmp_path / 'chats.sqlite3'}")
    try:
        upgrade_database(created, BEFORE)
        with created.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO chat_folders (id, tenant_id, owner_user_id, name, created_at, parent_id) VALUES"
                    " ('folder-outer', 'tenant-a', 'user-one', 'Clients', '2026-12-01T00:00:00Z', NULL),"
                    " ('folder-old', 'tenant-a', 'user-one', 'Smith v Jones', '2026-12-01T00:00:01Z', 'folder-outer')"
                )
            )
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
                    "INSERT INTO chat_retention_tombstones"
                    " (thread_id, tenant_id, deleted_at, policy_revision, deleted_by_user_id)"
                    " VALUES ('thread-gone', 'tenant-a', '2026-12-01 00:00:00', 'rev-1', 'user-one')"
                )
            )
        yield created
    finally:
        created.dispose()


def _stored(engine: Engine, columns: dict[str, list[str]]) -> dict[str, list[tuple[object, ...]]]:
    with engine.connect() as connection:
        return {
            table: [tuple(row) for row in connection.execute(text(f"SELECT {', '.join(names)} FROM {table}"))]
            for table, names in columns.items()
        }


def _columns(engine: Engine) -> dict[str, list[str]]:
    return {table: [column["name"] for column in inspect(engine).get_columns(table)] for table in TABLES}


def test_folders_stored_before_the_upgrade_load_empty_and_can_be_filled(engine: Engine) -> None:
    upgrade_database(engine, "head")
    assert HEAD_REVISION >= AFTER
    repository = ApplicationStateRepository(engine)

    folder = repository.get_chat_folder("folder-old")
    assert folder is not None
    assert (folder.name, folder.parent_id, folder.instructions, folder.knowledge_config_ids) == (
        "Smith v Jones",
        "folder-outer",
        "",
        [],
    )
    filled = {"instructions": "Write plainly.", "knowledge_config_ids": ["base-one", "base-two"]}
    repository.upsert_chat_folder(folder.model_copy(update=filled))
    saved = repository.get_chat_folder("folder-old")
    assert saved is not None
    assert {name: getattr(saved, name) for name in filled} == filled

    chat = repository.get_chat_thread("thread-old")
    assert chat is not None and chat.folder_id == "folder-old"
    with pytest.raises(ChatDeletedError):
        repository.upsert_chat_thread(chat.model_copy(update={"id": "thread-gone"}))


def test_going_back_keeps_every_folder_chat_and_deletion(engine: Engine) -> None:
    columns = _columns(engine)
    stored = _stored(engine, columns)

    upgrade_database(engine, AFTER)
    added = {table: set(names) - set(columns[table]) for table, names in _columns(engine).items()}
    assert added == {
        "chat_folders": {"instructions", "knowledge_config_ids"},
        "chat_threads": set(),
        "chat_retention_tombstones": set(),
    }
    assert _stored(engine, columns) == stored

    config = alembic_config()
    with engine.begin() as connection:
        config.attributes["connection"] = connection
        command.downgrade(config, BEFORE)
    assert _columns(engine) == columns
    assert _stored(engine, columns) == stored
