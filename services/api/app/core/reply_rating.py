"""Which reply version a rating belongs to.

A rating is kept under a key that names one reply version in one chat. The key
travels in the existing ``message_id`` field of a rating. The first version of
a reply, and a reply that was never regenerated, is keyed by the message's own
id, so every rating recorded before versions were rated separately still names
its reply. A later version is keyed by the message id and the version id joined
by :data:`RATING_KEY_SEPARATOR`.

A branch copies a reply, versions and all, under a new message id, so every key
of the copy differs from every key of its source.

The browser builds and reads the same key by the same rule
(``apps/web/src/lib/replyRating.ts``); the two test suites share their cases.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any

from app.models.schemas import ChatMessage

# Generated ids are lower-case letters, digits, and hyphens, so a key holding
# this character can never be mistaken for a plain message id.
RATING_KEY_SEPARATOR = "@"
# The metadata entry, on a reply or on one of its versions, naming the model
# that reply was sent to. The browser writes it when it sends.
SENT_TO_MODEL_KEY = "sentToModelId"

_VERSION_TEXT_PARTS = ("id", "label", "content")


@dataclass(frozen=True)
class RatedReply:
    """One rateable version of an assistant reply."""

    key: str
    text: str
    # Whatever the version's metadata names as its model; unchecked.
    claimed_model: object


def shown_reply(message: ChatMessage) -> RatedReply:
    """The version of an assistant reply that is on screen."""
    versions = _rateable_versions(message)
    return versions[_shown_position(message, len(versions))]


def find_rated_reply(messages: Iterable[ChatMessage], key: str) -> RatedReply | None:
    """The assistant reply version ``key`` names among ``messages``, if any."""
    for message in messages:
        if message.role != "assistant":
            continue
        for version in _rateable_versions(message):
            if version.key == key:
                return version
    return None


def _rateable_versions(message: ChatMessage) -> list[RatedReply]:
    versions = _stored_versions(message)
    if not versions:
        return [RatedReply(message.id, message.content, _claimed_model(message.metadata))]
    return [_rateable_version(message.id, place, version) for place, version in enumerate(versions)]


def _rateable_version(message_id: str, place: int, version: dict[str, Any]) -> RatedReply:
    version_id = version["id"].strip()
    if place == 0:
        return RatedReply(message_id, version["content"], _claimed_model(version.get("metadata")))
    if not version_id:
        # Nothing tells this version apart, so it falls back to the message.
        return RatedReply(message_id, version["content"], None)
    key = f"{message_id}{RATING_KEY_SEPARATOR}{version_id}"
    return RatedReply(key, version["content"], _claimed_model(version.get("metadata")))


def _stored_versions(message: ChatMessage) -> list[dict[str, Any]]:
    """Only well-formed entries count as versions, in the order stored."""
    raw = message.metadata.get("responseVersions")
    if not isinstance(raw, list):
        return []
    return [entry for entry in raw if _is_version(entry)]


def _is_version(entry: object) -> bool:
    return isinstance(entry, dict) and all(isinstance(entry.get(part), str) for part in _VERSION_TEXT_PARTS)


def _shown_position(message: ChatMessage, count: int) -> int:
    """The recorded position clamped into range; anything not a whole number is the first."""
    raw = message.metadata.get("activeResponseVersionIndex")
    if isinstance(raw, bool) or not isinstance(raw, (int, float)) or raw != raw // 1:
        return 0
    return min(max(int(raw), 0), count - 1)


def _claimed_model(metadata: object) -> object:
    return metadata.get(SENT_TO_MODEL_KEY) if isinstance(metadata, dict) else None
