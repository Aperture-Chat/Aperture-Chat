"""Lay out a draft's print surface as PDF pages in headless Chromium.

The browser sends the same print surface its own Print uses, with the page's
stylesheet text, so the PDF has the pages the user sees when printing. The
renderer is locked down because that markup is user content: JavaScript is
off, the context is offline, every request is answered inside the process
(the bundled font files from memory, everything else refused) so nothing
leaves it, and a Content-Security-Policy allows only inline styles, data: or
this export's own pictures, and data: or bundled fonts.

Pictures arrive embedded as data URLs. Before printing, each picture
element's PNG, JPEG, GIF, or WebP data is swapped for an address at
PICTURE_ORIGIN that only this export's browser context answers, from memory,
with the same bytes: Chromium then reads a picture as a file instead of
tokenizing megabytes of base64 inside the HTML, which on a small server was
most of an illustrated export's time. The pictures are found by reading the
markup as a browser does, and nothing else in it changes.

The app's typefaces are bundled as static TrueType files (app/static/
pdf-fonts, SIL OFL 1.1). Chromium embeds a static face as a proper TrueType
subset; the variable web fonts the page itself loads would be written as
Type 3 outlines. The document names each face by its address at FONT_ORIGIN,
a reserved name that never resolves, and Chromium asks only for the faces its
text uses. Inlining all fifteen as base64 made every export parse 3.6 MB of
font text first, most of the time a short document spent in the renderer.

Chromium's PDF is streamed to disk in chunks over the DevTools protocol.
Playwright's page.pdf() returns the whole file as one message, which peaked
at 5.5 GB of API memory for a 6,700-page document.
"""

from __future__ import annotations

import asyncio
import base64
import html
import logging
import os
import re
import signal
from collections.abc import Awaitable, Callable
from contextlib import suppress
from dataclasses import dataclass, field
from functools import lru_cache, partial
from html.parser import HTMLParser, attrfind_tolerant, tagfind_tolerant
from pathlib import Path
from typing import Any

from app.models.draft_pdf_export import DraftPdfSource

logger = logging.getLogger("aperture.drafts.pdf")

FONT_DIR = Path(__file__).resolve().parents[1] / "static" / "pdf-fonts"

FONT_ORIGIN = "https://pdf-fonts.invalid"
PICTURE_ORIGIN = "https://pdf-pictures.invalid"
RENDER_CSP = (
    f"default-src 'none'; img-src data: {PICTURE_ORIGIN}; font-src data: {FONT_ORIGIN}; "
    "style-src 'unsafe-inline'"
)

CHROMIUM_ARGS = (
    # Docker's default /dev/shm is 64 MB; long documents need more.
    "--disable-dev-shm-usage",
    "--disable-gpu",
    "--disable-extensions",
    "--disable-background-networking",
    "--no-first-run",
)

PRINT_TO_PDF = {
    "preferCSSPageSize": True,
    "printBackground": True,
    "generateTaggedPDF": True,
    "generateDocumentOutline": True,
    "transferMode": "ReturnAsStream",
}

# A ligature glyph is written as one character (U+FB02 for "fl"), so search
# and e-discovery tools that read the text find "Ofﬂine", not "Offline". Word
# sets no ligatures by default either.
# The app's body asks for stylistic sets ("cv01", "ss01") that the web copies
# of its fonts leave out, so on screen they change no letter. The bundled
# static faces have them: Plus Jakarta Sans's ss01 draws a, m, n, u and more
# as shapes that read as Cyrillic. The PDF keeps the letters the screen shows.
PDF_TEXT_CSS = (
    "*,*::before,*::after{font-variant-ligatures:no-common-ligatures!important;"
    "font-feature-settings:normal!important}"
)

_STREAM_CHUNK_BYTES = 4 * 1024 * 1024
_HEADING = re.compile(r"<h([1-6])\b[^>]*>(.*?)</h\1\s*>", re.IGNORECASE | re.DOTALL)
_LINE_BREAK = re.compile(r"<br\b[^>]*>", re.IGNORECASE)
_TAG = re.compile(r"<[^>]+>")
_STYLE_END = re.compile(r"</(style)", re.IGNORECASE)


class PdfRenderError(RuntimeError):
    """The renderer could not produce a PDF; the message is safe to show."""


@dataclass(frozen=True, slots=True)
class BundledFace:
    family: str
    file: str
    weight: int
    style: str = "normal"


def _jakarta(name: str, weight: int, italic: bool) -> BundledFace:
    return BundledFace(
        "Plus Jakarta Sans",
        f"plus-jakarta-sans/PlusJakartaSans-{name}.ttf",
        weight,
        "italic" if italic else "normal",
    )


_JAKARTA_WEIGHTS = (("Regular", "Italic", 400), ("Medium", "MediumItalic", 500),
                    ("SemiBold", "SemiBoldItalic", 600), ("Bold", "BoldItalic", 700),
                    ("ExtraBold", "ExtraBoldItalic", 800))

BUNDLED_FACES: tuple[BundledFace, ...] = (
    *(face for upright, italic, weight in _JAKARTA_WEIGHTS
      for face in (_jakarta(upright, weight, False), _jakarta(italic, weight, True))),
    BundledFace("JetBrains Mono", "jetbrains-mono/JetBrainsMono-Regular.ttf", 400),
    BundledFace("JetBrains Mono", "jetbrains-mono/JetBrainsMono-Italic.ttf", 400, "italic"),
    BundledFace("JetBrains Mono", "jetbrains-mono/JetBrainsMono-Medium.ttf", 500),
    BundledFace("JetBrains Mono", "jetbrains-mono/JetBrainsMono-SemiBold.ttf", 600),
    BundledFace("JetBrains Mono", "jetbrains-mono/JetBrainsMono-Bold.ttf", 700),
)


@lru_cache(maxsize=1)
def bundled_font_css() -> str:
    """@font-face rules for the bundled faces, each named by its address."""
    return "\n".join(
        f'@font-face{{font-family:"{face.family}";font-style:{face.style};'
        f'font-weight:{face.weight};src:url({FONT_ORIGIN}/{face.file}) format("truetype");}}'
        for face in BUNDLED_FACES
    )


@lru_cache(maxsize=1)
def _bundled_font_files() -> dict[str, bytes]:
    return {f"{FONT_ORIGIN}/{face.file}": (FONT_DIR / face.file).read_bytes() for face in BUNDLED_FACES}


def bundled_font_file(url: str) -> bytes | None:
    """The bytes behind a bundled face's exact address; None for any other URL."""
    return _bundled_font_files().get(url)


def print_document_html(source: DraftPdfSource, font_css: str) -> str:
    """The standalone page the renderer prints. The bundled faces come after
    the page's own rules so they win for the families they declare."""
    css = _STYLE_END.sub(r"<\\/\1", f"{source.css}\n{font_css}\n{PDF_TEXT_CSS}")
    return (
        "<!doctype html>\n"
        f'<html lang="{html.escape(source.lang)}"><head><meta charset="utf-8">'
        f'<meta http-equiv="Content-Security-Policy" content="{RENDER_CSP}">'
        f"<title>{html.escape(source.title)}</title>"
        f"<style>{css}</style></head>"
        f'<body class="is-draft-printing">{source.body_html}</body></html>'
    )


def heading_texts(body_html: str) -> tuple[str, ...]:
    """The text of each h1-h6, in document order, as a reader sees it. The
    markup is the browser's own serialization, so headings never nest."""
    texts = []
    for match in _HEADING.finditer(body_html):
        inner = _TAG.sub("", _LINE_BREAK.sub(" ", match.group(2)))
        text = " ".join(html.unescape(inner).split())
        if text:
            texts.append(text)
    return tuple(texts)


Pictures = dict[str, tuple[bytes, str]]
"""This export's pictures: address -> (bytes, media type)."""

# Picture types answered from PICTURE_ORIGIN: raster formats a browser only
# ever shows as a picture. The page sends PNG and JPEG; anything else stays
# in the markup as a data: address.
PICTURE_TYPES = frozenset({"image/png", "image/jpeg", "image/gif", "image/webp"})
_DATA_URL = re.compile(r"data:([^;,]+)(?:;[^;,]*)*;base64,(.*)", re.IGNORECASE | re.DOTALL)
_ASCII_SPACE = re.compile(r"[\t\n\f\r ]+")
# Markup without both of these holds no picture as base64 data, so it is not read at all.
_PICTURE_TAG = re.compile("<img", re.IGNORECASE)
_BASE64 = re.compile("base64", re.IGNORECASE)


class _PictureSources(HTMLParser):
    """Where each picture element's src value is written in some markup,
    found by reading the markup as a browser reads it: what sits inside
    style, script, textarea, title, comments, and the like is text, never a
    tag. Positions are exact, so the rest of the markup is left as it is."""

    # Text-only elements, so every Python version this runs on reads them as
    # text (newer versions already do).
    CDATA_CONTENT_ELEMENTS = (
        "script", "style", "xmp", "iframe", "noembed", "noframes", "textarea", "title", "plaintext",
    )

    def __init__(self, markup: str) -> None:
        super().__init__(convert_charrefs=False)
        self.sources: list[tuple[int, int, str]] = []
        self._line_starts = [0, *(match.end() for match in re.finditer("\n", markup))]
        self._ended = False

    def handle_starttag(self, tag: str, _attrs: list[tuple[str, str | None]]) -> None:
        if tag == "plaintext":
            # Everything after <plaintext> is text, to the end of the markup.
            self._ended = True
        if tag != "img" or self._ended:
            return
        tag_text = self.get_starttag_text() or ""
        value = _src_value(tag_text)
        if value is not None:
            line, column = self.getpos()
            at = self._line_starts[line - 1] + column
            self.sources.append((at + value[0], at + value[1], tag_text[value[0]:value[1]]))


def _src_value(tag_text: str) -> tuple[int, int] | None:
    """Where the value of a start tag's first src attribute is, inside its
    quotes; None when the tag has no src with a value."""
    position = tagfind_tolerant.match(tag_text, 1).end()
    while (attribute := attrfind_tolerant.match(tag_text, position)) is not None and attribute.end() > position:
        if attribute.group(1).lower() == "src":
            return _unquoted(tag_text, *attribute.span(3)) if attribute.group(2) else None
        position = attribute.end()
    return None


def _unquoted(text: str, start: int, end: int) -> tuple[int, int]:
    quoted = end - start >= 2 and text[start] in "'\"" and text[end - 1] == text[start]
    return (start + 1, end - 1) if quoted else (start, end)


def _raster_picture(src: str) -> tuple[str, str] | None:
    """(media type, base64 text) of a src holding a raster picture as data."""
    match = _DATA_URL.fullmatch(html.unescape(src).strip())
    if match is None or match.group(1).strip().lower() not in PICTURE_TYPES:
        return None
    return match.group(1).strip().lower(), _ASCII_SPACE.sub("", match.group(2))


def _decoded(data: str) -> bytes | None:
    try:
        return base64.b64decode(data, validate=True)
    except ValueError:
        return None


def pictures_by_address(document_html: str) -> tuple[str, Pictures]:
    """`document_html` with each picture element's src that holds a raster
    picture as base64 data swapped for an address at PICTURE_ORIGIN, and the
    bytes behind each address. The same picture used twice shares one
    address. Everything else, a src that is not valid base64 included, is
    left byte for byte."""
    if _PICTURE_TAG.search(document_html) is None or _BASE64.search(document_html) is None:
        return document_html, {}
    finder = _PictureSources(document_html)
    finder.feed(document_html)
    finder.close()
    pictures: Pictures = {}
    addresses: dict[tuple[str, str], str | None] = {}
    parts: list[str] = []
    written = 0
    for start, end, src in finder.sources:
        address = _address_for(_raster_picture(src), addresses, pictures)
        if address is not None:
            parts += (document_html[written:start], address)
            written = end
    parts.append(document_html[written:])
    return "".join(parts), pictures


def _address_for(
    picture: tuple[str, str] | None, addresses: dict[tuple[str, str], str | None], pictures: Pictures
) -> str | None:
    if picture is None:
        return None
    if picture not in addresses:
        data = _decoded(picture[1])
        addresses[picture] = None if data is None else f"{PICTURE_ORIGIN}/{len(pictures)}"
        if data is not None:
            pictures[addresses[picture]] = (data, picture[0])
    return addresses[picture]


def _local_file(url: str, pictures: Pictures) -> tuple[bytes, str] | None:
    font = bundled_font_file(url)
    return (font, "font/ttf") if font is not None else pictures.get(url)


async def _refuse(route, pictures: Pictures) -> None:  # noqa: ANN001 - playwright Route
    """Nothing leaves the renderer. A navigation (a meta refresh or a frame
    in the markup), wherever it points, is answered locally with 204 No
    Content, which keeps the page where it is; aborting it would swap the
    document for an error page. A bundled face, or a picture of this export,
    is answered from memory, typed so the browser never reads it as anything
    else. Everything else is refused."""
    request = route.request
    if request.is_navigation_request():
        await route.fulfill(status=204)
        return
    local = _local_file(request.url, pictures) if request.method == "GET" else None
    if local is None:
        await route.abort("blockedbyclient")
        return
    await route.fulfill(
        status=200,
        body=local[0],
        content_type=local[1],
        headers={"Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff"},
    )


async def _stream_pdf(session, handle: str, destination: Path) -> None:  # noqa: ANN001
    with destination.open("wb") as output:
        while True:
            chunk = await session.send("IO.read", {"handle": handle, "size": _STREAM_CHUNK_BYTES})
            data = chunk.get("data", "")
            output.write(base64.b64decode(data) if chunk.get("base64Encoded") else data.encode("latin-1"))
            if chunk.get("eof"):
                break
    await session.send("IO.close", {"handle": handle})


STOPPED_MESSAGE = (
    "The PDF renderer stopped while laying out pages. A very large document can "
    "exceed this server's memory; try exporting it in parts."
)


def render_failure_message(error: BaseException) -> str:
    """What to tell the person when Chromium fails; never the raw error."""
    text = str(error).lower()
    if "crash" in text or "closed" in text:
        return STOPPED_MESSAGE
    return "The PDF renderer could not lay out this document."


Launch = Callable[[Any], Awaitable[Any]]
"""Starts a browser from a running Playwright; the default is headless Chromium."""

# Starting Playwright's driver and Chromium; one that takes longer is stopped.
_LAUNCH_SECONDS = 60
# Opening or closing a context, closing a browser, or stopping Playwright's
# driver. A browser that will not do one of these in this time is taken as
# stuck: it is replaced, and a browser or driver that will not stop is killed.
_CONTEXT_CLOSE_SECONDS = 10
# Playwright's helper process keeps much of the memory that markup and PDF
# bytes passed through it (900 MB after two 3,400-page exports). Once a
# browser has carried this much it takes no new exports, it is stopped as
# soon as none is using it, and a fresh one is started at once: a long or
# illustrated document is followed by a fresh browser, and short ones share
# one for a long while.
REPLACE_AFTER_BYTES = 16 * 1024 * 1024


async def _launch_chromium(playwright: Any) -> Any:
    return await playwright.chromium.launch(args=list(CHROMIUM_ARGS))


def _playwright_error() -> type[Exception]:
    try:
        from playwright.async_api import Error
    except ImportError as exc:  # pragma: no cover - dependency is declared
        raise PdfRenderError("PDF rendering is not installed on this server.") from exc
    return Error


@dataclass(eq=False, slots=True)
class _Browser:
    """One running Chromium, the Playwright driver that started it, and the
    exports printing in it."""

    manager: Any  # Playwright's context manager: it stops the driver
    browser: Any
    pid: int | None  # Chromium's own process, which leads its process group
    gone: asyncio.Event = field(default_factory=asyncio.Event)
    printing: int = 0
    carried: int = 0
    retired: bool = False  # takes no new exports
    replace: bool = False  # a fresh browser is started once this one stops
    stopping: bool = False


def _retrieve(task: asyncio.Future[Any]) -> None:
    """Marks a background task's outcome as seen; its waiters handle it."""
    if not task.cancelled():
        task.exception()


async def _ended_within(work: Awaitable[Any]) -> bool:
    try:
        async with asyncio.timeout(_CONTEXT_CLOSE_SECONDS):
            await work
    except Exception:  # noqa: BLE001 - a stop that fails is handled as one that hung
        return False
    return True


def _kill_process_group(pid: int) -> None:
    """Ends Chromium and its helpers. Playwright starts Chromium as the
    leader of its own process group, so the group is all of them."""
    with suppress(OSError):
        if os.getpgid(pid) == pid:
            os.killpg(pid, signal.SIGKILL)
        else:
            os.kill(pid, signal.SIGKILL)


def _driver_process(manager: Any) -> Any:
    """Playwright's driver process; Playwright offers no public handle to it."""
    transport = getattr(getattr(manager, "_connection", None), "_transport", None)
    return getattr(transport, "_proc", None)


def _kill_driver(manager: Any) -> None:
    process = _driver_process(manager)
    if process is not None and process.returncode is None:
        with suppress(ProcessLookupError):
            process.kill()


async def _stop_processes(manager: Any, browser: Any, pid: int | None) -> None:
    """Closes Chromium, then Playwright's driver; each that does not stop in
    time is killed, so nothing is left running."""
    if browser is not None and not await _ended_within(browser.close()) and pid is not None:
        _kill_process_group(pid)
    if not await _ended_within(manager.__aexit__()):
        _kill_driver(manager)


async def _chromium_pid(browser: Any) -> int | None:
    """Chromium's own process id, so a browser that hangs can be ended."""
    try:
        session = await browser.new_browser_cdp_session()
        info = await session.send("SystemInfo.getProcessInfo")
        await session.detach()
    except Exception:  # noqa: BLE001 - without it a hung browser is left to its driver
        return None
    return next((item.get("id") for item in info.get("processInfo", []) if item.get("type") == "browser"), None)


async def _start_browser(launch: Launch) -> _Browser:
    """Starts Playwright's driver and a browser; on any failure, or if
    canceled, whatever had started is stopped."""
    manager = browser = None
    try:
        from playwright.async_api import async_playwright

        manager = async_playwright()
        async with asyncio.timeout(_LAUNCH_SECONDS):
            browser = await launch(await manager.start())
            pid = await _chromium_pid(browser)
    except BaseException as exc:
        if manager is not None:
            await _stop_processes(manager, browser, None)
        if not isinstance(exc, Exception):
            raise
        logger.info("The PDF renderer could not start; exports will try again.", exc_info=True)
        raise PdfRenderError("The PDF renderer is not available on this server.") from exc
    return _Browser(manager=manager, browser=browser, pid=pid)


def _being_canceled() -> bool:
    task = asyncio.current_task()
    return task is not None and task.cancelling() > 0


async def _unless_gone(gone: asyncio.Event, work: Awaitable[Any]) -> Any:
    """The result of `work`; a PdfRenderError at once if the browser goes
    away first (Chromium can leave a print request unanswered forever)."""
    task = asyncio.ensure_future(work)
    watch = asyncio.ensure_future(gone.wait())
    task.add_done_callback(_retrieve)
    try:
        await asyncio.wait((task, watch), return_when=asyncio.FIRST_COMPLETED)
    finally:
        watch.cancel()
        if not task.done():
            task.cancel()
    if not task.done():
        raise PdfRenderError(STOPPED_MESSAGE)
    return task.result()


class ChromiumRenderer:
    """Prints documents in one headless Chromium that stays running between
    exports, so an export does not pay to start Playwright and a browser.

    Every export gets a fresh, locked-down browser context (its own renderer
    process, with no cookies, cache, or storage from any other export) that
    is closed when the export ends, however it ends. Several exports can
    print at once in one browser. A browser that went away, or that would not
    open or close a context, takes no new exports: the next export starts a
    fresh one, and the old one is stopped once no export is using it. A
    browser that has carried `replace_after_bytes` of markup and PDF is
    replaced the same way, with its successor started in the background.
    Stopping never waits on a stuck browser for long: what will not stop is
    killed. A browser start runs to its end even when the export waiting for
    it is canceled, and is kept for the next export. Belongs to one event
    loop.
    """

    def __init__(self, launch: Launch = _launch_chromium, *, replace_after_bytes: int = REPLACE_AFTER_BYTES) -> None:
        self._launch = launch
        self._replace_after_bytes = replace_after_bytes
        self._current: _Browser | None = None
        self._starting: asyncio.Task[_Browser] | None = None
        self._live: set[_Browser] = set()
        self._cleanup: set[asyncio.Task[None]] = set()
        self._closing = False

    async def render(self, document_html: str, destination: Path) -> None:
        """Print `document_html` to `destination` as a tagged PDF with bookmarks."""
        error = _playwright_error()
        running = await self._running_browser()
        running.printing += 1
        try:
            await self._render_in(running, error, document_html, destination)
        finally:
            running.printing -= 1
            running.carried += len(document_html) + _file_size(destination)
            if running.carried >= self._replace_after_bytes:
                self._retire(running, replace=True)
            self._stop_when_idle(running)

    async def _render_in(self, running: _Browser, error: type[Exception], document_html: str, destination: Path) -> None:
        context = await self._open_context(running, error)
        try:
            markup, pictures = await asyncio.to_thread(pictures_by_address, document_html)
            await _unless_gone(running.gone, _print(context, markup, pictures, destination))
        except error as exc:
            raise PdfRenderError(render_failure_message(exc)) from exc
        finally:
            # Shielded so a second cancel (the deadline, then the person's
            # Cancel) cannot leave the context and its renderer running.
            await asyncio.shield(self._close_context(running, context))

    async def _open_context(self, running: _Browser, error: type[Exception]) -> Any:
        opening = asyncio.ensure_future(
            running.browser.new_context(
                java_script_enabled=False,
                offline=True,
                service_workers="block",
                accept_downloads=False,
            )
        )
        try:
            async with asyncio.timeout(_CONTEXT_CLOSE_SECONDS):
                return await asyncio.shield(opening)
        except BaseException as exc:
            # A context that opens after all is closed when it does.
            opening.add_done_callback(partial(self._close_late_context, running))
            if isinstance(exc, (error, TimeoutError)):
                self._retire(running)
                raise PdfRenderError(render_failure_message(exc)) from exc
            raise

    def _close_late_context(self, running: _Browser, opening: asyncio.Future[Any]) -> None:
        if not opening.cancelled() and opening.exception() is None:
            self._in_background(self._close_context(running, opening.result()))

    async def warm(self) -> None:
        """Start the browser ahead of the first export, if it can start."""
        with suppress(PdfRenderError):
            await self._running_browser()

    async def close(self) -> None:
        """Stops every browser this renderer started; a start still under way
        is ended, and exports printing or waiting for a browser fail."""
        self._closing = True
        try:
            while self._starting is not None or self._live:
                if self._starting is not None:
                    self._starting.cancel()
                    with suppress(asyncio.CancelledError, PdfRenderError):
                        await self._starting
                for running in list(self._live):
                    self._retire(running)
                    self._stop_when_idle(running, force=True)
                if self._cleanup:
                    await asyncio.wait(set(self._cleanup))
        finally:
            self._closing = False

    async def _running_browser(self) -> _Browser:
        running = self._current
        if running is not None and running.browser.is_connected():
            return running
        if running is not None:
            self._retire(running)
            self._stop_when_idle(running)
        starting = self._start()
        try:
            return await asyncio.shield(starting)
        except asyncio.CancelledError:
            if not starting.cancelled() or _being_canceled():
                raise
            # The renderer was closed while this export waited for it.
            raise PdfRenderError("The PDF renderer is not available on this server.") from None

    def _start(self) -> asyncio.Task[_Browser]:
        """The browser start under way, or a new one; one at a time."""
        if self._starting is None:
            self._starting = asyncio.create_task(self._started())
            self._starting.add_done_callback(_retrieve)
        return self._starting

    async def _started(self) -> _Browser:
        try:
            running = await _start_browser(self._launch)
        finally:
            self._starting = None
        running.browser.on("disconnected", lambda _browser: self._went_away(running))
        self._live.add(running)
        self._current = running
        return running

    def _went_away(self, running: _Browser) -> None:
        running.gone.set()
        self._retire(running)
        self._stop_when_idle(running)

    def _retire(self, running: _Browser, *, replace: bool = False) -> None:
        if self._current is running:
            self._current = None
        running.retired = True
        running.replace = running.replace or replace

    def _stop_when_idle(self, running: _Browser, *, force: bool = False) -> None:
        if running.stopping or not running.retired or (running.printing and not force):
            return
        running.stopping = True
        self._in_background(self._stop(running))

    def _in_background(self, work: Awaitable[None]) -> None:
        task = asyncio.ensure_future(work)
        self._cleanup.add(task)
        task.add_done_callback(self._cleanup.discard)

    async def _stop(self, running: _Browser) -> None:
        try:
            await _stop_processes(running.manager, running.browser, running.pid)
        finally:
            self._live.discard(running)
        if running.replace and not self._closing and self._current is None:
            self._start()

    async def _close_context(self, running: _Browser, context: Any) -> None:
        if running.gone.is_set():
            return  # the context went with its browser
        try:
            async with asyncio.timeout(_CONTEXT_CLOSE_SECONDS):
                await context.close()
        except Exception:  # noqa: BLE001 - a browser that cannot close a context is replaced
            logger.warning("A PDF renderer context would not close; the browser will be replaced.", exc_info=True)
            self._retire(running)
            self._stop_when_idle(running)


def _file_size(path: Path) -> int:
    try:
        return path.stat().st_size
    except OSError:
        return 0


async def _print(context: Any, document_html: str, pictures: Pictures, destination: Path) -> None:
    await context.route("**/*", partial(_refuse, pictures=pictures))
    page = await context.new_page()
    # The export job's own deadline bounds the whole render.
    page.set_default_timeout(0)
    await page.set_content(document_html, wait_until="load")
    await page.evaluate("document.fonts.ready.then(() => true)")
    session = await context.new_cdp_session(page)
    printed = await session.send("Page.printToPDF", PRINT_TO_PDF)
    await _stream_pdf(session, printed["stream"], destination)


async def render_print_document(document_html: str, destination: Path) -> None:
    """Print one document in a browser started for it alone."""
    renderer = ChromiumRenderer()
    try:
        await renderer.render(document_html, destination)
    finally:
        await renderer.close()
