from __future__ import annotations

import asyncio
import re
import threading
from collections.abc import Callable
from contextlib import suppress
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pikepdf
import pytest
from pypdf import PdfReader

import app.core.draft_pdf_render as render_module
from app.core.draft_pdf_render import (
    BUNDLED_FACES,
    CHROMIUM_ARGS,
    FONT_DIR,
    FONT_ORIGIN,
    bundled_font_file,
    PdfRenderError,
    ChromiumRenderer,
    bundled_font_css,
    pictures_by_address,
    heading_texts,
    print_document_html,
    render_failure_message,
    render_print_document,
)
from app.models.draft_pdf_export import DraftPdfSource


def _source(**overrides: str) -> DraftPdfSource:
    values = {
        "title": "Synthetic Harbor Lease",
        "lang": "en-US",
        "body_html": '<div id="aperture-draft-print-root" class="draft-print-root"><h1>Lease</h1></div>',
        "css": ".draft-print-root { color: #111; }",
    }
    values.update(overrides)
    return DraftPdfSource(**values)


def test_print_document_locks_the_page_down_before_any_styles() -> None:
    html = print_document_html(_source(), "/* fonts */")

    head = html.split("<body", 1)[0]
    csp = head.index('http-equiv="Content-Security-Policy"')
    assert csp < head.index("<style>")
    assert "default-src 'none'" in head
    # Pictures are this export's own files; which files, the renderer decides.
    assert "img-src data: file:;" in head
    # Relative addresses resolve against nothing, as in a blank page, so a
    # link never carries the server's folder into the PDF.
    assert head.index('<base href="about:blank">') < csp
    assert f"font-src data: {FONT_ORIGIN};" in head
    assert '<html lang="en-US">' in html
    assert '<body class="is-draft-printing"><div id="aperture-draft-print-root"' in html


def test_print_document_escapes_the_title_and_keeps_css_inside_its_style() -> None:
    html = print_document_html(
        _source(title="Smith & Jones <Draft>", css="p{color:red}</style><script>alert(1)</script>"),
        "",
    )

    assert "<title>Smith &amp; Jones &lt;Draft&gt;</title>" in html
    assert "</style><script>" not in html
    assert html.count("</style>") == 1


def test_bundled_faces_follow_the_page_styles_so_they_win() -> None:
    html = print_document_html(_source(css="@font-face{font-family:x}"), "/* bundled faces */")

    assert html.index("@font-face{font-family:x}") < html.index("/* bundled faces */")


def test_bundled_faces_cover_the_app_typefaces_as_static_files() -> None:
    css = bundled_font_css()

    families = {face.family for face in BUNDLED_FACES}
    assert families == {"Plus Jakarta Sans", "JetBrains Mono"}
    for face in BUNDLED_FACES:
        assert (FONT_DIR / face.file).is_file(), face.file
    jakarta = [face for face in BUNDLED_FACES if face.family == "Plus Jakarta Sans"]
    assert {(face.weight, face.style) for face in jakarta} == {
        (weight, style) for weight in (400, 500, 600, 700, 800) for style in ("normal", "italic")
    }
    assert css.count("@font-face") == len(BUNDLED_FACES)
    assert 'font-family:"Plus Jakarta Sans";font-style:italic;font-weight:500;' in css
    # The renderer fetches only the faces the text uses, from memory, instead
    # of parsing megabytes of base64 in every document.
    assert "base64" not in css
    assert len(css) < 4_000
    for face in BUNDLED_FACES:
        assert f"src:url({FONT_ORIGIN}/{face.file})" in css


def test_only_the_bundled_font_files_are_answered_from_the_font_address() -> None:
    regular = "plus-jakarta-sans/PlusJakartaSans-Regular.ttf"

    assert bundled_font_file(f"{FONT_ORIGIN}/{regular}") == (FONT_DIR / regular).read_bytes()
    assert bundled_font_file(f"{FONT_ORIGIN}/plus-jakarta-sans/OFL.txt") is None
    assert bundled_font_file(f"{FONT_ORIGIN}/../../app/core/config.py") is None
    assert bundled_font_file(f"{FONT_ORIGIN}/plus-jakarta-sans/../plus-jakarta-sans/PlusJakartaSans-Regular.ttf") is None
    assert bundled_font_file(f"https://example.test/{regular}") is None
    assert bundled_font_file(f"{FONT_ORIGIN}/{regular}?v=1") is None


def test_heading_texts_read_the_headings_as_written() -> None:
    body = (
        '<h1 class="draft-print-doc-title">Harbor &amp; Co<br>Agreement</h1><p>Body</p>'
        "<H2>1. <em>Defi</em>nitions</H2><h3> </h3><h6>Schedule\n  A</h6>"
    )

    assert heading_texts(body) == ("Harbor & Co Agreement", "1. Definitions", "Schedule A")


def test_a_renderer_crash_is_explained_without_its_internals() -> None:
    crashed = render_failure_message(RuntimeError("Page.printToPDF: Target crashed at 0x7f00 /opt/ms-playwright"))
    closed = render_failure_message(RuntimeError("Target page, context or browser has been closed"))
    other = render_failure_message(RuntimeError("Protocol error (Page.printToPDF): Printing failed"))

    assert crashed == closed
    assert "exceed this server's memory" in crashed
    assert other == "The PDF renderer could not lay out this document."
    assert "/opt" not in crashed + other


# --- Real Chromium -----------------------------------------------------------


def _render(html: str, destination: Path) -> None:
    asyncio.run(render_print_document(html, destination))


async def _chromium_is_missing() -> bool:
    """True only when Playwright has no Chromium to start; any other trouble is not this."""
    from playwright.async_api import Error, async_playwright

    async with async_playwright() as playwright:
        try:
            browser = await playwright.chromium.launch(args=list(CHROMIUM_ARGS))
        except Error as exc:
            return "Executable doesn't exist" in str(exc)
        await browser.close()
        return False


@pytest.fixture(scope="module")
def chromium_available(tmp_path_factory: pytest.TempPathFactory) -> None:
    """Skips where Chromium is not installed. A renderer that fails with Chromium present is a
    failure, not a skip: otherwise a broken renderer would pass every test here by skipping it."""
    if asyncio.run(_chromium_is_missing()):
        pytest.skip("Chromium is not installed here.")
    _render("<!doctype html><p>probe</p>", tmp_path_factory.mktemp("probe") / "probe.pdf")


class _Beacon(BaseHTTPRequestHandler):
    hits: list[str] = []

    def do_GET(self) -> None:  # noqa: N802 - http.server API
        _Beacon.hits.append(self.path)
        self.send_response(200)
        self.end_headers()

    def log_message(self, *_args: object) -> None:
        return


def test_the_renderer_never_reaches_the_network(chromium_available: None, tmp_path: Path) -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 0), _Beacon)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    origin = f"http://127.0.0.1:{server.server_address[1]}"
    _Beacon.hits.clear()
    body = (
        f'<div class="draft-print-root"><p>Offline.</p><img src="{origin}/img">'
        f'<link rel="stylesheet" href="{origin}/sheet"><iframe src="{origin}/frame"></iframe>'
        f'<script src="{origin}/script"></script><meta http-equiv="refresh" content="0;url={origin}/nav">'
        f'<div style="background:url({origin}/bg)">x</div></div>'
    )
    css = f'@import url("{origin}/import"); p {{ background: url({origin}/css); }}'
    try:
        _render(print_document_html(_source(body_html=body, css=css), ""), tmp_path / "out.pdf")
    finally:
        server.shutdown()

    assert _Beacon.hits == []
    # The refresh and the frame were stopped in place: the user's page printed.
    text = "".join(page.extract_text() for page in PdfReader(tmp_path / "out.pdf").pages)
    assert "Offline." in text


def test_renders_tagged_pages_with_bundled_fonts_on_the_css_paper(chromium_available: None, tmp_path: Path) -> None:
    body = (
        '<div class="draft-print-root"><h1>Synthetic Lease</h1>'
        '<p style="font-family:\'Plus Jakarta Sans\'">Rent is due monthly.</p>'
        '<h2>Term</h2><p>Twelve months.</p></div>'
    )
    css = "@page { size: 612pt 1008pt; margin: 0.5in; }"
    destination = tmp_path / "lease.pdf"

    _render(print_document_html(_source(body_html=body, css=css), bundled_font_css()), destination)

    with pikepdf.open(destination) as pdf:
        assert len(pdf.pages) == 1
        assert [round(float(value)) for value in pdf.pages[0].mediabox] == [0, 0, 612, 1008]
        assert "/StructTreeRoot" in pdf.Root
        with pdf.open_outline() as outline:
            assert [item.title for item in outline.root] == ["Synthetic Lease"]
        fonts = {
            str(font.get("/BaseFont")): font.Subtype
            for page in pdf.pages
            for font in page.resources.Font.values()
        }
        jakarta = [name for name in fonts if "PlusJakartaSans" in name]
        assert jakarta, fonts
        # A static face embeds as a TrueType subset, not Type 3 outlines.
        assert all(fonts[name] == pikepdf.Name.Type0 for name in jakarta)


def test_every_face_the_text_uses_is_loaded_before_the_pages_print(chromium_available: None, tmp_path: Path) -> None:
    body = (
        '<div class="draft-print-root" style="font-family:\'Plus Jakarta Sans\'">'
        "<p>Plain, <strong>bold</strong>, <em>italic</em>, and <strong><em>both</em></strong>.</p>"
        "<pre><code style=\"font-family:'JetBrains Mono'\">return offline</code></pre></div>"
    )
    destination = tmp_path / "faces.pdf"

    _render(print_document_html(_source(body_html=body, css=""), bundled_font_css()), destination)

    with pikepdf.open(destination) as pdf:
        fonts = {
            str(font.get("/BaseFont")).split("+", 1)[-1]: font.Subtype
            for page in pdf.pages
            for font in page.resources.Font.values()
        }
    assert {
        "PlusJakartaSans-Regular",
        "PlusJakartaSans-Bold",
        "PlusJakartaSans-Italic",
        "PlusJakartaSans-BoldItalic",
        "JetBrainsMono-Regular",
    } <= set(fonts), fonts
    assert all(subtype == pikepdf.Name.Type0 for subtype in fonts.values()), fonts


def test_markup_cannot_run_scripts_even_without_the_page_policy(chromium_available: None, tmp_path: Path) -> None:
    # print_document_html adds a policy that blocks scripts; the renderer also
    # turns JavaScript off on its own.
    document = (
        "<!doctype html><p id=\"note\">Unchanged.</p>"
        "<script>document.getElementById('note').textContent = 'Script ran.'</script>"
    )

    _render(document, tmp_path / "out.pdf")

    text = PdfReader(tmp_path / "out.pdf").pages[0].extract_text()
    assert "Unchanged." in text
    assert "Script ran." not in text


def test_a_long_document_is_not_cut_off_by_a_step_timeout(chromium_available: None, tmp_path: Path) -> None:
    paragraphs = "".join(f"<p>Clause {index}: the tenant keeps the premises in repair.</p>" for index in range(4000))
    destination = tmp_path / "long.pdf"

    _render(print_document_html(_source(body_html=f"<div>{paragraphs}</div>"), ""), destination)

    with pikepdf.open(destination) as pdf:
        assert len(pdf.pages) > 50


def _drawn_glyphs(path: Path) -> set[tuple[str, str, int]]:
    """(font, character, glyph id) for every character the PDF draws, read
    from each font's ToUnicode map. Chromium keeps the font's own glyph ids
    (CIDToGIDMap /Identity), so a stylistic alternate shows as another id."""
    drawn = set()
    with pikepdf.open(path) as pdf:
        for page in pdf.pages:
            for font in page.resources.Font.values():
                face = str(font.BaseFont).split("+", 1)[-1]
                cmap = font.ToUnicode.read_bytes().decode("latin-1")
                for block in re.findall(r"beginbfchar(.*?)endbfchar", cmap, re.S):
                    for cid, text in re.findall(r"<(\w+)>\s*<(\w+)>", block):
                        drawn.add((face, bytes.fromhex(text).decode("utf-16-be"), int(cid, 16)))
                for block in re.findall(r"beginbfrange(.*?)endbfrange", cmap, re.S):
                    for first, last, start in re.findall(r"<(\w+)>\s*<(\w+)>\s*<(\w+)>", block):
                        for offset in range(int(last, 16) - int(first, 16) + 1):
                            drawn.add((face, chr(int(start, 16) + offset), int(first, 16) + offset))
    return drawn


def test_the_page_font_settings_never_swap_letters_for_look_alikes(
    chromium_available: None, tmp_path: Path
) -> None:
    # The app's body asks for stylistic sets ("cv01", "ss01") that the web
    # copies of its fonts leave out, so on screen they change nothing. The
    # bundled static faces have them, and Plus Jakarta Sans's ss01 draws a, g,
    # m, n, and u as shapes that read as Cyrillic.
    # "office affidavits" would also show a ligature rule lost to this one.
    sentence = "The quick brown fox jumps over the lazy dog."
    body = (
        "<div class=\"draft-print-root\" style=\"font-family:'Plus Jakarta Sans'\">"
        "<h1>Summary of Findings</h1><p>Office affidavits</p>"
        f"<p>{sentence} <strong>{sentence}</strong> <em>{sentence}</em></p>"
        f"<pre><code style=\"font-family:'JetBrains Mono'\">{sentence} 0O 1lI</code></pre></div>"
    )
    page_css = 'body { font-feature-settings: "cv01", "ss01"; }'
    default_letters = tmp_path / "default.pdf"
    exported = tmp_path / "exported.pdf"

    _render(print_document_html(_source(body_html=body, css=""), bundled_font_css()), default_letters)
    _render(print_document_html(_source(body_html=body, css=page_css), bundled_font_css()), exported)

    assert _drawn_glyphs(exported) == _drawn_glyphs(default_letters)
    text = " ".join(PdfReader(exported).pages[0].extract_text().split())
    assert "Summary of Findings" in text
    assert "Office affidavits" in text
    assert "The quick brown fox jumps over the lazy dog." in text


# --- One running browser for every export -------------------------------------


class CountingLaunch:
    """Launches real Chromium and remembers each browser it started."""

    def __init__(self) -> None:
        self.browsers: list = []

    async def __call__(self, playwright):  # noqa: ANN001, ANN204 - playwright objects
        browser = await playwright.chromium.launch(args=list(CHROMIUM_ARGS))
        self.browsers.append(browser)
        return browser


_LETTER = "<!doctype html><p>Synthetic notice of renewal.</p>"


def _with_renderer(scenario):  # noqa: ANN001, ANN202
    launch = CountingLaunch()

    async def run() -> None:
        renderer = ChromiumRenderer(launch=launch)
        try:
            await scenario(renderer, launch)
        finally:
            # Bounded, so a renderer that cannot stop fails the test instead of hanging it.
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())
    return launch


def test_a_second_export_reuses_the_running_browser(chromium_available: None, tmp_path: Path) -> None:
    async def scenario(renderer: ChromiumRenderer, launch: CountingLaunch) -> None:
        await renderer.render(_LETTER, tmp_path / "first.pdf")
        await renderer.render(_LETTER, tmp_path / "second.pdf")

    launch = _with_renderer(scenario)

    assert len(launch.browsers) == 1
    for name in ("first.pdf", "second.pdf"):
        assert "Synthetic notice of renewal." in PdfReader(tmp_path / name).pages[0].extract_text()


def test_each_export_gets_its_own_context_and_leaves_none_open(chromium_available: None, tmp_path: Path) -> None:
    seen = []

    async def scenario(renderer: ChromiumRenderer, launch: CountingLaunch) -> None:
        await renderer.render(_LETTER, tmp_path / "first.pdf")
        seen.append(list(launch.browsers[0].contexts))
        await renderer.render(_LETTER, tmp_path / "second.pdf")
        seen.append(list(launch.browsers[0].contexts))

    _with_renderer(scenario)

    assert seen == [[], []]


def test_a_browser_that_went_away_is_replaced(chromium_available: None, tmp_path: Path) -> None:
    async def scenario(renderer: ChromiumRenderer, launch: CountingLaunch) -> None:
        await renderer.render(_LETTER, tmp_path / "first.pdf")
        await launch.browsers[0].close()
        await renderer.render(_LETTER, tmp_path / "second.pdf")

    launch = _with_renderer(scenario)

    assert len(launch.browsers) == 2
    assert "Synthetic notice of renewal." in PdfReader(tmp_path / "second.pdf").pages[0].extract_text()


def test_a_canceled_export_leaves_no_open_context(chromium_available: None, tmp_path: Path) -> None:
    paragraphs = "".join(f"<p>Clause {index}: the tenant keeps the premises in repair.</p>" for index in range(20000))
    long_document = print_document_html(_source(body_html=f"<div>{paragraphs}</div>"), "")
    left_open = []

    async def scenario(renderer: ChromiumRenderer, launch: CountingLaunch) -> None:
        job = asyncio.create_task(renderer.render(long_document, tmp_path / "long.pdf"))
        for _ in range(500):
            if launch.browsers and launch.browsers[0].contexts:
                break
            await asyncio.sleep(0.01)
        job.cancel()
        with pytest.raises(asyncio.CancelledError):
            await job
        await asyncio.sleep(0.1)
        left_open.extend(launch.browsers[0].contexts)
        await renderer.render(_LETTER, tmp_path / "next.pdf")

    launch = _with_renderer(scenario)

    assert left_open == []
    assert len(launch.browsers) == 1
    assert "Synthetic notice of renewal." in PdfReader(tmp_path / "next.pdf").pages[0].extract_text()


def test_closing_the_renderer_stops_its_browser(chromium_available: None, tmp_path: Path) -> None:
    launch = CountingLaunch()

    async def run() -> None:
        renderer = ChromiumRenderer(launch=launch)
        await renderer.render(_LETTER, tmp_path / "letter.pdf")
        await renderer.close()

    asyncio.run(run())

    assert len(launch.browsers) == 1
    assert not launch.browsers[0].is_connected()


# --- Pictures travel beside the markup, not inside it ----------------------------

def _synthetic_jpeg() -> bytes:
    import io

    from PIL import Image, ImageDraw

    seal = Image.new("RGB", (96, 64), (243, 246, 244))
    ImageDraw.Draw(seal).rectangle((4, 4, 91, 59), outline=(33, 60, 63), width=3)
    buffer = io.BytesIO()
    seal.save(buffer, "JPEG", quality=80)
    return buffer.getvalue()


_JPEG = _synthetic_jpeg()
_PICTURES = "https://pictures.test"


def _swap(markup: str) -> tuple[str, dict[str, tuple[bytes, str]]]:
    """Swaps the pictures out as the renderer does, each named by a stand-in
    address in the order kept; returns the markup and what was kept."""
    pictures: dict[str, tuple[bytes, str]] = {}

    def keep(data: bytes, media_type: str) -> str:
        address = f"{_PICTURES}/{len(pictures)}"
        pictures[address] = (data, media_type)
        return address

    return "".join(pictures_by_address(markup, keep)), pictures


def _data_url(data: bytes, kind: str = "jpeg") -> str:
    import base64

    return f"data:image/{kind};base64,{base64.b64encode(data).decode()}"


def test_pictures_leave_the_markup_for_the_addresses_they_are_kept_at() -> None:
    seal = _data_url(_JPEG)
    document = (
        "<html><head><style>.x{background:url(data:image/png;base64,iVBORw0KGgo=)}</style></head><body>"
        f'<p><img alt="Seal" src="{seal}"></p><p><img src="{seal}" width="40"></p>'
        f'<p>Write src="{seal}" in the page to embed it.</p>'
        '<p><img src="data:image/svg+xml;utf8,%3Csvg%2F%3E"><img src="data:image/png;base64,not base64!"></p>'
        "</body></html>"
    )

    markup, pictures = _swap(document)

    assert markup.count(f'src="{_PICTURES}/0"') == 2
    assert pictures == {f"{_PICTURES}/0": (_JPEG, "image/jpeg")}
    # Text that only looks like a picture, pictures it cannot read, and the
    # stylesheet are left as they were.
    assert f'<p>Write src="{seal}" in the page to embed it.</p>' in markup
    assert 'src="data:image/svg+xml;utf8,%3Csvg%2F%3E"' in markup
    assert 'src="data:image/png;base64,not base64!"' in markup
    assert ".x{background:url(data:image/png;base64,iVBORw0KGgo=)}" in markup


def test_a_picture_reaches_the_pdf_byte_for_byte(chromium_available: None, tmp_path: Path) -> None:
    body = f'<div class="draft-print-root"><p>Seal below.</p><img src="{_data_url(_JPEG)}" width="120" height="120"></div>'
    destination = tmp_path / "seal.pdf"

    _render(print_document_html(_source(body_html=body), ""), destination)

    with pikepdf.open(destination) as pdf:
        images = [image for page in pdf.pages for image in page.get_images().values()]
        assert len(images) == 1
        assert images[0].Filter == pikepdf.Name.DCTDecode
        assert images[0].read_raw_bytes() == _JPEG


def _jpeg(color: tuple[int, int, int]) -> bytes:
    import io

    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", (48, 48), color).save(buffer, "JPEG", quality=80)
    return buffer.getvalue()


def _drawn(path: Path) -> list[bytes]:
    with pikepdf.open(path) as pdf:
        return [image.read_raw_bytes() for page in pdf.pages for image in page.get_images().values()]


def _pdf_text(path: Path) -> str:
    return "".join(page.extract_text() for page in PdfReader(path).pages)


def test_the_page_reads_no_file_on_the_server_but_its_own(chromium_available: None, tmp_path: Path) -> None:
    # The document and its pictures are files the page opens; nothing else on
    # the server can be read, however the markup asks for it.
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    secret = _jpeg((200, 30, 30))
    (elsewhere / "seal.jpg").write_bytes(secret)
    (elsewhere / "notes.html").write_text("<!doctype html><p>Server notes.</p>")
    (elsewhere / "sheet.css").write_text("p{color:red}")
    picture, page = (elsewhere / "seal.jpg").as_uri(), (elsewhere / "notes.html").as_uri()
    body = (
        f'<div class="draft-print-root"><p>The document stays.</p><img src="{picture}" width="60" height="60">'
        f'<img srcset="{picture} 1x" width="60" height="60"><img src="../elsewhere/seal.jpg" width="60">'
        f'<div style="background:url({picture});width:60px;height:60px"></div>'
        f'<iframe src="{page}"></iframe><object data="{page}"></object><embed src="{picture}">'
        f'<link rel="stylesheet" href="{(elsewhere / "sheet.css").as_uri()}">'
        f'<meta http-equiv="refresh" content="0;url={page}"></div>'
    )
    css = f"@import url({(elsewhere / 'sheet.css').as_uri()}); .draft-print-root{{background:url({picture})}}"

    _render(print_document_html(_source(body_html=body, css=css), ""), tmp_path / "out.pdf")

    assert "The document stays." in _pdf_text(tmp_path / "out.pdf")
    assert "Server notes." not in _pdf_text(tmp_path / "out.pdf")
    assert secret not in _drawn(tmp_path / "out.pdf")


def test_a_refresh_of_the_document_itself_leaves_it_in_place(chromium_available: None, tmp_path: Path) -> None:
    # The page opens its document once; a refresh to it, or to nothing (the
    # page itself), is answered in place rather than reloaded again and again.
    body = '<div class="draft-print-root"><meta http-equiv="refresh" content="0"><p>The document stays.</p></div>'

    _render(print_document_html(_source(body_html=body), ""), tmp_path / "stays.pdf")

    assert "The document stays." in _pdf_text(tmp_path / "stays.pdf")


def test_one_export_cannot_reach_another_exports_files_even_while_both_run(
    chromium_available: None, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # The blue export's files are kept on disk after it ends, so the red
    # export, printing beside another blue one, could open them if anything
    # but its own were allowed.
    kept: list[Path] = []
    monkeypatch.setattr(render_module, "_discard", lambda files: kept.append(files.folder))
    red, blue = _jpeg((200, 30, 30)), _jpeg((30, 30, 200))

    def illustrated(name: str, picture: bytes, extra: str = "") -> str:
        body = f'<div class="draft-print-root"><p>{name}</p><img src="{_data_url(picture)}" width="60" height="60">{extra}</div>'
        return print_document_html(_source(body_html=body), "")

    async def scenario(renderer: ChromiumRenderer, _launch: CountingLaunch) -> None:
        await renderer.render(illustrated("Blue", blue), tmp_path / "blue-first.pdf")
        [folder] = kept
        theirs = "".join(
            f'<img src="{path.as_uri()}" width="60" height="60">' for path in sorted(folder.iterdir())
        )
        await asyncio.gather(
            renderer.render(illustrated("Red", red, theirs), tmp_path / "red.pdf"),
            renderer.render(illustrated("Blue", blue), tmp_path / "blue.pdf"),
        )

    try:
        _with_renderer(scenario)
    finally:
        import shutil

        for folder in kept:
            shutil.rmtree(folder, ignore_errors=True)

    assert red in _drawn(tmp_path / "red.pdf")
    assert blue not in _drawn(tmp_path / "red.pdf")
    assert "Blue" in _pdf_text(tmp_path / "blue.pdf")
    assert red not in _drawn(tmp_path / "blue.pdf")


def test_a_link_never_carries_the_servers_folder_into_the_pdf(chromium_available: None, tmp_path: Path) -> None:
    # Relative addresses resolve as on a blank page, the way the browser's own
    # print surface had them: a link inside the document still jumps to its
    # heading, and nothing names the folder the export's files were in.
    body = (
        '<div class="draft-print-root"><p><a href="#terms">See the terms</a> <a href="other.html">other</a> '
        '<a href="/rooted">rooted</a> <a href="?q=1">query</a> <a href="https://example.test/lease">lease</a></p>'
        '<h2 id="terms" style="page-break-before:always">Terms</h2><p>Twelve months.</p></div>'
    )
    destination = tmp_path / "links.pdf"

    _render(print_document_html(_source(body_html=body), ""), destination)

    links = []
    with pikepdf.open(destination) as pdf:
        for page in pdf.pages:
            for annotation in page.get("/Annots", []):
                action = annotation.get("/A")
                links.append(str(action.URI) if action is not None and "/URI" in action else "inside")
    assert sorted(links) == ["https://example.test/lease", "inside"]
    assert b"file:" not in destination.read_bytes()
    assert str(tmp_path).encode() not in destination.read_bytes()


def test_the_content_policy_still_holds_on_the_page(
    chromium_available: None, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A bundled face is answered to the page as a font; the page's policy
    # keeps the markup from asking for one as a picture at all.
    asked: list[tuple[str, str]] = []
    refuse = render_module._refuse

    async def watching(route, **kwargs):  # noqa: ANN001, ANN003, ANN202
        asked.append((route.request.url, route.request.resource_type))
        await refuse(route, **kwargs)

    monkeypatch.setattr(render_module, "_refuse", watching)
    font = f"{FONT_ORIGIN}/{BUNDLED_FACES[0].file}"
    body = (
        f'<div class="draft-print-root" style="font-family:\'Plus Jakarta Sans\'"><p>Policy.</p>'
        f'<img src="{font}" width="60" height="60"></div>'
    )

    _render(print_document_html(_source(body_html=body), bundled_font_css()), tmp_path / "policy.pdf")

    assert (font, "font") in asked
    assert (font, "image") not in asked
    assert "Policy." in _pdf_text(tmp_path / "policy.pdf")


def _noise_png(side: int) -> bytes:
    import io
    import os

    from PIL import Image

    buffer = io.BytesIO()
    Image.frombytes("RGB", (side, side), os.urandom(side * side * 3)).save(buffer, "PNG", compress_level=1)
    return buffer.getvalue()


def test_neither_the_document_nor_its_pictures_travel_through_playwrights_driver(
    chromium_available: None, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Playwright's driver held about 60 times a document sent through it (a
    # 60 MB document: 3.7 GB) and about 6.6 times each picture answered
    # through it. The page opens the export's own files instead, so nothing
    # larger than a bundled face (about 0.4 MB as sent) crosses the driver.
    from playwright._impl import _transport

    sent: list[int] = []
    serialize = _transport.Transport.serialize_message

    def counted(self, message):  # noqa: ANN001, ANN202
        data = serialize(self, message)
        sent.append(len(data))
        return data

    monkeypatch.setattr(_transport.Transport, "serialize_message", counted)
    import base64

    chart = base64.b64encode(
        ('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><path d="M0 0 '
         + " ".join(f"L{i % 200} {(i * 37) % 100}" for i in range(150_000))
         + '" stroke="#336699" fill="none"/></svg>').encode()
    ).decode()
    photo = _noise_png(700)
    body = (
        '<div class="draft-print-root" style="font-family:\'Plus Jakarta Sans\'"><h1>Exhibits</h1>'
        f'<img src="data:image/svg+xml;base64,{chart}" width="200" height="100">'
        f'<img src="data:image/png;base64,{base64.b64encode(photo).decode()}" width="300"></div>'
    )
    document = print_document_html(_source(body_html=body), bundled_font_css())
    assert len(document) > 3_000_000

    _render(document, tmp_path / "exhibits.pdf")

    assert "Exhibits" in _pdf_text(tmp_path / "exhibits.pdf")
    assert len(_drawn(tmp_path / "exhibits.pdf")) >= 1
    assert max(sent) < 1_000_000, max(sent)


def test_a_browser_that_has_carried_a_lot_is_replaced_between_exports(chromium_available: None, tmp_path: Path) -> None:
    # Playwright's helper process keeps much of the memory that markup and
    # PDF bytes passed through it; a fresh browser gives it back. The fresh
    # one is started at once, so the next export still finds it running.
    launch = CountingLaunch()
    seen = []

    async def run() -> None:
        renderer = ChromiumRenderer(launch=launch, replace_after_bytes=1)
        try:
            await renderer.render(_LETTER, tmp_path / "first.pdf")
            await _eventually(lambda: len(launch.browsers) == 2 and launch.browsers[1].is_connected(), 60)
            seen.append([browser.is_connected() for browser in launch.browsers])
            # Two exports at once share the fresh browser; neither is cut off.
            await asyncio.gather(
                renderer.render(_LETTER, tmp_path / "second.pdf"),
                renderer.render(_LETTER, tmp_path / "third.pdf"),
            )
            await _eventually(lambda: len(launch.browsers) == 3 and launch.browsers[2].is_connected(), 60)
            seen.append([browser.is_connected() for browser in launch.browsers])
        finally:
            await renderer.close()

    asyncio.run(run())

    assert seen == [[False, True], [False, False, True]]
    assert not any(browser.is_connected() for browser in launch.browsers)
    for name in ("first.pdf", "second.pdf", "third.pdf"):
        assert "Synthetic notice of renewal." in PdfReader(tmp_path / name).pages[0].extract_text()


# --- Pictures are found by reading the markup as a browser does -----------------

_SEAL = _data_url(_JPEG)
_ADDRESS = f"{_PICTURES}/0"


@pytest.mark.parametrize(
    "tag",
    [
        '<img alt="Revenue > $1M" src="@">',
        '<img alt="a < b" title="x>y<z" src="@">',
        "<img src='@' alt='single quotes'>",
        '<IMG ALT="Upper case" SRC="@">',
        '<img src = "@" width="40">',
        '<img srcset="data:image/png;base64,iVBORw0KGgo= 2x" src="@">',
        '<img src="@"/>',
        '<a href="https://example.test/lease?a=1&amp;b=2"><img src="@" alt="Linked seal"></a>',
        '<table><tbody><tr><td>Seal</td><td><img src="@"></td></tr></tbody></table>',
        '<img data-src="data:image/jpeg;base64,AAAA" src="@" src="data:image/png;base64,iVBORw0KGgo=">',
    ],
)
def test_every_real_picture_moves_and_nothing_else_in_its_tag_changes(tag: str) -> None:
    body = f"<p>Before.</p>{tag.replace('@', _SEAL)}<p>After.</p>"

    markup, pictures = _swap(body)

    assert markup == f"<p>Before.</p>{tag.replace('@', _ADDRESS)}<p>After.</p>"
    assert pictures == {_ADDRESS: (_JPEG, "image/jpeg")}


def test_a_picture_written_with_character_references_is_read_as_the_browser_reads_it() -> None:
    encoded = _SEAL.replace("/", "&#47;").replace("data:", "data&colon;")

    markup, pictures = _swap(f'<img src="{encoded}">')

    assert markup == f'<img src="{_ADDRESS}">'
    assert pictures == {_ADDRESS: (_JPEG, "image/jpeg")}


def test_markup_that_only_looks_like_a_picture_is_left_byte_for_byte() -> None:
    picture = f'<img src="{_SEAL}">'
    body = (
        f"<style>.stamp::before{{content:'{picture}'}}</style>"
        f"<textarea>{picture}</textarea>"
        f"<!-- {picture} -->"
        f"<title>{picture}</title>"
        f'<script type="text/plain">{picture}</script>'
        f"<xmp>{picture}</xmp><noembed>{picture}</noembed><iframe>{picture}</iframe>"
        f'<p title="{html_escape(picture)}">Write {html_escape(picture)} to embed it.</p>'
        f"<plaintext>{picture}"
    )

    markup, pictures = _swap(body)

    assert markup == body
    assert pictures == {}


def html_escape(text: str) -> str:
    import html

    return html.escape(text)


def test_only_raster_pictures_move_and_each_keeps_its_own_type() -> None:
    data = _SEAL.split(",", 1)[1]
    body = (
        f'<img src="data:image/jpeg;base64,{data}"><img src="data:image/png;base64,{data}">'
        f'<img src="data:IMAGE/GIF;BASE64,{data}"><img src="data:image/webp;base64,{data}">'
        f'<img src="data:image/svg+xml;base64,{data}"><img src="data:text/html;base64,{data}">'
        f'<img src="data:image/x-icon;base64,{data}">'
    )

    markup, pictures = _swap(body)

    assert sorted(pictures.values()) == sorted(
        [(_JPEG, "image/jpeg"), (_JPEG, "image/png"), (_JPEG, "image/gif"), (_JPEG, "image/webp")]
    )
    # Anything else stays where it was, as a data: address.
    for kept in ("image/svg+xml", "text/html", "image/x-icon"):
        assert f'src="data:{kept};base64,{data}"' in markup
    assert markup.count(f'src="{_PICTURES}/') == 4


def test_one_picture_used_many_times_has_one_address_and_twenty_pictures_have_twenty() -> None:
    import base64

    seals = [_SEAL] * 30
    others = [f"data:image/png;base64,{base64.b64encode(bytes([index]) * 64).decode()}" for index in range(20)]
    body = "".join(f'<p><img src="{src}"></p>' for src in seals + others)

    markup, pictures = _swap(body)

    assert len(pictures) == 21
    assert markup.count(f'src="{_ADDRESS}"') == 30
    assert "data:" not in markup


def test_a_picture_without_a_source_or_with_an_unquoted_one_is_read_as_the_browser_reads_it() -> None:
    # An unquoted value is whole, whatever letters it starts and ends with;
    # a picture element with no src does not stop the others from moving.
    letters = "data:image/png;base64,AAAd"
    body = f'<img alt="Empty frame"><img src={_SEAL} alt=seal><img src={letters}>'

    markup, pictures = _swap(body)

    assert markup == f'<img alt="Empty frame"><img src={_ADDRESS} alt=seal><img src={_PICTURES}/1>'
    assert pictures == {_ADDRESS: (_JPEG, "image/jpeg"), f"{_PICTURES}/1": (b"\x00\x00\x1d", "image/png")}


def test_nothing_after_plaintext_is_a_picture_even_past_a_closing_tag() -> None:
    # A browser reads everything after <plaintext> as text to the end of the
    # markup; nothing closes it.
    body = f'<p>Exhibit</p><plaintext>Raw notes</plaintext><img src="{_SEAL}">'

    markup, pictures = _swap(body)

    assert (markup, pictures) == (body, {})


def test_picture_data_a_browser_would_refuse_is_left_as_written() -> None:
    # Only ASCII whitespace may sit inside base64 data; any other stray
    # character makes a browser refuse the picture, so it is not moved.
    body = '<img src="data:image/png;base64,iVBORw0KGgo=!"><img src="data:image/jpeg;base64,AA*AA">'

    markup, pictures = _swap(body)

    assert (markup, pictures) == (body, {})


def test_a_thousand_page_document_is_read_in_a_moment() -> None:
    import time

    paragraph = (
        '<p class="document-paragraph">Clause {i}: the <strong>tenant</strong> keeps the premises '
        'in <em>good repair</em> &amp; returns them as received, <span class="document-blank">______</span>.</p>'
    )
    pages = "".join(
        f'<section class="document-page"><h2>Section {page}</h2>'
        + "".join(paragraph.format(i=page * 9 + line) for line in range(9))
        + "</section>"
        for page in range(1000)
    )
    body = f'<div class="draft-print-pages">{pages}<p><img src="{_SEAL}"></p></div>'

    started = time.perf_counter()
    markup, pictures = _swap(body)
    elapsed = time.perf_counter() - started

    assert len(body) > 1_500_000
    assert markup == body.replace(_SEAL, _ADDRESS)
    assert list(pictures) == [_ADDRESS]
    assert elapsed < 1.0, f"{elapsed:.2f} s"


# --- A navigation never leaves the document -----------------------------------------


class _FakeRequest:
    def __init__(self, url: str, *, navigation: bool, method: str = "GET") -> None:
        self.url = url
        self.method = method
        self._navigation = navigation

    def is_navigation_request(self) -> bool:
        return self._navigation


class _FakeRoute:
    def __init__(self, request: _FakeRequest) -> None:
        self.request = request
        self.answers: list[tuple[str, dict]] = []

    async def fulfill(self, **answer: object) -> None:
        self.answers.append(("fulfill", answer))

    async def abort(self, reason: str) -> None:
        self.answers.append(("abort", {"reason": reason}))

    async def continue_(self) -> None:
        self.answers.append(("continue", {}))


_OWN = "file:///exports/pdf-1/render-a"
_DOCUMENT, _PICTURE = f"{_OWN}/document.html", f"{_OWN}/picture-0.jpg"


def _own_files() -> render_module._ExportFiles:
    return render_module._ExportFiles(Path("/exports/pdf-1/render-a"), _DOCUMENT, frozenset({_PICTURE}))


def _answers(files: render_module._ExportFiles, *requests: tuple[str, bool, str]) -> list[str]:
    answered = []
    for url, navigation, method in requests:
        route = _FakeRoute(_FakeRequest(url, navigation=navigation, method=method))
        asyncio.run(render_module._refuse(route, files))
        [(kind, answer)] = route.answers
        answered.append(kind if kind != "fulfill" else f"fulfill {answer['status']}")
    return answered


def test_the_page_opens_its_own_document_once_and_reads_only_its_own_pictures() -> None:
    files = _own_files()
    other = "file:///exports/pdf-2/render-b"
    font = f"{FONT_ORIGIN}/{BUNDLED_FACES[0].file}"

    assert _answers(
        files,
        (_DOCUMENT, True, "GET"),
        (_DOCUMENT, True, "GET"),  # a refresh of the page itself
        (_PICTURE, False, "GET"),
        (_PICTURE, False, "GET"),
        (_PICTURE, True, "GET"),  # opened as a page, not shown as a picture
        (_PICTURE, False, "POST"),
        (f"{other}/picture-0.jpg", False, "GET"),
        (f"{other}/document.html", True, "GET"),
        (f"{_OWN}/picture-1.jpg", False, "GET"),
        ("file:///etc/hosts", False, "GET"),
        (_DOCUMENT, False, "GET"),  # the document asked for as a picture or a sheet
        (font, True, "GET"),
        ("https://example.invalid/tracker.gif", False, "GET"),
    ) == [
        "continue", "fulfill 204", "continue", "continue", "fulfill 204", "abort", "abort", "fulfill 204",
        "abort", "abort", "abort", "fulfill 204", "abort",
    ]


def test_a_bundled_face_is_served_as_a_font_the_browser_may_not_reinterpret() -> None:
    route = _FakeRoute(_FakeRequest(f"{FONT_ORIGIN}/{BUNDLED_FACES[0].file}", navigation=False))

    asyncio.run(render_module._refuse(route, _own_files()))

    [(kind, answer)] = route.answers
    assert kind == "fulfill"
    assert answer["status"] == 200
    assert answer["body"] == (FONT_DIR / BUNDLED_FACES[0].file).read_bytes()
    assert answer["content_type"] == "font/ttf"
    assert answer["headers"]["X-Content-Type-Options"] == "nosniff"


class TargetClosedError(Exception):
    """Named as Playwright names the error of a page, context, or browser that has closed."""


class _ClosingRoute(_FakeRoute):
    def __init__(self, request: _FakeRequest, error: Exception) -> None:
        super().__init__(request)
        self.error = error

    async def fulfill(self, **answer: object) -> None:
        raise self.error

    async def abort(self, reason: str) -> None:
        raise self.error

    async def continue_(self) -> None:
        raise self.error


@pytest.mark.parametrize("url", [_PICTURE, f"{FONT_ORIGIN}/{BUNDLED_FACES[0].file}", "https://example.invalid/tracker.gif"])
def test_an_answer_that_races_its_page_closing_is_dropped_quietly(url: str) -> None:
    route = _ClosingRoute(_FakeRequest(url, navigation=False), TargetClosedError("Target page, context or browser has been closed"))
    heard: list[None] = []

    asyncio.run(render_module._refuse(route, _own_files(), lambda: heard.append(None)))

    assert len(heard) == 1


def test_any_other_failure_to_answer_still_surfaces() -> None:
    route = _ClosingRoute(_FakeRequest(_PICTURE, navigation=False), RuntimeError("protocol error"))

    with pytest.raises(RuntimeError, match="protocol error"):
        asyncio.run(render_module._refuse(route, _own_files()))


# --- The running browser's life ---------------------------------------------------


def _process_state(pid: int) -> str:
    import subprocess

    return subprocess.run(["ps", "-o", "stat=", "-p", str(pid)], capture_output=True, text=True).stdout.strip()


def _alive(pid: int) -> bool:
    state = _process_state(pid)
    return bool(state) and not state.startswith("Z")


def _children() -> set[int]:
    """Processes this test process started that are still running."""
    import os
    import subprocess

    lister = subprocess.Popen(["ps", "-A", "-o", "pid=,ppid=,stat="], stdout=subprocess.PIPE, text=True)
    listing, _ = lister.communicate()
    rows = (line.split() for line in listing.splitlines())
    return {
        int(pid)
        for pid, ppid, state, *_ in rows
        if int(ppid) == os.getpid() and not state.startswith("Z") and int(pid) != lister.pid
    }


async def _chromium_pid(browser) -> int:  # noqa: ANN001 - playwright Browser
    session = await browser.new_browser_cdp_session()
    info = await session.send("SystemInfo.getProcessInfo")
    await session.detach()
    return next(process["id"] for process in info["processInfo"] if process["type"] == "browser")


async def _eventually(condition, seconds: float = 30) -> None:  # noqa: ANN001
    """Waits for `condition`; the bound only ends a test that is broken."""
    for _ in range(int(seconds / 0.02)):
        if condition():
            return
        await asyncio.sleep(0.02)
    raise AssertionError("condition never held")


def _long_document() -> str:
    paragraphs = "".join(f"<p>Clause {index}: the tenant keeps the premises in repair.</p>" for index in range(20000))
    return print_document_html(_source(body_html=f"<div>{paragraphs}</div>"), "")


def test_a_hung_browser_is_killed_and_the_next_export_starts_a_new_one(
    chromium_available: None, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import os
    import signal
    import time

    # Short, so the stopped browser's context close gives up quickly; the
    # shipped bound again for the fresh browser, whose first context may take
    # longer than this on a busy machine.
    shipped = render_module._CONTEXT_CLOSE_SECONDS
    monkeypatch.setattr(render_module, "_CONTEXT_CLOSE_SECONDS", 0.5)
    long_document = _long_document()
    timings: dict[str, float] = {}
    hung: list[int] = []

    async def scenario(renderer: ChromiumRenderer, launch: CountingLaunch) -> None:
        await renderer.render(_LETTER, tmp_path / "first.pdf")
        pid = await _chromium_pid(launch.browsers[0])
        job = asyncio.create_task(renderer.render(long_document, tmp_path / "hung.pdf"))
        await _eventually(lambda: bool(launch.browsers[0].contexts))
        os.killpg(pid, signal.SIGSTOP)
        hung.append(pid)
        try:
            started = time.monotonic()
            job.cancel()
            with pytest.raises(asyncio.CancelledError):
                await asyncio.wait_for(job, 10)
            timings["cancel"] = time.monotonic() - started
            monkeypatch.setattr(render_module, "_CONTEXT_CLOSE_SECONDS", shipped)
            started = time.monotonic()
            await asyncio.wait_for(renderer.render(_LETTER, tmp_path / "next.pdf"), 60)
            timings["next"] = time.monotonic() - started
            await _eventually(lambda: not _alive(pid))
        finally:
            # macOS answers EPERM, not ESRCH, for a group that has just died.
            with suppress(ProcessLookupError, PermissionError):
                os.killpg(pid, signal.SIGKILL)

    before = _children()
    launch = _with_renderer(scenario)

    assert timings["cancel"] < 3
    assert len(launch.browsers) == 2
    assert "Synthetic notice of renewal." in PdfReader(tmp_path / "next.pdf").pages[0].extract_text()
    assert not _alive(hung[0])
    assert _children() - before == set()


def test_canceling_an_export_while_the_browser_starts_leaves_nothing_behind(
    chromium_available: None, tmp_path: Path
) -> None:
    gate = asyncio.Event()
    started = asyncio.Event()
    browsers: list = []
    starts: list = []

    async def slow_launch(playwright):  # noqa: ANN001, ANN202
        starts.append(playwright)
        started.set()
        await gate.wait()
        browser = await playwright.chromium.launch(args=list(CHROMIUM_ARGS))
        browsers.append(browser)
        return browser

    before = _children()
    seen: dict[str, object] = {}

    async def run() -> None:
        renderer = ChromiumRenderer(launch=slow_launch)
        try:
            job = asyncio.create_task(renderer.render(_LETTER, tmp_path / "canceled.pdf"))
            await asyncio.wait_for(started.wait(), 10)
            job.cancel()
            with pytest.raises(asyncio.CancelledError):
                await job
            gate.set()
            # The start that was under way finishes and is kept for the next export.
            await renderer.render(_LETTER, tmp_path / "next.pdf")
            seen["browsers"] = len(browsers)
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())

    # One driver and one browser were started: the canceled start was not
    # thrown away with its driver still running.
    assert len(starts) == 1
    assert seen["browsers"] == 1
    assert not browsers[0].is_connected()
    assert _children() - before == set()


def test_closing_the_renderer_while_its_browser_starts_stops_what_started(chromium_available: None) -> None:
    gate = asyncio.Event()
    started = asyncio.Event()
    browsers: list = []

    async def slow_launch(playwright):  # noqa: ANN001, ANN202
        started.set()
        await gate.wait()
        browser = await playwright.chromium.launch(args=list(CHROMIUM_ARGS))
        browsers.append(browser)
        return browser

    before = _children()

    async def run() -> None:
        renderer = ChromiumRenderer(launch=slow_launch)
        warming = asyncio.create_task(renderer.warm())
        await asyncio.wait_for(started.wait(), 10)
        # As the app does at shutdown: the warm-up is canceled, then the renderer closed.
        warming.cancel()
        with suppress(asyncio.CancelledError):
            await warming
        closing = asyncio.create_task(renderer.close())
        await asyncio.sleep(0.05)
        gate.set()
        await asyncio.wait_for(closing, 30)

    asyncio.run(run())

    assert [browser.is_connected() for browser in browsers] in ([], [False])
    assert _children() - before == set()


# Fakes for what real Chromium cannot be made to do on cue.

# Process ids no system hands out, so nothing a fake lists can be signalled.
_FAKE_PID = 10**9


@pytest.fixture(autouse=True)
def _made_up_processes_are_never_asked_about(monkeypatch: pytest.MonkeyPatch) -> None:
    """The fake browsers' process ids are made up; the memory guard is not
    sent to the system for them."""
    real = render_module._resident_bytes
    monkeypatch.setattr(render_module, "_resident_bytes", lambda pid: None if pid >= _FAKE_PID else real(pid))


class _FakeSession:
    def __init__(self, context: "_FakeContext") -> None:
        self.context = context

    async def send(self, method: str, _params: dict | None = None) -> dict:
        browser = self.context.browser
        if method == "Page.printToPDF":
            await browser.printing(self.context.number)
            return {"stream": "1"}
        if method == "IO.read":
            await browser.step_ends("stream")
            return {"data": "%PDF-1.7 fake", "eof": True}
        return {}


class _FakePage:
    def __init__(self, context: "_FakeContext") -> None:
        self.context = context

    def set_default_timeout(self, _ms: float) -> None:
        return None

    async def goto(self, url: str, **_kwargs: object) -> None:
        # As Chromium does: the page reads its document from the export's own folder.
        from urllib.parse import unquote, urlparse

        document = Path(unquote(urlparse(url).path))
        browser = self.context.browser
        browser.opened_files.append((document, document.parent.stat().st_mode & 0o777))
        browser.files_seen = sorted(document.parent.iterdir())
        browser.loading_now.add(self.context.number)
        try:
            await browser.step_ends("load")
        finally:
            browser.loading_now.discard(self.context.number)

    async def evaluate(self, *_args: object) -> bool:
        return True


class _FakeContext:
    def __init__(self, browser: "_FakeBrowser", number: int) -> None:
        self.browser = browser
        self.number = number

    async def route(self, *_args: object) -> None:
        return None

    async def new_page(self) -> _FakePage:
        # As in Chromium: each page gets a renderer process of its own.
        self.browser.renderers[self.number] = 0.0
        return _FakePage(self)

    async def new_cdp_session(self, _page: _FakePage) -> _FakeSession:
        return _FakeSession(self)

    async def close(self) -> None:
        await self.browser.step_ends("context_close")
        self.browser.renderers.pop(self.number, None)
        if self.number in self.browser.stuck_contexts:
            raise RuntimeError("context would not close")


class _FakeBrowserSession:
    """The browser's own protocol session: it lists the browser's processes
    and the processor time each has used, unless the browser has stopped
    answering. Every renderer loading or printing (and not idle) has used one
    more second each time; as in Chromium, a renderer does little else."""

    def __init__(self, browser: "_FakeBrowser") -> None:
        self.browser = browser

    async def send(self, method: str, _params: dict | None = None) -> dict:
        assert method == "SystemInfo.getProcessInfo"
        browser = self.browser
        if browser.driver_lost:
            raise Exception("Connection closed while reading from the driver")  # noqa: TRY002 - Playwright's own type
        # A browser that does not answer (stopped, or its pipe busy with a
        # large message) answers questions already asked once it does again.
        await browser.answering.wait()
        browser.questions += 1
        for number in browser.renderers:
            if browser.working and number in browser.printing_now | browser.loading_now and number not in browser.idle:
                browser.renderers[number] += 1.0
        renderers = [
            {"type": "renderer", "id": _FAKE_PID + number, "cpuTime": used} for number, used in browser.renderers.items()
        ]
        return {"processInfo": [{"type": "browser", "id": _FAKE_PID, "cpuTime": 1.0}, *renderers, *browser.helpers]}

    async def detach(self) -> None:
        return None


class _FakeBrowser:
    """A browser whose contexts print when told to, and that can go away,
    stop answering, have renderers that do no work, hold a step, or lose
    its driver."""

    def __init__(self, stuck_contexts: frozenset[int] = frozenset()) -> None:
        self.stuck_contexts = stuck_contexts
        self.opened = 0
        self.connected = True
        self.closed = False
        self.print_started: dict[int, asyncio.Event] = {}
        self.print_may_end: dict[int, asyncio.Event] = {}
        self._handlers: list = []
        self.answering = asyncio.Event()
        self.answering.set()
        self.working = True
        self.idle: set[int] = set()  # contexts whose renderer does no work
        self.renderers: dict[int, float] = {}  # context -> its renderer's processor seconds
        self.helpers: list[dict] = []  # other processes, such as the GPU helper
        self.held: dict[str, asyncio.Event] = {}  # steps that wait until let go
        self.driver_lost = False
        self.questions = 0
        self.sessions = 0
        self.printing_now: set[int] = set()
        self.loading_now: set[int] = set()
        self.prints_wait = True  # each print waits for print_may_end
        self.opened_files: list[tuple[Path, int]] = []  # each document a page opened, and its folder's mode
        self.files_seen: list[Path] = []  # what the last page's folder held when it opened

    @property
    def answers(self) -> bool:
        return self.answering.is_set()

    @answers.setter
    def answers(self, answers: bool) -> None:
        if answers:
            self.answering.set()
        else:
            self.answering.clear()

    async def new_browser_cdp_session(self) -> _FakeBrowserSession:
        self.sessions += 1
        return _FakeBrowserSession(self)

    async def step_ends(self, step: str) -> None:
        if step in self.held:
            await self.held[step].wait()

    def lose_driver(self) -> None:
        """As when Playwright's driver process is killed: every call still
        waiting, and every later one, fails with a plain Exception."""
        self.driver_lost = True
        for ended in self.print_may_end.values():
            ended.set()

    def on(self, event: str, handler) -> None:  # noqa: ANN001
        if event == "disconnected":
            self._handlers.append(handler)

    def is_connected(self) -> bool:
        return self.connected

    async def new_context(self, **_options: object) -> _FakeContext:
        self.opened += 1
        self.print_started[self.opened] = asyncio.Event()
        self.print_may_end[self.opened] = asyncio.Event()
        return _FakeContext(self, self.opened)

    async def printing(self, number: int) -> None:
        self.print_started[number].set()
        self.printing_now.add(number)
        try:
            if self.prints_wait:
                await self.print_may_end[number].wait()
        finally:
            self.printing_now.discard(number)
        if self.driver_lost:
            raise Exception("Page.printToPDF: Connection closed while reading from the driver")  # noqa: TRY002

    def went_away(self) -> None:
        self.connected = False
        for handler in self._handlers:
            handler(self)

    async def close(self) -> None:
        self.closed = True
        if self.connected:
            self.went_away()


def test_a_context_that_will_not_close_never_cuts_off_another_export(tmp_path: Path) -> None:
    browsers: list[_FakeBrowser] = []

    async def launch(_playwright):  # noqa: ANN001, ANN202
        browsers.append(_FakeBrowser(stuck_contexts=frozenset({1}) if not browsers else frozenset()))
        return browsers[-1]

    async def run() -> None:
        renderer = ChromiumRenderer(launch=launch)
        try:
            first = asyncio.create_task(renderer.render(_LETTER, tmp_path / "first.pdf"))
            # The first export has the first context (the one that will not close).
            await _eventually(lambda: bool(browsers) and browsers[0].opened == 1)
            second = asyncio.create_task(renderer.render(_LETTER, tmp_path / "second.pdf"))
            await _eventually(lambda: browsers[0].opened == 2)
            browser = browsers[0]
            browser.print_may_end[1].set()
            await asyncio.wait_for(first, 30)
            # The first export's context would not close: its browser is not
            # trusted with new exports, but the second export finishes in it.
            assert not browser.closed
            browser.print_may_end[2].set()
            await asyncio.wait_for(second, 30)
            await _eventually(lambda: browser.closed)
            third = asyncio.create_task(renderer.render(_LETTER, tmp_path / "third.pdf"))
            await _eventually(lambda: len(browsers) == 2 and browsers[1].opened == 1)
            browsers[1].print_may_end[1].set()
            await asyncio.wait_for(third, 30)
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())

    assert (tmp_path / "second.pdf").read_bytes() == b"%PDF-1.7 fake"
    assert (tmp_path / "third.pdf").read_bytes() == b"%PDF-1.7 fake"


def test_a_browser_that_dies_while_printing_fails_the_export_at_once(tmp_path: Path) -> None:
    import time

    browsers: list[_FakeBrowser] = []

    async def launch(_playwright):  # noqa: ANN001, ANN202
        browsers.append(_FakeBrowser())
        return browsers[-1]

    outcome: dict[str, object] = {}

    async def run() -> None:
        renderer = ChromiumRenderer(launch=launch)
        try:
            job = asyncio.create_task(renderer.render(_LETTER, tmp_path / "lost.pdf"))
            await _eventually(lambda: bool(browsers) and 1 in browsers[0].print_started)
            await asyncio.wait_for(browsers[0].print_started[1].wait(), 30)
            started = time.monotonic()
            browsers[0].went_away()
            with pytest.raises(PdfRenderError) as failure:
                await asyncio.wait_for(job, 30)
            outcome["seconds"] = time.monotonic() - started
            outcome["message"] = str(failure.value)
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())

    assert outcome["seconds"] < 1
    assert outcome["message"] == render_failure_message(RuntimeError("Target crashed"))


def test_closing_the_renderer_does_not_wait_on_a_browser_that_never_finishes_starting(chromium_available: None) -> None:
    import time

    started = asyncio.Event()
    outcome: dict[str, object] = {}

    async def stuck_launch(_playwright):  # noqa: ANN001, ANN202
        started.set()
        await asyncio.Event().wait()

    before = _children()

    async def run() -> None:
        renderer = ChromiumRenderer(launch=stuck_launch)
        waiting = asyncio.create_task(renderer.render(_LETTER, Path("unused.pdf")))
        await asyncio.wait_for(started.wait(), 10)
        began = time.monotonic()
        await asyncio.wait_for(renderer.close(), 30)
        outcome["seconds"] = time.monotonic() - began
        # The export that was waiting is told plainly; it was not canceled itself.
        with pytest.raises(PdfRenderError):
            await asyncio.wait_for(waiting, 30)

    asyncio.run(run())

    assert outcome["seconds"] < 2
    assert _children() - before == set()


# --- Lifecycle decisions, with fake browsers and stand-in processes ---------------


class _FakeManager:
    """Stands in for Playwright's driver; its stop can hang like a stuck driver."""

    def __init__(self, *, stop_hangs: bool = False, process=None) -> None:  # noqa: ANN001
        self.stop_hangs = stop_hangs
        self._connection = type("Connection", (), {"_transport": type("Transport", (), {"_proc": process})()})()

    async def __aexit__(self, *_exc: object) -> None:
        if self.stop_hangs:
            await asyncio.Event().wait()


class _ObservedBrowser(_FakeBrowser):
    """A fake browser that counts its stops, can be slow to stop or to open a
    context, and notes the contexts it closed and the prints it abandoned."""

    def __init__(self) -> None:
        super().__init__()
        self.close_calls = 0
        self.close_may_end = asyncio.Event()
        self.close_may_end.set()
        self.context_may_open = asyncio.Event()
        self.context_may_open.set()
        self.contexts_closed: list[int] = []
        self.prints_abandoned: list[int] = []

    async def close(self) -> None:
        self.close_calls += 1
        await self.close_may_end.wait()
        await super().close()

    async def new_context(self, **options: object) -> _FakeContext:
        await self.context_may_open.wait()
        context = await super().new_context(**options)
        closing = context.close

        async def close() -> None:
            self.contexts_closed.append(context.number)
            await closing()

        context.close = close
        return context

    async def printing(self, number: int) -> None:
        try:
            await super().printing(number)
        except asyncio.CancelledError:
            self.prints_abandoned.append(number)
            raise


# The stand-in driver's and browser's process ids, as the system would list them.
_DRIVER_PID = _FAKE_PID - 7


def _fake_browsers(monkeypatch: pytest.MonkeyPatch, *, known: bool = False) -> list[_ObservedBrowser]:
    """Every browser the renderer starts, in order, without Playwright's
    driver. `known`: the driver's and browser's process ids are known, as
    with a real start, so the system can be asked about them."""
    browsers: list[_ObservedBrowser] = []

    async def start(_launch):  # noqa: ANN001, ANN202
        browsers.append(_ObservedBrowser())
        driver = type("Driver", (), {"pid": _DRIVER_PID, "returncode": None})() if known else None
        manager = _FakeManager(process=driver)
        return render_module._Browser(manager=manager, browser=browsers[-1], pid=_FAKE_PID if known else None)

    monkeypatch.setattr(render_module, "_start_browser", start)
    return browsers


async def _print_one(renderer: ChromiumRenderer, browsers: list[_ObservedBrowser], destination: Path) -> None:
    """Prints one export, letting go of exactly the print it started."""
    before = {(id(browser), number) for browser in browsers for number, started in browser.print_started.items() if started.is_set()}
    job = asyncio.create_task(renderer.render(_LETTER, destination))
    new: list[tuple[_ObservedBrowser, int]] = []

    def started() -> bool:
        new[:] = [
            (browser, number)
            for browser in browsers
            for number, began in browser.print_started.items()
            if began.is_set() and (id(browser), number) not in before
        ]
        return bool(new)

    await _eventually(started)
    browser, number = new[0]
    browser.print_may_end[number].set()
    await asyncio.wait_for(job, 30)


@pytest.mark.parametrize(("limit_offset", "replaced"), [(0, True), (1, False)])
def test_a_browser_is_replaced_once_it_has_carried_its_limit_and_not_a_byte_before(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, limit_offset: int, replaced: bool
) -> None:
    browsers = _fake_browsers(monkeypatch)
    # Only the PDF passes through the driver; the document is a file the page opens.
    carried = len(b"%PDF-1.7 fake")

    async def run() -> None:
        renderer = ChromiumRenderer(replace_after_bytes=carried + limit_offset)
        try:
            await _print_one(renderer, browsers, tmp_path / "first.pdf")
            if replaced:
                await _eventually(lambda: browsers[0].closed and len(browsers) == 2)
            else:
                await asyncio.sleep(0.1)
            assert browsers[0].closed is replaced
            assert len(browsers) == (2 if replaced else 1)
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())


def test_closing_the_renderer_ends_an_export_still_printing_and_stops_its_browser_once(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    browsers = _fake_browsers(monkeypatch)

    async def run() -> None:
        renderer = ChromiumRenderer()
        job = asyncio.create_task(renderer.render(_LETTER, tmp_path / "cut.pdf"))
        await _eventually(lambda: bool(browsers) and 1 in browsers[0].print_started)
        await asyncio.wait_for(browsers[0].print_started[1].wait(), 30)

        await asyncio.wait_for(renderer.close(), 30)

        with pytest.raises(PdfRenderError):
            await asyncio.wait_for(job, 30)
        # The print the browser left unanswered is abandoned, not left running.
        await _eventually(lambda: browsers[0].prints_abandoned == [1], 30)
        await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())

    assert browsers[0].closed
    assert browsers[0].close_calls == 1


def test_a_browser_that_went_away_is_not_restarted_until_an_export_needs_one(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    browsers = _fake_browsers(monkeypatch)

    async def run() -> None:
        renderer = ChromiumRenderer()
        try:
            await _print_one(renderer, browsers, tmp_path / "first.pdf")
            browsers[0].went_away()
            await _eventually(lambda: browsers[0].closed)
            await asyncio.sleep(0.1)
            assert len(browsers) == 1

            await _print_one(renderer, browsers, tmp_path / "second.pdf")
            assert len(browsers) == 2
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())

    assert (tmp_path / "second.pdf").read_bytes() == b"%PDF-1.7 fake"


def test_closing_never_starts_a_replacement_and_a_renderer_used_again_replaces_as_usual(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    browsers = _fake_browsers(monkeypatch)

    async def run() -> None:
        renderer = ChromiumRenderer(replace_after_bytes=1)
        job = asyncio.create_task(renderer.render(_LETTER, tmp_path / "first.pdf"))
        await _eventually(lambda: bool(browsers) and 1 in browsers[0].print_started)
        await asyncio.wait_for(browsers[0].print_started[1].wait(), 30)
        # The worn browser is still stopping when the renderer is closed.
        browsers[0].close_may_end.clear()
        browsers[0].print_may_end[1].set()
        await asyncio.wait_for(job, 30)
        closing = asyncio.create_task(renderer.close())
        await asyncio.sleep(0.05)
        browsers[0].close_may_end.set()
        await asyncio.wait_for(closing, 30)
        await asyncio.sleep(0.1)
        assert len(browsers) == 1

        await _print_one(renderer, browsers, tmp_path / "again.pdf")
        await _eventually(lambda: len(browsers) == 3, 30)
        await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())


def test_a_context_that_opens_too_late_is_closed_when_it_arrives(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    browsers = _fake_browsers(monkeypatch)
    monkeypatch.setattr(render_module, "_CONTEXT_CLOSE_SECONDS", 0.1)

    async def run() -> None:
        renderer = ChromiumRenderer()
        try:
            printing = asyncio.create_task(renderer.render(_LETTER, tmp_path / "first.pdf"))
            await _eventually(lambda: bool(browsers) and 1 in browsers[0].print_started)
            await asyncio.wait_for(browsers[0].print_started[1].wait(), 30)
            # The browser stays up for the export printing in it, so a context
            # that opens after its export gave up must not be left open there.
            browsers[0].context_may_open.clear()
            with pytest.raises(PdfRenderError):
                await renderer.render(_LETTER, tmp_path / "late.pdf")
            browsers[0].context_may_open.set()
            await _eventually(lambda: 2 in browsers[0].contexts_closed, 30)
            browsers[0].print_may_end[1].set()
            await asyncio.wait_for(printing, 30)
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())


def test_a_browser_that_cannot_start_is_reported_plainly(tmp_path: Path) -> None:
    async def launch(_playwright):  # noqa: ANN001, ANN202
        raise RuntimeError("/srv/secret/chromium exploded")

    async def run() -> None:
        renderer = ChromiumRenderer(launch=launch)
        try:
            with pytest.raises(PdfRenderError) as failure:
                await renderer.render(_LETTER, tmp_path / "never.pdf")
        finally:
            await asyncio.wait_for(renderer.close(), 30)
        assert str(failure.value) == "The PDF renderer is not available on this server."

    asyncio.run(run())


def test_the_browser_process_is_found_among_chromium_processes() -> None:
    class Session:
        async def send(self, _method: str) -> dict:
            return {"processInfo": [{"type": "renderer", "id": 11}, {"type": "browser", "id": 7}, {"type": "gpu", "id": 9}]}

        async def detach(self) -> None:
            return None

    class Browser:
        async def new_browser_cdp_session(self) -> Session:
            return Session()

    assert asyncio.run(render_module._chromium_pid(Browser())) == 7


def _stand_in_chromium():  # noqa: ANN202
    """A process group like Chromium's: a leader with a helper of its own."""
    import subprocess

    return subprocess.Popen(["/bin/sh", "-c", "sleep 60 & wait"], start_new_session=True)


def _group_alive(pgid: int) -> bool:
    import os

    try:
        os.killpg(pgid, 0)
    except ProcessLookupError:
        return False
    return True


class _LaunchedBrowser:
    """A browser that launched (its process is `pid`) and will not close."""

    def __init__(self, pid: int) -> None:
        self.pid = pid

    async def new_browser_cdp_session(self):  # noqa: ANN201
        pid = self.pid

        class Session:
            async def send(self, _method: str) -> dict:
                return {"processInfo": [{"type": "browser", "id": pid, "cpuTime": 0.1}]}

            async def detach(self) -> None:
                return None

        return Session()

    async def close(self) -> None:
        await asyncio.Event().wait()


def test_a_browser_whose_start_is_canceled_after_it_launched_is_killed(
    chromium_available: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Canceled while its start time is still being read: the browser that
    # launched will not close, so it is killed with its helpers all the same.
    import os
    import signal
    import threading

    monkeypatch.setattr(render_module, "_CONTEXT_CLOSE_SECONDS", 0.2)
    chromium = _stand_in_chromium()
    reading = threading.Event()
    release = threading.Event()
    real_started = render_module._process_started
    calls = [0]

    def slow_first_read(pid: int) -> str | None:
        calls[0] += 1
        if calls[0] == 1:
            reading.set()
            release.wait(10)
        return real_started(pid)

    monkeypatch.setattr(render_module, "_process_started", slow_first_read)

    async def launch(_playwright):  # noqa: ANN001, ANN202
        return _LaunchedBrowser(chromium.pid)

    async def run() -> None:
        start = asyncio.create_task(render_module._start_browser(launch))
        await asyncio.to_thread(reading.wait, 30)
        start.cancel()
        try:
            with pytest.raises(asyncio.CancelledError):
                await asyncio.wait_for(start, 30)
        finally:
            release.set()

    try:
        asyncio.run(run())
        assert chromium.wait(30) is not None
        assert not _group_alive(chromium.pid)
    finally:
        release.set()
        with suppress(ProcessLookupError, PermissionError):
            os.killpg(chromium.pid, signal.SIGKILL)
        chromium.wait(30)


class _StoppingBrowser:
    def __init__(self, *, hangs: bool) -> None:
        self.hangs = hangs

    async def close(self) -> None:
        if self.hangs:
            await asyncio.Event().wait()


def test_a_browser_and_driver_that_will_not_stop_are_killed_with_every_helper(monkeypatch: pytest.MonkeyPatch) -> None:
    import subprocess

    monkeypatch.setattr(render_module, "_CONTEXT_CLOSE_SECONDS", 0.2)
    chromium = _stand_in_chromium()
    driver = subprocess.Popen(["/bin/sh", "-c", "sleep 60"])
    try:
        asyncio.run(
            render_module._stop_processes(
                _FakeManager(stop_hangs=True, process=driver),
                _StoppingBrowser(hangs=True),
                chromium.pid,
                render_module._process_started(chromium.pid),
            )
        )
        assert chromium.wait(5) is not None
        assert driver.wait(5) is not None
        for _ in range(100):
            if not _group_alive(chromium.pid):
                break
            threading.Event().wait(0.05)
        assert not _group_alive(chromium.pid)
    finally:
        for process in (chromium, driver):
            with suppress(ProcessLookupError, PermissionError):
                if process.poll() is None:
                    process.kill()
        with suppress(ProcessLookupError, PermissionError):
            import os
            import signal

            os.killpg(chromium.pid, signal.SIGKILL)


def test_a_browser_and_driver_that_stop_in_time_are_not_signalled() -> None:
    import os
    import signal
    import subprocess

    chromium = _stand_in_chromium()
    driver = subprocess.Popen(["/bin/sh", "-c", "sleep 60"])
    try:
        asyncio.run(
            render_module._stop_processes(_FakeManager(process=driver), _StoppingBrowser(hangs=False), chromium.pid)
        )
        assert chromium.poll() is None
        assert driver.poll() is None
        assert _group_alive(chromium.pid)
    finally:
        driver.kill()
        with suppress(ProcessLookupError):
            os.killpg(chromium.pid, signal.SIGKILL)
        chromium.wait(5)
        driver.wait(5)


def test_a_stuck_stop_with_no_process_to_kill_still_returns(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(render_module, "_CONTEXT_CLOSE_SECONDS", 0.1)

    asyncio.run(
        asyncio.wait_for(
            render_module._stop_processes(_FakeManager(stop_hangs=True), _StoppingBrowser(hangs=True), None), 5
        )
    )


# --- A browser or renderer that hangs is told from one that is busy -------------

_WINDOW = render_module._HUNG_SECONDS / render_module._WATCH_SECONDS  # looks that make a hang


def _stepped_looks(monkeypatch: pytest.MonkeyPatch) -> list[float]:
    """Replaces the watch's pause between looks with one that takes no clock
    time: each look comes once the event loop has run everything ready, so
    a test counts looks, never seconds, and a busy machine cannot change the
    outcome. Returns the looks taken so far."""
    looks = _Looks()

    async def pause(seconds: float) -> None:
        looks.append(seconds)
        for _ in range(50):
            await asyncio.sleep(0)
        while looks.between:
            looks.between.pop()()

    monkeypatch.setattr(render_module, "_pause", pause)
    return looks


class _Looks(list[float]):
    """The looks taken so far, and what a test does between two of them."""

    def __init__(self) -> None:
        super().__init__()
        self.between: list[Callable[[], None]] = []


async def _between_looks(looks: _Looks, change: Callable[[], None]) -> int:
    """Makes `change` once a pause between looks has let everything ready run
    (the question the last look asked has been answered), so it takes effect
    exactly from the next look; returns the looks taken before it."""
    taken: list[int] = []
    looks.between.append(lambda: (change(), taken.append(len(looks))))
    await _eventually(lambda: bool(taken))
    return taken[0]


async def _printing(
    renderer: ChromiumRenderer, browsers: list[_ObservedBrowser], destination: Path, document: str = _LETTER
) -> asyncio.Task[None]:
    job = asyncio.create_task(renderer.render(document, destination))
    await _eventually(lambda: bool(browsers) and browsers[-1].opened and browsers[-1].opened in browsers[-1].print_started)
    number = browsers[-1].opened
    await asyncio.wait_for(browsers[-1].print_started[number].wait(), 30)
    return job


async def _more_looks(looks: list[float], count: float) -> None:
    target = len(looks) + count
    await _eventually(lambda: len(looks) >= target, 60)


async def _ended(renderer: ChromiumRenderer, browsers: list[_ObservedBrowser], how: str, destination: Path) -> None:
    """One export with a picture printing in the current browser, ended `how`."""
    job = await _printing(renderer, browsers, destination, f'{_LETTER}<p><img src="{_SEAL}"></p>')
    browser = browsers[-1]
    if how == "printed":
        browser.print_may_end[browser.opened].set()
    elif how == "canceled":
        job.cancel()
    elif how == "browser lost":
        browser.went_away()
    elif how == "renderer stuck":
        browser.idle.add(browser.opened)
    elif how == "browser stuck":
        browser.answers = False
    elif how == "renderer closed":
        await asyncio.wait_for(renderer.close(), 30)
    with suppress(PdfRenderError, asyncio.CancelledError):
        await asyncio.wait_for(job, 60)


@pytest.mark.parametrize(
    "how", ["printed", "canceled", "browser lost", "renderer stuck", "browser stuck", "renderer closed"]
)
def test_an_exports_files_are_its_own_while_it_prints_and_gone_however_it_ends(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, how: str
) -> None:
    browsers = _fake_browsers(monkeypatch)
    _stepped_looks(monkeypatch)

    async def run() -> None:
        renderer = ChromiumRenderer()
        try:
            await renderer.warm()
            browsers[0].prints_wait = how != "printed"
            await _ended(renderer, browsers, how, tmp_path / "out.pdf")
            await asyncio.wait_for(renderer.close(), 30)
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())

    [(document, mode)] = browsers[0].opened_files
    assert document.name == "document.html"
    assert document.parent.parent == tmp_path
    assert mode == 0o700  # only this server's own user can read it
    assert sorted(path.name for path in browsers[0].files_seen) == ["document.html", "picture-0.jpg"]
    assert not document.parent.exists()
    assert sorted(path.name for path in tmp_path.iterdir()) == (["out.pdf"] if how == "printed" else [])


def test_a_browser_that_says_nothing_for_the_whole_window_ends_its_export_and_the_next_gets_a_fresh_one(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    browsers = _fake_browsers(monkeypatch)
    looks = _stepped_looks(monkeypatch)
    outcome: dict[str, object] = {}

    async def run() -> None:
        renderer = ChromiumRenderer()
        try:
            job = await _printing(renderer, browsers, tmp_path / "hung.pdf")
            # Silent from a look on: no question already asked goes unanswered.
            silent_from = await _between_looks(looks, lambda: setattr(browsers[0], "answers", False))
            with pytest.raises(PdfRenderError) as failure:
                await asyncio.wait_for(job, 60)
            outcome["looks"] = len(looks) - silent_from
            outcome["message"] = str(failure.value)
            await _eventually(lambda: browsers[0].closed)
            browsers[0].print_may_end[1].set()  # so the next print released is the new browser's
            await _print_one(renderer, browsers, tmp_path / "next.pdf")
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())

    assert outcome["message"] == render_module.HUNG_MESSAGE
    # Never from one look: the whole window of looks went by in silence first.
    assert outcome["looks"] >= _WINDOW
    assert browsers[0].prints_abandoned == [1]
    assert len(browsers) == 2
    assert (tmp_path / "next.pdf").read_bytes() == b"%PDF-1.7 fake"


def test_a_renderer_that_stops_while_printing_ends_only_its_own_export(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # Two exports print in one browser; one renderer stops, the other keeps
    # working. Only the stopped one fails, and the browser stays.
    browsers = _fake_browsers(monkeypatch)
    looks = _stepped_looks(monkeypatch)
    outcome: dict[str, object] = {}

    async def run() -> None:
        renderer = ChromiumRenderer()
        try:
            stuck = await _printing(renderer, browsers, tmp_path / "stuck.pdf")
            busy = await _printing(renderer, browsers, tmp_path / "busy.pdf")
            browsers[0].idle.add(1)
            with pytest.raises(PdfRenderError) as failure:
                await asyncio.wait_for(stuck, 60)
            outcome["message"] = str(failure.value)
            browsers[0].print_may_end[1].set()  # so the next print released is a new export's
            await _more_looks(looks, 3 * _WINDOW)
            outcome["busy still printing"] = not busy.done()
            browsers[0].print_may_end[2].set()
            await asyncio.wait_for(busy, 30)
            await _print_one(renderer, browsers, tmp_path / "next.pdf")
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())

    assert outcome["message"] == render_module.HUNG_MESSAGE
    assert outcome["busy still printing"]
    assert (tmp_path / "busy.pdf").read_bytes() == b"%PDF-1.7 fake"
    assert len(browsers) == 1
    assert browsers[0].prints_abandoned == [1]
    assert browsers[0].close_calls == 1  # only when the renderer itself closed, at the end


@pytest.mark.parametrize("held", ["stream", "print"])
def test_a_healthy_export_is_never_cut_off_however_many_windows_a_step_takes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, held: str
) -> None:
    # Sending a large PDF back is work for the browser and this server, not
    # the page's renderer, which sits idle meanwhile; printing is the
    # renderer's own work. (Loading has tests of its own below.)
    browsers = _fake_browsers(monkeypatch)
    looks = _stepped_looks(monkeypatch)

    async def run() -> None:
        renderer = ChromiumRenderer()
        try:
            await renderer.warm()
            browser = browsers[0]
            browser.prints_wait = held == "print"
            if held != "print":
                browser.held[held] = asyncio.Event()
            job = asyncio.create_task(renderer.render(_LETTER, tmp_path / "long.pdf"))
            await _more_looks(looks, 5 * _WINDOW)
            assert not job.done()
            if held == "print":
                browser.print_may_end[1].set()
            else:
                browser.held[held].set()
            await asyncio.wait_for(job, 30)
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())

    assert (tmp_path / "long.pdf").read_bytes() == b"%PDF-1.7 fake"
    assert not browsers[0].prints_abandoned
    assert len(browsers) == 1


def test_another_process_ending_never_counts_against_a_printing_export(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A helper that had used a lot of processor time ends mid-print: each
    # export is judged by its own renderer, so nothing goes backwards.
    browsers = _fake_browsers(monkeypatch)
    looks = _stepped_looks(monkeypatch)

    async def run() -> None:
        renderer = ChromiumRenderer()
        try:
            job = await _printing(renderer, browsers, tmp_path / "long.pdf")
            for _ in range(3):
                browsers[0].helpers[:] = [{"type": "utility", "id": _FAKE_PID - 1, "cpuTime": 500.0}]
                await _more_looks(looks, _WINDOW)
                browsers[0].helpers.clear()
                await _more_looks(looks, _WINDOW)
            assert not job.done()
            browsers[0].print_may_end[1].set()
            await asyncio.wait_for(job, 30)
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())

    assert (tmp_path / "long.pdf").read_bytes() == b"%PDF-1.7 fake"


def _loading(browser: _ObservedBrowser) -> asyncio.Event:
    """Holds the next document's loading until the returned event is set."""
    browser.held["load"] = asyncio.Event()
    return browser.held["load"]


async def _now_loading(renderer: ChromiumRenderer, count: int = 1) -> None:
    """Waits until `count` exports of the current browser load their document."""
    await _eventually(lambda: sum(export.step == "loading" for export in renderer._current.exports) >= count)


def test_a_browser_that_stops_while_a_document_loads_is_ended_after_a_window(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A browser stopped while a document loads says nothing. Nothing large
    # travels to it any more (the page opens its document from disk), so
    # while loading, as at every other step, silence is the evidence.
    browsers = _fake_browsers(monkeypatch, known=True)
    looks = _stepped_looks(monkeypatch)
    outcome: dict[str, object] = {}

    async def run() -> None:
        renderer = ChromiumRenderer()
        try:
            await renderer.warm()
            _loading(browsers[0])
            browsers[0].answers = False
            started = len(looks)
            job = asyncio.create_task(renderer.render(_LETTER, tmp_path / "stopped.pdf"))
            with pytest.raises(PdfRenderError) as failure:
                await asyncio.wait_for(job, 60)
            outcome["looks"] = len(looks) - started
            outcome["message"] = str(failure.value)
            await _eventually(lambda: browsers[0].closed)
            await _print_one(renderer, browsers, tmp_path / "next.pdf")
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())

    assert outcome["message"] == render_module.HUNG_MESSAGE
    assert outcome["looks"] >= _WINDOW
    assert len(browsers) == 2
    assert (tmp_path / "next.pdf").read_bytes() == b"%PDF-1.7 fake"


def test_a_renderer_that_stops_while_its_document_loads_ends_only_its_own_export(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # The browser answers (nothing is in the way), yet the page's renderer
    # neither works nor asks for anything: it has stopped. Measured on
    # healthy loads, a renderer never sat still for more than 0.5 s while
    # its browser answered.
    browsers = _fake_browsers(monkeypatch, known=True)
    looks = _stepped_looks(monkeypatch)
    outcome: dict[str, object] = {}

    async def run() -> None:
        renderer = ChromiumRenderer()
        try:
            busy = await _printing(renderer, browsers, tmp_path / "busy.pdf")
            _loading(browsers[0])
            browsers[0].idle.add(2)  # the next export's renderer does nothing
            with pytest.raises(PdfRenderError) as failure:
                await asyncio.wait_for(renderer.render(_LETTER, tmp_path / "stuck.pdf"), 60)
            outcome["message"] = str(failure.value)
            await _more_looks(looks, 2 * _WINDOW)
            outcome["busy still printing"] = not busy.done()
            browsers[0].print_may_end[1].set()
            await asyncio.wait_for(busy, 30)
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())

    assert outcome["message"] == render_module.HUNG_MESSAGE
    assert outcome["busy still printing"]
    assert (tmp_path / "busy.pdf").read_bytes() == b"%PDF-1.7 fake"
    assert len(browsers) == 1
    assert browsers[0].close_calls == 1  # only when the renderer itself closed, at the end


def test_one_export_loading_a_large_document_never_ends_another_printing_beside_it(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Two exports share a browser: one prints while the other's document
    # takes many windows to load, its renderer at work throughout.
    browsers = _fake_browsers(monkeypatch, known=True)
    looks = _stepped_looks(monkeypatch)

    async def run() -> None:
        renderer = ChromiumRenderer()
        try:
            printing = await _printing(renderer, browsers, tmp_path / "printing.pdf")
            loaded = _loading(browsers[0])
            loading = asyncio.create_task(renderer.render(_LETTER, tmp_path / "loading.pdf"))
            await _now_loading(renderer)
            await _more_looks(looks, 5 * _WINDOW)
            assert not printing.done() and not loading.done()
            loaded.set()
            browsers[0].print_may_end[1].set()
            await _eventually(lambda: 2 in browsers[0].print_started and browsers[0].print_started[2].is_set())
            browsers[0].print_may_end[2].set()
            await asyncio.wait_for(asyncio.gather(printing, loading), 30)
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())

    assert (tmp_path / "printing.pdf").read_bytes() == b"%PDF-1.7 fake"
    assert (tmp_path / "loading.pdf").read_bytes() == b"%PDF-1.7 fake"
    assert len(browsers) == 1


def test_a_look_that_fails_is_logged_and_the_watch_goes_on(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    # A fault in one look never leaves the export unwatched: it is logged
    # (once per export), and later looks still catch a browser that stops.
    browsers = _fake_browsers(monkeypatch)
    looks = _stepped_looks(monkeypatch)
    real_work = render_module._work
    faults = [3]

    def faulty_work(export, processes):  # noqa: ANN001, ANN202
        if faults[0]:
            faults[0] -= 1
            raise UnicodeDecodeError("utf-8", b"\xff", 0, 1, "invalid start byte")
        return real_work(export, processes)

    monkeypatch.setattr(render_module, "_work", faulty_work)
    outcome: dict[str, object] = {}

    async def run() -> None:
        renderer = ChromiumRenderer()
        try:
            job = await _printing(renderer, browsers, tmp_path / "watched.pdf")
            await _eventually(lambda: faults[0] == 0)
            await _more_looks(looks, 2)
            browsers[0].answers = False
            with pytest.raises(PdfRenderError) as failure:
                await asyncio.wait_for(job, 60)
            outcome["message"] = str(failure.value)
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    with caplog.at_level("ERROR", logger="aperture.drafts.pdf"):
        asyncio.run(run())

    assert outcome["message"] == render_module.HUNG_MESSAGE
    failed_looks = [record for record in caplog.records if "look at a PDF export failed" in record.getMessage()]
    assert len(failed_looks) == 1
    assert failed_looks[0].exc_info is not None


def test_closing_the_renderer_ends_its_exports_even_when_the_browser_close_fails_quietly(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A browser whose close fails (its driver already gone) never says it
    # disconnected; the exports printing in it still end at once.
    browsers = _fake_browsers(monkeypatch)
    monkeypatch.setattr(render_module, "_CONTEXT_CLOSE_SECONDS", 0.2)

    async def run() -> None:
        renderer = ChromiumRenderer()
        job = await _printing(renderer, browsers, tmp_path / "cut.pdf")

        async def close() -> None:
            raise RuntimeError("driver already closed")

        browsers[0].close = close
        await asyncio.wait_for(renderer.close(), 30)
        with pytest.raises(PdfRenderError):
            await asyncio.wait_for(job, 5)

    asyncio.run(run())

    assert browsers[0].prints_abandoned == [1]


def _renderers(*pids: int) -> list[render_module.Process]:
    return [(pid, "renderer", 0.1) for pid in pids] + [(1, "browser", 1.0), (2, "GPU", 0.5)]


def test_a_page_renderer_is_named_only_when_every_renderer_belongs_to_an_open_page() -> None:
    running = render_module._Browser(manager=None, browser=None, pid=None)

    # One page, one renderer; then a second page and the one renderer that came with it.
    assert render_module._new_renderer(running, _renderers(11), pages=1) == 11
    assert render_module._new_renderer(running, _renderers(11, 12), pages=2) == 12
    # A browser that keeps a spare renderer ready for the next page lists one
    # more renderer than it has pages: the new one may be the spare, not the
    # page's own, so no renderer is named (the page's renderer is not watched).
    assert render_module._new_renderer(running, _renderers(11, 12, 13), pages=2) is None
    # Two new at once: which is whose cannot be told.
    assert render_module._new_renderer(running, _renderers(11, 14, 15), pages=3) is None


def _work(used: float, waited: float | None = None, asked: int = 0) -> render_module._Work:
    return render_module._Work(used, waited, asked)


def _stuck_after(works: list[render_module._Work | None]) -> list[bool]:
    watch = render_module._Watch()
    return [watch.renderer_stuck(work) for work in works]


def test_a_renderer_is_stuck_only_after_a_whole_window_without_running_waiting_or_asking() -> None:
    window = int(_WINDOW)
    tiny = render_module._PROGRESS_CPU_SECONDS / (2 * window)

    # Nothing at all for the whole window: stuck at its end, never before.
    assert _stuck_after([_work(5.0)] * (window + 1)) == [False] * window + [True]
    # A little that adds up to less than the floor is still nothing.
    assert _stuck_after([_work(5.0 + tiny * look) for look in range(window + 1)])[-1]
    # Any processor time worth counting, waiting for a processor (a starved
    # renderer), or a request starts the window again.
    for moved in (_work(5.0 + 2 * render_module._PROGRESS_CPU_SECONDS), _work(5.0, waited=1.0), _work(5.0, asked=1)):
        base = _work(5.0, waited=0.0) if moved.waited is not None else _work(5.0)
        looks = [base] * (window - 1) + [moved] + [moved] * (window - 1)
        assert not any(_stuck_after(looks))
    # Not printing, or not known, says nothing and starts again.
    assert not any(_stuck_after(([_work(5.0)] * (window - 1) + [None]) * 3))


def test_a_renderer_alive_but_crawling_is_left_to_its_exports_deadline() -> None:
    """One that gains a few hundredths of a second each window (more than the
    floor, far less than printing takes) is never ended by the watch: the
    export's own deadline (20 minutes) ends it instead."""
    window = int(_WINDOW)
    crawl = 1.5 * render_module._PROGRESS_CPU_SECONDS / window  # 0.03 s a window

    assert not any(_stuck_after([_work(5.0 + crawl * look) for look in range(20 * window)]))


def test_a_browser_is_silent_only_after_a_whole_window_of_looks_with_nothing_heard() -> None:
    window = int(_WINDOW)
    watch = render_module._Watch()

    assert not watch.browser_silent(1)
    # A late answer, or a server too stalled to read one, is one look at most.
    assert [watch.browser_silent(1) for _ in range(window - 1)] == [False] * (window - 1)
    assert not watch.browser_silent(2)
    assert [watch.browser_silent(2) for _ in range(window)] == [False] * (window - 1) + [True]


def test_a_process_list_is_read_safely_whatever_chromium_leaves_out() -> None:
    info = {
        "processInfo": [
            {"type": "renderer", "id": 11, "cpuTime": 2.5},
            {"type": "renderer", "id": 12, "cpuTime": None},
            {"type": "GPU", "id": 13},
            {"type": "utility", "cpuTime": 1.0},
        ]
    }

    assert render_module._process_list(info) == [(11, "renderer", 2.5), (12, "renderer", None), (13, "GPU", None)]
    assert render_module._process_list({}) == []
    # Only real process ids (whole numbers above 0, never true or false) and
    # real amounts of time count.
    odd = {
        "processInfo": [
            {"type": "renderer", "id": True, "cpuTime": 1.0},
            {"type": "browser", "id": 0, "cpuTime": 1.0},
            {"type": "renderer", "id": -1, "cpuTime": 1.0},
            {"type": "renderer", "id": 14, "cpuTime": True},
        ]
    }
    assert render_module._process_list(odd) == [(14, "renderer", None)]


# A /proc/<pid>/stat line: the name (field 2) may hold any bytes, spaces and
# parentheses included. Fields 14 and 15 are user and system clock ticks,
# field 22 the start time.
def _stat_line(name: bytes, *, user: int = 250, system: int = 50, start: int = 987654321) -> bytes:
    fields = ["S", "1", "123", "123", "0", "-1", "4194304", "0", "0", "0", "0", str(user), str(system)]
    fields += ["0"] * 6 + [str(start), "0", "0"]
    return b"123 (" + name + b") " + " ".join(fields).encode() + b"\n"


@pytest.fixture
def linux_proc(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):  # noqa: ANN201
    """A stand-in /proc that the renderer reads as on Linux; returns a writer
    for process 123's files."""
    monkeypatch.setattr(render_module, "_PROC", tmp_path)
    monkeypatch.setattr(render_module, "_ON_LINUX", True)
    (tmp_path / "123").mkdir()

    def write(name: str, data: bytes) -> None:
        (tmp_path / "123" / name).write_bytes(data)

    return write


@pytest.mark.parametrize(
    "name", [b"chrome", b"chrome (gpu) 1", b"))", b"\xff\xfe bad", b"a\x00b", b"\xe2\x80\xae)("]
)
def test_a_linux_process_is_read_from_its_stat_whatever_its_name_holds(linux_proc, name: bytes) -> None:  # noqa: ANN001
    linux_proc("stat", _stat_line(name))

    assert render_module._process_started(123) == "987654321"


@pytest.mark.parametrize(
    ("stat", "started"),
    [
        (b"", None),
        (b"123 (chrome", None),  # cut off before the fields
        (b"123 (chrome) S 1 2", None),  # too few fields
        (_stat_line(b"chrome").replace(b"987654321", b"\xff\xff"), None),
        (_stat_line(b"chrome").replace(b" 250 ", b" x "), "987654321"),
    ],
)
def test_a_linux_stat_that_is_cut_short_or_garbled_says_nothing_it_cannot_read(
    linux_proc, stat: bytes, started: str | None  # noqa: ANN001
) -> None:
    linux_proc("stat", stat)

    assert render_module._process_started(123) == started


def test_a_linux_process_that_is_gone_says_nothing(linux_proc) -> None:  # noqa: ANN001
    assert render_module._process_started(123) is None
    assert render_module._process_started(456) is None
    assert render_module._waited_to_run(123) is None


@pytest.mark.parametrize(
    ("schedstat", "waited"),
    [
        (b"123456789 2500000000 42\n", 2.5),
        (b"5 0 1\n", 0.0),
        # A system that keeps no scheduler counts lists zeros: it says nothing.
        (b"0 0 0\n", None),
        (b"", None),
        (b"123456789\n", None),
        (b"123456789 \xff 42\n", None),
    ],
)
def test_the_time_a_linux_process_waited_for_a_processor_is_read_safely(
    linux_proc, schedstat: bytes, waited: float | None  # noqa: ANN001
) -> None:
    linux_proc("stat", _stat_line(b"chrome"))
    linux_proc("schedstat", schedstat)

    assert render_module._waited_to_run(123) == waited


def test_the_browser_is_asked_on_one_session_however_many_looks(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    browsers = _fake_browsers(monkeypatch)
    looks = _stepped_looks(monkeypatch)

    async def run() -> None:
        renderer = ChromiumRenderer()
        try:
            job = await _printing(renderer, browsers, tmp_path / "long.pdf")
            await _more_looks(looks, 3 * _WINDOW)
            browsers[0].print_may_end[1].set()
            await asyncio.wait_for(job, 30)
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())

    assert browsers[0].questions > 3 * _WINDOW - 2
    assert browsers[0].sessions == 1


def test_a_driver_lost_while_printing_says_the_renderer_stopped_and_the_next_gets_a_fresh_one(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    browsers = _fake_browsers(monkeypatch)
    _stepped_looks(monkeypatch)

    async def run() -> None:
        renderer = ChromiumRenderer()
        try:
            job = await _printing(renderer, browsers, tmp_path / "lost.pdf")
            browsers[0].lose_driver()
            with pytest.raises(PdfRenderError) as failure:
                await asyncio.wait_for(job, 30)
            assert str(failure.value) == render_module.STOPPED_MESSAGE
            await _eventually(lambda: browsers[0].closed)
            await _print_one(renderer, browsers, tmp_path / "next.pdf")
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())

    assert len(browsers) == 2
    assert (tmp_path / "next.pdf").read_bytes() == b"%PDF-1.7 fake"


def test_a_driver_that_died_while_idle_is_replaced_before_the_next_export(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # The browser still says it is connected, but its driver has exited: the
    # next export gets a fresh browser instead of failing on the dead one.
    browsers: list[_ObservedBrowser] = []
    drivers: list = []

    async def start(_launch):  # noqa: ANN001, ANN202
        browsers.append(_ObservedBrowser())
        drivers.append(type("Driver", (), {"returncode": None})())
        return render_module._Browser(manager=_FakeManager(process=drivers[-1]), browser=browsers[-1], pid=None)

    monkeypatch.setattr(render_module, "_start_browser", start)

    async def run() -> None:
        renderer = ChromiumRenderer()
        try:
            await _print_one(renderer, browsers, tmp_path / "first.pdf")
            drivers[0].returncode = -9
            await _print_one(renderer, browsers, tmp_path / "next.pdf")
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())

    assert len(browsers) == 2
    assert (tmp_path / "next.pdf").read_bytes() == b"%PDF-1.7 fake"


def test_a_context_still_opening_when_its_browser_is_lost_fails_at_once(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # The browser is let go while a second export waits for its context: that
    # export is told at once, so the stuck browser can be stopped at once.
    browsers = _fake_browsers(monkeypatch)
    monkeypatch.setattr(render_module, "_CONTEXT_CLOSE_SECONDS", 10_000)

    async def run() -> None:
        renderer = ChromiumRenderer()
        try:
            first = await _printing(renderer, browsers, tmp_path / "first.pdf")
            browsers[0].context_may_open.clear()
            second = asyncio.create_task(renderer.render(_LETTER, tmp_path / "second.pdf"))
            await _eventually(lambda: renderer._current is not None and renderer._current.printing == 2)
            renderer._lost(renderer._current, render_module.HUNG_MESSAGE)
            for job in (first, second):
                with pytest.raises(PdfRenderError) as failure:
                    await asyncio.wait_for(job, 30)
                assert str(failure.value) == render_module.HUNG_MESSAGE
            await _eventually(lambda: browsers[0].closed)
        finally:
            browsers[0].context_may_open.set()
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())


def test_a_failure_while_the_browser_does_not_answer_spares_the_exports_still_printing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # One unanswered question is not proof the browser is stuck: the export
    # that failed is told so, new exports get a fresh browser, and the one
    # still printing in the old browser is not cut off.
    browsers = _fake_browsers(monkeypatch)
    monkeypatch.setattr(render_module, "_WATCH_SECONDS", 0.01)

    async def run() -> None:
        renderer = ChromiumRenderer()
        try:
            printing = await _printing(renderer, browsers, tmp_path / "printing.pdf")
            (tmp_path / "taken").mkdir()  # the PDF cannot be written there
            failing = asyncio.create_task(renderer.render(_LETTER, tmp_path / "taken"))
            await _eventually(lambda: 2 in browsers[0].print_started)
            browsers[0].answers = False
            browsers[0].print_may_end[2].set()
            with pytest.raises(PdfRenderError) as failure:
                await asyncio.wait_for(failing, 30)
            assert str(failure.value) == render_module.HUNG_MESSAGE
            assert not browsers[0].closed
            await _print_one(renderer, browsers, tmp_path / "next.pdf")
            browsers[0].print_may_end[1].set()
            await asyncio.wait_for(printing, 30)
            await _eventually(lambda: browsers[0].closed)
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())

    assert (tmp_path / "printing.pdf").read_bytes() == b"%PDF-1.7 fake"
    assert len(browsers) == 2


def test_a_second_cancel_while_the_context_closes_still_closes_it_before_the_browser_stops(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # The deadline cancels the export, then the person's Cancel arrives while
    # its context is closing: the close still runs to its end, and the
    # browser (worn out here, so it is replaced once idle) waits for it.
    browsers = _fake_browsers(monkeypatch)
    seen: dict[str, object] = {}

    async def run() -> None:
        renderer = ChromiumRenderer(replace_after_bytes=1)
        try:
            job = await _printing(renderer, browsers, tmp_path / "canceled.pdf")
            browsers[0].held["context_close"] = asyncio.Event()
            job.cancel()
            await _eventually(lambda: browsers[0].contexts_closed == [1])
            job.cancel()
            with pytest.raises(asyncio.CancelledError):
                await asyncio.wait_for(job, 30)
            seen["stopped while its context closed"] = browsers[0].close_calls
            closing = asyncio.create_task(renderer.close())
            for _ in range(50):
                await asyncio.sleep(0)
            seen["close waited for the context"] = not closing.done()
            browsers[0].held["context_close"].set()
            await asyncio.wait_for(closing, 30)
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())

    assert seen == {"stopped while its context closed": 0, "close waited for the context": True}
    assert browsers[0].close_calls == 1


def test_a_failure_outside_a_browser_that_still_answers_is_not_blamed_on_the_browser(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    browsers = _fake_browsers(monkeypatch)

    async def run() -> None:
        renderer = ChromiumRenderer()
        try:
            (tmp_path / "taken").mkdir()  # the PDF cannot be written there
            job = asyncio.create_task(renderer.render(_LETTER, tmp_path / "taken"))
            await _eventually(lambda: bool(browsers) and 1 in browsers[0].print_started)
            browsers[0].print_may_end[1].set()
            # The service reports this as its own failure and logs it.
            with pytest.raises(IsADirectoryError):
                await asyncio.wait_for(job, 30)
            await _print_one(renderer, browsers, tmp_path / "next.pdf")
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())

    assert len(browsers) == 1


def test_a_process_is_signalled_only_while_it_is_the_one_that_started() -> None:
    import os
    import signal

    chromium = _stand_in_chromium()
    try:
        started = render_module._process_started(chromium.pid)
        assert started is not None
        # The id now names some other process (its start differs): left alone.
        render_module._kill_if_same(chromium.pid, "not when it started", group=True)
        render_module._kill_if_same(chromium.pid, None, group=True)
        assert chromium.poll() is None
        assert _group_alive(chromium.pid)

        render_module._kill_if_same(chromium.pid, started, group=True)
        assert chromium.wait(30) is not None
        for _ in range(1000):
            if not _group_alive(chromium.pid):
                break
            threading.Event().wait(0.01)
        assert not _group_alive(chromium.pid)
    finally:
        with suppress(ProcessLookupError, PermissionError):
            os.killpg(chromium.pid, signal.SIGKILL)
        chromium.wait(30)


def _process_of_type(info: dict, kind: str) -> int:
    return next(process["id"] for process in info["processInfo"] if process["type"] == kind)


async def _process_info(browser) -> dict:  # noqa: ANN001 - playwright Browser
    session = await browser.new_browser_cdp_session()
    info = await session.send("SystemInfo.getProcessInfo")
    await session.detach()
    return info


def _quick_watch(monkeypatch: pytest.MonkeyPatch, *, every: float = 0.1, hung_after: float = 1.0) -> None:
    """Real Chromium, real time: short looks, and a floor a stopped renderer
    (which uses nothing) cannot reach while any working one, however
    starved, passes it many times over in the window."""
    monkeypatch.setattr(render_module, "_WATCH_SECONDS", every)
    monkeypatch.setattr(render_module, "_HUNG_SECONDS", hung_after)
    monkeypatch.setattr(render_module, "_PROGRESS_CPU_SECONDS", 0.0005)


async def _export_printing(renderer: ChromiumRenderer) -> render_module._Export:
    """The export printing now (Page.printToPDF sent), once there is one."""
    found: list[render_module._Export] = []

    def printing() -> bool:
        found[:] = [export for running in renderer._live for export in running.exports if export.step == "printing"]
        return bool(found)

    await _eventually(printing, 120)
    return found[0]


def test_a_chromium_browser_stopped_mid_print_ends_its_exports_and_the_next_starts_fresh(
    chromium_available: None, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import os
    import signal

    _quick_watch(monkeypatch)
    monkeypatch.setattr(render_module, "_CONTEXT_CLOSE_SECONDS", 0.5)
    long_document = _long_document()
    outcome: dict[str, object] = {}
    held: list[int] = []

    async def scenario(renderer: ChromiumRenderer, launch: CountingLaunch) -> None:
        await renderer.render(_LETTER, tmp_path / "first.pdf")
        browser_pid = _process_of_type(await _process_info(launch.browsers[0]), "browser")
        job = asyncio.create_task(renderer.render(long_document, tmp_path / "hung.pdf"))
        await _export_printing(renderer)
        os.kill(browser_pid, signal.SIGSTOP)
        held.append(browser_pid)
        try:
            with pytest.raises(PdfRenderError) as failure:
                await asyncio.wait_for(job, 120)
            outcome["message"] = str(failure.value)
            await asyncio.wait_for(renderer.render(_LETTER, tmp_path / "next.pdf"), 120)
            await _eventually(lambda: not _alive(browser_pid), 60)
        finally:
            with suppress(ProcessLookupError):
                os.kill(browser_pid, signal.SIGKILL)

    before = _children()
    launch = _with_renderer(scenario)

    assert outcome["message"] == render_module.HUNG_MESSAGE
    assert len(launch.browsers) == 2
    assert "Synthetic notice of renewal." in PdfReader(tmp_path / "next.pdf").pages[0].extract_text()
    assert _children() - before == set()


def test_a_chromium_renderer_stopped_mid_print_ends_only_its_export_and_is_killed(
    chromium_available: None, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import os
    import signal

    _quick_watch(monkeypatch)
    long_document = _long_document()
    outcome: dict[str, object] = {}

    async def scenario(renderer: ChromiumRenderer, launch: CountingLaunch) -> None:
        await renderer.render(_LETTER, tmp_path / "first.pdf")
        job = asyncio.create_task(renderer.render(long_document, tmp_path / "hung.pdf"))
        export = await _export_printing(renderer)
        assert export.renderer is not None
        os.kill(export.renderer, signal.SIGSTOP)
        try:
            with pytest.raises(PdfRenderError) as failure:
                await asyncio.wait_for(job, 120)
            outcome["message"] = str(failure.value)
            await _eventually(lambda: not _alive(export.renderer), 60)
            await asyncio.wait_for(renderer.render(_LETTER, tmp_path / "next.pdf"), 120)
        finally:
            with suppress(ProcessLookupError):
                os.kill(export.renderer, signal.SIGKILL)

    before = _children()
    launch = _with_renderer(scenario)

    assert outcome["message"] == render_module.HUNG_MESSAGE
    assert len(launch.browsers) == 1  # the browser was fine, so it stayed
    assert "Synthetic notice of renewal." in PdfReader(tmp_path / "next.pdf").pages[0].extract_text()
    assert _children() - before == set()


def test_a_stuck_chromium_renderer_is_caught_while_another_export_keeps_its_browser_busy(
    chromium_available: None, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import os
    import signal

    _quick_watch(monkeypatch)
    long_document = _long_document()
    outcome: dict[str, object] = {}

    async def scenario(renderer: ChromiumRenderer, _launch: CountingLaunch) -> None:
        await renderer.render(_LETTER, tmp_path / "first.pdf")
        stuck = asyncio.create_task(renderer.render(long_document, tmp_path / "stuck.pdf"))
        export = await _export_printing(renderer)
        busy = asyncio.create_task(renderer.render(long_document, tmp_path / "busy.pdf"))
        os.kill(export.renderer, signal.SIGSTOP)
        try:
            with pytest.raises(PdfRenderError) as failure:
                await asyncio.wait_for(stuck, 120)
            outcome["message"] = str(failure.value)
            outcome["busy done when stuck ended"] = busy.done()
            await asyncio.wait_for(busy, 300)
        finally:
            with suppress(ProcessLookupError):
                os.kill(export.renderer, signal.SIGKILL)

    before = _children()
    launch = _with_renderer(scenario)

    assert outcome["message"] == render_module.HUNG_MESSAGE
    assert outcome["busy done when stuck ended"] is False
    assert len(launch.browsers) == 1
    with pikepdf.open(tmp_path / "busy.pdf") as pdf:
        assert len(pdf.pages) > 300
    assert _children() - before == set()


def test_a_busy_print_in_real_chromium_outlasts_many_hang_windows(
    chromium_available: None, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _quick_watch(monkeypatch, every=0.05, hung_after=0.4)
    long_document = _long_document()
    looks: list[float] = []
    pause = render_module._pause

    async def counted(seconds: float) -> None:
        looks.append(seconds)
        await pause(seconds)

    monkeypatch.setattr(render_module, "_pause", counted)

    async def scenario(renderer: ChromiumRenderer, _launch: CountingLaunch) -> None:
        await renderer.render(_LETTER, tmp_path / "first.pdf")
        looks.clear()
        await renderer.render(long_document, tmp_path / "long.pdf")

    _with_renderer(scenario)

    # Laying out and printing this many pages keeps the renderer busy for
    # several times the window of looks after which a still one is stuck.
    assert len(looks) > 3 * 0.4 / 0.05
    with pikepdf.open(tmp_path / "long.pdf") as pdf:
        assert len(pdf.pages) > 300


@pytest.mark.parametrize("when", ["printing", "idle"])
def test_a_driver_killed_says_the_renderer_stopped_or_is_replaced_and_the_next_export_starts_fresh(
    chromium_available: None, tmp_path: Path, when: str
) -> None:
    import os
    import signal

    long_document = _long_document()
    outcome: dict[str, object] = {}

    async def scenario(renderer: ChromiumRenderer, launch: CountingLaunch) -> None:
        await renderer.render(_LETTER, tmp_path / "first.pdf")
        driver = render_module._driver_process(renderer._current.manager)
        if when == "printing":
            job = asyncio.create_task(renderer.render(long_document, tmp_path / "lost.pdf"))
            await _export_printing(renderer)
            os.kill(driver.pid, signal.SIGKILL)
            with pytest.raises(PdfRenderError) as failure:
                await asyncio.wait_for(job, 120)
            outcome["message"] = str(failure.value)
        else:
            os.kill(driver.pid, signal.SIGKILL)
            await _eventually(lambda: driver.returncode is not None, 60)
        await asyncio.wait_for(renderer.render(_LETTER, tmp_path / "next.pdf"), 120)

    before = _children()
    launch = _with_renderer(scenario)

    if when == "printing":
        assert outcome["message"] == render_module.STOPPED_MESSAGE
    assert len(launch.browsers) == 2
    assert "Synthetic notice of renewal." in PdfReader(tmp_path / "next.pdf").pages[0].extract_text()
    assert _children() - before == set()


# --- An export's renderer may hold only so much memory ---------------------------
# Neither the size of the source nor of a picture bounds what a renderer holds:
# a 0.8 MB picture of 256 million pixels takes about 2-3 GB, and plain text
# about 250-370 MB for every MB of source. So the renderer itself is watched.


def _flat_png(side: int) -> bytes:
    """A one-colour PNG: almost nothing to send, a great deal to draw."""
    import io

    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", (side, side), (40, 90, 120)).save(buffer, "PNG", optimize=True)
    return buffer.getvalue()


def test_a_renderer_that_holds_too_much_memory_ends_only_its_own_export(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    held: dict[int, int] = {}
    ended: list[int] = []
    monkeypatch.setattr(render_module, "_resident_bytes", lambda pid: held.get(pid, 80 << 20))
    monkeypatch.setattr(render_module, "_process_started", lambda pid: f"started {pid}")
    monkeypatch.setattr(render_module, "_kill_if_same", lambda pid, _started, *, group: ended.append(pid))
    browsers: list[_ObservedBrowser] = []

    async def launch(_playwright):  # noqa: ANN001, ANN202
        browsers.append(_ObservedBrowser())
        return browsers[-1]

    async def run() -> None:
        renderer = ChromiumRenderer(launch=launch)
        try:
            first = await _printing(renderer, browsers, tmp_path / "first.pdf")
            second = await _printing(renderer, browsers, tmp_path / "second.pdf")
            browser = browsers[-1]
            # Just at the limit is allowed; one byte over is not.
            held[_FAKE_PID + 1] = render_module.RENDERER_MEMORY_BYTES
            await asyncio.sleep(render_module._GUARD_SECONDS * 5)
            assert not first.done()
            held[_FAKE_PID + 1] = render_module.RENDERER_MEMORY_BYTES + 1
            with pytest.raises(PdfRenderError) as failed:
                await asyncio.wait_for(first, 5)
            assert str(failed.value) == render_module.MEMORY_MESSAGE
            assert ended == [_FAKE_PID + 1]
            # The other export, in the same browser, goes on and prints.
            assert not second.done() and not browser.closed
            browser.print_may_end[2].set()
            await asyncio.wait_for(second, 30)
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())

    assert (tmp_path / "second.pdf").read_bytes() == b"%PDF-1.7 fake"
    assert not (tmp_path / "first.pdf").exists() or (tmp_path / "first.pdf").stat().st_size == 0


def test_a_renderer_that_cannot_be_told_apart_is_still_held_to_the_limit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    held: dict[int, int] = {}
    ended: list[int] = []
    monkeypatch.setattr(render_module, "_resident_bytes", lambda pid: held.get(pid, 80 << 20))
    monkeypatch.setattr(render_module, "_process_started", lambda pid: f"started {pid}")
    monkeypatch.setattr(render_module, "_kill_if_same", lambda pid, _started, *, group: ended.append(pid))
    # A browser that keeps a spare renderer: the page's own cannot be told apart.
    monkeypatch.setattr(render_module, "_new_renderer", lambda running, processes, pages: (
        setattr(running, "renderers", frozenset(pid for pid, kind, _ in processes if kind == "renderer")) or None))
    browsers: list[_ObservedBrowser] = []

    async def launch(_playwright):  # noqa: ANN001, ANN202
        browsers.append(_ObservedBrowser())
        return browsers[-1]

    async def run() -> None:
        renderer = ChromiumRenderer(launch=launch)
        try:
            job = await _printing(renderer, browsers, tmp_path / "out.pdf")
            held[_FAKE_PID + 1] = render_module.RENDERER_MEMORY_BYTES + 1
            await _eventually(lambda: ended == [_FAKE_PID + 1], 5)
            # As Chromium does once its renderer is gone, the print fails.
            browsers[-1].lose_driver()
            with pytest.raises(PdfRenderError) as failed:
                await asyncio.wait_for(job, 30)
            assert str(failed.value) == render_module.MEMORY_MESSAGE
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())


def test_a_processs_memory_is_read_from_the_system(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import os
    import sys

    if not sys.platform.startswith("linux"):
        # Here the system is asked with ps: this process holds some memory, and no process is no answer.
        assert render_module._resident_bytes(os.getpid()) > 10 << 20
        assert render_module._resident_bytes(_FAKE_PID) is None
    (tmp_path / "123").mkdir()
    (tmp_path / "123" / "statm").write_bytes(b"900000 250000 3000 100 0 200000 0\n")
    monkeypatch.setattr(render_module, "_ON_LINUX", True)
    monkeypatch.setattr(render_module, "_PROC", tmp_path)
    # Linux: the second field of /proc/<pid>/statm is the resident size in pages.
    assert render_module._resident_bytes(123) == 250000 * render_module._PAGE_BYTES
    assert render_module._resident_bytes(456) is None


def test_a_picture_too_large_to_draw_is_refused_plainly_and_the_next_export_prints(
    chromium_available: None, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import base64

    monkeypatch.setattr(render_module, "RENDERER_MEMORY_BYTES", 900 << 20)
    bomb = base64.b64encode(_flat_png(16000)).decode()  # 256 million pixels in under 1 MB
    document = f'<!doctype html><p>Plan</p><img src="data:image/png;base64,{bomb}" style="width:100%">'

    async def run() -> None:
        renderer = ChromiumRenderer()
        try:
            with pytest.raises(PdfRenderError) as failed:
                await renderer.render(document, tmp_path / "bomb.pdf")
            assert str(failed.value) == render_module.MEMORY_MESSAGE
            await renderer.render(_LETTER, tmp_path / "letter.pdf")
        finally:
            await renderer.close()

    asyncio.run(run())

    assert "Synthetic notice of renewal" in _pdf_text(tmp_path / "letter.pdf")


def test_an_exports_renderer_may_hold_a_quarter_of_the_servers_memory(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    gib = 1024**3
    meminfo = tmp_path / "meminfo"
    meminfo.write_text("MemTotal:        8040000 kB\nMemFree:          100000 kB\n")
    cgroup = tmp_path / "memory.max"
    monkeypatch.setattr(render_module, "_ON_LINUX", True)
    monkeypatch.setattr(render_module, "_MEMINFO", meminfo)
    monkeypatch.setattr(render_module, "_CGROUP_LIMITS", (cgroup, tmp_path / "absent"))

    # An 8 GB server, no container limit ("max"): 2 GB for one export's renderer.
    cgroup.write_text("max\n")
    assert render_module._server_memory() == 8040000 * 1024
    assert render_module._renderer_limit(8 * gib) == 2 * gib
    # A container held to 4 GB on that server: its own limit counts.
    cgroup.write_text(str(4 * gib))
    assert render_module._server_memory() == 4 * gib
    # A larger server lets a larger document print; a very small one still prints ordinary ones.
    assert render_module._renderer_limit(32 * gib) == 8 * gib
    assert render_module._renderer_limit(1 * gib) == render_module._LEAST_RENDERER_BYTES
    # Unreadable: as if the server had 8 GB.
    meminfo.unlink()
    cgroup.unlink()
    assert render_module._server_memory() == 8 * gib
