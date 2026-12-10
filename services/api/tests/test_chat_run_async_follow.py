"""Following a chat run on the event loop.

A follower used to be a sync generator, so every open stream held one of the
server's worker threads (AnyIO allows 40) for as long as the run was quiet. The
async follower gives the same frames, keep-alives, snapshot, and ending as the
sync one, and holds no thread while it waits.
"""

from __future__ import annotations

import asyncio
import json
import threading
import time
from collections.abc import Iterator

import httpx
import pytest
import uvicorn

from app.core.chat_runs import KEEPALIVE_FRAME, ChatRun, ChatRunRegistry, get_chat_run_registry
from app.main import app
from app.repositories.deps import get_store


def _frames() -> list[str]:
    return [
        json.dumps({"privacy": {"concealed_prompt": "Hi ⟦EMAIL⟧"}}),
        json.dumps({"activity": {"kind": "search", "label": "Searching"}}),
        json.dumps({"delta": "Hello"}),
        json.dumps({"questions": {"intro": "Which?", "questions": []}}),
        json.dumps({"delta": " world"}),
        json.dumps({"done": True, "usage": {"total_tokens": 3}}),
        "[DONE]",
    ]


def _finished_run(frames: list[str]) -> ChatRun:
    run = ChatRun("run-a", owner_id="user-jane", thread_id="thread-1", base_text="Earlier text")
    for data in frames:
        run.append(data)
    run.finish(1.0)
    return run


async def _collect(registry: ChatRunRegistry, run: ChatRun, **options) -> list[str]:
    return [frame async for frame in registry.afollow(run, **options)]


@pytest.mark.parametrize("snapshot", [False, True])
@pytest.mark.parametrize("after", [0, 1, 3, 6, 7, 9])
def test_async_and_sync_followers_of_a_finished_run_yield_the_same_frames(after: int, snapshot: bool) -> None:
    registry = ChatRunRegistry(keepalive_seconds=0.05)
    run = _finished_run(_frames())
    sync_frames = list(registry.follow(run, after=after, snapshot=snapshot))
    async_frames = asyncio.run(_collect(registry, run, after=after, snapshot=snapshot))
    assert async_frames == sync_frames
    assert KEEPALIVE_FRAME not in async_frames


@pytest.mark.parametrize("frames", [[], [json.dumps({"delta": "a"})], [json.dumps({"error": "x"}), "[DONE]"]])
def test_async_and_sync_snapshots_agree_however_far_the_run_got(frames: list[str]) -> None:
    registry = ChatRunRegistry(keepalive_seconds=0.05)
    run = _finished_run(frames)
    assert asyncio.run(_collect(registry, run, snapshot=True)) == list(registry.follow(run, snapshot=True))


def _gated_run(registry: ChatRunRegistry, gate: threading.Event, run_id: str = "run-live") -> ChatRun:
    def generate() -> Iterator[str]:
        yield f"data: {json.dumps({'delta': 'Before'})}\n\n"
        gate.wait(60)
        for data in _frames()[1:]:
            yield f"data: {data}\n\n"

    run, _started = registry.start(
        run_id, owner_id="user-jane", thread_id="thread-1", base_text="", frames=generate, on_finish=lambda _run: None
    )
    return run


def test_a_live_run_reaches_async_and_sync_followers_frame_for_frame() -> None:
    registry = ChatRunRegistry(keepalive_seconds=5)
    gate = threading.Event()
    run = _gated_run(registry, gate)
    sync_frames: list[str] = []
    follower = threading.Thread(target=lambda: sync_frames.extend(registry.follow(run)))
    follower.start()

    async def follow_then_open_the_gate() -> list[str]:
        received: list[str] = []
        async for frame in registry.afollow(run):
            received.append(frame)
            if len(received) == 1:
                # The async follower is waiting on the loop when the run goes on.
                asyncio.get_running_loop().call_later(0.05, gate.set)
        return received

    async_frames = asyncio.run(follow_then_open_the_gate())
    follower.join(5)
    assert async_frames == sync_frames
    assert len(async_frames) == 7 and KEEPALIVE_FRAME not in async_frames


def test_a_quiet_run_keeps_an_async_follower_alive_then_delivers_and_ends() -> None:
    registry = ChatRunRegistry(keepalive_seconds=0.02)
    gate = threading.Event()
    run = _gated_run(registry, gate)

    async def follow() -> list[str]:
        received: list[str] = []
        async for frame in registry.afollow(run):
            received.append(frame)
            if received.count(KEEPALIVE_FRAME) == 3:
                gate.set()
        return received

    received = asyncio.run(follow())
    content = [frame for frame in received if frame != KEEPALIVE_FRAME]
    assert received.count(KEEPALIVE_FRAME) >= 3
    assert content == list(registry.follow(run))


def test_a_quiet_async_follower_waits_the_whole_keepalive_interval_before_a_keepalive() -> None:
    registry = ChatRunRegistry(keepalive_seconds=0.4)
    gate = threading.Event()
    run = _gated_run(registry, gate)

    async def first_keepalive_after() -> float:
        started = time.monotonic()
        async for frame in registry.afollow(run):
            if frame == KEEPALIVE_FRAME:
                waited = time.monotonic() - started
                gate.set()
                return waited
        raise AssertionError("the run ended without a keep-alive")

    waited = asyncio.run(first_keepalive_after())
    run.wait(5)
    assert waited >= 0.35


def test_an_async_follower_that_leaves_stops_only_its_own_watching() -> None:
    registry = ChatRunRegistry(keepalive_seconds=5)
    gate = threading.Event()
    run = _gated_run(registry, gate)

    async def leave_after_the_first_frame() -> None:
        stream = registry.afollow(run)
        assert "Before" in await anext(stream)
        assert len(run._waiters) == 1
        await stream.aclose()

    asyncio.run(leave_after_the_first_frame())
    assert run._waiters == set()
    gate.set()
    assert run.wait(5)
    assert not run.cancel_requested
    assert '"done": true' in run.recorded()[-2]


def test_a_reattached_follower_gets_the_same_snapshot_from_the_incremental_reading() -> None:
    registry = ChatRunRegistry(keepalive_seconds=0.05)
    frames = _frames()
    run = _finished_run(frames)
    snapshot = json.loads(next(registry.follow(run, snapshot=True)).split("data: ", 1)[1])["snapshot"]
    assert snapshot == {
        "base": "Earlier text",
        "text": "Hello world",
        "activities": [{"kind": "search", "label": "Searching"}],
        "concealed_prompt": "Hi ⟦EMAIL⟧",
        "questions": {"intro": "Which?", "questions": []},
    }
    transcript = run.transcript()
    assert transcript.text == "Hello world" and transcript.done == {"done": True, "usage": {"total_tokens": 3}}
    # A reader that changes what it got never changes the run.
    transcript.done["usage"]["total_tokens"] = 99
    assert run.transcript().done == {"done": True, "usage": {"total_tokens": 3}}


def test_a_frame_that_is_not_json_still_fails_readers_as_it_always_did() -> None:
    run = ChatRun("run-bad", owner_id="user-jane", thread_id="thread-1", base_text="")
    run.append(json.dumps({"delta": "a"}))
    run.append("not json")
    with pytest.raises(json.JSONDecodeError):
        run.has_ending()
    with pytest.raises(json.JSONDecodeError):
        run.transcript()
    ended = ChatRun("run-ended", owner_id="user-jane", thread_id="thread-1", base_text="")
    for data in (json.dumps({"delta": "a"}), "[DONE]", "not json"):
        ended.append(data)
    # The ending comes first, so the broken frame after it is never read.
    assert ended.has_ending()
    assert ended.body()[0] == 1 and ended.body()[1].text == "a"


@pytest.fixture
def live_server() -> Iterator[tuple[str, ChatRunRegistry]]:
    get_store.cache_clear()
    # Built before the crowd arrives, so the test measures following, not setup.
    get_store()
    registry = ChatRunRegistry(keepalive_seconds=60)
    app.dependency_overrides[get_chat_run_registry] = lambda: registry
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=0, lifespan="off", log_level="warning"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    deadline = time.monotonic() + 10
    while not server.started and time.monotonic() < deadline:
        time.sleep(0.01)
    port = server.servers[0].sockets[0].getsockname()[1]
    try:
        yield f"http://127.0.0.1:{port}", registry
    finally:
        server.should_exit = True
        thread.join(10)
        app.dependency_overrides.pop(get_chat_run_registry, None)
        get_store.cache_clear()


def test_more_open_followers_than_worker_threads_never_starve_a_plain_request(live_server) -> None:
    base_url, registry = live_server
    gate = threading.Event()
    run = _gated_run(registry, gate, run_id="run-crowd")
    followers = 48  # More than AnyIO's 40 worker threads.
    # With a thread held per follower, the 41st never even gets its snapshot.
    opened = threading.Barrier(followers + 1, timeout=15)
    received: list[list[str]] = [[] for _ in range(followers)]

    def follow(index: int) -> None:
        with httpx.Client(base_url=base_url, timeout=30) as client:
            with client.stream(
                "GET", f"/api/chat/runs/{run.id}/events", headers={"x-aperture-user": "user-jane"}
            ) as response:
                assert response.status_code == 200
                lines = response.iter_lines()
                received[index].append(next(lines))  # The snapshot of "Before".
                opened.wait()
                received[index].extend(lines)

    threads = [threading.Thread(target=follow, args=(index,), daemon=True) for index in range(followers)]
    for thread in threads:
        thread.start()
    try:
        opened.wait()
    finally:
        # Never leave the run (and a server thread) waiting on a failed test.
        threading.Timer(1, gate.set).start()
    assert not gate.is_set()
    started = time.monotonic()
    health = httpx.get(f"{base_url}/health", timeout=10)
    elapsed = time.monotonic() - started
    assert health.status_code == 200 and elapsed < 2, elapsed
    gate.set()
    for thread in threads:
        thread.join(15)
    assert all(not thread.is_alive() for thread in threads)
    for lines in received:
        text = "\n".join(lines)
        assert '"snapshot"' in text and '"done": true' in text and "[DONE]" in text
