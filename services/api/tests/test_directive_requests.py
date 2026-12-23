"""A requirement is something the person asked for, not a word they used.

A reply is marked "requirement not met" against this list, so a word that only
names a thing (a brief, a five page exhibit, the picture on page 3) must not
become one. A real request that is missed costs far less than a false alarm.
"""

from __future__ import annotations

import time

import pytest

from app.core.directives import extract_chat_directives, extract_directives, extract_draft_directives
from app.core.requested_output import own_words


def _asked(prompt: str) -> list[str]:
    return [directive.id for directive in extract_directives(prompt)]


@pytest.mark.parametrize(
    ("prompt", "requirement"),
    [
        ("Write a legal brief on standing.", "longform"),
        ("Write a brief.", "longform"),
        ("Draft a brief in support of the motion to dismiss.", "longform"),
        ("Please prepare a memo on force majeure.", "longform"),
        ("Can you write me a report about the Q3 numbers?", "longform"),
        ("Could you please draft a detailed memorandum on venue?", "longform"),
        ("I need a white paper on data retention.", "longform"),
        ("I'd like you to write a report on due process.", "longform"),
        ("Review the lease and write a memo about the risks.", "longform"),
        ("Turn these notes into a report.", "longform"),
        ("Write a first draft of the memo.", "longform"),
        ("Draft a comprehensive lease agreement for a bakery.", "longform"),
        ("Give me a comprehensive analysis of the indemnity clause.", "longform"),
        ("Write a 10-page report on Roman law.", "pages:10"),
        ("Write a report on Roman law in at least 12 pages.", "pages:12"),
        ("Write 5 pages on adverse possession.", "pages:5"),
        ("Write a paper on Rome. It should be about 8 pages.", "pages:8"),
        ("Expand this outline to 15 pages.", "pages:15"),
        ("A 6 page memo on estoppel, please.", "pages:6"),
        ("Write twenty-five pages on the history of the jury.", "pages:25"),
        ("Give me a 300-word summary of the lease.", "words:300"),
        ("Explain estoppel in 200 words.", "words:200"),
        ("Rewrite this as a 500-word article.", "words:500"),
        ("Please write a 2,000-word article on noncompetes.", "words:2000"),
    ],
)
def test_a_request_for_writing_sets_how_much(prompt: str, requirement: str) -> None:
    assert _asked(prompt) == [requirement]


@pytest.mark.parametrize(
    "prompt",
    [
        "What is a legal brief?",
        "How do I write a brief?",
        "Can you explain how to write a report?",
        "Summarize the report.",
        "Is this draft complete?",
        "Review my draft memo for typos.",
        "Fix the second paragraph of the report.",
        "Who wrote the memo?",
        "Did Smith write the memo?",
        "Write a one-line summary of the report.",
        "Write a brief summary of the hearing.",
        "Draft an email to opposing counsel.",
        "Draft a short memo to the file.",
        "Write a title for the paper.",
        "Make the memo sound friendlier.",
        "Don't write a report, just tell me the answer.",
        "The report must be filed by Friday. What do I need?",
        "What does page 5 say?",
        "What do these 5 pages say?",
        "Summarize this 40 page report.",
        "Write a summary of the 40 pages I sent.",
        "Read about 40 pages of email and tell me who knew.",
        "The brief is 25 pages long. Is that over the limit?",
        "Summarize 5 page report.pdf",
        "Shorten this 2000-word article.",
        "Does the 500 word limit include footnotes?",
        "Give me a brief overview of the case.",
        # An essay can be a page long; only a stated length is held against it.
        "Write an essay on due process.",
    ],
)
def test_naming_a_piece_of_writing_asks_for_none(prompt: str) -> None:
    assert _asked(prompt) == []


@pytest.mark.parametrize(
    ("prompt", "requirement"),
    [
        ("Explain the intake flow and include images.", "images"),
        ("Draw an org chart of the partners.", "images"),
        ("Can you show me a diagram of the escrow?", "images"),
        ("Compare the two offers in a table.", "table"),
        ("Compare the leases side by side.", "table"),
        ("Create a comparison table of the three bids.", "table"),
        ("Write a Python function that merges two lists.", "code"),
        ("Write the code for a binary search.", "code"),
        ("Give me a SQL query for late invoices.", "code"),
        ("Summarize the rule and cite your sources.", "citations"),
        ("What is the limitations period in Ohio, with citations?", "citations"),
        ("Please add footnotes.", "citations"),
        ("List the risks as bullet points.", "bullets"),
        ("Give me a numbered list of the steps.", "numbered"),
        ("Give me 5 examples.", "count:5"),
        ("What are 3 reasons to settle?", "count:3"),
        ("Suggest four topics and list 10 questions for the witness.", "count:10"),
    ],
)
def test_a_request_for_a_format_is_a_requirement(prompt: str, requirement: str) -> None:
    assert _asked(prompt) == [requirement]


@pytest.mark.parametrize(
    "prompt",
    [
        "What does this image show?",
        "Describe the attached photo.",
        "Help me with the chart on page 3.",
        "Give me the big picture.",
        "What does the table on page 3 say?",
        "Is the fee table in Exhibit B complete?",
        "Explain the function of a trustee.",
        "Compare the New York building code with the one in Newark.",
        "Which code section applies?",
        "Draft an implementation timeline.",
        "What are the sources of international law?",
        "Answer with reference to the lease.",
        "Does the opinion cite Marbury?",
        "Respond to each numbered paragraph.",
        "Are the bullets in section 2 parallel?",
        "Which of the 3 options is safest?",
        "Explain these 4 points.",
        "The contract lists 12 items. Which one is missing?",
    ],
)
def test_asking_about_something_that_exists_is_not_a_requirement(prompt: str) -> None:
    assert _asked(prompt) == []


@pytest.mark.parametrize(
    "files",
    ["5 page report.pdf", "legal brief.docx, table of code sections.xlsx", "images [v2] 10 examples.png", "draft memo 900 words.txt"],
)
@pytest.mark.parametrize("extract", [extract_directives, extract_chat_directives, extract_draft_directives])
def test_the_names_of_attached_files_ask_for_nothing(extract, files: str) -> None:
    assert extract(f"What does this say?\n\n[Attached files: {files}]") == []
    assert extract(f"[Attached files: {files}]") == []
    # After clarifying questions, the answers follow the first message.
    assert extract(f"What does this say?\n\n[Attached files: {files}]\nThe second one.") == []


def test_what_the_person_wrote_beside_an_attachment_still_counts() -> None:
    assert _asked("Write a 3 page memo on this.\n\n[Attached files: 5 page report.pdf]") == ["pages:3"]


def test_the_newest_length_stands_over_the_length_of_what_is_being_changed() -> None:
    assert _asked("Expand the 10 page memo to 20 pages.") == ["pages:20"]


def test_two_forms_asked_for_together_are_both_requirements() -> None:
    assert _asked("Generate a report. Include tables and charts.") == ["images", "table", "longform"]
    assert _asked("Summarize it in 5 bullets.") == ["bullets", "count:5"]
    assert _asked("Summarize it in exactly 5 bullets.") == ["bullets", "count:5"]
    # "At most" is not a number to reach.
    assert _asked("Summarize it in at most 5 bullets.") == ["bullets"]


@pytest.mark.parametrize(
    "pasted",
    [
        "The Tenant shall write, prepare, and deliver a report, in at least the form of a table with code, and, please, 5 , ",
        "write ",
        "a, ",
        "and write a big long full complete ",
        "x",
        "turn it ",
        "1 a ",
        "1",
    ],
)
def test_a_long_pasted_text_is_read_quickly_and_asks_for_nothing_in_its_middle(pasted: str) -> None:
    filler = "The parties agree as follows. " * 200
    started = time.perf_counter()
    extract_directives(pasted * (200_000 // len(pasted)))
    assert time.perf_counter() - started < 5
    assert _asked(f"What does this say?\n{filler}Write a 40 page report with images.\n{filler}") == []
    assert _asked(f"{filler}\nWrite a 4 page memo on this.") == ["pages:4"]


@pytest.mark.parametrize(
    ("prompt", "requirements"),
    [
        ("Write 999 pages on Rome.", ["pages:999"]),
        ("Write 1000 pages on Rome.", []),
        ("Write a 50-word bio.", ["words:50"]),
        ("Write a 49-word bio.", []),
        ("Give me 2 examples.", ["count:2"]),
        ("Give me 50 examples.", ["count:50"]),
        ("Give me 1 example.", []),
        ("Give me 51 examples.", []),
    ],
)
def test_only_amounts_that_can_be_checked_are_held_against_a_reply(prompt: str, requirements: list[str]) -> None:
    assert _asked(prompt) == requirements


def test_a_message_of_ordinary_length_is_read_as_it_is() -> None:
    assert own_words("Write a memo.\nKeep it plain.") == "Write a memo.\nKeep it plain."
