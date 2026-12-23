"""What an active legal hold protects when a whole account or workspace goes.

A hold pins chats. Removing a person or a workspace would take those chats,
and the files uploaded to them, with it, so both removals ask here first.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.orm import (
    ChatAttachmentRow,
    ChatThreadRow,
    RetentionHoldRow,
    RetentionHoldThreadRow,
)

_NAMED_HOLDS = 3


class LegalHoldError(RuntimeError):
    """A removal would destroy records that an active legal hold protects."""

    def __init__(self, hold_names: Iterable[str]) -> None:
        self.hold_names = list(hold_names)
        super().__init__(f"Protected by legal hold {self.named}.")

    @property
    def named(self) -> str:
        """The holds as a reader sees them: quoted, and never an endless list."""
        quoted = [f'"{name}"' for name in self.hold_names[:_NAMED_HOLDS]]
        more = len(self.hold_names) - len(quoted)
        if more:
            quoted.append(f"{more} more")
        return " and ".join([", ".join(quoted[:-1]), quoted[-1]] if len(quoted) > 1 else quoted)


def assert_user_not_held(session: Session, user_id: str) -> None:
    """Refuse when a held chat is the person's own, or holds a file of theirs."""

    holds: dict[str, str] = {}
    uploads = set(
        session.scalars(
            select(ChatAttachmentRow.id).where(ChatAttachmentRow.owner_user_id == user_id)
        )
    )
    for hold_id, name, owner_user_id, messages in session.execute(
        select(
            RetentionHoldRow.id,
            RetentionHoldRow.name,
            ChatThreadRow.owner_user_id,
            ChatThreadRow.messages,
        )
        .join(RetentionHoldThreadRow, RetentionHoldThreadRow.hold_id == RetentionHoldRow.id)
        .join(ChatThreadRow, ChatThreadRow.id == RetentionHoldThreadRow.thread_id)
        .where(RetentionHoldRow.released_at.is_(None))
        .order_by(RetentionHoldRow.created_at, RetentionHoldRow.id)
    ):
        if owner_user_id == user_id or uploads.intersection(_attachment_ids(messages)):
            holds[hold_id] = name
    if holds:
        raise LegalHoldError(holds.values())


def assert_tenant_not_held(session: Session, tenant_id: str) -> None:
    """Refuse when any chat of the workspace is still on hold."""

    names = list(
        session.scalars(
            select(RetentionHoldRow.name)
            .where(
                RetentionHoldRow.tenant_id == tenant_id,
                RetentionHoldRow.released_at.is_(None),
                select(ChatThreadRow.id)
                .join(RetentionHoldThreadRow, RetentionHoldThreadRow.thread_id == ChatThreadRow.id)
                .where(RetentionHoldThreadRow.hold_id == RetentionHoldRow.id)
                .exists(),
            )
            .order_by(RetentionHoldRow.created_at, RetentionHoldRow.id)
        )
    )
    if names:
        raise LegalHoldError(names)


def _attachment_ids(messages: Iterable[Mapping[str, Any]]) -> set[str]:
    return {
        attachment["id"]
        for message in messages
        for attachment in message.get("attachments") or []
        if attachment.get("id")
    }
