"""How well a piece of work matches what someone typed in a search box.

Words are compared from their start, in the plain letters knowledge search also
uses, so "lease" finds "Leases" and never "release", "resume" finds "Résumé", and
"obrien" finds "O'Brien". A name that holds
the words outranks any number of passing mentions, and work that holds every
word outranks work that repeats one of them.
"""

from __future__ import annotations

import re
import unicodedata
from functools import lru_cache

from app.core.search_terms import SMALL_WORDS, fold_text

_WORD = re.compile(r"[^\W_]+")
# Thai, Lao, Japanese, and Chinese run words together, so theirs are looked for anywhere.
_UNSPACED = re.compile(r"[\u0e00-\u0eff\u3040-\u30ff\u3400-\u9fff]")
_EXCERPT_BEFORE = 90
_EXCERPT_AFTER = 210


def spaced_words(text: str) -> str:
    """Only the words, each with a space on both sides: what matching runs on."""

    return f" {' '.join(_WORD.findall(fold_text(text)))} "


def query_words(query: str) -> list[str]:
    """The words that decide a match. Small words and stray letters count only
    when nothing else was typed."""

    words = list(dict.fromkeys(_WORD.findall(fold_text(query))))
    telling = [word for word in words if word not in SMALL_WORDS and (len(word) > 1 or word.isdigit())]
    return telling or [word for word in words if len(word) > 1]


def needle(word: str) -> str:
    """How a word is looked for in ``spaced_words``: from the start of a word."""

    return word if _UNSPACED.search(word) else f" {word}"


def needles(query: str) -> list[str]:
    """Everything that must be there. Initials ("C&I") are looked for as they
    were written, since each letter alone is everywhere."""

    words = query_words(query)
    if words:
        return [needle(word) for word in words]
    phrase = spaced_words(query)
    return [phrase] if phrase.strip() else []


def relevance(title: str, body: str, query: str) -> float:
    """Zero when no word matches. Only the order means anything."""

    wanted = needles(query)
    name, text = spaced_words(title), spaced_words(body)
    matched = 0
    score = 0.0
    for word in wanted:
        mentions = text.count(word)
        named = word in name
        matched += bool(mentions or named)
        score += 2 * mentions / (mentions + 2)
        if named:
            score += 5 if f"{word.rstrip()} " in name else 3
    if not matched:
        return 0.0
    phrase = spaced_words(query)
    if len(wanted) > 1:
        score += 6 * (phrase in name) + 2 * (phrase in text)
    return score * matched / len(wanted) + 10 * (phrase == name)


def names_everything(title: str, query: str) -> bool:
    """Whether the name alone holds every word that was typed."""

    wanted = needles(query)
    name = spaced_words(title)
    return bool(wanted) and all(word in name for word in wanted)


@lru_cache(maxsize=4096)
def _fold_letter(character: str) -> str:
    if character in "'\u2019":
        return "'"
    return (fold_text(character) or " ")[0]


def _fold_in_place(text: str) -> str:
    """Folded, but character for character, so a position means the same place
    in the text itself."""

    return "".join(map(_fold_letter, text))


def _from_word_start(typed: str) -> str:
    """Finds folded words in text whose apostrophes and thousands commas are still there."""

    words = (r"[',]?".join(map(re.escape, word)) for word in typed.split())
    return ("" if _UNSPACED.search(typed) else r"(?<![^\W_])") + r"(?:'s)?\s+".join(words)


def _first_match(text: str, query: str) -> int:
    in_place = _fold_in_place(text)
    phrase = _from_word_start(fold_text(query))
    words = "|".join(_from_word_start(word) for word in query_words(query))
    for pattern in (phrase, words):
        found = re.search(pattern, in_place) if pattern else None
        if found:
            return found.start()
    return 0


def excerpt(text: str, query: str) -> str:
    """The part of a text around what was typed, on one line."""

    # Accents written as separate marks are joined first, so each letter is one character.
    text = unicodedata.normalize("NFC", text)
    at = _first_match(text, query)
    start, end = max(0, at - _EXCERPT_BEFORE), at + _EXCERPT_AFTER
    shown = " ".join(text[start:end].split())
    return f"{'...' if start else ''}{shown}{'...' if end < len(text) else ''}"
