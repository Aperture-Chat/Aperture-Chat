"""What a knowledge search found, told apart from what it only filled up with.

A search always returns the nearest passages, even when none answers. They all
carry ``NO_MATCH_SCORE``. They still help with a question about the sources as
a whole ("summarize this"), so an answer may be written from them, but only by
a model that is told what they are.
"""

from __future__ import annotations

from app.core.vector_store import NO_MATCH_SCORE
from app.models.schemas import KnowledgeChunk

NO_CLOSE_MATCH = (
    "None of these excerpts closely matches the question. They are the nearest the sources "
    "hold, for a question about the sources as a whole. If the answer is not in them, say "
    "plainly that it was not found in the sources."
)


def close_matches(found: list[KnowledgeChunk]) -> list[KnowledgeChunk]:
    return [passage for passage in found if passage.score != NO_MATCH_SCORE]


def none_matches(scores: list[object]) -> bool:
    """Whether passages with these scores are all only the nearest there is."""
    return bool(scores) and all(score == NO_MATCH_SCORE for score in scores)
