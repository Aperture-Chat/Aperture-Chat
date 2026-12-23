"""SSO replaces passwords only once a sign-in through that exact setup has worked."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.core import oidc
from app.core.sso_enforcement import ADMINS_TOO_EARLY, ENFORCED_TOO_EARLY
from app.main import app
from app.models.schemas import Role, SsoConfig, User
from app.repositories.deps import get_store
from app.repositories.identity_config_sql import IdentityConfigCorruptionError, _model_from_payload
from app.repositories.seed import SeedStore
from app.routes import auth as auth_routes
from tests.test_oidc_sso import JWKS_URI, _FakeJwkClient, _run_callback, _sign_id_token, _start_authorize

client = TestClient(app, follow_redirects=False)
CONFIG = "sso-entra-example"
OWNER = {"x-aperture-user": "user-owner"}
PASSWORD = "local-password-123"


@pytest.fixture(autouse=True)
def store(monkeypatch: pytest.MonkeyPatch):
    get_store.cache_clear()
    monkeypatch.setitem(oidc._jwk_clients, JWKS_URI, _FakeJwkClient())
    auth_routes._LOGIN_FAILURE_BUCKETS._buckets.clear()
    current = get_store()
    for user_id, role, email in (
        ("user-colleague", Role.USER, "colleague@example.com"),
        ("user-boss", Role.TENANT_ADMIN, "boss@elsewhere.test"),
    ):
        current.users[user_id] = User(
            id=user_id,
            tenant_id="tenant-example",
            email=email,
            display_name=user_id,
            role=role,
            group_ids=["group-litigation"],
            auth_method="local",
        )
        current.set_password_credential(user_id, PASSWORD)
    current.users["user-owner"].email = "owner@example.com"
    current.set_password_credential("user-owner", PASSWORD)
    yield current
    get_store.cache_clear()


def password_sign_in(email: str) -> int:
    body = {"email": email, "auth_method": "local", "password": PASSWORD}
    return client.post("/api/auth/login", json=body).status_code


def sign_in_through_sso(monkeypatch: pytest.MonkeyPatch) -> None:
    state, nonce = _start_authorize(monkeypatch)
    response = _run_callback(monkeypatch, _sign_id_token("jane.smith@example.com", nonce), state)
    assert "sso_session=" in response.headers["location"], response.headers["location"]


def change_config(**changes):
    return client.patch(f"/api/admin/sso-configs/{CONFIG}", headers=OWNER, json=changes)


def enforce(on: bool = True):
    return change_config(settings={"enforced": on})


def test_a_setup_nobody_has_signed_in_through_does_not_lock_anyone_out(store: SeedStore) -> None:
    assert store.sso_configs[CONFIG].settings["enforced"] is True

    assert password_sign_in("colleague@example.com") == 200


def test_a_real_sign_in_puts_enforcement_into_effect_except_for_the_owner(monkeypatch) -> None:
    sign_in_through_sso(monkeypatch)

    assert password_sign_in("colleague@example.com") == 403
    assert password_sign_in("owner@example.com") == 200
    # Somebody whose address the provider does not cover has no other way in.
    assert password_sign_in("boss@elsewhere.test") == 200


def test_the_sign_in_page_calls_a_provider_required_only_when_passwords_are_refused(store: SeedStore, monkeypatch) -> None:
    def called_required() -> bool:
        return client.get("/api/auth/options").json()["providers"][0]["enforced"]

    # Switched on, but nobody has come in through it yet.
    assert called_required() is False
    sign_in_through_sso(monkeypatch)
    assert called_required() is True
    store.sso_configs[CONFIG].settings.pop("enforced")
    assert called_required() is False
    assert password_sign_in("colleague@example.com") == 200


def test_enforce_is_refused_until_someone_has_signed_in(store: SeedStore, monkeypatch) -> None:
    assert enforce(False).status_code == 200

    refused = enforce()

    assert (refused.status_code, refused.json()["detail"]) == (409, ENFORCED_TOO_EARLY)
    assert store.sso_configs[CONFIG].settings["enforced"] is False

    sign_in_through_sso(monkeypatch)
    accepted = enforce()
    assert accepted.status_code == 200
    assert accepted.json()["sign_in_proven"] is True
    assert password_sign_in("colleague@example.com") == 403


def test_a_new_provider_cannot_be_saved_already_enforced(store: SeedStore) -> None:
    body = {
        "id": "sso-new",
        "tenant_id": "tenant-example",
        "provider": "generic",
        "issuer_url": "https://login.example.test",
        "client_id": "client",
        "client_secret": "secret-value",
        "settings": {"domains": ["example.com"], "enforced": True},
    }

    refused = client.post("/api/admin/sso-configs", headers=OWNER, json=body)
    assert (refused.status_code, refused.json()["detail"]) == (409, ENFORCED_TOO_EARLY)
    assert "sso-new" not in store.sso_configs

    body["settings"] = {"domains": ["example.com"]}
    assert client.post("/api/admin/sso-configs", headers=OWNER, json=body).status_code == 201


@pytest.mark.parametrize(
    "changes",
    [
        {"issuer_url": "https://login.example.test/other"},
        {"client_id": "another-client"},
        {"settings": {"domains": ["example.com", "second.test"]}},
        {"settings": {"protocol": "WORKOS"}},
    ],
)
def test_changing_what_was_proven_pauses_enforcement_until_the_next_sign_in(
    store: SeedStore, monkeypatch, changes: dict[str, object]
) -> None:
    sign_in_through_sso(monkeypatch)

    changed = change_config(**changes)

    assert changed.status_code == 200
    assert changed.json()["sign_in_proven"] is False
    assert password_sign_in("colleague@example.com") == 200


def test_saving_the_same_setup_again_keeps_enforcement(store: SeedStore, monkeypatch) -> None:
    sign_in_through_sso(monkeypatch)
    config = store.sso_configs[CONFIG]

    saved = change_config(
        issuer_url=config.issuer_url, client_id=config.client_id, settings={"domains": ["Example.com "]}
    )

    assert saved.json()["sign_in_proven"] is True
    assert password_sign_in("colleague@example.com") == 403


WORKOS = {"protocol": "WORKOS"}


@pytest.mark.parametrize(
    ("fields", "settings", "status"),
    [
        ({}, {}, 403),
        ({"enabled": False}, {}, 200),
        ({}, {"domains": []}, 200),
        ({"issuer_url": " "}, {}, 200),
        ({"client_id": " "}, {}, 200),
        ({"secret_set": False}, {}, 200),
        ({}, {"protocol": "SAML"}, 200),
        # WorkOS has one fixed address, so it needs no issuer.
        ({"issuer_url": ""}, WORKOS, 403),
        ({"client_id": " "}, WORKOS, 200),
        ({"secret_set": False}, WORKOS, 200),
    ],
)
def test_a_setup_that_cannot_sign_anyone_in_never_blocks_passwords(
    store: SeedStore, fields: dict[str, object], settings: dict[str, object], status: int
) -> None:
    config = store.sso_configs[CONFIG]
    config.sign_in_proven = True
    for name, value in fields.items():
        setattr(config, name, value)
    config.settings = {**config.settings, **settings}

    assert password_sign_in("colleague@example.com") == status


def test_the_page_cannot_claim_a_sign_in_that_never_happened(store: SeedStore) -> None:
    enforce(False)

    refused = change_config(sign_in_proven=True, settings={"enforced": True, "sign_in_proven": True})

    assert refused.status_code == 409


def test_require_sso_for_admins_waits_for_a_sign_in_too(store: SeedStore, monkeypatch) -> None:
    def require():
        return client.patch(
            "/api/platform/settings", headers=OWNER, json={"require_sso_for_admins": True}
        )

    refused = require()
    assert (refused.status_code, refused.json()["detail"]) == (409, ADMINS_TOO_EARLY)
    assert store.platform_settings.require_sso_for_admins is False

    # Left on by an older version, with SSO that never worked.
    store.platform_settings.require_sso_for_admins = True
    assert password_sign_in("boss@elsewhere.test") == 200
    store.platform_settings.require_sso_for_admins = False

    sign_in_through_sso(monkeypatch)
    assert require().status_code == 200
    assert password_sign_in("boss@elsewhere.test") == 403
    assert password_sign_in("owner@example.com") == 200
    # Saving other settings while it is on is not turning it on again.
    store.sso_configs[CONFIG].sign_in_proven = False
    assert require().status_code == 200


# --- deployments from before sign-ins were recorded --------------------------


def saved_by_an_older_version(store: SeedStore) -> SsoConfig:
    payload = store.sso_configs[CONFIG].model_dump(mode="json")
    del payload["sign_in_proven"]
    config = _model_from_payload(SsoConfig, payload, "sso_configs")
    assert config.sign_in_proven is None
    store.sso_configs[CONFIG] = config
    for user in store.users.values():
        if user.auth_method == "sso":
            user.last_active = "Never"
    return config


def test_an_older_deployment_that_signs_in_through_sso_stays_enforced(store: SeedStore) -> None:
    saved_by_an_older_version(store)
    store.users["user-jane"].last_active = "Now"

    assert password_sign_in("colleague@example.com") == 403
    assert enforce(False).status_code == 200
    assert enforce().status_code == 200


def test_an_older_deployment_is_also_known_by_its_audit_trail(store: SeedStore) -> None:
    saved_by_an_older_version(store)
    store.record_audit(store.users["user-jane"], "auth.login", "user-jane", {"sso_config_id": CONFIG})

    assert password_sign_in("colleague@example.com") == 403


@pytest.mark.parametrize("last_active", ["Never", "Pending", "Provisioned via SCIM"])
def test_an_older_setup_that_never_worked_no_longer_locks_people_out(
    store: SeedStore, last_active: str
) -> None:
    saved_by_an_older_version(store)
    # Approved and provisioned accounts are marked SSO before any sign-in.
    store.users["user-jane"].last_active = last_active

    assert password_sign_in("colleague@example.com") == 200


def test_changing_an_older_setup_asks_for_a_new_sign_in(store: SeedStore) -> None:
    saved_by_an_older_version(store)
    store.users["user-jane"].last_active = "Now"

    assert change_config(client_id="another-client").json()["sign_in_proven"] is False
    assert password_sign_in("colleague@example.com") == 200


def test_an_older_record_with_an_unknown_field_is_still_refused(store: SeedStore) -> None:
    payload = store.sso_configs[CONFIG].model_dump(mode="json")

    with pytest.raises(IdentityConfigCorruptionError):
        _model_from_payload(SsoConfig, {**payload, "invented": 1}, "sso_configs")
