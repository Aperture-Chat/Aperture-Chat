const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { parseDeck } = require("./training-catalog.cjs");

for (const role of ["user", "admin", "owner"]) {
  const source = fs.readFileSync(path.join(__dirname, "../src/components/trainingDecks", role + ".tsx"), "utf8");
  const lessons = parseDeck(source, role);
  test(role + " walkthroughs show where to start before the destination", () => {
    for (const lesson of lessons) {
      if (["access-and-sign-in", "owner-first-workspace"].includes(lesson.id)) continue;
      const steps = lesson.scenes.filter((scene) => scene.focus);
      if (role === "user" || lesson.id === "admin-ethical-walls") {
        assert.match(steps[0].frame, /start-workspace\.png$/, lesson.id);
      } else {
        const first = steps.findIndex((s) => s.focus === "entryAccount");
        assert.ok(first >= 0, lesson.id);
        assert.match(steps[first + 1].frame, /start-account\.png$/, lesson.id);
        assert.equal(steps[first + 2].frame, "training/" + role + (lesson.id === "sso-security" ? "/start-admin.png" : "/start-console.png"), lesson.id);
      }
    }
  });

  test(role + " lessons do not demonstrate setup with failed example requests", () => {
    const failed = new Set(["dictationError", "cnWebTested", "cnGraphTested", "cnBoxTested", "cnDriveTested",
      "pvOpenaiRejected", "elasticCloudCheck", "alertTestFailed", "pvLocalUnreachable", "maRefused"]);
    for (const lesson of lessons) {
      for (const scene of lesson.scenes) assert.ok(!failed.has(scene.focus), lesson.id + " / " + scene.focus);
    }
  });
}

test("guide locations distinguish the sign-in lesson, Help and both consoles", () => {
  const { renderGuideHtml } = require("./guide-pdfs/render.cjs");
  const guide = renderGuideHtml("owner");
  for (const location of ["Sign-in page › Watch the access", "Help › Learn", "Admin console › Documentation", "Platform owner console › Documentation"]) {
    assert.ok(guide.includes(location), location);
  }
  assert.doesNotMatch(guide, /Platform console › Documentation/);
});

test("first chat shows the pencil before the open editor and the completed reply", () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/components/trainingDecks/user.tsx"), "utf8");
  const { scenes } = parseDeck(source, "user").find(({ id }) => id === "chat-basics");
  const edit = scenes.findIndex(({ focus }) => focus === "chatEdit");
  assert.deepEqual(scenes.slice(edit - 1, edit + 2).map(({ frame }) => frame), [
    "training/user/chat-pencil.png", "training/user/chat-edit.png", "training/user/chat-edited.png",
  ]);
  assert.match(scenes[edit - 1].caption, /pencil/i);
  assert.match(scenes[edit].caption, /Send edited message/);
});

test("all guides illustrate how to distinguish the two speakers", () => {
  const { renderGuideHtml } = require("./guide-pdfs/render.cjs");
  for (const role of ["user", "admin", "owner"]) {
    const guide = renderGuideHtml(role);
    assert.ok(guide.includes("Follow the line between the two avatars"), role);
    assert.ok(guide.includes("Each of the three bullets has a citation"), role);
  }
});

test("the agent example shows the question and asks learners to verify the cited answer", () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/components/trainingDecks/user.tsx"), "utf8");
  const lesson = parseDeck(source, "user").find(({ id }) => id === "agents");
  const reply = lesson.scenes.find(({ focus }) => focus === "agentReply");
  assert.match(reply.narration, /open a citation/i);
  assert.match(reply.narration, /line from your question/i);
  assert.match(reply.narration, /extra diagram/);
  assert.match(lesson.verify.join(" "), /text only/);
});
