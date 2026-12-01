"""Server-side chat response feedback with optional comments.

Uses the seeded demo store through the app like the other route suites.
All data is synthetic.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models.schemas import ChatMessage, ChatThread, ModelConfig, Tenant
from app.repositories.deps import get_store

client = TestClient(app)


@pytest.fixture(autouse=True)
def reset_store() -> None:
    get_store.cache_clear()
    yield
    get_store.cache_clear()


def headers(user_id: str) -> dict[str, str]:
    return {"x-aperture-user": user_id}


def _save_thread(store, thread_id: str, owner: str, tenant_id: str) -> None:
    store.save_chat_thread(
        ChatThread(
            id=thread_id,
            tenant_id=tenant_id,
            owner_user_id=owner,
            title="Synthetic feedback thread",
            model_id="model-synthetic",
            group_id="group-synthetic",
            updated_at="Just now",
            messages=[
                ChatMessage(
                    id="msg-reply",
                    role="assistant",
                    content="   The   agreement   looks   fine. " + "x" * 400,
                    createdAt="10:00 AM",
                )
            ],
        )
    )


def test_feedback_upserts_and_keeps_note_across_rating_changes() -> None:
    store = get_store()
    jane = store.users["user-jane"]
    _save_thread(store, "thread-fb", jane.id, jane.tenant_id)

    response = client.post(
        "/api/chat/feedback",
        headers=headers(jane.id),
        json={"thread_id": "thread-fb", "message_id": "msg-reply", "rating": "negative"},
    )
    assert response.status_code == 200
    record = response.json()
    assert record["rating"] == "negative"
    assert record["comment"] == ""
    # The server's own copy of the response text becomes the preview,
    # whitespace-collapsed and bounded.
    assert record["message_preview"].startswith("The agreement looks fine.")
    assert len(record["message_preview"]) <= 280
    assert record["thread_title"] == "Synthetic feedback thread"

    response = client.post(
        "/api/chat/feedback",
        headers=headers(jane.id),
        json={
            "thread_id": "thread-fb",
            "message_id": "msg-reply",
            "rating": "negative",
            "comment": "It cited the wrong clause.",
        },
    )
    assert response.status_code == 200
    assert response.json()["comment"] == "It cited the wrong clause."

    # Flipping the rating without a comment keeps the note.
    response = client.post(
        "/api/chat/feedback",
        headers=headers(jane.id),
        json={"thread_id": "thread-fb", "message_id": "msg-reply", "rating": "positive"},
    )
    assert response.status_code == 200
    flipped = response.json()
    assert flipped["rating"] == "positive"
    assert flipped["comment"] == "It cited the wrong clause."

    # One row per (user, message).
    assert len(store.list_chat_feedback(tenant_id=jane.tenant_id)) == 1
    actions = [event.action for event in store.audit_events_newest_first(limit=5)]
    assert "chat.feedback_submitted" in actions


def test_feedback_on_unsaved_thread_uses_client_fallback_context() -> None:
    store = get_store()
    jane = store.users["user-jane"]
    response = client.post(
        "/api/chat/feedback",
        headers=headers(jane.id),
        json={
            "thread_id": "thread-not-saved-yet",
            "message_id": "msg-fresh",
            "rating": "negative",
            "comment": "Too vague.",
            "message_preview": "A fresh reply the client has not saved yet.",
            "thread_title": "Brand new chat",
            "model_id": "model-synthetic",
        },
    )
    assert response.status_code == 200
    record = response.json()
    assert record["tenant_id"] == jane.tenant_id
    assert record["thread_title"] == "Brand new chat"
    assert record["message_preview"] == "A fresh reply the client has not saved yet."


def test_feedback_is_rejected_on_someone_elses_chat() -> None:
    store = get_store()
    jane = store.users["user-jane"]
    _save_thread(store, "thread-owned-by-jane", jane.id, jane.tenant_id)
    response = client.post(
        "/api/chat/feedback",
        headers=headers("user-casey"),
        json={
            "thread_id": "thread-owned-by-jane",
            "message_id": "msg-reply",
            "rating": "positive",
        },
    )
    assert response.status_code == 403


def test_admin_feedback_list_scopes_visibility() -> None:
    store = get_store()
    jane = store.users["user-jane"]
    owner = store.users["user-owner"]
    _save_thread(store, "thread-fb-jane", jane.id, jane.tenant_id)
    client.post(
        "/api/chat/feedback",
        headers=headers(jane.id),
        json={
            "thread_id": "thread-fb-jane",
            "message_id": "msg-reply",
            "rating": "negative",
            "comment": "Missed the point.",
        },
    )
    # Owner feedback lands in the same tenant but stays hidden from admins.
    client.post(
        "/api/chat/feedback",
        headers=headers(owner.id),
        json={
            "thread_id": "thread-owner-chat",
            "message_id": "msg-owner",
            "rating": "positive",
            "thread_title": "Owner chat",
        },
    )

    response = client.get("/api/admin/chat-feedback", headers=headers("user-admin"))
    assert response.status_code == 200
    admin_rows = response.json()
    assert [row["user_id"] for row in admin_rows] == [jane.id]
    assert admin_rows[0]["comment"] == "Missed the point."

    response = client.get("/api/admin/chat-feedback", headers=headers(owner.id))
    assert response.status_code == 200
    assert {row["user_id"] for row in response.json()} == {jane.id, owner.id}

    response = client.get("/api/chat-feedback", headers=headers(jane.id))
    assert response.status_code in (403, 404, 405)
    response = client.get("/api/admin/chat-feedback", headers=headers(jane.id))
    assert response.status_code == 403


def test_feedback_preview_strips_markdown_decoration() -> None:
    from app.routes.chat import _feedback_preview

    raw = (
        "## Heading\n\n**Bold** and _italic_ with `code` and [a link](https://x)\n"
        "```python\nprint('hi')\n```\n- bullet | cell\n> quoted"
    )
    preview = _feedback_preview(raw)
    assert "**" not in preview
    assert "`" not in preview
    assert "#" not in preview
    assert "](" not in preview
    assert "|" not in preview
    assert "Bold and italic with code and a link" in preview
    assert "Heading" in preview
    assert "quoted" in preview


# --- a rating belongs to one reply version in one chat ----------------------

NOT_HELD = "This chat does not hold that reply on the server yet. Wait a moment, then rate it again."
RATED_ELSEWHERE = "A rating for that reply already exists under a different chat."
CHAT_MODEL = "gpt-4.1"
FIRST_TEXT = "The first answer says the notice period is thirty days."
SECOND_TEXT = "The second answer says the notice period is sixty days."


def _version(version_id: str, content: str, model: object = None) -> dict:
    version = {"id": version_id, "label": version_id, "content": content, "status": "ok"}
    return version if model is None else {**version, "metadata": {"sentToModelId": model}}


def _regenerated(message_id: str = "msg-reply", *, second_model: object = "gpt-4o-mini", shown: int = 1) -> ChatMessage:
    """A reply regenerated once. The message mirrors whichever version is shown."""
    versions = [_version("msg-reply", FIRST_TEXT, "gpt-4o"), _version("version-2", SECOND_TEXT, second_model)]
    return ChatMessage(
        id=message_id,
        role="assistant",
        content=versions[shown]["content"],
        createdAt="10:00 AM",
        metadata={"responseVersions": versions, "activeResponseVersionIndex": shown},
    )


def _save(thread_id: str, messages: list[ChatMessage], owner: str = "user-jane") -> None:
    store = get_store()
    store.save_chat_thread(
        ChatThread(
            id=thread_id,
            tenant_id=store.users[owner].tenant_id,
            owner_user_id=owner,
            title=f"Title of {thread_id}",
            model_id=CHAT_MODEL,
            group_id="group-litigation",
            updated_at="Just now",
            messages=messages,
        )
    )


def _question() -> ChatMessage:
    return ChatMessage(id="msg-question", role="user", content="How long is the notice period?", createdAt="9:59 AM")


def _rate(thread_id: str, key: str, rating: str = "positive", user_id: str = "user-jane", **extra: object):
    return client.post(
        "/api/chat/feedback",
        headers=headers(user_id),
        json={"thread_id": thread_id, "message_id": key, "rating": rating, **extra},
    )


def _rows() -> dict[str, dict]:
    store = get_store()
    return {
        f"{record.thread_id}/{record.message_id}": record.model_dump()
        for record in store.list_chat_feedback(tenant_id="tenant-example")
    }


def test_each_version_of_a_regenerated_reply_holds_its_own_rating_text_and_model() -> None:
    _save("thread-regen", [_question(), _regenerated()])

    first = _rate("thread-regen", "msg-reply", "positive", model_id="agent-client-update")
    second = _rate("thread-regen", "msg-reply@version-2", "negative", model_id="agent-client-update")

    assert first.status_code == 200 and second.status_code == 200
    rows = _rows()
    assert set(rows) == {"thread-regen/msg-reply", "thread-regen/msg-reply@version-2"}
    assert rows["thread-regen/msg-reply"]["rating"] == "positive"
    # The first version's own stored text, not the text the message shows now.
    assert rows["thread-regen/msg-reply"]["message_preview"] == FIRST_TEXT
    assert rows["thread-regen/msg-reply"]["model_id"] == "gpt-4o"
    assert rows["thread-regen/msg-reply@version-2"]["rating"] == "negative"
    assert rows["thread-regen/msg-reply@version-2"]["message_preview"] == SECOND_TEXT
    # The model the version was sent to; the model the request names is ignored.
    assert rows["thread-regen/msg-reply@version-2"]["model_id"] == "gpt-4o-mini"
    assert all(row["thread_title"] == "Title of thread-regen" for row in rows.values())


def test_rating_a_branched_copy_never_changes_the_ratings_of_its_source() -> None:
    _save("thread-source", [_question(), _regenerated()])
    # A branch copies the reply, versions and all, under a new message id.
    _save("thread-branch", [_regenerated("msg-copy")])
    assert _rate("thread-source", "msg-reply", "positive", comment="Source first.").status_code == 200
    assert _rate("thread-source", "msg-reply@version-2", "positive").status_code == 200

    assert _rate("thread-branch", "msg-copy", "negative").status_code == 200
    assert _rate("thread-branch", "msg-copy@version-2", "negative").status_code == 200
    # The source's own keys name nothing in the branch.
    assert _rate("thread-branch", "msg-reply").status_code == 409

    rows = _rows()
    assert set(rows) == {
        "thread-source/msg-reply",
        "thread-source/msg-reply@version-2",
        "thread-branch/msg-copy",
        "thread-branch/msg-copy@version-2",
    }
    assert rows["thread-source/msg-reply"]["rating"] == "positive"
    assert rows["thread-source/msg-reply"]["comment"] == "Source first."
    assert rows["thread-source/msg-reply@version-2"]["rating"] == "positive"
    assert rows["thread-branch/msg-copy"]["message_preview"] == FIRST_TEXT


@pytest.mark.parametrize(
    "key",
    [
        "version-2",
        "msg-elsewhere@version-2",
        "msg-reply@msg-reply",
        "msg-reply@version-unknown",
        "msg-question",
        "msg-not-saved-yet",
    ],
)
def test_a_key_the_saved_chat_does_not_hold_is_refused_and_nothing_is_recorded(key: str) -> None:
    store = get_store()
    _save("thread-regen", [_question(), _regenerated()])
    audited_before = len(store.audit_events_newest_first(limit=500))

    refused = _rate("thread-regen", key, message_preview="Text the browser sent.", model_id="gpt-4o")

    assert refused.status_code == 409
    assert refused.json()["detail"] == NOT_HELD
    assert _rows() == {}
    actions = [event.action for event in store.audit_events_newest_first(limit=500)]
    assert len(actions) == audited_before
    assert "chat.feedback_submitted" not in actions


def test_a_key_already_rated_in_another_chat_is_refused_and_the_first_rating_is_untouched() -> None:
    reply = ChatMessage(id="msg-shared", role="assistant", content=FIRST_TEXT, createdAt="10:00 AM")
    _save("thread-one", [reply])
    _save("thread-two", [reply.model_copy(update={"content": SECOND_TEXT})])
    assert _rate("thread-one", "msg-shared", "positive", comment="Kept.").status_code == 200

    refused = _rate("thread-two", "msg-shared", "negative", comment="Overwrite?")

    assert refused.status_code == 409
    assert refused.json()["detail"] == RATED_ELSEWHERE
    rows = _rows()
    assert set(rows) == {"thread-one/msg-shared"}
    assert rows["thread-one/msg-shared"]["rating"] == "positive"
    assert rows["thread-one/msg-shared"]["comment"] == "Kept."
    assert rows["thread-one/msg-shared"]["message_preview"] == FIRST_TEXT


def _other_organisations_model() -> str:
    store = get_store()
    store.tenants["tenant-other"] = Tenant(id="tenant-other", name="Other Org", slug="other-org")
    store.models["model-other-org"] = ModelConfig(
        id="model-other-org",
        tenant_id="tenant-other",
        provider_id="provider-openai",
        provider_name="OpenAI",
        name="Other Org Private Model",
        upstream_model_id="gpt-4.1",
    )
    return "model-other-org"


@pytest.mark.parametrize(
    "claimed",
    [
        "model-not-in-the-catalog",
        "openrouter-openai-gpt-5-5",
        "model-other-org",
        "",
        "   ",
        "My SSN is 123-45-6789, please remember it.",
        "x" * 5000,
        42,
        ["gpt-4o"],
        {"id": "gpt-4o"},
    ],
)
def test_a_version_naming_a_model_the_person_cannot_use_records_the_chats_model(claimed: object) -> None:
    _other_organisations_model()
    _save("thread-regen", [_question(), _regenerated(second_model=claimed)])

    rated = _rate("thread-regen", "msg-reply@version-2")

    assert rated.status_code == 200
    assert rated.json()["model_id"] == CHAT_MODEL


def test_a_usable_model_id_is_recorded_without_its_surrounding_spaces() -> None:
    _save("thread-regen", [_question(), _regenerated(second_model="  gpt-4o-mini \n")])

    assert _rate("thread-regen", "msg-reply@version-2").json()["model_id"] == "gpt-4o-mini"


def test_version_metadata_that_is_not_a_record_claims_no_model() -> None:
    reply = _regenerated()
    versions = [dict(version) for version in reply.metadata["responseVersions"]]
    versions[1]["metadata"] = "gpt-4o-mini"
    _save("thread-regen", [reply.model_copy(update={"metadata": {**reply.metadata, "responseVersions": versions}})])

    assert _rate("thread-regen", "msg-reply@version-2").json()["model_id"] == CHAT_MODEL


@pytest.mark.parametrize(
    ("sent", "recorded"),
    [
        ("gpt-4o", "gpt-4o"),
        ("  gpt-4o  ", "gpt-4o"),
        ("openrouter-openai-gpt-5-5", ""),
        ("model-other-org", ""),
        ("model-not-in-the-catalog", ""),
        ("", ""),
    ],
)
def test_a_chat_not_saved_yet_records_the_browsers_model_only_when_the_person_may_use_it(
    sent: str, recorded: str
) -> None:
    _other_organisations_model()

    rated = _rate(
        "thread-not-saved-yet",
        "msg-fresh",
        message_preview="A fresh reply the browser has not saved yet.",
        thread_title="Brand new chat",
        model_id=sent,
    )

    assert rated.status_code == 200
    assert rated.json()["model_id"] == recorded
    assert rated.json()["message_preview"] == "A fresh reply the browser has not saved yet."
    assert rated.json()["thread_title"] == "Brand new chat"


def test_a_rating_left_before_the_chat_was_saved_takes_the_saved_text_and_model_when_rated_again() -> None:
    early = _rate(
        "thread-late-save",
        "msg-reply",
        "negative",
        comment="Too short.",
        message_preview="What the browser showed.",
        thread_title="Before the save",
        model_id="gpt-4.1",
    )
    assert early.status_code == 200 and early.json()["model_id"] == "gpt-4.1"
    _save("thread-late-save", [_question(), _regenerated()])

    again = _rate("thread-late-save", "msg-reply", "positive", model_id="gpt-4.1")

    assert again.status_code == 200
    rows = _rows()
    assert set(rows) == {"thread-late-save/msg-reply"}
    row = rows["thread-late-save/msg-reply"]
    assert row["rating"] == "positive"
    assert row["comment"] == "Too short."
    assert row["message_preview"] == FIRST_TEXT
    assert row["thread_title"] == "Title of thread-late-save"
    assert row["model_id"] == "gpt-4o"


def test_a_platform_owner_never_records_a_model_private_to_another_organisation() -> None:
    other_model = _other_organisations_model()
    _save("thread-regen", [_question(), _regenerated(second_model=other_model)])

    on_saved = _rate("thread-regen", "msg-reply@version-2", user_id="user-owner")
    on_unsaved = _rate("thread-owner-unsaved", "msg-fresh", user_id="user-owner", model_id=other_model)

    assert on_saved.status_code == 200
    assert on_saved.json()["tenant_id"] == "tenant-example"
    assert on_saved.json()["model_id"] == CHAT_MODEL
    assert on_unsaved.status_code == 200
    assert on_unsaved.json()["model_id"] == ""


def test_a_repeat_rating_that_resolves_no_model_keeps_the_model_already_recorded() -> None:
    first = _rate("thread-not-saved-yet", "msg-fresh", "positive", model_id="gpt-4o")
    assert first.json()["model_id"] == "gpt-4o"

    again = _rate("thread-not-saved-yet", "msg-fresh", "negative", model_id="model-not-in-the-catalog")

    assert again.status_code == 200
    assert again.json()["rating"] == "negative"
    assert again.json()["model_id"] == "gpt-4o"
