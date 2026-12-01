const assert = require("node:assert/strict");
const test = require("node:test");
const { assertFocusCoverage, measureFrameFocus } = require("./training-focus-measurement.cjs");

test("every published training focus has a measurement selector", () => {
  for (const role of ["user", "admin", "owner"]) {
    assert.ok(Object.keys(assertFocusCoverage(role)).length > 0);
  }
});

test("capture measurements reject a different composition size", async () => {
  await assert.rejects(measureFrameFocus({ viewportSize: () => ({ width: 1280, height: 720 }) }, "user", "chat-home"), /1185 x 855/);
});

test("missing or fully offscreen targets cannot become a published focus", async () => {
  const fakePage = (bounds) => ({
    viewportSize: () => ({ width: 1185, height: 855 }),
    locator: () => ({ evaluateAll: async () => bounds }),
  });
  await assert.rejects(measureFrameFocus(fakePage(null), "user", "chat-home"), /Missing visible training focus/);
  await assert.rejects(measureFrameFocus(fakePage({ left: 1200, top: 50, right: 1400, bottom: 150 }), "user", "chat-home"), /outside/);
});

/* Stand-ins for the browser: an element is a box, its computed style, and its
 * parent. The fake page sends the measuring step across as source text, the
 * way the real browser receives it, so the step has to stand on its own. */
const box = (left, top, right, bottom) => ({ left, top, right, bottom, width: right - left, height: bottom - top });
const element = (rect, style = {}, parentElement = null) => ({
  parentElement,
  style: { display: "block", visibility: "visible", opacity: "1", position: "static", overflowX: "visible", overflowY: "visible", ...style },
  getBoundingClientRect: () => rect,
});
const scrolls = { overflowX: "auto", overflowY: "auto" };

/* Three published highlights, one for each way a target picks its elements. */
const FIRST_MATCH = { frame: "chat-home", key: "homeComposer" };
const SECOND_MATCH = { frame: "automation-steps", key: "automationSteps" };
const ALL_MATCHES = { frame: "account-authenticator-verify", key: "securityVerify" };

async function measuredRect(target, { frame, key } = FIRST_MATCH) {
  const matches = [target].flat();
  const page = {
    viewportSize: () => ({ width: 1185, height: 855 }),
    locator: () => ({
      evaluateAll: async (measure, options) => new Function(`return (${measure.toString()})`)()(matches, options),
    }),
  };
  const before = globalThis.getComputedStyle;
  globalThis.getComputedStyle = (node) => node.style;
  try {
    const measured = await measureFrameFocus(page, "user", frame, { onlyKeys: [key] });
    return measured[key].rect;
  } finally {
    globalThis.getComputedStyle = before;
  }
}

/* The published rect is the visible box with 3 pixels of padding all round. */
const padded = (left, top, right, bottom) => ({ x: left - 3, y: top - 3, w: right - left + 6, h: bottom - top + 6 });

test("an element in normal flow is clipped by every ancestor that clips, each axis on its own", async () => {
  const page = element(box(0, 0, 1185, 855), { overflowX: "hidden" });
  const scroller = element(box(100, 100, 500, 400), scrolls, page);
  assert.deepEqual(await measuredRect(element(box(50, 50, 900, 700), {}, scroller)), padded(100, 100, 500, 400));

  const sideways = element(box(100, 100, 500, 400), { overflowX: "scroll" }, page);
  assert.deepEqual(await measuredRect(element(box(50, 50, 900, 700), {}, sideways)), padded(100, 50, 500, 700));

  const down = element(box(100, 100, 500, 400), { overflowY: "clip" }, page);
  assert.deepEqual(await measuredRect(element(box(50, 50, 900, 700), {}, down)), padded(50, 100, 900, 400));
});

test("a fixed element is not clipped by an ancestor that only has overflow set", async () => {
  const elsewhere = element(box(900, 600, 1000, 700), scrolls, element(box(0, 0, 1185, 855), scrolls));
  const fixed = element(box(40, 60, 340, 460), { position: "fixed" }, elsewhere);
  assert.deepEqual(await measuredRect(fixed), padded(40, 60, 340, 460));
});

for (const [name, style] of [
  ["a transform", { transform: "matrix(1, 0, 0, 1, 0, 0)" }],
  ["a perspective", { perspective: "500px" }],
  ["a filter", { filter: "blur(1px)" }],
  ["a backdrop filter", { backdropFilter: "blur(2px)" }],
  ["contain: paint", { contain: "paint" }],
  ["contain: layout", { contain: "layout style" }],
  ["contain: strict", { contain: "strict" }],
  ["contain: content", { contain: "content" }],
  ["will-change: transform", { willChange: "transform" }],
  ["will-change: perspective", { willChange: "opacity, perspective" }],
  ["will-change: filter", { willChange: "filter" }],
  ["will-change: backdrop-filter", { willChange: "backdrop-filter" }],
]) {
  test(`a fixed element is clipped again from an ancestor with ${name}, which holds it in place`, async () => {
    const outer = element(box(150, 0, 1185, 855), scrolls);
    const holder = element(box(100, 100, 700, 500), { ...scrolls, ...style }, outer);
    const small = element(box(900, 600, 1000, 700), scrolls, holder);
    const fixed = element(box(40, 60, 800, 600), { position: "fixed" }, small);
    assert.deepEqual(await measuredRect(fixed), padded(150, 100, 700, 500));
  });
}

for (const [name, style] of [
  ["no transform", { transform: "none", perspective: "none", filter: "none", backdropFilter: "none", contain: "none", willChange: "auto" }],
  ["contain: size", { contain: "size style" }],
  ["will-change: opacity", { willChange: "opacity, scroll-position" }],
]) {
  test(`an ancestor with ${name} does not hold a fixed element, so it does not clip it`, async () => {
    const ancestor = element(box(900, 600, 1000, 700), { ...scrolls, ...style }, element(box(0, 0, 1185, 855)));
    const fixed = element(box(40, 60, 340, 460), { position: "fixed" }, ancestor);
    assert.deepEqual(await measuredRect(fixed), padded(40, 60, 340, 460));
  });
}

test("an element inside a fixed, scrolling panel is clipped by the panel and by nothing above it", async () => {
  const body = element(box(900, 600, 1000, 700), scrolls);
  const modal = element(box(200, 100, 800, 500), { position: "fixed", overflowY: "auto" }, body);
  assert.deepEqual(await measuredRect(element(box(220, 80, 780, 900), {}, modal)), padded(220, 100, 780, 500));
});

test("a fixed panel held by a transformed ancestor that is itself fixed escapes what lies above that one", async () => {
  const page = element(box(900, 600, 1000, 700), scrolls);
  const drawer = element(box(100, 100, 700, 500), { ...scrolls, position: "fixed", transform: "translateX(0px)" }, page);
  const fixed = element(box(40, 60, 800, 600), { position: "fixed" }, drawer);
  assert.deepEqual(await measuredRect(fixed), padded(100, 100, 700, 500));
});

test("elements the learner cannot see are passed over for the first one shown", async () => {
  const shown = element(box(300, 200, 500, 300));
  for (const [name, hidden] of [
    ["display: none", element(box(10, 10, 90, 90), { display: "none" })],
    ["visibility: hidden", element(box(10, 10, 90, 90), { visibility: "hidden" })],
    ["no opacity", element(box(10, 10, 90, 90), { opacity: "0" })],
    ["no width", element(box(10, 10, 10, 90))],
    ["no height", element(box(10, 10, 90, 10))],
  ]) {
    assert.deepEqual(await measuredRect([hidden, shown]), padded(300, 200, 500, 300), name);
    await assert.rejects(measuredRect([hidden]), /Missing visible training focus/, name);
  }
  // A sliver one pixel across is shown, and is turned away later for its size.
  await assert.rejects(measuredRect(element(box(10, 10, 11, 90))), /is outside chat-home/);
  await assert.rejects(measuredRect(element(box(10, 10, 90, 11))), /is outside chat-home/);
});

test("a target measures its first match, a later match by number, or all matches together", async () => {
  const matches = [element(box(100, 100, 200, 150)), element(box(300, 200, 500, 300)), element(box(250, 400, 420, 480))];
  assert.deepEqual(await measuredRect(matches, FIRST_MATCH), padded(100, 100, 200, 150));
  assert.deepEqual(await measuredRect(matches, SECOND_MATCH), padded(300, 200, 500, 300));
  assert.deepEqual(await measuredRect(matches, ALL_MATCHES), padded(100, 100, 500, 480));
  await assert.rejects(measuredRect(matches.slice(0, 1), SECOND_MATCH), /Missing visible training focus/);
});

test("a match scrolled wholly out of its container adds nothing to the highlight", async () => {
  const scroller = element(box(100, 100, 500, 400), scrolls);
  const inView = element(box(120, 120, 300, 200), {}, scroller);
  for (const [name, away] of [
    ["to the right", element(box(500, 120, 700, 200), {}, scroller)],
    ["below", element(box(120, 400, 300, 600), {}, scroller)],
    ["to the right, level with the edge", element(box(480, 120, 700, 200), {}, element(box(100, 100, 480, 400), scrolls))],
  ]) {
    assert.deepEqual(await measuredRect([inView, away], ALL_MATCHES), padded(120, 120, 300, 200), name);
    await assert.rejects(measuredRect([away], ALL_MATCHES), /Missing visible training focus/, name);
  }
});
