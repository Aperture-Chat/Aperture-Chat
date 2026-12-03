from __future__ import annotations

import asyncio
import re
import threading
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
    PICTURE_ORIGIN,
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
    assert f"img-src data: {PICTURE_ORIGIN};" in head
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


def _data_url(data: bytes, kind: str = "jpeg") -> str:
    import base64

    return f"data:image/{kind};base64,{base64.b64encode(data).decode()}"


def test_pictures_leave_the_markup_for_addresses_answered_from_memory() -> None:
    seal = _data_url(_JPEG)
    document = (
        "<html><head><style>.x{background:url(data:image/png;base64,iVBORw0KGgo=)}</style></head><body>"
        f'<p><img alt="Seal" src="{seal}"></p><p><img src="{seal}" width="40"></p>'
        f'<p>Write src="{seal}" in the page to embed it.</p>'
        '<p><img src="data:image/svg+xml;utf8,%3Csvg%2F%3E"><img src="data:image/png;base64,not base64!"></p>'
        "</body></html>"
    )

    markup, pictures = pictures_by_address(document)

    assert markup.count(f'src="{PICTURE_ORIGIN}/0"') == 2
    assert pictures == {f"{PICTURE_ORIGIN}/0": (_JPEG, "image/jpeg")}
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


def test_one_export_cannot_reach_another_exports_picture(chromium_available: None, tmp_path: Path) -> None:
    with_seal = f'<div class="draft-print-root"><img src="{_data_url(_JPEG)}" width="120" height="120"></div>'
    guessing = f'<div class="draft-print-root"><p>Guess.</p><img src="{PICTURE_ORIGIN}/0" width="120" height="120"></div>'

    async def scenario(renderer: ChromiumRenderer, _launch: CountingLaunch) -> None:
        await renderer.render(print_document_html(_source(body_html=with_seal), ""), tmp_path / "seal.pdf")
        await renderer.render(print_document_html(_source(body_html=guessing), ""), tmp_path / "guess.pdf")

    _with_renderer(scenario)

    with pikepdf.open(tmp_path / "guess.pdf") as pdf:
        drawn = [image.read_raw_bytes() for page in pdf.pages for image in page.get_images().values()]
    assert _JPEG not in drawn


def test_a_browser_that_has_carried_a_lot_is_replaced_between_exports(chromium_available: None, tmp_path: Path) -> None:
    # Playwright's helper process keeps much of the memory that markup and
    # PDF bytes passed through it; a fresh browser gives it back. The fresh
    # one is started at once, so the next export still finds it running.
    launch = CountingLaunch()
    seen = []

    async def until(condition) -> None:  # noqa: ANN001
        for _ in range(500):
            if condition():
                return
            await asyncio.sleep(0.01)
        raise AssertionError("condition never held")

    async def run() -> None:
        renderer = ChromiumRenderer(launch=launch, replace_after_bytes=1)
        try:
            await renderer.render(_LETTER, tmp_path / "first.pdf")
            await until(lambda: len(launch.browsers) == 2 and launch.browsers[1].is_connected())
            seen.append([browser.is_connected() for browser in launch.browsers])
            # Two exports at once share the fresh browser; neither is cut off.
            await asyncio.gather(
                renderer.render(_LETTER, tmp_path / "second.pdf"),
                renderer.render(_LETTER, tmp_path / "third.pdf"),
            )
            await until(lambda: len(launch.browsers) == 3 and launch.browsers[2].is_connected())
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
_ADDRESS = f"{PICTURE_ORIGIN}/0"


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

    markup, pictures = pictures_by_address(body)

    assert markup == f"<p>Before.</p>{tag.replace('@', _ADDRESS)}<p>After.</p>"
    assert pictures == {_ADDRESS: (_JPEG, "image/jpeg")}


def test_a_picture_written_with_character_references_is_read_as_the_browser_reads_it() -> None:
    encoded = _SEAL.replace("/", "&#47;").replace("data:", "data&colon;")

    markup, pictures = pictures_by_address(f'<img src="{encoded}">')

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

    markup, pictures = pictures_by_address(body)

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

    markup, pictures = pictures_by_address(body)

    assert sorted(pictures.values()) == sorted(
        [(_JPEG, "image/jpeg"), (_JPEG, "image/png"), (_JPEG, "image/gif"), (_JPEG, "image/webp")]
    )
    # Anything else stays where it was, as a data: address.
    for kept in ("image/svg+xml", "text/html", "image/x-icon"):
        assert f'src="data:{kept};base64,{data}"' in markup
    assert markup.count(f'src="{PICTURE_ORIGIN}/') == 4


def test_one_picture_used_many_times_has_one_address_and_twenty_pictures_have_twenty() -> None:
    import base64

    seals = [_SEAL] * 30
    others = [f"data:image/png;base64,{base64.b64encode(bytes([index]) * 64).decode()}" for index in range(20)]
    body = "".join(f'<p><img src="{src}"></p>' for src in seals + others)

    markup, pictures = pictures_by_address(body)

    assert len(pictures) == 21
    assert markup.count(f'src="{_ADDRESS}"') == 30
    assert "data:" not in markup


def test_a_picture_without_a_source_or_with_an_unquoted_one_is_read_as_the_browser_reads_it() -> None:
    # An unquoted value is whole, whatever letters it starts and ends with;
    # a picture element with no src does not stop the others from moving.
    letters = "data:image/png;base64,AAAd"
    body = f'<img alt="Empty frame"><img src={_SEAL} alt=seal><img src={letters}>'

    markup, pictures = pictures_by_address(body)

    assert markup == f'<img alt="Empty frame"><img src={_ADDRESS} alt=seal><img src={PICTURE_ORIGIN}/1>'
    assert pictures == {_ADDRESS: (_JPEG, "image/jpeg"), f"{PICTURE_ORIGIN}/1": (b"\x00\x00\x1d", "image/png")}


def test_nothing_after_plaintext_is_a_picture_even_past_a_closing_tag() -> None:
    # A browser reads everything after <plaintext> as text to the end of the
    # markup; nothing closes it.
    body = f'<p>Exhibit</p><plaintext>Raw notes</plaintext><img src="{_SEAL}">'

    markup, pictures = pictures_by_address(body)

    assert (markup, pictures) == (body, {})


def test_picture_data_a_browser_would_refuse_is_left_as_written() -> None:
    # Only ASCII whitespace may sit inside base64 data; any other stray
    # character makes a browser refuse the picture, so it is not moved.
    body = '<img src="data:image/png;base64,iVBORw0KGgo=!"><img src="data:image/jpeg;base64,AA*AA">'

    markup, pictures = pictures_by_address(body)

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
    markup, pictures = pictures_by_address(body)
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


def _answer(url: str, *, navigation: bool) -> list[tuple[str, dict]]:
    route = _FakeRoute(_FakeRequest(url, navigation=navigation))
    asyncio.run(render_module._refuse(route, pictures={_ADDRESS: (_JPEG, "image/jpeg")}))
    return route.answers


def test_a_navigation_to_a_picture_or_font_address_is_answered_in_place() -> None:
    font = f"{FONT_ORIGIN}/{BUNDLED_FACES[0].file}"

    assert _answer(_ADDRESS, navigation=True) == [("fulfill", {"status": 204})]
    assert _answer(font, navigation=True) == [("fulfill", {"status": 204})]


def test_a_picture_is_served_as_a_picture_the_browser_may_not_reinterpret() -> None:
    [(kind, answer)] = _answer(_ADDRESS, navigation=False)

    assert kind == "fulfill"
    assert answer["status"] == 200
    assert answer["body"] == _JPEG
    assert answer["content_type"] == "image/jpeg"
    assert answer["headers"]["X-Content-Type-Options"] == "nosniff"


def test_a_refresh_to_a_picture_address_leaves_the_document_in_place(chromium_available: None, tmp_path: Path) -> None:
    body = (
        f'<div class="draft-print-root"><meta http-equiv="refresh" content="0;url={_ADDRESS}">'
        f'<p>The document stays.</p><img src="{_SEAL}" width="60" height="60"></div>'
    )

    _render(print_document_html(_source(body_html=body), ""), tmp_path / "stays.pdf")

    assert "The document stays." in PdfReader(tmp_path / "stays.pdf").pages[0].extract_text()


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


async def _eventually(condition, seconds: float = 10) -> None:  # noqa: ANN001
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
            started = time.monotonic()
            await asyncio.wait_for(renderer.render(_LETTER, tmp_path / "next.pdf"), 20)
            timings["next"] = time.monotonic() - started
            await _eventually(lambda: not _alive(pid))
        finally:
            with suppress(ProcessLookupError):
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


class _FakeSession:
    def __init__(self, context: "_FakeContext") -> None:
        self.context = context

    async def send(self, method: str, _params: dict | None = None) -> dict:
        if method == "Page.printToPDF":
            await self.context.browser.printing(self.context.number)
            return {"stream": "1"}
        if method == "IO.read":
            return {"data": "%PDF-1.7 fake", "eof": True}
        return {}


class _FakePage:
    def set_default_timeout(self, _ms: float) -> None:
        return None

    async def set_content(self, *_args: object, **_kwargs: object) -> None:
        return None

    async def evaluate(self, *_args: object) -> bool:
        return True


class _FakeContext:
    def __init__(self, browser: "_FakeBrowser", number: int) -> None:
        self.browser = browser
        self.number = number

    async def route(self, *_args: object) -> None:
        return None

    async def new_page(self) -> _FakePage:
        return _FakePage()

    async def new_cdp_session(self, _page: _FakePage) -> _FakeSession:
        return _FakeSession(self)

    async def close(self) -> None:
        if self.number in self.browser.stuck_contexts:
            raise RuntimeError("context would not close")


class _FakeBrowser:
    """A browser whose contexts print when told to, and that can go away."""

    def __init__(self, stuck_contexts: frozenset[int] = frozenset()) -> None:
        self.stuck_contexts = stuck_contexts
        self.opened = 0
        self.connected = True
        self.closed = False
        self.print_started: dict[int, asyncio.Event] = {}
        self.print_may_end: dict[int, asyncio.Event] = {}
        self._handlers: list = []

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
        await self.print_may_end[number].wait()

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
            second = asyncio.create_task(renderer.render(_LETTER, tmp_path / "second.pdf"))
            await _eventually(lambda: bool(browsers) and browsers[0].opened == 2)
            browser = browsers[0]
            browser.print_may_end[1].set()
            await asyncio.wait_for(first, 5)
            # The first export's context would not close: its browser is not
            # trusted with new exports, but the second export finishes in it.
            assert not browser.closed
            browser.print_may_end[2].set()
            await asyncio.wait_for(second, 5)
            await _eventually(lambda: browser.closed)
            third = asyncio.create_task(renderer.render(_LETTER, tmp_path / "third.pdf"))
            await _eventually(lambda: len(browsers) == 2 and browsers[1].opened == 1)
            browsers[1].print_may_end[1].set()
            await asyncio.wait_for(third, 5)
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
            await asyncio.wait_for(browsers[0].print_started[1].wait(), 5)
            started = time.monotonic()
            browsers[0].went_away()
            with pytest.raises(PdfRenderError) as failure:
                await asyncio.wait_for(job, 5)
            outcome["seconds"] = time.monotonic() - started
            outcome["message"] = str(failure.value)
        finally:
            await asyncio.wait_for(renderer.close(), 30)

    asyncio.run(run())

    assert outcome["seconds"] < 1
    assert outcome["message"] == render_failure_message(RuntimeError("Target crashed"))


def test_two_exports_at_once_each_see_only_their_own_pictures(chromium_available: None, tmp_path: Path) -> None:
    import io

    from PIL import Image

    def jpeg(color: tuple[int, int, int]) -> bytes:
        buffer = io.BytesIO()
        Image.new("RGB", (48, 48), color).save(buffer, "JPEG", quality=80)
        return buffer.getvalue()

    red, blue = jpeg((200, 30, 30)), jpeg((30, 30, 200))

    def illustrated(picture: bytes, name: str) -> str:
        body = (
            f'<div class="draft-print-root"><p>{name}</p><img src="{_data_url(picture)}" width="60" height="60">'
            f'<img src="{PICTURE_ORIGIN}/1" width="60" height="60"></div>'
        )
        return print_document_html(_source(body_html=body), "")

    async def scenario(renderer: ChromiumRenderer, _launch: CountingLaunch) -> None:
        await asyncio.gather(
            renderer.render(illustrated(red, "Red"), tmp_path / "red.pdf"),
            renderer.render(illustrated(blue, "Blue"), tmp_path / "blue.pdf"),
        )

    _with_renderer(scenario)

    for name, own in (("red.pdf", red), ("blue.pdf", blue)):
        with pikepdf.open(tmp_path / name) as pdf:
            drawn = [image.read_raw_bytes() for page in pdf.pages for image in page.get_images().values()]
        # The other export's picture is never drawn; the guessed address
        # shows only the browser's broken-picture mark.
        assert own in drawn
        assert (blue if own == red else red) not in drawn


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
        await asyncio.wait_for(renderer.close(), 5)
        outcome["seconds"] = time.monotonic() - began
        # The export that was waiting is told plainly; it was not canceled itself.
        with pytest.raises(PdfRenderError):
            await asyncio.wait_for(waiting, 5)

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


def _fake_browsers(monkeypatch: pytest.MonkeyPatch) -> list[_ObservedBrowser]:
    """Every browser the renderer starts, in order, without Playwright's driver."""
    browsers: list[_ObservedBrowser] = []

    async def start(_launch):  # noqa: ANN001, ANN202
        browsers.append(_ObservedBrowser())
        return render_module._Browser(manager=_FakeManager(), browser=browsers[-1], pid=None)

    monkeypatch.setattr(render_module, "_start_browser", start)
    return browsers


async def _print_one(renderer: ChromiumRenderer, browsers: list[_ObservedBrowser], destination: Path) -> None:
    job = asyncio.create_task(renderer.render(_LETTER, destination))
    await _eventually(lambda: bool(browsers) and any(not event.is_set() for event in browsers[-1].print_may_end.values()))
    browser = browsers[-1]
    browser.print_may_end[browser.opened].set()
    await asyncio.wait_for(job, 5)


@pytest.mark.parametrize(("limit_offset", "replaced"), [(0, True), (1, False)])
def test_a_browser_is_replaced_once_it_has_carried_its_limit_and_not_a_byte_before(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, limit_offset: int, replaced: bool
) -> None:
    browsers = _fake_browsers(monkeypatch)
    carried = len(_LETTER) + len(b"%PDF-1.7 fake")

    async def run() -> None:
        renderer = ChromiumRenderer(replace_after_bytes=carried + limit_offset)
        try:
            await _print_one(renderer, browsers, tmp_path / "first.pdf")
            await asyncio.sleep(0.1)
            assert browsers[0].closed is replaced
            assert len(browsers) == (2 if replaced else 1)
        finally:
            await asyncio.wait_for(renderer.close(), 5)

    asyncio.run(run())


def test_closing_the_renderer_ends_an_export_still_printing_and_stops_its_browser_once(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    browsers = _fake_browsers(monkeypatch)

    async def run() -> None:
        renderer = ChromiumRenderer()
        job = asyncio.create_task(renderer.render(_LETTER, tmp_path / "cut.pdf"))
        await _eventually(lambda: bool(browsers) and 1 in browsers[0].print_started)
        await asyncio.wait_for(browsers[0].print_started[1].wait(), 5)

        await asyncio.wait_for(renderer.close(), 5)

        with pytest.raises(PdfRenderError):
            await asyncio.wait_for(job, 5)
        # The print the browser left unanswered is abandoned, not left running.
        await _eventually(lambda: browsers[0].prints_abandoned == [1], 1)
        await asyncio.wait_for(renderer.close(), 5)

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
            await asyncio.wait_for(renderer.close(), 5)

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
        await asyncio.wait_for(browsers[0].print_started[1].wait(), 5)
        # The worn browser is still stopping when the renderer is closed.
        browsers[0].close_may_end.clear()
        browsers[0].print_may_end[1].set()
        await asyncio.wait_for(job, 5)
        closing = asyncio.create_task(renderer.close())
        await asyncio.sleep(0.05)
        browsers[0].close_may_end.set()
        await asyncio.wait_for(closing, 5)
        await asyncio.sleep(0.1)
        assert len(browsers) == 1

        await _print_one(renderer, browsers, tmp_path / "again.pdf")
        await _eventually(lambda: len(browsers) == 3, 2)
        await asyncio.wait_for(renderer.close(), 5)

    asyncio.run(run())


def test_a_context_that_opens_too_late_is_closed_when_it_arrives(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    browsers = _fake_browsers(monkeypatch)
    monkeypatch.setattr(render_module, "_CONTEXT_CLOSE_SECONDS", 0.1)

    async def run() -> None:
        renderer = ChromiumRenderer()
        try:
            printing = asyncio.create_task(renderer.render(_LETTER, tmp_path / "first.pdf"))
            await _eventually(lambda: bool(browsers) and 1 in browsers[0].print_started)
            await asyncio.wait_for(browsers[0].print_started[1].wait(), 5)
            # The browser stays up for the export printing in it, so a context
            # that opens after its export gave up must not be left open there.
            browsers[0].context_may_open.clear()
            with pytest.raises(PdfRenderError):
                await renderer.render(_LETTER, tmp_path / "late.pdf")
            browsers[0].context_may_open.set()
            await _eventually(lambda: 2 in browsers[0].contexts_closed, 2)
            browsers[0].print_may_end[1].set()
            await asyncio.wait_for(printing, 5)
        finally:
            await asyncio.wait_for(renderer.close(), 5)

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
                _FakeManager(stop_hangs=True, process=driver), _StoppingBrowser(hangs=True), chromium.pid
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
