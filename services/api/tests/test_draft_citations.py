"""Knowledge markers in a server-written draft read as Drafts writes them.

The first table is shared by meaning with ``draftCitations.test.ts``: a draft
must cite the same way whether the browser or a scheduled run wrote it.
"""

from __future__ import annotations

import pytest

from app.core.draft_citations import plain_draft_citations, with_draft_sources
from app.models.schemas import ChatCitation


def cite(k_index: int, name: str, start: int | None = None, end: int | None = None) -> ChatCitation:
    return ChatCitation(
        id=f"c{k_index}",
        k_index=k_index,
        source_name=name,
        source_type="upload",
        source_uri="",
        snippet="",
        page_start=start,
        page_end=end or start,
    )


LEASE = cite(1, "Harbor lease.pdf", 3)
NOTE = cite(2, "client_note-final.docx", 1)
SURVEY = cite(3, "Site Survey.pdf")
ALL = [LEASE, NOTE, SURVEY]


@pytest.mark.parametrize(
    ("text", "written"),
    [
        ("The fee is four percent. [K1]", "The fee is four percent. (Harbor lease, p. 3)"),
        ("Cracks were found. [K3]", "Cracks were found. (Site Survey)"),
        ("The fee [K1] applies monthly.", "The fee (Harbor lease, p. 3) applies monthly."),
        ("Both. [K1, K2]", "Both. (Harbor lease, p. 3; client note-final, p. 1)"),
        ("Both. [K1][K2]", "Both. (Harbor lease, p. 3; client note-final, p. 1)"),
        ("Both. [K1] [K2]", "Both. (Harbor lease, p. 3; client note-final, p. 1)"),
        ("Both. [K1, K3]", "Both. (Harbor lease, p. 3; Site Survey)"),
        ("Two. [K2-K3]", "Two. (client note-final, p. 1; Site Survey)"),
        ("Same. [K1][K1]", "Same. (Harbor lease, p. 3)"),
        ("Invented. [K9] Next sentence.", "Invented. Next sentence."),
        ("Claim. [K1, K9]", "Claim. (Harbor lease, p. 3)"),
        ("One [K1]\n[K2] Two", "One (Harbor lease, p. 3)\n(client note-final, p. 1) Two"),
        # Forms the chat grammar reads as markers must not survive either.
        ("The fee【K1】applies.", "The fee(Harbor lease, p. 3)applies."),
        ("The fee [K1, p. 3].", "The fee (Harbor lease, p. 3)."),
    ],
)
def test_a_marker_becomes_the_file_and_page(text: str, written: str) -> None:
    assert plain_draft_citations(text, ALL) == written


@pytest.mark.parametrize(
    "text", ["See [1], [citation needed], [Kansas], and Exhibit [K-1].", "Form [W2] is attached.", "Nothing."]
)
def test_ordinary_brackets_stay(text: str) -> None:
    assert plain_draft_citations(text, ALL) == text


def test_a_passage_over_several_pages_names_the_range() -> None:
    assert plain_draft_citations("Terms [K1]", [cite(1, "Lease.pdf", 3, 5)]) == "Terms (Lease, pp. 3-5)"


def test_the_draft_ends_with_each_cited_document_once() -> None:
    citations = [LEASE, NOTE, cite(3, "Harbor lease.pdf", 9), cite(4, "Harbor lease.pdf", 3)]
    draft = with_draft_sources("The fee is four percent [K1, K3, K4]. Noted [K2].", citations)
    assert draft.endswith("\n\n## Sources\n1. Harbor lease, p. 3; p. 9\n2. client note-final, p. 1")
    assert "[K" not in draft


def test_a_draft_that_cites_nothing_has_no_source_list() -> None:
    assert with_draft_sources("A plain memo.", []) == "A plain memo."


@pytest.mark.parametrize("heading", ["## Sources", "Sources:", "**Works Cited**"])
def test_a_draft_with_its_own_source_list_gets_no_second_one(heading: str) -> None:
    draft = with_draft_sources(f"The fee is four percent [K1].\n\n{heading}\n- [Rule](https://example.com)", [LEASE])
    assert draft.count("ources") + draft.count("Works Cited") == 1
    assert "(Harbor lease, p. 3)" in draft


def test_a_long_run_of_spaces_after_a_marker_is_read_quickly() -> None:
    text = "[K1]" + " " * 60_000 + "end"
    assert plain_draft_citations(text, ALL).startswith("(Harbor lease, p. 3)")
