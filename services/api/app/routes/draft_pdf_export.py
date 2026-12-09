"""Drafts PDF export: queue a build, follow it, download it, free it."""

from __future__ import annotations

import logging
import tempfile
import threading
import zlib
from collections.abc import Iterator
from functools import lru_cache, partial
from pathlib import Path
from typing import Any, BinaryIO

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from app.core.config import get_settings
from app.core.draft_pdf_render import ChromiumRenderer
from app.core.draft_pdf_exports import (
    DraftPdfExportBusy,
    DraftPdfExportLimit,
    DraftPdfExportNotFound,
    DraftPdfExportNotReady,
    DraftPdfExportService,
    ExportLimits,
    ExportOwner,
)
from app.models.draft_pdf_export import DraftPdfExportJob, DraftPdfExportStatus, DraftPdfSource
from app.models.schemas import User
from app.repositories.deps import get_store
from app.repositories.seed import SeedStore
from app.routes.dependencies import current_user

router = APIRouter(prefix="/api/drafts/pdf-exports", tags=["drafts"])
logger = logging.getLogger("aperture.drafts.pdf")

PER_USER_ACTIVE = 2
# How long a page following an export waits here for news before it asks
# again; well inside the idle limits of common reverse proxies.
FOLLOW_SECONDS = 20
_UNREADABLE = "The document could not be read for PDF export."
_PIECE = 1024 * 1024
# Reading a source holds 2x its size (5x when one character lies outside
# Unicode's first plane, as an emoji does: Python then keeps four bytes for
# every character). Uploads arriving together are read one after another, so
# these peaks never add up; see the export limits in config.py.
_ONE_AT_A_TIME = threading.Lock()


@lru_cache(maxsize=1)
def get_draft_pdf_renderer() -> ChromiumRenderer:
    """The browser every export in this process prints with."""
    return ChromiumRenderer()


async def start_draft_pdf_renderer() -> None:
    """Starts the browser ahead of the first export."""
    await get_draft_pdf_renderer().warm()


async def stop_draft_pdf_renderer() -> None:
    if get_draft_pdf_renderer.cache_info().currsize:
        await get_draft_pdf_renderer().close()


async def stop_draft_pdf_exports() -> None:
    """At shutdown, before the store closes: stops exports in progress and
    lets audit records still being written land. Never raises, so the rest
    of shutdown goes on."""
    if not get_draft_pdf_export_service.cache_info().currsize:
        return
    try:
        await get_draft_pdf_export_service().close()
    except Exception:  # noqa: BLE001 - shutdown goes on; the operator learns of it
        logger.exception("The PDF export service did not close cleanly")


@lru_cache(maxsize=1)
def get_draft_pdf_export_service() -> DraftPdfExportService:
    settings = get_settings()
    return DraftPdfExportService(
        Path(tempfile.gettempdir()) / "aperture-pdf-exports",
        ExportLimits(
            concurrency=settings.draft_pdf_export_concurrency,
            queue_max=settings.draft_pdf_export_queue_max,
            per_user_active=PER_USER_ACTIVE,
            timeout_seconds=settings.draft_pdf_export_timeout_seconds,
            retention_seconds=settings.draft_pdf_export_retention_minutes * 60,
        ),
        render=get_draft_pdf_renderer().render,
    )


def _owner(actor: User) -> ExportOwner:
    return ExportOwner(tenant_id=actor.tenant_id, user_id=actor.id, display_name=actor.display_name)


def _read_source(upload: BinaryIO, limit: int, too_large: str) -> DraftPdfSource:
    """Parse the upload once, here. It is read, and gzip inflated, a piece at
    a time with the same ceiling on what it inflates to, so a small
    compressed body cannot expand without bound and the upload is never held
    whole beside what it inflates to."""
    with _ONE_AT_A_TIME:
        data = _inflated(upload, limit, too_large)
        try:
            return DraftPdfSource.model_validate_json(data)
        except ValidationError as exc:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, _UNREADABLE) from exc


def _inflated(upload: BinaryIO, limit: int, too_large: str) -> bytearray:
    """The upload's bytes, inflated if gzip. A first pass only counts them,
    holding one piece at a time, so an upload past the limit or not whole is
    refused before anything large is held."""
    packed = upload.read(2) == b"\x1f\x8b"
    total = 0
    for piece in _pieces(upload, packed):
        total += len(piece)
        if total > limit:
            raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, too_large)
    data = bytearray()
    for piece in _pieces(upload, packed):
        data += piece
    return data


def _pieces(upload: BinaryIO, packed: bool) -> Iterator[bytes]:
    """The upload from its start, inflated if `packed`, at most _PIECE bytes
    at a time however far a piece of gzip expands; 422 unless the gzip is whole."""
    upload.seek(0)
    reads = iter(partial(upload.read, _PIECE), b"")
    yield from _inflating(reads) if packed else reads


def _inflating(reads: Iterator[bytes]) -> Iterator[bytes]:
    inflater = zlib.decompressobj(wbits=zlib.MAX_WBITS | 16)
    for read in reads:
        piece = read
        while piece and not inflater.eof:
            yield _inflate(inflater, piece)
            piece = inflater.unconsumed_tail
        if inflater.eof:
            return
    raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, _UNREADABLE)


def _inflate(inflater: Any, piece: bytes) -> bytes:
    try:
        return inflater.decompress(piece, _PIECE)
    except zlib.error as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, _UNREADABLE) from exc


@router.post("", status_code=status.HTTP_202_ACCEPTED)
async def start_pdf_export(
    source: UploadFile = File(...),
    actor: User = Depends(current_user),
    store: SeedStore = Depends(get_store),
    service: DraftPdfExportService = Depends(get_draft_pdf_export_service),
) -> DraftPdfExportJob:
    limit_mb = get_settings().draft_pdf_export_source_max_mb
    limit = limit_mb * 1024 * 1024
    too_large = f"This document is larger than the {limit_mb} MB PDF export limit."
    document = await run_in_threadpool(_read_source, source.file, limit, too_large)
    title = document.title

    async def record_export(job: DraftPdfExportJob) -> None:
        await run_in_threadpool(
            store.record_audit,
            actor,
            "draft.pdf_exported",
            job.id,
            {
                "title": title,
                "pages": job.page_count,
                "bytes": job.size_bytes,
                "conformance": job.conformance,
            },
            runtime_state_changed=False,
        )

    try:
        return service.submit(_owner(actor), document, on_ready=record_export)
    except DraftPdfExportLimit as exc:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            f"You already have {PER_USER_ACTIVE} PDF exports in progress. "
            "Wait for one to finish, then try again.",
        ) from exc
    except DraftPdfExportBusy as exc:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "The PDF renderer is busy with other exports. Try again in a minute.",
            headers={"Retry-After": "30"},
        ) from exc


@router.get("/{job_id}")
async def get_pdf_export(
    job_id: str,
    after: DraftPdfExportStatus | None = None,
    ahead: int | None = Query(default=None, ge=0),
    actor: User = Depends(current_user),
    service: DraftPdfExportService = Depends(get_draft_pdf_export_service),
) -> DraftPdfExportJob:
    """The export as it is now; or, given what the page last saw (`after`,
    and `ahead` while queued), as soon as it moves on."""
    owner = _owner(actor)
    try:
        if after is None:
            return service.status(owner, job_id)
        return await service.follow(owner, job_id, after=after, ahead=ahead, timeout=FOLLOW_SECONDS)
    except DraftPdfExportNotFound as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "PDF export not found.") from exc


@router.get("/{job_id}/file")
async def download_pdf_export(
    job_id: str,
    actor: User = Depends(current_user),
    service: DraftPdfExportService = Depends(get_draft_pdf_export_service),
) -> FileResponse:
    try:
        path, filename = service.ready_file(_owner(actor), job_id)
    except DraftPdfExportNotFound as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "PDF export not found.") from exc
    except DraftPdfExportNotReady as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, "This PDF is not ready yet.") from exc
    return FileResponse(
        path,
        media_type="application/pdf",
        filename=filename,
        headers={"Cache-Control": "no-store"},
    )


@router.delete("/{job_id}", status_code=status.HTTP_204_NO_CONTENT)
async def discard_pdf_export(
    job_id: str,
    actor: User = Depends(current_user),
    service: DraftPdfExportService = Depends(get_draft_pdf_export_service),
) -> Response:
    try:
        service.discard(_owner(actor), job_id)
    except DraftPdfExportNotFound as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "PDF export not found.") from exc
    return Response(status_code=status.HTTP_204_NO_CONTENT)
