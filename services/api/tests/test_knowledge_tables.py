"""A passage cut from a table reads on its own: headings first, whole rows after."""

from __future__ import annotations

from io import BytesIO

import pytest
from openpyxl import Workbook

from app.core.knowledge_ingestion import ExtractedSegment, chunk_segments, extract_segments

_HEADINGS = ("Matter", "Client", "Response due")


def _rows(count: int) -> list[tuple[str, str, str]]:
    return [
        (f"M-{number:03}", f"Client {number:03}, of the north district", f"2027-01-{number % 28 + 1:02}")
        for number in range(count)
    ]


def _csv(rows: list[tuple[str, ...]], *, separator: str = ",") -> bytes:
    lines = (separator.join(f'"{cell}"' for cell in row) for row in rows)
    return "\r\n".join(lines).encode()


def _workbook(sheets: dict[str, list[tuple[str, ...]]]) -> bytes:
    workbook = Workbook()
    workbook.remove(workbook.active)
    for title, rows in sheets.items():
        sheet = workbook.create_sheet(title)
        for row in rows:
            sheet.append(row)
    content = BytesIO()
    workbook.save(content)
    return content.getvalue()


def _passages(filename: str, content: bytes) -> list[ExtractedSegment]:
    return chunk_segments(extract_segments(filename, content))


def _rows_read(passages: list[ExtractedSegment], heading: str) -> list[str]:
    """Every row in the passages, with each passage's headings checked and removed."""
    rows: list[str] = []
    for passage in passages:
        first, *rest = passage.text.split("\n\n")
        assert first == heading
        assert rest
        rows.extend(rest)
    return rows


@pytest.mark.parametrize(
    ("filename", "content"),
    [
        ("matters.csv", _csv([_HEADINGS, *_rows(120)])),
        ("matters.csv", _csv([_HEADINGS, *_rows(120)], separator=";")),
        ("matters.tsv", _csv([_HEADINGS, *_rows(120)], separator="\t")),
        ("matters.xlsx", _workbook({"Open": [_HEADINGS, *_rows(120)]})),
    ],
    ids=["comma", "semicolon", "tab", "workbook"],
)
def test_every_passage_of_a_table_has_the_headings_and_only_whole_rows(
    filename: str, content: bytes
) -> None:
    passages = _passages(filename, content)

    assert len(passages) > 3
    assert max(len(passage.text) for passage in passages) <= 1200
    assert _rows_read(passages, "Matter | Client | Response due") == [
        " | ".join(row) for row in _rows(120)
    ]


def test_a_title_above_the_headings_stays_with_them() -> None:
    content = _workbook({"Open": [("Open matters",), _HEADINGS, *_rows(60)]})

    passages = _passages("matters.xlsx", content)

    assert len(passages) > 1
    opening = "Open matters\n\nMatter | Client | Response due\n\nM-"
    assert all(passage.text.startswith(opening) for passage in passages)


def test_each_sheet_keeps_its_own_headings_and_name() -> None:
    content = _workbook(
        {
            "Open": [_HEADINGS, *_rows(60)],
            "Closed": [("Matter", "Outcome"), *((f"C-{n:03}", "Settled " * 6) for n in range(60))],
        }
    )

    passages = _passages("matters.xlsx", content)

    headings = {(passage.locator, passage.text.split("\n\n")[0]) for passage in passages}
    assert headings == {
        ("Sheet: Open", "Matter | Client | Response due"),
        ("Sheet: Closed", "Matter | Outcome"),
    }


def test_a_row_too_long_for_one_passage_keeps_all_its_words_under_the_headings() -> None:
    note = " ".join(f"word{number}" for number in range(400))
    content = _csv([("Matter", "Note"), ("M-001", note), ("M-002", "short")])

    passages = _passages("notes.csv", content)

    pieces = _rows_read(passages, "Matter | Note")
    assert " ".join(pieces) == f"M-001 | {note} M-002 | short"
    assert max(len(passage.text) for passage in passages) <= 1200


def test_a_cell_with_line_breaks_stays_in_its_row() -> None:
    content = _csv([("Matter", "Note"), ("M-001", "First line.\n\nSecond line."), ("M-002", "x")])

    [passage] = _passages("notes.csv", content)

    assert passage.text == "Matter | Note\n\nM-001 | First line. Second line.\n\nM-002 | x"


def test_a_plain_list_has_no_headings_to_repeat() -> None:
    names = [(f"Witness number {number:03} of the northern district list",) for number in range(60)]

    passages = _passages("witnesses.csv", _csv(names))

    assert len(passages) > 1
    assert [row for passage in passages for row in passage.text.split("\n\n")] == [
        name for (name,) in names
    ]


@pytest.mark.parametrize(
    ("rows", "text"),
    [
        ([_HEADINGS], "Matter | Client | Response due"),
        ([("Ann Holt",), ("Ben Ray",)], "Ann Holt\n\nBen Ray"),
    ],
    ids=["headings only", "short list"],
)
def test_a_table_with_nothing_under_its_headings_is_kept(rows: list[tuple[str, ...]], text: str) -> None:
    assert [passage.text for passage in _passages("small.csv", _csv(rows))] == [text]


def test_headings_that_would_fill_a_passage_are_not_repeated() -> None:
    headings = tuple(f"Column heading number {number:03}" for number in range(40))
    rows = [tuple(f"r{row}c{number}" for number in range(40)) for row in range(12)]

    passages = _passages("wide.csv", _csv([headings, *rows]))

    text = "\n\n".join(passage.text for passage in passages)
    assert text.count("Column heading number 001") == 1
    assert [line for line in text.split("\n\n") if line.startswith("r")] == [
        " | ".join(row) for row in rows
    ]


def test_prose_is_still_read_as_prose() -> None:
    text = b"A note about Mr. Doe, the witness.\nIt goes on, for two lines."

    [passage] = _passages("note.txt", text)

    assert passage.text == "A note about Mr. Doe, the witness. It goes on, for two lines."
