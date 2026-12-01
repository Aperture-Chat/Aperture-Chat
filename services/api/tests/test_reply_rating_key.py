"""Which reply version a rating key names.

The browser builds and reads the same key (apps/web/src/lib/replyRating.ts and
its tests), so the cases here and there are the same.
"""

from __future__ import annotations

from typing import Any

import pytest

from app.core.reply_rating import (
    RATING_KEY_SEPARATOR,
    SENT_TO_MODEL_KEY,
    find_rated_reply,
    shown_reply,
)
from app.models.schemas import ChatMessage


def _version(version_id: str, content: str, **extra: Any) -> dict[str, Any]:
    return {"id": version_id, "label": f"Version of {version_id}", "content": content, "status": "ok", **extra}


def _reply(message_id: str = "msg-1", **metadata: Any) -> ChatMessage:
    return ChatMessage(
        id=message_id, role="assistant", content="Shown text.", createdAt="10:00 AM", metadata=metadata
    )


def _two_versions(position: object = 0, message_id: str = "msg-1") -> ChatMessage:
    return _reply(
        message_id,
        responseVersions=[
            _version("msg-1", "First answer.", metadata={SENT_TO_MODEL_KEY: "model-first"}),
            _version("version-2", "Second answer.", metadata={SENT_TO_MODEL_KEY: "model-second"}),
        ],
        activeResponseVersionIndex=position,
    )


def test_the_separator_cannot_occur_in_a_generated_id() -> None:
    assert len(RATING_KEY_SEPARATOR) == 1
    assert RATING_KEY_SEPARATOR not in "abcdefghijklmnopqrstuvwxyz0123456789-"


@pytest.mark.parametrize(
    ("position", "key", "text"),
    [
        (0, "msg-1", "First answer."),
        (1, "msg-1@version-2", "Second answer."),
        (7, "msg-1@version-2", "Second answer."),
        (-3, "msg-1", "First answer."),
        (True, "msg-1", "First answer."),
        (False, "msg-1", "First answer."),
        ("1", "msg-1", "First answer."),
        (1.5, "msg-1", "First answer."),
        (None, "msg-1", "First answer."),
    ],
)
def test_the_shown_version_is_keyed_by_its_place(position: object, key: str, text: str) -> None:
    shown = shown_reply(_two_versions(position))

    assert shown.key == key
    assert shown.text == text


def test_a_whole_number_written_with_a_decimal_point_still_names_its_place() -> None:
    assert shown_reply(_two_versions(1.0)).key == "msg-1@version-2"


@pytest.mark.parametrize("metadata", [{}, {"responseVersions": []}, {"responseVersions": "not a list"}])
@pytest.mark.parametrize("position", [0, 1, 5, "2"])
def test_a_reply_never_regenerated_is_keyed_by_its_message_id_whatever_position_is_recorded(
    metadata: dict[str, Any], position: object
) -> None:
    reply = _reply(**metadata, activeResponseVersionIndex=position)

    shown = shown_reply(reply)

    assert shown.key == "msg-1"
    assert shown.text == "Shown text."
    assert find_rated_reply([reply], "msg-1") == shown


def test_only_well_formed_entries_count_as_versions() -> None:
    reply = _reply(
        responseVersions=[
            _version("msg-1", "First answer."),
            "not a record",
            {"id": "version-unlabelled", "content": "No label."},
            _version("version-3", "Third answer."),
        ],
        activeResponseVersionIndex=1,
    )

    assert shown_reply(reply).key == "msg-1@version-3"
    found = find_rated_reply([reply], "msg-1@version-3")
    assert found is not None and found.text == "Third answer."
    assert find_rated_reply([reply], "msg-1@version-unlabelled") is None


def test_the_first_version_is_named_only_by_the_bare_message_id() -> None:
    reply = _two_versions(1)

    first = find_rated_reply([reply], "msg-1")

    assert first is not None and first.text == "First answer."
    assert find_rated_reply([reply], "msg-1@msg-1") is None


@pytest.mark.parametrize(
    "key",
    [
        "version-2",
        "msg-other@version-2",
        "msg-1@version-unknown",
        "msg-question",
        "msg-not-in-the-chat",
        "msg-1@",
        "@version-2",
    ],
)
def test_a_key_the_chat_does_not_hold_names_nothing(key: str) -> None:
    question = ChatMessage(id="msg-question", role="user", content="A question.", createdAt="9:59 AM")

    assert find_rated_reply([question, _two_versions(1)], key) is None


def test_a_branched_copy_is_keyed_by_its_own_message_id() -> None:
    """A branch copies the reply, versions and all, under a new message id."""
    source, copy = _two_versions(1), _two_versions(1, message_id="msg-copy")

    assert shown_reply(copy).key == "msg-copy@version-2"
    assert find_rated_reply([copy], shown_reply(source).key) is None
    assert find_rated_reply([copy], "msg-1") is None
    first = find_rated_reply([copy], "msg-copy")
    assert first is not None and first.text == "First answer."


def test_each_version_claims_the_model_its_own_metadata_records() -> None:
    reply = _two_versions(1)

    assert find_rated_reply([reply], "msg-1").claimed_model == "model-first"  # type: ignore[union-attr]
    assert shown_reply(reply).claimed_model == "model-second"


@pytest.mark.parametrize("metadata", [None, "text", ["a", "list"]])
def test_a_version_whose_metadata_is_not_a_record_claims_no_model(metadata: object) -> None:
    reply = _reply(
        responseVersions=[_version("msg-1", "First."), _version("version-2", "Second.", metadata=metadata)],
        activeResponseVersionIndex=1,
    )

    assert shown_reply(reply).claimed_model is None


def test_a_version_with_no_metadata_at_all_claims_no_model() -> None:
    reply = _reply(responseVersions=[_version("msg-1", "First."), _version("version-2", "Second.")])

    assert find_rated_reply([reply], "msg-1@version-2").claimed_model is None  # type: ignore[union-attr]


def test_a_reply_without_versions_claims_the_model_its_own_metadata_records() -> None:
    assert shown_reply(_reply(**{SENT_TO_MODEL_KEY: "model-only"})).claimed_model == "model-only"
    assert shown_reply(_reply()).claimed_model is None


def test_a_later_version_with_a_blank_id_falls_back_to_the_message_id_and_claims_no_model() -> None:
    reply = _reply(
        responseVersions=[
            _version("msg-1", "First.", metadata={SENT_TO_MODEL_KEY: "model-first"}),
            _version("  ", "Blank id.", metadata={SENT_TO_MODEL_KEY: "model-blank"}),
        ],
        activeResponseVersionIndex=1,
    )

    shown = shown_reply(reply)

    assert shown.key == "msg-1"
    assert shown.text == "Blank id."
    assert shown.claimed_model is None
    # The bare message id still names the first version.
    assert find_rated_reply([reply], "msg-1").text == "First."  # type: ignore[union-attr]
