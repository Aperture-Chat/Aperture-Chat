"""Durable API contracts for document review matrices.

The review feature is intentionally isolated from the legacy runtime-state
graph.  These models are stored in the dedicated review SQLite database and
are safe to evolve independently of ``models.schemas``.
"""

from __future__ import annotations

import re
from datetime import UTC, datetime
from typing import Annotated, Literal, Self
from uuid import uuid4

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator


MAX_REVIEW_DOCUMENTS = 40
MAX_REVIEW_COLUMNS = 20
MAX_REVIEW_CELLS = 200
MAX_REVIEW_QUESTION_CHARS = 2_000
MAX_REVIEW_ANSWER_CHARS = 32_000
MAX_REVIEW_NAME_CHARS = 160
MAX_REVIEW_COLUMN_LABEL_CHARS = 120

ReviewAnswerFormat = Literal["text", "yes_no", "date", "amount"]
ReviewMatrixStatus = Literal["draft", "running", "complete", "interrupted"]
ReviewCellStatus = Literal["pending", "running", "complete", "failed", "interrupted"]
# How much of the document the model was given: all of it, or only the passages
# closest to the question.
ReviewCoverage = Literal["whole", "passages"]
ReviewRunScope = Literal["all", "missing"]

# What the model is told to say when the document does not hold the answer. It
# is an answer, and there is nothing in the document to cite for it.
NOT_DETERMINABLE = "Not determinable"
_NOT_DETERMINABLE = re.compile(r"^\W*not determinable\b\**", re.IGNORECASE)


def says_not_determinable(answer: str | None) -> bool:
    return bool(answer and _NOT_DETERMINABLE.match(answer))


def plain_answer(answer: str) -> str:
    """The answer as the screen words it: a missing one is "Not in this document"."""

    return _NOT_DETERMINABLE.sub("Not in this document", answer)


def review_now() -> datetime:
    return datetime.now(UTC)


def _filled_in(message: str) -> AfterValidator:
    """Trims the text and refuses it, with ``message``, when nothing is left."""

    def trimmed(value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError(message)
        return value

    return AfterValidator(trimmed)


_COLUMN_TEXT = _filled_in("Review column fields cannot be blank.")
ReviewName = Annotated[
    str,
    Field(min_length=1, max_length=MAX_REVIEW_NAME_CHARS),
    _filled_in("Review matrix name cannot be blank."),
]
ReviewModelId = Annotated[str, Field(min_length=1), _filled_in("Review model id cannot be blank.")]
ReviewReference = Annotated[str, AfterValidator(str.strip)]


def _column_id() -> str:
    return f"review-column-{uuid4()}"


class ReviewColumn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: Annotated[str, _COLUMN_TEXT] = Field(default_factory=_column_id, min_length=1, max_length=120)
    label: Annotated[str, _COLUMN_TEXT] = Field(min_length=1, max_length=MAX_REVIEW_COLUMN_LABEL_CHARS)
    question: Annotated[str, _COLUMN_TEXT] = Field(min_length=1, max_length=MAX_REVIEW_QUESTION_CHARS)
    answer_format: ReviewAnswerFormat = "text"

    def asks_the_same_as(self, other: "ReviewColumn | None") -> bool:
        """Whether answers given to ``other`` still answer this column. The
        label is only what the column is called."""
        return other is not None and (self.question, self.answer_format) == (
            other.question,
            other.answer_format,
        )


class ReviewCitation(BaseModel):
    model_config = ConfigDict(extra="forbid")

    k_index: int = Field(ge=1)
    knowledge_config_id: str
    document_id: str
    chunk_id: str
    source_name: str
    source_uri: str
    page_start: int | None = Field(default=None, ge=1)
    page_end: int | None = Field(default=None, ge=1)
    locator: str | None = None


class _ReviewTable(BaseModel):
    """What a table asks of which documents, new or saved."""

    model_config = ConfigDict(extra="forbid")

    name: ReviewName
    knowledge_config_ids: list[ReviewReference] = Field(min_length=1)
    document_ids: list[ReviewReference] = Field(min_length=1, max_length=MAX_REVIEW_DOCUMENTS)
    columns: list[ReviewColumn] = Field(min_length=1, max_length=MAX_REVIEW_COLUMNS)
    model_id: ReviewModelId

    @model_validator(mode="after")
    def validate_grid_shape(self) -> Self:
        _validate_unique(self.knowledge_config_ids, "knowledge configuration")
        _validate_unique(self.document_ids, "document")
        _validate_unique([column.id for column in self.columns], "column")
        if len(self.document_ids) * len(self.columns) > MAX_REVIEW_CELLS:
            raise ValueError(f"A review matrix is limited to {MAX_REVIEW_CELLS} cells.")
        return self


class ReviewMatrix(_ReviewTable):
    id: str
    tenant_id: str
    owner_user_id: str
    status: ReviewMatrixStatus = "draft"
    # Assignment happens only through the membership-gated matters router;
    # create/update requests still reject caller-supplied matter ids.
    matter_id: str | None = None
    created_at: datetime = Field(default_factory=review_now)
    updated_at: datetime = Field(default_factory=review_now)
    started_at: datetime | None = None
    completed_at: datetime | None = None


class ReviewCell(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    matrix_id: str
    tenant_id: str
    owner_user_id: str
    document_id: str
    column_id: str
    status: ReviewCellStatus = "pending"
    answer: str | None = Field(default=None, max_length=MAX_REVIEW_ANSWER_CHARS)
    citations: list[ReviewCitation] = Field(default_factory=list)
    error: str | None = Field(default=None, max_length=2_000)
    # Which model gave the answer and how much it read. None on answers saved
    # before these were recorded.
    model_id: str | None = None
    coverage: ReviewCoverage | None = None
    attempt: int = Field(default=1, ge=1)
    run_token: str
    created_at: datetime = Field(default_factory=review_now)
    updated_at: datetime = Field(default_factory=review_now)
    started_at: datetime | None = None
    completed_at: datetime | None = None


class ReviewCellResponse(BaseModel):
    """Public cell shape; the internal attempt token is never serialized."""

    model_config = ConfigDict(extra="forbid")

    id: str
    matrix_id: str
    tenant_id: str
    owner_user_id: str
    document_id: str
    column_id: str
    status: ReviewCellStatus
    answer: str | None = None
    citations: list[ReviewCitation] = Field(default_factory=list)
    error: str | None = None
    # The document was read and does not hold the answer.
    not_found: bool = False
    model_id: str | None = None
    coverage: ReviewCoverage | None = None
    attempt: int
    created_at: datetime
    updated_at: datetime
    started_at: datetime | None = None
    completed_at: datetime | None = None

    @classmethod
    def from_stored(cls, cell: ReviewCell) -> "ReviewCellResponse":
        return cls.model_validate(
            {**cell.model_dump(exclude={"run_token"}), "not_found": says_not_determinable(cell.answer)}
        )


class ReviewMatrixCreateRequest(_ReviewTable):
    matter_id: None = None


class ReviewMatrixUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: ReviewName | None = None
    knowledge_config_ids: list[ReviewReference] | None = None
    document_ids: list[ReviewReference] | None = Field(default=None, min_length=1, max_length=MAX_REVIEW_DOCUMENTS)
    columns: list[ReviewColumn] | None = Field(default=None, min_length=1, max_length=MAX_REVIEW_COLUMNS)
    model_id: ReviewModelId | None = None
    matter_id: None = None


class ReviewProgress(BaseModel):
    """How far a table has come, over the documents the reader may see."""

    total: int
    answered: int = 0
    not_found: int = 0
    failed: int = 0
    waiting: int = 0


class ReviewMatrixListItem(ReviewMatrix):
    progress: ReviewProgress


class ReviewDocumentRow(BaseModel):
    """One row of the table. A document that was deleted, or that the reader
    may no longer see, keeps its place but not its name or its answers."""

    id: str
    available: bool
    name: str | None = None
    knowledge_config_id: str | None = None


class ReviewMatrixDetail(BaseModel):
    matrix: ReviewMatrix
    documents: list[ReviewDocumentRow]
    cells: list[ReviewCellResponse]
    progress: ReviewProgress


class ReviewRunRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scope: ReviewRunScope = "all"


class ReviewRunAccepted(BaseModel):
    matrix_id: str
    status: ReviewMatrixStatus
    cell_count: int


def review_progress(matrix: ReviewMatrix, cells: list[ReviewCell]) -> ReviewProgress:
    """Counts over ``matrix.document_ids`` × columns; ``cells`` holds only the
    cells of those documents."""
    finished = [cell for cell in cells if cell.status == "complete"]
    not_found = sum(says_not_determinable(cell.answer) for cell in finished)
    failed = sum(cell.status == "failed" for cell in cells)
    total = len(matrix.document_ids) * len(matrix.columns)
    return ReviewProgress(
        total=total,
        answered=len(finished) - not_found,
        not_found=not_found,
        failed=failed,
        waiting=total - len(finished) - failed,
    )


def _validate_unique(values: list[str], label: str) -> None:
    if any(not value.strip() for value in values):
        raise ValueError(f"Every {label} id must be non-empty.")
    if len(values) != len(set(values)):
        raise ValueError(f"Duplicate {label} ids are not allowed.")
