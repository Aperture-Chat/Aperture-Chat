"""How the messages in a save meet the messages the server already holds.

Several pages can have one chat open, and each saves the copy it has. A copy
is never proof that something was deleted: the page may not have seen it. So a
save says what it did to each message (``ChatThreadChanges.messages``) and

- a stored message goes only when the save names it as removed;
- a message the save did not change stays as stored;
- a message the server no longer holds comes back only when it is new.

A reply's versions follow the same rule: a version made elsewhere stays.

A page opened before saves said what they changed sends no such record. Its
whole copy is taken as changed, and nothing is taken out for it.

On a chat under a legal hold nothing already stored goes or changes, whoever
saves (:func:`held_messages`); new messages, new versions, and a reply still
being written are accepted as usual.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from pydantic import ValidationError

from app.models.schemas import ChatMessage, ChatMessageChange

# What a response version keeps of its own; the message shows the active one's.
_VERSION_FIELDS = (
    "content",
    "status",
    "citations",
    "attachments",
    "usage",
    "memoryUsed",
    "memorySaved",
    "createdAt",
    "createdAtIso",
    "executedAt",
    "completedAt",
    "durationMs",
    "activityTrace",
)
# Of those, what a message never keeps from another version when the shown
# version has none.
_VERSION_ONLY_FIELDS = {"citations", "usage", "memoryUsed", "memorySaved", "activityTrace"}
Version = dict[str, Any]


def merged_messages(
    stored: Sequence[ChatMessage],
    incoming: Sequence[ChatMessage],
    changes: Mapping[str, ChatMessageChange] | None,
) -> list[ChatMessage]:
    """The chat after a save, in the order both sides agree on."""
    stored_by_id = {message.id: message for message in stored}
    arriving = [
        _saved_over(stored_by_id.get(message.id), message, changes)
        for message in incoming
        if message.id in stored_by_id or _is_new(message, changes)
    ]
    arriving_ids = {message.id for message in arriving}
    kept = [
        message
        for message in stored
        if message.id in arriving_ids or (changes or {}).get(message.id) != "removed"
    ]
    return _in_order(kept, arriving)


def held_messages(stored: Sequence[ChatMessage], incoming: Sequence[ChatMessage]) -> list[ChatMessage]:
    """The chat after a save while a legal hold protects it."""
    stored_by_id = {message.id: message for message in stored}
    return [
        _protected(stored_by_id[message.id], message) if message.id in stored_by_id else message
        for message in merged_messages(stored, incoming, None)
    ]


def withheld_changes(asked: Sequence[ChatMessage], saved: Sequence[ChatMessage]) -> bool:
    """Whether ``saved`` kept text that the save ``asked`` to remove or rewrite."""
    asked_texts = {message.id: _texts(message) for message in asked}
    return any(asked_texts.get(message.id) != _texts(message) for message in saved)


def _is_new(message: ChatMessage, changes: Mapping[str, ChatMessageChange] | None) -> bool:
    return changes is None or changes.get(message.id) == "added"


def _saved_over(
    stored: ChatMessage | None,
    incoming: ChatMessage,
    changes: Mapping[str, ChatMessageChange] | None,
) -> ChatMessage:
    if stored is None:
        return incoming
    if changes is not None and incoming.id not in changes:
        return stored
    return _with_versions_of(stored, incoming)


def _in_order(kept: list[ChatMessage], arriving: list[ChatMessage]) -> list[ChatMessage]:
    """Both lists as one. Where both add after the same message, the stored come first."""
    arriving_ids = {message.id for message in arriving}
    kept_ids = {message.id for message in kept}
    waiting = list(kept)
    result: list[ChatMessage] = []

    def take_stored_only() -> None:
        while waiting and waiting[0].id not in arriving_ids:
            result.append(waiting.pop(0))

    take_stored_only()
    for message in arriving:
        result.append(message)
        if message.id in kept_ids:
            waiting[:] = [item for item in waiting if item.id != message.id]
            take_stored_only()
    return result


# Response versions -----------------------------------------------------------


def _stored_versions(message: ChatMessage) -> list[Version]:
    raw = message.metadata.get("responseVersions") if message.role == "assistant" else None
    return [version for version in raw if isinstance(version, dict)] if isinstance(raw, list) else []


def _versions(message: ChatMessage) -> list[Version]:
    """The message's versions; one that was never regenerated is its own first."""
    return _stored_versions(message) or [
        {
            "id": message.metadata.get("activeResponseVersionId") or message.id,
            **message.model_dump(include=set(_VERSION_FIELDS)),
            "metadata": message.metadata,
        }
    ]


def _shown_version_id(message: ChatMessage) -> object:
    versions = _versions(message)
    index = message.metadata.get("activeResponseVersionIndex")
    shown = index if isinstance(index, int) and 0 <= index < len(versions) else 0
    return versions[shown].get("id")


def _with_versions_of(stored: ChatMessage, incoming: ChatMessage) -> ChatMessage:
    """``incoming`` without losing a version only the server has."""
    held = _stored_versions(stored)
    sent = {version.get("id"): version for version in _versions(incoming)}
    if all(version.get("id") in sent for version in held):
        return incoming
    held_ids = {version.get("id") for version in held}
    versions = [
        *({**version, **sent.get(version.get("id"), {})} for version in held),
        *(version for version_id, version in sent.items() if version_id not in held_ids),
    ]
    # A page that never saw the regeneration has no say in which version shows.
    base = incoming if _stored_versions(incoming) else stored
    return _showing(base, versions, _shown_version_id(base))


def _version_metadata(version: Version) -> Mapping[str, Any]:
    meta = version.get("metadata")
    return meta if isinstance(meta, Mapping) else {}


def _validated_fields(base: dict[str, Any], active: Version, metadata: dict[str, Any]) -> ChatMessage:
    fields = {name: active[name] for name in _VERSION_FIELDS if active.get(name) is not None}
    try:
        return ChatMessage.model_validate({**base, **fields, "metadata": metadata})
    except ValidationError:
        # Keep every field whose value validates, dropping only malformed entries
        # carried in untrusted responseVersions metadata.
        accepted: dict[str, Any] = {}
        for name, value in fields.items():
            try:
                ChatMessage.model_validate({**base, **accepted, name: value, "metadata": metadata})
            except ValidationError:
                continue
            accepted[name] = value
        return ChatMessage.model_validate({**base, **accepted, "metadata": metadata})


def _showing(message: ChatMessage, versions: list[Version], shown_id: object) -> ChatMessage:
    labelled = [{**version, "label": f"Version {position + 1}"} for position, version in enumerate(versions)]
    shown = next((position for position, version in enumerate(labelled) if version.get("id") == shown_id), 0)
    active = labelled[shown]
    metadata = {
        **{key: value for key, value in message.metadata.items() if key != "failureNotice"},
        "responseVersions": labelled,
        "activeResponseVersionIndex": shown,
        "activeResponseVersionId": active.get("id"),
    }
    notice = _version_metadata(active).get("failureNotice")
    if notice:
        metadata["failureNotice"] = notice
    base = message.model_dump(exclude=_VERSION_ONLY_FIELDS)
    return _validated_fields(base, active, metadata)


# Legal hold --------------------------------------------------------------------


def _is_open(version: Version) -> bool:
    """A reply still being written, or paused on questions, is not finished yet."""
    clarify = _version_metadata(version).get("clarify")
    return version.get("status") == "pending" or (isinstance(clarify, dict) and clarify.get("state") == "waiting")


def _protected(stored: ChatMessage, incoming: ChatMessage) -> ChatMessage:
    if stored.role != "assistant" or incoming.role != stored.role:
        return stored
    finished = {version.get("id"): version for version in _versions(stored) if not _is_open(version)}
    if not finished:
        return incoming
    if not _stored_versions(incoming):
        return stored
    versions = [finished.pop(version.get("id"), version) for version in _versions(incoming)]
    return _showing(stored, [*finished.values(), *versions], _shown_version_id(incoming))


def _texts(message: ChatMessage) -> dict[object, object]:
    return {version.get("id"): version.get("content") for version in _versions(message)}
