from __future__ import annotations

import asyncio
import threading
from pathlib import Path

import pytest

from app.core.draft_pdf_exports import (
    DraftPdfExportBusy,
    DraftPdfExportLimit,
    DraftPdfExportNotFound,
    DraftPdfExportNotReady,
    DraftPdfExportService,
    ExportLimits,
    ExportOwner,
)
from app.core.draft_pdf_render import PdfRenderError
from app.core.pdf_archival import ArchivalMetadata, ArchivalSummary
from app.models.draft_pdf_export import DraftPdfExportJob, DraftPdfSource

JORDAN = ExportOwner(tenant_id="tenant-harbor", user_id="user-jordan", display_name="Jordan Avery")
CASEY = ExportOwner(tenant_id="tenant-harbor", user_id="user-casey", display_name="Casey Lin")
OTHER_TENANT_JORDAN = ExportOwner(tenant_id="tenant-other", user_id="user-jordan", display_name="Jordan Avery")

SOURCE = DraftPdfSource(
    title="Synthetic Harbor Lease",
    lang="en-US",
    body_html='<div class="draft-print-root"><h1>Lease</h1></div>',
    css="h1 { color: #111; }",
)


class FakeRenderer:
    def __init__(self, *, gated: bool = False, error: Exception | None = None) -> None:
        self.gate = asyncio.Event() if gated else None
        self.error = error
        self.documents: list[str] = []
        self.canceled = False

    async def __call__(self, document_html: str, destination: Path) -> None:
        self.documents.append(document_html)
        try:
            if self.gate is not None:
                await self.gate.wait()
        except asyncio.CancelledError:
            self.canceled = True
            raise
        if self.error is not None:
            raise self.error
        destination.write_bytes(b"%PDF-1.7 raw")


class FakeFinisher:
    def __init__(self) -> None:
        self.metadata: list[ArchivalMetadata] = []

    def __call__(self, source: Path, destination: Path, metadata: ArchivalMetadata) -> ArchivalSummary:
        assert source.read_bytes() == b"%PDF-1.7 raw"
        self.metadata.append(metadata)
        destination.write_bytes(b"%PDF-1.7 finished")
        return ArchivalSummary(page_count=12, bookmark_count=3, size_bytes=destination.stat().st_size)


class Clock:
    def __init__(self) -> None:
        self.now = 1_000.0

    def __call__(self) -> float:
        return self.now


def _service(
    tmp_path: Path,
    renderer: FakeRenderer,
    *,
    concurrency: int = 1,
    queue_max: int = 8,
    per_user_active: int = 2,
    timeout_seconds: float = 60,
    retention_seconds: float = 900,
    clock: Clock | None = None,
    finisher: FakeFinisher | None = None,
) -> DraftPdfExportService:
    return DraftPdfExportService(
        tmp_path / "exports",
        ExportLimits(
            concurrency=concurrency,
            queue_max=queue_max,
            per_user_active=per_user_active,
            timeout_seconds=timeout_seconds,
            retention_seconds=retention_seconds,
        ),
        render=renderer,
        finish=finisher or FakeFinisher(),
        font_css=lambda: "/* bundled faces */",
        clock=clock or Clock(),
    )


# Waits below are bounds that only end a broken test; no outcome depends on them.


async def _settle(service: DraftPdfExportService, owner: ExportOwner, job_id: str) -> DraftPdfExportJob:
    for _ in range(3000):
        job = service.status(owner, job_id)
        if job.status not in {"queued", "rendering", "finishing"}:
            return job
        await asyncio.sleep(0.01)
    raise AssertionError("export never finished")


async def _until(predicate) -> None:  # noqa: ANN001
    for _ in range(3000):
        if predicate():
            return
        await asyncio.sleep(0.01)
    raise AssertionError("condition never held")


def test_a_queued_export_becomes_a_ready_archival_pdf(tmp_path: Path) -> None:
    renderer = FakeRenderer()
    finisher = FakeFinisher()
    service = _service(tmp_path, renderer, finisher=finisher)
    announced: list[DraftPdfExportJob] = []

    async def scenario() -> None:
        async def on_ready(job: DraftPdfExportJob) -> None:
            announced.append(job)

        queued = service.submit(JORDAN, SOURCE, on_ready=on_ready)
        assert queued.status == "queued"
        done = await _settle(service, JORDAN, queued.id)

        assert done.status == "ready"
        assert done.page_count == 12
        assert done.bookmark_count == 3
        assert done.conformance == "PDF/A-2b"
        assert done.size_bytes == len(b"%PDF-1.7 finished")
        path, filename = service.ready_file(JORDAN, queued.id)
        assert path.read_bytes() == b"%PDF-1.7 finished"
        assert filename == "synthetic-harbor-lease.pdf"
        assert not (path.parent / "render.pdf").exists()
        assert announced == [done]

    asyncio.run(scenario())
    document = renderer.documents[0]
    assert '<div class="draft-print-root"><h1>Lease</h1></div>' in document
    assert "/* bundled faces */" in document
    assert finisher.metadata[0].title == "Synthetic Harbor Lease"
    assert finisher.metadata[0].author == "Jordan Avery"
    assert finisher.metadata[0].lang == "en-US"
    assert finisher.metadata[0].headings == ("Lease",)


def test_no_one_else_can_see_or_take_an_export(tmp_path: Path) -> None:
    service = _service(tmp_path, FakeRenderer())

    async def scenario() -> None:
        job = service.submit(JORDAN, SOURCE)
        await _settle(service, JORDAN, job.id)
        for stranger in (CASEY, OTHER_TENANT_JORDAN):
            with pytest.raises(DraftPdfExportNotFound):
                service.status(stranger, job.id)
            with pytest.raises(DraftPdfExportNotFound):
                service.ready_file(stranger, job.id)
            with pytest.raises(DraftPdfExportNotFound):
                service.discard(stranger, job.id)
        assert service.status(JORDAN, job.id).status == "ready"

    asyncio.run(scenario())


def test_exports_wait_their_turn_and_say_how_many_are_ahead(tmp_path: Path) -> None:
    renderer = FakeRenderer(gated=True)
    service = _service(tmp_path, renderer, concurrency=1, per_user_active=3)

    async def scenario() -> None:
        first = service.submit(JORDAN, SOURCE)
        await _until(lambda: service.status(JORDAN, first.id).status == "rendering")
        second = service.submit(CASEY, SOURCE)
        await asyncio.sleep(0.02)

        waiting = service.status(CASEY, second.id)
        assert waiting.status == "queued"
        assert waiting.queue_position == 1
        assert len(renderer.documents) == 1

        third = service.submit(CASEY, SOURCE)
        assert service.status(CASEY, third.id).queue_position == 2

        renderer.gate.set()
        assert (await _settle(service, JORDAN, first.id)).status == "ready"
        assert (await _settle(service, CASEY, second.id)).status == "ready"
        assert (await _settle(service, CASEY, third.id)).status == "ready"

    asyncio.run(scenario())


def test_one_person_cannot_fill_the_queue(tmp_path: Path) -> None:
    renderer = FakeRenderer(gated=True)
    service = _service(tmp_path, renderer, per_user_active=2)

    async def scenario() -> None:
        service.submit(JORDAN, SOURCE)
        service.submit(JORDAN, SOURCE)
        with pytest.raises(DraftPdfExportLimit):
            service.submit(JORDAN, SOURCE)
        assert service.submit(CASEY, SOURCE).status == "queued"
        renderer.gate.set()

    asyncio.run(scenario())


def test_a_full_queue_turns_new_exports_away(tmp_path: Path) -> None:
    renderer = FakeRenderer(gated=True)
    service = _service(tmp_path, renderer, queue_max=1, per_user_active=5)

    async def scenario() -> None:
        first = service.submit(JORDAN, SOURCE)
        await _until(lambda: service.status(JORDAN, first.id).status == "rendering")
        service.submit(JORDAN, SOURCE)
        with pytest.raises(DraftPdfExportBusy):
            service.submit(CASEY, SOURCE)
        renderer.gate.set()

    asyncio.run(scenario())


def test_canceling_stops_the_render_and_removes_its_files(tmp_path: Path) -> None:
    renderer = FakeRenderer(gated=True)
    service = _service(tmp_path, renderer)

    async def scenario() -> None:
        job = service.submit(JORDAN, SOURCE)
        await _until(lambda: bool(renderer.documents))
        workdir = tmp_path / "exports" / job.id
        assert workdir.is_dir()

        service.discard(JORDAN, job.id)
        await _until(lambda: renderer.canceled)

        assert not workdir.exists()
        with pytest.raises(DraftPdfExportNotFound):
            service.status(JORDAN, job.id)

    asyncio.run(scenario())


def test_canceling_a_queued_export_frees_its_place(tmp_path: Path) -> None:
    renderer = FakeRenderer(gated=True)
    service = _service(tmp_path, renderer, per_user_active=2)

    async def scenario() -> None:
        first = service.submit(JORDAN, SOURCE)
        await _until(lambda: service.status(JORDAN, first.id).status == "rendering")
        second = service.submit(JORDAN, SOURCE)
        service.discard(JORDAN, second.id)

        assert not (tmp_path / "exports" / second.id).exists()
        assert service.submit(JORDAN, SOURCE).status == "queued"
        renderer.gate.set()

    asyncio.run(scenario())


@pytest.mark.parametrize(
    ("error", "message"),
    [
        (
            PdfRenderError("The PDF renderer could not lay out this document."),
            "The PDF renderer could not lay out this document.",
        ),
        (RuntimeError("/srv/secret/path exploded"), "The PDF could not be built. Try again."),
    ],
)
def test_a_failed_render_says_why_without_leaking_internals(tmp_path: Path, error: Exception, message: str) -> None:
    service = _service(tmp_path, FakeRenderer(error=error))

    async def scenario() -> None:
        job = service.submit(JORDAN, SOURCE)
        done = await _settle(service, JORDAN, job.id)
        assert done.status == "failed"
        assert done.error == message
        with pytest.raises(DraftPdfExportNotReady):
            service.ready_file(JORDAN, job.id)

    asyncio.run(scenario())


def test_a_render_that_runs_past_the_deadline_is_stopped(tmp_path: Path) -> None:
    renderer = FakeRenderer(gated=True)
    service = _service(tmp_path, renderer, timeout_seconds=0.05)

    async def scenario() -> None:
        job = service.submit(JORDAN, SOURCE)
        done = await _settle(service, JORDAN, job.id)
        assert done.status == "failed"
        assert done.error == (
            "The PDF took longer than 1 minute to build, so it was stopped. "
            "Try exporting the document in parts."
        )
        assert renderer.canceled

    asyncio.run(scenario())


def test_an_audit_failure_never_loses_the_pdf(tmp_path: Path) -> None:
    service = _service(tmp_path, FakeRenderer())

    async def scenario() -> None:
        async def on_ready(_job: DraftPdfExportJob) -> None:
            raise RuntimeError("audit store offline")

        job = service.submit(JORDAN, SOURCE, on_ready=on_ready)
        assert (await _settle(service, JORDAN, job.id)).status == "ready"

    asyncio.run(scenario())


def test_finished_exports_expire_after_the_retention_window(tmp_path: Path) -> None:
    clock = Clock()
    service = _service(tmp_path, FakeRenderer(), retention_seconds=900, clock=clock)

    async def scenario() -> None:
        job = service.submit(JORDAN, SOURCE)
        await _settle(service, JORDAN, job.id)
        clock.now += 900
        assert service.status(JORDAN, job.id).status == "ready"
        clock.now += 1
        with pytest.raises(DraftPdfExportNotFound):
            service.status(JORDAN, job.id)
        assert not (tmp_path / "exports" / job.id).exists()

    asyncio.run(scenario())


def test_a_restarted_service_clears_files_left_by_an_earlier_process(tmp_path: Path) -> None:
    leftover = tmp_path / "exports" / "pdf-stale"
    leftover.mkdir(parents=True)
    (leftover / "export.pdf").write_bytes(b"%PDF-1.7 old")
    # A renderer's private folder and a waiting export's document, left by a crash.
    (leftover / "pages-left").mkdir()
    (leftover / "pages-left" / "document.html").write_text("<p>Synthetic</p>")
    (leftover / "source.html").write_text("<p>Synthetic</p>")

    _service(tmp_path, FakeRenderer())

    assert not leftover.exists()


def test_a_service_can_start_in_a_folder_that_does_not_exist_yet(tmp_path: Path) -> None:
    root = tmp_path / "nested" / "exports"

    DraftPdfExportService(
        root,
        ExportLimits(concurrency=1, queue_max=1, per_user_active=1, timeout_seconds=60, retention_seconds=60),
        render=FakeRenderer(),
        finish=FakeFinisher(),
        font_css=lambda: "",
    )

    assert root.is_dir()


# --- Following an export as it moves ---------------------------------------------


def test_a_follower_hears_the_moment_its_export_moves_on(tmp_path: Path) -> None:
    renderer = FakeRenderer(gated=True)
    service = _service(tmp_path, renderer)

    async def scenario() -> None:
        job = service.submit(JORDAN, SOURCE)
        await _until(lambda: service.status(JORDAN, job.id).status == "rendering")
        follower = asyncio.create_task(service.follow(JORDAN, job.id, after="rendering", ahead=None, timeout=30))
        await asyncio.sleep(0.05)
        assert not follower.done()

        renderer.gate.set()
        moved = await asyncio.wait_for(follower, 1)

        assert moved.status in {"finishing", "ready"}

    asyncio.run(scenario())


def test_a_follower_already_behind_hears_at_once(tmp_path: Path) -> None:
    service = _service(tmp_path, FakeRenderer())

    async def scenario() -> None:
        job = service.submit(JORDAN, SOURCE)
        await _settle(service, JORDAN, job.id)

        current = await asyncio.wait_for(service.follow(JORDAN, job.id, after="queued", ahead=0, timeout=30), 1)

        assert current.status == "ready"
        assert current.page_count == 12

    asyncio.run(scenario())


def test_a_follower_with_no_news_hears_back_when_its_wait_ends(tmp_path: Path) -> None:
    renderer = FakeRenderer(gated=True)
    service = _service(tmp_path, renderer)

    async def scenario() -> None:
        job = service.submit(JORDAN, SOURCE)
        await _until(lambda: service.status(JORDAN, job.id).status == "rendering")

        current = await service.follow(JORDAN, job.id, after="rendering", ahead=None, timeout=0.05)

        assert current.status == "rendering"
        renderer.gate.set()

    asyncio.run(scenario())


def test_a_queued_follower_hears_when_its_place_in_line_moves(tmp_path: Path) -> None:
    renderer = FakeRenderer(gated=True)
    service = _service(tmp_path, renderer, per_user_active=3)

    async def scenario() -> None:
        first = service.submit(JORDAN, SOURCE)
        await _until(lambda: service.status(JORDAN, first.id).status == "rendering")
        second = service.submit(JORDAN, SOURCE)
        third = service.submit(JORDAN, SOURCE)
        assert service.status(JORDAN, third.id).queue_position == 2
        follower = asyncio.create_task(service.follow(JORDAN, third.id, after="queued", ahead=2, timeout=30))
        await asyncio.sleep(0.05)
        assert not follower.done()

        service.discard(JORDAN, second.id)
        moved = await asyncio.wait_for(follower, 1)

        assert (moved.status, moved.queue_position) == ("queued", 1)
        renderer.gate.set()

    asyncio.run(scenario())


def test_a_follower_of_a_canceled_export_is_told_it_is_gone(tmp_path: Path) -> None:
    renderer = FakeRenderer(gated=True)
    service = _service(tmp_path, renderer)

    async def scenario() -> None:
        job = service.submit(JORDAN, SOURCE)
        await _until(lambda: service.status(JORDAN, job.id).status == "rendering")
        follower = asyncio.create_task(service.follow(JORDAN, job.id, after="rendering", ahead=None, timeout=30))
        await asyncio.sleep(0.05)

        service.discard(JORDAN, job.id)

        with pytest.raises(DraftPdfExportNotFound):
            await asyncio.wait_for(follower, 1)

    asyncio.run(scenario())


def test_no_one_else_can_follow_an_export(tmp_path: Path) -> None:
    service = _service(tmp_path, FakeRenderer())

    async def scenario() -> None:
        job = service.submit(JORDAN, SOURCE)
        for stranger in (CASEY, OTHER_TENANT_JORDAN):
            with pytest.raises(DraftPdfExportNotFound):
                await service.follow(stranger, job.id, after="queued", ahead=0, timeout=0.05)

    asyncio.run(scenario())


def test_an_export_is_ready_to_download_only_once_its_audit_record_is_written(tmp_path: Path) -> None:
    # The page hears "ready" at once and downloads the file, so the record of
    # the export has to exist by then: no one can hold a PDF the audit trail
    # does not show yet.
    service = _service(tmp_path, FakeRenderer())
    audit_store = asyncio.Event()
    writing = asyncio.Event()
    recorded: list[str] = []

    async def scenario() -> None:
        async def on_ready(job: DraftPdfExportJob) -> None:
            writing.set()
            await audit_store.wait()
            recorded.append(job.id)

        job = service.submit(JORDAN, SOURCE, on_ready=on_ready)
        await asyncio.wait_for(writing.wait(), 30)
        assert service.status(JORDAN, job.id).status == "finishing"
        with pytest.raises(DraftPdfExportNotReady):
            service.ready_file(JORDAN, job.id)
        heard = asyncio.create_task(service.follow(JORDAN, job.id, after="finishing", ahead=None, timeout=5))
        await asyncio.sleep(0.05)
        assert not heard.done()

        audit_store.set()
        assert (await heard).status == "ready"
        assert recorded == [job.id]

    asyncio.run(scenario())


def test_an_export_canceled_while_its_record_is_written_is_still_recorded(tmp_path: Path) -> None:
    # The PDF was built for this person; once the record is being written it
    # is finished, so the audit trail never misses a file that existed.
    service = _service(tmp_path, FakeRenderer())
    audit_store = asyncio.Event()
    writing = asyncio.Event()
    recorded: list[str] = []

    async def scenario() -> None:
        async def on_ready(job: DraftPdfExportJob) -> None:
            writing.set()
            await audit_store.wait()
            recorded.append(job.id)

        job = service.submit(JORDAN, SOURCE, on_ready=on_ready)
        await asyncio.wait_for(writing.wait(), 30)

        service.discard(JORDAN, job.id)
        audit_store.set()
        await _until(lambda: recorded == [job.id])

    asyncio.run(scenario())


@pytest.mark.parametrize(
    ("renderer", "finished"),
    [(FakeRenderer(), "ready"), (FakeRenderer(error=PdfRenderError("The PDF renderer stopped.")), "failed")],
)
def test_a_follower_of_a_finished_export_hears_at_once(tmp_path: Path, renderer: FakeRenderer, finished: str) -> None:
    # A finished export never changes again, so there is nothing to wait for.
    service = _service(tmp_path, renderer)

    async def scenario() -> None:
        job = service.submit(JORDAN, SOURCE)
        assert (await _settle(service, JORDAN, job.id)).status == finished

        current = await asyncio.wait_for(service.follow(JORDAN, job.id, after=finished, ahead=None, timeout=30), 1)

        assert current.status == finished

    asyncio.run(scenario())


def test_a_follower_hears_the_moment_its_export_fails(tmp_path: Path) -> None:
    renderer = FakeRenderer(gated=True, error=PdfRenderError("The PDF renderer stopped while laying out pages."))
    service = _service(tmp_path, renderer)

    async def scenario() -> None:
        job = service.submit(JORDAN, SOURCE)
        await _until(lambda: service.status(JORDAN, job.id).status == "rendering")
        follower = asyncio.create_task(service.follow(JORDAN, job.id, after="rendering", ahead=None, timeout=30))
        await asyncio.sleep(0.05)
        assert not follower.done()

        renderer.gate.set()
        moved = await asyncio.wait_for(follower, 1)

        assert moved.status == "failed"
        assert moved.error == "The PDF renderer stopped while laying out pages."

    asyncio.run(scenario())


def test_a_queued_follower_hears_the_moment_its_render_starts(tmp_path: Path) -> None:
    renderer = FakeRenderer(gated=True)
    service = _service(tmp_path, renderer)

    async def scenario() -> None:
        job = service.submit(JORDAN, SOURCE)
        assert (job.status, job.queue_position) == ("queued", 0)

        moved = await asyncio.wait_for(service.follow(JORDAN, job.id, after="queued", ahead=0, timeout=30), 1)

        assert moved.status == "rendering"
        renderer.gate.set()

    asyncio.run(scenario())


class GatedFinisher(FakeFinisher):
    """Holds the archival step until the test lets it go."""

    def __init__(self) -> None:
        super().__init__()
        self.gate = threading.Event()

    def __call__(self, source: Path, destination: Path, metadata: ArchivalMetadata) -> ArchivalSummary:
        self.gate.wait(5)
        return super().__call__(source, destination, metadata)


def test_a_follower_hears_each_step_from_rendering_to_finishing_to_ready(tmp_path: Path) -> None:
    renderer = FakeRenderer(gated=True)
    finisher = GatedFinisher()
    service = _service(tmp_path, renderer, finisher=finisher)

    async def scenario() -> None:
        job = service.submit(JORDAN, SOURCE)
        await _until(lambda: service.status(JORDAN, job.id).status == "rendering")
        follower = asyncio.create_task(service.follow(JORDAN, job.id, after="rendering", ahead=None, timeout=30))
        await asyncio.sleep(0.05)
        assert not follower.done()

        renderer.gate.set()
        finishing = await asyncio.wait_for(follower, 1)
        follower = asyncio.create_task(service.follow(JORDAN, job.id, after="finishing", ahead=None, timeout=30))
        await asyncio.sleep(0.05)
        waiting_while_finishing = not follower.done()
        finisher.gate.set()
        ready = await asyncio.wait_for(follower, 1)

        assert finishing.status == "finishing"
        assert waiting_while_finishing
        assert (ready.status, ready.page_count) == ("ready", 12)

    asyncio.run(scenario())


class FirstThenGatedRenderer(FakeRenderer):
    """Renders the first export at once; every later one waits for the gate."""

    def __init__(self) -> None:
        super().__init__(gated=True)
        self.calls = 0

    async def __call__(self, document_html: str, destination: Path) -> None:
        self.calls += 1
        if self.calls == 1:
            destination.write_bytes(b"%PDF-1.7 raw")
            return
        await super().__call__(document_html, destination)


def test_an_audit_record_that_never_finishes_holds_up_no_one(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    # A stuck audit store must not hold the PDF at "finishing" forever, keep
    # its owner at the limit of exports in progress, or count as an export
    # ahead of anyone else in the queue. Like a record that fails, it is
    # logged and the person gets the PDF; the record lands if the store does.
    import app.core.draft_pdf_exports as exports_module

    monkeypatch.setattr(exports_module, "_RECORD_SECONDS", 0.2)
    renderer = FirstThenGatedRenderer()
    service = _service(tmp_path, renderer, concurrency=1, per_user_active=2)
    store_stuck = asyncio.Event()
    writing = asyncio.Event()
    seen: dict[str, object] = {}
    late: list[str] = []

    async def scenario() -> None:
        async def on_ready(_job: DraftPdfExportJob) -> None:
            writing.set()
            await store_stuck.wait()

        job = service.submit(JORDAN, SOURCE, on_ready=on_ready)
        late.append(job.id)
        await asyncio.wait_for(writing.wait(), 30)
        casey_rendering = service.submit(CASEY, SOURCE)
        await _until(lambda: service.status(CASEY, casey_rendering.id).status == "rendering")
        casey_queued = service.submit(CASEY, SOURCE)
        seen["queue position"] = service.status(CASEY, casey_queued.id).queue_position

        assert (await _settle(service, JORDAN, job.id)).status == "ready"
        seen["file"] = service.ready_file(JORDAN, job.id)[0].read_bytes()
        seen["Jordan may export again"] = [service.submit(JORDAN, SOURCE).status for _ in range(2)] == ["queued"] * 2
        renderer.gate.set()
        store_stuck.set()

    with caplog.at_level("ERROR", logger="aperture.drafts.pdf"):
        asyncio.run(scenario())

    assert seen == {"queue position": 1, "file": b"%PDF-1.7 finished", "Jordan may export again": True}
    # The operator learns which export's record was late.
    assert [record.getMessage() for record in caplog.records if record.levelname == "ERROR"] == [
        f"Draft PDF export {late[0]}: its audit record took longer than 0.2 s; the PDF is delivered "
        "and the record is still being written"
    ]


class _Records:
    """An audit store whose writes finish when told to, and that notes each one."""

    def __init__(self) -> None:
        self.writing = asyncio.Event()
        self.may_finish = asyncio.Event()
        self.written: list[str] = []

    async def __call__(self, job: DraftPdfExportJob) -> None:
        self.writing.set()
        await self.may_finish.wait()
        self.written.append(job.id)


def test_closing_waits_for_an_audit_record_still_being_written(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # The person already has the PDF (the record outlasted its bound); at
    # shutdown the record is still waited for, so it lands before the store
    # it writes to closes.
    import app.core.draft_pdf_exports as exports_module

    monkeypatch.setattr(exports_module, "_RECORD_SECONDS", 0.05)
    service = _service(tmp_path, FakeRenderer())
    records = _Records()
    seen: dict[str, object] = {}

    async def scenario() -> None:
        job = service.submit(JORDAN, SOURCE, on_ready=records)
        assert (await _settle(service, JORDAN, job.id)).status == "ready"
        closing = asyncio.create_task(service.close())
        await asyncio.sleep(0.05)
        seen["closed before the record"] = closing.done()
        records.may_finish.set()
        await asyncio.wait_for(closing, 5)
        seen["written"] = records.written == [job.id]

    asyncio.run(scenario())

    assert seen == {"closed before the record": False, "written": True}


def test_closing_never_waits_long_on_a_record_that_will_not_finish(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    import time

    import app.core.draft_pdf_exports as exports_module

    monkeypatch.setattr(exports_module, "_RECORD_SECONDS", 0.05)
    monkeypatch.setattr(exports_module, "_CLOSE_SECONDS", 0.2)
    service = _service(tmp_path, FakeRenderer())
    records = _Records()
    seen: dict[str, object] = {}

    async def scenario() -> None:
        job = service.submit(JORDAN, SOURCE, on_ready=records)
        seen["job"] = job.id
        await _settle(service, JORDAN, job.id)
        started = time.monotonic()
        await asyncio.wait_for(service.close(), 5)
        seen["took"] = time.monotonic() - started

    with caplog.at_level("ERROR", logger="aperture.drafts.pdf"):
        asyncio.run(scenario())

    assert seen["took"] < 2
    assert any(
        f"Draft PDF export {seen['job']}: its audit record was not written before shutdown" in record.getMessage()
        for record in caplog.records
    )


def test_closing_stops_exports_still_in_progress_and_writes_no_record_for_them(tmp_path: Path) -> None:
    # The server is stopping, so an export still building cannot be finished;
    # it is stopped at once, and no record is started for it afterwards.
    renderer = FakeRenderer(gated=True)
    service = _service(tmp_path, renderer)
    records = _Records()
    seen: dict[str, object] = {}

    async def scenario() -> None:
        job = service.submit(JORDAN, SOURCE, on_ready=records)
        await _until(lambda: service.status(JORDAN, job.id).status == "rendering")
        await asyncio.wait_for(service.close(), 5)
        seen["render canceled"] = renderer.canceled
        seen["record started"] = records.writing.is_set()

    asyncio.run(scenario())

    assert seen == {"render canceled": True, "record started": False}


# --- What a waiting export holds ---------------------------------------------------


def test_a_waiting_export_keeps_its_document_on_disk_not_in_memory(tmp_path: Path) -> None:
    import gc
    import weakref

    renderer = FakeRenderer(gated=True)
    finisher = FakeFinisher()
    service = _service(tmp_path, renderer, finisher=finisher)

    async def scenario() -> None:
        first = service.submit(JORDAN, SOURCE)
        await _until(lambda: service.status(JORDAN, first.id).status == "rendering")
        waiting = DraftPdfSource(
            title="Synthetic Waiting Brief",
            lang="fr-CA",
            body_html="<p>Waiting brief \U0001f4c4 café\r\nline two</p>",
            css="p { margin: 0; }",
        )
        held = weakref.ref(waiting)
        second = service.submit(CASEY, waiting)
        del waiting
        # While it waits for the render slot, the parsed document is let go.
        await _until(lambda: gc.collect() >= 0 and held() is None)
        assert service.status(JORDAN, first.id).status == "rendering"
        assert service.status(CASEY, second.id).status == "queued"

        renderer.gate.set()
        assert (await _settle(service, CASEY, second.id)).status == "ready"
        # It is printed exactly as it was sent.
        assert "<p>Waiting brief \U0001f4c4 café\r\nline two</p>" in renderer.documents[1]
        assert "p { margin: 0; }" in renderer.documents[1]
        assert (finisher.metadata[1].title, finisher.metadata[1].lang) == ("Synthetic Waiting Brief", "fr-CA")

    asyncio.run(scenario())


def test_canceling_while_a_waiting_document_is_written_leaves_no_folder(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import time

    import app.core.draft_pdf_exports as exports_module

    writing = threading.Event()
    real = exports_module._put_away

    def slow_put_away(source: DraftPdfSource, folder: Path) -> None:
        writing.set()
        time.sleep(0.3)  # the export is canceled and its folder removed meanwhile
        real(source, folder)

    monkeypatch.setattr(exports_module, "_put_away", slow_put_away)
    renderer = FakeRenderer()
    service = _service(tmp_path, renderer)

    async def scenario() -> None:
        job = service.submit(JORDAN, SOURCE)
        workdir = tmp_path / "exports" / job.id
        await _until(writing.is_set)
        service.discard(JORDAN, job.id)
        await asyncio.sleep(0.6)
        assert not workdir.exists()
        assert renderer.documents == []

    asyncio.run(scenario())
