"""Removing a person, or a whole workspace, never destroys chats on legal hold."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models.schemas import (
    ChatAttachment,
    ChatMessage,
    ChatThread,
    RetentionHold,
    Role,
    TenantCreate,
    User,
)
from app.repositories.deps import get_store
from app.repositories.legal_holds import LegalHoldError
from app.repositories.seed import SeedStore

client = TestClient(app)
TENANT = "tenant-example"
CUSTODIAN = "user-jane"
NOW = datetime(2026, 12, 21, tzinfo=UTC)


@pytest.fixture(autouse=True)
def store():
    get_store.cache_clear()
    yield get_store()
    get_store.cache_clear()


def headers(user_id: str) -> dict[str, str]:
    return {"x-aperture-user": user_id}


def save_chat(
    store: SeedStore,
    thread_id: str,
    owner_user_id: str = CUSTODIAN,
    attachment_id: str | None = None,
    tenant_id: str = TENANT,
) -> None:
    attachments = (
        [ChatAttachment(id=attachment_id, name="evidence.pdf", size="1 KB", kind="PDF")]
        if attachment_id
        else None
    )
    store.chat_threads[thread_id] = ChatThread(
        id=thread_id,
        tenant_id=tenant_id,
        owner_user_id=owner_user_id,
        title="Synthetic chat",
        model_id="gpt-4o",
        group_id="group-litigation",
        pinned=False,
        updated_at="Just now",
        messages=[
            ChatMessage(
                id=f"{thread_id}-m1",
                role="user",
                content="Synthetic evidence",
                createdAt="10:00 AM",
                attachments=attachments,
            )
        ],
    )


def hold(store: SeedStore, *thread_ids: str, name: str = "Smith v Jones", tenant_id: str = TENANT) -> str:
    created, _held = store.application_state_repository.create_retention_hold(
        RetentionHold(
            id=f"hold-{name}",
            tenant_id=tenant_id,
            name=name,
            created_by="user-admin",
            created_at=NOW,
        ),
        thread_ids,
    )
    return created.id


def test_deleting_a_person_with_a_held_chat_is_refused_and_changes_nothing(store: SeedStore) -> None:
    save_chat(store, "thread-held")
    save_chat(store, "thread-free")
    hold_id = hold(store, "thread-held")
    cutoffs_before = dict(store.session_issued_before_ms.items())

    response = client.delete(f"/api/admin/users/{CUSTODIAN}", headers=headers("user-admin"))

    assert response.status_code == 409
    assert "Smith v Jones" in response.json()["detail"]
    assert "Deactivate" in response.json()["detail"]
    assert CUSTODIAN in store.users
    assert {"thread-held", "thread-free"} <= set(store.chat_threads)
    assert store.application_state_repository.retention_hold_thread_ids(hold_id) == ["thread-held"]
    # A refused deletion must not sign the person out either.
    assert dict(store.session_issued_before_ms.items()) == cutoffs_before


def test_the_person_can_be_deleted_once_every_hold_is_released(store: SeedStore) -> None:
    save_chat(store, "thread-held")
    first, second = hold(store, "thread-held", name="First"), hold(store, "thread-held", name="Second")
    release = store.application_state_repository.release_retention_hold

    release(first, released_at=NOW, released_by="user-admin")
    still_held = client.delete(f"/api/admin/users/{CUSTODIAN}", headers=headers("user-admin"))
    release(second, released_at=NOW, released_by="user-admin")
    deleted = client.delete(f"/api/admin/users/{CUSTODIAN}", headers=headers("user-admin"))

    assert still_held.status_code == 409
    assert "Second" in still_held.json()["detail"] and "First" not in still_held.json()["detail"]
    assert deleted.status_code == 200
    assert "thread-held" not in store.chat_threads


def test_a_held_chat_keeps_the_file_a_colleague_uploaded_to_it(store: SeedStore) -> None:
    store.save_chat_attachment(
        ChatAttachment(
            id="upload-evidence",
            tenant_id=TENANT,
            owner_user_id=CUSTODIAN,
            name="evidence.pdf",
            size="1 KB",
            kind="PDF",
        )
    )
    save_chat(store, "thread-colleague", owner_user_id="user-casey", attachment_id="upload-evidence")
    hold(store, "thread-colleague")

    response = client.delete(f"/api/admin/users/{CUSTODIAN}", headers=headers("user-admin"))

    assert response.status_code == 409
    assert "upload-evidence" in store.chat_attachments


def test_a_hold_placed_after_the_first_check_still_stops_the_purge(store: SeedStore) -> None:
    save_chat(store, "thread-held")
    hold(store, "thread-held")

    with pytest.raises(LegalHoldError):
        store.application_state_repository.purge_a5_user(CUSTODIAN, TENANT, 1_000)

    assert "thread-held" in store.chat_threads


def test_someone_elses_hold_does_not_block_a_deletion(store: SeedStore) -> None:
    save_chat(store, "thread-mine")
    save_chat(store, "thread-other", owner_user_id="user-casey")
    hold(store, "thread-other")

    response = client.delete(f"/api/admin/users/{CUSTODIAN}", headers=headers("user-admin"))

    assert response.status_code == 200
    assert "thread-other" in store.chat_threads


def test_declining_an_access_request_respects_a_hold(store: SeedStore) -> None:
    person = User(
        id="user-request-held",
        tenant_id=TENANT,
        email="held@example.test",
        display_name="Held Person",
        role=Role.USER,
        active=False,
        access_request_status="pending",
    )
    store.users[person.id] = person
    save_chat(store, "thread-request", owner_user_id=person.id)
    hold(store, "thread-request")

    response = client.delete(f"/api/admin/access-requests/{person.id}", headers=headers("user-admin"))

    assert response.status_code == 409
    assert person.id in store.users


def test_removing_a_workspace_with_a_held_chat_is_refused_and_changes_nothing(store: SeedStore) -> None:
    owner = store.users["user-owner"]
    second = store.create_tenant(TenantCreate(name="Second Firm", slug="second-firm"), owner)
    person = User(
        id="user-second",
        tenant_id=second.id,
        email="person@second.test",
        display_name="Second Person",
        role=Role.USER,
    )
    store.users[person.id] = person
    save_chat(store, "thread-second", owner_user_id=person.id, tenant_id=second.id)
    hold_id = hold(store, "thread-second", name="Second matter", tenant_id=second.id)

    refused = client.delete(f"/api/platform/tenants/{second.id}", headers=headers("user-owner"))

    assert refused.status_code == 409
    assert "Second matter" in refused.json()["detail"]
    assert second.id in store.tenants and person.id in store.users
    assert "thread-second" in store.chat_threads

    store.application_state_repository.release_retention_hold(
        hold_id, released_at=NOW, released_by="user-owner"
    )
    allowed = client.delete(f"/api/platform/tenants/{second.id}", headers=headers("user-owner"))
    assert allowed.status_code == 200
    assert "thread-second" not in store.chat_threads


@pytest.mark.parametrize(
    ("names", "sentence"),
    [
        (["Smith"], '"Smith"'),
        (["Smith", "Jones"], '"Smith" and "Jones"'),
        (["Smith", "Jones", "Reed"], '"Smith", "Jones" and "Reed"'),
        (["Smith", "Jones", "Reed", "Fox", "Lane"], '"Smith", "Jones", "Reed" and 2 more'),
    ],
)
def test_the_holds_are_named_as_a_sentence_and_never_as_an_endless_list(
    names: list[str], sentence: str
) -> None:
    assert LegalHoldError(names).named == sentence
