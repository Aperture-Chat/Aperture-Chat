const assert = require("node:assert/strict");
const test = require("node:test");
const { renderGuideHtml } = require("./guide-pdfs/render.cjs");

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
