"""The account copy cleans a document the way the page does
(apps/web/src/lib/draftRedline.ts `sanitizeDocumentHtml`): text the page
shows is stored, text it removes is not. Both run the one shared table,
apps/web/src/lib/__fixtures__/accountCleaningDocuments.json."""

import json
from html.parser import HTMLParser
from pathlib import Path

import pytest

from app.models.matters import sanitize_draft_html

TABLE = (
    Path(__file__).resolve().parents[3]
    / "apps/web/src/lib/__fixtures__/accountCleaningDocuments.json"
)


def _rows() -> list[dict[str, object]]:
    return json.loads(TABLE.read_text(encoding="utf-8"))["rows"]


class _Reader(HTMLParser):
    """The stored copy's text and attributes."""

    def __init__(self) -> None:
        super().__init__()
        self.text: list[str] = []
        self.attributes: dict[str, list[str]] = {}

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        for name, value in attrs:
            self.attributes.setdefault(name, []).append(value or "")

    def handle_data(self, data: str) -> None:
        self.text.append(data)


def _read(html: str) -> _Reader:
    reader = _Reader()
    reader.feed(html)
    reader.close()
    return reader


@pytest.mark.parametrize("row", _rows(), ids=lambda row: str(row["name"]))
def test_the_account_copy_keeps_what_the_page_keeps(row: dict[str, object]) -> None:
    stored = _read(sanitize_draft_html(str(row["html"])))
    text = " ".join(stored.text)
    for kept in row["keeps"]:  # type: ignore[union-attr]
        assert kept in text
    for dropped in row["drops"]:  # type: ignore[union-attr]
        assert dropped not in text
    if "noAttribute" in row:
        assert str(row["noAttribute"]) not in stored.attributes
    if "attribute" in row:
        name, value = row["attribute"]  # type: ignore[misc]
        assert stored.attributes.get(name) == [value]


def test_the_table_covers_every_void_tag_in_a_form_and_a_drawing() -> None:
    names = {str(row["name"]) for row in _rows()}
    void = "area base br col embed hr img input link meta source track wbr"
    for tag in void.split():
        assert f"form holding <{tag}>" in names
        assert f"drawing holding <{tag}>" in names
