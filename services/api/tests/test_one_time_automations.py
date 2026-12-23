"""One-time automations: a run set in the past is refused, a run that is only a
little late still happens, and an old missed one never fires by surprise."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.core import scheduler
from app.main import app
from app.models.schemas import Automation, AutomationStep
from app.repositories.deps import get_store

client = TestClient(app)
NOW = datetime(2026, 7, 6, 15, 0, tzinfo=UTC)  # 10:00 in Chicago
OWNER = {"x-aperture-user": "user-owner"}


@pytest.fixture(autouse=True)
def frozen_store(monkeypatch):
    get_store.cache_clear()
    monkeypatch.setattr(scheduler.clock, "now", lambda: NOW)
    yield
    get_store.cache_clear()


def _model_id() -> str:
    return next(m.id for m in get_store().models.values() if m.platform_enabled and not m.is_custom)


def _payload(**overrides: object) -> dict:
    return {
        "tenant_id": "tenant-example",
        "name": "Closing binder",
        "trigger_type": "once",
        "run_at": "2026-07-06T11:00",
        "timezone": "America/Chicago",
        "steps": [{"model_id": _model_id()}],
        "enabled": True,
        **overrides,
    }


def _create(**overrides: object):
    return client.post("/api/automations", json=_payload(**overrides), headers=OWNER)


def _patch(automation_id: str, **changes: object):
    return client.patch(f"/api/automations/{automation_id}", json=changes, headers=OWNER)


def _stored(**overrides: object) -> Automation:
    automation = Automation(
        id="automation-once",
        tenant_id="tenant-example",
        name="Closing binder",
        trigger_type="once",
        enabled=True,
        created_by="user-owner",
        steps=[AutomationStep(model_id=_model_id())],
        **overrides,
    )
    get_store().automations[automation.id] = automation
    return automation


def test_a_past_one_time_run_cannot_be_saved_as_on() -> None:
    refused = _create(run_at="2026-07-06T09:59")
    assert refused.status_code == 400
    assert "already passed" in refused.json()["detail"]
    assert not get_store().automations
    assert _create(run_at="2026-07-06T10:01").json()["next_run_at"] == "2026-07-06T10:01:00-05:00"


def test_the_time_zone_decides_whether_a_run_is_in_the_past() -> None:
    # 14:30 is still ahead in Chicago (10:00 now) and long gone in London (16:00 now).
    assert _create(run_at="2026-07-06T14:30").status_code == 201
    assert _create(run_at="2026-07-06T14:30", timezone="Europe/London").status_code == 400


def test_a_past_one_time_run_saves_paused_and_cannot_be_turned_on() -> None:
    saved = _create(run_at="2024-07-18T09:00", enabled=False)
    assert saved.status_code == 201
    key = saved.json()["id"]
    assert "already passed" in _patch(key, enabled=True).json()["detail"]
    assert get_store().automations[key].enabled is False
    assert _patch(key, enabled=True, run_at="2026-07-07T09:00").status_code == 200


def test_moving_a_switched_on_run_into_the_past_is_refused() -> None:
    key = _create().json()["id"]
    assert _patch(key, run_at="2026-07-06T09:00").status_code == 400
    assert get_store().automations[key].run_at == "2026-07-06T11:00"


def test_renaming_a_run_that_is_about_to_start_does_not_cancel_it() -> None:
    automation = _stored(run_at=(NOW - timedelta(seconds=20)).isoformat())
    renamed = _patch(automation.id, name="Signed binder", run_at=automation.run_at)
    assert renamed.status_code == 200
    assert scheduler.is_due(get_store().automations[automation.id], NOW)


@pytest.mark.parametrize(
    "late, runs",
    [
        (timedelta(seconds=1), True),
        (timedelta(seconds=31), True),  # one scheduler pass
        (timedelta(minutes=20), True),  # a restart or an upgrade
        (timedelta(hours=1, seconds=1), False),
        (timedelta(days=718), False),
    ],
)
def test_a_one_time_run_starts_a_little_late_but_never_long_after_its_time(late, runs) -> None:
    automation = _stored(run_at=(NOW - late).isoformat())
    assert scheduler.is_due(automation, NOW) is runs
    listed = client.get("/api/automations", headers=OWNER).json()
    assert (listed[0]["next_run_at"] is not None) is runs


def test_a_missed_run_can_still_be_paused_and_given_a_new_time() -> None:
    automation = _stored(run_at="2024-07-18T09:00:00+00:00")
    assert _patch(automation.id, name="Renamed", run_at=automation.run_at).status_code == 400
    assert _patch(automation.id, enabled=False).status_code == 200
    moved = _patch(automation.id, run_at="2026-07-07T09:00:00+00:00", enabled=True)
    assert moved.json()["next_run_at"] == "2026-07-07T09:00:00+00:00"
