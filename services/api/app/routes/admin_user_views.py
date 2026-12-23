"""What administrators see about an account beyond the account itself."""

from __future__ import annotations

import logging
from collections.abc import Iterable

from app.models.schemas import User
from app.repositories.seed import SeedStore
from app.repositories.sign_in_records import users_with_two_step_verification

logger = logging.getLogger("aperture.admin")


class AdminUserView(User):
    # Whether two-step verification is set up; None when it could not be read.
    two_step_verification: bool | None = None


class ApprovedAccessRequest(User):
    # Nobody has given this person a way to sign in yet.
    temporary_password_needed: bool


def admin_user_views(store: SeedStore, users: Iterable[User]) -> list[AdminUserView]:
    try:
        enrolled = users_with_two_step_verification(store.application_state_repository)
    except Exception:  # noqa: BLE001 - the list of people must still load
        logger.exception("Two-step verification state could not be read")
        enrolled = None
    return [
        AdminUserView(
            **user.model_dump(),
            two_step_verification=None if enrolled is None else user.id in enrolled,
        )
        for user in users
    ]
