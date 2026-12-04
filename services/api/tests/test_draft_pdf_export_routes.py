from __future__ import annotations

import gzip
import json
import threading
import time
from collections.abc import Iterator
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import app.routes.draft_pdf_export as routes
from app.core.draft_pdf_exports import DraftPdfExportService, ExportLimits
from app.core.pdf_archival import ArchivalMetadata, ArchivalSummary
from app.repositories.deps import get_store

ADMIN = {"x-aperture-user": "user-admin"}
JANE = {"x-aperture-user": "user-jane"}
BASE = "/api/drafts/pdf-exports"

SOURCE = {
    "title": "Synthetic Harbor Lease",
    "lang": "en-US",
    "body_html": '<div class="draft-print-root"><h1>Lease</h1></div>',
    "css": "h1 { color: #111; }",
}


class Gate:
    def __init__(self) -> None:
        self.open = True

    async def render(self, _document_html: str, destination: Path) -> None:
        import asyncio

        while not self.open:
            await asyncio.sleep(0.01)
        destination.write_bytes(b"%PDF-1.7 raw")


def _finish(_source: Path, destination: Path, _metadata: ArchivalMetadata) -> ArchivalSummary:
    destination.write_bytes(b"%PDF-1.7 synthetic archival bytes")
    return ArchivalSummary(page_count=4, bookmark_count=2, size_bytes=destination.stat().st_size)


@pytest.fixture()
def gate() -> Gate:
    return Gate()


@pytest.fixture()
def client(tmp_path: Path, gate: Gate) -> Iterator[TestClient]:
    service = DraftPdfExportService(
        tmp_path / "exports",
        ExportLimits(concurrency=1, queue_max=1, per_user_active=2, timeout_seconds=30, retention_seconds=900),
        render=gate.render,
        finish=_finish,
        font_css=lambda: "",
    )
    app = FastAPI()
    app.include_router(routes.router)
    app.dependency_overrides[routes.get_draft_pdf_export_service] = lambda: service
    # The full app's lifespan closes the shared store; this router needs none.
    with TestClient(app) as test_client:
        yield test_client


def _upload(client: TestClient, payload: bytes, headers: dict[str, str] = ADMIN):
    return client.post(BASE, files={"source": ("draft-print.json", payload, "application/gzip")}, headers=headers)


def _gzip(source: dict[str, str]) -> bytes:
    return gzip.compress(json.dumps(source).encode("utf-8"))


def _wait_ready(client: TestClient, job_id: str, headers: dict[str, str] = ADMIN) -> dict:
    for _ in range(300):
        job = client.get(f"{BASE}/{job_id}", headers=headers).json()
        if job["status"] not in {"queued", "rendering", "finishing"}:
            return job
        time.sleep(0.01)
    raise AssertionError("export never finished")


def test_a_gzipped_print_surface_becomes_a_downloadable_pdf(client: TestClient) -> None:
    created = _upload(client, _gzip(SOURCE))

    assert created.status_code == 202
    job = _wait_ready(client, created.json()["id"])
    assert job["status"] == "ready"
    assert job["page_count"] == 4
    assert job["bookmark_count"] == 2
    assert job["conformance"] == "PDF/A-2b"

    download = client.get(f"{BASE}/{job['id']}/file", headers=ADMIN)
    assert download.status_code == 200
    assert download.headers["content-type"] == "application/pdf"
    assert download.headers["cache-control"] == "no-store"
    assert 'filename="synthetic-harbor-lease.pdf"' in download.headers["content-disposition"]
    assert download.content == b"%PDF-1.7 synthetic archival bytes"


def test_a_finished_export_is_recorded_in_the_audit_trail(client: TestClient) -> None:
    job = _wait_ready(client, _upload(client, _gzip(SOURCE)).json()["id"])

    events = [event for event in get_store().audit_events_newest_first(50) if event.target == job["id"]]
    assert [event.action for event in events] == ["draft.pdf_exported"]
    assert events[0].actor_id == "user-admin"
    assert events[0].metadata["pages"] == 4
    assert events[0].metadata["conformance"] == "PDF/A-2b"
    assert events[0].metadata["title"] == "Synthetic Harbor Lease"


def test_plain_json_is_accepted_too(client: TestClient) -> None:
    created = _upload(client, json.dumps(SOURCE).encode("utf-8"))

    assert created.status_code == 202
    assert _wait_ready(client, created.json()["id"])["status"] == "ready"


def test_exports_need_a_signed_in_person(client: TestClient) -> None:
    response = client.post(BASE, files={"source": ("draft-print.json", _gzip(SOURCE), "application/gzip")})

    assert response.status_code == 401


def test_someone_else_cannot_read_download_or_cancel_an_export(client: TestClient) -> None:
    job = _wait_ready(client, _upload(client, _gzip(SOURCE)).json()["id"])

    assert client.get(f"{BASE}/{job['id']}", headers=JANE).status_code == 404
    assert client.get(f"{BASE}/{job['id']}/file", headers=JANE).status_code == 404
    assert client.delete(f"{BASE}/{job['id']}", headers=JANE).status_code == 404
    assert client.get(f"{BASE}/{job['id']}/file", headers=ADMIN).status_code == 200


def test_canceling_frees_the_export(client: TestClient, gate: Gate) -> None:
    gate.open = False
    job_id = _upload(client, _gzip(SOURCE)).json()["id"]

    assert client.delete(f"{BASE}/{job_id}", headers=ADMIN).status_code == 204
    assert client.get(f"{BASE}/{job_id}", headers=ADMIN).status_code == 404
    gate.open = True


def test_the_file_is_refused_until_the_pdf_is_ready(client: TestClient, gate: Gate) -> None:
    gate.open = False
    job_id = _upload(client, _gzip(SOURCE)).json()["id"]

    response = client.get(f"{BASE}/{job_id}/file", headers=ADMIN)

    assert response.status_code == 409
    assert response.json()["detail"] == "This PDF is not ready yet."
    gate.open = True


def test_too_many_exports_are_turned_away_with_a_reason(client: TestClient, gate: Gate) -> None:
    gate.open = False
    first = _upload(client, _gzip(SOURCE)).json()["id"]
    for _ in range(100):
        if client.get(f"{BASE}/{first}", headers=ADMIN).json()["status"] == "rendering":
            break
        time.sleep(0.01)
    assert _upload(client, _gzip(SOURCE)).status_code == 202  # fills the one queue place

    own_limit = _upload(client, _gzip(SOURCE))
    busy = _upload(client, _gzip(SOURCE), headers=JANE)

    assert own_limit.status_code == 429
    assert "2 PDF exports" in own_limit.json()["detail"]
    assert busy.status_code == 503
    assert busy.headers["retry-after"] == "30"
    gate.open = True


@pytest.mark.parametrize(
    ("payload", "detail"),
    [
        (b"not json", "The document could not be read for PDF export."),
        (_gzip({"title": "Lease", "lang": "en"}), "The document could not be read for PDF export."),
        (b"\x1f\x8b\x08\x00broken", "The document could not be read for PDF export."),
        (_gzip({**SOURCE, "lang": "en; drop"}), "The document could not be read for PDF export."),
    ],
)
def test_unreadable_uploads_are_refused(client: TestClient, payload: bytes, detail: str) -> None:
    response = _upload(client, payload)

    assert response.status_code == 422
    assert response.json()["detail"] == detail


def test_a_source_that_inflates_past_the_limit_is_refused(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(routes, "get_settings", lambda: SimpleNamespace(draft_pdf_export_source_max_mb=1))
    bomb = gzip.compress(json.dumps({**SOURCE, "body_html": "x" * (2 * 1024 * 1024)}).encode())
    assert len(bomb) < 1024 * 1024

    response = _upload(client, bomb)

    assert response.status_code == 413
    assert response.json()["detail"] == "This document is larger than the 1 MB PDF export limit."


def test_a_page_following_an_export_hears_as_soon_as_it_is_ready(client: TestClient, gate: Gate) -> None:
    gate.open = False
    job_id = _upload(client, _gzip(SOURCE)).json()["id"]
    for _ in range(300):
        if client.get(f"{BASE}/{job_id}", headers=ADMIN).json()["status"] == "rendering":
            break
        time.sleep(0.01)
    opener = threading.Timer(0.3, lambda: setattr(gate, "open", True))
    opener.start()
    started = time.monotonic()

    moved = client.get(f"{BASE}/{job_id}", params={"after": "rendering"}, headers=ADMIN)

    waited = time.monotonic() - started
    assert moved.status_code == 200
    assert moved.json()["status"] in {"finishing", "ready"}
    # It waited on the server for the change, then answered within moments.
    assert 0.25 <= waited < 2


def test_following_needs_the_owner_and_a_real_status(client: TestClient) -> None:
    job = _wait_ready(client, _upload(client, _gzip(SOURCE)).json()["id"])

    assert client.get(f"{BASE}/{job['id']}", params={"after": "queued", "ahead": 0}, headers=JANE).status_code == 404
    assert client.get(f"{BASE}/{job['id']}", params={"after": "exploded"}, headers=ADMIN).status_code == 422
    assert client.get(f"{BASE}/{job['id']}", params={"after": "queued", "ahead": -1}, headers=ADMIN).status_code == 422
    assert client.get(f"{BASE}/{job['id']}", params={"after": "queued", "ahead": 0}, headers=ADMIN).json()["status"] == "ready"


def test_a_page_waiting_in_line_is_held_until_its_place_moves(client: TestClient, gate: Gate) -> None:
    gate.open = False
    first_id = _upload(client, _gzip(SOURCE)).json()["id"]
    for _ in range(300):
        if client.get(f"{BASE}/{first_id}", headers=ADMIN).json()["status"] == "rendering":
            break
        time.sleep(0.01)
    second = _upload(client, _gzip(SOURCE)).json()
    assert (second["status"], second["queue_position"]) == ("queued", 1)
    opener = threading.Timer(0.3, lambda: setattr(gate, "open", True))
    opener.start()
    started = time.monotonic()

    moved = client.get(f"{BASE}/{second['id']}", params={"after": "queued", "ahead": 1}, headers=ADMIN).json()

    waited = time.monotonic() - started
    assert (moved["status"], moved["queue_position"]) != ("queued", 1)
    assert 0.25 <= waited < 2


def test_every_export_prints_with_the_one_shared_renderer(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    import asyncio

    from app.core.draft_pdf_exports import ExportOwner
    from app.models.draft_pdf_export import DraftPdfSource

    class SharedRenderer:
        def __init__(self) -> None:
            self.documents: list[str] = []

        async def render(self, document_html: str, destination: Path) -> None:
            self.documents.append(document_html)
            destination.write_bytes(b"%PDF-1.7 raw")

    shared = SharedRenderer()
    monkeypatch.setattr(routes, "get_draft_pdf_renderer", lambda: shared)
    monkeypatch.setattr(routes.tempfile, "gettempdir", lambda: str(tmp_path))
    owner = ExportOwner(tenant_id="tenant-harbor", user_id="user-admin", display_name="Synthetic Admin")

    async def export_once() -> None:
        routes.get_draft_pdf_export_service().submit(owner, DraftPdfSource(**SOURCE))
        for _ in range(200):
            if shared.documents:
                return
            await asyncio.sleep(0.01)

    routes.get_draft_pdf_export_service.cache_clear()
    try:
        asyncio.run(export_once())
    finally:
        routes.get_draft_pdf_export_service.cache_clear()

    assert len(shared.documents) == 1
    assert "Lease" in shared.documents[0]


# --- The renderer's start and stop in the app's lifespan ------------------------


class _LifespanStore:
    class _Budget:
        def abandon_started_permits(self) -> int:
            return 0

    usage_budget_repository = _Budget()

    def __init__(self, events: list[str] | None = None) -> None:
        self.events = events if events is not None else []

    def resume_identity_cleanup_jobs(self) -> int:
        return 0

    def close(self) -> None:
        self.events.append("store closed")


def _run_lifespan(monkeypatch: pytest.MonkeyPatch, during=None, events: list[str] | None = None) -> None:  # noqa: ANN001
    import asyncio

    import app.main as main_module

    store = _LifespanStore(events)
    monkeypatch.setattr(main_module, "get_store", lambda: store)

    async def idle_scheduler() -> None:
        await asyncio.Event().wait()

    monkeypatch.setattr(main_module, "scheduler_loop", idle_scheduler)

    async def exercise() -> None:
        async with main_module.lifespan(main_module.app):
            if during is not None:
                await during()

    asyncio.run(exercise())


def test_the_app_starts_the_renderer_at_boot_and_stops_it_after_the_start_has_ended(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import asyncio

    events: list[str] = []
    starting = asyncio.Event()

    async def slow_start() -> None:
        events.append("start")
        starting.set()
        try:
            await asyncio.Event().wait()
        except asyncio.CancelledError:
            events.append("start canceled")
            raise
        finally:
            events.append("start ended")

    async def stop() -> None:
        events.append("stop")

    monkeypatch.setattr(routes, "start_draft_pdf_renderer", slow_start)
    monkeypatch.setattr(routes, "stop_draft_pdf_renderer", stop)
    # Outside the test runner, as in a real deployment.
    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)

    async def while_running() -> None:
        await asyncio.wait_for(starting.wait(), 1)

    _run_lifespan(monkeypatch, while_running)

    # A shutdown while the browser is still starting waits for that start to
    # end before stopping, so nothing it started is left behind.
    assert events == ["start", "start canceled", "start ended", "stop"]


def test_under_the_test_runner_no_browser_is_started_but_shutdown_still_stops_one(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []

    async def start() -> None:
        events.append("start")

    async def stop() -> None:
        events.append("stop")

    monkeypatch.setattr(routes, "start_draft_pdf_renderer", start)
    monkeypatch.setattr(routes, "stop_draft_pdf_renderer", stop)

    _run_lifespan(monkeypatch)

    assert events == ["stop"]


def test_the_shared_renderer_is_warmed_and_closed_by_the_start_and_stop_hooks(monkeypatch: pytest.MonkeyPatch) -> None:
    import asyncio
    from functools import lru_cache

    class FakeRenderer:
        def __init__(self) -> None:
            self.calls: list[str] = []

        async def warm(self) -> None:
            self.calls.append("warm")

        async def close(self) -> None:
            self.calls.append("close")

    renderer = FakeRenderer()
    made = lru_cache(maxsize=1)(lambda: renderer)
    monkeypatch.setattr(routes, "get_draft_pdf_renderer", made)

    asyncio.run(routes.stop_draft_pdf_renderer())
    # Stopping a renderer that was never made does not make one.
    assert made.cache_info().currsize == 0

    asyncio.run(routes.start_draft_pdf_renderer())
    asyncio.run(routes.stop_draft_pdf_renderer())
    assert renderer.calls == ["warm", "close"]


def test_shutdown_lets_audit_records_land_before_the_store_they_write_to_closes(monkeypatch: pytest.MonkeyPatch) -> None:
    events: list[str] = []

    async def stop_exports() -> None:
        events.append("exports stopped")

    async def stop_renderer() -> None:
        events.append("renderer stopped")

    monkeypatch.setattr(routes, "stop_draft_pdf_exports", stop_exports)
    monkeypatch.setattr(routes, "stop_draft_pdf_renderer", stop_renderer)

    _run_lifespan(monkeypatch, events=events)

    assert events == ["exports stopped", "renderer stopped", "store closed"]


def test_the_export_service_is_closed_by_the_stop_hook_only_if_it_was_made(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    import asyncio
    from functools import lru_cache

    class FakeService:
        def __init__(self, error: Exception | None = None) -> None:
            self.closed = 0
            self.error = error

        async def close(self) -> None:
            self.closed += 1
            if self.error is not None:
                raise self.error

    service = FakeService()
    made = lru_cache(maxsize=1)(lambda: service)
    monkeypatch.setattr(routes, "get_draft_pdf_export_service", made)

    asyncio.run(routes.stop_draft_pdf_exports())
    # Stopping a service that was never made does not make one.
    assert made.cache_info().currsize == 0

    made()
    asyncio.run(routes.stop_draft_pdf_exports())
    assert service.closed == 1

    # A close that fails is logged; the rest of shutdown goes on.
    failing = FakeService(RuntimeError("synthetic close failure"))
    monkeypatch.setattr(routes, "get_draft_pdf_export_service", lru_cache(maxsize=1)(lambda: failing))
    routes.get_draft_pdf_export_service()
    with caplog.at_level("ERROR"):
        asyncio.run(routes.stop_draft_pdf_exports())
    assert failing.closed == 1
    assert any("PDF export" in record.getMessage() for record in caplog.records)



def test_a_plain_source_past_the_limit_is_refused(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(routes, "get_settings", lambda: SimpleNamespace(draft_pdf_export_source_max_mb=1))

    response = _upload(client, json.dumps({**SOURCE, "body_html": "x" * (2 * 1024 * 1024)}).encode())

    assert response.status_code == 413
    assert response.json()["detail"] == "This document is larger than the 1 MB PDF export limit."


@pytest.mark.parametrize("packed", [True, False], ids=["gzip", "plain"])
def test_an_upload_is_read_and_inflated_piece_by_piece(packed: bool) -> None:
    """The upload is never held whole beside what it inflates to: reading it
    peaks near the inflated source plus the parsed document (2x the source)."""
    import base64
    import os
    import tempfile
    import tracemalloc

    body = json.dumps({**SOURCE, "body_html": base64.b64encode(os.urandom(12 * 1024 * 1024)).decode()}).encode()
    size = len(body)
    upload = tempfile.SpooledTemporaryFile(max_size=1024 * 1024)
    upload.write(gzip.compress(body, 1) if packed else body)
    upload.seek(0)
    del body
    tracemalloc.start()
    try:
        source = routes._read_source(upload, 64 * 1024 * 1024, "too large")
        peak = tracemalloc.get_traced_memory()[1]
    finally:
        tracemalloc.stop()

    assert source.title == SOURCE["title"]
    assert peak < 2.3 * size, f"peak {peak / size:.2f}x the source"


def test_only_one_upload_is_read_at_a_time(monkeypatch: pytest.MonkeyPatch) -> None:
    """Reading a source takes 2-5x its size; uploads arriving together are read
    one after another, so their peaks never add up."""
    import io

    reading: list[int] = []
    most: list[int] = []

    def slow_inflated(upload, limit, too_large):  # noqa: ANN001, ANN202
        reading.append(1)
        most.append(len(reading))
        time.sleep(0.05)
        reading.pop()
        return bytearray(json.dumps(SOURCE).encode())

    monkeypatch.setattr(routes, "_inflated", slow_inflated)
    threads = [threading.Thread(target=routes._read_source, args=(io.BytesIO(b""), 1024, "too large")) for _ in range(4)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert most and max(most) == 1


@pytest.mark.parametrize("packed", [True, False], ids=["gzip", "plain"])
def test_an_upload_past_the_limit_is_refused_before_it_is_read(packed: bool) -> None:
    import tempfile
    import tracemalloc

    from fastapi import HTTPException

    body = json.dumps({**SOURCE, "body_html": "x" * (40 * 1024 * 1024)}).encode()
    upload = tempfile.SpooledTemporaryFile(max_size=1024 * 1024)
    upload.write(gzip.compress(body, 1) if packed else body)
    upload.seek(0)
    del body
    tracemalloc.start()
    try:
        with pytest.raises(HTTPException) as refused:
            routes._read_source(upload, 32 * 1024 * 1024, "This document is larger than the 32 MB PDF export limit.")
        peak = tracemalloc.get_traced_memory()[1]
    finally:
        tracemalloc.stop()

    assert refused.value.status_code == 413
    assert refused.value.detail == "This document is larger than the 32 MB PDF export limit."
    # A piece or two at a time, never the 32 MB it would take to hold what is allowed.
    assert peak < 5 * 1024 * 1024, f"{peak / 1e6:.1f} MB held to refuse it"


def test_a_gzip_upload_that_understates_its_size_is_still_stopped_at_the_limit() -> None:
    import tempfile

    from fastapi import HTTPException

    packed = bytearray(gzip.compress(json.dumps({**SOURCE, "body_html": "x" * (3 * 1024 * 1024)}).encode()))
    packed[-4:] = (100).to_bytes(4, "little")  # gzip's own length field, which only the sender writes
    upload = tempfile.SpooledTemporaryFile(max_size=1024 * 1024)
    upload.write(packed)
    upload.seek(0)

    with pytest.raises(HTTPException) as refused:
        routes._read_source(upload, 1024 * 1024, "too large")

    assert refused.value.status_code == 413


def test_any_gzip_upload_inflates_whole_however_its_pieces_fall(monkeypatch: pytest.MonkeyPatch) -> None:
    import io
    import random

    rng = random.Random(7)
    for piece in (1, 7, 64, 258, 1000):
        monkeypatch.setattr(routes, "_PIECE", piece)
        for _ in range(40):
            # Long repeats and random runs, so pieces end inside long matches too.
            body = b"".join(
                bytes([rng.randrange(256)]) * rng.randrange(1, 3000) if rng.random() < 0.5 else rng.randbytes(rng.randrange(1, 300))
                for _ in range(rng.randrange(1, 30))
            )
            packed = gzip.compress(body, rng.choice((1, 6, 9)))
            assert b"".join(routes._pieces(io.BytesIO(packed), True)) == body
