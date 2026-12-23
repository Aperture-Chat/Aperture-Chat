"""How passages are weighed, on word lists small enough to work out by hand."""

import pytest

from app.core.passage_ranking import Relevance, Scope, WordIndex, meaning_relevance, word_relevance
from app.core.search_terms import read_question


def _words(question: str, texts: list[str], rows: list[int] | None = None) -> dict[int, float]:
    scope = Scope.of(range(len(texts)) if rows is None else rows, len(texts))
    [found] = word_relevance(read_question(question), [(WordIndex(texts), scope)])
    return found


@pytest.mark.parametrize("rows", [[], [1], [0, 1, 2], [2, 3], [0, 2], [0, 3], [1, 3]])
def test_a_search_counts_exactly_the_passages_in_its_scope(rows: list[int]) -> None:
    index = WordIndex(["lease lease", "lease", "leasehold lease", "lease lease lease"])
    held = {0: 2, 1: 1, 2: 1, 3: 3}
    scope = Scope.of(rows, 4)

    assert index.holding("leas", scope) == [(row, held[row]) for row in rows]
    # "leasehold" begins the same way, and counts beside the word itself.
    assert index.holding_start("leas", scope) == [(row, 2 if row == 2 else held[row]) for row in rows]


def test_passages_outside_the_scope_change_no_score() -> None:
    texts = ["zoning permit", "zoning fight", "zoning zoning permit", "zoning appeal", "the lease"]

    within = _words("zoning permit", texts, [0, 2, 4])
    alone = _words("zoning permit", [texts[row] for row in (0, 2, 4)])

    assert list(within) == [0, 2]
    assert list(within.values()) == list(alone.values())


def test_a_word_every_passage_holds_says_almost_nothing() -> None:
    found = _words("lease arborist", ["lease one", "lease two", "lease three", "lease arborist"])

    assert found[3] > 0.8
    assert all(0 < found[row] < 0.1 for row in range(3))


def test_a_long_question_is_judged_by_its_rarest_words() -> None:
    common = "tenant landlord notice repair window"
    rare = "arborist zoning culvert easement drainage survey"
    found = _words(f"{common} {rare}", [*[common] * 6, rare])

    assert found[6] > 0.7
    assert all(found[row] < 0.3 for row in range(6))


@pytest.mark.parametrize(
    ("words", "meaning", "answers"),
    [(0.4, 0.0, True), (0.0, 0.25, True), (0.39, 0.24, False), (0.0, 0.0, False)],
)
def test_either_words_or_meaning_can_be_reason_enough(words: float, meaning: float, answers: bool) -> None:
    assert Relevance(words, meaning).answers is answers


def test_meaning_is_measured_from_the_typical_passage() -> None:
    crowd = [0.8] * 11

    assert meaning_relevance([*crowd, 0.9, 0.7]) == pytest.approx([*[0.0] * 11, 0.5, 0.0])


def test_a_few_passages_are_measured_from_what_unrelated_text_usually_scores() -> None:
    assert meaning_relevance([0.75, 0.0]) == pytest.approx([0.5, 0.0])
