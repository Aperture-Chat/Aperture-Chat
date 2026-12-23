"""Provisioning the way Okta and Microsoft Entra really send it (RFC 7643, 7644).

What is reported back is what happened: a change is made, or it is refused.
"""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.main import app
from app.repositories.deps import get_store
from app.repositories.seed import SeedStore

client = TestClient(app)
PATCH_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:PatchOp"
USER_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:User"
ENTERPRISE_SCHEMA = "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User"
ERROR_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:Error"
PERSON = "user-jane"
SCIM = {"Authorization": "Bearer scim-test-token", "Content-Type": "application/scim+json"}


@pytest.fixture(autouse=True)
def store(monkeypatch: pytest.MonkeyPatch):
    settings = get_settings().model_copy(update={"scim_bearer_token": "scim-test-token"})
    monkeypatch.setattr("app.routes.scim.get_settings", lambda: settings)
    get_store.cache_clear()
    current = get_store()
    current.users[PERSON].entra_object_id = "11111111-aaaa-bbbb-cccc-000000000001"
    yield current
    get_store.cache_clear()


def send(method: str, path: str, body: dict | None = None):
    content = None if body is None else json.dumps(body)
    return client.request(method, f"/scim/v2{path}", content=content, headers=SCIM)


def patch(*operations: dict, user_id: str = PERSON):
    return send("PATCH", f"/Users/{user_id}", {"schemas": [PATCH_SCHEMA], "Operations": list(operations)})


def search(query: dict[str, object], kind: str = "Users") -> dict:
    response = client.get(f"/scim/v2/{kind}", params=query, headers=SCIM)
    assert response.status_code == 200, response.text
    return response.json()


def refused(response, status: int, scim_type: str | None) -> str:
    """The body of a refusal, checked against RFC 7644 section 3.12."""
    body = response.json()
    assert response.status_code == status, response.text
    assert response.headers["content-type"].startswith("application/scim+json")
    assert (body["schemas"], body["status"]) == ([ERROR_SCHEMA], str(status))
    assert body.get("scimType") == scim_type
    return body["detail"]


# --- Turning somebody off ---------------------------------------------------


@pytest.mark.parametrize(
    "operation",
    [
        pytest.param({"op": "replace", "value": {"active": False}}, id="okta"),
        pytest.param({"op": "Replace", "path": "active", "value": "False"}, id="entra-older"),
        pytest.param({"op": "replace", "path": "active", "value": False}, id="entra-current"),
        pytest.param({"op": "Add", "value": {"active": "false"}}, id="add-without-path"),
        pytest.param({"op": "replace", "path": f"{USER_SCHEMA}:active", "value": False}, id="full-name"),
        pytest.param({"op": "replace", "value": {"active": False, "title": "Counsel"}}, id="with-something-not-kept"),
    ],
)
def test_a_removed_employee_is_turned_off_and_signed_out(store: SeedStore, operation: dict) -> None:
    before = store.session_issued_before_ms.get(PERSON, 0)

    response = patch(operation)

    assert response.status_code == 200, response.text
    assert response.json()["active"] is False
    assert store.users[PERSON].active is False
    assert store.session_issued_before_ms[PERSON] > before


def test_a_returning_employee_is_turned_on(store: SeedStore) -> None:
    patch({"op": "replace", "value": {"active": False}})

    assert patch({"op": "Replace", "path": "active", "value": "True"}).json()["active"] is True
    assert store.users[PERSON].active is True


# --- Changing somebody ------------------------------------------------------


def test_entra_sends_several_changes_at_once(store: SeedStore) -> None:
    before = store.session_issued_before_ms.get(PERSON, 0)

    response = patch(
        {"op": "Replace", "path": "userName", "value": "Jane.Jones@Example.com"},
        {"op": "Replace", "path": "displayName", "value": "Jane Jones"},
        {"op": "Add", "path": "externalId", "value": "22222222-aaaa-bbbb-cccc-000000000002"},
        {"op": "Replace", "path": 'emails[type eq "work"].value', "value": "jane.jones@example.com"},
        {"op": "Add", "path": f"{ENTERPRISE_SCHEMA}:department", "value": "Litigation"},
    )

    assert response.status_code == 200, response.text
    person = store.users[PERSON]
    assert (person.email, person.display_name) == ("jane.jones@example.com", "Jane Jones")
    assert person.entra_object_id == "22222222-aaaa-bbbb-cccc-000000000002"
    assert response.json()["userName"] == "jane.jones@example.com"
    # A new address is a new identity: sessions of the old one end.
    assert store.session_issued_before_ms[PERSON] > before


def test_what_this_service_does_not_keep_is_named_in_the_audit(store: SeedStore) -> None:
    response = patch(
        {"op": "Replace", "path": "title", "value": "Partner"},
        {"op": "Remove", "path": 'phoneNumbers[type eq "work"]'},
        {"op": "Replace", "value": {"name": {"givenName": "J"}, ENTERPRISE_SCHEMA: {"department": "Tax"}}},
    )

    assert response.status_code == 200
    event = store.audit_events[-1]
    assert (event.action, event.metadata["changed"]) == ("scim.user_patched", [])
    assert event.metadata["not_kept"] == ["title", "phoneNumbers", "name", "enterprise"]


@pytest.mark.parametrize(
    ("operation", "scim_type"),
    [
        ({"op": "replace", "path": "userName", "value": "  "}, "invalidValue"),
        ({"op": "replace", "path": "userName", "value": None}, "invalidValue"),
        ({"op": "replace", "path": "displayName", "value": ["Jane"]}, "invalidValue"),
        ({"op": "replace", "path": "active", "value": "yes"}, "invalidValue"),
        ({"op": "remove", "path": "userName"}, "invalidValue"),
        ({"op": "remove", "path": "active"}, "invalidValue"),
        ({"op": "remove"}, "noTarget"),
        ({"op": "replace", "path": "groups", "value": [{"value": "group-litigation"}]}, "mutability"),
        ({"op": "replace", "value": {"groups": []}}, "mutability"),
        ({"op": "replace", "value": {"password": "not-a-real-password"}}, "mutability"),
        ({"op": "add", "path": 'roles[primary eq "True"].value', "value": "admin"}, "mutability"),
        ({"op": "replace", "path": "favouriteColour", "value": "green"}, "invalidPath"),
        ({"op": "replace", "path": 7, "value": "green"}, "invalidPath"),
        ({"op": "replace", "value": "green"}, "invalidSyntax"),
        ({"op": "replace", "value": {}}, "invalidSyntax"),
        ({"op": "move", "path": "active", "value": False}, "invalidSyntax"),
        ({"path": "active", "value": False}, "invalidSyntax"),
    ],
)
def test_a_change_that_cannot_be_made_is_refused_whole(
    store: SeedStore, operation: dict, scim_type: str
) -> None:
    person = store.users[PERSON].model_dump()
    events = len(store.audit_events)

    response = patch({"op": "replace", "path": "displayName", "value": "Must Not Change"}, operation)

    detail = refused(response, 400, scim_type)
    assert "not-a-real-password" not in detail
    assert store.users[PERSON].model_dump() == person
    assert len(store.audit_events) == events


@pytest.mark.parametrize("body", [{}, {"Operations": []}, {"Operations": ["active"]}, {"Operations": {"op": "add"}}])
def test_a_patch_without_operations_is_refused(body: dict) -> None:
    refused(send("PATCH", f"/Users/{PERSON}", body), 400, "invalidSyntax")


def test_an_address_somebody_else_has_is_refused(store: SeedStore) -> None:
    taken = store.users["user-admin"].email

    refused(patch({"op": "replace", "path": "userName", "value": taken}), 409, "uniqueness")
    refused(send("POST", "/Users", {"userName": taken}), 409, "uniqueness")
    refused(send("PUT", f"/Users/{PERSON}", {"userName": taken}), 409, "uniqueness")


# --- Replacing somebody -----------------------------------------------------


def okta_replacement(store: SeedStore, **changes: object) -> dict:
    person = store.users[PERSON]
    body = {
        "schemas": [USER_SCHEMA],
        "id": PERSON,
        "userName": person.email,
        "externalId": person.entra_object_id,
        "name": {"givenName": "Jane", "familyName": "Smith"},
        "displayName": person.display_name,
        "emails": [{"value": person.email, "primary": True, "type": "work"}],
        "active": True,
        "meta": {"resourceType": "User"},
    }
    return {key: value for key, value in (body | changes).items() if value != "omit"}


def test_a_replacement_that_does_not_name_groups_leaves_them(store: SeedStore) -> None:
    groups = list(store.users[PERSON].group_ids)
    assert groups

    response = send("PUT", f"/Users/{PERSON}", okta_replacement(store))

    assert response.status_code == 200, response.text
    assert store.users[PERSON].group_ids == groups
    assert send("PUT", f"/Users/{PERSON}", okta_replacement(store, groups=None)).status_code == 200
    assert store.users[PERSON].group_ids == groups


def test_a_replacement_that_names_groups_sets_them(store: SeedStore) -> None:
    other = next(
        group.id
        for group in store.groups.values()
        if group.tenant_id == "tenant-example" and group.id not in store.users[PERSON].group_ids
    )

    named = [{"value": other, "display": "Other", "$ref": None}]
    send("PUT", f"/Users/{PERSON}", okta_replacement(store, groups=named))
    assert store.users[PERSON].group_ids == [other]

    send("PUT", f"/Users/{PERSON}", okta_replacement(store, groups=[]))
    assert store.users[PERSON].group_ids == []


def test_a_replacement_that_does_not_say_active_never_turns_somebody_back_on(store: SeedStore) -> None:
    patch({"op": "replace", "value": {"active": False}})

    response = send("PUT", f"/Users/{PERSON}", okta_replacement(store, active="omit"))

    assert response.json()["active"] is False
    assert store.users[PERSON].active is False


def test_a_replacement_only_signs_somebody_out_for_a_reason(store: SeedStore) -> None:
    before = store.session_issued_before_ms.get(PERSON, 0)

    send("PUT", f"/Users/{PERSON}", okta_replacement(store, groups=[], displayName="Jane S. Smith"))
    assert store.users[PERSON].display_name == "Jane S. Smith"
    assert store.session_issued_before_ms.get(PERSON, 0) == before

    send("PUT", f"/Users/{PERSON}", okta_replacement(store, userName="jane.new@example.com"))
    renamed = store.session_issued_before_ms[PERSON]
    assert renamed > before

    send("PUT", f"/Users/{PERSON}", okta_replacement(store, active="False"))
    assert store.users[PERSON].active is False
    assert store.session_issued_before_ms[PERSON] > renamed


def test_a_replacement_without_any_name_keeps_the_one_on_record(store: SeedStore) -> None:
    name = store.users[PERSON].display_name

    send("PUT", f"/Users/{PERSON}", okta_replacement(store, name="omit", displayName="omit"))

    assert store.users[PERSON].display_name == name


@pytest.mark.parametrize(
    "body",
    [
        {"active": True},
        {"userName": "  "},
        {"userName": "someone@example.com", "active": None},
        {"userName": "someone@example.com", "active": "perhaps"},
        {"userName": {"password": "not-a-real-password"}},
    ],
)
@pytest.mark.parametrize(("method", "path"), [("POST", "/Users"), ("PUT", f"/Users/{PERSON}")])
def test_a_body_that_cannot_be_read_is_refused(method: str, path: str, body: dict) -> None:
    detail = refused(send(method, path, body), 400, "invalidValue")

    assert "not-a-real-password" not in detail


def test_text_that_is_not_json_is_refused() -> None:
    response = client.post("/scim/v2/Users", content="{not json", headers=SCIM)

    refused(response, 400, "invalidSyntax")


# --- Finding somebody -------------------------------------------------------


@pytest.mark.parametrize(
    "text",
    [
        'userName eq "{email}"',
        'username EQ "{upper}"',
        f'{USER_SCHEMA}:userName eq "{{email}}"',
        'externalId eq "11111111-aaaa-bbbb-cccc-000000000001"',
        'id eq "user-jane"',
    ],
)
def test_one_person_is_found(store: SeedStore, text: str) -> None:
    email = store.users[PERSON].email

    found = search({"filter": text.format(email=email, upper=email.upper())})

    assert (found["totalResults"], found["itemsPerPage"], found["startIndex"]) == (1, 1, 1)
    assert found["Resources"][0]["id"] == PERSON


def test_nobody_is_found_when_nobody_matches(store: SeedStore) -> None:
    for text in ('userName eq "nobody@example.com"', 'externalId eq "none"', 'externalId eq ""',
                 f'userName eq "{store.users["user-owner"].email}"'):
        found = search({"filter": text})
        assert (found["totalResults"], found["Resources"]) == (0, []), text


def test_somebody_turned_off_can_still_be_found(store: SeedStore) -> None:
    patch({"op": "replace", "value": {"active": False}})

    found = search({"filter": f'userName eq "{store.users[PERSON].email}"'})

    assert [person["active"] for person in found["Resources"]] == [False]


@pytest.mark.parametrize(
    "text",
    [
        "",
        "userName",
        'userName co "jane"',
        "userName eq jane",
        'userName eq "jane" and active eq true',
        'emails[type eq "work"].value eq "jane@example.com"',
        'password eq "guess"',
        'userName eq "jane\\"',
    ],
)
@pytest.mark.parametrize("kind", ["Users", "Groups"])
def test_a_filter_that_is_not_supported_is_refused(kind: str, text: str) -> None:
    response = client.get(f"/scim/v2/{kind}", params={"filter": text}, headers=SCIM)

    refused(response, 400, "invalidFilter")


def test_a_group_is_found_by_its_name(store: SeedStore) -> None:
    group = store.groups["group-litigation"]

    found = search({"filter": f'displayName eq "{group.name}"', "excludedAttributes": "members"}, "Groups")

    assert [item["id"] for item in found["Resources"]] == [group.id]


@pytest.mark.parametrize("kind", ["Users", "Groups"])
def test_pages_cover_everybody_once(kind: str) -> None:
    everybody = [item["id"] for item in search({}, kind)["Resources"]]
    assert len(everybody) >= 3

    walked: list[str] = []
    while len(walked) < len(everybody):
        page = search({"startIndex": len(walked) + 1, "count": 2}, kind)
        assert page["totalResults"] == len(everybody)
        assert page["startIndex"] == len(walked) + 1
        assert page["itemsPerPage"] == len(page["Resources"]) > 0
        walked += [item["id"] for item in page["Resources"]]

    assert walked == everybody


@pytest.mark.parametrize(
    ("query", "start", "size"),
    [
        ({"startIndex": 0, "count": 1}, 1, 1),
        ({"startIndex": -5, "count": 1}, 1, 1),
        ({"count": 0}, 1, 0),
        ({"count": -1}, 1, 0),
        ({"startIndex": 5000}, 5000, 0),
    ],
)
def test_the_edges_of_paging(query: dict, start: int, size: int) -> None:
    page = search(query)

    assert (page["startIndex"], page["itemsPerPage"], len(page["Resources"])) == (start, size, size)
    assert page["totalResults"] == search({})["totalResults"]


def test_a_page_that_is_not_a_number_is_refused() -> None:
    refused(client.get("/scim/v2/Users?count=many", headers=SCIM), 400, "invalidValue")


def test_one_person_can_be_read(store: SeedStore) -> None:
    response = send("GET", f"/Users/{PERSON}")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/scim+json")
    assert (response.json()["id"], response.json()["userName"]) == (PERSON, store.users[PERSON].email)


def test_people_outside_the_workspace_are_unknown(store: SeedStore) -> None:
    store.users[PERSON].tenant_id = "tenant-elsewhere"

    for user_id in (PERSON, "user-owner", "nobody"):
        refused(send("GET", f"/Users/{user_id}"), 404, None)
    assert PERSON not in {item["id"] for item in search({})["Resources"]}


def test_a_wrong_token_is_refused_in_the_same_form() -> None:
    response = client.get("/scim/v2/Users", headers={"Authorization": "Bearer wrong"})

    refused(response, 401, None)


def test_a_new_person_gets_the_name_the_directory_shows(store: SeedStore) -> None:
    created = send(
        "POST",
        "/Users",
        {
            "schemas": [USER_SCHEMA, ENTERPRISE_SCHEMA],
            "externalId": "entra-new",
            "userName": "New.Person@example.com",
            "active": "True",
            "displayName": "Person, New",
            "name": {"formatted": "New Person", "givenName": "New", "familyName": "Person"},
            "groups": [],
            "roles": [],
        },
    )

    assert created.status_code == 201, created.text
    person = store.users[created.json()["id"]]
    assert (person.email, person.display_name, person.active) == ("new.person@example.com", "Person, New", True)
