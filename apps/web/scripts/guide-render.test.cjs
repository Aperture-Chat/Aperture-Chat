const assert = require("node:assert/strict");
const test = require("node:test");
const { renderBlock, renderGuideHtml } = require("./guide-pdfs/render.cjs");

const ROLES = ["user", "admin", "owner"];
const GUIDE_HTML = Object.fromEntries(ROLES.map((role) => [role, renderGuideHtml(role)]));

/* The declarations the guide's stylesheet gives one selector, as written. */
function styleOf(html, selector) {
  const css = html.slice(html.indexOf("<style>") + "<style>".length, html.indexOf("</style>")).replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = css.split("}").map((rule) => rule.split("{")).filter(([name]) => name.trim() === selector);
  assert.ok(rules.length > 0, `the guide styles ${selector}`);
  return rules.map(([, declarations]) => declarations).join(" ");
}

const forbidsBreak = (style, where) => new RegExp(`(?<!page-)break-${where}: avoid;`).test(style) && style.includes(`page-break-${where}: avoid;`);

test("a lesson's header stays on the page with the start of its lesson", () => {
  for (const role of ROLES) {
    assert.match(GUIDE_HTML[role], /<div class="lesson-box"><div class="lesson-head">/, `${role} guide has lesson boxes`);
    const style = styleOf(GUIDE_HTML[role], ".lesson-head");
    assert.ok(forbidsBreak(style, "after"), `${role}: no page break after a lesson header`);
    assert.ok(forbidsBreak(style, "inside"), `${role}: no page break inside a lesson header`);
  }
});

/* Every reference table in a guide: its classes and its number of body rows. */
function referenceTables(html) {
  return [...html.matchAll(/<table class="(ref[^"]*)">[\s\S]*?<tbody>([\s\S]*?)<\/tbody><\/table>/g)].map(([whole, classes, body]) => ({
    classes: classes.split(" "),
    rows: body.split("<tr>").length - 1,
    troubleshooting: whole.includes("<th>What you see</th>"),
  }));
}

test("a reference table of three rows or fewer stays together, and a longer one does not have to", () => {
  for (const role of ROLES) {
    const tables = referenceTables(GUIDE_HTML[role]);
    for (const kind of [true, false]) {
      const ofKind = tables.filter((table) => table.troubleshooting === kind);
      const short = ofKind.filter((table) => table.rows <= 3);
      const long = ofKind.filter((table) => table.rows > 3);
      assert.ok(short.length > 0 && long.length > 0, `${role} guide has short and long tables, troubleshooting ${kind}`);
      assert.ok(short.every((table) => table.classes.includes("keep-together")), `${role}: short tables stay together`);
      assert.ok(long.every((table) => !table.classes.includes("keep-together")), `${role}: long tables may break`);
    }
  }
});

test("the limit for keeping a table together is three rows", () => {
  const table = (count) => renderBlock({ type: "table", headers: ["Setting", "What it does"], rows: Array.from({ length: count }, (_, row) => [`Setting ${row}`, "Synthetic"]) });
  assert.match(table(1), /^<table class="ref keep-together">/);
  assert.match(table(3), /^<table class="ref keep-together">/);
  assert.match(table(4), /^<table class="ref">/);
  const wide = renderBlock({ type: "table", headers: ["Setting", "What it does"], rows: [["A setting with a name longer than twenty-eight characters", "Synthetic"]] });
  assert.match(wide, /^<table class="ref wrap-first keep-together">/);
});

test("a table breaks between rows, never inside one, and repeats its header on the next page", () => {
  for (const role of ROLES) {
    const html = GUIDE_HTML[role];
    assert.doesNotMatch(styleOf(html, "table.ref"), /break-inside/, `${role}: the table itself may break`);
    assert.ok(forbidsBreak(styleOf(html, "table.ref.keep-together"), "inside"), `${role}: a short table stays together`);
    assert.ok(forbidsBreak(styleOf(html, "table.ref tr"), "inside"), `${role}: a row never splits`);
    const header = styleOf(html, "table.ref thead");
    assert.match(header, /display: table-header-group;/, `${role}: the header group repeats`);
    assert.ok(forbidsBreak(header, "inside"), `${role}: the header group never splits`);
  }
});
