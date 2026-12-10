"""A platform owner names the tenant an Admin console write is for.

With more than one tenant the bootstrap names no tenant for an owner, so a
write that needs one must name it: alert rules take ``X-Aperture-Tenant``
like the usage routes. A tenant admin stays locked to their own tenant.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models.schemas import TenantCreate
from app.repositories.deps import get_store

client = TestClient(app)

NO_TENANT_NAMED = "This service has more than one organization, so this change must name the one it is for."


@pytest.fixture(autouse=True)
def reset_store() -> None:
    get_store.cache_clear()
    yield
    get_store.cache_clear()


def _headers(user_id: str, *, tenant_slug: str | None = None) -> dict[str, str]:
    headers = {"x-aperture-user": user_id}
    if tenant_slug is not None:
        headers["x-aperture-tenant"] = tenant_slug
    return headers


def _second_tenant() -> str:
    store = get_store()
    tenant = store.create_tenant(
        TenantCreate(name="Second Tenant", slug="second-tenant"),
        store.users["user-owner"],
    )
    return tenant.id


def _rule(name: str = "Security watch") -> dict[str, object]:
    return {"name": name, "action_patterns": ["security.*"], "min_severity": "warning"}


def test_owner_bootstrap_names_no_tenant_when_there_are_two() -> None:
    _second_tenant()

    payload = client.get("/api/bootstrap", headers=_headers("user-owner")).json()

    assert payload["currentTenant"] is None


def test_owner_creates_an_alert_rule_in_the_tenant_it_names() -> None:
    second_id = _second_tenant()

    second = client.post(
        "/api/admin/alert-rules",
        json=_rule("Second watch"),
        headers=_headers("user-owner", tenant_slug="second-tenant"),
    )
    example = client.post(
        "/api/admin/alert-rules",
        json=_rule("Example watch"),
        headers=_headers("user-owner", tenant_slug="example"),
    )

    assert second.status_code == 201
    assert second.json()["tenant_id"] == second_id
    assert example.status_code == 201
    assert example.json()["tenant_id"] == "tenant-example"
    # The tenant admin of Example sees only Example's rule.
    listed = client.get("/api/admin/alert-rules", headers=_headers("user-admin")).json()
    assert [rule["name"] for rule in listed] == ["Example watch"]


def test_owner_alert_rule_without_a_named_tenant_is_refused_in_plain_words() -> None:
    _second_tenant()

    response = client.post("/api/admin/alert-rules", json=_rule(), headers=_headers("user-owner"))

    assert response.status_code == 400
    assert response.json()["detail"] == NO_TENANT_NAMED
    assert get_store().alert_rules == {}


def test_owner_alert_rule_for_an_unknown_tenant_is_not_found() -> None:
    _second_tenant()

    response = client.post(
        "/api/admin/alert-rules",
        json=_rule(),
        headers=_headers("user-owner", tenant_slug="missing"),
    )

    assert response.status_code == 404
    assert get_store().alert_rules == {}


def test_owner_with_one_tenant_needs_no_header_for_an_alert_rule() -> None:
    response = client.post("/api/admin/alert-rules", json=_rule(), headers=_headers("user-owner"))

    assert response.status_code == 201
    assert response.json()["tenant_id"] == "tenant-example"


@pytest.mark.parametrize("slug", [None, "example"])
def test_tenant_admin_alert_rule_lands_in_their_own_tenant(slug: str | None) -> None:
    _second_tenant()

    response = client.post(
        "/api/admin/alert-rules", json=_rule(), headers=_headers("user-admin", tenant_slug=slug)
    )

    assert response.status_code == 201
    assert response.json()["tenant_id"] == "tenant-example"


@pytest.mark.parametrize("slug", ["second-tenant", "missing"])
def test_tenant_admin_cannot_create_an_alert_rule_in_another_tenant(slug: str) -> None:
    _second_tenant()

    response = client.post(
        "/api/admin/alert-rules", json=_rule(), headers=_headers("user-admin", tenant_slug=slug)
    )

    assert response.status_code == 403
    assert get_store().alert_rules == {}


@pytest.mark.parametrize(
    ("path", "body"),
    [
        ("/api/admin/users", {"email": "new@example.com", "display_name": "New", "role": "USER"}),
        ("/api/admin/groups", {"name": "Second team"}),
        ("/api/admin/prompt-templates", {"name": "Intake", "content": "Ask for the matter."}),
    ],
)
def test_owner_writes_without_a_named_tenant_are_refused_in_plain_words(
    path: str, body: dict[str, object]
) -> None:
    _second_tenant()

    response = client.post(path, json=body, headers=_headers("user-owner"))

    assert response.status_code == 400
    assert response.json()["detail"] == NO_TENANT_NAMED


def test_owner_names_the_tenant_of_a_new_group_in_the_body() -> None:
    second_id = _second_tenant()

    response = client.post(
        "/api/admin/groups",
        json={"name": "Second team", "tenant_id": second_id},
        headers=_headers("user-owner"),
    )

    assert response.status_code in {200, 201}
    assert response.json()["tenant_id"] == second_id
