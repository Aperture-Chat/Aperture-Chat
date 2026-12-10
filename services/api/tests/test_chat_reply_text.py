"""The streaming reply's text keeps every delta, in order, and joins lazily."""

from __future__ import annotations

from app.routes.chat import _ReplyText


def test_the_reply_text_is_every_delta_in_order() -> None:
    reply = _ReplyText()
    assert not reply and reply.text == ""
    reply.append("")
    assert not reply
    for delta in ("Hel", "lo", "", " world", "\n"):
        reply.append(delta)
    assert reply and reply.text == "Hello world\n"
    assert reply.text.endswith(("\n", " "))
    reply.append("More")
    assert reply.text == "Hello world\nMore" and len(reply.text) == 16


def test_appending_a_long_reply_stays_linear() -> None:
    reply = _ReplyText()
    for _ in range(50_000):
        reply.append("abcd")
    assert len(reply._parts) == 50_000
    assert reply.text == "abcd" * 50_000
    # Read once, the parts are kept joined.
    assert len(reply._parts) == 1
