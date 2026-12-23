"""A private agent belongs to one account, whatever people call themselves."""

from __future__ import annotations

import json
from typing import Any

import pytest
import sqlalchemy as sa
from alembic import command
from app.core.policy import agent_profile_access_allowed, agent_profile_authored_by
from app.core.security import SecretVault
from app.db.engine import alembic_config, create_application_engine, upgrade_database
from app.main import app
from app.models.schemas import ModelConfig
from app.repositories.deps import get_store
from app.repositories.seed import SeedStore
from fastapi.testclient import TestClient

client = TestClient(app)

TENANT = "tenant-example"
BEFORE = "20261221_0032"
AFTER = "20261221_0033"


@pytest.fixture(autouse=True)
def reset_store():
    get_store.cache_clear()
    yield
    get_store.cache_clear()


def _as(user_id: str) -> dict[str, str]:
    return {"x-aperture-user": user_id}


def _sees(user_id: str, agent_id: str) -> bool:
    payload = client.get("/api/bootstrap", headers=_as(user_id)).json()
    return agent_id in {model["id"] for model in payload["models"]}


def _create_private_agent(user_id: str, **fields: Any) -> dict[str, Any]:
    response = client.post(
        "/api/admin/agent-profiles",
        headers=_as(user_id),
        json={
            "tenant_id": TENANT,
            "provider_id": "provider-openrouter",
            "name": "Private helper",
            "upstream_model_id": "openai/gpt-4o-mini",
            "system_prompt": "Confidential instructions.",
            "visibility": "private",
            **fields,
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_taking_the_creators_name_does_not_open_a_private_agent() -> None:
    store = get_store()
    admin = store.users["user-admin"]
    # The web app sends the creator's display name; the server knows better.
    agent = _create_private_agent("user-admin", created_by=admin.display_name)
    assert agent["created_by"] == "user-admin"

    renamed = client.patch(
        "/api/auth/profile", headers=_as("user-jane"), json={"display_name": admin.display_name}
    )
    assert renamed.status_code == 200, renamed.text
    assert _sees("user-jane", agent["id"]) is False
    assert _sees("user-admin", agent["id"]) is True


@pytest.mark.parametrize("name", ["display_name", "email"])
def test_only_the_account_id_marks_the_creator(name: str) -> None:
    store = get_store()
    jane = store.users["user-jane"]
    agent = ModelConfig(
        id="agent-private",
        tenant_id=TENANT,
        provider_id="provider-openai",
        provider_name="OpenAI",
        name="Private",
        is_custom=True,
        visibility="private",
        created_by=getattr(jane, name),
    )

    assert agent_profile_access_allowed(jane, agent) is False
    assert agent_profile_authored_by(jane, agent) is False
    agent.created_by = jane.id
    assert agent_profile_access_allowed(jane, agent) is True
    assert agent_profile_authored_by(jane, agent) is True
    assert agent_profile_access_allowed(store.users["user-casey"], agent) is False


def test_an_administrator_cannot_reassign_an_agent_by_editing_it() -> None:
    agent = _create_private_agent("user-admin")

    for path in ("/api/admin/agent-profiles", "/api/platform/models"):
        response = client.patch(
            f"{path}/{agent['id']}",
            headers=_as("user-owner"),
            json={"name": "Renamed", "created_by": "user-jane"},
        )
        assert response.status_code == 200, response.text
        assert response.json()["created_by"] == "user-admin"


def test_an_agent_without_a_creator_takes_the_account_that_first_edits_it() -> None:
    store = get_store()
    agent = _create_private_agent("user-admin")
    store.models[agent["id"]].created_by = None

    response = client.patch(
        f"/api/admin/agent-profiles/{agent['id']}", headers=_as("user-drew"), json={"name": "New"}
    )

    assert response.json()["created_by"] == "user-drew"


def test_a_reused_account_id_does_not_inherit_private_agents() -> None:
    store = get_store()
    member = {
        "id": "user-reused",
        "email": "first@example.com",
        "display_name": "First Holder",
        "role": "USER",
        "tenant_id": TENANT,
    }
    assert client.post("/api/admin/users", headers=_as("user-owner"), json=member).status_code == 201
    agent_id = _create_private_agent("user-admin")["id"]
    store.models[agent_id].created_by = "user-reused"
    assert client.delete("/api/admin/users/user-reused", headers=_as("user-owner")).status_code == 200

    second = {**member, "email": "second@example.com", "display_name": "Second Holder"}
    assert client.post("/api/admin/users", headers=_as("user-owner"), json=second).status_code == 201

    assert _sees("user-reused", agent_id) is False
    assert _sees("user-admin", agent_id) is True


def _stored(created_by: str | None, tenant_id: str | None = "tenant-a") -> dict[str, Any]:
    return {"tenant_id": tenant_id, "payload": {"name": "Agent", "created_by": created_by}}


def test_the_upgrade_turns_names_into_accounts_only_when_one_person_fits(tmp_path) -> None:
    engine = create_application_engine(f"sqlite:///{tmp_path / 'upgrade.db'}")
    upgrade_database(engine, BEFORE)
    people = [
        ("user-casey", "tenant-a", "casey@a.test", "Casey Doe"),
        ("user-sam-1", "tenant-a", "sam1@a.test", "Sam Poe"),
        ("user-sam-2", "tenant-a", "sam2@a.test", "sam poe "),
        ("user-lee", "tenant-b", "lee@b.test", "Lee Roe"),
        ("user-named-id", "tenant-a", "other@a.test", "user-casey"),
        ("user-blank-name", "tenant-a", "blank@a.test", ""),
        ("owner", None, "owner@platform.test", "Platform Owner"),
    ]
    agents = {
        "by-name": _stored(" casey doe"),
        "by-email": _stored("Casey@A.test"),
        "by-id": _stored("user-casey"),
        "two-people-fit": _stored("Sam Poe"),
        "nobody-fits": _stored("Someone Who Left"),
        "whitespace-only": _stored("   "),
        "other-workspace": _stored("Lee Roe"),
        "by-owner": _stored("Platform Owner"),
        "no-creator": _stored(None),
        "every-workspace": _stored("Lee Roe", tenant_id=None),
    }
    with engine.begin() as connection:
        connection.execute(sa.text("PRAGMA defer_foreign_keys=ON"))
        for table, rows in (
            ("tenants", ["tenant-a", "tenant-b"]),
            ("providers", ["provider-a"]),
        ):
            for ordinal, row_id in enumerate(rows):
                _insert(connection, table, {"id": row_id, "ordinal": ordinal, "payload": {}})
        for ordinal, (user_id, tenant_id, email, name) in enumerate(people):
            _insert(
                connection,
                "identity_users",
                {
                    "id": user_id,
                    "ordinal": ordinal,
                    "tenant_id": tenant_id,
                    "email_normalized": email,
                    "payload": {"id": user_id, "email": email, "display_name": name},
                },
            )
        for ordinal, (agent_id, row) in enumerate(agents.items()):
            _insert(
                connection,
                "model_configs",
                {"id": agent_id, "ordinal": ordinal, "provider_id": "provider-a", **row},
            )

    upgrade_database(engine, AFTER)

    with engine.connect() as connection:
        rows = connection.execute(sa.text("SELECT id, payload FROM model_configs")).all()
    payloads = {row.id: json.loads(row.payload) for row in rows}
    assert {agent_id: payload["created_by"] for agent_id, payload in payloads.items()} == {
        "by-name": "user-casey",
        "by-email": "user-casey",
        "by-id": "user-casey",
        "two-people-fit": "Sam Poe",
        "nobody-fits": "Someone Who Left",
        "whitespace-only": "   ",
        "other-workspace": "Lee Roe",
        "by-owner": "owner",
        "no-creator": None,
        "every-workspace": "Lee Roe",
    }
    assert {payload["name"] for payload in payloads.values()} == {"Agent"}


def _insert(connection: sa.Connection, table: str, values: dict[str, Any]) -> None:
    """Insert ``values``, filling the table's other required columns."""
    reflected = sa.Table(table, sa.MetaData(), autoload_with=connection)
    row = dict(values)
    for column in reflected.columns:
        if column.name in row or column.nullable or column.server_default is not None:
            continue
        python_type = column.type.python_type
        row[column.name] = f"{table}-{values['id']}" if python_type is str else python_type(1)
    connection.execute(reflected.insert().values(**row))


def test_a_workspace_with_names_on_record_starts_up_and_saves_after_the_upgrade(tmp_path) -> None:
    path = str(tmp_path / "runtime_state.json")
    store = SeedStore(SecretVault("test-secret"), runtime_state_path=path)
    store.models["agent-old"] = ModelConfig(
        id="agent-old",
        tenant_id=TENANT,
        provider_id="provider-openai",
        provider_name="OpenAI",
        name="Old agent",
        is_custom=True,
        visibility="private",
        created_by=store.users["user-jane"].display_name,
    )
    store.save_runtime_state()
    engine = store.application_state_repository.engine
    # Take back what came later, then have the creators' own upgrade run again.
    config = alembic_config()
    with engine.begin() as connection:
        config.attributes["connection"] = connection
        command.downgrade(config, AFTER)
        connection.execute(sa.text("UPDATE alembic_version SET version_num = :v"), {"v": BEFORE})
    store.close()

    upgraded = SeedStore(SecretVault("test-secret"), runtime_state_path=path)
    try:
        agent = upgraded.models["agent-old"]
        assert agent.created_by == "user-jane"
        assert agent_profile_access_allowed(upgraded.users["user-jane"], agent) is True
        upgraded.record_audit(upgraded.users["user-jane"], "test.saved", agent.id)
    finally:
        upgraded.close()
