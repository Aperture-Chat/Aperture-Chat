"""Index chat feedback by thread and draft shares by owner.

Feedback rows are listed and deleted by thread (the retention sweep removes a
disposed thread's feedback), and the Drafts list counts each owner's shares by
tenant and owner. Neither lookup had an index, so both scanned the whole
table. Both dialects add the two plain indexes in place; no column, row, or
constraint changes, so nothing is copied or rebuilt. Downgrade drops them.

Revision ID: 20261209_0031
Revises: 20261203_0030
Create Date: 2026-12-09
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op


revision: str = "20261209_0031"
down_revision: str | None = "20261203_0030"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_FEEDBACK_INDEX = "ix_chat_feedback_thread"
_SHARES_INDEX = "ix_draft_shares_tenant_owner"


def upgrade() -> None:
    op.create_index(_FEEDBACK_INDEX, "chat_feedback", ["thread_id"])
    op.create_index(_SHARES_INDEX, "draft_shares", ["tenant_id", "owner_user_id"])


def downgrade() -> None:
    op.drop_index(_SHARES_INDEX, table_name="draft_shares")
    op.drop_index(_FEEDBACK_INDEX, table_name="chat_feedback")
