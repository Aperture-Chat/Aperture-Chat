const assert = require("node:assert/strict");
const test = require("node:test");
const { WALKTHROUGHS, isWalkthrough } = require("./walkthroughs/index.cjs");

test("shared helpers a walkthrough file exports are not walkthroughs", () => {
  assert.equal(Object.hasOwn(WALKTHROUGHS, "pickFilterUsers"), false);
  assert.equal(Object.hasOwn(WALKTHROUGHS, "tickFilterUsers"), false);
});

test("the registry includes all capture workflows, including the three role entry paths", () => {
  for (const name of ["user-chat", "user-drafts", "admin-users", "admin-audit", "owner-analytics", "owner-audit", "sso-oidc", "admin-navigation", "owner-navigation", "user-navigation"]) {
    assert.ok(Object.hasOwn(WALKTHROUGHS, name), `${name} is registered`);
  }
  assert.equal(Object.keys(WALKTHROUGHS).length, 73);
});

test("every registered walkthrough can run and lists its frames", () => {
  for (const [name, walkthrough] of Object.entries(WALKTHROUGHS)) {
    assert.equal(typeof walkthrough.run, "function", `${name} has a run function`);
    assert.ok(Array.isArray(walkthrough.frames), `${name} lists its frames`);
  }
});

test("only an object with a run function and a frame list counts as a walkthrough", () => {
  const run = async () => {};
  assert.equal(isWalkthrough({ run, frames: ["user/home"] }), true);
  assert.equal(isWalkthrough({ run, frames: [] }), true);
  for (const other of [run, "user-chat", {}, { run }, { frames: ["user/home"] }, { run: "run", frames: [] }, { run, frames: "user/home" }, null, undefined]) {
    assert.equal(isWalkthrough(other), false, `${JSON.stringify(other) ?? String(other)} is not a walkthrough`);
  }
});
