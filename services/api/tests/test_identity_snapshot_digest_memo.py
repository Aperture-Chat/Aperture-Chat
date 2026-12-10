"""A loaded identity/config snapshot hashes its relational state once.

The digest is the compare-and-set token for every identity/config save. A
snapshot is detached and immutable, so hashing it again only repeats work.
Synthetic data only.
"""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import replace
from types import MappingProxyType
from unittest.mock import Mock

import pytest

from app.repositories import identity_config_sql
from app.repositories.deps import get_store


@pytest.fixture(autouse=True)
def reset_store() -> Iterator[None]:
    get_store.cache_clear()
    yield
    get_store.cache_clear()


@pytest.fixture
def digest_calls(monkeypatch: pytest.MonkeyPatch) -> Mock:
    get_store()  # counted from here on, not while the store starts
    spy = Mock(wraps=identity_config_sql._relational_digest)
    monkeypatch.setattr(identity_config_sql, "_relational_digest", spy)
    return spy


def test_snapshot_digest_is_hashed_once_and_matches_a_fresh_hash(digest_calls: Mock) -> None:
    snapshot = get_store().identity_config_repository.load_active_snapshot()
    assert snapshot is not None

    first = snapshot.relational_digest
    second = snapshot.relational_digest

    assert first == second
    assert digest_calls.call_count == 1
    assert first == identity_config_sql._relational_digest(
        collections=snapshot.collections,
        platform_settings=snapshot.platform_settings,
        email_settings=snapshot.email_settings,
        password_credentials=snapshot.password_credentials,
        temporary_password_user_ids=snapshot.temporary_password_user_ids,
        encrypted_provider_keys=snapshot.encrypted_provider_keys,
        configuration_secrets=snapshot.configuration_secrets,
    )


def test_a_replaced_snapshot_hashes_its_own_state() -> None:
    snapshot = get_store().identity_config_repository.load_active_snapshot()
    assert snapshot is not None
    original = snapshot.relational_digest

    assert snapshot.collections["tenants"]
    without_tenants = MappingProxyType({**snapshot.collections, "tenants": ()})
    changed = replace(snapshot, collections=without_tenants)

    assert changed.relational_digest != original
    assert snapshot.relational_digest == original
    assert changed == replace(snapshot, collections=without_tenants)


def test_a_changed_save_hashes_each_snapshot_once(digest_calls: Mock) -> None:
    store = get_store()
    store.tenants["tenant-example"].name = "Example Renamed"

    store.save_runtime_state()

    # One check of the incoming state against its own digest, then one hash
    # of the stored state before the write and one after it (was five).
    assert digest_calls.call_count == 3
    durable = store.identity_config_repository.load_active_snapshot()
    assert durable is not None
    assert store._identity_config_live_digest == durable.relational_digest
