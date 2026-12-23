"""Keeps the tests on this computer.

A developer's shell often holds real provider keys. Without this, a test that
finds a usable model would call it for real: slow, billed, and a different
answer each time.
"""

from __future__ import annotations

import ipaddress
import os
import socket
from collections.abc import Iterator

import pytest

# Read by the application, or by a library it uses, when nothing else is set.
for _name in list(os.environ):
    if _name.endswith(("_API_KEY", "_API_BASE", "_BASE_URL", "_AUTH_TOKEN")):
        del os.environ[_name]
os.environ["PYTHON_DOTENV_DISABLED"] = "1"

_connect = socket.socket.connect
_connect_ex = socket.socket.connect_ex
_attempts: list[str] = []


def _leaves_this_computer(sock: socket.socket, address: object) -> bool:
    if sock.family not in (socket.AF_INET, socket.AF_INET6) or not isinstance(address, tuple):
        return False
    host = str(address[0]).partition("%")[0]
    try:
        return not (ipaddress.ip_address(host).is_loopback or ipaddress.ip_address(host).is_unspecified)
    except ValueError:
        return host != "localhost"


def _refuse(address: object) -> ConnectionRefusedError:
    _attempts.append(str(address))
    return ConnectionRefusedError(f"Tests may not connect to {address}.")


def _local_connect(self: socket.socket, address: object) -> None:
    if _leaves_this_computer(self, address):
        raise _refuse(address)
    _connect(self, address)  # type: ignore[arg-type]


def _local_connect_ex(self: socket.socket, address: object) -> int:
    if _leaves_this_computer(self, address):
        raise _refuse(address)
    return _connect_ex(self, address)  # type: ignore[arg-type]


socket.socket.connect = _local_connect  # type: ignore[method-assign]
socket.socket.connect_ex = _local_connect_ex  # type: ignore[method-assign]


@pytest.fixture(autouse=True)
def no_outside_connections(request: pytest.FixtureRequest) -> Iterator[None]:
    _attempts.clear()
    yield
    if _attempts and (log := os.environ.get("QA_NETWORK_LOG")):
        with open(log, "a", encoding="utf-8") as handle:
            handle.write(f"{request.node.nodeid}\t{sorted(set(_attempts))}\n")
