"""One chat open in several pages: what each save may change, and what it may not.

A person's chats are open in more than one tab, browser, and app version at
once. These tests save through the API the way those pages do. Synthetic data
only.
"""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.repositories.deps import get_store

client = TestClient(app)
JANE = {"x-aperture-user": "user-jane"}
OWNER = {"x-aperture-user": "user-owner"}
CHAT = "/api/chat/threads/thread-shared"


@pytest.fixture(autouse=True)
def reset_store() -> Any:
    get_store.cache_clear()
    yield
    get_store.cache_clear()


def _message(message_id: str, content: str = "", role: str = "user") -> dict[str, Any]:
    return {"id": message_id, "role": role, "content": content or message_id, "createdAt": "9:00 AM", "status": "ok"}


def _body(*messages: dict[str, Any], **extra: Any) -> dict[str, Any]:
    return {
        "tenant_id": "tenant-example",
        "title": "Lease question",
        "model_id": "gpt-4o-mini",
        "group_id": "group-litigation",
        "messages": list(messages),
        **extra,
    }


def _save(*messages: dict[str, Any], **extra: Any) -> dict[str, Any]:
    response = client.put(CHAT, json=_body(*messages, **extra), headers=JANE)
    assert response.status_code == 200, response.text
    return response.json()


def _stored() -> dict[str, str]:
    return {message.id: message.content for message in get_store().chat_threads["thread-shared"].messages}


def _hold(*thread_ids: str) -> None:
    response = client.post(
        "/api/admin/retention/holds",
        headers=OWNER,
        params={"tenant_id": "tenant-example"},
        json={"name": "Synthetic hold", "thread_ids": list(thread_ids)},
    )
    assert response.status_code == 200, response.text


Q1, A1, Q2, A2 = _message("q1"), _message("a1", role="assistant"), _message("q2"), _message("a2", role="assistant")


# --- Saves from more than one page ------------------------------------------------


def test_a_stale_page_adds_its_message_and_learns_the_ones_it_missed() -> None:
    _save(Q1, A1)
    _save(Q1, A1, Q2, A2, changes={"messages": {"q2": "added", "a2": "added"}})

    saved = _save(Q1, A1, _message("q3"), changes={"messages": {"q3": "added"}})

    assert [message["id"] for message in saved["messages"]] == ["q1", "a1", "q2", "a2", "q3"]


def test_a_page_opened_before_the_update_deletes_nothing() -> None:
    _save(Q1, A1, Q2, A2)
    _save(Q1, A1, pinned=True)
    assert list(_stored()) == ["q1", "a1", "q2", "a2"]
    assert get_store().chat_threads["thread-shared"].pinned is True


def test_an_edit_still_replaces_the_messages_after_it() -> None:
    _save(Q1, A1, Q2, A2)
    changes = {"messages": {"q2": "removed", "a2": "removed", "q2b": "added"}}
    _save(Q1, A1, _message("q2b"), changes=changes)
    assert list(_stored()) == ["q1", "a1", "q2b"]


def test_sending_a_message_does_not_undo_a_pin_or_title_set_elsewhere() -> None:
    _save(Q1, A1)
    client.patch(CHAT, json={"pinned": True, "folder_id": "folder-1"}, headers=JANE)
    client.patch(f"{CHAT}/title", json={"title": "Named elsewhere"}, headers=JANE)

    saved = _save(Q1, A1, Q2, changes={"messages": {"q2": "added"}, "details": ["model_id"]})

    assert (saved["pinned"], saved["folder_id"], saved["title"]) == (True, "folder-1", "Named elsewhere")


# --- Changes that leave the messages alone -----------------------------------------


def test_a_detail_changes_without_the_messages_being_sent() -> None:
    _save(Q1, A1, Q2, A2)
    response = client.patch(CHAT, json={"archived": True}, headers=JANE)
    assert response.status_code == 200
    assert (response.json()["archived"], response.json()["pinned"]) == (True, False)
    assert list(_stored()) == ["q1", "a1", "q2", "a2"]
    assert get_store().audit_events[-1].metadata["changed"] == ["archived"]


def test_another_person_cannot_read_or_change_the_chat() -> None:
    _save(Q1)
    for other in ("user-casey", "user-owner"):
        headers = {"x-aperture-user": other}
        assert client.get(CHAT, headers=headers).status_code == 404
        assert client.patch(CHAT, json={"pinned": True}, headers=headers).status_code == 403
    assert client.get(CHAT, headers=JANE).json()["messages"][0]["content"] == "q1"
    assert client.get("/api/chat/threads/thread-unknown", headers=JANE).status_code == 404


def test_a_chat_cannot_be_moved_to_a_model_the_person_may_not_use() -> None:
    _save(Q1)
    assert client.patch(CHAT, json={"model_id": "no-such-model"}, headers=JANE).status_code in (403, 404)
    assert get_store().chat_threads["thread-shared"].model_id == "gpt-4o-mini"


# --- The agent chosen for a chat ----------------------------------------------------


def _agent(agent_id: str) -> str:
    store = get_store()
    base = store.models["gpt-4o-mini"]
    store.models[agent_id] = base.model_copy(
        update={
            "id": agent_id,
            "name": "Research agent",
            "is_custom": True,
            "agentic_companion": True,
            "base_model_id": base.id,
            "created_by": "user-jane",
            "platform_enabled": False,
            "tenant_id": "tenant-example",
        }
    )
    return agent_id


def test_the_agent_belongs_to_the_chat_and_older_pages_do_not_erase_it() -> None:
    agent = _agent("agent-research")
    assert _save(Q1)["agent_id"] is None
    assert client.patch(CHAT, json={"agent_id": agent}, headers=JANE).json()["agent_id"] == agent
    # A page from before chats kept their agent does not know the field.
    assert _save(Q1, A1)["agent_id"] == agent
    assert client.get("/api/chat/sessions", headers=JANE).json()[0]["agent_id"] == agent
    assert client.patch(CHAT, json={"agent_id": None}, headers=JANE).json()["agent_id"] is None


def test_an_agent_the_person_cannot_use_is_refused_but_never_costs_a_message() -> None:
    assert client.patch(CHAT, json={"agent_id": "agent-gone"}, headers=JANE).status_code == 404
    saved = _save(Q1, agent_id="agent-gone")
    assert (saved["agent_id"], len(saved["messages"])) == (None, 1)
    assert client.patch(CHAT, json={"agent_id": "agent-gone"}, headers=JANE).status_code == 404


# --- Deleted chats --------------------------------------------------------------------


def test_a_deleted_chat_cannot_be_saved_back_by_another_browser() -> None:
    _save(Q1, A1)
    assert client.delete(CHAT, headers=JANE).status_code == 200
    again = client.put(CHAT, json=_body(Q1, A1, Q2), headers=JANE)
    assert (again.status_code, again.json()["detail"]) == (410, "This chat was deleted. Start a new chat.")
    assert client.patch(CHAT, json={"pinned": True}, headers=JANE).status_code == 410
    assert "thread-shared" not in get_store().chat_threads
    # Deleting what is already gone still says so, as pages in use expect.
    assert client.delete(CHAT, headers=JANE).status_code == 404


# --- Legal hold --------------------------------------------------------------------------


def test_a_held_chat_keeps_what_an_edit_would_replace() -> None:
    _save(Q1, A1, Q2, A2)
    _hold("thread-shared")
    changes = {"messages": {"q1": "removed", "a1": "removed", "q2": "removed", "a2": "removed", "q-new": "added"}}

    saved = _save(_message("q-new"), changes=changes)

    assert saved["kept_for_hold"] is True
    assert list(_stored()) == ["q1", "a1", "q2", "a2", "q-new"]
    assert _save(Q1, A1, Q2, A2, _message("q-new"), _message("a-new", role="assistant"),
                 changes={"messages": {"a-new": "added"}})["kept_for_hold"] is False


def test_a_held_chat_keeps_its_text_whoever_saves() -> None:
    _save(Q1, A1)
    _hold("thread-shared")
    store = get_store()
    chat = store.chat_threads["thread-shared"]
    rewritten = chat.messages[0].model_copy(update={"content": "rewritten"})

    # Straight to the store, as an automation or a finished run saves.
    store.save_chat_thread(chat.model_copy(update={"messages": [rewritten]}))
    assert _stored() == {"q1": "q1", "a1": "a1"}
    # And from a page opened before the update.
    assert _save(_message("q1", "rewritten"))["kept_for_hold"] is True
    assert _stored() == {"q1": "q1", "a1": "a1"}


# --- Folders --------------------------------------------------------------------------------


def _folder(folder_id: str, headers: dict[str, str] = JANE, **extra: Any) -> Any:
    body = {"id": folder_id, "name": folder_id.title(), **extra}
    return client.put("/api/chat/folders", json=body, headers=headers)


def test_a_folder_inside_another_is_the_same_in_every_browser() -> None:
    assert _folder("clients").status_code == 200
    assert _folder("smith", parent_id="clients").json()["parent_id"] == "clients"
    listed = {folder["id"]: folder["parent_id"] for folder in client.get("/api/chat/folders", headers=JANE).json()}
    assert listed == {"clients": None, "smith": "clients"}
    # A page from before folders had parents renames one without moving it.
    assert _folder("smith", name="Smith v Jones").json()["parent_id"] == "clients"
    assert _folder("smith", parent_id=None).json()["parent_id"] is None


def test_a_folder_never_sits_inside_itself_or_in_someone_elses() -> None:
    _folder("clients")
    _folder("smith", parent_id="clients")
    assert _folder("clients", parent_id="smith").status_code == 400
    assert _folder("clients", parent_id="clients").status_code == 400

    casey = {"x-aperture-user": "user-casey"}
    # Someone else's folder and one that does not exist read the same.
    foreign, missing = _folder("mine", casey, parent_id="clients"), _folder("mine", casey, parent_id="nowhere")
    assert (foreign.status_code, foreign.json()) == (missing.status_code, missing.json()) == (404, missing.json())
    assert _folder("clients", casey).status_code == 403
    assert client.delete("/api/chat/folders/clients", headers=casey).status_code == 403
    assert client.get("/api/chat/folders", headers=casey).json() == []


def test_a_platform_owners_folder_stays_in_the_organization_it_was_made_in() -> None:
    assert _folder("owner-folder", OWNER, tenant_id="tenant-example").status_code == 200
    moved = _folder("owner-folder", OWNER, tenant_id="tenant-other", name="Renamed").json()
    assert (moved["tenant_id"], moved["name"]) == ("tenant-example", "Renamed")
