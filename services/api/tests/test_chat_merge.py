"""How a save meets the chat the server holds: nothing disappears by omission."""

from __future__ import annotations

from typing import Any

import pytest

from app.core.chat_merge import held_messages, merged_messages, withheld_changes
from app.models.schemas import ChatMessage


def _message(message_id: str, content: str = "", role: str = "user", **fields: Any) -> ChatMessage:
    return ChatMessage(id=message_id, role=role, content=content or message_id, createdAt="9:00 AM", **fields)


def _chat(*ids: str) -> list[ChatMessage]:
    return [_message(message_id) for message_id in ids]


def _ids(messages: list[ChatMessage]) -> list[str]:
    return [message.id for message in messages]


def _version(version_id: str, content: str, status: str = "ok", **metadata: Any) -> dict[str, Any]:
    return {"id": version_id, "label": "Version 1", "content": content, "status": status, "metadata": metadata}


def _regenerated(message_id: str, versions: list[dict[str, Any]], shown: int) -> ChatMessage:
    return _message(
        message_id,
        versions[shown]["content"],
        role="assistant",
        status=versions[shown]["status"],
        metadata={
            "responseVersions": versions,
            "activeResponseVersionIndex": shown,
            "activeResponseVersionId": versions[shown]["id"],
        },
    )


def _versions(message: ChatMessage) -> list[tuple[str, str]]:
    return [(version["label"], version["content"]) for version in message.metadata["responseVersions"]]


# --- What a save may take away -------------------------------------------------


def test_a_page_that_never_saw_newer_messages_cannot_remove_them() -> None:
    stored = _chat("q1", "a1", "q2", "a2")
    stale = _chat("q1", "a1", "q3", "a3")
    merged = merged_messages(stored, stale, {"q3": "added", "a3": "added"})
    assert _ids(merged) == ["q1", "a1", "q2", "a2", "q3", "a3"]


def test_a_page_from_before_saves_said_what_changed_removes_nothing_either() -> None:
    merged = merged_messages(_chat("q1", "a1", "q2", "a2"), _chat("q1", "a1", "q3"), None)
    assert _ids(merged) == ["q1", "a1", "q2", "a2", "q3"]


def test_an_edit_removes_exactly_what_it_names() -> None:
    stored = _chat("q1", "a1", "q2", "a2", "q-elsewhere")
    changes = {"q2": "removed", "a2": "removed", "q2b": "added"}
    assert _ids(merged_messages(stored, _chat("q1", "a1", "q2b"), changes)) == ["q1", "a1", "q-elsewhere", "q2b"]


def test_a_message_deleted_elsewhere_does_not_come_back_with_a_stale_save() -> None:
    stored = _chat("q1", "q2b")
    stale = _chat("q1", "q2", "a2", "q3")
    assert _ids(merged_messages(stored, stale, {"a2": "changed", "q3": "added"})) == ["q1", "q2b", "q3"]


def test_messages_stored_before_the_first_one_the_page_knows_stay_first() -> None:
    assert _ids(merged_messages(_chat("a", "b"), _chat("b", "c"), {"c": "added"})) == ["a", "b", "c"]


# --- What a save may change ----------------------------------------------------


def test_only_the_messages_the_page_changed_are_rewritten() -> None:
    stored = [_message("a1", "corrected elsewhere"), _message("a2", "old")]
    incoming = [_message("a1", "as this page first saw it"), _message("a2", "new")]
    merged = merged_messages(stored, incoming, {"a2": "changed"})
    assert [message.content for message in merged] == ["corrected elsewhere", "new"]


def test_a_reply_regenerated_elsewhere_keeps_both_new_versions() -> None:
    stored = [_regenerated("a1", [_version("a1", "first"), _version("v-elsewhere", "theirs")], 1)]
    incoming = [_regenerated("a1", [_version("a1", "first"), _version("v-here", "", "pending")], 1)]
    incoming[0] = incoming[0].model_copy(update={"usage": {"total_tokens": 9}})
    [merged] = merged_messages(stored, incoming, {"a1": "changed"})
    assert merged.usage is None  # The version shown reported none.
    # The version still being written stays last, which is where its page writes it.
    assert _versions(merged) == [("Version 1", "first"), ("Version 2", "theirs"), ("Version 3", "")]
    assert (merged.metadata["activeResponseVersionIndex"], merged.status) == (2, "pending")


def test_a_page_that_missed_the_regeneration_changes_only_the_version_it_knew() -> None:
    stored = [_regenerated("a1", [_version("a1", "| a | b |"), _version("v2", "second")], 1)]
    incoming = [_message("a1", "| a | edited |", role="assistant")]
    [merged] = merged_messages(stored, incoming, {"a1": "changed"})
    assert _versions(merged) == [("Version 1", "| a | edited |"), ("Version 2", "second")]
    assert merged.content == "second"


# --- A chat on legal hold --------------------------------------------------------


@pytest.mark.parametrize(("chosen", "shown"), [(0, "first"), (1, "second"), (2, "third")])
def test_the_version_chosen_on_the_page_stays_the_one_shown(chosen: int, shown: str) -> None:
    three = [_version("v1", "first"), _version("v2", "second"), _version("v3", "third")]
    stored = _regenerated("a1", [*three, _version("v4", "theirs")], 3)
    [merged] = merged_messages([stored], [_regenerated("a1", three, chosen)], {"a1": "changed"})
    assert (merged.metadata["activeResponseVersionIndex"], merged.content) == (chosen, shown)
    assert len(merged.metadata["responseVersions"]) == 4


@pytest.mark.parametrize("index", [-1, 2, "1", None])
def test_a_version_number_that_makes_no_sense_shows_the_first(index: object) -> None:
    two = [_version("v1", "first"), _version("v2", "second")]
    incoming = _regenerated("a1", two, 1)
    incoming.metadata["activeResponseVersionIndex"] = index
    stored = _regenerated("a1", [*two, _version("v3", "theirs")], 2)
    [merged] = merged_messages([stored], [incoming], {"a1": "changed"})
    assert (merged.metadata["activeResponseVersionIndex"], merged.content) == (0, "first")


@pytest.mark.parametrize(("shown", "notice"), [(0, None), (1, "It was cut short.")])
def test_a_failure_is_told_only_with_the_version_that_failed(shown: int, notice: str | None) -> None:
    two = [_version("v1", "first"), _version("v2", "part", status="error", failureNotice="It was cut short.")]
    incoming = _regenerated("a1", two, shown)
    incoming.metadata["failureNotice"] = "left over from the other version"
    stored = _regenerated("a1", [*two, _version("v3", "theirs")], 2)
    [merged] = merged_messages([stored], [incoming], {"a1": "changed"})
    assert merged.metadata.get("failureNotice") == notice


def test_a_held_chat_grows_but_nothing_in_it_goes_or_changes() -> None:
    stored = [_message("q1", "original"), _message("a1", "answer", role="assistant"), _message("q2")]
    edited = [_message("q1", "rewritten"), _message("q-new")]
    held = held_messages(stored, edited)
    assert [(message.id, message.content) for message in held] == [
        ("q1", "original"),
        ("a1", "answer"),
        ("q2", "q2"),
        ("q-new", "q-new"),
    ]


def test_a_held_reply_can_be_regenerated_beside_the_answer_it_had() -> None:
    stored = [_message("a1", "first answer", role="assistant")]
    versions = [_version("a1", "first answer, altered"), _version("v2", "second answer")]
    [held] = held_messages(stored, [_regenerated("a1", versions, 1)])
    assert _versions(held) == [("Version 1", "first answer"), ("Version 2", "second answer")]
    assert held.content == "second answer"
    # Showing the first version again shows what was stored, not the altered copy.
    [shown] = held_messages(stored, [_regenerated("a1", versions, 0)])
    assert shown.content == "first answer"


def test_a_held_chat_still_receives_the_reply_being_written() -> None:
    waiting = {"clarify": {"state": "waiting", "questions": []}}
    stored = [
        _message("a1", "partial", role="assistant", status="pending"),
        _message("a2", " ", role="assistant", metadata=waiting),
    ]
    finished = [_message("a1", "whole", role="assistant"), _message("a2", "answered", role="assistant")]
    assert [message.content for message in held_messages(stored, finished)] == ["whole", "answered"]


def test_a_save_learns_when_a_hold_kept_something() -> None:
    stored = [_message("q1", "original"), _message("a1", "answer", role="assistant")]
    asked = [_message("q1", "rewritten")]
    assert withheld_changes(asked, held_messages(stored, asked))
    grown = [*stored, _message("q2")]
    assert not withheld_changes(grown, held_messages(stored, grown))


def test_a_held_user_message_cannot_be_replaced_by_switching_its_role() -> None:
    stored = [_message("u1", "original question", role="user")]
    tampered = _regenerated("u1", [_version("v2", "clean")], 0)
    [held] = held_messages(stored, [tampered])
    assert (held.id, held.role, held.content) == ("u1", "user", "original question")
    assert "responseVersions" not in held.metadata


def test_a_held_assistant_message_keeps_its_own_top_level_fields() -> None:
    stored = [_message("a1", "first answer", role="assistant", createdAtIso="2026-12-21T09:00:00Z")]
    tampered = _regenerated("a1", [_version("a1", "altered"), _version("v2", "second")], 1).model_copy(
        update={"createdAt": "11:59 PM", "createdAtIso": "2026-12-21T23:59:00Z"}
    )
    [held] = held_messages(stored, [tampered])
    assert (held.createdAt, held.createdAtIso, held.content) == ("9:00 AM", "2026-12-21T09:00:00Z", "second")
    assert _versions(held) == [("Version 1", "first answer"), ("Version 2", "second")]


@pytest.mark.parametrize("bad_meta", ["oops", ["bad"], 42, True])
def test_malformed_version_metadata_never_crashes_merge(bad_meta: object) -> None:
    bad_version = {"id": "v1", "label": "Version 1", "content": "first", "status": "ok", "metadata": bad_meta}
    stored = [_regenerated("a1", [bad_version], 0)]
    incoming = [_regenerated("a1", [bad_version, _version("v2", "second")], 1)]
    [merged] = merged_messages(stored, incoming, {"a1": "changed"})
    assert merged.content == "second"
    [held] = held_messages(stored, incoming)
    assert held.content == "second"


def test_wrong_typed_version_fields_do_not_crash_merge() -> None:
    stored = [_regenerated("a1", [_version("a1", "first"), _version("v-elsewhere", "theirs")], 1)]
    bad_version = {"id": "v2", "label": "Version 2", "content": "second", "status": "ok", "citations": "not-a-list"}
    incoming = [_regenerated("a1", [_version("a1", "first"), bad_version], 1)]
    [merged] = merged_messages(stored, incoming, {"a1": "changed"})
    assert merged.content == "second"
    assert merged.citations == []
