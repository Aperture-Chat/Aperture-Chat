"""Record the creator of an agent as an account, not as a name.

``created_by`` in a stored agent held whatever the creator was called, and a
private agent opened to anyone with that name. From this release only the
account id counts, so the names already stored are turned into ids here, once.

A name or email becomes an id only when exactly one person it could mean
exists: someone in the agent's workspace, or a platform owner. Any other value
is left as it is. It matches no account, so a private agent whose creator is
unclear is open to administrators alone. An agent that belongs to no workspace
is matched to platform owners only.

Only ``created_by`` changes, and no schema does. The previous release also
accepts an id, so downgrade leaves the rows alone.

Revision ID: 20261221_0033
Revises: 20261221_0032
Create Date: 2026-12-21
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = "20261221_0033"
down_revision: str | None = "20261221_0032"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_PEOPLE = sa.table(
    "identity_users",
    sa.column("id", sa.String()),
    sa.column("tenant_id", sa.String()),
    sa.column("payload", sa.JSON()),
)
_MODELS = sa.table(
    "model_configs",
    sa.column("id", sa.String()),
    sa.column("tenant_id", sa.String()),
    sa.column("payload", sa.JSON()),
)


def upgrade() -> None:
    # Offline --sql rendering covers schema only; the names are in live rows.
    if op.get_context().as_sql:
        return
    connection = op.get_bind()
    people = connection.execute(sa.select(_PEOPLE)).all()
    for model in connection.execute(sa.select(_MODELS)).all():
        created_by = model.payload.get("created_by")
        if not isinstance(created_by, str) or not created_by:
            continue
        creator = _account_for(created_by, model.tenant_id, people)
        if creator is None or creator == created_by:
            continue
        connection.execute(
            sa.update(_MODELS)
            .where(_MODELS.c.id == model.id)
            .values(payload={**model.payload, "created_by": creator})
        )


def _account_for(
    created_by: str, tenant_id: str | None, people: Sequence[sa.Row]
) -> str | None:
    """The one account ``created_by`` can mean, or None when that is unclear."""
    possible = [person for person in people if person.tenant_id in (tenant_id, None)]
    if any(person.id == created_by for person in possible):
        return created_by
    wanted = _plain(created_by)
    if not wanted:
        return None
    named = [
        person.id
        for person in possible
        if wanted in (_plain(person.payload.get("email")), _plain(person.payload.get("display_name")))
    ]
    return named[0] if len(named) == 1 else None


def _plain(value: str | None) -> str:
    return (value or "").strip().casefold()


def downgrade() -> None:
    """Nothing to undo: the previous release reads an id as well as a name."""
