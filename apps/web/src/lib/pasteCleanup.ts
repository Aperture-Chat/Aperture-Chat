import { isDocumentChart } from "./documentChart";
import { isSafePictureAddress, sanitizeDocumentHtml } from "./draftRedline";
import { pictureDimensions, pictureFormat } from "./pictureBytes";
import { removePicture } from "./revisionAssets";

/**
 * Cleans HTML pasted into the document canvas, like Word's "Merge
 * Formatting": structure (headings, lists, tables, links, images) and
 * emphasis (bold, italic, underline, strikethrough) are kept, while the
 * source page's fonts, sizes, colors, and backgrounds are dropped so pasted
 * text matches the document around it.
 */
export function cleanPastedHtml(html: string): string {
  if (typeof document === "undefined") return sanitizeDocumentHtml(html);
  const template = document.createElement("template");
  template.innerHTML = html
    // Word and Google Docs wrap the clipboard in document chrome.
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\/?o:p[^>]*>/gi, "");
  promoteStyledEmphasis(template.content);
  givePicturesTheirAddress(template.content);
  // Copying everything from an imported document can carry its hidden page
  // setup; pasted content never brings another document's page with it.
  template.content.querySelectorAll(".document-page-setup").forEach((node) => node.remove());
  const sanitized = sanitizeDocumentHtml(template.innerHTML);
  const cleaned = document.createElement("template");
  cleaned.innerHTML = sanitized;
  // A pasted picture that names no address shows nothing.
  cleaned.content.querySelectorAll("img:not([src])").forEach(removePicture);
  dropClaimedChartClasses(cleaned.content);
  outsideCharts(cleaned.content.querySelectorAll<HTMLElement>("[style]")).forEach((element) => {
    const align = element.style.textAlign;
    element.removeAttribute("style");
    if (align && /^(center|right|justify)$/.test(align) && /^(P|H[1-6]|LI|TD|TH)$/.test(element.tagName)) {
      element.style.textAlign = align;
    }
  });
  cleaned.content.querySelectorAll<HTMLElement>("[class]").forEach((element) => {
    const kept = Array.from(element.classList).filter((name) => name.startsWith("document-"));
    if (kept.length) element.className = kept.join(" ");
    else element.removeAttribute("class");
  });
  // Spans that only carried source styling are noise once it is gone.
  outsideCharts(cleaned.content.querySelectorAll("span:not([class]):not([style])")).forEach((span) => {
    span.replaceWith(...Array.from(span.childNodes));
  });
  outsideCharts(cleaned.content.querySelectorAll("div")).forEach((div) => {
    if (div.querySelector("p,h1,h2,h3,h4,h5,h6,ul,ol,table,blockquote,pre,figure,div")) {
      div.replaceWith(...Array.from(div.childNodes));
      return;
    }
    const paragraph = document.createElement("p");
    paragraph.append(...Array.from(div.childNodes));
    div.replaceWith(paragraph);
  });
  return cleaned.innerHTML.trim();
}

const CHART_CLASSES = ["document-chart-block", "document-chart-bars"];

/** Markup that only claims to be a chart (the class names, not the exact
 * structure Insert > Chart makes) loses the claim, and is cleaned like the
 * rest of the paste. */
function dropClaimedChartClasses(root: DocumentFragment) {
  root.querySelectorAll(CHART_CLASSES.map((name) => `.${name}`).join(",")).forEach((element) => {
    const chart = element.closest("figure.document-chart-block");
    if (chart && isDocumentChart(chart) && (element === chart || element.parentElement === chart)) return;
    element.classList.remove(...CHART_CLASSES);
    if (!element.classList.length) element.removeAttribute("class");
  });
}

/** The elements that are not a chart's bars. A chart is the editor's own
 * block, drawn from its markup (each bar is a span whose height is its
 * value), so a chart copied from a draft keeps its bars; its caption is
 * cleaned like any text. */
function outsideCharts<T extends Element>(elements: NodeListOf<T>): T[] {
  return Array.from(elements).filter((element) => !element.closest(".document-chart-bars"));
}

/** The largest long edge the editor shows a picture at; a larger file is
 * only a slower read for the same picture. */
const PICTURE_EDGE_PX = 1400;

type SrcsetCandidate = { url: string; width: number | null; density: number };

/** A candidate's descriptor as the HTML standard allows it: none (1x), a
 * width above zero (`800w`, a height hint after it allowed), or a density
 * above zero (`2x`). Anything else rules the candidate out. */
function candidateSize(descriptor: string): Omit<SrcsetCandidate, "url"> | null {
  const text = descriptor.trim();
  if (!text) return { width: null, density: 1 };
  const width = /^(\d+)w(?:\s+\d+h)?$/i.exec(text);
  if (width) return Number(width[1]) > 0 ? { width: Number(width[1]), density: 1 } : null;
  const density = /^(\d*\.?\d+(?:e[+-]?\d+)?)x$/i.exec(text);
  return density && Number(density[1]) > 0 ? { width: null, density: Number(density[1]) } : null;
}

/** The candidates of a `srcset` attribute, as the HTML standard splits it:
 * an address runs to the next space (an address may hold commas), and its
 * descriptor runs to the next comma. */
export function srcsetCandidates(srcset: string): SrcsetCandidate[] {
  const candidates: SrcsetCandidate[] = [];
  let rest = srcset;
  for (let address = /^[\s,]*(\S+)/.exec(rest); address; address = /^[\s,]*(\S+)/.exec(rest)) {
    rest = rest.slice(address[0].length);
    let descriptor = "";
    if (!address[1].endsWith(",")) {
      descriptor = /^[^,]*/.exec(rest)![0];
      rest = rest.slice(descriptor.length);
    }
    const size = candidateSize(descriptor);
    if (size) candidates.push({ url: address[1].replace(/,+$/, ""), ...size });
  }
  return candidates;
}

/** An address from pasted markup as the editor can use it: one with no
 * scheme (`//host/...`) is on the web, and needs a host. One relative to the
 * copied page (`/api/...`, `images/...`) names that site's server, not this
 * one, and a place in a page (`#...`) is no picture. */
function pastedPictureAddress(url: string): string | null {
  const trimmed = url.trim();
  const address = trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;
  if (/^https?:\/\//i.test(address)) return isSafePictureAddress(address) ? address.replace(/ /g, "%20") : null;
  return /^data:/i.test(address) && isSafePictureAddress(address) ? address : null;
}

const isDataAddress = (url: string) => /^\s*data:/i.test(url);

/** Below this a picture's file is a placeholder (a blank dot, a blurred
 * preview), not the picture. */
const PLACEHOLDER_BYTES = 1024;
const PLACEHOLDER_EDGE_PX = 64;

/** The bytes of a base64 data address, or null. */
function dataBytes(address: string): Uint8Array | null {
  const base64 = /^\s*data:[^,]*;base64,([A-Za-z0-9+/=\s]*)$/i.exec(address)?.[1];
  if (base64 === undefined) return null;
  try {
    return Uint8Array.from(atob(base64.replace(/\s+/g, "")), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

/** True for data that is a lazy-loading page's placeholder, judged by its
 * size: a small file, or a picture a few pixels across. A real picture
 * pasted as data is kept over anything named beside it. */
function isPlaceholderData(address: string): boolean {
  const bytes = dataBytes(address);
  if (!bytes || bytes.length < PLACEHOLDER_BYTES) return true;
  const format = pictureFormat(bytes);
  const size = format === "png" || format === "jpeg" ? pictureDimensions(bytes, format) : null;
  return Boolean(size && Math.max(size.width, size.height) <= PLACEHOLDER_EDGE_PX);
}

/** True when the picture's own `src` already shows it: a real picture's data,
 * or this app's own address (a copied page's relative one has a srcset, as
 * this app's pictures never do). */
function ownAddressShows(image: HTMLImageElement, own: string): boolean {
  if (!isSafePictureAddress(own)) return false;
  if (isDataAddress(own)) return !isPlaceholderData(own);
  return !own.trim().startsWith("/") || !image.hasAttribute("srcset");
}

/** The largest candidate no wider than the editor shows (a 2x picture at
 * most), or the smallest when every one is wider. */
function chosenCandidate(candidates: SrcsetCandidate[]): string | null {
  if (!candidates.length) return null;
  const size = (candidate: SrcsetCandidate) => candidate.width ?? candidate.density * (PICTURE_EDGE_PX / 2);
  const bySize = [...candidates].sort((left, right) => size(left) - size(right));
  const fitting = bySize.filter((candidate) => size(candidate) <= PICTURE_EDGE_PX);
  return (fitting.at(-1) ?? bySize[0]).url;
}

// A format every browser draws comes first; webp and then avif only when
// nothing else is offered.
const SOURCE_FORMAT_RANK: Record<string, number> = {
  "image/jpeg": 0,
  "image/jpg": 0,
  "image/pjpeg": 0,
  "image/png": 0,
  "image/gif": 0,
  "image/webp": 1,
  "image/avif": 2,
};

/** How good a `<picture>`'s `<source>` is for the draft's white page, lower
 * first, or null for a format the editor cannot draw. A source for any
 * screen beats one for a particular screen, and a dark screen's comes last. */
function sourceRank(source: Element): number | null {
  const type = (source.getAttribute("type") || "image/jpeg").split(";")[0].trim().toLowerCase();
  const format = SOURCE_FORMAT_RANK[type];
  if (format === undefined) return null;
  const media = (source.getAttribute("media") || "").trim().toLowerCase();
  const screen = !media ? 0 : /prefers-color-scheme\s*:\s*dark/.test(media) ? 2 : 1;
  return screen * 3 + format;
}

/** The `<source>`s of the picture's `<picture>`, best first. */
function pictureSources(image: HTMLImageElement): Element[] {
  const picture = image.parentElement?.tagName === "PICTURE" ? image.parentElement : null;
  if (!picture) return [];
  return Array.from(picture.children)
    .filter((child) => child.tagName === "SOURCE")
    .map((source) => ({ source, rank: sourceRank(source) }))
    .filter((ranked): ranked is { source: Element; rank: number } => ranked.rank !== null)
    .sort((left, right) => left.rank - right.rank)
    .map((ranked) => ranked.source);
}

/** The candidates one attribute names: a list in `srcset` and
 * `data-srcset`, a single address (which may hold a space) in `data-src`. */
function namedCandidates(element: Element, name: string): SrcsetCandidate[] {
  const value = element.getAttribute(name) || "";
  if (name !== "data-src") return srcsetCandidates(value);
  return value.trim() ? [{ url: value.trim(), width: null, density: 1 }] : [];
}

/** Every list of addresses that names this picture, best first: its own
 * (`srcset`, then a lazy-loading page's `data-srcset` and `data-src`), then
 * its `<picture>`'s `<source>`s; each holds only addresses the editor can use. */
function candidateLists(image: HTMLImageElement): SrcsetCandidate[][] {
  return [image, ...pictureSources(image)].flatMap((element) =>
    ["srcset", "data-srcset", "data-src"].map((name) =>
      namedCandidates(element, name).flatMap((candidate) => {
        const url = pastedPictureAddress(candidate.url);
        return url ? [{ ...candidate, url }] : [];
      }),
    ),
  );
}

/** The address the picture should have, from the lists that name it: an
 * address on the web before any data (a lazy-loading page puts a blank
 * placeholder there). */
function namedAddress(image: HTMLImageElement): string | null {
  const lists = candidateLists(image);
  const onTheWeb = lists.map((list) => list.filter((candidate) => !isDataAddress(candidate.url)));
  for (const list of [...onTheWeb, ...lists]) {
    const chosen = chosenCandidate(list);
    if (chosen) return chosen;
  }
  return null;
}

/** Each picture gets the address that shows it. One without a usable `src`
 * takes one named in its `srcset`, its lazy-loading `data-srcset` or
 * `data-src`, or its `<picture>`'s `<source>`s; so does one whose `src` is a
 * lazy-loading page's placeholder (a blank dot, a blurred preview, an SVG)
 * or the copied site's own relative address. The sanitizer drops all of
 * those attributes, and the picture would go with them, or be saved as a
 * blank dot. */
function givePicturesTheirAddress(root: DocumentFragment) {
  root.querySelectorAll("img").forEach((image) => {
    const src = image.getAttribute("src") || "";
    if (src.trim().startsWith("//")) image.setAttribute("src", pastedPictureAddress(src) ?? "");
    const own = image.getAttribute("src") || "";
    if (ownAddressShows(image, own)) return;
    const named = namedAddress(image);
    if (named) image.setAttribute("src", named);
  });
}

/** Google Docs marks bold and italic with inline styles, and wraps whole
 * pastes in `<b style="font-weight:normal">`. Emphasis is carried over as
 * real tags before the styles are stripped, and the false bold is dropped. */
function promoteStyledEmphasis(root: DocumentFragment) {
  root.querySelectorAll<HTMLElement>("b,strong").forEach((element) => {
    if (/^(normal|[1-4]00)$/.test(element.style.fontWeight)) {
      element.replaceWith(...Array.from(element.childNodes));
    }
  });
  root.querySelectorAll<HTMLElement>("span[style]").forEach((span) => {
    const wrappers: string[] = [];
    if (/^(bold|[6-9]00)$/.test(span.style.fontWeight)) wrappers.push("strong");
    if (span.style.fontStyle === "italic") wrappers.push("em");
    const decoration = `${span.style.textDecoration} ${span.style.textDecorationLine}`;
    if (decoration.includes("underline")) wrappers.push("u");
    if (decoration.includes("line-through")) wrappers.push("s");
    if (!wrappers.length) return;
    let inner: Node[] = Array.from(span.childNodes);
    wrappers.forEach((tag) => {
      const wrapper = document.createElement(tag);
      wrapper.append(...inner);
      inner = [wrapper];
    });
    span.replaceChildren(...inner);
  });
}

/** Plain text as paragraphs, for "Paste as plain text" (⌘⇧V). */
export function plainTextToParagraphHtml(text: string) {
  const escape = (value: string) =>
    value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const paragraphs = text.replace(/\r\n?/g, "\n").split(/\n{2,}/);
  if (paragraphs.length === 1 && !paragraphs[0].includes("\n")) return escape(paragraphs[0]);
  return paragraphs
    .filter((paragraph) => paragraph.trim())
    .map((paragraph) => `<p>${escape(paragraph).replace(/\n/g, "<br>")}</p>`)
    .join("");
}
