"""Every /api/auth response is non-cacheable; nothing else is touched.

Pins the header contract of the auth no-store middleware on the real app and
on an isolated app with the edge cases (an existing Cache-Control value,
repeated headers, streamed bodies, errors). Synthetic data only.
"""

from __future__ import annotations

from collections.abc import Iterator

from fastapi import FastAPI, HTTPException
from fastapi.responses import PlainTextResponse, StreamingResponse
from fastapi.testclient import TestClient

import app.main as main

client = TestClient(main.app)


def test_real_app_marks_auth_responses_no_store() -> None:
    options = client.get("/api/auth/options")
    missing = client.get("/api/auth/does-not-exist")
    unauthenticated = client.get("/api/auth/mfa/status")

    assert options.status_code == 200
    assert missing.status_code == 404
    assert unauthenticated.status_code in {401, 403}
    for response in (options, missing, unauthenticated):
        assert response.headers["cache-control"] == "no-store"


def test_real_app_leaves_other_paths_alone() -> None:
    response = client.get("/api/time")

    assert response.status_code == 200
    assert "no-store" not in response.headers.get("cache-control", "")


def _isolated() -> TestClient:
    app = FastAPI()

    @app.get("/api/auth/private")
    def private() -> PlainTextResponse:
        return PlainTextResponse("ok", headers={"Cache-Control": "private"})

    @app.get("/api/auth/already")
    def already() -> PlainTextResponse:
        return PlainTextResponse("ok", headers={"Cache-Control": "No-Store, max-age=0"})

    @app.get("/api/auth/twice")
    def twice() -> PlainTextResponse:
        response = PlainTextResponse("ok")
        response.raw_headers.append((b"cache-control", b"private"))
        response.raw_headers.append((b"cache-control", b"max-age=5"))
        return response

    @app.get("/api/auth/stream")
    def stream() -> StreamingResponse:
        def body() -> Iterator[bytes]:
            yield b"one,"
            yield b"two"

        return StreamingResponse(body(), media_type="text/plain")

    @app.get("/api/auth/forbidden")
    def forbidden() -> None:
        raise HTTPException(status_code=403, detail="No.")

    @app.get("/api/authority")
    def authority() -> PlainTextResponse:
        return PlainTextResponse("ok", headers={"Cache-Control": "max-age=60"})

    @app.get("/api/other")
    def other() -> PlainTextResponse:
        return PlainTextResponse("ok", headers={"Cache-Control": "max-age=60"})

    main.install_auth_no_store(app)
    return TestClient(app)


def test_existing_values_are_kept_and_no_store_appended() -> None:
    isolated = _isolated()

    assert isolated.get("/api/auth/private").headers["cache-control"] == "private, no-store"
    assert isolated.get("/api/auth/already").headers["cache-control"] == "No-Store, max-age=0"
    twice = isolated.get("/api/auth/twice")
    assert twice.headers.get_list("cache-control") == ["private, no-store"]


def test_streams_and_errors_are_covered_and_other_paths_are_not() -> None:
    isolated = _isolated()

    streamed = isolated.get("/api/auth/stream")
    assert streamed.text == "one,two"
    assert streamed.headers["cache-control"] == "no-store"
    forbidden = isolated.get("/api/auth/forbidden")
    assert forbidden.status_code == 403
    assert forbidden.headers["cache-control"] == "no-store"
    # A prefix match, exactly like the path check it replaced.
    assert isolated.get("/api/authority").headers["cache-control"] == "max-age=60, no-store"
    assert isolated.get("/api/other").headers["cache-control"] == "max-age=60"


def test_no_store_runs_without_base_http_middleware() -> None:
    from starlette.middleware.base import BaseHTTPMiddleware

    classes = [middleware.cls for middleware in main.app.user_middleware]
    assert main.AuthNoStoreMiddleware in classes
    assert BaseHTTPMiddleware not in classes
