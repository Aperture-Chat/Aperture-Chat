"""Periodic passes read the one identity/config table they need.

The scheduler re-reads retention policy from SQL every pass. Reading the whole
identity snapshot for one settings row or one policy table re-validated every
user and model each time. These tests pin the targeted reads to the snapshot's
values and prove the passes leave the other tables alone. Synthetic data.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime

import pytest
from sqlalchemy import event

from app.core import scheduler
from app.core.retention_governance import retention_pass
from app.db.engine import create_application_engine, upgrade_database
from app.models.schemas import TenantRetentionPolicy
from app.repositories.deps import get_store
from app.repositories.identity_config_sql import IdentityConfigSqlRepository

NOW = datetime(2026, 12, 1, tzinfo=UTC)


@pytest.fixture(autouse=True)
def reset_store() -> Iterator[None]:
    get_store.cache_clear()
    yield
    get_store.cache_clear()


@contextmanager
def _captured_statements(engine) -> Iterator[list[str]]:  # noqa: ANN001
    statements: list[str] = []

    def capture(_conn, _cursor, statement, _params, _context, _executemany) -> None:  # noqa: ANN001
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", capture)
    try:
        yield statements
    finally:
        event.remove(engine, "before_cursor_execute", capture)


def _with_retention_policy() -> None:
    store = get_store()
    store.tenant_retention_policies["tenant-example"] = TenantRetentionPolicy(
        id="tenant-example",
        tenant_id="tenant-example",
        enabled=True,
        automation_enabled=True,
    )
    store.save_runtime_state()


def test_targeted_reads_equal_the_snapshot_values() -> None:
    _with_retention_policy()
    repository = get_store().identity_config_repository
    snapshot = repository.load_active_snapshot()
    assert snapshot is not None

    assert repository.load_active_platform_settings() == snapshot.platform_settings
    for name in ("tenant_retention_policies", "users", "models"):
        assert repository.load_active_collection(name) == snapshot.collections[name]
    assert repository.load_active_collection("tenant_retention_policies")


def test_targeted_reads_are_empty_before_activation() -> None:
    engine = create_application_engine("sqlite+pysqlite:///:memory:")
    upgrade_database(engine)
    repository = IdentityConfigSqlRepository(engine)

    assert repository.load_active_snapshot() is None
    assert repository.load_active_platform_settings() is None
    assert repository.load_active_collection("tenant_retention_policies") is None


def test_retention_settings_read_leaves_other_tables_alone() -> None:
    store = get_store()
    expected = store.identity_config_repository.load_active_snapshot().platform_settings

    with _captured_statements(store.identity_config_repository.engine) as statements:
        settings = scheduler._active_retention_settings(store)

    assert settings == expected
    assert statements
    assert not [statement for statement in statements if "identity_users" in statement]


def test_retention_pass_reads_only_retention_policies() -> None:
    _with_retention_policy()
    store = get_store()

    with _captured_statements(store.identity_config_repository.engine) as statements:
        result = retention_pass(store, NOW)

    assert result == {"deleted": 0, "reviewing": 0}
    assert [statement for statement in statements if "tenant_retention_policies" in statement]
    assert not [statement for statement in statements if "identity_users" in statement]
