"""Outbound provider calls reuse connections without sharing anything else.

Each provider call used to open its own client, so every chat turn paid a new
TCP and TLS handshake. Calls now share one pooled client: connections are
reused, while credentials, cookies, and timeouts stay per request, a stream a
reader stops early gives its connection back, and a test's transport still
gets a client of its own.
"""

from __future__ import annotations

import json
import threading
import time
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpx
import pytest

from app.core import http_pool
from app.core.model_gateway import ModelGatewayClient, ModelGatewayRoute
from app.core.openrouter import OpenRouterClient


class _Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self) -> None:
        super().__init__(("127.0.0.1", 0), _Handler)
        self.connections = 0
        self.pause_after_first = False
        self.requests: list[dict[str, str]] = []
        self.lock = threading.Lock()

    def handle_error(self, request, client_address) -> None:
        # A reader that stops a stream early resets the connection; that is the point.
        return


class _Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server: _Server

    def setup(self) -> None:
        super().setup()
        with self.server.lock:
            self.server.connections += 1

    def log_message(self, *_args) -> None:
        return

    def do_POST(self) -> None:
        length = int(self.headers.get("content-length") or 0)
        body = json.loads(self.rfile.read(length) or b"{}")
        with self.server.lock:
            self.server.requests.append({name.lower(): value for name, value in self.headers.items()})
        if body.get("stream"):
            chunks = [
                f"data: {json.dumps({'choices': [{'delta': {'content': word}}]})}\n\n".encode()
                for word in ("Hello", " there", " friend")
            ]
            self.send_response(200)
            self.send_header("content-type", "text/event-stream")
            self.send_header("transfer-encoding", "chunked")
            self.send_header("set-cookie", "affinity=tenant-a; Path=/")
            self.end_headers()
            for index, chunk in enumerate([*chunks, b"data: [DONE]\n\n"]):
                self.wfile.write(f"{len(chunk):x}\r\n".encode() + chunk + b"\r\n")
                self.wfile.flush()
                if index == 0 and self.server.pause_after_first:
                    # Still "generating" when a reader stops.
                    time.sleep(0.3)
            self.wfile.write(b"0\r\n\r\n")
            return
        payload = json.dumps(
            {"choices": [{"message": {"role": "assistant", "content": "Hi"}, "finish_reason": "stop"}]}
        ).encode()
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(payload)))
        self.send_header("set-cookie", "affinity=tenant-a; Path=/")
        self.end_headers()
        self.wfile.write(payload)


@pytest.fixture
def server() -> Iterator[_Server]:
    http_pool.close_shared_clients()
    instance = _Server()
    thread = threading.Thread(target=instance.serve_forever, daemon=True)
    thread.start()
    try:
        yield instance
    finally:
        instance.shutdown()
        instance.server_close()
        http_pool.close_shared_clients()


def _route(server: _Server, secret: str = "secret-a") -> ModelGatewayRoute:
    host, port = server.server_address[:2]
    return ModelGatewayRoute(
        provider_id="provider-local",
        provider_name="Local Provider",
        provider_kind="openai-compatible",
        auth_type="bearer",
        upstream_model="local/model",
        base_url=f"http://{host}:{port}/v1",
        configured=True,
        status_message="Configured",
        secret_value=secret,
    )


def _messages() -> list[dict[str, str]]:
    return [{"role": "user", "content": "Hi"}]


def test_gateway_calls_reuse_one_connection_and_carry_only_their_own_credentials(server: _Server) -> None:
    gateway = ModelGatewayClient()
    for secret in ("secret-a", "secret-b", "secret-c"):
        gateway.complete(route=_route(server, secret), messages=_messages())
    assert server.connections == 1
    # A stream that stops at its [DONE] line closes its connection, as before.
    assert "".join(gateway.stream(route=_route(server, "secret-d"), messages=_messages())) == "Hello there friend"
    assert [request["authorization"] for request in server.requests] == [
        "Bearer secret-a",
        "Bearer secret-b",
        "Bearer secret-c",
        "Bearer secret-d",
    ]
    # A cookie one provider set is never sent with a later call.
    assert all("cookie" not in request for request in server.requests)
    shared = http_pool.shared_client()
    assert "authorization" not in shared.headers and "x-api-key" not in shared.headers
    assert not list(shared.cookies.jar)


def test_a_stream_the_reader_stops_early_tears_its_upstream_connection_down(server: _Server) -> None:
    server.pause_after_first = True
    gateway = ModelGatewayClient()
    stream = gateway.stream(route=_route(server), messages=_messages())
    assert next(stream) == "Hello"
    stream.close()
    pool = http_pool.shared_client()._transport._pool  # type: ignore[attr-defined]
    # Nothing is left checked out, and the half-read connection is not kept.
    assert pool.connections == []
    server.pause_after_first = False
    assert "".join(gateway.stream(route=_route(server), messages=_messages())) == "Hello there friend"
    assert server.connections == 2


def test_openrouter_calls_share_the_pool_too(server: _Server) -> None:
    host, port = server.server_address[:2]
    openrouter = OpenRouterClient(
        api_key="or-key", base_url=f"http://{host}:{port}/api/v1", app_title="Aperture", app_referer=""
    )
    openrouter.complete(model="m", messages=_messages())
    openrouter.complete(model="m", messages=_messages())
    assert "".join(openrouter.stream(model="m", messages=_messages())) == "Hello there friend"
    assert server.connections == 1
    assert [request["authorization"] for request in server.requests] == ["Bearer or-key"] * 3


def test_each_request_keeps_the_timeouts_it_had_with_a_client_of_its_own() -> None:
    seen: list[dict[str, float | None]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.extensions["timeout"])
        if b'"stream": true' in request.content or b'"stream":true' in request.content:
            return httpx.Response(200, content=b"data: [DONE]\n\n", headers={"content-type": "text/event-stream"})
        return httpx.Response(200, json={"choices": [{"message": {"content": "ok"}, "finish_reason": "stop"}]})

    gateway = ModelGatewayClient(timeout=7.0, transport=httpx.MockTransport(handler))
    route = ModelGatewayRoute(
        provider_id="p",
        provider_name="P",
        provider_kind="openai-compatible",
        auth_type="bearer",
        upstream_model="m",
        base_url="https://provider.invalid/v1",
        configured=True,
        status_message="Configured",
        secret_value="s",
    )
    list(gateway.stream(route=route, messages=_messages()))
    gateway.complete(route=route, messages=_messages())
    assert seen[0] == {"connect": 7.0, "read": None, "write": 7.0, "pool": 7.0}
    assert seen[1]["connect"] == 7.0 and seen[1]["read"] is not None and seen[1]["read"] >= 7.0


def test_a_caller_transport_gets_a_client_of_its_own_that_is_closed_after() -> None:
    transport = httpx.MockTransport(lambda request: httpx.Response(200, json={}))
    with http_pool.outbound_client(transport) as client:
        assert client is not http_pool.shared_client()
        client.get("https://example.invalid/", timeout=1.0)
    assert client.is_closed
    with http_pool.outbound_client(None) as shared:
        assert shared is http_pool.shared_client()
    assert not shared.is_closed


def test_closing_the_shared_client_lets_a_later_call_open_a_fresh_one() -> None:
    first = http_pool.shared_client()
    http_pool.close_shared_clients()
    assert first.is_closed
    second = http_pool.shared_client()
    assert second is not first and not second.is_closed
    http_pool.close_shared_clients()
