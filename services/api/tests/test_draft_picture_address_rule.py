"""The page decides which picture addresses the account copy would drop
(apps/web/src/lib/draftPictureKeep.ts, `accountKeepsPictureAddress`) and
stores those pictures as data first. Its rule must be the sanitizer's own,
so both run the one shared table of addresses."""

import json
from html import escape
from pathlib import Path

import pytest

from app.models.matters import sanitize_draft_html

TABLE = (
    Path(__file__).resolve().parents[3]
    / "apps/web/src/lib/__fixtures__/accountPictureAddresses.json"
)


def _rows() -> list[dict[str, object]]:
    if not TABLE.is_file():
        return []
    return json.loads(TABLE.read_text(encoding="utf-8"))


def _kept_by_account_copy(address: str) -> bool:
    saved = sanitize_draft_html(f'<p>Memo.</p><img alt="x" src="{escape(address, quote=True)}">')
    return " src=" in saved


def test_the_shared_table_is_not_empty():
    if not TABLE.parent.parent.parent.is_dir():
        pytest.skip("the web app is not in this checkout")
    rows = _rows()
    assert len(rows) >= 30
    assert {row["kept"] for row in rows} == {True, False}


@pytest.mark.parametrize("row", _rows(), ids=lambda row: json.dumps(row["address"]))
def test_the_account_copy_keeps_exactly_the_addresses_the_page_expects(row):
    assert _kept_by_account_copy(str(row["address"])) is row["kept"]
