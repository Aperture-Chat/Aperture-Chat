"""An administrator who turns a model off can turn it back on, for the same groups."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models.schemas import Group, ModelConfig, Role, User
from app.repositories.deps import get_store
from app.repositories.identity_config_sql import IdentityConfigCorruptionError, _model_from_payload
from app.repositories.seed import SeedStore

client = TestClient(app)
MODEL = "model-shared"
OTHER_TENANT = "tenant-other"
OTHER_GROUP = "group-other"


@pytest.fixture(autouse=True)
def store():
    get_store.cache_clear()
    current = get_store()
    current.tenants[OTHER_TENANT] = current.tenants["tenant-example"].model_copy(
        update={"id": OTHER_TENANT, "slug": OTHER_TENANT, "custom_domain": None}
    )
    current.groups[OTHER_GROUP] = Group(
        id=OTHER_GROUP,
        tenant_id=OTHER_TENANT,
        name="Other",
        distinguished_name="cn=other",
        entra_object_id="entra-other",
    )
    current.users["user-other-admin"] = User(
        id="user-other-admin",
        tenant_id=OTHER_TENANT,
        email="admin@other.test",
        display_name="Other Admin",
        role=Role.TENANT_ADMIN,
    )
    provider = current.models["gpt-4o"]
    current.models[MODEL] = ModelConfig(
        id=MODEL,
        provider_id=provider.provider_id,
        provider_name=provider.provider_name,
        name="Shared model",
        tenant_restricted=True,
        group_ids=["group-litigation", "group-finance", OTHER_GROUP],
    )
    yield current
    get_store.cache_clear()


def set_groups(user_id: str, *group_ids: str, restore: bool = False):
    body = {"group_ids": list(group_ids)} | ({"restore_previous_groups": True} if restore else {})
    return client.patch(f"/api/admin/model-access/{MODEL}", headers={"x-aperture-user": user_id}, json=body)


def test_an_admin_turns_a_model_off_and_on_again_for_the_same_groups(store: SeedStore) -> None:
    off = set_groups("user-admin")
    assert off.status_code == 200
    assert off.json()["group_ids"] == [OTHER_GROUP]
    assert off.json()["groups_before_off"] == ["group-litigation", "group-finance"]

    # "Off" again, as a second click or a second administrator would send it.
    assert set_groups("user-drew").status_code == 200

    on = set_groups("user-admin", "group-default-users", restore=True)
    assert on.status_code == 200, on.text
    assert on.json()["group_ids"] == [OTHER_GROUP, "group-litigation", "group-finance"]
    assert on.json()["groups_before_off"] == []
    assert store.audit_events[-1].action == "admin.model_access_updated"
    assert store.audit_events[-1].action_type == "GRANT_ADDED"


def test_an_admin_can_choose_other_groups_instead_when_turning_it_on() -> None:
    set_groups("user-admin")

    on = set_groups("user-admin", "group-hr")

    assert on.json()["group_ids"] == [OTHER_GROUP, "group-hr"]
    assert on.json()["groups_before_off"] == []


def test_the_named_groups_are_used_when_there_is_nothing_to_give_back(store: SeedStore) -> None:
    set_groups("user-admin")
    store.models[MODEL].groups_before_off = []

    on = set_groups("user-admin", "group-hr", restore=True)

    assert on.json()["group_ids"] == [OTHER_GROUP, "group-hr"]


def test_the_previous_groups_survive_saving_and_loading(store: SeedStore) -> None:
    set_groups("user-admin")

    snapshot = store.identity_config_repository.load_active_snapshot()

    saved = next(model for model in snapshot.collections["models"] if model.id == MODEL)
    assert saved.groups_before_off == ["group-litigation", "group-finance"]
    assert saved.delegated_tenant_ids == ["tenant-example"]


def test_a_workspace_the_model_was_never_given_to_still_cannot_take_it(store: SeedStore) -> None:
    store.models[MODEL].group_ids = [OTHER_GROUP]

    refused = set_groups("user-admin", "group-litigation")

    assert refused.status_code == 403
    assert store.models[MODEL].group_ids == [OTHER_GROUP]


def test_a_model_the_platform_owner_turned_off_stays_off_until_the_owner_turns_it_on(
    store: SeedStore,
) -> None:
    set_groups("user-admin", "group-litigation")
    assert set_groups("user-owner").json()["group_ids"] == []

    assert set_groups("user-admin", "group-litigation").status_code == 403
    restored = set_groups("user-owner", restore=True).json()

    assert set(restored["group_ids"]) == {"group-litigation", OTHER_GROUP}
    assert set_groups("user-admin", "group-hr").status_code == 200


def test_the_owner_turning_it_on_does_not_undo_another_workspaces_own_choice(store: SeedStore) -> None:
    set_groups("user-other-admin")
    set_groups("user-owner")

    restored = set_groups("user-owner", restore=True).json()

    assert restored["group_ids"] == ["group-litigation", "group-finance"]
    assert restored["groups_before_off"] == [OTHER_GROUP]


def test_deleting_a_models_last_group_does_not_lock_the_administrator_out(store: SeedStore) -> None:
    set_groups("user-admin", "group-finance")

    deleted = client.delete("/api/admin/groups/group-finance", headers={"x-aperture-user": "user-admin"})

    assert deleted.status_code == 200
    assert store.models[MODEL].group_ids == [OTHER_GROUP]
    assert set_groups("user-admin", "group-litigation").status_code == 200


def test_a_deleted_group_is_not_given_the_model_back(store: SeedStore) -> None:
    set_groups("user-admin")
    client.delete("/api/admin/groups/group-finance", headers={"x-aperture-user": "user-admin"})

    on = set_groups("user-admin", restore=True)

    assert on.json()["group_ids"] == [OTHER_GROUP, "group-litigation"]


def test_a_model_saved_before_this_was_recorded_still_loads_and_stays_as_restricted(
    store: SeedStore,
) -> None:
    current = store.models[MODEL].model_dump(mode="json")
    legacy = {
        key: value
        for key, value in current.items()
        if key not in {"delegated_tenant_ids", "groups_before_off"}
    }

    loaded = _model_from_payload(ModelConfig, legacy, "models")

    assert loaded.delegated_tenant_ids == [] and loaded.groups_before_off == []
    with pytest.raises(IdentityConfigCorruptionError):
        _model_from_payload(ModelConfig, {**legacy, "invented": 1}, "models")


def test_a_deleted_workspace_leaves_no_say_over_a_shared_model(store: SeedStore) -> None:
    model = store.models[MODEL]
    model.delegated_tenant_ids = [OTHER_TENANT, "tenant-example"]
    model.groups_before_off = [OTHER_GROUP, "group-finance"]

    store.save_runtime_state(urgent=True)
    store.delete_tenant(OTHER_TENANT, store.users["user-owner"])

    # A later workspace that takes the same id starts with no say over it.
    assert model.delegated_tenant_ids == ["tenant-example"]
    assert model.groups_before_off == ["group-finance"]
    assert model.group_ids == ["group-litigation", "group-finance"]
