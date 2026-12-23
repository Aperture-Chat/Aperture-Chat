"""Which spellings knowledge search treats as one word, and which it keeps apart."""

import pytest

from app.core.search_terms import count_terms, fold_text, read_question, search_terms

# Each line is one word in the forms people write it in. No two lines may meet.
ONE_WORD = [
    ("alarm", "alarms"),
    ("party", "parties"),
    ("study", "studies", "studied", "studying"),
    ("lease", "leases", "leased", "leasing"),
    ("stop", "stops", "stopped", "stopping"),
    ("analysis", "analyses"),
    ("basis",),
    ("base", "bases", "based"),
    ("terminate", "terminated", "terminating", "termination"),
    ("notify", "notified", "notification"),
    ("complete", "completion"),
    ("pay", "paid", "payment", "payments"),
    ("rent", "rents", "rental"),
    ("month", "monthly"),
    ("class", "classes"),
    ("status", "statuses"),
    ("gas", "gases"),
    ("bus", "buses"),
    ("tie", "ties"),
    ("die", "dies", "died"),
    ("sue", "sued", "suing"),
    ("fee", "fees"),
    ("need", "needed"),
    ("end", "ends", "ended", "ending"),
    ("speed", "speeds", "speeding"),
    ("use", "uses", "used", "using"),
    ("bed", "beds"),
    ("red",),
    ("ring", "rings"),
    ("string", "strings"),
    ("egg", "eggs"),
    ("legal",),
    ("leg", "legs"),
    ("trial", "trials"),
    ("statement", "statements"),
    ("state", "states", "stated"),
    ("department", "departments"),
    ("depart", "departed"),
    ("cement",),
]


@pytest.mark.parametrize("forms", ONE_WORD, ids=lambda forms: forms[0])
def test_the_forms_of_a_word_are_one_word(forms: tuple[str, ...]) -> None:
    terms = {form: search_terms(form) for form in forms}

    assert len(terms[forms[0]]) == 1
    assert terms == dict.fromkeys(forms, terms[forms[0]])


def test_different_words_stay_apart() -> None:
    terms = [search_terms(forms[0])[0] for forms in ONE_WORD]

    assert all(len(term) > 1 for term in terms)
    assert len(set(terms)) == len(terms)


@pytest.mark.parametrize(
    ("written", "terms"),
    [
        ("9.1", ["9.1"]),
        ("9.1(a)", ["9.1", "9.1(a)"]),
        ("12-34", ["12", "34", "12-34"]),
        ("30th", ["30"]),
        ("4x4", ["4x4"]),
        ("$18,400.00", ["18400"]),
        ("2:26-cv-00318", ["26", "cv", "00318", "2:26-cv-00318"]),
    ],
)
def test_a_number_keeps_its_punctuation_beside_its_parts(written: str, terms: list[str]) -> None:
    assert search_terms(fold_text(written)) == terms


def test_a_hyphenated_word_is_found_with_and_without_its_hyphen() -> None:
    joined = set(search_terms("re-entry"))

    assert {*search_terms("reentry"), *search_terms("entry")} <= joined


def test_counting_words_agrees_with_reading_them() -> None:
    text = fold_text("The lease, the leases, and clause 9.1 of the lease. Clause 9.1!")

    counts = count_terms(text)

    assert counts == {term: search_terms(text).count(term) for term in search_terms(text)}
    assert counts["9.1"] == 2


@pytest.mark.parametrize(
    ("typed", "unfinished"),
    [("rent for halvor", "halvor"), ("rent for halvor?", None), ("rent for halvor ", "halvor"), ("the", None), ("", None)],
)
def test_only_an_open_last_word_may_be_half_typed(typed: str, unfinished: str | None) -> None:
    assert read_question(typed).unfinished == unfinished
