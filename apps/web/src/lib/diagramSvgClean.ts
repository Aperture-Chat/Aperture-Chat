/** A drawing, rebuilt from what is known to be safe before it enters a page.
 *
 * A drawing from Mermaid (or from Aperture's own renderers) is read with the
 * browser's own HTML parser, the way chat puts it on the page, and copied
 * element by element into a new drawing. Only listed elements and attributes
 * are copied; nothing is filtered out by pattern. The copy has:
 * - no event attributes, scripts, frames, pictures, or HTML;
 * - no address but a place inside the drawing, except links to web pages,
 *   which open in a new tab with `noopener noreferrer` like chat's own links;
 * - no animation element (`animate`, `set`) at all;
 * - style rules only for the drawing's own parts (every selector starts at
 *   the drawing's id), with known properties and values that load nothing;
 * - ids that start with the drawing's id, so no part of it can stand in for
 *   a part of the page.
 */

const SVG_NS = "http://www.w3.org/2000/svg";

/** Elements Mermaid and Aperture's renderers draw with. */
const ELEMENTS = new Set([
  "svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "tspan", "textPath",
  "title", "desc", "defs", "marker", "style", "a", "linearGradient", "radialGradient", "stop", "filter",
  "feDropShadow", "feGaussianBlur", "feOffset", "feFlood", "feComposite", "feMerge", "feMergeNode", "feBlend",
  "feColorMatrix", "clipPath", "mask", "pattern", "symbol", "use", "switch",
]);

/** Attributes that only place, size, or paint, plus names and text roles. */
const ATTRIBUTES = new Set([
  "id", "class", "style", "viewBox", "preserveAspectRatio", "width", "height", "x", "y", "x1", "y1", "x2", "y2",
  "cx", "cy", "r", "rx", "ry", "d", "points", "transform", "transform-origin", "dx", "dy", "rotate",
  "textLength", "lengthAdjust", "text-anchor", "dominant-baseline", "alignment-baseline", "baseline-shift",
  "font-family", "font-size", "font-weight", "font-style", "fill", "fill-opacity", "fill-rule", "clip-rule",
  "stroke", "stroke-width", "stroke-dasharray", "stroke-dashoffset", "stroke-linecap", "stroke-linejoin",
  "stroke-miterlimit", "stroke-opacity", "opacity", "color", "display", "visibility", "overflow", "clip-path",
  "mask", "filter", "marker-start", "marker-mid", "marker-end", "refX", "refY", "markerWidth", "markerHeight",
  "markerUnits", "orient", "gradientUnits", "gradientTransform", "spreadMethod", "fx", "fy", "offset",
  "stop-color", "stop-opacity", "stdDeviation", "flood-color", "flood-opacity", "in", "in2", "result", "mode",
  "operator", "values", "type", "patternUnits", "patternContentUnits", "patternTransform", "clipPathUnits",
  "maskUnits", "maskContentUnits", "filterUnits", "primitiveUnits", "role", "name", "xml:space", "xmlns",
  "shape-rendering", "paint-order", "pointer-events", "cursor", "letter-spacing", "word-spacing",
  "text-decoration", "writing-mode", "startOffset", "method", "spacing", "side",
]);

/** Style properties a drawing's rules may set: paint, text, and the size of
 * its own parts. Nothing that places a part outside the drawing. */
const PROPERTIES = new Set([
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-dasharray", "stroke-dashoffset",
  "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-opacity", "opacity", "color", "paint-order",
  "shape-rendering", "mix-blend-mode", "font-family", "font-size", "font-weight", "font-style", "font-variant",
  "line-height", "letter-spacing", "word-spacing", "text-anchor", "text-align", "text-decoration",
  "text-decoration-line", "text-decoration-style", "text-decoration-color", "text-decoration-thickness",
  "text-overflow", "white-space", "dominant-baseline", "alignment-baseline", "baseline-shift", "vertical-align",
  "rx", "ry", "r", "cx", "cy", "display", "visibility", "cursor", "pointer-events", "background-color",
  "max-width", "filter", "marker-start", "marker-mid", "marker-end", "animation-name", "animation-duration",
  "animation-timing-function", "animation-delay", "animation-iteration-count", "animation-direction",
  "animation-fill-mode", "animation-play-state", "transition-duration", "transition-property",
  "transition-timing-function", "transition-delay", "stop-color", "stop-opacity",
]);

/** A value that loads nothing: no address but a place in the drawing, no
 * picture function, no escape. */
const URL_CALL = /url\(([^()]*)\)/gi;

/** The id in a `url(#id)` (bare or in matching quotes), "" for `url(#)`, or
 * null when the parentheses hold anything else. */
function localUrlId(inner: string): string | null {
  const text = inner.trim();
  const quote = /^['"]/.test(text) ? text[0]! : "";
  if (quote && !text.endsWith(quote)) return null;
  const body = quote ? text.slice(1, -1) : text;
  return /^#[^)'"\s]*$/.test(body) ? body.slice(1) : null;
}
const LOADS = /\\|url\s*\(|image-set\s*\(|\bimage\s*\(|cross-fade\s*\(|element\s*\(|\bsrc\s*\(|paint\s*\(|expression\s*\(|@import|(?:java|vb)script\s*:/i;

function isQuietValue(value: string): boolean {
  return !LOADS.test(value.replace(URL_CALL, (match, inner: string) => (localUrlId(inner) === null ? match : " ")));
}

/** Declarations kept from a CSSStyleDeclaration: listed properties with
 * quiet values. */
function quietDeclarations(style: CSSStyleDeclaration): string {
  const kept: string[] = [];
  for (let index = 0; index < style.length; index += 1) {
    const property = style[index]!;
    const value = style.getPropertyValue(property);
    if (PROPERTIES.has(property) && isQuietValue(value)) kept.push(`${property}:${value}`);
  }
  return kept.join(";");
}

/** A selector that reaches only the drawing's own parts: it starts at the
 * drawing's id and never steps sideways (`~`, `+`) out of it. */
function staysInside(selector: string, rootId: string): boolean {
  const text = selector.trim();
  if (/[~+]/.test(text)) return false;
  const start = `#${rootId}`;
  return text === start || (text.startsWith(start) && /^[\s.:#[>]/.test(text.slice(start.length)));
}

/** Splits a selector list on its top-level commas. */
function selectorList(selectorText: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of selectorText) {
    if (char === "," && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    if (char === "(" || char === "[") depth += 1;
    if (char === ")" || char === "]") depth = Math.max(0, depth - 1);
    current += char;
  }
  return [...parts, current];
}

function quietStyleRule(rule: CSSStyleRule, rootId: string): string {
  if (rule.cssRules?.length) return "";
  if (!selectorList(rule.selectorText).every((selector) => staysInside(selector, rootId))) return "";
  const declarations = quietDeclarations(rule.style);
  return declarations ? `${rule.selectorText}{${declarations}}` : "";
}

function quietKeyframes(rule: CSSKeyframesRule): string {
  if (!/^[\w-]+$/.test(rule.name)) return "";
  const frames = Array.from(rule.cssRules as unknown as ArrayLike<CSSKeyframeRule>)
    .map((frame) => `${frame.keyText}{${quietDeclarations(frame.style)}}`)
    .join("");
  return `@keyframes ${rule.name}{${frames}}`;
}

/** The browser's own reading of a style sheet's text, or null where the
 * browser offers none (then no style is kept). Constructed sheets never
 * fetch an `@import`. */
function parsedRules(cssText: string): CSSRuleList | null {
  try {
    const sheet = new CSSStyleSheet();
    if (typeof sheet.replaceSync !== "function") return null;
    sheet.replaceSync(cssText.replace(/@import[^;]*;?/gi, " "));
    return sheet.cssRules;
  } catch {
    return null;
  }
}

/** A <style> element's text with only rules for the drawing's own parts. */
function quietStyleSheet(cssText: string, rootId: string): string {
  const rules = rootId ? parsedRules(cssText) : null;
  if (!rules) return "";
  return Array.from(rules)
    .map((rule) => {
      if ("selectorText" in rule) return quietStyleRule(rule as CSSStyleRule, rootId);
      if (rule.type === 7) return quietKeyframes(rule as CSSKeyframesRule);
      return "";
    })
    .join("");
}

/** An inline style attribute with only listed properties and quiet values,
 * read by the same parser as the drawing's style sheet. */
function quietInlineStyle(value: string): string {
  if (/[{}]/.test(value)) return "";
  const rule = parsedRules(`x{${value}}`)?.[0];
  return rule && "style" in rule ? quietDeclarations((rule as CSSStyleRule).style) : "";
}

const WEB_ADDRESS = /^https?:\/\/[^\s"'<>\\]+$/i;

type CopyContext = { rootId: string; ids: Map<string, string> };

/** An id that starts with the drawing's id. */
function ownId(id: string, context: CopyContext): string {
  if (!context.rootId || id === context.rootId || /^[-_]/.test(id.slice(context.rootId.length)) && id.startsWith(context.rootId)) return id;
  const own = `${context.rootId}-${id}`;
  context.ids.set(id, own);
  return own;
}

/** Local references (`url(#x)`, an `href` of `#x`, `aria-labelledby` ids)
 * pointed at the renamed ids. */
function ownReference(name: string, value: string, context: CopyContext): string {
  const renamed = (id: string) => context.ids.get(id) ?? id;
  if (name === "href") return value.replace(/^#(.+)$/, (_m, id: string) => `#${renamed(id)}`);
  if (name === "aria-labelledby" || name === "aria-describedby") return value.split(/\s+/).map(renamed).join(" ");
  return value.replace(URL_CALL, (match, inner: string) => {
    const id = localUrlId(inner);
    return id ? `url(#${renamed(id)})` : match;
  });
}

function copyLink(source: Element, copy: Element) {
  const href = (source.getAttribute("href") ?? source.getAttribute("xlink:href") ?? "").trim();
  if (!WEB_ADDRESS.test(href)) return;
  copy.setAttribute("href", href);
  copy.setAttribute("target", "_blank");
  copy.setAttribute("rel", "noopener noreferrer");
}

/** A reference to a part of the drawing (`#id`); a link's own address is
 * copied by copyLink. */
function partReference(value: string, element: string): string | null {
  return element !== "a" && /^#[\w.:-]+$/.test(value.trim()) ? value.trim() : null;
}

type ValueCopy = (value: string, element: string, context: CopyContext) => string | null;

/** Attributes read their own way, not by the general rule. */
const OWN_RULES: Record<string, ValueCopy> = {
  id: (value, _element, context) => ownId(value, context),
  style: (value) => quietInlineStyle(value) || null,
  href: partReference,
  "xlink:href": partReference,
};

/** An attribute's value as the copy holds it, or null when it is left out. */
function copiedValue(name: string, value: string, element: string, context: CopyContext): string | null {
  if (Object.hasOwn(OWN_RULES, name)) return OWN_RULES[name]!(value, element, context);
  if (/^(?:data|aria)-[\w-]+$/.test(name)) return value;
  return ATTRIBUTES.has(name) && isQuietValue(value) ? value : null;
}

function copyAttributes(source: Element, copy: Element, context: CopyContext) {
  const element = source.localName;
  for (const attribute of Array.from(source.attributes)) {
    const name = attribute.name === "xlink:href" ? "href" : attribute.name;
    if (name === "xmlns" || name.startsWith("xmlns:")) continue;
    const value = copiedValue(attribute.name, attribute.value, element, context);
    if (value !== null) copy.setAttribute(name, value);
  }
  if (element === "a") copyLink(source, copy);
}

/** The most parts one drawing may have; a drawing past it is not shown. */
const MOST_ELEMENTS = 200_000;

type Pending = { source: Element; copy: Element; depth: number };

/** The deepest nesting copied (the HTML parser's own limit); deeper parts are
 * left out, so writing the copy out never runs out of stack. */
const DEEPEST = 512;

/** A copy of one listed element with its attributes, or null when it is not
 * on the list (it and everything in it is left out). */
function shallowCopy(source: Element, document: Document, context: CopyContext): Element | null {
  if (!ELEMENTS.has(source.localName) || source.namespaceURI !== SVG_NS) return null;
  const copy = document.createElementNS(SVG_NS, source.localName);
  copyAttributes(source, copy, context);
  if (source.localName === "style") copy.textContent = quietStyleSheet(source.textContent ?? "", context.rootId);
  return copy;
}

/** Copies the listed elements under `root` in document order, one at a time
 * (no recursion, so no depth of nesting can overflow the stack). False when
 * the drawing is past MOST_ELEMENTS. */
/** One element's children copied in order (text as text, listed elements
 * shallowly, queued for their own children). False past MOST_ELEMENTS. */
function copyChildren(next: Pending, pending: Pending[], context: CopyContext & { copied: number }): boolean {
  for (const node of Array.from(next.source.childNodes)) {
    if (node.nodeType === 3) next.copy.append(node.textContent ?? "");
    if (node.nodeType !== 1) continue;
    if (++context.copied > MOST_ELEMENTS) return false;
    const copy = shallowCopy(node as Element, next.copy.ownerDocument, context);
    if (!copy) continue;
    next.copy.append(copy);
    pending.push({ source: node as Element, copy, depth: next.depth + 1 });
  }
  return true;
}

function copyTree(root: Element, rootCopy: Element, context: CopyContext): boolean {
  const pending: Pending[] = [{ source: root, copy: rootCopy, depth: 0 }];
  const counted = Object.assign(context, { copied: 0 });
  for (let next = pending.pop(); next; next = pending.pop()) {
    if (next.source.localName === "style" || next.depth >= DEEPEST) continue;
    if (!copyChildren(next, pending, counted)) return false;
  }
  return true;
}

/** Every reference in the copy pointed at the renamed ids. */
function pointReferences(root: Element, context: CopyContext) {
  if (!context.ids.size) return;
  for (const element of [root, ...Array.from(root.querySelectorAll("*"))]) {
    if (element.localName === "style") element.textContent = ownReference("style", element.textContent ?? "", context);
    for (const attribute of Array.from(element.attributes)) {
      if (attribute.name === "id") continue;
      element.setAttribute(attribute.name, ownReference(attribute.name, attribute.value, context));
    }
  }
}

/** The drawing rebuilt from what is known to be safe, as text for the page;
 * null when there is no drawing to read or it is past MOST_ELEMENTS. */
export function cleanDiagramSvg(svg: string): string | null {
  if (typeof DOMParser === "undefined" || typeof XMLSerializer === "undefined") return null;
  try {
    return cleanedCopy(svg);
  } catch {
    return null;
  }
}

function cleanedCopy(svg: string): string | null {
  const parsed = new DOMParser().parseFromString(svg, "text/html");
  const source = parsed.body.querySelector("svg");
  if (!source || source.namespaceURI !== SVG_NS) return null;
  const rootId = /^[\w-]+$/.test(source.id) ? source.id : "";
  const context: CopyContext = { rootId, ids: new Map() };
  const root = parsed.createElementNS(SVG_NS, "svg");
  copyAttributes(source, root, context);
  if (!copyTree(source, root, context)) return null;
  pointReferences(root, context);
  return new XMLSerializer().serializeToString(root);
}
