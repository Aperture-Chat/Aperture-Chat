"""Knowledge citations as a draft writes them.

Chat shows a source behind a ``[K#]`` marker, which means nothing in a document.
The browser turns each marker into the file and page when it writes a draft
(``plainDraftCitations`` in apps/web/src/lib/draftCitations.ts). A scheduled run
has no browser, so this writes the same words. Which brackets are markers is
decided in one place, app/core/citation_use.py.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import Protocol

from app.core.citation_use import _MARKER_GROUP, marker_spans
from app.models.schemas import ChatCitation

# Markers side by side read as one citation. The leading space is matched only
# from its first character, so a long run of spaces is not rescanned.
_MARKERS = re.compile(rf"(?:(?<![ \t])([ \t]+))?({_MARKER_GROUP}(?:[ \t]*{_MARKER_GROUP})*)")
_FILE_EXTENSION = re.compile(r"\.[a-z0-9]{1,5}$", re.IGNORECASE)
_SOURCE_LIST = re.compile(r"^\W*(?:sources|references|works? cited)\W*$", re.IGNORECASE | re.MULTILINE)


class Paged(Protocol):
    page_start: int | None
    page_end: int | None


def _name(citation: ChatCitation) -> str:
    name = _FILE_EXTENSION.sub("", citation.source_name)
    return " ".join(re.sub(r'[_"\\]+', " ", name).split())


def page_range(citation: Paged) -> str:
    """"p. 3" or "pp. 3-5"; empty where the source has no pages."""
    start, end = citation.page_start, citation.page_end
    if not start:
        return ""
    return f"pp. {start}-{end}" if end and end != start else f"p. {start}"


def _place(citation: ChatCitation) -> str:
    return ", ".join(part for part in (_name(citation), page_range(citation)) if part)


def plain_draft_citations(text: str, citations: Sequence[ChatCitation]) -> str:
    """``text`` with each knowledge marker written out as the file and page.

    A number with no source was invented, so its marker goes.
    """
    places = {citation.k_index: _place(citation) for citation in citations if citation.k_index}

    def written(markers: re.Match[str]) -> str:
        spans = marker_spans(markers[2], "K")
        if not spans:
            return markers[0]
        named = [places[number] for first, last in spans for number in sorted(places) if first <= number <= last]
        return f"{markers[1] or ''}({'; '.join(dict.fromkeys(named))})" if named else ""

    return _MARKERS.sub(written, text)


def with_draft_sources(text: str, citations: Sequence[ChatCitation]) -> str:
    """A draft's text with plain citations and, at its end, each document cited.

    A text that already ends in its own source list keeps only that one.
    """
    body = plain_draft_citations(text, citations)
    pages: dict[str, dict[str, None]] = {}
    for citation in citations:
        if citation.k_index:
            pages.setdefault(_name(citation), {})[page_range(citation)] = None
    if not pages or _SOURCE_LIST.search(body):
        return body
    entries = [
        f"{index}. {', '.join(part for part in (name, '; '.join(filter(None, places))) if part)}"
        for index, (name, places) in enumerate(pages.items(), start=1)
    ]
    return "\n".join([f"{body.rstrip()}\n\n## Sources", *entries])
