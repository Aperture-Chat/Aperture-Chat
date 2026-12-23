"""What a review question lets the model read, and how its reply is read back."""

from __future__ import annotations

import pytest

from app.core.review_runner import (
    REVIEW_READING_CHARS,
    ReviewCellExecutionError,
    completion_text,
    passages_that_fit,
    reading_room,
)
from app.models.schemas import KnowledgeChunk, ModelConfig


def _passages(*lengths: int) -> list[KnowledgeChunk]:
    return [
        KnowledgeChunk(
            id=f"p{index}",
            knowledge_config_id="base",
            document_id="lease",
            tenant_id="tenant-example",
            source_name="lease.pdf",
            source_uri="upload://lease",
            source_type="upload",
            text="x" * length,
            ordinal=index,
            updated_at="2026-12-01T09:00:00Z",
        )
        for index, length in enumerate(lengths)
    ]


def _read(lengths: list[int], closest: list[int], room: int) -> list[str]:
    document = _passages(*lengths)
    return [passage.id for passage in passages_that_fit(document, [document[index] for index in closest], room)]


def test_the_closest_passages_and_the_opening_are_read_in_document_order() -> None:
    assert _read([10] * 6, closest=[4, 2], room=100) == ["p0", "p2", "p4"]


def test_reading_stops_where_the_room_ends() -> None:
    assert _read([10] * 6, closest=[4, 2, 5], room=30) == ["p0", "p2", "p4"]
    assert _read([10] * 6, closest=[4, 2, 5], room=29) == ["p0", "p4"]


def test_the_closest_passage_is_read_even_when_it_alone_is_too_long() -> None:
    assert _read([10, 500], closest=[1], room=100) == ["p1"]


def test_an_opening_that_is_also_the_closest_takes_its_room_once() -> None:
    assert _read([10] * 4, closest=[0, 3], room=20) == ["p0", "p3"]


def test_a_document_with_nothing_close_is_read_from_its_opening() -> None:
    assert _read([10] * 4, closest=[], room=20) == ["p0"]


def _model(context_window: int | None) -> ModelConfig:
    return ModelConfig.model_construct(id="m", context_window=context_window)


def test_a_small_model_reads_less_but_never_next_to_nothing() -> None:
    assert reading_room(_model(None)) == REVIEW_READING_CHARS
    assert reading_room(_model(1_000_000)) == REVIEW_READING_CHARS
    assert reading_room(_model(8_096)) == 12_000
    assert reading_room(_model(2_000)) == 6_000


@pytest.mark.parametrize(
    ("content", "read"),
    [
        (" Yes [K1]. ", "Yes [K1]."),
        ([{"type": "text", "text": "Yes"}, {"type": "output_text", "text": "[K1]."}], "Yes\n[K1]."),
        ([{"text": "Yes [K1]."}, {"type": "reasoning", "text": "Let me think."}, "stray"], "Yes [K1]."),
        ([{"type": "text", "text": None}, {"type": "text", "text": "Yes [K1]."}], "Yes [K1]."),
    ],
)
def test_a_reply_is_read_whether_it_comes_whole_or_in_parts(content: object, read: str) -> None:
    assert completion_text({"choices": [{"message": {"content": content}}]}) == read


@pytest.mark.parametrize(
    ("payload", "reason"),
    [
        ("text", "invalid review response"),
        ({}, "no review answer"),
        ({"choices": []}, "no review answer"),
        ({"choices": {"0": {}}}, "no review answer"),
        ({"choices": ["text"]}, "no review answer"),
        ({"choices": [{"message": {"content": "  "}}]}, "empty review answer"),
        ({"choices": [{"message": {"content": 7}}]}, "empty review answer"),
    ],
)
def test_a_reply_that_holds_no_answer_says_so(payload: object, reason: str) -> None:
    with pytest.raises(ReviewCellExecutionError, match=reason):
        completion_text(payload)
