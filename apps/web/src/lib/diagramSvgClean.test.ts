import { beforeAll, describe, expect, test } from "vitest";
import { parse } from "rrweb-cssom";
import { cleanDiagramSvg } from "./diagramSvgClean";

// jsdom has no constructed style sheets; the browser's own parser is stood
// in for by the one jsdom itself uses. Real Chromium runs the same code in
// tmp/export-fixes/opus-diagramfix2/gen.
beforeAll(() => {
  const proto = CSSStyleSheet.prototype as unknown as { replaceSync?: (text: string) => void; cssRules?: unknown };
  if (typeof proto.replaceSync === "function") return;
  proto.replaceSync = function replaceSync(this: object, text: string) {
    Object.defineProperty(this, "cssRules", { configurable: true, value: parse(text).cssRules });
  };
});

const ID = "aperture-diagram-7";

function drawing(inner: string, style = ""): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" id="${ID}" viewBox="0 0 10 10" style="max-width: 300px;"><style>${style}</style>${inner}</svg>`;
}

function cleaned(inner: string, style = ""): Document {
  const svg = cleanDiagramSvg(drawing(inner, style));
  expect(svg).not.toBeNull();
  return new DOMParser().parseFromString(svg!, "text/html");
}

describe("what the copy never holds", () => {
  test("event attributes, scripts, frames, pictures, and HTML", () => {
    const doc = cleaned(
      `<g onclick="x()" onmouseover="y()"><rect onload="z()" width="1" height="1"/></g><script>alert(1)</script>` +
        `<image href="https://x/p.png"/><foreignObject><div><img src="https://x/q.png"></div></foreignObject>` +
        `<iframe src="https://x"></iframe><use href="https://x/s.svg#a"/>`,
    );
    const html = doc.body.innerHTML;
    expect(html).not.toMatch(/\son\w+=/i);
    expect(doc.querySelector("script, image, foreignObject, iframe, img")).toBeNull();
    expect(doc.querySelector("use")?.getAttribute("href")).toBeNull();
  });

  test("animation elements, whatever they aim at", () => {
    const doc = cleaned(`<a href="#x"><animate attributeName="href" values="javascript:alert(1)"/><set attributeName="href" to="https://x"/></a>`);
    expect(doc.querySelector("animate, set")).toBeNull();
  });

  test("addresses other than a place in the drawing, in any attribute", () => {
    const doc = cleaned(`<rect fill="url(https://x/p.png)" stroke="url(#${ID}-grad)" filter="url( 'https://x/f.svg#a' )" width="1" height="1"/>`);
    const rect = doc.querySelector("rect")!;
    expect(rect.getAttribute("fill")).toBeNull();
    expect(rect.getAttribute("filter")).toBeNull();
    expect(rect.getAttribute("stroke")).toBe(`url(#${ID}-grad)`);
  });

  test("inline styles keep listed properties with quiet values", () => {
    const doc = cleaned(`<rect style="fill:red;background-image:url(https://x/p.png);position:fixed;z-index:9;stroke-width:2px" width="1" height="1"/>`);
    const style = doc.querySelector("rect")!.getAttribute("style") ?? "";
    expect(style).toContain("fill");
    expect(style).toContain("stroke-width");
    expect(style).not.toMatch(/url|position|z-index/);
  });
});

describe("links", () => {
  test("a web link opens in a new tab with noopener noreferrer, like chat's links", () => {
    const doc = cleaned(`<a xlink:href="https://example.org/page"><text>Go</text></a>`);
    const link = doc.querySelector("a")!;
    expect(link.getAttribute("href")).toBe("https://example.org/page");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  test.each(["javascript:alert(1)", " JaVaScRiPt:alert(1)", "data:text/html,<b>x</b>", "vbscript:x", "file:///etc/passwd", "//evil.example/x"])(
    "%s is not a link in the copy",
    (href) => {
      const doc = cleaned(`<a href="${href}" target="_self"><text>Go</text></a>`);
      expect(doc.querySelector("a")!.getAttribute("href")).toBeNull();
      expect(doc.querySelector("a")!.getAttribute("target")).toBeNull();
      expect(doc.querySelector("text")?.textContent).toBe("Go");
    },
  );
});

describe("style rules", () => {
  test("only rules for the drawing's own parts, with listed properties", () => {
    const doc = cleaned(
      "<g class='node'><rect/></g>",
      `#${ID}{font-family:sans-serif;fill:#333}#${ID} .node rect{fill:#fff;stroke:#000;background-image:url(https://x/a.png)}` +
        `#${ID} .x,body{display:none}#${ID} ~ div{display:none}body{display:none}#outside{display:none}` +
        `@import url(https://x/b.css);@font-face{font-family:x;src:url(https://x/c.woff)}` +
        `@media all{#${ID} .node{fill:red}}#${ID} .ov{position:fixed;z-index:9;fill:red}` +
        `@keyframes dash{to{stroke-dashoffset:0}}`,
    );
    const css = doc.querySelector("style")!.textContent ?? "";
    expect(css).toContain(`#${ID}{font-family:sans-serif;fill:#333}`);
    expect(css).toContain(`#${ID} .node rect{fill:#fff;stroke:#000}`);
    expect(css).toContain(`#${ID} .ov{fill:red}`);
    expect(css).toMatch(/@keyframes dash\{/);
    expect(css).not.toMatch(/body|~|#outside|@import|@font-face|@media|url\(|position|z-index/);
  });
});

describe("ids", () => {
  test("every id starts with the drawing's id and its references follow", () => {
    const doc = cleaned(
      `<defs><marker id="arrow"><path d="M0 0"/></marker><linearGradient id="${ID}_grad"/></defs>` +
        `<path marker-end="url(#arrow)" fill="url(#${ID}_grad)" d="M0 0"/><use href="#arrow"/><g id="root" aria-labelledby="root arrow"/>`,
    );
    expect(doc.querySelector("marker")!.id).toBe(`${ID}-arrow`);
    expect(doc.querySelector("path[marker-end]")!.getAttribute("marker-end")).toBe(`url(#${ID}-arrow)`);
    expect(doc.querySelector("path[marker-end]")!.getAttribute("fill")).toBe(`url(#${ID}_grad)`);
    expect(doc.querySelector("use")!.getAttribute("href")).toBe(`#${ID}-arrow`);
    expect(doc.querySelector("g[aria-labelledby]")!.getAttribute("aria-labelledby")).toBe(`${ID}-root ${ID}-arrow`);
  });
});

describe("what the drawing keeps", () => {
  test("text in order, classes, data marks, and shapes", () => {
    const doc = cleaned(`<g class="node default" data-id="A" data-look="classic" transform="translate(1,2)"><text x="1">One <tspan>two</tspan> three</text></g>`);
    const group = doc.querySelector("g")!;
    expect(group.getAttribute("class")).toBe("node default");
    expect(group.getAttribute("data-id")).toBe("A");
    expect(group.getAttribute("transform")).toBe("translate(1,2)");
    expect(doc.querySelector("text")!.textContent).toBe("One two three");
  });

  test("a deep drawing is copied without running out of stack", () => {
    const depth = 3_000;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" id="${ID}">${"<g>".repeat(depth)}<rect/>${"</g>".repeat(depth)}</svg>`;
    expect(() => cleanDiagramSvg(svg)).not.toThrow();
  });

  // Parses a drawing past the element bound: seconds of work on a slow machine.
  test("a drawing past its element bound is not shown", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" id="${ID}">${"<rect/>".repeat(200_001)}</svg>`;
    expect(cleanDiagramSvg(svg)).toBeNull();
  }, 60_000);

  test("anything that is not a drawing gives nothing", () => {
    expect(cleanDiagramSvg("<div>hi</div>")).toBeNull();
    expect(cleanDiagramSvg("")).toBeNull();
  });
});
