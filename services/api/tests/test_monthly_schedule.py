"""A monthly choice runs on the scheduler's own calculation (a cron expression)."""

from datetime import UTC, datetime

import pytest

from app.core.automation_schedule import Schedule, is_due, upcoming_runs, validate_schedule


def _monthly(day: str, zone: str = "America/Chicago") -> Schedule:
    return Schedule(trigger_type="cron", cron_expression=f"30 17 {day} * *", timezone=zone)


def _dates(schedule: Schedule, after: datetime, count: int) -> list[str]:
    return [run.isoformat() for run in upcoming_runs(schedule, after, count)]


def test_the_last_day_of_the_month_follows_each_months_length() -> None:
    schedule = _monthly("L")
    assert validate_schedule(schedule) is None
    assert _dates(schedule, datetime(2028, 1, 31, 23, 45, tzinfo=UTC), 4) == [
        "2028-02-29T17:30:00-06:00",
        "2028-03-31T17:30:00-05:00",
        "2028-04-30T17:30:00-05:00",
        "2028-05-31T17:30:00-05:00",
    ]


def test_a_day_every_month_has_runs_every_month_at_the_same_wall_time() -> None:
    runs = _dates(_monthly("28"), datetime(2027, 1, 28, 23, 30, tzinfo=UTC), 3)
    assert runs == [
        "2027-02-28T17:30:00-06:00",
        "2027-03-28T17:30:00-05:00",
        "2027-04-28T17:30:00-05:00",
    ]


@pytest.mark.parametrize(
    ("minutes_after", "due"), [(-1, False), (0, True), (1, True)]
)
def test_the_last_day_fires_at_the_time_the_preview_showed(minutes_after: int, due: bool) -> None:
    now = datetime(2027, 2, 28, 23, 30 + minutes_after, tzinfo=UTC)
    created = datetime(2027, 2, 10, tzinfo=UTC)
    assert is_due(_monthly("L"), now, last_fire=None, baseline=created) is due
