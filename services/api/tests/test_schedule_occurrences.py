"""The preview and the scheduler must agree at the boundary of each run."""

from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from app.core.automation_schedule import Schedule, is_due, upcoming_runs, validate_schedule

MONDAY = datetime(2026, 7, 6, 9, tzinfo=UTC)


@pytest.mark.parametrize(
    "schedule, days",
    [
        (Schedule("once", run_at="2026-07-06T09:00"), [0]),
        (Schedule("daily", time_of_day="09:00"), [0, 1, 2]),
        (Schedule("weekly", weekly_day="Wednesday", time_of_day="09:00"), [2, 9, 16]),
        (Schedule("cron", cron_expression="0 9 * * 1-5"), [0, 1, 2]),
    ],
)
def test_preview_shows_each_due_instant_exactly_once(schedule, days):
    start = MONDAY - timedelta(minutes=1)
    expected = [MONDAY + timedelta(days=day) for day in days]
    assert validate_schedule(schedule) is None
    assert upcoming_runs(schedule, start) == expected
    last_fire = None
    for instant in expected:
        state = {"last_fire": last_fire, "baseline": last_fire or start}
        assert not is_due(schedule, instant - timedelta(seconds=1), **state)
        assert is_due(schedule, instant, **state)
        assert not is_due(schedule, instant, last_fire=instant, baseline=instant)
        last_fire = instant


@pytest.mark.parametrize(
    "schedule",
    [
        Schedule("once", run_at="invalid"),
        Schedule("once", run_at="2026-07-06T09:00", timezone="Unknown/Zone"),
        Schedule("daily", time_of_day="24:00"),
        Schedule("weekly", time_of_day="09:00"),
        Schedule("cron"),
        Schedule("cron", cron_expression="0 9 * * * *"),
        Schedule("cron", cron_expression="0 9 31 4 *"),
    ],
)
def test_invalid_records_do_not_break_preview_or_fire(schedule):
    assert validate_schedule(schedule)
    assert upcoming_runs(schedule, MONDAY) == []
    assert not is_due(schedule, MONDAY, last_fire=None, baseline=MONDAY - timedelta(days=1))


def test_missing_start_time_cannot_replay_an_unbounded_backlog():
    assert not is_due(Schedule("daily", time_of_day="09:00"), MONDAY, last_fire=None, baseline=None)


@pytest.mark.parametrize("trigger", ["daily", "weekly", "once"])
def test_repeated_hour_uses_elapsed_time_for_preview_and_due_checks(trigger):
    zone = "America/New_York"
    schedule = Schedule(
        trigger, timezone=zone, time_of_day="01:45", weekly_day="Sunday", run_at="2026-11-01T01:45"
    )
    # Second 01:15 is later than first 01:45 despite the wall clock.
    now = datetime(2026, 11, 1, 1, 15, fold=1, tzinfo=ZoneInfo(zone))
    reference = now.astimezone(UTC)
    assert upcoming_runs(schedule, now) == upcoming_runs(schedule, reference)
    assert is_due(schedule, now, last_fire=None, baseline=reference - timedelta(hours=1))
