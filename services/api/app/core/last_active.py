"""When a person was last here, as stored on their account.

Accounts used to store the word "Now" at sign-in, which never aged. New values
are UTC timestamps. Older words stay readable: a placeholder means the person
has never signed in, and anything else that they have, at a time not recorded.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from app.models.schemas import User

# Written when an account is made, before its first sign-in.
_NEVER_SIGNED_IN = {"", "never", "pending", "provisioned", "provisioned via scim"}
# Resuming a session renews the time at most this often, so that opening the
# app does not save the whole configuration every time.
RENEW_AFTER = timedelta(hours=1)


def has_signed_in(user: User) -> bool:
    return user.last_active.strip().lower() not in _NEVER_SIGNED_IN


def last_active_at(user: User) -> datetime | None:
    """The recorded time, or None when only a word was stored."""
    try:
        recorded = datetime.fromisoformat(user.last_active)
    except ValueError:
        return None
    return recorded if recorded.tzinfo else recorded.replace(tzinfo=UTC)


def is_due_for_renewal(user: User, now: datetime) -> bool:
    recorded = last_active_at(user)
    return recorded is None or now - recorded >= RENEW_AFTER
