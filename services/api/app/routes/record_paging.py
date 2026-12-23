"""The two query parameters every record list accepts to be read page by page."""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import HTTPException, Query, status

from app.repositories.record_paging import OlderThan

UNREADABLE_DATE = "The date in 'before' could not be read. Use one like 2026-12-21T09:30:00Z."
ID_WITHOUT_DATE = "'before_id' needs 'before' as well: send the time of that same row."


def older_than(
    before: str | None = Query(default=None, description="Time of the last row received."),
    before_id: str | None = Query(default=None, description="Id of the last row received."),
) -> OlderThan | None:
    if before is None:
        if before_id is not None:
            raise _refused(ID_WITHOUT_DATE)
        return None
    try:
        moment = datetime.fromisoformat(before)
        moment = moment.replace(tzinfo=UTC) if moment.tzinfo is None else moment.astimezone(UTC)
    except (ValueError, OverflowError) as exc:
        raise _refused(UNREADABLE_DATE) from exc
    return OlderThan(before=moment, before_id=before_id)


def _refused(sentence: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=sentence)
