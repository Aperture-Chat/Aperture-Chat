from __future__ import annotations

import httpx
import pytest

from app.core.web_fetch import WebFetchError, fetch_web_resource, fetch_web_source


def test_fetch_web_source_extracts_html_with_bounded_metadata() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["user-agent"] == "TestFetcher/1.0"
        return httpx.Response(
            200,
            headers={"content-type": "text/html; charset=utf-8"},
            content=b"<html><body><h1>Closing checklist</h1><p>Approval required.</p></body></html>",
            request=request,
        )

    result = fetch_web_source(
        "https://example.test/diligence/checklist",
        user_agent="TestFetcher/1.0",
        transport=httpx.MockTransport(handler),
    )

    assert result.filename == "checklist.html"
    assert result.content_type == "text/html"
    assert "Closing checklist" in result.text
    assert "Approval required" in result.text
    assert result.byte_count > 0


@pytest.mark.parametrize(
    ("headers", "content"),
    [
        ({"content-length": "101", "content-type": "text/plain"}, b"small"),
        ({"content-type": "text/plain"}, b"x" * 101),
    ],
)
def test_fetch_web_source_rejects_declared_or_streamed_oversize_responses(
    headers: dict[str, str],
    content: bytes,
) -> None:
    transport = httpx.MockTransport(
        lambda request: httpx.Response(200, headers=headers, content=content, request=request)
    )

    with pytest.raises(WebFetchError) as exc_info:
        fetch_web_source(
            "https://example.test/large.txt",
            max_bytes=100,
            transport=transport,
        )

    assert exc_info.value.status_code == 413
    assert "100-byte fetch limit" in exc_info.value.detail


def test_fetch_web_source_blocks_metadata_addresses_before_request() -> None:
    called = False

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal called
        called = True
        return httpx.Response(200, content=b"should not run", request=request)

    with pytest.raises(WebFetchError) as exc_info:
        fetch_web_source(
            "http://169.254.169.254/latest/meta-data",
            transport=httpx.MockTransport(handler),
        )

    assert exc_info.value.status_code == 400
    assert "not permitted" in exc_info.value.detail
    assert called is False


def test_fetch_web_source_revalidates_redirects() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "example.test":
            return httpx.Response(
                302,
                headers={"location": "http://169.254.169.254/latest/meta-data"},
                request=request,
            )
        return httpx.Response(200, content=b"should not run", request=request)

    with pytest.raises(WebFetchError) as exc_info:
        fetch_web_source(
            "https://example.test/redirect",
            transport=httpx.MockTransport(handler),
        )

    assert exc_info.value.status_code == 400
    assert "redirected" in exc_info.value.detail


def test_fetch_web_source_failure_does_not_echo_query_credentials() -> None:
    transport = httpx.MockTransport(
        lambda request: httpx.Response(500, content=b"failure", request=request)
    )

    with pytest.raises(WebFetchError) as exc_info:
        fetch_web_source(
            "https://example.test/report?token=do-not-echo",
            transport=transport,
        )

    assert exc_info.value.status_code == 502
    assert "do-not-echo" not in exc_info.value.detail


def test_fetch_web_source_exposes_html_title_description_links_and_search_form() -> None:
    page = (
        b"<html><head><title>Synthetic Registry</title>"
        b"<meta name='description' content='Public test records.'>"
        b"<meta property='og:site_name' content='Registry Example'></head>"
        b"<body><nav><a href='/datasets'>Datasets</a></nav>"
        b"<form action='/search'><input type='search' name='q'></form>"
        b"<main><p>Welcome</p></main></body></html>"
    )
    transport = httpx.MockTransport(
        lambda request: httpx.Response(
            200, headers={"content-type": "text/html"}, content=page, request=request
        )
    )

    result = fetch_web_source("https://registry.example.test/", transport=transport)

    assert result.title == "Synthetic Registry"
    assert result.description == "Public test records."
    assert result.site_name == "Registry Example"
    assert [(link.url, link.text) for link in result.links] == [
        ("https://registry.example.test/datasets", "Datasets")
    ]
    assert result.search_form is not None
    assert result.search_form.url_for("rare") == "https://registry.example.test/search?q=rare"
    assert result.text.startswith("Synthetic Registry")


def test_fetch_web_source_leaves_page_fields_empty_for_non_html() -> None:
    transport = httpx.MockTransport(
        lambda request: httpx.Response(
            200, headers={"content-type": "text/plain"}, content=b"See https://x.test", request=request
        )
    )

    result = fetch_web_source("https://example.test/notes.txt", transport=transport)

    assert (result.title, result.description, result.links, result.search_form) == ("", "", (), None)


def test_fetch_web_resource_returns_error_statuses_without_raising() -> None:
    transport = httpx.MockTransport(
        lambda request: httpx.Response(404, content=b"missing", request=request)
    )

    resource = fetch_web_resource("https://example.test/robots.txt", transport=transport)

    assert resource.status_code == 404
    assert resource.content == b"missing"


def test_fetch_web_resource_keeps_the_egress_guard_and_byte_limit() -> None:
    redirect = httpx.MockTransport(
        lambda request: httpx.Response(
            302, headers={"location": "http://169.254.169.254/latest"}, request=request
        )
        if request.url.host == "example.test"
        else httpx.Response(200, content=b"secret", request=request)
    )
    with pytest.raises(WebFetchError) as blocked:
        fetch_web_resource("https://example.test/sitemap.xml", transport=redirect)
    assert blocked.value.status_code == 400

    large = httpx.MockTransport(lambda request: httpx.Response(200, content=b"x" * 50, request=request))
    with pytest.raises(WebFetchError) as too_large:
        fetch_web_resource("https://example.test/sitemap.xml", max_bytes=10, transport=large)
    assert too_large.value.status_code == 413


def _legacy_html_fetch(content: bytes, final_url: str, max_chars: int):
    """What fetch_web_source derived from an HTML page when it parsed it twice."""
    from app.core.html_extract import parse_html
    from app.core.knowledge_ingestion import decode_text, extract_text

    text = extract_text("page.html", content, mime_type="text/html", max_chars=max(1, max_chars))
    page = parse_html(decode_text(content), base_url=final_url)
    return text, page.title, page.description, page.site_name, page.links, page.search_form


@pytest.mark.parametrize(
    ("content", "max_chars"),
    [
        (
            b"<html><head><title>Rules</title><meta name='description' content='About'></head>"
            b"<body><h1>Rules</h1><p>One.</p><a href='/next'>Next</a><p>Two \xc3\xa9.</p></body></html>",
            500_000,
        ),
        # Bytes cut by the extraction limit, through a two-byte character.
        (b"<p>" + "é".encode() * 40 + b"</p><a href='/x'>x</a>", 3),
        (b"<p>" + b"word " * 50 + b"</p>", 20),
        # Exactly at the extraction byte limit.
        (b"<p>abcdefghijklmnopqrstuvwxyz0123</p>"[: 7 * 4 + 4], 7),
        (b"<title>T</title><p>" + b"x" * 64 + b"</p>", 1),
    ],
)
def test_an_html_page_is_parsed_once_and_reads_as_it_did_when_parsed_twice(
    monkeypatch: pytest.MonkeyPatch, content: bytes, max_chars: int
) -> None:
    from app.core import html_extract, knowledge_ingestion, web_fetch

    expected = _legacy_html_fetch(content, "https://example.test/rules/page", max_chars)
    parses: list[str] = []

    def counting(html: str, *, base_url: str | None = None):
        parses.append(html)
        return html_extract.parse_html(html, base_url=base_url)

    monkeypatch.setattr(web_fetch, "parse_html", counting)
    monkeypatch.setattr(knowledge_ingestion, "parse_html", counting)

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, headers={"content-type": "text/html"}, content=content, request=request)

    if expected[0] is None:
        with pytest.raises(WebFetchError):
            fetch_web_source(
                "https://example.test/rules/page", max_chars=max_chars, transport=httpx.MockTransport(handler)
            )
        return
    result = fetch_web_source(
        "https://example.test/rules/page", max_chars=max_chars, transport=httpx.MockTransport(handler)
    )
    assert (result.text, result.title, result.description, result.site_name, result.links, result.search_form) == (
        expected
    )
    within_limit = len(content) <= max(1, max_chars) * 4 + 4
    assert len(parses) == (1 if within_limit else 2)
