"""Streaming concealment must give exactly what concealing the whole text gives.

``_LegacyStreamingConcealer`` is the concealer as it was before it learned to
scan in strides (kept verbatim, apart from its name), so the fuzz below
proves the faster one releases the same bytes and counts. Where the legacy
one already matched whole-text concealment the new one matches both; where
it did not (a value with a space inside, cut at that space, leaked), the new
one matches whole-text concealment.
"""

from __future__ import annotations

import os
import random
from collections import Counter
from collections.abc import Iterable

from app.core import personal_data
from app.core.personal_data import Finding, StreamingConcealer, conceal, find_personal_data


class _LegacyStreamingConcealer:
    HOLD = 320
    MAX_TOKEN_RUN = 2048
    _CONTEXT = 64

    def __init__(self, categories: Iterable[str] | None = None) -> None:
        self._categories = list(categories) if categories is not None else None
        self._buffer = ""
        self._base = 0
        self._released = 0
        self.counts: Counter[str] = Counter()

    def feed(self, delta: str) -> str:
        if not delta:
            return ""
        self._buffer += delta
        return self._drain(final=False)

    def flush(self) -> str:
        return self._drain(final=True)

    def _drain(self, *, final: bool) -> str:
        end = self._base + len(self._buffer)
        cut = end if final else end - self.HOLD
        if cut <= self._released:
            return ""
        offset = self._released - self._base
        findings = [
            finding
            for finding in find_personal_data(self._buffer, self._categories)
            if finding.start >= offset
        ]
        cut_local = cut - self._base
        for finding in findings:
            if finding.end > cut_local and finding.start < cut_local:
                cut_local = finding.start
        if not final and 0 < cut_local < len(self._buffer):
            if not self._buffer[cut_local - 1].isspace() and not self._buffer[cut_local].isspace():
                run_start = max(self._buffer.rfind(char, offset, cut_local) for char in " \n\t\r") + 1
                if run_start > offset and len(self._buffer) - run_start <= self.MAX_TOKEN_RUN:
                    cut_local = run_start
                elif run_start <= offset and len(self._buffer) - offset <= self.MAX_TOKEN_RUN:
                    cut_local = offset
        if cut_local <= offset:
            return ""
        inside = [
            Finding(finding.start - offset, finding.end - offset, finding.detector)
            for finding in findings
            if finding.end <= cut_local
        ]
        released = personal_data._apply(self._buffer[offset:cut_local], inside)
        self.counts.update(released.counts)
        self._released = self._base + cut_local
        keep_from = max(0, cut_local - self._CONTEXT)
        self._buffer = self._buffer[keep_from:]
        self._base += keep_from
        return released.text


_VALUES = (
    "123-45-6789",
    "ssn: 123456789",
    "ITIN 912-70-1234",
    "Passport no. X1234567",
    "Driver's license D1234-5678",
    "DOB: 04/12/1986",
    "born on March 3rd, 1990",
    "VIN 1HGCM82633A004352",
    "jordan.lee@example.com",
    "(415) 555-0134",
    "+44 20 7946 0958",
    "1200 Harbor View Drive, Apt 4B",
    "4111 1111 1111 1111",
    "4111-1111-1111-1111 12/27",
    "Card: 4111 1111 1111 1111 12 27 CVV 123",
    "Account number 000123456789",
    "routing 021000021",
    "IBAN GB82 WEST 1234 5698 7654 32",
    "MRN: 00482913",
    "Member ID: XJH4429017",
    "MBI 1EG4-TE5-MK73",
    "sk-abcdefghijklmnopqrstuvwxyz123456",
    "password: Hunter2!",
    "203.0.113.42",
    "10.0.0.12.",
    "SSN 1​23-45-67‍89",
    "SSN １２３-４５-６７８９",
    "SSN 123–45–6789",
    "call 415 555 0134",
    # Look-alikes that must stay as they are.
    "000-12-3456",
    "1234 5678 9012 3456",
    "127.0.0.1",
    "Version 1.2.3",
    "password: ⟦PASSWORD⟧",
)
_WORDS = (
    "the", "client", "matter", "filing", "and", "or", "court", "on", "file", "notes",
    "café", "naïve", "漢字", "данные", "\U0001f44d", "\U0001f468‍\U0001f4bb",
    "x", "1", "42", "--", "—", "#", ":", "a.b", "e.g.",
)
_GAPS = (" ", " ", " ", "  ", "\n", "\n\n", "\t", ", ", ". ", " ", "")


def _long_token(rng: random.Random) -> str:
    kind = rng.randrange(3)
    if kind == 0:
        return "eyJ" + "a" * rng.randint(20, 40) + "." + "b" * rng.randint(100, 1500) + "." + "c" * 43
    if kind == 1:
        body = "\n".join("MIIBVgIBADANBgkqhkiG9w0BAQEFAASCAUAwggE8" for _ in range(rng.randint(1, 20)))
        return f"-----BEGIN PRIVATE KEY-----\n{body}\n-----END PRIVATE KEY-----"
    return "z" * rng.randint(300, 2600)


def _text(rng: random.Random, size: int) -> str:
    parts: list[str] = []
    length = 0
    while length < size:
        roll = rng.random()
        if roll < 0.12:
            piece = rng.choice(_VALUES)
        elif roll < 0.13:
            piece = _long_token(rng)
        elif roll < 0.15:
            # A value glued to a run of letters or digits.
            piece = rng.choice("xyz0") * rng.randint(1, 80) + rng.choice(_VALUES)
        else:
            piece = rng.choice(_WORDS)
        piece += rng.choice(_GAPS)
        parts.append(piece)
        length += len(piece)
    return "".join(parts)


def _chunks(rng: random.Random, text: str) -> list[str]:
    chunks: list[str] = []
    position = 0
    while position < len(text):
        roll = rng.random()
        if roll < 0.7:
            step = rng.randint(1, 6)
        elif roll < 0.95:
            step = rng.randint(7, 40)
        else:
            step = rng.randint(100, 500)
        chunks.append(text[position : position + step])
        position += step
    return chunks


def _stream(concealer: StreamingConcealer | _LegacyStreamingConcealer, chunks: list[str]) -> str:
    return "".join(concealer.feed(chunk) for chunk in chunks) + concealer.flush()


def _check(text: str, chunks: list[str], categories: list[str] | None = None) -> bool:
    """Assert parity for one case; return whether the legacy concealer
    already matched whole-text concealment."""
    expected = conceal(text, categories)
    legacy = _LegacyStreamingConcealer(categories)
    legacy_out = _stream(legacy, chunks)
    concealer = StreamingConcealer(categories)
    out = _stream(concealer, chunks)
    assert out == expected.text
    assert concealer.counts == expected.counts
    legacy_matched = legacy_out == expected.text and legacy.counts == expected.counts
    if legacy_matched:
        assert out == legacy_out and concealer.counts == legacy.counts
    return legacy_matched


def test_streamed_concealment_equals_the_legacy_stream_and_the_whole_text_for_random_replies() -> None:
    cases = int(os.environ.get("CONCEALER_FUZZ_CASES", "120"))
    legacy_matches = 0
    for seed in range(cases):
        rng = random.Random(seed)
        text = _text(rng, rng.randint(200, 2400))
        categories = rng.choice([None, None, None, ["contact"], ["identity", "financial"]])
        legacy_matches += _check(text, _chunks(rng, text), categories)
    # The fuzz must exercise the common case, not only the legacy leaks.
    assert legacy_matches >= cases * 0.8


def test_a_value_cut_at_its_own_inner_space_is_still_concealed() -> None:
    """The legacy stream leaked this: a hold-back cut that landed right
    after "(415) 555-0134" was pulled back to the space inside the number,
    so its two halves went out separately and unconcealed."""
    text = "x " * 300 + "or (415) 555-0134. Her card 4111 1111 1111 1111 was declined." + " filler" * 80
    for size in (1, 2, 3, 4, 5, 8, 13):
        chunks = [text[index : index + size] for index in range(0, len(text), size)]
        out = _stream(StreamingConcealer(), chunks)
        assert out == conceal(text).text
        assert "555-0134" not in out and "4111" not in out


def test_splits_at_every_position_inside_a_value_match_the_whole_text() -> None:
    for value in ("(415) 555-0134", "4111 1111 1111 1111", "IBAN GB82 WEST 1234 5698 7654 32", "123-45-6789"):
        text = "lead words " * 40 + value + " closing words" * 40
        start = text.index(value)
        for split in range(start - 2, start + len(value) + 2):
            # Two big pieces around the split, then the rest a character at a time.
            chunks = [text[:split], text[split : split + 330], *text[split + 330 :]]
            _check(text, chunks)


def test_the_stream_holds_back_at_most_one_stride_more_than_before() -> None:
    text = "plain words without anything private in them at all " * 40
    legacy = _LegacyStreamingConcealer()
    concealer = StreamingConcealer()
    legacy_released = released = 0
    for index in range(0, len(text), 3):
        chunk = text[index : index + 3]
        legacy_released += len(legacy.feed(chunk))
        released += len(concealer.feed(chunk))
        assert released <= legacy_released
        # One stride, plus the rest of a word the cut stepped back to.
        assert legacy_released - released < StreamingConcealer.STRIDE + 16


def test_the_stream_scans_far_less_often_than_once_per_delta(monkeypatch) -> None:
    calls = 0
    real = personal_data.find_personal_data

    def counting(*args, **kwargs):
        nonlocal calls
        calls += 1
        return real(*args, **kwargs)

    monkeypatch.setattr(personal_data, "find_personal_data", counting)
    text = "ordinary reply text with nothing private " * 120
    deltas = [text[index : index + 4] for index in range(0, len(text), 4)]
    _stream(StreamingConcealer(), deltas)
    assert calls <= len(text) // StreamingConcealer.STRIDE + 2
    assert calls < len(deltas) / 10


def _counting_scans(monkeypatch) -> list[str]:
    scanned: list[str] = []
    real = personal_data.find_personal_data

    def counting(text, *args, **kwargs):
        scanned.append(text)
        return real(text, *args, **kwargs)

    monkeypatch.setattr(personal_data, "find_personal_data", counting)
    return scanned


def test_a_scan_runs_only_once_there_is_text_to_release_and_then_once_per_stride(monkeypatch) -> None:
    scanned = _counting_scans(monkeypatch)
    concealer = StreamingConcealer()
    # Exactly the hold-back: nothing could be released, so nothing is scanned.
    # (Spaces, so no cut steps back to the start of a word.)
    assert concealer.feed(" " * StreamingConcealer.HOLD) == ""
    assert scanned == []
    assert concealer.feed(" ") == " "
    assert len(scanned) == 1
    assert concealer.feed(" " * (StreamingConcealer.STRIDE - 1)) == ""
    assert len(scanned) == 1
    assert concealer.feed(" ") == " " * StreamingConcealer.STRIDE
    assert len(scanned) == 2


def _cut(buffer: str, cut: int, offset: int = 0, max_run: int = 5) -> int:
    concealer = StreamingConcealer()
    concealer.MAX_TOKEN_RUN = max_run
    concealer._buffer = buffer
    return concealer._cut_before_token_run(cut, offset)


def test_the_cut_steps_back_to_the_start_of_a_token_still_arriving() -> None:
    # Already at a boundary: before a space, after one, or at either end.
    assert _cut("ab cd", 2) == 2
    assert _cut("ab cd", 3) == 3
    assert _cut("abc", 3) == 3
    assert _cut("abc", 0) == 0
    # Inside a word: back to where the word starts, whatever whitespace ended the last one.
    assert _cut("ab cd", 4) == 3
    assert _cut("ab\tcd", 4) == 3
    assert _cut("ab\ncd", 4) == 3
    assert _cut("ab\rcd", 4) == 3
    # A run exactly as long as the limit is still held whole; a longer one is cut.
    assert _cut("aa bbbbb", 5) == 3
    assert _cut("a " + "b" * 10, 6) == 6
    # A run reaching back into released text holds the cut at what was released.
    assert _cut("bbbbb", 2) == 0
    assert _cut("b" * 10, 4) == 4
    assert _cut("zz bbbbb", 5, offset=3) == 3
    assert _cut("zz bbbbbbb", 5, offset=3) == 5
