/* Registry of complete walkthrough capture modules for capture-walkthroughs.cjs.
 * Every other .cjs file in this directory exports { "<module-name>": module }.
 * Each module declares its frames as "<role>/<name>" and stages every one of
 * them with a literal `await shot("name")` call, which audit-training.cjs reads
 * to confirm that every published frame has a capture step. */
const fs = require("node:fs");
const path = require("node:path");

/* A walkthrough runs a capture and lists the frames it stages. A file here may
 * also export helpers that other walkthroughs share, and those are not
 * walkthroughs: registering one would offer it by name and run it as a capture. */
function isWalkthrough(candidate) {
  return typeof candidate === "object" && candidate !== null && typeof candidate.run === "function" && Array.isArray(candidate.frames);
}

const WALKTHROUGHS = {};
for (const file of fs.readdirSync(__dirname).filter((name) => name.endsWith(".cjs") && name !== "index.cjs").sort()) {
  for (const [name, module] of Object.entries(require(path.join(__dirname, file))).filter(([, module]) => isWalkthrough(module))) {
    if (WALKTHROUGHS[name]) throw new Error(`Duplicate walkthrough module ${name} in ${file}`);
    WALKTHROUGHS[name] = module;
  }
}

module.exports = { WALKTHROUGHS, isWalkthrough };
