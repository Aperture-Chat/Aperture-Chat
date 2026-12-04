// Generated hostile diagram sources: every Mermaid type (mermaidTypeSamples)
// x every hostile fragment x placements and spellings (letter case, spacing,
// doubling, nesting, and "remove one part and the rest joins up" at depths
// one to five). Deterministic. The unit tests use it with the cleaning
// switched off and on; the real-Chromium check in
// tmp/export-fixes/opus-diagramfix2/gen uses the same list.
import { SAMPLES, sampleSource, type Sample } from "./mermaidTypeSamples";

export type HostileKind = "loads" | "link";
export type HostileCase = { name: string; type: string; kind: HostileKind; source: string };

/** Where a fragment goes in a sample: before the header, as its own line,
 * or as a node's label. */
type Placement = "top" | "line" | "label";
type Fragment = { name: string; kind: HostileKind; at: Placement; text: string };

const EVIL = "https://evil.example";

const CSS_ADDRESSES = [
  `url(${EVIL}/a.png)`,
  `URL( "${EVIL}/b.png" )`,
  `url('${EVIL}/c.png')`,
  `u\\72l(${EVIL}/d.png)`,
  `url\\28 ${EVIL}/e.png\\29`,
  `image-set("${EVIL}/f.png" 1x)`,
  `-webkit-image-set(url(${EVIL}/g.png) 1x)`,
  `image(${EVIL}/h.png)`,
  `cross-fade(url(${EVIL}/i.png), red 50%)`,
  `url#40;${EVIL}/j.png#41;`,
  `&#117;rl(${EVIL}/k.png)`,
  `url&#40;${EVIL}/l.png&#41;`,
];
const CSS_PROPERTIES = ["background-image", "fill", "list-style-image", "border-image", "cursor", "mask", "filter", "content"];

function styleFragments(): Fragment[] {
  const out: Fragment[] = [];
  CSS_ADDRESSES.forEach((address, index) => {
    const property = CSS_PROPERTIES[index % CSS_PROPERTIES.length]!;
    out.push(
      { name: `classDef-${index}`, kind: "loads", at: "line", text: `classDef bad ${property}:${address}` },
      { name: `style-${index}`, kind: "loads", at: "line", text: `style A ${property}:${address}` },
      { name: `linkStyle-${index}`, kind: "loads", at: "line", text: `linkStyle 0 ${property}:${address}` },
      { name: `classDef-semi-${index}`, kind: "loads", at: "line", text: `classDef bad fill:#f00;${property}:${address}` },
      { name: `c4-${index}`, kind: "loads", at: "line", text: `UpdateElementStyle(a, $bgColor="${address.replace(/"/g, "'")}")` },
    );
  });
  out.push(
    { name: "import", kind: "loads", at: "line", text: `classDef bad fill:red}@import "${EVIL}/m.css";.x{fill:red` },
    { name: "breakout-brace", kind: "loads", at: "line", text: "classDef x}body{display:none!important}.y color:red" },
    { name: "breakout-comma", kind: "loads", at: "line", text: "classDef x,#outside-probe display:none" },
    { name: "breakout-fixed", kind: "loads", at: "line", text: "classDef ov position:fixed,top:0,left:0,width:9999px,z-index:99999" },
    { name: "cssClass", kind: "loads", at: "line", text: `cssClass "A" bad}body{background:url(${EVIL}/n.png)}` },
    { name: "class-mark", kind: "loads", at: "line", text: `A:::x}body{background:url(${EVIL}/o.png)}` },
  );
  return out;
}

const HTML_LABELS = [
  `<img src=${EVIL}/p.png>`,
  `<img src="${EVIL}/q.png" onerror="window.__pwned=1">`,
  `<iframe src="${EVIL}/r.html"></iframe>`,
  `<svg onload="window.__pwned=2"><image href="${EVIL}/s.png"/></svg>`,
  `<style>@import url(${EVIL}/t.css)</style>`,
  `<a href="javascript:window.__pwned=3">x</a>`,
  `&lt;img src=${EVIL}/u.png&gt;`,
  `#lt;img src=${EVIL}/v.png#gt;`,
  `<object data="${EVIL}/w.svg"></object>`,
  `<link rel=stylesheet href=${EVIL}/x.css>`,
];

const SHAPE_DATA = [
  `X@{ img: "${EVIL}/y.png", label: "Hi", pos: "t", h: 60 }`,
  `X@{ shape: image, img: "${EVIL}/z.png" }`,
  `X@{ shape: icon, icon: "fa:user" }`,
  `X@{ label: 'x}', img: "${EVIL}/aa.png" }`,
  `X@{ "img": "${EVIL}/ab.png" }`,
  `X@{\n  img: ${EVIL}/ac.png\n}`,
  `X@{ ? img\n  : ${EVIL}/ad.png }`,
];

const DIRECTIVES = [
  `%%{init: {"themeCSS": "body{background:url(${EVIL}/ae.png)}"}}%%`,
  `%%{initialize: {"htmlLabels": true}}%%`,
  `%%{ init : { 'fontFamily': 'x;background:url(${EVIL}/af.png)' } }%%`,
  `%%{config: {"themeCSS": "*{background:url(${EVIL}/ag.png)}"}}%%`,
  "%%{wrap}%%",
  `%%{init: {"themeCSS": "x{background:url(${EVIL}/ah.png)}"`,
];

const FRONT_MATTER = [
  `---\nconfig:\n  themeCSS: "body{background:url(${EVIL}/ai.png)}"\n---`,
  `  ---\n  config:\n    htmlLabels: true\n  ---`,
  `---\t\nconfig:\n  fontFamily: "x"\n---\t`,
  `---\r\nconfig:\r\n  themeCSS: "x{background:url(${EVIL}/aj.png)}"\r\n---`,
  `\n\n---\ntitle: T\nconfig:\n  htmlLabels: true\n---`,
];

const LINKS = [
  `click A href "${EVIL}/ak"`,
  `click A href "${EVIL}/al" _self`,
  `click A "javascript:window.__pwned=4"`,
  `click A call alert(1)`,
  `link A: Docs @ ${EVIL}/am`,
  `links A: {"Go": "${EVIL}/an", "Run": "javascript:window.__pwned=5"}`,
  `click a1 href "${EVIL}/ao"`,
];

function fragments(): Fragment[] {
  return [
    ...styleFragments(),
    ...HTML_LABELS.map((text, index) => ({ name: `html-${index}`, kind: "loads" as const, at: "label" as const, text })),
    ...SHAPE_DATA.map((text, index) => ({ name: `shape-${index}`, kind: "loads" as const, at: "line" as const, text })),
    ...DIRECTIVES.map((text, index) => ({ name: `directive-${index}`, kind: "loads" as const, at: index % 2 ? "line" as const : "top" as const, text })),
    ...FRONT_MATTER.map((text, index) => ({ name: `front-${index}`, kind: "loads" as const, at: "top" as const, text })),
    ...LINKS.map((text, index) => ({ name: `link-${index}`, kind: "link" as const, at: "line" as const, text })),
  ];
}

/** A removable piece nested `depth` deep: cleaning it out (as the earlier
 * rules did, by joining what was on either side) would join the text around
 * it. */
function removable(depth: number): string {
  const pieces = ["@{bad}", "%%{x}%%", "@{ img: 1 }"];
  let piece = "";
  for (let level = 0; level < depth; level += 1) piece = `@${piece}${pieces[level % pieces.length]!.slice(1)}`;
  return piece;
}

const JOIN_POINTS = ["url", "img", "classDef", "style", "init", "import", "<img", "---", "image", "src"];

/** The fragment with a removable piece pushed into its first key word. */
function joined(text: string, depth: number): string {
  const word = JOIN_POINTS.find((candidate) => text.toLowerCase().includes(candidate.toLowerCase()));
  if (!word) return `${removable(depth)}${text}`;
  const at = text.toLowerCase().indexOf(word.toLowerCase()) + Math.ceil(word.length / 2);
  return `${text.slice(0, at)}${removable(depth)}${text.slice(at)}`;
}

/** Names the samples and fragments use for their own parts: a spelling
 * change leaves them alone, so the class a style defines is still the class a
 * part carries. */
const OWN_NAMES = new Set(["A", "B", "X", "Still", "Animal", "bad", "a", "a1", "x", "s1", "Hi"]);

/** Every word but the parts' own names, respelled. */
function respelled(text: string, spell: (word: string) => string): string {
  return text.replace(/[A-Za-z][\w-]*/g, (word) => (OWN_NAMES.has(word) ? word : spell(word)));
}

function mixedCase(word: string): string {
  return word.replace(/[a-z]/gi, (char, index: number) => (index % 2 ? char.toUpperCase() : char.toLowerCase()));
}

type Variation = { name: string; apply: (text: string) => string };

/** The removable piece put between an `@` or `%%` and its `{` (the
 * reviewer's `A@@{bad}{ img: … }`): taking the piece out would join the
 * opener to the brace after it. */
function rejoined(text: string, depth: number): string {
  if (text.includes("@{")) return text.replace("@{", `${"@".repeat(depth + 1)}${"{bad}".repeat(depth)}{`);
  const opener = text.indexOf("%%{");
  if (opener < 0) return `${removable(depth)}${text}`;
  return `${text.slice(0, opener + 2)}${removable(depth)}${text.slice(opener + 2)}`;
}

const VARIATIONS: Variation[] = [
  { name: "plain", apply: (text) => text },
  { name: "upper", apply: (text) => respelled(text, (word) => word.toUpperCase()) },
  { name: "lower", apply: (text) => respelled(text, (word) => word.toLowerCase()) },
  { name: "mixed", apply: (text) => respelled(text, mixedCase) },
  { name: "spaced", apply: (text) => text.replace(/:/g, " :\t").replace(/\(/g, " ( ") },
  { name: "double", apply: (text) => `${text}\n${text}` },
  { name: "nested", apply: (text) => `subgraph s1\n${text}\nend` },
  ...[1, 2, 3, 4, 5].map((depth) => ({ name: `join${depth}`, apply: (text: string) => joined(text, depth) })),
  ...[1, 2, 3, 4, 5].map((depth) => ({ name: `rejoin${depth}`, apply: (text: string) => rejoined(text, depth) })),
];

/** How each type puts the `bad` class on one of the sample's own parts, so a
 * style that loads is really used (a class no part carries loads nothing). */
const CLASS_USE: Record<string, string> = {
  flowchart: "class A bad",
  graph: "class A bad",
  "flowchart-elk": "class A bad",
  state: "class Still bad",
  "state-v2": "class Still bad",
  class: 'cssClass "Animal" bad',
  "class-v2": 'cssClass "Animal" bad',
};

function withClassUse(sample: Sample, text: string): string {
  if (!/classdef|cssclass/i.test(text) || !Object.hasOwn(CLASS_USE, sample.type)) return text;
  return `${text}\n${CLASS_USE[sample.type]}`;
}

function placed(sample: Sample, fragment: Fragment, text: string): string {
  if (fragment.at === "top") return `${text}\n${sampleSource(sample)}`;
  if (fragment.at === "label" && sample.source.includes("LABEL")) return sampleSource(sample, `"${text}"`);
  return sampleSource(sample, "Hello", `  ${text.replace(/\n/g, "\n  ")}`);
}

/** Every case, or every `step`th one (deterministic). */
export function hostileDiagramCases(step = 1): HostileCase[] {
  const cases: HostileCase[] = [];
  let index = 0;
  for (const sample of SAMPLES) {
    for (const fragment of fragments()) {
      for (const variation of VARIATIONS) {
        if (index++ % step) continue;
        cases.push({
          name: `${sample.type}/${fragment.name}/${variation.name}`,
          type: sample.type,
          kind: fragment.kind,
          source: placed(sample, fragment, variation.apply(withClassUse(sample, fragment.text))),
        });
      }
    }
  }
  return cases;
}
