"""A page of the administrators' audit trail is the newest events the viewer may see.

Events about another administrator's Only me connection, prompt, or skill are
hidden. Hidden events must not shorten the page: an administrator who asks for
the newest N events gets N as long as that many visible ones exist nearby.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.repositories.deps import get_store
from app.routes.admin import AUDIT_LOOK_BACK_PAGES

client = TestClient(app)

ADMIN_A = "user-admin"
ADMIN_B = "user-drew"
OWNER = "user-owner"

CONNECTIONS = "/api/admin/tool-configs"
PROMPTS = "/api/admin/prompt-templates"
SKILLS = "/api/admin/skill-files"
BODIES: dict[str, dict[str, object]] = {
    CONNECTIONS: {"name": "Notes", "tool_type": "mcp", "settings": {"transport": "http"}},
    PROMPTS: {"name": "Hearing notes", "content": "Summarize {{topic}} for me."},
    SKILLS: {"name": "Drafting habits", "content": "# Write in short sentences"},
}
KINDS = pytest.mark.parametrize("path", [CONNECTIONS, PROMPTS, SKILLS], ids=["connection", "prompt", "skill"])


@pytest.fixture(autouse=True)
def reset_store() -> None:
    get_store.cache_clear()
    yield
    get_store.cache_clear()


def headers(user_id: str) -> dict[str, str]:
    return {"x-aperture-user": user_id}


def _create(path: str, *, only_me: bool, name: str) -> str:
    response = client.post(
        path, headers=headers(ADMIN_A), json={**BODIES[path], "name": name, "only_me": only_me}
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _busy_only_me_item(path: str, edits: int) -> str:
    """Administrator A makes an Only me item and then edits it ``edits`` times."""
    item_id = _create(path, only_me=True, name="Private")
    for number in range(edits):
        renamed = client.patch(
            f"{path}/{item_id}", headers=headers(ADMIN_A), json={"name": f"Private {number}"}
        )
        assert renamed.status_code == 200, renamed.text
    return item_id


def _page(user_id: str, limit: int) -> list[dict]:
    response = client.get(f"/api/admin/audit-events?limit={limit}", headers=headers(user_id))
    assert response.status_code == 200, response.text
    return response.json()


def _targets(user_id: str, limit: int) -> list[str]:
    return [event["target"] for event in _page(user_id, limit)]


@KINDS
def test_hidden_events_do_not_shorten_another_admins_page(path: str) -> None:
    shared = [_create(path, only_me=False, name=f"Shared {number}") for number in range(3)]
    private = _busy_only_me_item(path, edits=5)

    assert _targets(ADMIN_B, 3) == shared[::-1]
    # The owner of the Only me item still gets the newest events, all about it.
    assert _targets(ADMIN_A, 3) == [private] * 3


def test_a_short_trail_gives_a_short_page() -> None:
    shared = [_create(CONNECTIONS, only_me=False, name=f"Shared {number}") for number in range(2)]
    private = _busy_only_me_item(CONNECTIONS, edits=12)

    assert _targets(ADMIN_B, 5) == shared[::-1]
    assert _targets(ADMIN_A, 5) == [private] * 5


def test_a_hidden_event_is_never_returned_at_any_page_size() -> None:
    _create(CONNECTIONS, only_me=False, name="Shared")
    private = _busy_only_me_item(CONNECTIONS, edits=4)
    for limit in (1, 2, 3, 6, 200):
        assert private not in _targets(ADMIN_B, limit)


def test_the_look_back_stops_at_a_fixed_multiple_of_the_page_size() -> None:
    shared = _create(CONNECTIONS, only_me=False, name="Shared")
    # The Only me item's creation and its edits fill the whole look-back for a
    # page of one, and stop one event short of filling it for a page of two.
    _busy_only_me_item(CONNECTIONS, edits=AUDIT_LOOK_BACK_PAGES - 1)

    assert _targets(ADMIN_B, 1) == []
    assert _targets(ADMIN_B, 2)[0] == shared


@pytest.mark.parametrize("limit", [1, 3, 7, 200])
def test_a_platform_owner_gets_the_same_page_as_before(limit: int) -> None:
    _create(CONNECTIONS, only_me=False, name="Shared")
    _busy_only_me_item(CONNECTIONS, edits=6)
    expected = [event.id for event in get_store().tenant_audit_events_newest_first(None, limit)]

    assert [event["id"] for event in _page(OWNER, limit)] == expected
    assert len(expected) == min(limit, 8)


def test_a_longer_look_back_still_stays_inside_the_viewers_workspace() -> None:
    store = get_store()
    outsider = store.users[ADMIN_B].model_copy(update={"id": "user-outsider", "tenant_id": "tenant-other"})
    shared = _create(CONNECTIONS, only_me=False, name="Shared")
    for number in range(4):
        store.record_audit(outsider, "admin.tool_config_created", f"tool-elsewhere-{number}", {})
        store.record_audit(store.users[OWNER], "admin.tool_config_created", f"tool-owner-{number}", {})
    _busy_only_me_item(CONNECTIONS, edits=3)

    assert _targets(ADMIN_B, 1) == [shared]
    assert not [target for target in _targets(ADMIN_B, 1000) if target.startswith(("tool-elsewhere", "tool-owner"))]


def _reads_for_page(monkeypatch: pytest.MonkeyPatch, user_id: str, limit: int) -> int:
    store = get_store()
    read = store.tenant_audit_events_newest_first
    offsets: list[int] = []

    def counted(tenant_id: str | None, limit: int | None = None, offset: int = 0):
        offsets.append(offset)
        return read(tenant_id, limit, offset)

    monkeypatch.setattr(store, "tenant_audit_events_newest_first", counted)
    _page(user_id, limit)
    return len(offsets)


def test_the_trail_is_read_further_back_only_while_the_page_is_short(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for number in range(3):
        _create(CONNECTIONS, only_me=False, name=f"Shared {number}")
    _busy_only_me_item(CONNECTIONS, edits=5)

    # Nothing is hidden from the owner of the item or a platform owner: one read.
    assert _reads_for_page(monkeypatch, ADMIN_A, 3) == 1
    assert _reads_for_page(monkeypatch, OWNER, 3) == 1
    # Six hidden events sit in front of the other administrator's three.
    assert _reads_for_page(monkeypatch, ADMIN_B, 3) == 3
    # A trail that runs out ends the reading.
    assert _reads_for_page(monkeypatch, ADMIN_B, 4) == 3
