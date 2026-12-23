"""How well a passage answers a question, from its words and from its meaning.

Glossary:
- scope: the passages one search may use. Only these are counted, so neither a
  result nor its score says anything about a passage the reader cannot see.
- word relevance: BM25, the usual measure for text search. A word counts for
  more the fewer passages hold it, repeats count for less each time, and a long
  passage earns no credit for being long. It is divided by what the whole
  question could earn, so about 1.0 means "every word asked about is here" for
  any question and any size of library.
- meaning relevance: how far a passage's embedding stands above the rest of the
  scope for this question. The shipped model rates unrelated text near 0.5, so a
  raw similarity says little by itself.
- relevance: the two added together. Each can lift a passage the other misses,
  and neither is large enough to bury a passage that is strong in the other.

Pure: no database, no access rules, no numpy.
"""

from __future__ import annotations

import math
import re
from array import array
from bisect import bisect_left, bisect_right
from collections import Counter
from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass, field
from itertools import islice
from statistics import median_low

from app.core.search_terms import Question, count_terms, fold_text, reads_as, search_terms

# BM25's usual constants: how fast repeats stop counting, how much length matters.
_REPEATS = 1.2
_LENGTH = 0.75
# A page holding only a heading is not better evidence for being short.
_SHORTEST = 0.35
_PHRASE_BONUS = 1.0
_MEANING_WEIGHT = 1.2
# A pasted page is a long question: its rarest words say what it is about. A
# question in several parts is rarely answered by one passage, so holding its
# six rarest words is already a full answer.
_MOST_TERMS = 48
_FULL_ANSWER_TERMS = 6
# A clause, case, or matter number names one exact thing.
_IDENTIFIER = re.compile(r"(?=.*\d)(?=.*[^\w]).+")
_IDENTIFIER_WEIGHT = 2.0
_SHORTEST_START = 4
# Where an answer begins. Measured with the shipped model on 78 questions over two
# libraries: every question search could answer had a passage past one of these,
# and 18 of 20 questions with no answer had none.
_ENOUGH_WORDS = 0.4
_ENOUGH_MEANING = 0.25
# Similarity of unrelated text, assumed until a scope has enough passages to show it.
_UNRELATED = 0.5
_ASSUMED_PASSAGES = 5


@dataclass(slots=True)
class _Posting:
    """The passages holding one word, in order, and how often each does."""

    rows: array = field(default_factory=lambda: array("I"))
    counts: array = field(default_factory=lambda: array("I"))


class WordIndex:
    """Which passages hold which words."""

    def __init__(self, texts: Iterable[str]) -> None:
        self.texts = [fold_text(text) for text in texts]
        self.lengths = array("I", (len(text) for text in self.texts))
        self._postings: dict[str, _Posting] = {}
        for row, text in enumerate(self.texts):
            for term, count in count_terms(text).items():
                posting = self._postings.get(term)
                if posting is None:
                    posting = self._postings[term] = _Posting()
                posting.rows.append(row)
                posting.counts.append(count)
        self._terms = sorted(self._postings)

    def holding(self, term: str, scope: Scope) -> list[tuple[int, int]]:
        """(row, count) for each passage in scope that holds the word."""
        posting = self._postings.get(term)
        if posting is None or not scope.rows:
            return []
        start = bisect_left(posting.rows, scope.rows[0])
        end = bisect_right(posting.rows, scope.rows[-1])
        pairs = zip(posting.rows[start:end], posting.counts[start:end], strict=True)
        if scope.allowed is None:
            return list(pairs)
        allowed = scope.allowed
        return [pair for pair in pairs if allowed[pair[0]]]

    def holding_start(self, start: str, scope: Scope) -> list[tuple[int, int]]:
        """(row, count) for each passage in scope with a word that begins this way."""
        counts: Counter[int] = Counter()
        for term in islice(self._terms, bisect_left(self._terms, start), None):
            if not term.startswith(start):
                break
            counts.update(dict(self.holding(term, scope)))
        return sorted(counts.items())


@dataclass(frozen=True, slots=True)
class Scope:
    """Rows of one index a search may use, ascending. ``allowed`` marks them by
    row, or is None when they are an unbroken run."""

    rows: Sequence[int]
    allowed: bytearray | None = None

    @classmethod
    def of(cls, rows: Sequence[int], size: int) -> Scope:
        if not rows or rows[-1] - rows[0] + 1 == len(rows):
            return cls(rows)
        allowed = bytearray(size)
        for row in rows:
            allowed[row] = 1
        return cls(rows, allowed)


@dataclass(frozen=True, slots=True)
class Relevance:
    words: float
    meaning: float

    @property
    def total(self) -> float:
        return self.words + _MEANING_WEIGHT * self.meaning

    @property
    def answers(self) -> bool:
        """Whether this passage alone is reason to think the question has an answer."""
        return self.words >= _ENOUGH_WORDS or self.meaning >= _ENOUGH_MEANING


def word_relevance(
    question: Question, sources: Sequence[tuple[WordIndex, Scope]]
) -> list[dict[int, float]]:
    """For each source, the relevance of every row that holds a word or phrase asked for."""
    passages = sum(len(scope.rows) for _index, scope in sources)
    found: list[dict[int, float]] = [{} for _source in sources]
    if not passages:
        return found
    characters = sum(
        sum(map(index.lengths.__getitem__, scope.rows)) for index, scope in sources
    )
    average = max(1.0, characters / passages)
    weighed = _weighed_terms(question, sources, passages)
    possible = sum(weight for weight, _holding in weighed[:_FULL_ANSWER_TERMS])
    held = [item for item in weighed if any(item[1])]
    for weight, holding in held[:_MOST_TERMS]:
        share = weight * (_REPEATS + 1) / possible
        for (index, _scope), rows, scores in zip(sources, holding, found, strict=True):
            lengths = index.lengths
            for row, count in rows:
                length = max(_SHORTEST, lengths[row] / average)
                drag = _REPEATS * (1 - _LENGTH + _LENGTH * length)
                scores[row] = scores.get(row, 0.0) + share * count / (count + drag)
    for phrase in question.phrases:
        for (index, scope), scores in zip(sources, found, strict=True):
            for row in _rows_reading(phrase, index, scope):
                scores[row] = scores.get(row, 0.0) + _PHRASE_BONUS
    return found


def _weighed_terms(
    question: Question, sources: Sequence[tuple[WordIndex, Scope]], passages: int
) -> list[tuple[float, list[list[tuple[int, int]]]]]:
    """Each word's rarity and where it is, rarest first. A word found nowhere is
    kept, as rare as a word found once: no passage at hand answers that part. If
    it may be half typed, the words it begins stand in for it."""
    weighed = []
    for term in question.terms:
        holding = [index.holding(term, scope) for index, scope in sources]
        if term == question.unfinished and len(term) >= _SHORTEST_START and not any(holding):
            holding = [index.holding_start(term, scope) for index, scope in sources]
        count = max(1, sum(map(len, holding)))
        rarity = math.log(1 + (passages - count + 0.5) / (count + 0.5))
        weighed.append((rarity * _term_weight(term), holding))
    return sorted(weighed, key=lambda item: -item[0])


def _term_weight(term: str) -> float:
    return _IDENTIFIER_WEIGHT if _IDENTIFIER.fullmatch(term) else 1.0


def _rows_reading(phrase: str, index: WordIndex, scope: Scope) -> list[int]:
    """Rows in scope that hold the phrase word for word."""
    terms = set(search_terms(phrase))
    candidates: Collection[int] = scope.rows
    for term in terms:
        candidates = {row for row, _count in index.holding(term, scope)}.intersection(candidates)
    return [row for row in candidates if reads_as(phrase, index.texts[row])]


def meaning_relevance(similarities: Sequence[float]) -> list[float]:
    """How far each passage stands above the typical one, 0 to 1. A similarity of
    0 means the passage has no embedding yet, so it neither scores nor counts."""
    known = [similarity for similarity in similarities if similarity > 0]
    typical = median_low([*known, *[_UNRELATED] * _ASSUMED_PASSAGES])
    room = max(1e-6, 1.0 - typical)
    return [max(0.0, similarity - typical) / room for similarity in similarities]
