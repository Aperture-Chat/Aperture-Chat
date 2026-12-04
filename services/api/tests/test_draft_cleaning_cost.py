"""The account copy's cleaning costs time in proportion to the document,
however it nests. Deep nesting closed by end tags that match nothing took
14 seconds at 280 KB before (each end tag searched every open element); the
long run (1 KB to 7 MB, every hostile shape) is
tmp/export-fixes/opus-diagramfix2/pyaudit/timing.py."""

import time

import pytest

from app.models.matters import sanitize_draft_html

SHAPES = {
    "deep bold, stray ends": lambda n: "<b>" * (n // 7) + "</i>" * (n // 7),
    "deep form, stray ends": lambda n: "<form>" + "<div>" * (n // 10) + "</span>" * (n // 10),
    "deep drawing, stray ends": lambda n: "<svg>" + "<g>" * (n // 8) + "</x>" * (n // 8),
    "drawing breakouts": lambda n: "<svg><g><g><p>" * (n // 14),
    "paragraph closers": lambda n: "<p><video>" * (n // 10) + "<div>" * (n // 10),
    "unwrapped nest": lambda n: "<x-a>" * (n // 5) + "</x-a>" * (n // 5),
}


@pytest.mark.parametrize("shape", sorted(SHAPES))
def test_cleaning_a_large_hostile_document_takes_linear_time(shape: str) -> None:
    html = SHAPES[shape](500_000)
    started = time.perf_counter()
    sanitize_draft_html(html)
    assert time.perf_counter() - started < 3.0
