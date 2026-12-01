// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { PYTHON_INTERPRETER_FILES, pythonInterpreterPackage } from "../../pythonInterpreterAssets.ts";

const config = readFileSync(fileURLToPath(new URL("../../nginx.conf", import.meta.url)), "utf8");
const folder = `/${pythonInterpreterPackage().folder}`;

/** The one `location ~ "<regex>" { <body> }` rule that names the interpreter. */
function interpreterRule(): { matches: (path: string) => boolean; body: string } {
  const found = /location\s+~\s+"(\^\/assets\/pyodide-[^"]+)"\s*\{([\s\S]*?\n {2}\})/.exec(config);
  if (!found) throw new Error("nginx.conf has no rule for the interpreter files");
  const pattern = new RegExp(found[1]!);
  return { matches: (path) => pattern.test(path), body: found[2]! };
}

test("the interpreter rule matches each of the five served files, in any version's folder", () => {
  const rule = interpreterRule();
  for (const name of PYTHON_INTERPRETER_FILES) {
    expect([name, rule.matches(`${folder}/${name}`)]).toEqual([name, true]);
    expect([name, rule.matches(`/assets/pyodide-999.1.2/${name}`)]).toEqual([name, true]);
  }
});

test.each([
  ["a source map", `${folder}/pyodide.mjs.map`],
  ["another file from the package", `${folder}/pyodide.js`],
  ["the package manifest", `${folder}/package.json`],
  ["one of the five names in a sub-folder", `${folder}/deeper/pyodide.mjs`],
  ["the bare folder", `${folder}/`],
  ["an ordinary bundle file", "/assets/index-abc123.js"],
  ["one of the five names outside the interpreter folder", "/assets/pyodide.mjs"],
  ["one of the five names with something after it", `${folder}/pyodide.mjs.bak`],
  ["a name that only resembles one of the five", `${folder}/pyodideXmjs`],
  ["the folder under another path", `/other${folder}/pyodide.mjs`],
])("the interpreter rule does not match %s", (_label, path) => {
  expect(interpreterRule().matches(path)).toBe(false);
});

test("the interpreter rule sends the cache, CORS, and type headers itself", () => {
  const { body } = interpreterRule();
  // nginx drops an outer add_header once a location sets its own, so both live here.
  expect(body).toMatch(/add_header\s+Cache-Control\s+"public, max-age=31536000, immutable";/);
  expect(body).toMatch(/add_header\s+Access-Control-Allow-Origin\s+"\*";/);
  expect(body).toMatch(/application\/javascript\s+mjs;/);
  expect(body).toMatch(/application\/wasm\s+wasm;/);
  expect(body).toMatch(/application\/json\s+json;/);
  expect(body).toMatch(/application\/zip\s+zip;/);
});

test("the CORS header is sent for the interpreter files and nowhere else", () => {
  expect(config.match(/Access-Control-Allow-Origin/g)).toHaveLength(1);
});

test("the WebAssembly file is compressed on the way out", () => {
  expect(/gzip_types\s+([^;]+);/.exec(config)?.[1]?.split(/\s+/)).toContain("application/wasm");
});

test("the site still sends no content security policy of its own", () => {
  expect(config).not.toMatch(/Content-Security-Policy/i);
});
