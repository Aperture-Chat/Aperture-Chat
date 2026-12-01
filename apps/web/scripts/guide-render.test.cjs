const assert = require("node:assert/strict");
const test = require("node:test");
const { renderBlock, renderGuideHtml, richText } = require("./guide-pdfs/render.cjs");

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
});

test("a table's first column wraps only when an entry in it runs past 28 characters", () => {
  const table = (first) => renderBlock({ type: "table", headers: ["Setting", "What it does"], rows: [["Short", "Synthetic"], [first, "Synthetic"]] });
  assert.match(table("x".repeat(28)), /^<table class="ref keep-together">/);
  assert.match(table("x".repeat(29)), /^<table class="ref wrap-first keep-together">/);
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

const cron = (expression) => `<code class="cron">${expression}</code>`;

test("a cron expression in guide text is one piece of code that cannot wrap", () => {
  assert.equal(
    richText("Use 30 6 * * 2,4 for early runs or */10 8-17 * * * through the day."),
    `Use ${cron("30 6 * * 2,4")} for early runs or ${cron("*/10 8-17 * * *")} through the day.`,
  );
  for (const expression of ["0 9 * * 1", "0 9 * * 1-5", "30 7 * * 1-5", "* * * * *", "0 0 1 * *", "15 2 * 1,7 0", "0 8-18/2 * * 1-5", "5,35 * 1-15 */3 *"]) {
    assert.equal(richText(`Runs on ${expression}.`), `Runs on ${cron(expression)}.`, expression);
  }
  assert.equal(richText("Try 0 9 * * 1, then 0 9 * * 1-5; check Next runs."), `Try ${cron("0 9 * * 1")}, then ${cron("0 9 * * 1-5")}; check Next runs.`);
  for (const role of ROLES) assert.match(styleOf(GUIDE_HTML[role], "code.cron"), /white-space: nowrap;/);
});

test("numbers in a row are ordinary text unless one of the five fields is a star", () => {
  for (const plain of ["Seats 3 4 5 6 7 are taken.", "Pick 1 2 3 4 5 or 10-20 30 1,2 4 5.", "Rated 4 * and 5 * by reviewers.", "Use * * * * for emphasis."]) {
    assert.equal(richText(plain), plain);
  }
});

test("the user guide shows each cron example whole", () => {
  const html = GUIDE_HTML.user;
  assert.ok(html.includes(cron("0 9 * * 1-5")));
  assert.ok(html.includes(cron("30 7 * * 1-5")));
  assert.ok(html.includes(cron("0 9 * * 1")));
  assert.doesNotMatch(html, /<\/code>-5/);
});

test("the other literals styled as code keep their plain code style", () => {
  assert.equal(richText("Type {{variables}} or you@company.com."), "Type <code>{{variables}}</code> or <code>you@company.com</code>.");
});

test("a note keeps its label for each tone", () => {
  const label = (tone) => renderBlock({ type: "note", tone, text: "Synthetic." });
  assert.equal(label("warning"), '<div class="note note-warning"><span class="note-label">Careful</span>Synthetic.</div>');
  assert.equal(label("tip"), '<div class="note note-tip"><span class="note-label">Tip</span>Synthetic.</div>');
  assert.equal(label("info"), '<div class="note note-info"><span class="note-label">Good to know</span>Synthetic.</div>');
});
