"""Tenant- and source-ACL-protected Review Grid API."""

from __future__ import annotations

import csv
import io
import re
from collections.abc import Callable
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Response, status
from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from pydantic import ValidationError

from app.core.draft_citations import page_range
from app.core.personal_data import conceal
from app.core.policy import (
    assert_group_permission,
    assert_knowledge_access,
    assert_model_access,
)
from app.core.privacy import privacy_policy_for
from app.core.review_access import readable_review_documents
from app.core.review_runner import ReviewRunConfigurationError, ReviewRunner
from app.core.review_store import (
    UNKNOWN_REVIEW,
    ReviewConflict,
    ReviewLimitExceeded,
    ReviewNotFound,
    ReviewStore,
)
from app.core.usage_budget import UsageBudgetError
from app.core.usage_budget_runtime import (
    UsageProviderExecutionRefused,
    UsageTenantScopeError,
    map_usage_budget_error,
)
from app.models.review import (
    ReviewCell,
    ReviewCellResponse,
    ReviewCitation,
    ReviewDocumentRow,
    ReviewMatrix,
    ReviewMatrixCreateRequest,
    ReviewMatrixDetail,
    ReviewMatrixListItem,
    ReviewMatrixUpdateRequest,
    ReviewRunAccepted,
    ReviewRunRequest,
    plain_answer,
    review_now,
    review_progress,
)
from app.models.schemas import KnowledgeDocument, Role, User
from app.repositories.deps import get_store
from app.repositories.review_deps import get_review_runner, get_review_store
from app.repositories.seed import SeedStore
from app.routes.dependencies import current_user


router = APIRouter(prefix="/api/review", tags=["review"])


def _usage_budget_http_exception(
    error: UsageBudgetError | UsageProviderExecutionRefused | UsageTenantScopeError,
) -> HTTPException:
    if isinstance(error, UsageTenantScopeError):
        return HTTPException(status_code=error.status_code, detail=error.detail)
    if isinstance(error, UsageProviderExecutionRefused):
        return HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Couldn't verify your usage allowance for this review run. Please try again in a moment."
            ),
        )
    failure = map_usage_budget_error(error)
    return HTTPException(
        status_code=failure.status_code,
        detail=failure.detail,
        headers=dict(failure.headers),
    )


@router.get("/matrices", response_model=list[ReviewMatrixListItem])
def list_matrices(
    actor: User = Depends(current_user),
    store: SeedStore = Depends(get_store),
    review_store: ReviewStore = Depends(get_review_store),
) -> list[ReviewMatrixListItem]:
    items: list[ReviewMatrixListItem] = []
    for matrix in review_store.list_matrices(owner_user_id=actor.id):
        try:
            documents = _readable_documents(matrix, actor, store)
        except HTTPException:
            # Revoked knowledge access hides the matrix from collection views;
            # direct access returns the corresponding honest 403/404.
            continue
        progress = review_progress(
            matrix.model_copy(update={"document_ids": list(documents)}),
            _cells_of(matrix, documents, review_store),
        )
        items.append(ReviewMatrixListItem(**matrix.model_dump(), progress=progress))
    return items


@router.post("/matrices", response_model=ReviewMatrix, status_code=status.HTTP_201_CREATED)
def create_matrix(
    payload: ReviewMatrixCreateRequest,
    actor: User = Depends(current_user),
    store: SeedStore = Depends(get_store),
    review_store: ReviewStore = Depends(get_review_store),
) -> ReviewMatrix:
    tenant_id = _shared_tenant(actor, store, payload.knowledge_config_ids)
    _assert_documents(
        actor, store, tenant_id, payload.knowledge_config_ids, payload.document_ids
    )
    _assert_model(actor, store, payload.model_id, tenant_id)
    now = review_now()
    matrix = ReviewMatrix(
        id=f"review-{uuid4()}",
        tenant_id=tenant_id,
        owner_user_id=actor.id,
        name=payload.name.strip(),
        knowledge_config_ids=payload.knowledge_config_ids,
        document_ids=payload.document_ids,
        columns=payload.columns,
        model_id=payload.model_id,
        matter_id=None,
        created_at=now,
        updated_at=now,
    )
    try:
        return review_store.create_matrix(matrix)
    except ReviewConflict as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.get("/matrices/{matrix_id}", response_model=ReviewMatrixDetail)
def get_matrix(
    matrix_id: str,
    actor: User = Depends(current_user),
    store: SeedStore = Depends(get_store),
    review_store: ReviewStore = Depends(get_review_store),
) -> ReviewMatrixDetail:
    matrix = _get_owned_matrix(matrix_id, actor, review_store)
    documents = _readable_documents(matrix, actor, store)
    cells = _cells_of(matrix, documents, review_store)
    screen = _screen_for(store, matrix.tenant_id)
    return ReviewMatrixDetail(
        matrix=matrix,
        documents=[
            ReviewDocumentRow(
                id=document_id,
                available=True,
                name=screen(documents[document_id].name),
                knowledge_config_id=documents[document_id].knowledge_config_id,
            )
            if document_id in documents
            else ReviewDocumentRow(id=document_id, available=False)
            for document_id in matrix.document_ids
        ],
        cells=[ReviewCellResponse.from_stored(_screened(cell, screen)) for cell in cells],
        progress=review_progress(
            matrix.model_copy(update={"document_ids": list(documents)}), cells
        ),
    )


@router.patch("/matrices/{matrix_id}", response_model=ReviewMatrix)
def update_matrix(
    matrix_id: str,
    payload: ReviewMatrixUpdateRequest,
    actor: User = Depends(current_user),
    store: SeedStore = Depends(get_store),
    review_store: ReviewStore = Depends(get_review_store),
) -> ReviewMatrix:
    current = _get_owned_matrix(matrix_id, actor, review_store)
    _readable_documents(current, actor, store)
    changes = payload.model_dump(exclude_unset=True, exclude_none=True)
    changes.pop("matter_id", None)
    # Validated whole, so limits that span fields hold before anything is saved.
    try:
        candidate = ReviewMatrix.model_validate(
            {**current.model_dump(), **changes, "updated_at": review_now()}
        )
    except ValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=exc.errors()[0]["msg"].removeprefix("Value error, "),
        ) from exc
    # Only what the edit brings in has to be allowed today. A table keeps the
    # documents and the model it already had, so it can still be renamed or
    # corrected after one of them is gone.
    added_configs = _added(current.knowledge_config_ids, candidate.knowledge_config_ids)
    if added_configs and _shared_tenant(actor, store, added_configs) != current.tenant_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="All knowledge bases in a review must belong to the same workspace.",
        )
    _assert_documents(
        actor,
        store,
        current.tenant_id,
        candidate.knowledge_config_ids,
        _added(current.document_ids, candidate.document_ids),
    )
    if candidate.model_id != current.model_id:
        _assert_model(actor, store, candidate.model_id, candidate.tenant_id)
    try:
        return review_store.update_matrix(candidate, expected_updated_at=current.updated_at)
    except ReviewConflict as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.delete("/matrices/{matrix_id}")
def delete_matrix(
    matrix_id: str,
    actor: User = Depends(current_user),
    store: SeedStore = Depends(get_store),
    review_store: ReviewStore = Depends(get_review_store),
) -> dict[str, str]:
    # Owners may delete an orphaned matrix after a source/config was removed;
    # deletion reveals no stored answers and still enforces owner+tenant scope.
    matrix = _get_owned_matrix(matrix_id, actor, review_store)
    try:
        review_store.delete_matrix(matrix.id)
    except ReviewConflict as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    return {"status": "deleted", "id": matrix.id}


@router.post(
    "/matrices/{matrix_id}/run",
    response_model=ReviewRunAccepted,
    status_code=status.HTTP_202_ACCEPTED,
)
def run_matrix(
    matrix_id: str,
    payload: ReviewRunRequest | None = None,
    actor: User = Depends(current_user),
    store: SeedStore = Depends(get_store),
    review_store: ReviewStore = Depends(get_review_store),
    runner: ReviewRunner = Depends(get_review_runner),
) -> ReviewRunAccepted:
    matrix = _get_owned_matrix(matrix_id, actor, review_store)
    documents = _readable_documents(matrix, actor, store)
    _assert_model(actor, store, matrix.model_id, matrix.tenant_id)
    try:
        return runner.start_matrix(
            matrix.id,
            actor,
            scope=payload.scope if payload is not None else "all",
            document_ids=list(documents),
        )
    except ReviewLimitExceeded as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=str(exc),
            headers={"Retry-After": "5"},
        ) from exc
    except ReviewConflict as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except (UsageBudgetError, UsageProviderExecutionRefused, UsageTenantScopeError) as exc:
        raise _usage_budget_http_exception(exc) from exc
    except ReviewRunConfigurationError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)
        ) from exc


@router.post("/matrices/{matrix_id}/stop", response_model=ReviewMatrix)
def stop_matrix(
    matrix_id: str,
    actor: User = Depends(current_user),
    review_store: ReviewStore = Depends(get_review_store),
    runner: ReviewRunner = Depends(get_review_runner),
) -> ReviewMatrix:
    # Like deletion, stopping one's own run needs no access to its documents.
    matrix = _get_owned_matrix(matrix_id, actor, review_store)
    try:
        return runner.stop_matrix(matrix.id, actor)
    except ReviewNotFound as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=UNKNOWN_REVIEW
        ) from exc


@router.post(
    "/matrices/{matrix_id}/cells/{cell_id}/rerun",
    response_model=ReviewRunAccepted,
    status_code=status.HTTP_202_ACCEPTED,
)
def rerun_cell(
    matrix_id: str,
    cell_id: str,
    actor: User = Depends(current_user),
    store: SeedStore = Depends(get_store),
    review_store: ReviewStore = Depends(get_review_store),
    runner: ReviewRunner = Depends(get_review_runner),
) -> ReviewRunAccepted:
    matrix = _get_owned_matrix(matrix_id, actor, review_store)
    documents = _readable_documents(matrix, actor, store)
    _assert_model(actor, store, matrix.model_id, matrix.tenant_id)
    cell = review_store.get_cell(matrix.id, cell_id)
    if cell is None or cell.document_id not in documents:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Review cell not found.")
    try:
        return runner.rerun_cell(matrix.id, cell_id, actor)
    except ReviewLimitExceeded as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=str(exc),
            headers={"Retry-After": "5"},
        ) from exc
    except ReviewConflict as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except (UsageBudgetError, UsageProviderExecutionRefused, UsageTenantScopeError) as exc:
        raise _usage_budget_http_exception(exc) from exc
    except ReviewRunConfigurationError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)
        ) from exc


@router.get("/matrices/{matrix_id}/export.csv")
def export_matrix_csv(
    matrix_id: str,
    actor: User = Depends(current_user),
    store: SeedStore = Depends(get_store),
    review_store: ReviewStore = Depends(get_review_store),
) -> Response:
    matrix, headers, rows = _export(matrix_id, actor, store, review_store)
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow([_spreadsheet_safe(value) for value in headers])
    writer.writerows([[_spreadsheet_safe(value) for value in row] for row in rows])
    return Response(
        # The mark tells Excel the file is UTF-8; without it curly quotes and
        # section signs turn into other characters.
        content="\ufeff" + output.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{_export_name(matrix.name)}.csv"'},
    )


@router.get("/matrices/{matrix_id}/export.xlsx")
def export_matrix_xlsx(
    matrix_id: str,
    actor: User = Depends(current_user),
    store: SeedStore = Depends(get_store),
    review_store: ReviewStore = Depends(get_review_store),
) -> Response:
    matrix, headers, rows = _export(matrix_id, actor, store, review_store)
    workbook = Workbook()
    table = workbook.active
    table.title = "Review"
    _write_text_sheet(table, [headers, *rows], widths=[34, *[42] * len(matrix.columns), 60])
    table.freeze_panes = "B2"
    questions = workbook.create_sheet("Questions")
    _write_text_sheet(
        questions,
        [["Column", "Question asked"], *[[column.label, column.question] for column in matrix.columns]],
        widths=[30, 90],
    )
    output = io.BytesIO()
    workbook.save(output)
    return Response(
        content=output.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{_export_name(matrix.name)}.xlsx"'},
    )


def _write_text_sheet(sheet, rows: list[list[str]], *, widths: list[int]) -> None:
    """Every value goes in as text, so nothing a document says runs as a
    formula and nothing needs a stray apostrophe in front of it."""
    for row_index, row in enumerate(rows, start=1):
        for column_index, value in enumerate(row, start=1):
            cell = sheet.cell(row=row_index, column=column_index)
            cell.value = ILLEGAL_CHARACTERS_RE.sub("", value)
            cell.data_type = "s"
            cell.quotePrefix = value.startswith(_FORMULA_STARTS)
            cell.alignment = Alignment(wrap_text=True, vertical="top")
            if row_index == 1:
                cell.font = Font(bold=True)
                cell.fill = PatternFill("solid", fgColor="E3EEEA")
    for index, width in enumerate(widths, start=1):
        sheet.column_dimensions[get_column_letter(index)].width = width


def _get_owned_matrix(
    matrix_id: str,
    actor: User,
    review_store: ReviewStore,
) -> ReviewMatrix:
    matrix = review_store.get_matrix(matrix_id)
    if matrix is None or matrix.owner_user_id != actor.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=UNKNOWN_REVIEW)
    if actor.role != Role.PLATFORM_OWNER and actor.tenant_id != matrix.tenant_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You don't have access to this review.",
        )
    return matrix


def _readable_documents(
    matrix: ReviewMatrix, actor: User, store: SeedStore
) -> dict[str, KnowledgeDocument]:
    """The rows this person may see today; refused when there are none left."""
    assert_group_permission(actor, store.groups, "knowledge_access", "Knowledge access")
    documents = readable_review_documents(
        actor,
        store,
        tenant_id=matrix.tenant_id,
        config_ids=matrix.knowledge_config_ids,
        document_ids=matrix.document_ids,
    )
    if not documents:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="None of the documents in this review are available to you anymore.",
        )
    return documents


def _cells_of(
    matrix: ReviewMatrix, documents: dict[str, KnowledgeDocument], review_store: ReviewStore
) -> list[ReviewCell]:
    return [
        cell for cell in review_store.cells_for_matrix(matrix.id) if cell.document_id in documents
    ]


def _screen_for(store: SeedStore, tenant_id: str) -> Callable[[str], str]:
    """Masks personal data on the way out, so answers saved before protection
    was turned on are never shown unmasked."""
    policy = privacy_policy_for(store, tenant_id)
    if not policy.enabled:
        return lambda text: text
    return lambda text: conceal(text, policy.categories).text


def _screened(cell: ReviewCell, screen: Callable[[str], str]) -> ReviewCell:
    return cell.model_copy(
        update={
            "answer": None if cell.answer is None else screen(cell.answer),
            "citations": [
                citation.model_copy(update={"source_name": screen(citation.source_name)})
                for citation in cell.citations
            ],
        }
    )


def _added(before: list[str], after: list[str]) -> list[str]:
    return [value for value in after if value not in before]


def _shared_tenant(actor: User, store: SeedStore, config_ids: list[str]) -> str:
    """The one tenant every chosen knowledge base belongs to."""
    assert_group_permission(actor, store.groups, "knowledge_access", "Knowledge access")
    tenant_ids: set[str] = set()
    for config_id in config_ids:
        config = store.knowledge_configs.get(config_id)
        if config is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="One of the selected knowledge bases is no longer available.",
            )
        assert_knowledge_access(actor, config)
        tenant_ids.add(config.tenant_id)
    if len(tenant_ids) != 1:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="All knowledge bases in a review must belong to the same workspace.",
        )
    return tenant_ids.pop()


def _assert_documents(
    actor: User,
    store: SeedStore,
    tenant_id: str,
    config_ids: list[str],
    document_ids: list[str],
) -> None:
    readable = readable_review_documents(
        actor, store, tenant_id=tenant_id, config_ids=config_ids, document_ids=document_ids
    )
    for document_id in document_ids:
        if document_id not in readable:
            # A walled document answers like a missing one.
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="One of the selected documents is no longer available.",
            )


def _assert_model(actor: User, store: SeedStore, model_id: str, tenant_id: str) -> None:
    model = store.models.get(model_id)
    if model is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="The selected model isn't available anymore. Choose another model.")
    assert_model_access(actor, model, groups=store.groups)
    if model.tenant_id is not None and model.tenant_id != tenant_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="The selected model doesn't belong to the same workspace as these documents.",
        )


def _export(
    matrix_id: str, actor: User, store: SeedStore, review_store: ReviewStore
) -> tuple[ReviewMatrix, list[str], list[list[str]]]:
    matrix = _get_owned_matrix(matrix_id, actor, review_store)
    documents = _readable_documents(matrix, actor, store)
    screen = _screen_for(store, matrix.tenant_id)
    cells = {
        (cell.document_id, cell.column_id): _screened(cell, screen)
        for cell in _cells_of(matrix, documents, review_store)
    }
    headers = ["Document", *[column.label for column in matrix.columns], "Sources"]
    rows: list[list[str]] = []
    for document in documents.values():
        answered = [
            (column.label, cells.get((document.id, column.id))) for column in matrix.columns
        ]
        rows.append(
            [
                screen(document.name),
                *[_cell_text(cell) for _label, cell in answered],
                "; ".join(_source_labels(answered)),
            ]
        )
    return matrix, headers, rows


def _cell_text(cell: ReviewCell | None) -> str:
    if cell is None:
        return ""
    if cell.answer:
        return plain_answer(cell.answer)
    return f"No answer: {cell.error}" if cell.error else "Not answered yet"


def _source_labels(answered: list[tuple[str, ReviewCell | None]]) -> list[str]:
    labels: dict[tuple, str] = {}
    for column_label, cell in answered:
        for citation in cell.citations if cell is not None else []:
            key = (cell.column_id, citation.chunk_id, citation.page_start, citation.locator)
            labels.setdefault(key, _citation_label(citation, column_label))
    return list(labels.values())


def _citation_label(citation: ReviewCitation, column_label: str) -> str:
    locations = [location for location in (page_range(citation), citation.locator) if location]
    suffix = f" ({', '.join(locations)})" if locations else ""
    return (
        f"{column_label}: [K{citation.k_index}] "
        f"{citation.source_name}{suffix} {citation.source_uri}"
    )


def _export_name(name: str) -> str:
    value = re.sub(r"[^A-Za-z0-9._-]+", "-", name.strip()).strip("-.")
    return value or "review-matrix"


# A CSV has no way to say "this is text", so a value a spreadsheet would run as
# a formula gets an apostrophe there. Tabs and returns can hide one.
_FORMULA_STARTS = ("=", "+", "-", "@", "\t", "\r")


def _spreadsheet_safe(value: str) -> str:
    return f"'{value}" if value.startswith(_FORMULA_STARTS) else value
