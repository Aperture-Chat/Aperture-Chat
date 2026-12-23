"""The word vector stored with every passage, in its fixed v1 form.

Knowledge search no longer reads these: ``search_terms`` works words out from the
passage text, accents and all, so a base stored by any version is searched by
today's rules without indexing it again. The vectors are still written because an
import of pre-v5 state checks each stored one against this function
(``knowledge_import_state.SPARSE_VECTOR_FORMAT``), and because the version before
this one reads them after a rollback. Changing the result here would make that
check refuse databases that are fine.
"""

from __future__ import annotations

import re
from collections import defaultdict


SEARCH_STOPWORDS = frozenset(
    {
        "and",
        "are",
        "for",
        "from",
        "has",
        "have",
        "that",
        "the",
        "this",
        "with",
    }
)


def sparse_text_vector(value: str) -> dict[str, float]:
    """Return the stored sparse-vector representation of a text."""

    vector: dict[str, float] = defaultdict(float)
    for raw_token in re.findall(r"[a-zA-Z0-9]+", value.lower()):
        token = normalize_search_token(raw_token)
        if token is not None:
            vector[token] += 1.0
    return dict(vector)


def normalize_search_token(token: str) -> str | None:
    if len(token) <= 2 or token in SEARCH_STOPWORDS:
        return None
    if len(token) > 4 and token.endswith("s"):
        return token[:-1]
    return token
