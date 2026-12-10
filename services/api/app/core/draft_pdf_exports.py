"""Server-side PDF export jobs for the Drafts editor.

A thousand-page export takes from seconds to a few minutes and up to a few
GB of renderer memory, so it runs as a job instead of inside one request: the
browser uploads the print surface, polls the job, and downloads the finished
file. A follower waits on the server until the job moves on, so the page
learns at once when a job is ready. The renderer slots bound memory (one render at a time by default), the
queue and per-person caps keep one account from starving the rest, every
render has a deadline, and finished files are deleted after a short window.
An export waiting for its turn keeps its document in its own folder, not in
memory, so a full queue holds next to nothing.

All job state belongs to the API's event loop. Every public method is called
from async route handlers, and the jobs run as tasks on the same loop, so
there is exactly one writer and no lock. Jobs live in the process that
started them; the shipped image runs a single API worker.
"""

from __future__ import annotations

import asyncio
import logging
import re
import shutil
import time
import unicodedata
from collections.abc import Awaitable, Callable
from contextlib import suppress
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from app.core.draft_pdf_render import (
    PdfRenderError,
    bundled_font_css,
    heading_texts,
    print_document_html,
    render_print_document,
)
from app.core.pdf_archival import (
    PDFA_CONFORMANCE,
    ArchivalMetadata,
    ArchivalSummary,
    finish_archival_pdf,
)
from app.models.draft_pdf_export import DraftPdfExportJob, DraftPdfExportStatus, DraftPdfSource

logger = logging.getLogger("aperture.drafts.pdf")

_ACTIVE: frozenset[DraftPdfExportStatus] = frozenset({"queued", "rendering", "finishing"})
_GENERIC_FAILURE = "The PDF could not be built. Try again."
# How long a finished export waits for its audit record before the person
# gets the PDF anyway. A record that fails is logged and the PDF delivered
# (an export is never lost to the audit store); one that takes longer is
# treated the same way, so a slow or stuck store cannot hold an export at
# "finishing", count it against its owner's limit, or keep it from expiring.
# The record still lands whenever the store finishes writing it.
_RECORD_SECONDS = 30
# At shutdown, how long the service waits for exports to stop and for audit
# records still being written to land before their store closes. Short, so
# shutdown never hangs; a record not written by then is logged.
_CLOSE_SECONDS = 5
# A waiting export's document is written and read back this many characters at a time.
_PIECE = 1024 * 1024

Render = Callable[[str, Path], Awaitable[None]]
Finish = Callable[[Path, Path, ArchivalMetadata], ArchivalSummary]
OnReady = Callable[[DraftPdfExportJob], Awaitable[None]]


class DraftPdfExportNotFound(LookupError):
    """No export with that id belongs to this person."""


class DraftPdfExportNotReady(RuntimeError):
    """The export exists but has no finished file."""


class DraftPdfExportLimit(RuntimeError):
    """This person already has the most exports in progress allowed."""


class DraftPdfExportBusy(RuntimeError):
    """The queue is full."""


@dataclass(frozen=True, slots=True)
class ExportOwner:
    tenant_id: str
    user_id: str
    display_name: str


@dataclass(frozen=True, slots=True)
class ExportLimits:
    concurrency: int
    queue_max: int
    per_user_active: int
    timeout_seconds: float
    retention_seconds: float


@dataclass(slots=True)
class _Job:
    id: str
    owner: ExportOwner
    title: str
    sequence: int
    workdir: Path
    status: DraftPdfExportStatus = "queued"
    summary: ArchivalSummary | None = None
    error: str | None = None
    finished_at: float | None = None
    task: asyncio.Task[None] | None = None
    holds_slot: bool = False  # rendering or archiving; a job writing its record holds none
    # Set, then replaced, whenever this job or the queue ahead of it moves.
    moved: asyncio.Event = field(default_factory=asyncio.Event)


def export_filename(title: str) -> str:
    ascii_title = unicodedata.normalize("NFKD", title).encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_title.lower()).strip("-")[:80].rstrip("-")
    return f"{slug or 'draft'}.pdf"


class DraftPdfExportService:
    def __init__(
        self,
        root: Path,
        limits: ExportLimits,
        *,
        render: Render = render_print_document,
        finish: Finish = finish_archival_pdf,
        font_css: Callable[[], str] = bundled_font_css,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        # Files left by an earlier process can never be claimed again.
        shutil.rmtree(root, ignore_errors=True)
        root.mkdir(parents=True, exist_ok=True)
        self._root = root
        self._limits = limits
        self._render = render
        self._finish = finish
        self._font_css = font_css
        self._clock = clock
        self._slots = asyncio.Semaphore(limits.concurrency)
        self._jobs: dict[str, _Job] = {}
        self._sequence = 0
        self._records: dict[asyncio.Future[None], str] = {}  # audit records being written -> their export

    # --- public API (event loop only) ----------------------------------------

    def submit(
        self,
        owner: ExportOwner,
        source: DraftPdfSource,
        *,
        on_ready: OnReady | None = None,
    ) -> DraftPdfExportJob:
        self._sweep()
        active = [job for job in self._jobs.values() if job.status in _ACTIVE]
        if sum(job.owner == owner for job in active) >= self._limits.per_user_active:
            raise DraftPdfExportLimit
        if sum(job.status == "queued" for job in active) >= self._limits.queue_max:
            raise DraftPdfExportBusy
        self._sequence += 1
        job_id = f"pdf-{uuid4().hex}"
        job = _Job(
            id=job_id,
            owner=owner,
            title=source.title,
            sequence=self._sequence,
            workdir=self._root / job_id,
        )
        job.workdir.mkdir()
        self._jobs[job_id] = job
        job.task = asyncio.get_running_loop().create_task(self._run(job, source, on_ready))
        return self._view(job)

    def status(self, owner: ExportOwner, job_id: str) -> DraftPdfExportJob:
        return self._view(self._owned(owner, job_id))

    async def follow(
        self,
        owner: ExportOwner,
        job_id: str,
        *,
        after: DraftPdfExportStatus,
        ahead: int | None,
        timeout: float,
    ) -> DraftPdfExportJob:
        """The export once it differs from what the caller last saw (`after`,
        and `ahead` while queued), or as it is when `timeout` runs out."""
        job = self._owned(owner, job_id)
        with suppress(TimeoutError):
            async with asyncio.timeout(timeout):
                while self._jobs.get(job.id) is job and self._looks_the_same(job, after, ahead):
                    await job.moved.wait()
        if self._jobs.get(job.id) is not job:
            raise DraftPdfExportNotFound
        return self._view(job)

    def ready_file(self, owner: ExportOwner, job_id: str) -> tuple[Path, str]:
        job = self._owned(owner, job_id)
        if job.status != "ready":
            raise DraftPdfExportNotReady
        return job.workdir / "export.pdf", export_filename(job.title)

    def discard(self, owner: ExportOwner, job_id: str) -> None:
        """Cancel a running export or free a finished one. A finished export's
        audit record, still being written, is left to finish."""
        job = self._owned(owner, job_id)
        if job.task is not None and job.status in _ACTIVE:
            job.task.cancel()
        self._forget(job)

    async def close(self) -> None:
        """At shutdown: stops every export still in progress (none can finish
        now, so none starts a record) and waits up to _CLOSE_SECONDS for the
        audit records still being written, so they land before their store
        closes. Each record not written in time is logged."""
        deadline = asyncio.get_running_loop().time() + _CLOSE_SECONDS
        tasks = [job.task for job in self._jobs.values() if job.task is not None]
        for task in tasks:
            task.cancel()
        await _within(tasks, deadline)
        await _within(list(self._records), deadline)
        for record, job_id in self._records.items():
            if not record.done():
                logger.error("Draft PDF export %s: its audit record was not written before shutdown", job_id)

    # --- internals -------------------------------------------------------------

    def _owned(self, owner: ExportOwner, job_id: str) -> _Job:
        self._sweep()
        job = self._jobs.get(job_id)
        if job is None or job.owner.tenant_id != owner.tenant_id or job.owner.user_id != owner.user_id:
            raise DraftPdfExportNotFound
        return job

    def _view(self, job: _Job) -> DraftPdfExportJob:
        summary = job.summary
        return DraftPdfExportJob(
            id=job.id,
            status=job.status,
            queue_position=self._ahead_of(job) if job.status == "queued" else None,
            page_count=summary.page_count if summary else None,
            size_bytes=summary.size_bytes if summary else None,
            bookmark_count=summary.bookmark_count if summary else None,
            conformance=PDFA_CONFORMANCE if summary else None,
            error=job.error,
        )

    def _looks_the_same(self, job: _Job, status: DraftPdfExportStatus, ahead: int | None) -> bool:
        """Whether a follower who last saw `status` has nothing new to hear.
        A finished export never changes again, so it is never worth a wait."""
        if job.status != status or status not in _ACTIVE:
            return False
        return status != "queued" or self._ahead_of(job) == ahead

    def _announce(self) -> None:
        """Wakes every follower; each checks whether its own export moved."""
        for job in self._jobs.values():
            job.moved.set()
            job.moved = asyncio.Event()

    def _move(self, job: _Job, status: DraftPdfExportStatus) -> None:
        job.status = status
        self._announce()

    def _ahead_of(self, job: _Job) -> int:
        """Exports holding a render slot, and those queued before this one."""
        return sum(
            other.holds_slot or (other.status == "queued" and other.sequence < job.sequence)
            for other in self._jobs.values()
        )

    def _forget(self, job: _Job) -> None:
        self._jobs.pop(job.id, None)
        shutil.rmtree(job.workdir, ignore_errors=True)
        job.moved.set()
        self._announce()

    def _sweep(self) -> None:
        cutoff = self._clock() - self._limits.retention_seconds
        expired = [
            job
            for job in self._jobs.values()
            if job.finished_at is not None and job.finished_at < cutoff
        ]
        for job in expired:
            self._forget(job)

    def _fail(self, job: _Job, message: str) -> None:
        job.error = message
        job.finished_at = self._clock()
        self._move(job, "failed")
        for leftover in job.workdir.glob("*.pdf"):
            leftover.unlink(missing_ok=True)

    async def _run(self, job: _Job, source: DraftPdfSource, on_ready: OnReady | None) -> None:
        lang = source.lang
        try:
            await asyncio.to_thread(_put_away, source, job.workdir)
            del source
            async with self._slots:
                job.holds_slot = True
                self._move(job, "rendering")
                source = await asyncio.to_thread(_taken_back, job.workdir, job.title, lang)
                # Building the print page parses and rewrites the whole
                # document; keep that CPU work off the event loop.
                document_html, headings = await asyncio.to_thread(
                    _print_ready, source, self._font_css
                )
                del source
                rendered = job.workdir / "render.pdf"
                # The renderer lets the document go once it has written it out.
                rendering = self._render(document_html, rendered)
                del document_html
                async with asyncio.timeout(self._limits.timeout_seconds):
                    await rendering
                self._move(job, "finishing")
                metadata = ArchivalMetadata(
                    title=job.title,
                    author=job.owner.display_name,
                    lang=lang,
                    created=datetime.now(UTC),
                    headings=headings,
                )
                job.summary = await asyncio.to_thread(
                    self._finish, rendered, job.workdir / "export.pdf", metadata
                )
                rendered.unlink(missing_ok=True)
        except TimeoutError:
            minutes = max(1, round(self._limits.timeout_seconds / 60))
            self._fail(
                job,
                f"The PDF took longer than {minutes} minute{'' if minutes == 1 else 's'} to build, "
                "so it was stopped. Try exporting the document in parts.",
            )
            return
        except PdfRenderError as exc:
            self._fail(job, str(exc))
            return
        except Exception:
            logger.exception("Draft PDF export %s failed", job.id)
            self._fail(job, _GENERIC_FAILURE)
            return
        finally:
            job.holds_slot = False
        if on_ready is not None:
            await self._recorded(job, on_ready)
        job.finished_at = self._clock()
        self._move(job, "ready")

    async def _recorded(self, job: _Job, on_ready: OnReady) -> None:
        """The record is written before anyone hears "ready", so no one can
        hold a PDF the audit trail does not show yet; one that takes longer
        than _RECORD_SECONDS is logged and the PDF delivered. Once begun the
        record runs to its end, even if the export is canceled meanwhile."""
        record = asyncio.ensure_future(self._record(job, on_ready))
        self._records[record] = job.id
        record.add_done_callback(self._records.pop)
        try:
            async with asyncio.timeout(_RECORD_SECONDS):
                await asyncio.shield(record)
        except TimeoutError:
            logger.error(
                "Draft PDF export %s: its audit record took longer than %s s; the PDF is delivered "
                "and the record is still being written",
                job.id,
                _RECORD_SECONDS,
            )

    async def _record(self, job: _Job, on_ready: OnReady) -> None:
        try:
            await on_ready(self._view(job).model_copy(update={"status": "ready"}))
        except Exception:  # noqa: BLE001 - the file is good; only the record failed
            logger.exception("Draft PDF export %s finished but its follow-up failed", job.id)


def _print_ready(
    source: DraftPdfSource, font_css: Callable[[], str]
) -> tuple[str, tuple[str, ...]]:
    """The page the renderer prints, and the headings that become bookmarks."""
    return print_document_html(source, font_css()), heading_texts(source.body_html)


def _put_away(source: DraftPdfSource, folder: Path) -> None:
    """Writes a waiting export's markup and stylesheet into its own folder."""
    for name, text in (("source.html", source.body_html), ("source.css", source.css)):
        with (folder / name).open("w", encoding="utf-8", newline="") as file:
            file.writelines(text[start : start + _PIECE] for start in range(0, len(text), _PIECE))


def _taken_back(folder: Path, title: str, lang: str) -> DraftPdfSource:
    """The document _put_away wrote, read back when its turn comes."""
    parts = {}
    for name in ("source.html", "source.css"):
        with (folder / name).open(encoding="utf-8", newline="") as file:
            parts[name] = file.read()
        (folder / name).unlink()
    return DraftPdfSource.model_construct(title=title, lang=lang, body_html=parts["source.html"], css=parts["source.css"])


async def _within(tasks: list[asyncio.Future[None]], deadline: float) -> None:
    """Waits for `tasks` until the loop's clock reaches `deadline`."""
    if tasks:
        await asyncio.wait(tasks, timeout=max(0.0, deadline - asyncio.get_running_loop().time()))
