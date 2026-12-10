"""The account copy's cleaning costs time in proportion to the document,
however it nests: four times the document costs about four times the time.
Deep nesting closed by end tags that match nothing took 14 seconds at 280 KB
before (each end tag searched every open element); the long run (1 KB to
7 MB, every hostile shape) is tmp/export-fixes/opus-diagramfix2/pyaudit/timing.py."""

import time
from collections.abc import Callable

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


SMALL = 125_000
LARGE = 500_000  # four times SMALL
# Linear work grows about 4x from SMALL to LARGE; the old quadratic cost grew
# about 16x. A ratio, not a wall-clock limit, so a slow shared CI runner (where
# the large case alone has taken 4 to 6 seconds) cannot fail a linear cleaner.
MAX_GROWTH = 9.0


def _best_seconds(html: str, repeats: int = 2) -> float:
    """The fastest of a few runs, which drops pauses the code did not cause."""
    best = float("inf")
    for _ in range(repeats):
        started = time.perf_counter()
        sanitize_draft_html(html)
        best = min(best, time.perf_counter() - started)
    return best


def growth(build: Callable[[int], str], small: int = SMALL, large: int = LARGE) -> float:
    return _best_seconds(build(large)) / max(_best_seconds(build(small)), 1e-6)


@pytest.mark.parametrize("shape", sorted(SHAPES))
def test_cleaning_a_large_hostile_document_takes_linear_time(shape: str) -> None:
    assert growth(SHAPES[shape]) < MAX_GROWTH
