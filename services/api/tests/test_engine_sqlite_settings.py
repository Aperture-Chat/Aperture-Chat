"""SQLite engines keep their safety settings and drop needless per-checkout work.

File databases get a larger page cache and in-memory temp tables; durability
settings stay exactly as they were. In-memory test engines are left alone.
"""

from __future__ import annotations

from pathlib import Path

from sqlalchemy import text
from sqlalchemy.pool import StaticPool

from app.db.engine import create_application_engine


def _pragmas(engine) -> dict[str, object]:  # noqa: ANN001
    with engine.connect() as connection:
        return {
            name: connection.execute(text(f"PRAGMA {name}")).scalar_one()
            for name in (
                "foreign_keys",
                "journal_mode",
                "synchronous",
                "busy_timeout",
                "cache_size",
                "temp_store",
            )
        }


def test_file_engine_keeps_durability_and_adds_cache_settings(tmp_path: Path) -> None:
    engine = create_application_engine(f"sqlite+pysqlite:///{tmp_path / 'app.db'}")
    try:
        pragmas = _pragmas(engine)
        assert pragmas["foreign_keys"] == 1
        assert str(pragmas["journal_mode"]).lower() == "wal"
        assert pragmas["synchronous"] == 1  # NORMAL
        assert pragmas["busy_timeout"] == 30_000
        assert pragmas["cache_size"] == -16_000
        assert pragmas["temp_store"] == 2  # MEMORY
        # A local file connection cannot go stale; no SELECT 1 per checkout.
        assert engine.pool._pre_ping is False
        # Every pooled connection gets the same settings, not just the first.
        with engine.connect() as first, engine.connect() as second:
            for connection in (first, second):
                assert connection.execute(text("PRAGMA cache_size")).scalar_one() == -16_000
                assert connection.execute(text("PRAGMA foreign_keys")).scalar_one() == 1
    finally:
        engine.dispose()


def test_memory_engine_keeps_its_static_pool_and_default_cache() -> None:
    engine = create_application_engine("sqlite+pysqlite:///:memory:")
    try:
        assert isinstance(engine.pool, StaticPool)
        pragmas = _pragmas(engine)
        assert pragmas["foreign_keys"] == 1
        assert pragmas["synchronous"] == 1
        assert pragmas["cache_size"] == -2000  # SQLite's default
        assert engine.pool._pre_ping is False
    finally:
        engine.dispose()


def test_non_sqlite_engines_keep_pre_ping() -> None:
    engine = create_application_engine("postgresql+psycopg://user:pass@localhost:1/db")
    try:
        assert engine.pool._pre_ping is True
    finally:
        engine.dispose()
