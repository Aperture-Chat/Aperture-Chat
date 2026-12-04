"""0030 adds the first-save key to drafts without touching a stored draft."""

from __future__ import annotations

from io import StringIO
from pathlib import Path

import pytest
from alembic import command
from sqlalchemy import Engine, text
from sqlalchemy.exc import IntegrityError

from app.core.config import get_settings
from app.db.engine import alembic_config, create_application_engine, upgrade_database
from app.models.matters import draft_content_sha256
from app.repositories.matters import MatterDraftRepository

BEFORE = "20261103_0029"
AFTER = "20261203_0030"
KEY = "0f8e6c1a-4b2d-4e9f-9a3c-5d7e8f901234"


def _rows(engine: Engine, table: str) -> list[tuple[object, ...]]:
    with engine.connect() as connection:
        return [tuple(row) for row in connection.execute(text(f"SELECT * FROM {table} ORDER BY 1, 2"))]


def _migrate(engine: Engine, direction: str, revision: str) -> int:
    config = alembic_config()
    with engine.connect() as connection:
        with connection.begin():
            config.attributes["connection"] = connection
            getattr(command, direction)(config, revision)
        return connection.exec_driver_sql("PRAGMA foreign_keys").scalar_one()


def _insert_document(engine: Engine, draft_id: str, owner: str, key: str | None) -> None:
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO draft_documents (id, tenant_id, owner_user_id, title, current_revision, created_at,"
                " updated_at, archived, kind, create_key) VALUES (:id, 'tenant-a', :owner, 'Memo', 1,"
                " '2026-12-01 00:00:00', '2026-12-01 00:00:00', 0, 'document', :key)"
            ),
            {"id": draft_id, "owner": owner, "key": key},
        )


def _insert_old_draft(engine: Engine, draft_id: str, *, revisions: int) -> None:
    """A draft as 0029 stores it (no create_key column yet)."""

    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO draft_documents (id, tenant_id, owner_user_id, title, current_revision, created_at,"
                " updated_at, archived, kind) VALUES (:id, 'tenant-a', 'user-one', 'Memo', :revisions,"
                " '2026-12-01 00:00:00', '2026-12-02 00:00:00', 0, 'document')"
            ),
            {"id": draft_id, "revisions": revisions},
        )
        for revision in range(1, revisions + 1):
            content = f"<p>{draft_id} body {revision}.</p>"
            connection.execute(
                text(
                    "INSERT INTO draft_revisions (draft_id, tenant_id, owner_user_id, revision, title, content,"
                    " content_sha256, sanitizer_version, created_at) VALUES (:id, 'tenant-a', 'user-one', :revision,"
                    " 'Memo', :content, :digest, 'sanitized-html-v1', '2026-12-02 00:00:00')"
                ),
                {"id": draft_id, "revision": revision, "content": content, "digest": draft_content_sha256(content)},
            )


def test_upgrade_keeps_every_stored_draft_and_downgrade_gives_them_back(tmp_path: Path) -> None:
    engine = create_application_engine(f"sqlite:///{tmp_path / 'keys.sqlite3'}")
    upgrade_database(engine, BEFORE)
    ids = [f"draft-{n}" for n in range(3)]
    for n, draft_id in enumerate(ids):
        _insert_old_draft(engine, draft_id, revisions=n + 1)
    revisions = _rows(engine, "draft_revisions")

    assert _migrate(engine, "upgrade", AFTER) == 1
    assert _rows(engine, "draft_revisions") == revisions
    with engine.connect() as connection:
        assert connection.execute(text("SELECT count(*) FROM draft_documents WHERE create_key IS NULL")).scalar_one() == 3
    new = MatterDraftRepository(engine)
    listed = new.list_draft_documents(tenant_id="tenant-a", owner_user_id="user-one")
    assert sorted(doc.id for doc in listed) == ids
    for n, draft_id in enumerate(ids):
        snapshot = new.get_draft(draft_id, tenant_id="tenant-a", owner_user_id="user-one")
        assert (snapshot.document.current_revision, snapshot.revision.content) == (n + 1, f"<p>{draft_id} body {n + 1}.</p>")
    keyed, created = new.create_draft_for_key(
        tenant_id="tenant-a", owner_user_id="user-one", create_key=KEY, title="Keyed", content="<p>Keyed.</p>"
    )
    assert created

    assert _migrate(engine, "downgrade", BEFORE) == 1
    assert [row for row in _rows(engine, "draft_revisions") if row[0] != keyed.document.id] == revisions
    # The previous build's schema again: the keyed draft is an ordinary draft
    # (the old code reading it is checked in tmp/export-fixes/opus-storefix4/stored).
    with engine.connect() as connection:
        kept = connection.execute(text("SELECT content FROM draft_revisions WHERE draft_id = :id"), {"id": keyed.document.id})
        assert kept.scalar_one() == "<p>Keyed.</p>"
    with engine.connect() as connection:
        columns = [row[1] for row in connection.exec_driver_sql("PRAGMA table_info(draft_documents)")]
    assert "create_key" not in columns
    engine.dispose()


def test_one_key_makes_one_draft_per_owner_and_drafts_with_no_key_never_collide(tmp_path: Path) -> None:
    engine = create_application_engine(f"sqlite:///{tmp_path / 'unique.sqlite3'}")
    upgrade_database(engine)
    _insert_document(engine, "draft-1", "user-one", None)
    _insert_document(engine, "draft-2", "user-one", None)
    _insert_document(engine, "draft-3", "user-one", KEY)
    _insert_document(engine, "draft-4", "user-two", KEY)

    with pytest.raises(IntegrityError):
        _insert_document(engine, "draft-5", "user-one", KEY)
    engine.dispose()


def _render_postgres(monkeypatch: pytest.MonkeyPatch, direction: str, span: str) -> str:
    output = StringIO()
    monkeypatch.setenv("APERTURE_DATABASE_URL", "postgresql://offline.invalid/aperture")
    get_settings.cache_clear()
    config = alembic_config()
    config.output_buffer = output
    try:
        getattr(command, direction)(config, span, sql=True)
    finally:
        get_settings.cache_clear()
    return output.getvalue()


def test_postgres_adds_the_key_in_place(monkeypatch: pytest.MonkeyPatch) -> None:
    upgrade = _render_postgres(monkeypatch, "upgrade", f"{BEFORE}:{AFTER}")
    assert "ALTER TABLE draft_documents ADD COLUMN create_key VARCHAR(36);" in upgrade
    assert (
        "CREATE UNIQUE INDEX ux_draft_documents_tenant_owner_create_key ON draft_documents "
        "(tenant_id, owner_user_id, create_key);"
    ) in upgrade
    assert "DROP TABLE" not in upgrade and "_alembic_tmp" not in upgrade

    downgrade = _render_postgres(monkeypatch, "downgrade", f"{AFTER}:{BEFORE}")
    assert "DROP INDEX ux_draft_documents_tenant_owner_create_key;" in downgrade
    assert "ALTER TABLE draft_documents DROP COLUMN create_key;" in downgrade
