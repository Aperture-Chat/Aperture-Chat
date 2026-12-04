"""A diagram figure keeps its source, notes, kind, state, and fence language
in the account copy exactly as the page keeps them
(apps/web/src/lib/draftRedline.ts `sanitizeDocumentHtml`). Both run the one
shared table, so the page never shows a diagram the account copy has lost
(a figure whose source was dropped can never be drawn again)."""

import json
from html import escape
from pathlib import Path

import pytest

from app.models.matters import sanitize_draft_html

TABLE = (
    Path(__file__).resolve().parents[3]
    / "apps/web/src/lib/__fixtures__/accountDiagramAttributes.json"
)


def _rows() -> list[dict[str, object]]:
    if not TABLE.is_file():
        return []
    return json.loads(TABLE.read_text(encoding="utf-8"))


def _value(row: dict[str, object]) -> str:
    return str(row.get("value", "")) * int(row.get("repeat", 1))  # type: ignore[arg-type]


def _figure_html(row: dict[str, object]) -> str:
    """The row's raw HTML (NUL in the markup, repeated attributes, quotes), or
    a figure carrying the row's value."""

    if "html" in row:
        return str(row["html"])
    name = str(row["attribute"])
    return f'<figure class="document-diagram-figure" {name}="{escape(_value(row), quote=True)}">x</figure>'


def _expected(row: dict[str, object]) -> str | None:
    kept = row["kept"]
    return _value(row) if kept == "same" else kept  # type: ignore[return-value]


def _row_id(row: dict[str, object]) -> str:
    shown = str(row["html"]) if "html" in row else _value(row)
    return f"{row['attribute']}={json.dumps(shown[:60])}x{len(shown)}"


def test_the_shared_table_is_not_empty():
    if not TABLE.parent.parent.parent.is_dir():
        pytest.skip("the web app is not in this checkout")
    rows = _rows()
    assert len(rows) >= 20
    assert any(row["kept"] is None for row in rows)
    assert any(len(_value(row)) > 60_000 for row in rows)


@pytest.mark.parametrize("row", _rows(), ids=_row_id)
def test_the_account_copy_keeps_exactly_the_diagram_attributes_the_page_keeps(row):
    name = str(row["attribute"])
    saved = sanitize_draft_html(_figure_html(row))
    expected = _expected(row)
    if expected is None:
        assert f" {name}=" not in saved
    else:
        assert f' {name}="{escape(expected, quote=True)}"' in saved
    assert sanitize_draft_html(saved) == saved
