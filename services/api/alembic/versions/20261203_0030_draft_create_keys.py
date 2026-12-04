"""Make a new draft once per first-save key.

The browser gives each draft it starts a random key (a lowercase UUID) and
sends it with the draft's first save. ``draft_documents.create_key`` keeps it,
and a unique index on (tenant_id, owner_user_id, create_key) lets the account
make one draft per key and owner: a first save sent again (its answer was
lost, the page was reloaded, Retry, a second tab) is answered with the draft
the key already made. NULL keys never collide, in SQLite or PostgreSQL, so
every existing draft, and every save from a client that sends no key, stays
valid with no rewrite.

Both dialects add the nullable column and the index in place; nothing is
copied or rebuilt, so the SQLite foreign-key cascade that 0028 guards against
cannot fire. Downgrade drops the index and then the column (SQLite 3.35 and
later drop a column in place); drafts lose only the keys.

Revision ID: 20261203_0030
Revises: 20261103_0029
Create Date: 2026-12-03
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = "20261203_0030"
down_revision: str | None = "20261103_0029"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_INDEX = "ux_draft_documents_tenant_owner_create_key"


def upgrade() -> None:
    op.add_column(
        "draft_documents",
        sa.Column("create_key", sa.String(length=36), nullable=True),
    )
    op.create_index(
        _INDEX,
        "draft_documents",
        ["tenant_id", "owner_user_id", "create_key"],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index(_INDEX, table_name="draft_documents")
    op.drop_column("draft_documents", "create_key")
