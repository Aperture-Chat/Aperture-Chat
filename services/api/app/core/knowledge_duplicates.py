"""Telling what a knowledge base already holds from something new.

A file is recognised by its bytes, never its name, against the originals the
base keeps, so a library filled by an earlier version needs nothing recorded
first. A web page is recognised by its address.
"""

from __future__ import annotations

import hashlib
from collections.abc import Iterable
from typing import BinaryIO
from urllib.parse import urlsplit

from app.core.knowledge_originals import DocumentRef, KnowledgeOriginalStore
from app.models.schemas import KnowledgeDocument


def file_digest(source: BinaryIO) -> str:
    source.seek(0)
    digest = hashlib.file_digest(source, "sha256").hexdigest()
    source.seek(0)
    return digest


def document_holding(
    originals: KnowledgeOriginalStore,
    documents: Iterable[KnowledgeDocument],
    *,
    digest: str,
    byte_count: int,
) -> KnowledgeDocument | None:
    """The document whose stored file is this one. Only files of the same size are read."""
    return next(
        (
            document
            for document in documents
            if _stored_digest(originals, document, byte_count) == digest
        ),
        None,
    )


def _stored_digest(
    originals: KnowledgeOriginalStore, document: KnowledgeDocument, byte_count: int
) -> str | None:
    path = originals.path(
        DocumentRef(document.tenant_id, document.knowledge_config_id, document.id)
    )
    try:
        if path is None or path.stat().st_size != byte_count:
            return None
        with path.open("rb") as stored:
            return file_digest(stored)
    except OSError:
        # Removed or unreadable since it was listed, so there is nothing to compare.
        return None


def web_address(url: str) -> str:
    """The same for every way of typing one page's address."""
    parts = urlsplit(url.strip())
    query = f"?{parts.query}" if parts.query else ""
    return f"{parts.netloc.casefold()}{parts.path.rstrip('/')}{query}"


def already_here_note(name: str, document: KnowledgeDocument) -> str:
    held_as = document.folder_file.path if document.folder_file else document.name
    subject = (
        f"{name} is already in this knowledge base"
        if held_as == name
        else f"{name} is the same file as {held_as}, which is already in this knowledge base"
    )
    note = f"{subject}, so it was not added again."
    if document.status != "metadata-only":
        return note
    return (
        f"{note} No text could be read from it before. To have it read again, "
        "remove it first, then add it."
    )


def same_name_note(name: str) -> str:
    return (
        f"This knowledge base already had a file named {name} with different contents. "
        "Both are kept. If this is a newer version, remove the older one."
    )
