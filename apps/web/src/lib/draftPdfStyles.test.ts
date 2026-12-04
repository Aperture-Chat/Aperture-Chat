import { afterEach, describe, expect, test, vi } from "vitest";
import { printMarkup, printableRules, printableStyleText, withPrintableStyles, type StyleRule } from "./draftPdfStyles";
import { sampleChartHtml } from "./documentChart";

const BODY =
  '<div id="aperture-draft-print-root" class="draft-print-root">' +
  '<div class="draft-print-pages"><h1>Harbor Lease</h1><p>Rent is due monthly.</p>' +
  '<table class="document-data-table"><tr><td>Dock</td></tr></table></div></div>';

const pageStyles: HTMLStyleElement[] = [];

afterEach(() => {
  pageStyles.splice(0).forEach((style) => style.remove());
});

/** jsdom reads styles only in the page itself, so the rules come from there;
 * the markup is parsed apart from the page, as in the export. */
function printable(css: string) {
  const style = document.createElement("style");
  style.media = "not all";
  style.textContent = css;
  document.head.append(style);
  pageStyles.push(style);
  return printableRules(style.sheet!.cssRules, new DOMParser().parseFromString(BODY, "text/html"));
}

describe("printableRules", () => {
  test("sends the rules that can style the print surface and leaves out the rest of the app", () => {
    const css = printable(
      [
        ":root { --ink: #111; }",
        "body.is-draft-printing .draft-print-root { margin: 0px; }",
        ".draft-print-root p { color: rgb(17, 17, 17); }",
        ".document-data-table td, .chat-composer textarea { padding: 4px; }",
        ".app-shell { display: grid; }",
        ".chat-composer textarea { resize: none; }",
        "p:hover { color: blue; }",
      ].join("\n"),
    );

    expect(css).toContain("--ink: #111");
    expect(css).toContain("body.is-draft-printing .draft-print-root {");
    expect(css).toContain(".draft-print-root p {");
    // One selector in the list can match, so the whole rule stays.
    expect(css).toContain(".document-data-table td, .chat-composer textarea");
    expect(css).not.toContain(".app-shell");
    expect(css).not.toContain("resize: none");
    // Nothing is hovered in a PDF.
    expect(css).not.toContain("color: blue");
  });

  test("keeps decorations drawn before or after matching elements", () => {
    const css = printable('h1::before { content: "§"; }\n.sidebar-item::after { content: "›"; }');

    expect(css).toContain("h1::before");
    expect(css).not.toContain("sidebar-item");
  });

  test("keeps print and screen blocks only for the rules inside them that can match", () => {
    const css = printable(
      "@media print { .draft-print-root h1 { font-size: 20pt; } .app-sidebar { display: none; } }\n" +
        "@media screen { .app-sidebar { width: 280px; } }",
    );

    expect(css).toContain("@media print");
    expect(css).toContain("font-size: 20pt");
    expect(css).not.toContain("app-sidebar");
    expect(css).not.toContain("@media screen");
  });

  test("keeps page size, font, and animation rules as they are", () => {
    const css = printable(
      "@page { size: 612pt 1008pt; margin: 0.5in; }\n" +
        '@font-face { font-family: "Firm Serif"; src: url("data:font/ttf;base64,AAAA"); }\n' +
        "@keyframes fade { from { opacity: 0; } to { opacity: 1; } }",
    );

    expect(css).toContain("612pt 1008pt");
    expect(css).toContain("Firm Serif");
    expect(css).toContain("@keyframes fade");
  });
});

test("a page rule is kept whole, also where the browser gives it rules of its own", () => {
  // Chromium lists @page as a block (its margin boxes); here it has none.
  const pageRule = { type: 6, cssText: "@page { margin: 0.75in; }", cssRules: [] };
  const printBlock = { type: 4, conditionText: "print", cssText: "@media print { @page { margin: 0.75in; } }", cssRules: [pageRule] };

  const css = printableRules([printBlock] as unknown as CSSRuleList, new DOMParser().parseFromString(BODY, "text/html"));

  expect(css).toContain("@page { margin: 0.75in; }");
});

/** A browser that reads styles in a document apart from the page: jsdom does
 * so in an iframe's document, so the parsed markup is put there. */
function readStylesApart() {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const parse = vi.spyOn(DOMParser.prototype, "parseFromString").mockImplementation((html: string) => {
    const markup = frame.contentDocument!;
    markup.body.innerHTML = html;
    return markup;
  });
  return () => {
    parse.mockRestore();
    frame.remove();
  };
}

test("a browser that reads the styles apart from the page sends only those that can apply", () => {
  const restore = readStylesApart();
  try {
    const source = {
      title: "Harbor Lease",
      lang: "en-US",
      body_html: BODY,
      css: ".draft-print-root p { color: rgb(17, 17, 17); }\n.app-shell { display: grid; }",
    };

    const sent = withPrintableStyles(source);

    expect(sent).toEqual({ ...source, css: expect.any(String) });
    expect(sent.css).toContain(".draft-print-root p");
    expect(sent.css).not.toContain(".app-shell");
  } finally {
    restore();
  }
});

test("a browser that cannot read the styles apart from the page sends them all", () => {
  const source = { title: "Harbor Lease", lang: "en-US", body_html: BODY, css: ".app-shell { display: grid; }" };

  expect(withPrintableStyles(source)).toEqual(source);
});

/* The rule walk on its own: the browser's rules as plain objects, and a
 * stand-in for "can this selector match the print surface". jsdom cannot
 * read styles apart from the page, so this is how the filtering itself is
 * tested; the real browser is checked by the pixel comparison script. */
describe("printableStyleText", () => {
  const STYLE = 1;
  const MEDIA = 4;
  const style = (selectorText: string, body = "color: red;", cssRules?: StyleRule[]): StyleRule => ({
    type: STYLE,
    selectorText,
    cssText: `${selectorText} { ${body}${cssRules ? ` ${cssRules.map((rule) => rule.cssText).join(" ")}` : ""} }`,
    ...(cssRules ? { cssRules } : {}),
  });
  const matching = (...present: string[]) => (selector: string) => present.some((name) => selector.includes(name));

  test("keeps a rule one of whose selectors can match and drops the rest", () => {
    const css = printableStyleText([style(".draft-print-root p"), style(".app-shell")], matching("draft-print-root"));

    expect(css).toContain(".draft-print-root p");
    expect(css).not.toContain(".app-shell");
  });

  test("a rule holding nested rules is kept even when its own selector cannot match", () => {
    // .unused { :is(.target, &) { ... } } matches .target on its own.
    const nested = style(":is(.target, &)", "background: pink;");
    const outer = style(".unused-parent", "color: red;", [nested]);
    const notNested = style(".unused-parent", "color: red;", [style(".target:not(&)")]);

    const css = printableStyleText([outer, notNested, style(".unused-rule")], matching("target"));

    expect(css).toContain(":is(.target, &)");
    expect(css).toContain(".target:not(&)");
    expect(css).not.toContain(".unused-rule");
  });

  test("a rule whose nested list is empty is judged by its own selector", () => {
    const css = printableStyleText([style(".unused-parent", "color: red;", [])], matching("target"));

    expect(css).toBe("");
  });

  test("a conditional block keeps only the rules inside that can match, and goes when none can", () => {
    const print: StyleRule = {
      type: MEDIA,
      conditionText: "print",
      cssText: "@media print { ... }",
      cssRules: [style(".draft-print-root h1", "font-size: 20pt;"), style(".app-sidebar", "display: none;")],
    };
    const screen: StyleRule = { type: MEDIA, conditionText: "screen", cssText: "@media screen { ... }", cssRules: [style(".app-sidebar")] };

    const css = printableStyleText([print, screen], matching("draft-print-root"));

    expect(css).toContain("@media print {");
    expect(css).toContain("font-size: 20pt");
    expect(css).not.toContain("app-sidebar");
    expect(css).not.toContain("@media screen");
  });

  test("other at-rules travel whole", () => {
    const fontFace: StyleRule = { type: 5, cssText: '@font-face { font-family: "Firm Serif"; }' };

    expect(printableStyleText([fontFace], () => false)).toBe('@font-face { font-family: "Firm Serif"; }');
  });
});

describe("printMarkup", () => {
  const source = (lang: string) => ({ title: "Bail", lang, body_html: BODY, css: "" });

  test("sets up the print surface as the renderer does: its language and the printing body", () => {
    const markup = printMarkup(source("fr-CA"));

    expect(markup.documentElement.lang).toBe("fr-CA");
    expect(markup.body.className).toBe("is-draft-printing");
    expect(markup.querySelector("#aperture-draft-print-root h1")?.textContent).toBe("Harbor Lease");
  });

  test("rules for the document's language are kept, rules for other languages are not", () => {
    const style = document.createElement("style");
    style.media = "not all";
    style.textContent = ":lang(fr) p { quotes: auto; }\n:lang(de) p { hyphens: auto; }";
    document.head.append(style);
    pageStyles.push(style);

    const css = printableRules(style.sheet!.cssRules, printMarkup(source("fr-CA")));

    expect(css).toContain("quotes: auto");
    expect(css).not.toContain("hyphens");
  });
});

test("a chart's bar styles travel with a PDF export, so its bars print filled", () => {
  const restore = readStylesApart();
  try {
    const chartRules =
      ".document-chart-bars { display: grid; height: 230px; background: #f8fbfc; }\n" +
      ".document-chart-bars span { display: block; background: linear-gradient(180deg, #0b95a0, #0d6471); }";
    const source = {
      title: "Quarterly",
      lang: "en-US",
      body_html: `<div class="draft-print-root"><p>Before.</p>${sampleChartHtml()}</div>`,
      css: `${chartRules}\n.app-shell { display: grid; }`,
    };

    const sent = withPrintableStyles(source);

    expect(sent.css).toContain(".document-chart-bars span");
    expect(sent.css).toContain("linear-gradient");
    expect(sent.css).not.toContain(".app-shell");
  } finally {
    restore();
  }
});
