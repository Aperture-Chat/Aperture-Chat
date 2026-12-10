"""The block gate's fast paths release exactly what it released before.

``_LegacyGate`` is ``BlockGate`` as it was before a disabled gate stopped
re-slicing the whole reply on every delta and before the last line break
was tracked as it arrives (kept verbatim apart from its name).
"""

from __future__ import annotations

import random
import re
from collections.abc import Callable
from typing import Any

from app.core.clarifying_questions import ASK_TAG, AskGate, parse_ask_block
from app.core.fenced_block import FenceTag, block_body
from app.core.work_steps import StepGate


class _LegacyGate:
    def __init__(self, tag: FenceTag, parse: Callable[[str, str], Any], *, enabled: bool) -> None:
        self._tag = tag
        self._parse = parse
        self._enabled = enabled
        self._text = ""
        self._released = 0
        self._opener: re.Match[str] | None = None
        self.block: Any = None

    @property
    def text(self) -> str:
        return self._text

    def feed(self, delta: str) -> str:
        self._text += delta
        if not self._enabled:
            return self._release(len(self._text))
        if self._opener is not None:
            return ""
        self._opener = self._tag.opener.search(self._text, self._released)
        if self._opener is not None:
            return self._release(self._opener.start())
        return self._release(self._safe_end())

    def finish(self) -> str:
        if self._opener is None:
            return self._release(len(self._text))
        intro = self._text[: self._opener.start()]
        self.block = self._parse(block_body(self._text[self._opener.end() :]), intro)
        return "" if self.block is not None else self._release(len(self._text))

    def _safe_end(self) -> int:
        line_start = self._text.rfind("\n") + 1
        return line_start if self._tag.could_open(self._text[line_start:]) else len(self._text)

    def _release(self, end: int) -> str:
        shown = self._text[self._released : end]
        self._released = max(end, self._released)
        return shown


_PIECES = (
    "Here is the answer.", "word", " ", "\n", "\n\n", "  ", "\t", "`", "``", "```", "~~~", "```python\n",
    "```\n", f"```{ASK_TAG}", f"```{ASK_TAG}\n", f"```{ASK_TAG}s\n", "```aper", " ```" + ASK_TAG + "\n",
    '{"questions": [{"question": "Which court?", "options": ["State", "Federal"]}]}', "\n```\n",
    "café", "\U0001f44d", "",
)


def _random_reply(rng: random.Random) -> list[str]:
    text = "".join(rng.choice(_PIECES) for _ in range(rng.randint(1, 60)))
    chunks: list[str] = []
    position = 0
    while position < len(text):
        step = rng.randint(0, 12)
        chunks.append(text[position : position + step])
        position += step
    return chunks


def _run(gate: Any, chunks: list[str]) -> tuple[list[str], str, str, Any]:
    shown = [gate.feed(chunk) for chunk in chunks]
    middle_text = gate.text
    tail = gate.finish()
    return shown, tail, middle_text, gate.block


def test_ask_and_step_gates_release_what_the_legacy_gate_released() -> None:
    ask_tag = FenceTag(ASK_TAG)
    for seed in range(600):
        rng = random.Random(seed)
        chunks = _random_reply(rng)
        enabled = rng.random() < 0.7
        new = _run(AskGate(enabled=enabled), chunks)
        old = _run(
            _LegacyGate(ask_tag, lambda body, intro: parse_ask_block(body, intro=intro), enabled=enabled),
            chunks,
        )
        assert new == old, seed


def test_a_disabled_gate_hands_each_delta_straight_back_and_still_keeps_the_text() -> None:
    gate = StepGate(enabled=False)
    deltas = ["one ", "```aperture-steps\n", "two\n", ""]
    assert [gate.feed(delta) for delta in deltas] == deltas
    assert gate.text == "one ```aperture-steps\ntwo\n"
    assert gate.finish() == ""
    assert gate.block is None
