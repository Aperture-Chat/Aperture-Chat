"""One pooled HTTP client for calls to model providers and search APIs.

Opening a client per call paid a new TCP and TLS handshake on every chat
turn. Calls share this client instead, so connections to a provider are
reused. Nothing else is shared:

- it holds no default headers: every call passes its own credentials;
- it keeps no cookies: a cookie one call receives is never sent on another,
  whoever made it;
- every call passes its own timeout, exactly as it set on its own client;
- it follows no redirects unless a call asks for that request alone.

A caller (a test) that supplies its own transport gets a client of its own,
closed when the call ends, as before. Public-web fetching, with its redirect
guard, keeps its own clients (see ``app.core.web_fetch``).
"""

from __future__ import annotations

import threading
from collections.abc import Iterator
from contextlib import contextmanager
from http.cookiejar import CookieJar, DefaultCookiePolicy

import httpx

# httpx's own defaults, with idle connections kept a little longer and a few
# more of them, so a burst of turns (a review grid) reuses them.
_LIMITS = httpx.Limits(max_connections=100, max_keepalive_connections=40, keepalive_expiry=30.0)


class _NoCookies(DefaultCookiePolicy):
    def set_ok(self, cookie, request) -> bool:  # type: ignore[no-untyped-def]
        return False

    def return_ok(self, cookie, request) -> bool:  # type: ignore[no-untyped-def]
        return False


_lock = threading.Lock()
_shared: httpx.Client | None = None


def shared_client() -> httpx.Client:
    """The process's pooled client, opened on first use (and again after close)."""
    global _shared
    with _lock:
        if _shared is None or _shared.is_closed:
            _shared = httpx.Client(limits=_LIMITS, cookies=CookieJar(policy=_NoCookies()))
        return _shared


@contextmanager
def outbound_client(transport: httpx.BaseTransport | None) -> Iterator[httpx.Client]:
    """The client for one call: the shared pool, or a client of its own for a
    caller-supplied transport. Pass ``timeout`` and ``headers`` per request."""
    if transport is None:
        yield shared_client()
        return
    with httpx.Client(transport=transport) as client:
        yield client


def close_shared_clients() -> None:
    """Close the pool (API shutdown). A later call opens a fresh one."""
    global _shared
    with _lock:
        client, _shared = _shared, None
    if client is not None:
        client.close()
