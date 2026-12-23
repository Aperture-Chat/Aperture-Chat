from __future__ import annotations

import base64
import io

from fastapi.testclient import TestClient
from PIL import Image as PILImage
import pytest
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE
from pptx.util import Inches

from app.core import deck_template_parse
from app.core.deck_template_parse import parse_deck_template
from app.main import app

PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
AUTH = {"x-aperture-user": "user-admin"}


def _png(width: int, height: int, color=(20, 120, 200, 255)) -> bytes:
    buffer = io.BytesIO()
    PILImage.new("RGBA", (width, height), color).save(buffer, format="PNG")
    return buffer.getvalue()


def _deck_bytes(*, pictures: int = 1) -> bytes:
    presentation = Presentation()
    cover = presentation.slides.add_slide(presentation.slide_layouts[0])
    cover.shapes.title.text = "Q3 Review"
    cover.placeholders[1].text = "Board update"

    agenda = presentation.slides.add_slide(presentation.slide_layouts[1])
    agenda.shapes.title.text = "Agenda"
    frame = agenda.placeholders[1].text_frame
    frame.text = "Revenue"
    nested = frame.add_paragraph()
    nested.text = "Up 12%   year over year"
    nested.level = 1
    deep = frame.add_paragraph()
    deep.text = "Deepest"
    deep.level = 4
    agenda.notes_slide.notes_text_frame.text = "Mention the hiring freeze."

    for index in range(pictures):
        slide = presentation.slides.add_slide(presentation.slide_layouts[5])
        slide.shapes.title.text = f"Chart {index + 1}"
        slide.shapes.add_picture(
            io.BytesIO(_png(800, 450)), Inches(1), Inches(1.5), Inches(6), Inches(3.4)
        )
        # A logo-sized picture is decoration, not the slide's picture.
        slide.shapes.add_picture(io.BytesIO(_png(40, 40)), Inches(0.1), Inches(0.1), Inches(0.3), Inches(0.3))

    compare = presentation.slides.add_slide(presentation.slide_layouts[3])
    compare.shapes.title.text = "Compare"
    compare.placeholders[1].text = "Left side"
    compare.placeholders[2].text = "Right side"
    buffer = io.BytesIO()
    presentation.save(buffer)
    return buffer.getvalue()


def test_content_mode_keeps_subtitles_levels_notes_and_columns() -> None:
    result = parse_deck_template("q3.pptx", _deck_bytes(), include_content=True)

    cover, agenda, chart, compare = result.slides
    assert cover.is_title_slide is True
    assert cover.subtitle == "Board update"
    assert cover.bodies == []

    assert agenda.is_title_slide is False
    assert [(p.text, p.level) for p in agenda.bodies[0]] == [
        ("Revenue", 0),
        ("Up 12% year over year", 1),
        ("Deepest", 2),
    ]
    assert agenda.notes == "Mention the hiring freeze."

    assert chart.picture is not None
    assert chart.picture.data_url.startswith("data:image/jpeg;base64,")
    decoded = PILImage.open(io.BytesIO(base64.b64decode(chart.picture.data_url.split(",", 1)[1])))
    assert decoded.size == (800, 450)

    assert [[p.text for p in body] for body in compare.bodies] == [["Left side"], ["Right side"]]
    assert not any("logo" in warning.lower() for warning in result.warnings)


def test_brand_mode_response_is_unchanged() -> None:
    result = parse_deck_template("q3.pptx", _deck_bytes())

    assert all(slide.bodies == [] and slide.picture is None and slide.notes == "" for slide in result.slides)
    assert all(slide.subtitle is None and slide.is_title_slide is False for slide in result.slides)
    assert result.slides[1].blocks == ["Revenue Up 12% year over year Deepest"]


def test_content_mode_pictures_share_one_budget(monkeypatch) -> None:
    monkeypatch.setattr(deck_template_parse, "_MAX_PICTURES_TOTAL_BYTES", 6_000)

    result = parse_deck_template("q3.pptx", _deck_bytes(pictures=3), include_content=True)

    kept = [slide for slide in result.slides if slide.picture is not None]
    assert 0 < len(kept) < 3
    assert sum(1 for warning in result.warnings if "pictures were left out" in warning) == 1


def test_endpoint_returns_content_only_when_asked() -> None:
    client = TestClient(app)
    files = {"file": ("q3.pptx", _deck_bytes(), PPTX_MIME)}

    opened = client.post("/api/drafts/deck-template/parse?content=true", files=files, headers=AUTH)
    assert opened.status_code == 200
    assert opened.json()["slides"][1]["notes"] == "Mention the hiring freeze."

    brand = client.post(
        "/api/drafts/deck-template/parse",
        files={"file": ("q3.pptx", _deck_bytes(), PPTX_MIME)},
        headers=AUTH,
    )
    assert brand.status_code == 200
    assert brand.json()["slides"][1]["bodies"] == []


def _opened(build) -> tuple[list, list[str]]:
    """What a deck built by ``build`` opens as: its slides and the notes."""
    presentation = Presentation()
    build(presentation)
    buffer = io.BytesIO()
    presentation.save(buffer)
    result = parse_deck_template("deck.pptx", buffer.getvalue(), include_content=True)
    return result.slides, result.warnings


def _slide(presentation, title: str, layout: int = 5):
    slide = presentation.slides.add_slide(presentation.slide_layouts[layout])
    slide.shapes.title.text = title
    return slide


def _texts(slide) -> list[list[str]]:
    return [[paragraph.text for paragraph in body] for body in slide.bodies]


def test_a_table_opens_as_its_words_one_line_a_row() -> None:
    def build(presentation) -> None:
        table = _slide(presentation, "Fee table").shapes.add_table(4, 2, Inches(1), Inches(2), Inches(6), Inches(2)).table
        for row, cells in enumerate([["Client", "Fee"], ["Acme\nHoldings", "$100"], ["", ""], ["All clients", ""]]):
            for column, text in enumerate(cells):
                table.cell(row, column).text = text
        table.cell(3, 0).merge(table.cell(3, 1))

    slides, notes = _opened(build)

    assert _texts(slides[0]) == [["Client | Fee", "Acme Holdings | $100", "All clients"]]
    assert "The table on slide 1 was brought in as text, one line for each row." in notes


def test_the_notes_name_the_slides_whose_charts_and_other_objects_stayed_behind() -> None:
    data = CategoryChartData()
    data.categories = ["Q1", "Q2"]
    data.add_series("Fees", (10, 20))

    def build(presentation) -> None:
        for title in ("Fees", "Nothing here", "More fees"):
            slide = _slide(presentation, title)
            if title != "Nothing here":
                slide.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(1), Inches(2), Inches(6), Inches(4), data)
        slide = _slide(presentation, "Workbook")
        slide.shapes.add_ole_object(io.BytesIO(b"x"), "Excel.Sheet.12", Inches(1), Inches(1))

    _, notes = _opened(build)

    assert "The charts on slides 1 and 3 could not be brought in." in notes
    assert "The drawing or embedded file on slide 4 could not be brought in." in notes


def test_only_one_picture_is_kept_and_the_notes_say_where() -> None:
    def build(presentation) -> None:
        slide = _slide(presentation, "Site")
        for left in (1, 5):
            slide.shapes.add_picture(io.BytesIO(_png(800, 450)), Inches(left), Inches(1.5), Inches(4), Inches(3))

    slides, notes = _opened(build)

    assert slides[0].picture is not None
    assert "Only the largest picture on slide 1 was brought in." in notes


def test_every_word_on_a_slide_opens_with_its_lines() -> None:
    long_point = "The tenant shall keep the premises in good order. " * 20

    def build(presentation) -> None:
        cover = _slide(presentation, "Harbor lease\nClosing", layout=0)
        cover.placeholders[1].text = "Smith v. Jones\nMarch 2024"
        frame = _slide(presentation, "Terms", layout=1).placeholders[1].text_frame
        frame.text = long_point + "\vSecond line"
        for number in range(60):
            frame.add_paragraph().text = f"Point {number + 1}"
        boxes = _slide(presentation, "Boxes")
        for number in range(9):
            boxes.shapes.add_textbox(Inches(1), Inches(number / 2), Inches(3), Inches(0.4)).text_frame.text = f"Box {number + 1}"
        boxes.notes_slide.notes_text_frame.text = "Speak slowly. " * 500

    (cover, terms, boxes), notes = _opened(build)

    assert (cover.title, cover.subtitle) == ("Harbor lease\nClosing", "Smith v. Jones\nMarch 2024")
    assert _texts(terms)[0][0] == f"{long_point.strip()}\nSecond line"
    assert len(_texts(terms)[0]) == 61
    assert _texts(boxes) == [[f"Box {number + 1}"] for number in range(9)]
    assert boxes.notes == ("Speak slowly. " * 500).strip()
    assert notes == []


def test_a_deck_opens_with_as_many_slides_as_a_deck_may_hold() -> None:
    slides, notes = _opened(lambda deck: [_slide(deck, f"Slide {number}") for number in range(101)])

    assert len(slides) == 100
    assert "Only the first 100 slides were opened." in notes


def test_a_deck_with_more_words_than_can_be_kept_is_refused_not_cut(monkeypatch) -> None:
    monkeypatch.setattr(deck_template_parse, "_MAX_TEXT_TOTAL_CHARS", 500)

    with pytest.raises(ValueError, match="holds more text than the slide editor can keep"):
        _opened(lambda deck: [_slide(deck, "Long words " * 20) for _ in range(4)])
