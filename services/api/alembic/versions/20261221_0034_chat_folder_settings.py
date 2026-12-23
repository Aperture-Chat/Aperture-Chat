"""Let a chat folder hold standing notes and knowledge bases.

``instructions`` is what the folder's owner wants every chat in it to follow,
and ``knowledge_config_ids`` the knowledge bases those chats read. A folder
made before this has neither.

Both columns are added in place with a default, so no row is rewritten.
Downgrade drops them, and with them the notes; every folder stays.

Revision ID: 20261221_0034
Revises: 20261221_0033
Create Date: 2026-12-21
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = "20261221_0034"
down_revision: str | None = "20261221_0033"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("chat_folders", sa.Column("instructions", sa.Text(), nullable=False, server_default=""))
    op.add_column(
        "chat_folders", sa.Column("knowledge_config_ids", sa.JSON(), nullable=False, server_default="[]")
    )


def downgrade() -> None:
    op.drop_column("chat_folders", "knowledge_config_ids")
    op.drop_column("chat_folders", "instructions")
