"""Strict durable contracts for matter workspaces and private draft snapshots.

Matter membership is an additional access condition; it never grants access to
another user's chat, folder, or draft. Draft HTML is canonicalized through a
small allowlist before persistence so the server never stores executable markup.
Legacy browser history is intentionally outside this contract and must only be
uploaded by an explicit, authenticated user action in a later integration step.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from html import escape
from html.parser import HTMLParser
from typing import Annotated, Literal
from urllib.parse import urlsplit
from uuid import uuid4

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationInfo,
    field_validator,
    model_validator,
)

from app.models.deck_document import (
    DECK_SANITIZER_VERSION,
    MAX_DECK_CONTENT_BYTES,
    MAX_DECK_SLIDES,
    canonicalize_deck_json,
    deck_content_sha256,
)
from app.models.draft_digest import draft_content_digest
from app.models.sheet_document import (
    MAX_SHEET_CONTENT_BYTES,
    SHEET_SANITIZER_VERSION,
    canonicalize_sheet_json,
    sheet_content_sha256,
)

__all__ = [
    "DECK_SANITIZER_VERSION",
    "MAX_DECK_CONTENT_BYTES",
    "MAX_DECK_SLIDES",
]


SIGNED_BIGINT_MAX = 9_223_372_036_854_775_807
MAX_MATTER_NAME_CHARS = 200
MAX_MATTER_RETENTION_DAYS = 36_500
MAX_DRAFT_TITLE_CHARS = 240
# Pictures live inside a document as data URLs (about 900 KB each once the
# editor re-encodes them), so a paper with pictures needs the same room as a
# deck; the database cap on every draft kind is 8 MB as well.
MAX_DRAFT_CONTENT_BYTES = MAX_DECK_CONTENT_BYTES
MAX_DRAFT_REVISIONS = 200
MAX_DRAFT_LIST_LIMIT = 200
MAX_DRAFT_REVISION_LIST_LIMIT = 200
DRAFT_SANITIZER_VERSION = "sanitized-html-v1"
# A first save's key: a lowercase UUID, as the browser's crypto.randomUUID makes.
DRAFT_CREATE_KEY_PATTERN = r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
# Validation context key: the revision is being read back from the database.
_STORED = "stored"

DraftKind = Literal["document", "deck", "spreadsheet"]
DRAFT_KINDS: tuple[DraftKind, ...] = ("document", "deck", "spreadsheet")


@dataclass(frozen=True)
class _JsonDraftFormat:
    """A draft kind stored as canonical JSON under its own sanitizer id and bound."""

    kind: DraftKind
    label: str
    sanitizer_version: str
    max_content_bytes: int
    canonicalize: Callable[[str], str]
    content_sha256: Callable[[str], str]


_JSON_DRAFT_FORMATS = (
    _JsonDraftFormat(
        kind="deck",
        label="Deck",
        sanitizer_version=DECK_SANITIZER_VERSION,
        max_content_bytes=MAX_DECK_CONTENT_BYTES,
        canonicalize=canonicalize_deck_json,
        content_sha256=deck_content_sha256,
    ),
    _JsonDraftFormat(
        kind="spreadsheet",
        label="Spreadsheet",
        sanitizer_version=SHEET_SANITIZER_VERSION,
        max_content_bytes=MAX_SHEET_CONTENT_BYTES,
        canonicalize=canonicalize_sheet_json,
        content_sha256=sheet_content_sha256,
    ),
)
_JSON_FORMAT_BY_KIND = {item.kind: item for item in _JSON_DRAFT_FORMATS}
_JSON_FORMAT_BY_SANITIZER = {item.sanitizer_version: item for item in _JSON_DRAFT_FORMATS}


def sanitizer_version_for_kind(kind: str) -> str:
    json_format = _JSON_FORMAT_BY_KIND.get(kind)
    return DRAFT_SANITIZER_VERSION if json_format is None else json_format.sanitizer_version


def max_content_bytes_for_kind(kind: str) -> int:
    json_format = _JSON_FORMAT_BY_KIND.get(kind)
    return MAX_DRAFT_CONTENT_BYTES if json_format is None else json_format.max_content_bytes


class DraftContentTooLarge(ValueError):
    """Submitted content exceeds the bound for its draft kind."""


def canonicalize_draft_content(content: str, kind: str) -> str:
    """Canonical storable form for any kind; raises ``ValueError`` when unsafe."""

    if not isinstance(content, str):
        raise TypeError("Draft content must be a string.")
    bound = max_content_bytes_for_kind(kind)
    if len(content.encode("utf-8")) > bound:
        raise DraftContentTooLarge(f"Draft content is limited to {bound} UTF-8 bytes.")
    json_format = _JSON_FORMAT_BY_KIND.get(kind)
    if json_format is not None:
        return json_format.canonicalize(content)
    return sanitize_draft_html(content)


def content_sha256_for_kind(content: str, kind: str) -> str:
    json_format = _JSON_FORMAT_BY_KIND.get(kind)
    if json_format is None:
        return draft_content_sha256(content)
    return json_format.content_sha256(content)


MatterDeletionStatus = Literal["pending", "running", "failed", "ready", "complete"]
MatterDeletionStage = Literal["application", "review", "knowledge", "legacy"]

ScopedId = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]


def matter_now() -> datetime:
    return datetime.now(UTC)


def new_matter_id() -> str:
    return f"matter-{uuid4()}"


def new_draft_id() -> str:
    return f"draft-{uuid4()}"


def normalize_matter_name(value: str) -> str:
    return _normalize_label(value, label="Matter name", max_chars=MAX_MATTER_NAME_CHARS)


def normalize_draft_title(value: str) -> str:
    return _normalize_label(value, label="Draft title", max_chars=MAX_DRAFT_TITLE_CHARS)


def sanitize_draft_html(value: str) -> str:
    """Return bounded, non-executable HTML suitable for durable draft storage."""

    if not isinstance(value, str):
        raise TypeError("Draft content must be a string.")
    parser = _DraftHTMLSanitizer()
    try:
        parser.feed(value.replace("\x00", ""))
        parser.close()
    except ValueError as exc:
        raise ValueError("Draft content contains malformed HTML.") from exc
    sanitized = parser.render()
    # Escaping can grow content past the limit (a quote becomes `&#x27;`):
    # that is content too large (413), never malformed content.
    if len(sanitized.encode("utf-8")) > MAX_DRAFT_CONTENT_BYTES:
        raise DraftContentTooLarge(
            f"Draft content is limited to {MAX_DRAFT_CONTENT_BYTES} UTF-8 bytes."
        )
    return sanitized


def draft_content_sha256(content: str) -> str:
    return draft_content_digest(DRAFT_SANITIZER_VERSION, content)


def stored_content_under_current_rule(
    sanitizer_version: str, content: str, content_sha256: str
) -> tuple[str, str]:
    """Content and digest of a stored draft, under today's sanitizer rule.

    A rule can tighten without a new sanitizer id (picture stand-ins and `#`
    pictures were once kept). A row whose digest proves it is exactly what an
    earlier version of this code stored is cleaned to today's rule and given
    the matching digest, so it still opens; nothing is written back, every read
    cleans it the same way, and the next save stores the clean form. A row
    whose digest does not match is returned as it is and fails validation.
    """

    if sanitizer_version != DRAFT_SANITIZER_VERSION:
        return content, content_sha256
    if draft_content_sha256(content) != content_sha256:
        return content, content_sha256
    cleaned = sanitize_draft_html(content)
    if cleaned == content:
        return content, content_sha256
    return cleaned, draft_content_sha256(cleaned)


class Matter(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)

    id: ScopedId
    tenant_id: ScopedId
    name: str = Field(min_length=1, max_length=MAX_MATTER_NAME_CHARS)
    # Metadata only until A7 retention enforcement. ``None`` honestly means
    # that no matter-specific policy has been configured.
    retention_days: int | None = Field(default=None, ge=1, le=MAX_MATTER_RETENTION_DAYS)
    created_by_user_id: ScopedId
    version: int = Field(ge=1, le=SIGNED_BIGINT_MAX)
    created_at: datetime
    updated_at: datetime

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        return normalize_matter_name(value)

    @field_validator("created_at", "updated_at")
    @classmethod
    def require_aware_timestamp(cls, value: datetime) -> datetime:
        return _aware_utc(value)

    @model_validator(mode="after")
    def validate_clock_order(self) -> Matter:
        if self.updated_at < self.created_at:
            raise ValueError("Matter updated_at cannot precede created_at.")
        return self


class MatterMembership(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)

    matter_id: ScopedId
    tenant_id: ScopedId
    member_user_id: ScopedId
    added_by_user_id: ScopedId
    created_at: datetime

    @field_validator("created_at")
    @classmethod
    def require_aware_timestamp(cls, value: datetime) -> datetime:
        return _aware_utc(value)


class DraftDocument(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)

    id: ScopedId
    tenant_id: ScopedId
    owner_user_id: ScopedId
    matter_id: ScopedId | None = None
    archived: bool = False
    kind: DraftKind = "document"
    title: str = Field(min_length=1, max_length=MAX_DRAFT_TITLE_CHARS)
    current_revision: int = Field(ge=1, le=MAX_DRAFT_REVISIONS)
    created_at: datetime
    updated_at: datetime

    @field_validator("title")
    @classmethod
    def validate_title(cls, value: str) -> str:
        return normalize_draft_title(value)

    @field_validator("created_at", "updated_at")
    @classmethod
    def require_aware_timestamp(cls, value: datetime) -> datetime:
        return _aware_utc(value)

    @model_validator(mode="after")
    def validate_clock_order(self) -> DraftDocument:
        if self.updated_at < self.created_at:
            raise ValueError("Draft updated_at cannot precede created_at.")
        return self


class DraftRevision(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)

    draft_id: ScopedId
    tenant_id: ScopedId
    owner_user_id: ScopedId
    revision: int = Field(ge=1, le=MAX_DRAFT_REVISIONS)
    title: str = Field(min_length=1, max_length=MAX_DRAFT_TITLE_CHARS)
    content: str
    content_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    sanitizer_version: str = Field(pattern=r"^(sanitized-html|deck-json|sheet-json)-v[1-9][0-9]*$")
    created_at: datetime

    @field_validator("title")
    @classmethod
    def validate_title(cls, value: str) -> str:
        return normalize_draft_title(value)

    @field_validator("content")
    @classmethod
    def validate_content_bound(cls, value: str) -> str:
        # Outer ceiling shared by every kind; the per-kind bound is applied in
        # validate_canonical_content once the sanitizer id is known.
        if len(value.encode("utf-8")) > MAX_DECK_CONTENT_BYTES:
            raise ValueError(f"Draft content is limited to {MAX_DECK_CONTENT_BYTES} UTF-8 bytes.")
        return value

    @field_validator("created_at")
    @classmethod
    def require_aware_timestamp(cls, value: datetime) -> datetime:
        return _aware_utc(value)

    @property
    def kind(self) -> DraftKind:
        json_format = _JSON_FORMAT_BY_SANITIZER.get(self.sanitizer_version)
        return "document" if json_format is None else json_format.kind

    @classmethod
    def from_stored(cls, **fields: object) -> DraftRevision:
        """A revision read back from the database (see
        ``stored_content_under_current_rule``); anything else must already be
        canonical."""

        return cls.model_validate(fields, context={_STORED: True})

    @model_validator(mode="before")
    @classmethod
    def canonical_html(cls, data: object, info: ValidationInfo) -> object:
        """Sanitized HTML is checked (or, when stored, cleaned) here, once."""

        if not isinstance(data, dict) or data.get("sanitizer_version") != DRAFT_SANITIZER_VERSION:
            return data
        content = data.get("content")
        if not isinstance(content, str) or len(content.encode("utf-8")) > MAX_DRAFT_CONTENT_BYTES:
            return data  # the field and size checks report it
        if (info.context or {}).get(_STORED):
            content, digest = stored_content_under_current_rule(
                DRAFT_SANITIZER_VERSION, content, str(data.get("content_sha256"))
            )
            return {**data, "content": content, "content_sha256": digest}
        if sanitize_draft_html(content) != content:
            raise ValueError("Draft content is not canonical sanitized HTML.")
        return data

    @model_validator(mode="after")
    def validate_canonical_content(self) -> DraftRevision:
        if self.sanitizer_version == DRAFT_SANITIZER_VERSION:
            if len(self.content.encode("utf-8")) > MAX_DRAFT_CONTENT_BYTES:
                raise ValueError(
                    f"Draft content is limited to {MAX_DRAFT_CONTENT_BYTES} UTF-8 bytes."
                )
            if draft_content_sha256(self.content) != self.content_sha256:
                raise ValueError("Draft content digest does not match the stored snapshot.")
            return self
        json_format = _JSON_FORMAT_BY_SANITIZER.get(self.sanitizer_version)
        if json_format is None:
            raise ValueError("Unsupported draft sanitizer version.")
        label = json_format.label
        if json_format.canonicalize(self.content) != self.content:
            raise ValueError(f"{label} content is not canonical {label.lower()} JSON.")
        if json_format.content_sha256(self.content) != self.content_sha256:
            raise ValueError(f"{label} content digest does not match the stored snapshot.")
        return self


class DraftSnapshot(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)

    document: DraftDocument
    revision: DraftRevision

    @model_validator(mode="after")
    def validate_binding(self) -> DraftSnapshot:
        document = self.document
        revision = self.revision
        if (
            revision.draft_id != document.id
            or revision.tenant_id != document.tenant_id
            or revision.owner_user_id != document.owner_user_id
            or revision.revision != document.current_revision
            or revision.title != document.title
        ):
            raise ValueError("Draft document and current revision are inconsistent.")
        if revision.sanitizer_version != sanitizer_version_for_kind(document.kind):
            raise ValueError("Draft revision content does not match the document kind.")
        return self


class MatterDeletionResult(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)

    matter_id: ScopedId
    tenant_id: ScopedId
    unlinked_chat_thread_ids: list[ScopedId]
    unlinked_chat_folder_ids: list[ScopedId]
    unlinked_draft_ids: list[ScopedId]


class MatterDeletionJob(BaseModel):
    """Privacy-minimal durable cleanup intent; contains no work-product data."""

    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)

    matter_id: ScopedId
    tenant_id: ScopedId
    requested_by_user_id: ScopedId
    requested_matter_version: int = Field(ge=1, le=SIGNED_BIGINT_MAX)
    status: MatterDeletionStatus
    attempt_count: int = Field(ge=0, le=SIGNED_BIGINT_MAX)
    requested_at: datetime
    updated_at: datetime
    last_attempt_at: datetime | None = None
    lease_expires_at: datetime | None = None
    application_refs_cleared_at: datetime | None = None
    review_refs_cleared_at: datetime | None = None
    knowledge_refs_cleared_at: datetime | None = None
    legacy_refs_cleared_at: datetime | None = None
    completed_at: datetime | None = None
    last_error_stage: MatterDeletionStage | None = None

    @field_validator(
        "requested_at",
        "updated_at",
        "last_attempt_at",
        "lease_expires_at",
        "application_refs_cleared_at",
        "review_refs_cleared_at",
        "knowledge_refs_cleared_at",
        "legacy_refs_cleared_at",
        "completed_at",
    )
    @classmethod
    def require_aware_timestamp(cls, value: datetime | None) -> datetime | None:
        return None if value is None else _aware_utc(value)

    @model_validator(mode="after")
    def validate_lifecycle(self) -> MatterDeletionJob:
        if self.updated_at < self.requested_at:
            raise ValueError("Deletion job updated_at cannot precede requested_at.")
        if self.last_attempt_at is not None and self.last_attempt_at < self.requested_at:
            raise ValueError("Deletion attempts cannot precede the request.")
        if self.status == "running":
            if self.last_attempt_at is None or self.lease_expires_at is None:
                raise ValueError("Running deletion jobs require an active lease.")
            if self.lease_expires_at <= self.last_attempt_at:
                raise ValueError("Deletion job lease must expire after the attempt starts.")
        elif self.lease_expires_at is not None:
            raise ValueError("Only running deletion jobs may retain a lease.")
        if self.status == "complete":
            if self.completed_at is None or not self.all_references_cleared:
                raise ValueError("Complete deletion jobs require every cleanup stage.")
        elif self.completed_at is not None:
            raise ValueError("Only complete deletion jobs may have completed_at.")
        if self.status == "ready" and not self.all_references_cleared:
            raise ValueError("Ready deletion jobs require every cleanup stage.")
        if self.status == "failed" and self.last_error_stage is None:
            raise ValueError("Failed deletion jobs require a bounded error stage.")
        if self.status != "failed" and self.last_error_stage is not None:
            raise ValueError("Only failed deletion jobs may retain an error stage.")
        return self

    @property
    def all_references_cleared(self) -> bool:
        return all(
            timestamp is not None
            for timestamp in (
                self.application_refs_cleared_at,
                self.review_refs_cleared_at,
                self.knowledge_refs_cleared_at,
                self.legacy_refs_cleared_at,
            )
        )


class DraftRevisionCapacity(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)

    current_revision: int = Field(ge=1, le=MAX_DRAFT_REVISIONS)
    max_revisions: int = Field(default=MAX_DRAFT_REVISIONS, ge=1)
    remaining_revisions: int = Field(ge=0)

    @model_validator(mode="after")
    def validate_remaining(self) -> DraftRevisionCapacity:
        if self.max_revisions != MAX_DRAFT_REVISIONS:
            raise ValueError("Unsupported draft revision capacity.")
        if self.remaining_revisions != self.max_revisions - self.current_revision:
            raise ValueError("Draft revision capacity is inconsistent.")
        return self


class MatterCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=MAX_MATTER_NAME_CHARS)
    member_user_ids: list[ScopedId] = Field(default_factory=list, max_length=500)
    retention_days: int | None = Field(default=None, ge=1, le=MAX_MATTER_RETENTION_DAYS)


class MatterUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expected_version: int = Field(ge=1, le=SIGNED_BIGINT_MAX)
    name: str | None = Field(default=None, min_length=1, max_length=MAX_MATTER_NAME_CHARS)
    # Omission preserves the current policy; an explicit null clears this
    # metadata without triggering deletion or retention enforcement.
    retention_days: int | None = Field(default=None, ge=1, le=MAX_MATTER_RETENTION_DAYS)


class MatterMemberMutationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expected_version: int = Field(ge=1, le=SIGNED_BIGINT_MAX)


class DraftCreateRequest(BaseModel):
    """Create one private draft whose identifier is assigned by the server."""

    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=MAX_DRAFT_TITLE_CHARS)
    content: str
    matter_id: ScopedId | None = None
    # Immutable after creation: a deck stays a deck and a document a document.
    kind: DraftKind = "document"
    # The browser's own random key for this draft (crypto.randomUUID), sent
    # with every first save: the account makes one draft per key and owner.
    create_key: str | None = Field(default=None, pattern=DRAFT_CREATE_KEY_PATTERN)


class DraftCreateResult(DraftSnapshot):
    """A create's answer. ``created`` is false when the key's draft already
    existed: nothing in this request was written, and that draft is returned
    as it is now."""

    created: bool = True
    # True only when the draft is still at revision 1 and that revision is
    # exactly this request's title and content of the same kind, each cleaned
    # by the account's own rules: a save of it would store revision 1 again.
    same_as_first_revision: bool = False


class DraftRevisionMatchRequest(BaseModel):
    """A title and content to compare with one stored revision."""

    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=MAX_DRAFT_TITLE_CHARS)
    content: str


class DraftRevisionMatch(BaseModel):
    """Whether a save of the offered title and content would store exactly
    that revision. Nothing else is said."""

    same: bool


class DraftPutRequest(BaseModel):
    """CAS-update an existing private draft; PUT never creates caller-chosen IDs."""

    model_config = ConfigDict(extra="forbid")

    expected_revision: int = Field(ge=1, le=MAX_DRAFT_REVISIONS)
    title: str | None = Field(default=None, min_length=1, max_length=MAX_DRAFT_TITLE_CHARS)
    content: str | None = None
    # Omission preserves the current binding while an explicit null unlinks it.
    matter_id: ScopedId | None = None


class MatterDeletionResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)

    job: MatterDeletionJob


def _normalize_label(value: str, *, label: str, max_chars: int) -> str:
    if not isinstance(value, str):
        raise TypeError(f"{label} must be a string.")
    normalized = " ".join(value.replace("\x00", "").split())
    if not normalized:
        raise ValueError(f"{label} cannot be blank.")
    if len(normalized) > max_chars:
        raise ValueError(f"{label} is limited to {max_chars} characters.")
    return normalized


def _aware_utc(value: datetime) -> datetime:
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("Matter and draft timestamps must be timezone-aware.")
    return value.astimezone(UTC)


_ALLOWED_TAGS = frozenset(
    {
        "a",
        "b",
        "blockquote",
        "br",
        "code",
        # Imported Word tables keep their grid column widths.
        "col",
        "colgroup",
        "del",
        "div",
        "em",
        # Diagram figures: a rendered chart image plus its caption, or a
        # figure the browser still has to draw from data-diagram-source.
        "figcaption",
        "figure",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "hr",
        "i",
        "img",
        "ins",
        "li",
        "mark",
        "ol",
        "p",
        "pre",
        "s",
        "span",
        "strong",
        "sub",
        "sup",
        "table",
        "tbody",
        "td",
        "tfoot",
        "th",
        "thead",
        "tr",
        "u",
        "ul",
    }
)
_VOID_TAGS = frozenset({"br", "col", "hr", "img"})
# Removed with everything inside them: active content, form controls, and
# text the editor never shows (a template, a fallback, a closed dialog). The
# page removes the same set (apps/web/src/lib/draftRedline.ts
# `REMOVE_WITH_CONTENT`); the shared table
# __fixtures__/accountCleaningDocuments.json runs through both.
_DROP_CONTENT_TAGS = frozenset(
    {
        "applet",
        "audio",
        "base",
        "button",
        "canvas",
        "dialog",
        "embed",
        "form",
        "frame",
        "frameset",
        "iframe",
        "input",
        "link",
        "math",
        "meta",
        "noscript",
        "object",
        "option",
        "portal",
        "script",
        "select",
        "slot",
        "source",
        "style",
        "svg",
        "template",
        "textarea",
        "track",
        "video",
    }
)
# Elements the HTML parser closes as soon as they open: inside removed
# content, their end tag is never waited for.
_HTML_VOID_TAGS = frozenset(
    {
        "area",
        "base",
        "basefont",
        "bgsound",
        "br",
        "col",
        "embed",
        "frame",
        "hr",
        "img",
        "input",
        "keygen",
        "link",
        "meta",
        "param",
        "source",
        "track",
        "wbr",
    }
)
# Start tags that end a drawing (svg or math) when they appear in it: the
# HTML parser closes the drawing and reads them as page content.
_DRAWING_BREAKOUT_TAGS = frozenset(
    {
        "b", "big", "blockquote", "body", "br", "center", "code", "dd", "div", "dl", "dt",
        "em", "embed", "h1", "h2", "h3", "h4", "h5", "h6", "head", "hr", "i", "img", "li",
        "listing", "menu", "meta", "nobr", "ol", "p", "pre", "ruby", "s", "small", "span",
        "strong", "strike", "sub", "sup", "table", "tt", "u", "ul", "var",
    }
)  # fmt: skip
_GLOBAL_ATTRIBUTES = frozenset({"class", "dir", "lang", "style"})
_TAG_ATTRIBUTES = {
    "a": frozenset({"href", "rel", "target", "title"}),
    "figure": frozenset(
        {
            "data-diagram-kind",
            "data-diagram-language",
            "data-diagram-notes",
            "data-diagram-rendered",
            "data-diagram-source",
        }
    ),
    "col": frozenset({"span"}),
    "colgroup": frozenset({"span"}),
    "img": frozenset({"alt", "height", "src", "title", "width"}),
    "li": frozenset({"value"}),
    "ol": frozenset({"reversed", "start", "type"}),
    "td": frozenset({"colspan", "rowspan"}),
    "th": frozenset({"colspan", "rowspan", "scope"}),
}
# Includes the explicit formatting documents opened from Word or PDF carry
# (spacing, indents, borders, cell padding, caps, tab spacers) so a reload
# shows the page exactly as it was imported.
_SAFE_STYLE_PROPERTIES = frozenset(
    {
        "background-color",
        "border",
        "border-bottom",
        "border-collapse",
        "border-color",
        "border-left",
        "border-right",
        "border-style",
        "border-top",
        "border-width",
        "break-after",
        "break-before",
        "color",
        "display",
        "font-family",
        "font-size",
        "font-style",
        "font-variant",
        "font-variant-caps",
        "font-weight",
        "height",
        "letter-spacing",
        "line-height",
        "list-style-type",
        "margin",
        "margin-bottom",
        "margin-left",
        "margin-right",
        "margin-top",
        "max-width",
        "min-width",
        "padding",
        "padding-bottom",
        "padding-left",
        "padding-right",
        "padding-top",
        "page-break-after",
        "page-break-before",
        "table-layout",
        "text-align",
        "text-decoration",
        "text-decoration-line",
        "text-indent",
        "text-transform",
        "vertical-align",
        "white-space",
        "width",
    }
)
# Properties whose values are a closed set rather than free-form text.
_ENUMERATED_STYLE_VALUES = {
    "display": frozenset({"inline-block"}),
}
_SAFE_STYLE_VALUE = re.compile(r"^[a-zA-Z0-9\s#.,%()'\"/+\-]*$")
_SAFE_CLASS = re.compile(r"^[a-zA-Z0-9_\- ]*$")
_SAFE_DIMENSION = re.compile(r"^[0-9]{1,5}(?:\.[0-9]{1,3})?(?:px|pt|em|rem|%)?$")
# Diagram source and notes travel percent-encoded (encodeURIComponent output),
# so only that alphabet is accepted — never quotes, brackets, or markup. They
# have no length cap of their own (the draft's size limit bounds them): a
# figure that lost its source could never be drawn again. The page keeps them
# by the same rule (apps/web/src/lib/draftRedline.ts; both run the shared
# table apps/web/src/lib/__fixtures__/accountDiagramAttributes.json).
_URI_COMPONENT = re.compile(r"^[A-Za-z0-9%\-_.!~*'()]*$")
_DIAGRAM_LANGUAGE = re.compile(r"[A-Za-z0-9_+-]{0,32}")
# The longest diagram source and notes the account copy keeps, in characters
# of their encoded form; None is no cap of their own (the draft's size limit
# bounds them). The page reads the same values
# (apps/web/src/lib/__fixtures__/accountDiagramLimits.json). A build that sets
# a cap again still opens and lists drafts stored without one
# (stored_content_under_current_rule cleans them on read), as
# tests/test_draft_diagram_attribute_rule.py proves.
DIAGRAM_SOURCE_LIMIT: int | None = None
DIAGRAM_NOTES_LIMIT: int | None = None


def _encoded_text(value: str, limit: int | None) -> str | None:
    if limit is not None and len(value) > limit:
        return None
    return value if _URI_COMPONENT.fullmatch(value) else None


# Each diagram attribute's form, in the same shape as the page's
# `DIAGRAM_ATTRIBUTE_FORMS`: the kept value, or None to drop the attribute.
# The limits are read when a value is, so a build (or a test) can set them.
_DIAGRAM_ATTRIBUTE_FORMS: dict[str, Callable[[str], str | None]] = {
    "data-diagram-source": lambda value: _encoded_text(value, DIAGRAM_SOURCE_LIMIT),
    "data-diagram-notes": lambda value: _encoded_text(value, DIAGRAM_NOTES_LIMIT),
    "data-diagram-kind": lambda value: value if value == "structure" else None,
    "data-diagram-rendered": lambda value: value if value in {"true", "failed"} else None,
    "data-diagram-language": lambda value: (
        value.lower() if _DIAGRAM_LANGUAGE.fullmatch(value) else None
    ),
}


_SVG_PAGE_POINTS = frozenset({"foreignobject", "desc", "title"})
_MATH_TEXT_POINTS = frozenset({"mi", "mo", "mn", "ms", "mtext"})
_MATH_TEXT_DRAWING_TAGS = frozenset({"mglyph", "malignmark"})
_FONT_BREAKOUT_ATTRIBUTES = frozenset({"color", "face", "size"})
# The HTML parser's "special" elements: an end tag for another element stops
# at them. And the elements that bound an end tag's search by scope.
_SPECIAL_TAGS = frozenset(
    {
        "address", "applet", "area", "article", "aside", "base", "basefont", "bgsound",
        "blockquote", "body", "br", "button", "caption", "center", "col", "colgroup", "dd",
        "details", "dir", "div", "dl", "dt", "embed", "fieldset", "figcaption", "figure",
        "footer", "form", "frame", "frameset", "h1", "h2", "h3", "h4", "h5", "h6", "head",
        "header", "hgroup", "hr", "html", "iframe", "img", "input", "keygen", "li", "link",
        "listing", "main", "marquee", "menu", "meta", "nav", "noembed", "noframes",
        "noscript", "object", "ol", "p", "param", "plaintext", "pre", "script", "search",
        "section", "select", "source", "style", "summary", "table", "tbody", "td",
        "template", "textarea", "tfoot", "th", "thead", "title", "tr", "track", "ul", "wbr",
        "xmp",
    }
)  # fmt: skip
_SCOPE_BOUNDARY_TAGS = frozenset(
    {"applet", "caption", "html", "marquee", "object", "table", "td", "template", "th"}
)
# Start tags that first close an open paragraph (when no scope boundary or
# button stands between), and those that close an open list box.
_PARAGRAPH_CLOSERS = frozenset(
    {
        "address", "article", "aside", "blockquote", "center", "dd", "details", "dialog",
        "dir", "div", "dl", "dt", "fieldset", "figcaption", "figure", "footer", "form",
        "h1", "h2", "h3", "h4", "h5", "h6", "header", "hgroup", "hr", "li", "listing",
        "main", "menu", "nav", "ol", "p", "plaintext", "pre", "search", "section",
        "summary", "table", "ul", "xmp",
    }
)  # fmt: skip
_LIST_BOX_CLOSERS = frozenset({"input", "keygen", "select", "textarea"})
_TABLE_PARTS = frozenset({"table", "tbody", "tfoot", "thead", "tr"})
# Elements whose content the HTML parser reads as text (with scripting on, as
# in the editor), even when written self-closed.
_RAW_TEXT_TAGS = frozenset(
    {"iframe", "noembed", "noframes", "noscript", "plaintext", "script", "style", "xmp"}
)
_ESCAPABLE_TEXT_TAGS = frozenset({"textarea", "title"})
# End tags that close their element by scope, through special elements.
_SCOPED_END_TAGS = frozenset(
    {
        "address", "applet", "article", "aside", "blockquote", "button", "center", "dd",
        "details", "dialog", "dir", "div", "dl", "dt", "fieldset", "figcaption", "figure",
        "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hgroup", "li", "listing",
        "main", "marquee", "menu", "nav", "object", "ol", "p", "pre", "search", "section",
        "summary", "ul",
    }
)  # fmt: skip


@dataclass(frozen=True)
class _Held:
    """An element open inside removed content: its name, the language it is
    read in (`html`, `svg`, or `math`), and whether page content is read
    inside it again (`html` for an HTML integration point, `text` for a
    MathML text one)."""

    tag: str
    space: str
    point: str = ""

    @property
    def special(self) -> bool:
        if self.space == "html":
            return self.tag in _SPECIAL_TAGS
        return bool(self.point) or self.tag == "annotation-xml"

    @property
    def boundary(self) -> bool:
        return (self.tag in _SCOPE_BOUNDARY_TAGS) if self.space == "html" else self.special


class _HeldStack:
    """Removed content's open elements, kept as the HTML parser keeps them.
    Each question is answered from an index (never by walking the stack), and
    closing pops only what closes, so a document costs time in proportion to
    its length however it nests."""

    _MARKS = ("page", "point", "special", "boundary")

    def __init__(self) -> None:
        self.items: list[_Held] = []
        self._where: dict[str, list[int]] = {}
        self._marks: dict[str, list[int]] = {mark: [] for mark in self._MARKS}

    def __bool__(self) -> bool:
        return bool(self.items)

    @property
    def top(self) -> _Held:
        return self.items[-1]

    def push(self, held: _Held) -> None:
        index = len(self.items)
        self.items.append(held)
        self._where.setdefault(held.tag, []).append(index)
        for mark in self._marked(held):
            self._marks[mark].append(index)

    @staticmethod
    def _marked(held: _Held) -> list[str]:
        marks = {"page": held.space == "html", "point": bool(held.point)}
        marks |= {"special": held.special, "boundary": held.boundary}
        return [mark for mark, on in marks.items() if on]

    def last(self, tag: str) -> int:
        where = self._where.get(tag)
        return where[-1] if where else -1

    def last_mark(self, mark: str) -> int:
        marks = self._marks[mark]
        return marks[-1] if marks else -1

    def pop_through(self, index: int) -> None:
        """Close the element at `index` and every element opened inside it."""
        while len(self.items) > max(index, 0):
            held = self.items.pop()
            self._where[held.tag].pop()
            for mark in self._marked(held):
                self._marks[mark].pop()

    def clear(self) -> None:
        self.pop_through(0)


def _reads_as_page(parent: _Held, tag: str) -> bool:
    """Whether a start tag inside `parent` is read as page content (not as
    part of a drawing)."""
    if parent.space == "html" or parent.point == "html":
        return True
    if parent.point == "text":
        return tag not in _MATH_TEXT_DRAWING_TAGS
    return parent.space == "math" and parent.tag == "annotation-xml" and tag == "svg"


def _encoded_as_page(attrs: list[tuple[str, str | None]]) -> bool:
    for name, value in attrs:
        if name.lower() == "encoding":
            return (value or "").lower() in {"text/html", "application/xhtml+xml"}
    return False


def _held_element(parent: _Held | None, tag: str, attrs: list[tuple[str, str | None]]) -> _Held:
    if parent is None or _reads_as_page(parent, tag):
        space = tag if tag in {"svg", "math"} else "html"
    else:
        space = parent.space
    point = ""
    if space == "svg" and tag in _SVG_PAGE_POINTS:
        point = "html"
    elif space == "math" and tag in _MATH_TEXT_POINTS:
        point = "text"
    elif space == "math" and tag == "annotation-xml" and _encoded_as_page(attrs):
        point = "html"
    return _Held(tag, space, point)


def _ends_drawing(top: _Held, tag: str, attrs: list[tuple[str, str | None]]) -> bool:
    """Whether a start tag closes the drawing it appears in."""
    if _reads_as_page(top, tag):
        return False
    if tag == "font":
        return any(name.lower() in _FONT_BREAKOUT_ATTRIBUTES for name, _ in attrs)
    return tag in _DRAWING_BREAKOUT_TAGS


class _DraftHTMLSanitizer(HTMLParser):
    def __init__(self) -> None:
        # Scripting on: a <noscript> is read as text, as in the editor.
        super().__init__(convert_charrefs=False, scripting=True)
        self._parts: list[str] = []
        self._open_tags: list[str] = []
        self._open_counts: dict[str, int] = {}
        # Elements open on the page that are not kept (their content is):
        # their end tag can still close removed content opened inside them.
        self._unwrapped_counts: dict[str, int] = {}
        self._held = _HeldStack()
        self._in_drawing = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self._start(tag.lower(), attrs, closed=False)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag = tag.lower()
        self._start(tag, attrs, closed=True)
        # `<title/>` still opens a title: its content is text up to `</title>`.
        if not self._in_drawing and tag in _RAW_TEXT_TAGS | _ESCAPABLE_TEXT_TAGS:
            super().set_cdata_mode(tag, escapable=tag in _ESCAPABLE_TEXT_TAGS)

    def set_cdata_mode(self, elem: str, *, escapable: bool = False) -> None:
        # Inside a drawing, <style> or <title> is the drawing's own element,
        # read as markup.
        if not self._in_drawing:
            super().set_cdata_mode(elem, escapable=escapable)

    def _start(self, tag: str, attrs: list[tuple[str, str | None]], *, closed: bool) -> None:
        if self._held and self._before_held_start(tag, attrs):
            return
        if tag == "form" and not self._held and self._in_table():
            return
        self._in_drawing = bool(self._held) and not _reads_as_page(self._held.top, tag)
        if self._held or tag in _DROP_CONTENT_TAGS:
            self._hold(tag, attrs, closed=closed)
            return
        if tag not in _ALLOWED_TAGS:
            if tag not in _HTML_VOID_TAGS:
                self._unwrapped_counts[tag] = self._unwrapped_counts.get(tag, 0) + 1
            return
        rendered = self._safe_attributes(tag, attrs)
        self._parts.append(f"<{tag}{rendered}>")
        # `<p/>` opens a paragraph: only void elements close at once.
        if tag not in _VOID_TAGS:
            self._open_tags.append(tag)
            self._open_counts[tag] = self._open_counts.get(tag, 0) + 1

    def _hold(self, tag: str, attrs: list[tuple[str, str | None]], *, closed: bool) -> None:
        """Remember an element opened inside removed content, unless it is one
        the HTML parser closes at once (a void element, or a self-closed one
        in a drawing)."""
        held = _held_element(self._held.top if self._held else None, tag, attrs)
        if held.space == "html" and tag in _HTML_VOID_TAGS:
            return
        if closed and held.space != "html":
            return
        self._held.push(held)

    def _in_table(self) -> bool:
        """Whether the page's current element is a table or one of its rows
        (where a form opens and closes at once, holding nothing)."""
        return bool(self._open_tags) and self._open_tags[-1] in _TABLE_PARTS

    def _before_held_start(self, tag: str, attrs: list[tuple[str, str | None]]) -> bool:
        """Close removed content that a start tag closes: a drawing (by the
        tags that end one), a list box (by another control), or what stands
        inside an open paragraph (by a block that closes the paragraph).
        True when the start tag has done all it does (a list box in a list
        box only closes it)."""
        if _ends_drawing(self._held.top, tag, attrs):
            self._leave_drawing()
        elif self._held.items[0].tag == "select":
            if tag in _LIST_BOX_CLOSERS:
                self._held.clear()
                return tag == "select"
        elif tag in _PARAGRAPH_CLOSERS and self._closes_paragraph_outside():
            self._held.clear()
            self._close_open("p")
        return False

    def _closes_paragraph_outside(self) -> bool:
        """Whether an open paragraph outside the removed content is in reach
        (no scope boundary or button inside, and not within a drawing)."""
        if not self._open_counts.get("p") or self._held.top.space != "html":
            return False
        return self._held.last_mark("boundary") < 0 and self._held.last("button") < 0

    def _leave_drawing(self) -> None:
        """Close drawing elements down to the nearest page element or point."""
        self._held.pop_through(max(self._held.last_mark("page"), self._held.last_mark("point")) + 1)

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if not self._held:
            self._close_open(tag)
            return
        if self._held.top.space != "html":
            if tag in {"p", "br"}:
                self._leave_drawing()
            elif self._end_drawing_element(tag):
                return
        self._end_page_element(tag)

    def _end_drawing_element(self, tag: str) -> bool:
        """A drawing's end tag closes its element when no page element stands
        between; otherwise it is read as a page end tag."""
        index = self._held.last(tag)
        if index < 0 or index <= self._held.last_mark("page"):
            return False
        self._held.pop_through(index)
        return True

    def _end_page_element(self, tag: str) -> None:
        if not self._held:
            self._after_held(tag)
            return
        index = self._held_closes(tag)
        if index >= 0:
            self._held.pop_through(index)
        elif self._closes_outside(tag):
            self._held.clear()
            self._close_open(tag)

    def _after_held(self, tag: str) -> None:
        # `</br>` is read as `<br>`.
        if tag == "br":
            self._start("br", [], closed=False)
        else:
            self._close_open(tag)

    def _held_closes(self, tag: str) -> int:
        """The held page element this end tag closes, or -1. `</form>` closes
        only a form that holds nothing open; an end tag read by scope passes
        special elements but not scope boundaries; any other stops at the
        nearest special element."""
        index = self._held.last(tag)
        if index < 0 or self._held.items[index].space != "html":
            return -1
        if tag in {"select", "template"}:
            return index
        if tag == "form":
            return index if index == len(self._held.items) - 1 else -1
        mark = "boundary" if tag in _SCOPED_END_TAGS else "special"
        return index if self._held.last_mark(mark) <= index else -1

    def _closes_outside(self, tag: str) -> bool:
        """Whether an end tag for an element open outside the removed content
        closes the removed content too. A list box ignores every end tag but
        its own."""
        open_outside = self._open_counts.get(tag) or self._unwrapped_counts.get(tag)
        if not open_outside or self._held.items[0].tag == "select":
            return False
        mark = "boundary" if tag in _SCOPED_END_TAGS else "special"
        return self._held.last_mark(mark) < 0

    def _close_open(self, tag: str) -> None:
        if self._unwrapped_counts.get(tag):
            self._unwrapped_counts[tag] -= 1
        if not self._open_counts.get(tag):
            return
        while self._open_tags:
            open_tag = self._open_tags.pop()
            self._open_counts[open_tag] -= 1
            self._parts.append(f"</{open_tag}>")
            if open_tag == tag:
                return

    def handle_data(self, data: str) -> None:
        if not self._held:
            self._parts.append(escape(data.replace("\x00", ""), quote=False))

    def handle_entityref(self, name: str) -> None:
        if not self._held:
            self._parts.append(f"&{name};")

    def handle_charref(self, name: str) -> None:
        if not self._held:
            self._parts.append(f"&#{name};")

    def render(self) -> str:
        for tag in reversed(self._open_tags):
            self._parts.append(f"</{tag}>")
        self._open_tags.clear()
        return "".join(self._parts)

    @classmethod
    def _safe_attributes(
        cls,
        tag: str,
        attrs: list[tuple[str, str | None]],
    ) -> str:
        safe: dict[str, str] = {}
        seen: set[str] = set()
        allowed = _GLOBAL_ATTRIBUTES | _TAG_ATTRIBUTES.get(tag, frozenset())
        for raw_name, raw_value in attrs:
            name = raw_name.lower()
            # A repeated attribute: the first one counts, as in the browser
            # (whatever this rule makes of it), so the page and the account
            # copy read the same value.
            if name in seen:
                continue
            seen.add(name)
            value = raw_value or ""
            if name not in allowed or name.startswith("on"):
                continue
            candidate = cls._safe_attribute_value(tag, name, value)
            if candidate is not None:
                safe[name] = candidate
        if tag == "a" and safe.get("target") == "_blank":
            safe["rel"] = "noopener noreferrer"
        return "".join(
            f' {name}="{escape(value, quote=True)}"' for name, value in sorted(safe.items())
        )

    @staticmethod
    def _safe_attribute_value(tag: str, name: str, value: str) -> str | None:
        # NUL characters go first, then the spaces they stood between (the
        # page reads a value the same way: draftPictureKeep.ts
        # `serverAttributeValue`).
        value = value.replace("\x00", "").strip()
        if any(ord(character) < 32 for character in value):
            return None
        rule = _ATTRIBUTE_RULES.get(name)
        return value[:500] if rule is None else rule(tag, name, value)


_COUNT = re.compile(r"[0-9]{1,5}")


def _count(value: str) -> str | None:
    """A count from 1 to 10,000 written in ASCII digits. (str.isdigit also
    accepts "²" and "٢", which int() refuses or reads as another number.)"""
    return value if _COUNT.fullmatch(value) and 0 < int(value) <= 10_000 else None


def _one_of_lowercase(options: frozenset[str]) -> Callable[[str, str, str], str | None]:
    return lambda _tag, _name, value: value.lower() if value.lower() in options else None


def _safe_rel(value: str) -> str | None:
    allowed = {token.lower() for token in value.split()} & {"nofollow", "noopener", "noreferrer"}
    return " ".join(sorted(allowed)) if allowed else None


def _safe_list_type(tag: str, value: str) -> str | None:
    if tag != "ol":
        return value[:500]
    return value if value in {"1", "A", "a", "I", "i"} else None


# Each checked attribute's rule: (tag, name, value) -> the kept value, or None
# to drop it. Any other allowed attribute keeps its first 500 characters.
_ATTRIBUTE_RULES: dict[str, Callable[[str, str, str], str | None]] = {
    "style": lambda _tag, _name, value: _sanitize_style(value),
    "class": lambda tag, _name, value: _safe_class(tag, value),
    "href": lambda tag, name, value: _safe_url(tag, name, value),
    "src": lambda tag, name, value: _safe_url(tag, name, value),
    **dict.fromkeys(
        ("height", "width"),
        lambda _tag, _name, value: value if _SAFE_DIMENSION.fullmatch(value) else None,
    ),
    **dict.fromkeys(
        ("colspan", "rowspan", "span", "start", "value"),
        lambda _tag, _name, value: _count(value),
    ),
    "reversed": lambda _tag, _name, value: "" if value in {"", "reversed"} else None,
    "target": lambda _tag, _name, value: value if value in {"_blank", "_self"} else None,
    "rel": lambda _tag, _name, value: _safe_rel(value),
    "dir": _one_of_lowercase(frozenset({"auto", "ltr", "rtl"})),
    "scope": _one_of_lowercase(frozenset({"col", "colgroup", "row", "rowgroup"})),
    "type": lambda tag, _name, value: _safe_list_type(tag, value),
    **{
        name: (lambda form: lambda _tag, _name, value: form(value))(form)
        for name, form in _DIAGRAM_ATTRIBUTE_FORMS.items()
    },
}


# A chart's class names belong to its frame and its row of bars only; on
# anything else they would only borrow the chart's look. The page's sanitizer
# applies the same rule (apps/web/src/lib/draftRedline.ts `CLASS_TAGS`).
_CLASS_TAGS = {"document-chart-block": "figure", "document-chart-bars": "div"}


def _safe_class(tag: str, value: str) -> str | None:
    if len(value) > 200 or not _SAFE_CLASS.fullmatch(value):
        return None
    tokens = value.split()
    kept = [token for token in tokens if _CLASS_TAGS.get(token, tag) == tag]
    if len(kept) == len(tokens):
        return value
    return " ".join(kept) or None


def _sanitize_style(value: str) -> str | None:
    if any(token in value.lower() for token in ("url", "expression", "@import", "\\")):
        return None
    declarations: list[str] = []
    for raw_declaration in value.split(";"):
        if ":" not in raw_declaration:
            continue
        raw_property, raw_value = raw_declaration.split(":", 1)
        property_name = raw_property.strip().lower()
        property_value = raw_value.strip()
        enumerated = _ENUMERATED_STYLE_VALUES.get(property_name)
        if enumerated is not None and property_value.lower() not in enumerated:
            continue
        if (
            property_name in _SAFE_STYLE_PROPERTIES
            and len(property_value) <= 160
            and _SAFE_STYLE_VALUE.fullmatch(property_value)
        ):
            declarations.append(f"{property_name}: {property_value}")
    return "; ".join(declarations) if declarations else None


def _safe_url(tag: str, name: str, value: str) -> str | None:
    """A link may go to a place in the document (`#...`) or the web; a picture
    is kept only as PNG or JPEG data. A revision's stand-in address
    (`/api/drafts/preserved-assets/...`) answers nothing once the revision is
    over, so it is never kept: the page's own rule is the same
    (apps/web/src/lib/draftPictureKeep.ts, shared table
    __fixtures__/accountPictureAddresses.json)."""
    if not value or any(character.isspace() for character in value):
        return None
    lowered = value.lower()
    if name == "href" and lowered.startswith("#"):
        return value
    parsed = urlsplit(value)
    if name == "href" and parsed.scheme.lower() in {"http", "https", "mailto"}:
        return value
    if (
        tag == "img"
        and name == "src"
        and lowered.startswith(("data:image/png;base64,", "data:image/jpeg;base64,"))
    ):
        return value
    return None
