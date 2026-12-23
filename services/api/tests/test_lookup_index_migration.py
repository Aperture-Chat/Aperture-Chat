"""0031 adds two lookup indexes and changes nothing else.

Feedback is deleted and listed by thread, and the Drafts list counts each
owner's shares; both scanned their whole table before. The migration adds an
index for each in place and drops them on downgrade, leaving every row as it
was. Synthetic data only.
"""

from __future__ import annotations

from pathlib import Path

from alembic import command
from sqlalchemy import Engine, inspect, text

from app.db.engine import (
    HEAD_REVISION,
    alembic_config,
    create_application_engine,
    upgrade_database,
)
from app.db.orm import Base

BEFORE = "20261203_0030"
AFTER = "20261209_0031"
INDEXES = {
    "chat_feedback": ("ix_chat_feedback_thread", ["thread_id"]),
    "draft_shares": ("ix_draft_shares_tenant_owner", ["tenant_id", "owner_user_id"]),
}


def _index_columns(engine: Engine, table: str) -> dict[str, list[str]]:
    return {index["name"]: index["column_names"] for index in inspect(engine).get_indexes(table)}


def _rows(engine: Engine, table: str) -> list[tuple[object, ...]]:
    with engine.connect() as connection:
        return [tuple(row) for row in connection.execute(text(f"SELECT * FROM {table} ORDER BY 1, 2"))]


def _seed(engine: Engine) -> None:
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO chat_feedback (id, tenant_id, user_id, user_name, thread_id, thread_title,"
                " message_id, rating, comment, message_preview, model_id, created_at, updated_at)"
                " VALUES ('feedback-1', 'tenant-a', 'user-one', 'User One', 'thread-1', 'Memo',"
                " 'message-1', 'positive', '', 'Preview', 'model-a', '2026-12-01 00:00:00',"
                " '2026-12-01 00:00:00')"
            )
        )
        connection.execute(
            text(
                "INSERT INTO draft_documents (id, tenant_id, owner_user_id, title, current_revision,"
                " created_at, updated_at, archived, kind) VALUES ('draft-1', 'tenant-a', 'user-one',"
                " 'Memo', 1, '2026-12-01 00:00:00', '2026-12-01 00:00:00', 0, 'document')"
            )
        )
        connection.execute(
            text(
                "INSERT INTO draft_shares (draft_id, principal_kind, principal_id, tenant_id,"
                " owner_user_id, created_at, created_by_user_id) VALUES ('draft-1', 'user',"
                " 'user-two', 'tenant-a', 'user-one', '2026-12-01 00:00:00', 'user-one')"
            )
        )


def _plan(engine: Engine, sql: str) -> str:
    with engine.connect() as connection:
        return " ".join(str(row[-1]) for row in connection.execute(text(f"EXPLAIN QUERY PLAN {sql}")))


def test_the_head_includes_this_migration_and_the_orm_declares_both_indexes() -> None:
    assert HEAD_REVISION >= AFTER
    for table, (name, columns) in INDEXES.items():
        declared = {index.name: [column.name for column in index.columns] for index in Base.metadata.tables[table].indexes}
        assert declared[name] == columns


def test_upgrade_adds_the_indexes_keeps_rows_and_downgrade_removes_them(tmp_path: Path) -> None:
    engine = create_application_engine(f"sqlite:///{tmp_path / 'indexes.sqlite3'}")
    try:
        upgrade_database(engine, BEFORE)
        _seed(engine)
        before = {table: _rows(engine, table) for table in INDEXES}
        for table, (name, _columns) in INDEXES.items():
            assert name not in _index_columns(engine, table)

        upgrade_database(engine, AFTER)

        for table, (name, columns) in INDEXES.items():
            assert _index_columns(engine, table)[name] == columns
            assert _rows(engine, table) == before[table]
        assert "ix_chat_feedback_thread" in _plan(
            engine, "SELECT id FROM chat_feedback WHERE thread_id = 'thread-1' AND tenant_id = 'tenant-a'"
        )
        assert "ix_draft_shares_tenant_owner" in _plan(
            engine,
            "SELECT draft_id, principal_kind FROM draft_shares"
            " WHERE tenant_id = 'tenant-a' AND owner_user_id = 'user-one'",
        )

        config = alembic_config()
        with engine.begin() as connection:
            config.attributes["connection"] = connection
            command.downgrade(config, BEFORE)

        for table, (name, _columns) in INDEXES.items():
            assert name not in _index_columns(engine, table)
            assert _rows(engine, table) == before[table]
    finally:
        engine.dispose()
