"""The words knowledge search compares, read the same way from a question and a passage.

Letters lose their case and accents ("Peña" and "Pena" are one name), plurals and
common endings are dropped ("alarms", "terminated", "termination"), and a number,
date, or clause keeps its punctuation ("9.1", "2:26-cv-00318") beside its parts.
Small words that carry no subject ("what", "did", "the") are left out; text in
quotation marks still has to match word for word, small words included.

These are worked out from the stored text whenever a base is loaded, so changing
a rule here needs no new upload and no migration.
"""

from __future__ import annotations

import re
import unicodedata
from collections import Counter
from dataclasses import dataclass
from functools import lru_cache

# "will" and "may" are missing on purpose: a testament and a month.
SMALL_WORDS = frozenset(
    """
    a an the this that these those and or but nor if so than then as of to in on at by for from
    with into about between during after before up down out off i me my we our ours you your yours
    he him his she her hers it its they them their theirs who whom whose which what when where why
    how is am are was were be been being do does did done doing have has had having can could would
    should shall might must not no yes there here any some all also just very too only own such
    say says said saying tell tells told please dont didnt doesnt isnt wasnt arent werent cant
    couldnt wont wouldnt shouldnt hasnt havent hadnt im ive id
    """.split()
)
_IRREGULAR = {
    "paid": "pay",
    "sold": "sell",
    "bought": "buy",
    "held": "hold",
    "sent": "send",
    "spent": "spend",
    "met": "meet",
    "left": "leave",
    "wrote": "write",
    "written": "write",
    "gave": "give",
    "given": "give",
    "took": "take",
    "taken": "take",
    "broke": "break",
    "broken": "break",
    "began": "begin",
    "begun": "begin",
    "fell": "fall",
    "fallen": "fall",
    "agreed": "agree",
    "died": "die",
    "sued": "sue",
    "suing": "sue",
    "used": "use",
    "using": "use",
    "children": "child",
}
# Without its ending each of these would read as another common word.
_KEPT_WHOLE = frozenset({"statement", "department", "apartment"})

# Letters that do not come apart into a plain letter and an accent.
_LETTERS = str.maketrans(
    {"ø": "o", "ł": "l", "đ": "d", "ð": "d", "þ": "th", "æ": "ae", "œ": "oe", "ı": "i"}
    # Word's non-breaking hyphen and typed dashes, as in a matter number; a soft hyphen is no letter.
    | {"\u2010": "-", "\u2011": "-", "\u2012": "-", "\u2013": "-", "\u00ad": None}
    | {"\u2019": "'", "\u201c": '"', "\u201d": '"'}
)
_ACCENTS = re.compile("[\u0300-\u036f]+")
# "manager's" is "manager", "O'Brien" is "obrien".
_APOSTROPHES = re.compile(r"'(?:s\b)?")
# "$18,400.00" and "$18,400" are both 18400. Each pattern starts with the mark
# itself, which lets the search skip straight to it in a large library.
_THOUSANDS_COMMA = re.compile(r",(?<=\d,)(?=\d{3}(?!\d))")
_NO_CENTS = re.compile(r"\.00(?<=\d\.00)(?![\d.])")

# A word, or words and numbers joined by punctuation: 9.1, 12(b)(6), re-entry.
_JOINED = re.compile(r"[^\W_]+(?:[-./:][^\W_]+|\([^\W_]{1,5}\))*")
_WORD = re.compile(r"[^\W_]+")
_DIGIT = re.compile(r"\d")
_ORDINAL = re.compile(r"(\d+)(?:st|nd|rd|th)")
_QUOTED = re.compile(r"\"([^\"]{2,300})\"")

_EDGES = ' .,;:?!"'

_VOWEL = re.compile(r"[aeiouy]")
# (ending, what replaces it, letters that must be left). First match wins.
_ENDINGS = (
    ("ification", "ify", 3),
    ("ation", "at", 3),
    ("ution", "ut", 3),
    ("etion", "et", 3),
    ("ction", "ct", 3),
    ("ption", "pt", 3),
    ("ssion", "ss", 3),
    ("ment", "", 3),
    ("al", "", 4),
    ("ly", "", 4),
)
_WORD_CACHE_SIZE = 65_536


@dataclass(frozen=True, slots=True)
class Question:
    """What a person asked: the words to look for, text that must read as typed,
    and the last word when it may still be half typed."""

    terms: tuple[str, ...]
    phrases: tuple[str, ...]
    unfinished: str | None


def fold_text(text: str) -> str:
    """``text`` in plain small letters with single spaces, ready to compare."""
    folded = text.casefold()
    if not folded.isascii():
        folded = _ACCENTS.sub("", unicodedata.normalize("NFKD", folded)).translate(_LETTERS)
    for mark in (_APOSTROPHES, _THOUSANDS_COMMA, _NO_CENTS):
        folded = mark.sub("", folded)
    return " ".join(folded.split())


def search_terms(folded: str) -> list[str]:
    """Every searchable word of folded text in order, repeats included."""
    return [term for joined in _JOINED.findall(folded) for term in _terms_of(joined)]


def count_terms(folded: str) -> Counter[str]:
    """How often folded text holds each searchable word."""
    counts: Counter[str] = Counter()
    for joined, count in Counter(_JOINED.findall(folded)).items():
        for term in _terms_of(joined):
            counts[term] += count
    return counts


def read_question(text: str) -> Question:
    """The words asked for, then what is quoted. A passage may also hold the
    question itself, as when someone pastes a sentence or types a heading."""
    folded = fold_text(text)
    whole = folded.strip(_EDGES)
    quoted = [phrase.strip(_EDGES) for phrase in _QUOTED.findall(folded)]
    phrases = [*quoted, whole if " " in whole else ""]
    terms = search_terms(folded)
    return Question(
        terms=tuple(dict.fromkeys(terms)),
        phrases=tuple(dict.fromkeys(filter(None, phrases))),
        unfinished=terms[-1] if terms and folded[-1].isalnum() else None,
    )


def reads_as(phrase: str, folded: str) -> bool:
    """Whether folded text holds the phrase word for word, not inside longer words."""
    return phrase in folded and re.search(rf"(?<!\w){re.escape(phrase)}(?!\w)", folded) is not None


@lru_cache(maxsize=_WORD_CACHE_SIZE)
def _terms_of(joined: str) -> tuple[str, ...]:
    parts = _WORD.findall(joined)
    if len(parts) == 1:
        return _single(joined)
    # "9.1" is not a 9 and a 1, so one-character parts only count as part of the whole.
    pieces = [term for part in parts if len(part) > 1 for term in _single(part)]
    # "9.1(a)" is also found by asking for 9.1.
    whole = (joined.partition("(")[0], joined) if _DIGIT.search(joined) else _single("".join(parts))
    return tuple(dict.fromkeys((*pieces, *whole)))


def _single(word: str) -> tuple[str, ...]:
    return () if word in SMALL_WORDS else (_plain_form(word),)


def _plain_form(word: str) -> str:
    """One spelling for a word's plural, tense, and common endings."""
    if word in _IRREGULAR:
        word = _IRREGULAR[word]
    if not word.isalpha():
        ordinal = _ORDINAL.fullmatch(word)
        return ordinal[1] if ordinal else word
    word = _without_plural(word)
    if word in _KEPT_WHOLE:
        return word
    word = _without_ending(_without_tense(word))
    if len(word) > 3 and word.endswith("e"):
        word = word[:-1]
    if len(word) > 3 and word[-1] == word[-2]:
        word = word[:-1]
    return word


def _without_plural(word: str) -> str:
    if len(word) <= 3 or word.endswith(("ss", "us")):
        return word
    if len(word) > 4 and word.endswith("ies"):
        return f"{word[:-3]}y"
    if word.endswith("is"):
        return word[:-2] if len(word) > 5 else word
    return word[:-1] if word.endswith("s") else word


def _without_tense(word: str) -> str:
    if len(word) > 4 and word.endswith("ied"):
        return f"{word[:-3]}y"
    for ending in ("ed", "ing"):
        base = word.removesuffix(ending)
        if base != word and len(base) >= 3 and base[-1] != "e" and _VOWEL.search(base):
            return base
    return word


def _without_ending(word: str) -> str:
    for ending, replacement, left in _ENDINGS:
        if word.endswith(ending):
            base = word.removesuffix(ending)
            return base + replacement if len(base) >= left else word
    return word
