"""What the audit trail says when another model answers a reply.

The model a person chose could not answer, and another one did. The row for
that hand-over (``chat.completion_fallback``) names both models, says why in
plain words, and carries the provider's HTTP status when one was recorded, so
an administrator sees a model that keeps failing without opening the raw
metadata. Nothing here holds the provider's own error text or the prompt.

This module imports nothing from the application, so the audit store and the
severity rules can both use it.
"""

from __future__ import annotations

from collections.abc import Mapping

FALLBACK_ACTION = "chat.completion_fallback"

# Why another model answers, as the audit trail records it.
FALLBACK_FOR_FILTER = "provider_content_filter"
FALLBACK_FOR_UNAVAILABLE = "provider_unavailable"
FALLBACK_FOR_FAILURE = "model_failed"
FALLBACK_FOR_EMPTY = "empty_reply"

# The metadata entry that holds the provider's HTTP status for the failure.
# The chat route writes it and the audit row reads it, both under this name.
# It is not "provider_status": every chat audit row already carries the
# route's status text under that key.
FALLBACK_PROVIDER_STATUS = "provider_http_status"

FROM_NAME = "fallback_from_name"
TO_NAME = "fallback_to_name"
CAUSE = "fallback_cause"

# Each reason in plain words that read after the failed model's name, the way
# the chat trace words them for the person.
_CAUSES = {
    FALLBACK_FOR_FILTER: "was withheld by a safety filter",
    FALLBACK_FOR_UNAVAILABLE: "was not available",
    FALLBACK_FOR_FAILURE: "ran into an error",
    FALLBACK_FOR_EMPTY: "returned an empty reply",
}
_UNKNOWN_CAUSE = "did not answer"


def _known_cause(reason: object) -> str | None:
    return _CAUSES.get(reason) if isinstance(reason, str) else None


def fallback_audit_fields(failed_name: str, answering_name: str, reason: str) -> dict[str, object]:
    """What a hand-over adds to its audit row: both models' display names and
    the cause in plain words."""
    return {FROM_NAME: failed_name, TO_NAME: answering_name, CAUSE: _known_cause(reason) or _UNKNOWN_CAUSE}


def _text(metadata: Mapping[str, object], key: str) -> str:
    value = metadata.get(key)
    return value.strip() if isinstance(value, str) else ""


def _status(metadata: Mapping[str, object]) -> str:
    """The provider's HTTP status, when the row recorded a real one. A
    true/false value is not a status."""
    status = metadata.get(FALLBACK_PROVIDER_STATUS)
    return f" (HTTP {status})" if isinstance(status, int) and not isinstance(status, bool) else ""


def fallback_summary(metadata: Mapping[str, object]) -> str | None:
    """The hand-over in one sentence: who failed, why, who answered, and who
    served the answer. None when the row does not name both models."""
    failed, answering = _text(metadata, FROM_NAME), _text(metadata, TO_NAME)
    if not failed or not answering:
        return None
    cause = _text(metadata, CAUSE) or _UNKNOWN_CAUSE
    provider = _text(metadata, "provider")
    served = f" through {provider}" if provider else ""
    return f"{failed} {cause}{_status(metadata)}, so {answering} answered instead{served}."


def fallback_severity_reason(metadata: Mapping[str, object]) -> str:
    """Why a hand-over is worth an administrator's attention."""
    cause = _known_cause(metadata.get("reason"))
    if cause is None:
        return "A different model replied in place of the selected one."
    return f"A different model replied because the selected model {cause}."
