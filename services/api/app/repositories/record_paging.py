"""Reading a long list of records page by page, newest first.

A page starts after the last row the reader already has: the time of that row
and its id. Rows can share a time, and some lists are kept in the order rows
were written rather than by time, so the id is what finds the exact place.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import aliased


@dataclass(frozen=True)
class OlderThan:
    """The last row already received."""

    before: datetime
    before_id: str | None = None


def written_earlier(row: Any, place: OlderThan | None) -> list[Any]:
    """For lists kept in the order rows were written (``sequence``).

    Imported rows can be written later than their time says, so the time only
    decides when the row it belongs to is not known (or is gone).
    """
    if place is None:
        return []
    known = aliased(row)
    sequence = select(known.sequence).where(known.id == place.before_id).scalar_subquery()
    return [
        or_(row.sequence < sequence, and_(sequence.is_(None), row.created_at < place.before))
    ]


def sent_earlier(row: Any, place: OlderThan | None) -> list[Any]:
    """For lists by time, with rows of one time in the order they were written."""
    if place is None:
        return []
    known = aliased(row)
    sequence = select(known.sequence).where(known.id == place.before_id).scalar_subquery()
    return [
        or_(
            row.created_at < place.before,
            and_(row.created_at == place.before, row.sequence > sequence),
        )
    ]


def changed_earlier(row: Any, place: OlderThan | None) -> list[Any]:
    """For lists by last change, with rows of one time in the order of their ids."""
    if place is None:
        return []
    if place.before_id is None:
        return [row.updated_at < place.before]
    return [
        or_(
            row.updated_at < place.before,
            and_(row.updated_at == place.before, row.id > place.before_id),
        )
    ]


def rows_after[Row](
    rows: Sequence[Row],
    place: OlderThan | None,
    *,
    time_of: Callable[[Row], datetime],
    id_of: Callable[[Row], str],
) -> Sequence[Row]:
    """The same for a list already in memory, newest first."""
    if place is None:
        return rows
    for position, row in enumerate(rows):
        if id_of(row) == place.before_id and time_of(row) == place.before:
            return rows[position + 1 :]
    return [row for row in rows if time_of(row) < place.before]
