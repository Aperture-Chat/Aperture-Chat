"""Lay out a draft's print surface as PDF pages in headless Chromium.

The browser sends the same print surface its own Print uses, with the page's
stylesheet text, so the PDF has the pages the user sees when printing. The
renderer is locked down because that markup is user content: JavaScript is
off, the context is offline, every request is answered inside the process
(the bundled font files from memory, this export's own files from its own
folder, everything else refused) so nothing leaves it and nothing else on
the server is read, and a Content-Security-Policy allows only inline
styles, data: or file pictures, and data: or bundled fonts.

The document and its pictures are written as files in a private folder of
this export's own, and the page opens them from there: Chromium reads them
from disk itself. Sent through Playwright's driver instead, a document made
the driver hold about 60 times its size (a 60 MB document: 3.7 GB), and each
picture about 6.6 times. Pictures arrive embedded as data URLs; each picture
element's PNG, JPEG, GIF, or WebP data is swapped for its file's address, so
Chromium reads a picture as a file instead of tokenizing megabytes of base64
inside the HTML. The pictures are found by reading the markup as a browser
does, and nothing else in it changes. The folder is removed when the export
ends, however it ends.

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
import hashlib
import html
import logging
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
from collections.abc import Awaitable, Callable, Iterator
from contextlib import contextmanager, suppress
from dataclasses import dataclass, field
from functools import lru_cache, partial
from html.parser import HTMLParser, attrfind_tolerant, tagfind_tolerant
from pathlib import Path
from typing import Any

from app.models.draft_pdf_export import DraftPdfSource

logger = logging.getLogger("aperture.drafts.pdf")

FONT_DIR = Path(__file__).resolve().parents[1] / "static" / "pdf-fonts"

FONT_ORIGIN = "https://pdf-fonts.invalid"
# A policy cannot name one folder, so it allows file pictures; which files
# the page may read (only this export's own) is decided where each request
# is answered (_ExportFiles.opens).
RENDER_CSP = (
    f"default-src 'none'; img-src data: file:; font-src data: {FONT_ORIGIN}; "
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
    the page's own rules so they win for the families they declare. The
    page is opened from a file, so relative addresses resolve against a
    blank page's, as they did in the browser's print surface: a link inside
    the document keeps working, and none names the server's folder."""
    css = _STYLE_END.sub(r"<\\/\1", f"{source.css}\n{font_css}\n{PDF_TEXT_CSS}")
    return (
        "<!doctype html>\n"
        f'<html lang="{html.escape(source.lang)}"><head><meta charset="utf-8"><base href="about:blank">'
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


Keep = Callable[[bytes, str], str]
"""Keeps one picture's bytes (with its media type) and gives the address
the markup names it by from then on."""

# Picture types read from the export's own files: raster formats a browser
# only ever shows as a picture. The page sends PNG and JPEG; anything else
# stays in the markup as a data: address.
_PICTURE_SUFFIXES = {"image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp"}
PICTURE_TYPES = frozenset(_PICTURE_SUFFIXES)
_DATA_URL = re.compile(r"data:([^;,]+)(?:;[^;,]*)*;base64,(.*)", re.IGNORECASE | re.DOTALL)
_ASCII_SPACE = re.compile(r"[\t\n\f\r ]+")
# Markup without both of these holds no picture as base64 data, so it is not read at all.
_PICTURE_TAG = re.compile("<img", re.IGNORECASE)
_BASE64 = re.compile("base64", re.IGNORECASE)
# The most characters of markup copied at once on its way to the file.
_PIECE = 1 << 20


class _PictureSources(HTMLParser):
    """Where each picture element's src value is written in some markup,
    found by reading the markup as a browser reads it: what sits inside
    style, script, textarea, title, comments, and the like is text, never a
    tag. Positions are exact, so the rest of the markup is left as it is;
    only positions are kept, never a copy of the values."""

    # Text-only elements, so every Python version this runs on reads them as
    # text (newer versions already do).
    CDATA_CONTENT_ELEMENTS = (
        "script", "style", "xmp", "iframe", "noembed", "noframes", "textarea", "title", "plaintext",
    )

    def __init__(self, markup: str) -> None:
        super().__init__(convert_charrefs=False)
        self.sources: list[tuple[int, int]] = []
        self._line_starts = [0, *(match.end() for match in re.finditer("\n", markup))]
        self._ended = False

    def handle_starttag(self, tag: str, _attrs: list[tuple[str, str | None]]) -> None:
        if tag == "plaintext":
            # Everything after <plaintext> is text, to the end of the markup.
            self._ended = True
        if tag != "img" or self._ended:
            return
        value = _src_value(self.get_starttag_text() or "")
        if value is not None:
            line, column = self.getpos()
            at = self._line_starts[line - 1] + column
            self.sources.append((at + value[0], at + value[1]))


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


def _picture_sources(document_html: str) -> list[tuple[int, int]]:
    if _PICTURE_TAG.search(document_html) is None or _BASE64.search(document_html) is None:
        return []
    finder = _PictureSources(document_html)
    finder.feed(document_html)
    finder.close()
    return finder.sources


def pictures_by_address(document_html: str, keep: Keep) -> Iterator[str]:
    """`document_html` in pieces, with each picture element's src that holds
    a raster picture as base64 data swapped for the address `keep` gives its
    bytes. The same picture used twice is kept once. Everything else, a src
    that is not valid base64 included, is left byte for byte. One picture's
    data is held at a time, and no piece is longer than _PIECE."""
    addresses: dict[bytes, str | None] = {}
    written = 0
    for start, end in _picture_sources(document_html):
        address = _address_for(_raster_picture(document_html[start:end]), addresses, keep)
        if address is not None:
            yield from _pieces(document_html, written, start)
            yield address
            written = end
    yield from _pieces(document_html, written, len(document_html))


def _pieces(text: str, start: int, end: int) -> Iterator[str]:
    for at in range(start, end, _PIECE):
        yield text[at:min(at + _PIECE, end)]


def _address_for(picture: tuple[str, str] | None, addresses: dict[bytes, str | None], keep: Keep) -> str | None:
    if picture is None:
        return None
    seen = hashlib.sha256(f"{picture[0]},{picture[1]}".encode()).digest()
    if seen not in addresses:
        data = _decoded(picture[1])
        addresses[seen] = None if data is None else keep(data, picture[0])
    return addresses[seen]


@dataclass(eq=False, slots=True)
class _ExportFiles:
    """One export's own files, in a private folder of its own: the document
    its page opens, and the pictures that document shows (file:// addresses)."""

    folder: Path
    document: str
    pictures: frozenset[str]
    opened: bool = False  # the page has opened its document

    def opens(self, request: Any) -> bool:
        """Whether Chromium may read what `request` asks for from disk: the
        document, once, as the page it opens; a picture of this export, as a
        picture. Nothing else on the server is ever read."""
        if request.is_navigation_request():
            first = request.url == self.document and not self.opened
            self.opened = self.opened or first
            return first
        return request.method == "GET" and request.url in self.pictures


def _private_folder(parent: Path) -> Path:
    """A new folder in `parent` only this server's own user can open."""
    return Path(tempfile.mkdtemp(prefix="pages-", dir=parent))


def _write_files(document_html: str, folder: Path) -> _ExportFiles:
    """Writes the export's document and each of its pictures into `folder`,
    a piece at a time. The document starts with a byte-order mark, so it is
    read as UTF-8 whatever its head says."""
    pictures: list[str] = []

    def keep(data: bytes, media_type: str) -> str:
        path = folder / f"picture-{len(pictures)}{_PICTURE_SUFFIXES[media_type]}"
        path.write_bytes(data)
        pictures.append(path.as_uri())
        return html.escape(pictures[-1])

    document = folder / "document.html"
    with document.open("w", encoding="utf-8", newline="") as output:
        output.write("﻿")
        output.writelines(pictures_by_address(document_html, keep))
    return _ExportFiles(folder, document.as_uri(), frozenset(pictures))


def _discard(files: _ExportFiles) -> None:
    shutil.rmtree(files.folder, ignore_errors=True)


def _nothing() -> None:
    return None


async def _refuse(route, files: _ExportFiles, heard: Callable[[], None] = _nothing) -> None:  # noqa: ANN001 - playwright Route
    """Nothing leaves the renderer. The page's own document and pictures are
    read from its folder (see _ExportFiles.opens). Any other navigation (a
    meta refresh or a frame in the markup), wherever it points, is answered
    locally with 204 No Content, which keeps the page where it is; aborting
    it would swap the document for an error page. A bundled face is
    answered from memory, typed so the browser never reads it as anything
    else. Everything else is refused. `heard` is told when the browser asks
    and when it has taken the answer: both show it is at work. An answer
    that loses a race with its page closing (the export has ended) is
    dropped; Playwright would otherwise report it as an unretrieved error."""
    heard()
    try:
        await _answer_route(route, files)
    except Exception as exc:
        if type(exc).__name__ != "TargetClosedError":
            raise
        return
    heard()


async def _answer_route(route, files: _ExportFiles) -> None:  # noqa: ANN001 - playwright Route
    request = route.request
    if files.opens(request):
        await route.continue_()
    elif request.is_navigation_request():
        await route.fulfill(status=204)
    elif (font := bundled_font_file(request.url) if request.method == "GET" else None) is None:
        await route.abort("blockedbyclient")
    else:
        await route.fulfill(
            status=200,
            body=font,
            content_type="font/ttf",
            headers={"Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff"},
        )


async def _stream_pdf(session, handle: str, destination: Path, heard: Callable[[], None] = _nothing) -> None:  # noqa: ANN001
    """Writes the PDF Chromium holds to `destination`; `heard` is told of each chunk."""
    with destination.open("wb") as output:
        while True:
            chunk = await session.send("IO.read", {"handle": handle, "size": _STREAM_CHUNK_BYTES})
            heard()
            data = chunk.get("data", "")
            output.write(base64.b64decode(data) if chunk.get("base64Encoded") else data.encode("latin-1"))
            if chunk.get("eof"):
                break
    await session.send("IO.close", {"handle": handle})


STOPPED_MESSAGE = (
    "The PDF renderer stopped while laying out pages. A very large document can "
    "exceed this server's memory; try exporting it in parts."
)
HUNG_MESSAGE = "The PDF renderer stopped responding, so this export was stopped. Try again."
MEMORY_MESSAGE = (
    "This document needs more memory than one PDF export may use. "
    "Try exporting it in parts, or with smaller pictures."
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
# Playwright's helper process keeps much of the memory that PDF bytes passed
# through it (900 MB after two 3,400-page exports, when their markup went
# through it too). Once a browser has carried this much PDF it takes no new
# exports, it is stopped as soon as none is using it, and a fresh one is
# started at once: a long or illustrated document is followed by a fresh
# browser, and short ones share one for a long while.
REPLACE_AFTER_BYTES = 16 * 1024 * 1024
# How a browser or renderer that hangs is told from one that is busy. While
# an export runs, it looks every _WATCH_SECONDS and asks the browser which
# processes it runs and how much processor time each has used; the answer is
# read at the next look. Time is counted in looks, never in elapsed seconds,
# so a server too busy to look for a while has looked once.
#   The browser is stuck when, for _HUNG_SECONDS of looks, it has said
# nothing at all: no answer, no request for a picture or font, no chunk of a
# PDF. Every export in it fails, and it is stopped, killed if need be. Only
# small messages travel to it (the page opens its document and pictures
# from disk; the largest is a bundled face, about 0.4 MB), so a browser that
# answers nothing is not busy with our data: measured, answers came within
# 30 ms while 100 MB documents loaded.
#   An export's own renderer is stuck when, for _HUNG_SECONDS of looks while
# it loads its document or prints (Page.printToPDF), with its browser
# answering, it used less than _PROGRESS_CPU_SECONDS of processor time in
# all, asked for nothing, and (on Linux, where the system says) did not wait
# for a processor either: it neither ran nor wanted to. A renderer that
# prints uses about a whole core (a 26-second print never dipped below 0.9
# core for 0.2 s; the slowest rate seen on a busy 2-processor server was
# 0.049 core, about 3 s a minute); a stopped renderer uses nothing, an idle
# one at most 0.05 s in the first minute after work and nothing after. Only
# that export fails: its renderer is killed, and the browser and every
# other export go on.
#   Not detected, so left to the export's own deadline: a renderer that spins
# without end, one alive but making no progress while it still gains a few
# hundredths of a second each window, or one that hangs outside loading and
# printing while its browser still answers.
_WATCH_SECONDS = 5
_HUNG_SECONDS = 60
_PROGRESS_CPU_SECONDS = 0.02

_pause = asyncio.sleep
"""How the watch waits between looks; a test steps it."""
_guard_pause = asyncio.sleep
"""How the memory guard waits between readings."""


async def _launch_chromium(playwright: Any) -> Any:
    return await playwright.chromium.launch(args=list(CHROMIUM_ARGS))


def _playwright_error() -> type[Exception]:
    try:
        from playwright.async_api import Error
    except ImportError as exc:  # pragma: no cover - dependency is declared
        raise PdfRenderError("PDF rendering is not installed on this server.") from exc
    return Error


@dataclass(eq=False, slots=True)
class _Export:
    """One export in a browser: its page's own renderer process (None when
    it could not be told apart), the step its renderer is watched in, and
    how many of its requests the browser has sent."""

    renderer: int | None = None
    renderer_started: str | None = None  # when that process started, so a reused id is never signalled
    step: str | None = None  # "loading" its document, or "printing" it
    paged: bool = False  # its page is open
    progress: int = 0
    stuck: asyncio.Event = field(default_factory=asyncio.Event)  # its renderer was ended: it fails at once
    why: str | None = None  # what it is told when its renderer was ended


@contextmanager
def _in_step(export: _Export, step: str) -> Iterator[None]:
    export.step = step
    try:
        yield
    finally:
        export.step = None


@dataclass(eq=False, slots=True)
class _Browser:
    """One running Chromium, the Playwright driver that started it, and the
    exports printing in it."""

    manager: Any  # Playwright's context manager: it stops the driver
    browser: Any
    pid: int | None  # Chromium's own process, which leads its process group
    started: str | None = None  # when that process started, so a reused id is never signalled
    gone: asyncio.Event = field(default_factory=asyncio.Event)
    why: str = STOPPED_MESSAGE  # what its exports are told once it is gone
    printing: int = 0
    carried: int = 0
    retired: bool = False  # takes no new exports
    replace: bool = False  # a fresh browser is started once this one stops
    stopping: bool = False
    heard: int = 0  # how many times it has said anything: answers, requests, PDF chunks
    session: asyncio.Future[Any] | None = None  # its own protocol session, which the watch asks
    renderers: frozenset[int] = frozenset()  # renderer processes already claimed by an export
    pages_open: int = 0
    pages: asyncio.Lock = field(default_factory=asyncio.Lock)  # pages open one at a time
    exports: set[_Export] = field(default_factory=set)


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


_ON_LINUX = sys.platform.startswith("linux")
_PROC = Path("/proc")


def _proc_fields(pid: int, name: str) -> list[bytes]:
    """The fields of /proc/<pid>/<name>, after the process's name where the
    file holds one (stat: field 3 comes first); empty when unreadable. The
    name may hold any bytes, spaces and parentheses included, so it is
    skipped, never decoded."""
    try:
        return (_PROC / str(pid) / name).read_bytes().rpartition(b")")[2].split()
    except OSError:
        return []


def _number(fields: list[bytes], index: int) -> int | None:
    """Field `index` as a whole number; None when it is missing or not one."""
    try:
        return int(fields[index])
    except (IndexError, ValueError):
        return None


def _process_started(pid: int) -> str | None:
    """When process `pid` started, as the system says; None when there is no
    such process. Two processes that held the same id differ here."""
    if _ON_LINUX:
        started = _number(_proc_fields(pid, "stat"), 19)  # field 22
        return None if started is None else str(started)
    try:
        listed = subprocess.run(["ps", "-o", "lstart=", "-p", str(pid)], capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return None
    return listed.stdout.strip() or None


def _waited_to_run(pid: int) -> float | None:
    """Seconds the process's main thread has spent ready to run but waiting
    for a processor; None where the system does not say (outside Linux, or
    a Linux that keeps no scheduler counts and lists only zeros)."""
    fields = _proc_fields(pid, "schedstat")
    ran, waited = _number(fields, 0), _number(fields, 1)
    return None if not ran or waited is None else waited / 1e9


try:
    _PAGE_BYTES = os.sysconf("SC_PAGE_SIZE")
except (AttributeError, ValueError, OSError):  # pragma: no cover - every system the image runs on has it
    _PAGE_BYTES = 4096


def _resident_bytes(pid: int) -> int | None:
    """How much memory process `pid` holds now (its resident size), as the
    system says; None when there is no such process."""
    if _ON_LINUX:
        pages = _number(_proc_fields(pid, "statm"), 1)
        return None if pages is None else pages * _PAGE_BYTES
    try:
        listed = subprocess.run(["ps", "-o", "rss=", "-p", str(pid)], capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return None
    kilobytes = listed.stdout.strip()
    return int(kilobytes) * 1024 if kilobytes.isdigit() else None


def _end_if_over(pid: int, limit: int) -> bool:
    """Kills renderer `pid` if it holds more than `limit` bytes; whether it did."""
    held = _resident_bytes(pid)
    if held is None or held <= limit:
        return False
    started = _process_started(pid)
    if started is None:
        return False
    _kill_if_same(pid, started, group=False)
    return True


_MEMINFO = Path("/proc/meminfo")
# A container's own memory limit: cgroup v2, then v1 (whose "no limit" is a huge number).
_CGROUP_LIMITS = (Path("/sys/fs/cgroup/memory.max"), Path("/sys/fs/cgroup/memory/memory.limit_in_bytes"))
_ASSUMED_SERVER_BYTES = 8 * 1024**3  # when the system does not say
_LEAST_RENDERER_BYTES = 1024**3


def _whole_number(path: Path, prefix: str = "") -> int | None:
    """The first whole number in `path` (on its line starting `prefix`); None when unreadable or absent."""
    try:
        lines = path.read_text().splitlines()
    except OSError:
        return None
    line = next((line for line in lines if line.startswith(prefix)), "")
    word = line.removeprefix(prefix).split()[:1]
    return int(word[0]) if word and word[0].isdigit() else None


def _server_memory() -> int:
    """The memory this server lets the API's container use, in bytes: the
    smaller of the machine's and the container's limit."""
    if not _ON_LINUX:
        try:
            return os.sysconf("SC_PHYS_PAGES") * _PAGE_BYTES
        except (AttributeError, ValueError, OSError):  # pragma: no cover - macOS and Linux both say
            return _ASSUMED_SERVER_BYTES
    total = _whole_number(_MEMINFO, "MemTotal:")
    known = [size for size in (total and total * 1024, *map(_whole_number, _CGROUP_LIMITS)) if size]
    return min(known) if known else _ASSUMED_SERVER_BYTES


def _renderer_limit(server_bytes: int) -> int:
    return max(_LEAST_RENDERER_BYTES, server_bytes // 4)


# What one export's renderer may hold: a quarter of the server's memory (2 GB
# on an 8 GB server; see the export limits in config.py). Neither the
# source's size nor a picture's bounds it: plain text took 250-370 MB of
# renderer for every MB of source (5,173 pages: 2.3 GB), and a 0.8 MB picture
# of 256 million pixels took 1.9 GB drawn as a picture, 2.8 GB as a
# background, 3.4 GB inside a drawing. Every _GUARD_SECONDS the export's
# renderer (every renderer of its browser, when its own cannot be told apart)
# is read from the system, and one over this is killed: its export fails
# with MEMORY_MESSAGE, and the browser and every other export go on. 2 GB
# prints about 3,500 pages of dense text, or 4,500 of numbered paragraphs
# under headings; camera photos cost little (Chromium keeps JPEGs as they
# are: 80 of 12 megapixels took 0.4 GB). A renderer can grow between two
# readings, so this is a bound with a measured overshoot, not a ceiling.
RENDERER_MEMORY_BYTES = _renderer_limit(_server_memory())
_GUARD_SECONDS = 0.1


def _kill_if_same(pid: int, started: str | None, *, group: bool) -> None:
    """SIGKILLs process `pid`, with the process group it leads when `group`,
    only while it is still the process that started at `started`: the
    system may have given a dead process's id to another one."""
    if started is None or _process_started(pid) != started:
        return
    with suppress(OSError):
        if group and os.getpgid(pid) == pid:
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


async def _stop_processes(manager: Any, browser: Any, pid: int | None, started: str | None = None) -> None:
    """Closes Chromium, then Playwright's driver; each that does not stop in
    time is killed (Chromium with every helper in its process group), so
    nothing is left running."""
    if browser is not None and not await _ended_within(browser.close()) and pid is not None:
        await asyncio.to_thread(_kill_if_same, pid, started, group=True)
    if not await _ended_within(manager.__aexit__()):
        _kill_driver(manager)


Process = tuple[int, str, float | None]
"""One of Chromium's processes as it lists them: (id, type, processor seconds used)."""


def _amount(value: Any) -> bool:
    """Whether `value` is a number, never true or false (Python counts those as 1 and 0)."""
    return isinstance(value, int | float) and not isinstance(value, bool)


def _process_list(info: dict[str, Any]) -> list[Process]:
    return [
        (item["id"], str(item.get("type", "")), item["cpuTime"] if _amount(item.get("cpuTime")) else None)
        for item in info.get("processInfo", [])
        if isinstance(item.get("id"), int) and _amount(item["id"]) and item["id"] > 0
    ]


async def _process_info(browser: Any) -> list[Process]:
    """Chromium's processes, asked on a session opened for the question."""
    session = await browser.new_browser_cdp_session()
    try:
        return _process_list(await session.send("SystemInfo.getProcessInfo"))
    finally:
        with suppress(Exception):
            await session.detach()


async def _chromium_pid(browser: Any) -> int | None:
    """Chromium's own process id, so a browser that hangs can be ended."""
    try:
        processes = await _process_info(browser)
    except Exception:  # noqa: BLE001 - without it a hung browser is left to its driver
        return None
    return next((pid for pid, kind, _ in processes if kind == "browser"), None)


@dataclass(frozen=True, slots=True)
class _Work:
    """What a renderer had done by one look: processor seconds it used and
    waited for (None where the system does not say), and requests it sent."""

    used: float
    waited: float | None
    asked: int


def _moved(since: _Work, now: _Work) -> bool:
    """Whether a renderer did anything between two looks: used processor
    time, waited for a processor (the server was too busy to give it one,
    which is not being stuck), or asked for something."""
    waited = now.waited is not None and since.waited is not None and now.waited - since.waited >= _PROGRESS_CPU_SECONDS
    return now.asked != since.asked or abs(now.used - since.used) >= _PROGRESS_CPU_SECONDS or waited


@dataclass(slots=True)
class _Watch:
    """What the looks at one export have found so far. Each look counts as
    _WATCH_SECONDS however late it came, so a pause in looking is one look."""

    heard: int = -1
    silent: float = 0.0
    since: _Work | None = None
    still: float = 0.0
    asking: asyncio.Future[list[Process]] | None = None  # the question asked at the last look

    def browser_silent(self, heard: int) -> bool:
        """Whether the browser, which has said `heard` things so far, has
        now said nothing for _HUNG_SECONDS of looks."""
        self.silent = self.silent + _WATCH_SECONDS if heard == self.heard else 0.0
        self.heard = heard
        return self.silent >= _HUNG_SECONDS

    def renderer_stuck(self, now: _Work | None) -> bool:
        """Whether the export's renderer, at `now` (None while it is not
        printing or is unknown), has done nothing for _HUNG_SECONDS of looks."""
        if now is None or self.since is None or _moved(self.since, now):
            self.since, self.still = now, 0.0
            return False
        self.still += _WATCH_SECONDS
        return self.still >= _HUNG_SECONDS


def _work(export: _Export, processes: list[Process]) -> _Work | None:
    """The export's renderer as one answer lists it, while it loads or prints."""
    if export.step is None or export.renderer is None:
        return None
    used = next((cpu for pid, kind, cpu in processes if pid == export.renderer and kind == "renderer"), None)
    return None if used is None else _Work(used, _waited_to_run(export.renderer), export.progress)


def _answer(asking: asyncio.Future[list[Process]] | None) -> list[Process] | None:
    """The answer to the last question; None while there is none yet. A
    question the browser failed to answer raises its error."""
    return asking.result() if asking is not None and asking.done() else None


def _new_renderer(running: _Browser, processes: list[Process], pages: int) -> int | None:
    """The renderer that appeared since the last page opened: the new page's
    own. None unless exactly one did and the browser runs one renderer for
    each of its `pages` open pages: a browser that keeps a spare renderer
    ready for the next page lists one more, and the new one may be that
    spare rather than the page's own."""
    renderers = frozenset(pid for pid, kind, _ in processes if kind == "renderer")
    new = renderers - running.renderers
    running.renderers = renderers
    return next(iter(new)) if len(new) == 1 and len(renderers) == pages else None


async def _start_browser(launch: Launch) -> _Browser:
    """Starts Playwright's driver and a browser; on any failure, or if
    canceled, whatever had started is stopped."""
    manager = browser = pid = started = None
    try:
        from playwright.async_api import async_playwright

        manager = async_playwright()
        async with asyncio.timeout(_LAUNCH_SECONDS):
            browser = await launch(await manager.start())
            pid = await _chromium_pid(browser)
            started = await _identity(pid)
    except BaseException as exc:
        if manager is not None:
            # A browser that launched is stopped, and killed if it will not
            # stop, even when its start time could not be read in time.
            await _stop_processes(manager, browser, pid, started or await _identity(pid))
        if not isinstance(exc, Exception):
            raise
        logger.info("The PDF renderer could not start; exports will try again.", exc_info=True)
        raise PdfRenderError("The PDF renderer is not available on this server.") from exc
    return _Browser(manager=manager, browser=browser, pid=pid, started=started)


async def _identity(pid: int | None) -> str | None:
    """When process `pid` started (see _process_started); None without one."""
    return None if pid is None else await asyncio.to_thread(_process_started, pid)


def _being_canceled() -> bool:
    task = asyncio.current_task()
    return task is not None and task.cancelling() > 0


class ChromiumRenderer:
    """Prints documents in one headless Chromium that stays running between
    exports, so an export does not pay to start Playwright and a browser.

    Every export gets a fresh, locked-down browser context (its own renderer
    process, with no cookies, cache, or storage from any other export) that
    is closed when the export ends, however it ends. Several exports can
    print at once in one browser. A browser that went away, lost its driver,
    or says nothing for _HUNG_SECONDS fails its exports at once with a plain
    message. Such a browser, or one that would not open or close a context,
    takes no new exports: the next export starts a fresh one, and the old one
    is stopped once no export is using it. An export whose own renderer
    stops while loading or printing, or holds more memory than
    RENDERER_MEMORY_BYTES, fails alone; its browser goes on. A browser that
    has carried `replace_after_bytes` of PDF is replaced the same way,
    with its successor started in the background. Stopping never waits on a
    stuck browser for long: what will not stop is killed. A browser start
    runs to its end even when the export waiting for it is canceled, and is
    kept for the next export. Belongs to one event loop.
    """

    def __init__(self, launch: Launch = _launch_chromium, *, replace_after_bytes: int = REPLACE_AFTER_BYTES) -> None:
        self._launch = launch
        self._replace_after_bytes = replace_after_bytes
        self._current: _Browser | None = None
        self._starting: asyncio.Task[_Browser] | None = None
        self._live: set[_Browser] = set()
        self._cleanup: set[asyncio.Future[None]] = set()
        self._closing = False

    async def render(self, document_html: str, destination: Path) -> None:
        """Print `document_html` to `destination` as a tagged PDF with bookmarks."""
        error = _playwright_error()
        files = await _written(document_html, destination.parent)
        del document_html  # on disk now; the caller has let it go too
        try:
            running = await self._running_browser()
        except BaseException:
            _discard(files)
            raise
        export = _Export()
        running.printing += 1
        running.exports.add(export)
        context = None
        try:
            context = await self._open_context(running, error)
            await self._render_in(running, export, context, error, files, destination)
        finally:
            # Shielded and kept with the renderer's own tasks, so a second
            # cancel (the deadline, then the person's Cancel) can neither
            # leave the context open nor let its browser stop under it. The
            # export's files go once its page has closed.
            await asyncio.shield(self._in_background(self._let_go(running, export, context, files, destination)))

    async def _render_in(
        self, running: _Browser, export: _Export, context: Any, error: type[Exception], files: _ExportFiles,
        destination: Path,
    ) -> None:
        try:
            await self._watched(running, export, self._print(running, export, context, files, destination))
        except Exception as exc:
            message = await self._failure_message(running, export, error, exc)
            if message is None:
                raise
            raise PdfRenderError(message) from exc

    async def _let_go(
        self, running: _Browser, export: _Export, context: Any, files: _ExportFiles, destination: Path
    ) -> None:
        try:
            if context is not None:
                await self._close_context(running, context)
        finally:
            _discard(files)
            running.exports.discard(export)
            running.pages_open -= export.paged
            running.printing -= 1
            # The PDF is all that passes through Playwright's driver.
            running.carried += _file_size(destination)
            if running.carried >= self._replace_after_bytes:
                self._retire(running, replace=True)
            self._stop_when_idle(running)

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
                return await _unless_gone(running, opening)
        except TimeoutError as exc:
            opening.add_done_callback(partial(self._close_late_context, running))
            self._retire(running)
            raise PdfRenderError(HUNG_MESSAGE) from exc
        except BaseException as exc:
            # A context that opens after all is closed when it does.
            opening.add_done_callback(partial(self._close_late_context, running))
            message = await self._failure_message(running, None, error, exc) if isinstance(exc, Exception) else None
            if message is None:
                raise
            self._retire(running)
            raise PdfRenderError(message) from exc

    async def _failure_message(
        self, running: _Browser, export: _Export | None, error: type[Exception], exc: Exception
    ) -> str | None:
        """What to tell the person about a failed step, judged by what became
        of the browser rather than by the error's words: an export whose
        renderer stopped, or a browser that went away, lost its driver, or
        does not answer within one look, stopped the export; a browser that
        still answers failed on this document if Playwright says so. None:
        not the renderer's failure to explain."""
        if export is not None and export.why is not None:
            return export.why
        if not running.gone.is_set() and not await self._answers(running):
            # One missing answer is not proof the browser is stuck, so the
            # exports still in it go on; new ones get a fresh browser.
            self._retire(running)
            self._stop_when_idle(running)
            return HUNG_MESSAGE
        if running.gone.is_set():
            return running.why
        return render_failure_message(exc) if isinstance(exc, error) else None

    async def _answers(self, running: _Browser) -> bool:
        """Whether the browser answers one question within one look, or went
        away meanwhile. One that cannot answer at all is let go."""
        asking = self._ask(running)
        gone = asyncio.ensure_future(running.gone.wait())
        try:
            await asyncio.wait((asking, gone), timeout=_WATCH_SECONDS, return_when=asyncio.FIRST_COMPLETED)
        finally:
            gone.cancel()
        if asking.done() and asking.exception() is not None:
            self._lost(running, STOPPED_MESSAGE)
        return asking.done() or running.gone.is_set()

    async def _watched(self, running: _Browser, export: _Export, work: Awaitable[Any]) -> Any:
        """The result of `work`, which waits on `running`'s browser; a
        PdfRenderError at once if that browser goes away or is found stuck,
        or this export's renderer is found stuck, first (Chromium can leave a
        print request unanswered forever)."""
        task = asyncio.ensure_future(work)
        task.add_done_callback(_retrieve)
        gone = asyncio.ensure_future(running.gone.wait())
        stuck = asyncio.ensure_future(export.stuck.wait())
        watch = asyncio.ensure_future(self._watch(running, export))
        watch.add_done_callback(_retrieve)
        guard = asyncio.ensure_future(_guard(running, export))
        guard.add_done_callback(_retrieve)
        try:
            await asyncio.wait((task, gone, stuck), return_when=asyncio.FIRST_COMPLETED)
        finally:
            for waiter in (gone, stuck, watch, guard):
                waiter.cancel()
            if not task.done():
                task.cancel()
        if export.stuck.is_set():
            raise PdfRenderError(export.why or HUNG_MESSAGE)
        if not task.done():
            raise PdfRenderError(running.why)
        return task.result()

    async def _watch(self, running: _Browser, export: _Export) -> None:
        """Looks every _WATCH_SECONDS until the browser, or this export's
        renderer, is found stuck (see _HUNG_SECONDS). A look that fails is
        logged, once per export, and the looks go on: the watch never ends
        quietly, and an export it can no longer judge still has its deadline."""
        watch = _Watch()
        logged = False
        while True:
            await _pause(_WATCH_SECONDS)
            try:
                if await self._look(running, export, watch):
                    return
            except Exception:
                if not logged:
                    logger.exception("A look at a PDF export failed; the looks go on, and its deadline still holds.")
                logged = True

    async def _look(self, running: _Browser, export: _Export, watch: _Watch) -> bool:
        """One look; whether it found the browser or this export's renderer
        stuck, or the browser gone. It reads the answer to the question asked
        at the look before, so it never waits on the browser. A look without
        an answer says nothing of the renderer, and starts its count again."""
        asking = watch.asking
        try:
            processes = _answer(asking)
        except Exception:  # noqa: BLE001 - a browser that cannot answer at all has stopped
            self._lost(running, STOPPED_MESSAGE)
            return True
        if asking is None or asking.done():
            watch.asking = self._ask(running)
        if asking is not None and watch.browser_silent(running.heard):
            self._lost(running, HUNG_MESSAGE)
            return True
        if watch.renderer_stuck(None if processes is None else _work(export, processes)):
            await self._stuck(export)
            return True
        return False

    async def _stuck(self, export: _Export) -> None:
        """This export's renderer stopped: the export fails, and the renderer
        is killed if it is still the process the export's page opened in."""
        export.why = HUNG_MESSAGE
        export.stuck.set()
        if export.renderer is not None:
            await asyncio.to_thread(_kill_if_same, export.renderer, export.renderer_started, group=False)

    def _ask(self, running: _Browser) -> asyncio.Future[list[Process]]:
        """Asks the browser which processes it runs. The question goes on
        when whoever asked stops waiting; it is asked on one session the
        browser keeps, so nothing is left attached."""
        asking = asyncio.ensure_future(self._processes(running))
        asking.add_done_callback(_retrieve)
        return asking

    async def _processes(self, running: _Browser) -> list[Process]:
        if running.session is None:
            running.session = asyncio.ensure_future(running.browser.new_browser_cdp_session())
            running.session.add_done_callback(_retrieve)
        session = await asyncio.shield(running.session)
        info = await session.send("SystemInfo.getProcessInfo")
        running.heard += 1
        return _process_list(info)

    def _heard(self, running: _Browser, export: _Export) -> None:
        """The browser said something about this export."""
        running.heard += 1
        export.progress += 1

    async def _new_page(self, running: _Browser, export: _Export, context: Any) -> Any:
        """Opens the export's page and learns which renderer process is its
        own: the one that appeared with it. Pages open one at a time in a
        browser, so no export can take another's renderer for its own."""
        async with running.pages:
            page = await context.new_page()
            export.paged = True
            running.pages_open += 1
            try:
                async with asyncio.timeout(_WATCH_SECONDS):
                    processes = await asyncio.shield(self._ask(running))
                    export.renderer = _new_renderer(running, processes, running.pages_open)
            except Exception:  # noqa: BLE001 - without it, only the browser is watched
                logger.info("The renderer of a PDF export could not be told apart; only its browser is watched.")
        export.renderer_started = await _identity(export.renderer)
        return page

    async def _print(
        self, running: _Browser, export: _Export, context: Any, files: _ExportFiles, destination: Path
    ) -> None:
        heard = partial(self._heard, running, export)
        await context.route("**/*", partial(_refuse, files=files, heard=heard))
        page = await self._new_page(running, export, context)
        # The export job's own deadline bounds the whole render.
        page.set_default_timeout(0)
        with _in_step(export, "loading"):
            await page.goto(files.document, wait_until="load")
        await page.evaluate("document.fonts.ready.then(() => true)")
        session = await context.new_cdp_session(page)
        with _in_step(export, "printing"):
            printed = await session.send("Page.printToPDF", PRINT_TO_PDF)
        await _stream_pdf(session, printed["stream"], destination, heard)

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
            while self._starting is not None or self._live or self._cleanup:
                if self._starting is not None:
                    self._starting.cancel()
                    with suppress(asyncio.CancelledError, PdfRenderError):
                        await self._starting
                for running in list(self._live):
                    # Its exports end now, even if the browser's close fails
                    # or hangs without saying it disconnected.
                    self._lost(running, STOPPED_MESSAGE)
                    self._stop_when_idle(running, force=True)
                if self._cleanup:
                    await asyncio.wait(set(self._cleanup))
        finally:
            self._closing = False

    async def _running_browser(self) -> _Browser:
        running = self._current
        if running is not None and _usable(running):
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
        running.browser.on("disconnected", lambda _browser: self._lost(running))
        self._live.add(running)
        self._current = running
        return running

    def _lost(self, running: _Browser, why: str = STOPPED_MESSAGE) -> None:
        """The browser went away, lost its driver, or is stuck: every export
        printing in it fails at once with `why`, and it is stopped (killed if
        it will not stop) once they have let go of it."""
        if not running.gone.is_set():
            running.why = why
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

    def _in_background(self, work: Awaitable[None]) -> asyncio.Future[None]:
        """Runs `work` as one of the renderer's own tasks, which close() waits for."""
        task = asyncio.ensure_future(work)
        self._cleanup.add(task)
        task.add_done_callback(self._cleanup.discard)
        return task

    async def _stop(self, running: _Browser) -> None:
        try:
            await _stop_processes(running.manager, running.browser, running.pid, running.started)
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


def _usable(running: _Browser) -> bool:
    """Whether a browser can take an export: still connected, and its driver
    still running (a driver that died while idle leaves the browser looking
    connected)."""
    driver = _driver_process(running.manager)
    return running.browser.is_connected() and (driver is None or driver.returncode is None)


async def _unless_gone(running: _Browser, work: asyncio.Future[Any]) -> Any:
    """The result of `work`; a PdfRenderError at once if the browser goes away first."""
    gone = asyncio.ensure_future(running.gone.wait())
    try:
        await asyncio.wait((work, gone), return_when=asyncio.FIRST_COMPLETED)
    finally:
        gone.cancel()
    if not work.done():
        raise PdfRenderError(running.why)
    return work.result()


async def _guard(running: _Browser, export: _Export) -> None:
    """Every _GUARD_SECONDS, ends the export's renderer once it holds more
    than RENDERER_MEMORY_BYTES (see there). When its own renderer cannot be
    told apart, every renderer of its browser is held to the limit, and the
    export is told why only if it then fails."""
    while True:
        await _guard_pause(_GUARD_SECONDS)
        mine = export.renderer
        for pid in (mine,) if mine is not None else running.renderers:
            if await asyncio.to_thread(_end_if_over, pid, RENDERER_MEMORY_BYTES):
                export.why = MEMORY_MESSAGE
                if pid == mine:
                    export.stuck.set()
                    return


async def _written(document_html: str, parent: Path) -> _ExportFiles:
    """The export's files, written in a private folder of its own beside its
    PDF. Should the export end while they are written, the folder is removed
    as soon as the writing stops."""
    folder = _private_folder(parent)
    writing = asyncio.ensure_future(asyncio.to_thread(_write_files, document_html, folder))
    try:
        return await asyncio.shield(writing)
    except BaseException:
        writing.add_done_callback(lambda _writing: shutil.rmtree(folder, ignore_errors=True))
        raise


def _file_size(path: Path) -> int:
    try:
        return path.stat().st_size
    except OSError:
        return 0


async def render_print_document(document_html: str, destination: Path) -> None:
    """Print one document in a browser started for it alone."""
    renderer = ChromiumRenderer()
    try:
        await renderer.render(document_html, destination)
    finally:
        await renderer.close()
