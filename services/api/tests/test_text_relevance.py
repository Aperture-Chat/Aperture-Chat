"""What someone types finds the right work first."""

from __future__ import annotations

import pytest

from app.core.text_relevance import excerpt, names_everything, relevance


def _first(query: str, *work: tuple[str, str]) -> str:
    return max(work, key=lambda item: relevance(*item, query))[0]


def test_a_word_is_matched_from_its_start_and_never_inside_another() -> None:
    assert relevance("Harborview lease renewal", "", "lease") > 0
    assert relevance("Two leases", "", "lease") > 0
    assert relevance("Birthday lunch", "please release the cake", "lease") == 0


def test_a_title_outranks_any_number_of_passing_mentions() -> None:
    assert _first(
        "lease",
        ("Notes", "lease " * 200),
        ("Harborview lease renewal", "We spoke about the building."),
    ) == "Harborview lease renewal"


def test_matching_every_word_beats_repeating_one() -> None:
    assert _first(
        "forklift alarm",
        ("Monday", "alarm " * 50),
        ("Tuesday", "The forklift was moving when the alarm failed."),
    ) == "Tuesday"


def test_the_exact_name_comes_first() -> None:
    assert _first(
        "Lease terms",
        ("Terms of the lease and other terms", "lease terms lease terms"),
        ("Lease terms", ""),
    ) == "Lease terms"


@pytest.mark.parametrize("query", ["resume", "résumé", "RÉSUMÉ", "re\u0301sume\u0301"])
def test_accents_and_case_do_not_matter(query: str) -> None:
    assert relevance("Résumé of A. Peña", "", query) > 0
    assert relevance("Zurich minutes", "", query) == 0


def test_initials_match_as_written_not_as_loose_letters() -> None:
    assert relevance("C&I loan covenants", "", "C&I") > 0
    assert relevance("Commercial insurance", "in case it is important", "C&I") == 0


def test_small_words_do_not_decide_anything_unless_they_are_all_there_is() -> None:
    assert relevance("The state of the office", "", "the lease of Smith") == 0
    assert relevance("The Who", "", "the who") > 0


def test_languages_written_without_spaces_are_found_inside_a_run() -> None:
    assert relevance("商业租赁协议", "", "租赁") > 0


def test_nothing_typed_that_can_match_finds_nothing() -> None:
    assert relevance("Anything", "at all", "%%% !!") == 0


def test_a_name_that_holds_every_word_is_told_apart() -> None:
    assert names_everything("Main Street Lease.pdf", "lease main")
    assert not names_everything("Main Street Lease.pdf", "lease oak")
    assert not names_everything("Main Street Lease.pdf", "%%")


def test_the_excerpt_shows_the_words_that_matched() -> None:
    text = "Opening remarks. " * 40 + "Señora Peña saw the forklift stop." + " Closing remarks." * 40
    shown = excerpt(text, "pena forklift")
    assert "Señora Peña saw the forklift" in shown
    assert shown.startswith("...") and shown.endswith("...")
    assert len(shown) < 320
    assert excerpt("Please wait. " + "x" * 400 + " The lease ends.", "lease").endswith("The lease ends.")
    assert excerpt("", "lease") == ""


def test_the_excerpt_prefers_the_phrase_to_an_earlier_single_word() -> None:
    text = "The alarm was tested. " + "x" * 400 + " The forklift alarm failed on Friday."
    assert "forklift alarm failed" in excerpt(text, "forklift alarm")


@pytest.mark.parametrize("query", ["obrien", "O'Brien", "O\u2019Brien"])
def test_an_apostrophe_may_be_typed_or_left_out(query: str) -> None:
    assert relevance("O\u2019Brien settlement", "", query) > relevance("Brien settlement", "", query)
    assert "O\u2019Brien agreed" in excerpt("x " * 200 + "Mr. O\u2019Brien agreed.", query)


def test_letters_and_amounts_are_found_however_they_are_written() -> None:
    assert relevance("Søren Łukasz", "", "soren lukasz") > 0
    assert relevance("Rent roll", "The rent is $18,400.00 a month.", "18400") > 0
    assert "$18,400.00" in excerpt("x " * 200 + "The rent is $18,400.00 a month.", "18400")


def test_a_will_is_a_document_not_a_small_word() -> None:
    assert _first("will of smith", ("Smith invoice", ""), ("Will of Jane Smith", "")) == "Will of Jane Smith"


def test_more_mentions_count_for_more_but_never_without_end() -> None:
    once, twice, often = (relevance("Notes", "lease " * count, "lease") for count in (1, 2, 400))
    assert once < twice < often < 2 + 1e-9


def test_a_whole_word_in_a_name_beats_the_start_of_a_longer_one() -> None:
    assert _first("lease", ("Leasehold notes", ""), ("Lease notes", "")) == "Lease notes"


def test_words_side_by_side_as_typed_beat_the_same_words_apart() -> None:
    apart, together = "alarm on the forklift", "the forklift alarm on it"
    assert _first("forklift alarm", (apart, ""), (together, "")) == together
    assert relevance("Notes", together, "forklift alarm") > relevance("Notes", apart, "forklift alarm")


def test_one_word_is_not_counted_again_as_a_phrase() -> None:
    assert relevance("Notes", "the lease", "lease") == pytest.approx(2 / 3)


def test_a_short_text_is_shown_whole_without_dots() -> None:
    assert excerpt("The lease ends.", "lease") == "The lease ends."
    exactly_full = "lease" + "x" * 205
    assert excerpt(exactly_full, "lease") == exactly_full
    assert excerpt(exactly_full + "y", "lease").endswith("...")


def test_an_excerpt_without_a_match_starts_at_the_beginning() -> None:
    assert excerpt("Opening remarks and nothing else.", "lease") == "Opening remarks and nothing else."


def test_a_text_without_a_match_is_cut_at_the_same_length_as_any_other() -> None:
    assert excerpt("x" * 210, "lease") == "x" * 210
    assert excerpt("x" * 211, "lease") == "x" * 210 + "..."


def test_matching_half_the_words_counts_for_half() -> None:
    both = relevance("Notes", "forklift. The alarm", "forklift alarm")
    assert both == pytest.approx(4 / 3)
    assert relevance("Notes", "forklift", "forklift alarm") == pytest.approx(1 / 3)
