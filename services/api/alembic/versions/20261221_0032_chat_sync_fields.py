"""Remember a chat's agent, a folder's parent, and who deleted a chat.

``chat_threads.agent_id`` keeps the agent a person chose for a chat, which
until now belonged to the open page. ``chat_folders.parent_id`` lets a folder
sit inside another, which until now only one browser knew.
``chat_retention_tombstones.deleted_by_user_id`` lets the table also mark a
chat its owner deleted, so another browser cannot save it back; it is NULL for
the chats a retention policy deleted.

All three are nullable columns added in place: no row is rewritten and nothing
is backfilled. Downgrade drops them and keeps every row, including the marks
of chats people deleted, which the previous release honours as it does its own.

Revision ID: 20261221_0032
Revises: 20261209_0031
Create Date: 2026-12-21
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = "20261221_0032"
down_revision: str | None = "20261209_0031"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_COLUMNS = (
    ("chat_threads", "agent_id"),
    ("chat_folders", "parent_id"),
    ("chat_retention_tombstones", "deleted_by_user_id"),
)


def upgrade() -> None:
    for table, column in _COLUMNS:
        op.add_column(table, sa.Column(column, sa.String(length=255), nullable=True))


def downgrade() -> None:
    for table, column in reversed(_COLUMNS):
        op.drop_column(table, column)
