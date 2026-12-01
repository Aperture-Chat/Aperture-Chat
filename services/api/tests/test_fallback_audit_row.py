"""The audit row for a reply another model answered: its metadata and its
one-line summary. Rows are recorded through the store, as the chat route
records them. All data is synthetic."""

from __future__ import annotations

import pytest

from app.core.fallback_audit import FALLBACK_PROVIDER_STATUS, fallback_audit_fields
from app.core.model_fallback import (
    FALLBACK_FOR_EMPTY,
    FALLBACK_FOR_FAILURE,
    FALLBACK_FOR_FILTER,
    FALLBACK_FOR_UNAVAILABLE,
)
from app.repositories.deps import get_store

ACTION = "chat.completion_fallback"
NAMES = {"fallback_from_name": "GPT-4o mini", "fallback_to_name": "GPT-4.1"}


@pytest.fixture(autouse=True)
def reset_store() -> None:
    get_store.cache_clear()
    yield
    get_store.cache_clear()


def summary(metadata: dict[str, object], action: str = ACTION) -> str:
    store = get_store()
    return store.record_audit(store.users["user-jane"], action, "gpt-4.1", metadata).detail


def test_the_status_entry_is_read_under_its_one_name() -> None:
    assert FALLBACK_PROVIDER_STATUS == "provider_http_status"


@pytest.mark.parametrize(
    ("reason", "cause"),
    [
        (FALLBACK_FOR_FILTER, "was withheld by a safety filter"),
        (FALLBACK_FOR_UNAVAILABLE, "was not available"),
        (FALLBACK_FOR_FAILURE, "ran into an error"),
        (FALLBACK_FOR_EMPTY, "returned an empty reply"),
        ("something_new", "did not answer"),
    ],
)
def test_a_hand_over_records_both_models_names_and_a_plain_cause(reason: str, cause: str) -> None:
    assert fallback_audit_fields("GPT-4o mini", "GPT-4.1", reason) == {
        "fallback_from_name": "GPT-4o mini",
        "fallback_to_name": "GPT-4.1",
        "fallback_cause": cause,
    }


def test_the_summary_names_both_models_the_cause_the_status_and_the_provider() -> None:
    row = summary(
        {
            "provider": "OpenAI",
            "fallback_from": "gpt-4o-mini",
            "reason": "model_failed",
            **NAMES,
            "fallback_cause": "ran into an error",
            FALLBACK_PROVIDER_STATUS: 500,
        }
    )

    assert row == "GPT-4o mini ran into an error (HTTP 500), so GPT-4.1 answered instead through OpenAI."


@pytest.mark.parametrize("provider", ["", "   ", None, 7])
def test_with_no_provider_name_the_summary_ends_after_the_answering_model(provider: object) -> None:
    row = summary({"provider": provider, **NAMES, "fallback_cause": "was not available", FALLBACK_PROVIDER_STATUS: 404})

    assert row == "GPT-4o mini was not available (HTTP 404), so GPT-4.1 answered instead."


@pytest.mark.parametrize(
    "status",
    [None, True, False, "Configured", "500", 502.0],
    ids=["absent", "true", "false", "route-status-text", "text-digits", "float"],
)
def test_a_status_that_is_not_a_whole_number_is_left_out(status: object) -> None:
    metadata = {"provider": "OpenAI", **NAMES, "fallback_cause": "was not available"}
    if status is not None:
        metadata[FALLBACK_PROVIDER_STATUS] = status

    assert summary(metadata) == "GPT-4o mini was not available, so GPT-4.1 answered instead through OpenAI."


@pytest.mark.parametrize("cause", [None, "", "  ", 3])
def test_with_no_cause_recorded_the_summary_says_only_that_the_model_did_not_answer(cause: object) -> None:
    row = summary({**NAMES, "fallback_cause": cause, FALLBACK_PROVIDER_STATUS: True})

    assert row == "GPT-4o mini did not answer, so GPT-4.1 answered instead."


@pytest.mark.parametrize(
    "names",
    [
        {"fallback_from_name": "GPT-4o mini"},
        {"fallback_from_name": "   ", "fallback_to_name": "GPT-4.1"},
        {"fallback_from_name": "GPT-4o mini", "fallback_to_name": ""},
        {"fallback_from_name": None, "fallback_to_name": "GPT-4.1"},
        {"fallback_from_name": "GPT-4o mini", "fallback_to_name": 41},
    ],
    ids=["only-failed", "blank-failed", "empty-answering", "no-failed", "answering-not-text"],
)
def test_without_both_names_the_row_keeps_the_field_list(names: dict[str, object]) -> None:
    row = summary({"provider": "OpenAI", "reason": "model_failed", **names})

    assert row.startswith("provider=OpenAI; reason=model_failed")
    assert "answered instead" not in row


def test_a_summary_of_exactly_200_characters_is_kept_and_a_longer_one_is_cut() -> None:
    def sentence(answering: str) -> str:
        return f"GPT-4o mini was not available, so {answering} answered instead."

    def row(answering: str) -> str:
        return summary({"fallback_from_name": "GPT-4o mini", "fallback_to_name": answering, "fallback_cause": "was not available"})

    fits = "M" * (200 - len(sentence("")))
    assert len(sentence(fits)) == 200
    assert row(fits) == sentence(fits)
    assert row(fits + "M") == sentence(fits + "M")[:197] + "..."
    assert len(row(fits + "M")) == 200


def test_every_other_action_keeps_the_field_list() -> None:
    metadata = {"provider": "OpenAI", **NAMES, "fallback_cause": "ran into an error"}

    assert summary(metadata, action="chat.completion") == (
        "provider=OpenAI; fallback_from_name=GPT-4o mini; fallback_to_name=GPT-4.1; fallback_cause=ran into an error"
    )
    # The field list still stops at its first five fields.
    six = {"a": 1, "b": 2, "c": 3, "d": 4, "e": 5, "f": 6}
    assert summary(six, action="chat.completion") == "a=1; b=2; c=3; d=4; e=5"
