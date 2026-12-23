"""What a PowerPoint slide holds besides text boxes and pictures: tables, which
open as their words, and charts, drawings, and embedded files, which cannot be
opened. Whatever stays behind is named by slide, never dropped in silence."""

from __future__ import annotations

import re
from collections import defaultdict
from typing import Any, Literal

from pptx.shapes.graphfrm import GraphicFrame

ObjectKind = Literal["table", "chart", "drawing", "extra_picture", "unread_picture"]

# One slide, then several.
_NOTES: dict[ObjectKind, tuple[str, str]] = {
    "table": (
        "The table on slide {} was brought in as text, one line for each row.",
        "The tables on slides {} were brought in as text, one line for each row.",
    ),
    "chart": (
        "The chart on slide {} could not be brought in.",
        "The charts on slides {} could not be brought in.",
    ),
    "drawing": (
        "The drawing or embedded file on slide {} could not be brought in.",
        "The drawings or embedded files on slides {} could not be brought in.",
    ),
    "extra_picture": (
        "Only the largest picture on slide {} was brought in.",
        "Only the largest picture was brought in on slides {}.",
    ),
    "unread_picture": (
        "The picture on slide {} could not be read.",
        "The pictures on slides {} could not be read.",
    ),
}
# Newer charts, 3D models, ink, and equations are written inside this element,
# which python-pptx does not list among a slide's shapes.
_ALTERNATE_CONTENT = "{http://schemas.openxmlformats.org/markup-compatibility/2006}AlternateContent"


def _listed(numbers: list[int]) -> str:
    *first, last = [str(number) for number in numbers]
    return f"{', '.join(first)} and {last}" if first else last


class ObjectNotes:
    """Collects what each slide holds that did not open as it was."""

    def __init__(self) -> None:
        self._slides: dict[ObjectKind, set[int]] = defaultdict(set)

    def add(self, kind: ObjectKind, slide_number: int) -> None:
        self._slides[kind].add(slide_number)

    def sentences(self) -> list[str]:
        return [
            text[len(self._slides[kind]) > 1].format(_listed(sorted(self._slides[kind])))
            for kind, text in _NOTES.items()
            if self._slides[kind]
        ]


def words_by_line(text: str) -> str:
    """The text with the lines its author made (Enter, or a soft break, which
    arrives as a vertical tab) and single spaces inside each."""

    return "\n".join(" ".join(line.split()) for line in re.split(r"[\n\v]", text)).strip()


def object_kind(shape: Any) -> ObjectKind | None:
    if not isinstance(shape, GraphicFrame):
        return None
    if shape.has_table:
        return "table"
    return "chart" if shape.has_chart else "drawing"


def holds_unlisted_drawing(slide: Any) -> bool:
    return next(slide.shapes._spTree.iter(_ALTERNATE_CONTENT), None) is not None


def table_rows(shape: Any) -> list[str]:
    """Each row's words on one line; a row with none is left out."""

    rows: list[str] = []
    for row in shape.table.rows:
        cells = ["" if cell.is_spanned else " ".join(cell.text_frame.text.split()) for cell in row.cells]
        if any(cells):
            rows.append(" | ".join(cells).rstrip(" |"))
    return rows
