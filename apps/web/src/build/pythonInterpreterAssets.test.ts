// @vitest-environment node
import { statSync } from "node:fs";
import { createServer, get, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
// The ".ts" is deliberate: `tsc -b` leaves a compiled copy beside this
// build-time file, and a stale copy must never be the one under test.
import {
  PYTHON_INTERPRETER_FILES,
  pythonInterpreterAssets,
  pythonInterpreterMiddleware,
  pythonInterpreterPackage,
} from "../../pythonInterpreterAssets.ts";

const installed = pythonInterpreterPackage();
const sizeOf = (name: string) => statSync(join(installed.directory, name)).size;

const TYPES: Record<string, string> = {
  "pyodide.mjs": "text/javascript",
  "pyodide.asm.mjs": "text/javascript",
  "pyodide.asm.wasm": "application/wasm",
  "python_stdlib.zip": "application/zip",
  "pyodide-lock.json": "application/json",
};

type Reply = { status: number; headers: IncomingHttpHeaders; bytes: number; text: string };

/** A real request (test-setup replaces fetch with an offline stub). */
function request(url: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    // No keep-alive, so each test's server closes at once.
    get(url, { agent: false }, (response) => {
      const parts: Buffer[] = [];
      response.on("data", (part: Buffer) => parts.push(part));
      response.on("end", () => {
        const body = Buffer.concat(parts);
        resolve({ status: response.statusCode ?? 0, headers: response.headers, bytes: body.byteLength, text: body.toString("utf8") });
      });
    }).on("error", reject);
  });
}

test("the interpreter is the pinned Pyodide, in a folder named for its version", () => {
  expect(installed.version).toBe("314.0.8");
  expect(installed.folder).toBe("assets/pyodide-314.0.8");
  expect([...PYTHON_INTERPRETER_FILES].sort()).toEqual(Object.keys(TYPES).sort());
});

describe("the dev and preview servers", () => {
  let server: Server;
  let origin = "";

  beforeAll(async () => {
    const serveInterpreter = pythonInterpreterMiddleware();
    server = createServer((incoming, outgoing) => {
      serveInterpreter(incoming, outgoing, () => {
        outgoing.writeHead(200, { "Content-Type": "text/plain" });
        outgoing.end("passed on");
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  test.each(Object.entries(TYPES))("serve %s whole, with its type, to a frame that has no origin", async (name, type) => {
    const reply = await request(`${origin}/${installed.folder}/${name}?v=1`);
    expect(reply.status).toBe(200);
    expect(reply.headers["access-control-allow-origin"]).toBe("*");
    expect(reply.headers["content-type"]).toBe(type);
    expect(Number(reply.headers["content-length"])).toBe(sizeOf(name));
    expect(reply.bytes).toBe(sizeOf(name));
  });

  test.each([
    ["the site root", "/"],
    ["an ordinary bundle file", "/assets/index-abc123.js"],
    ["the interpreter folder with no file name", `/${installed.folder}/`],
    ["a package file that is not one of the five", `/${installed.folder}/pyodide.js`],
    ["a source map", `/${installed.folder}/pyodide.mjs.map`],
    ["one of the five names under another folder", "/assets/other/pyodide.mjs"],
    ["one of the five names in a sub-folder", `/${installed.folder}/deeper/pyodide.mjs`],
    ["the interpreter folder under some other path", `/elsewhere/${installed.folder}/pyodide.mjs`],
    ["a path that climbs out of the folder", `/${installed.folder}/../pyodide-314.0.8/package.json`],
  ])("pass %s on untouched, with no CORS header", async (_label, path) => {
    const reply = await request(`${origin}${path}`);
    expect(reply.text).toBe("passed on");
    expect(reply.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("the build plugin", () => {
  const plugin = pythonInterpreterAssets();
  const hook = <T,>(name: string) => (plugin as unknown as Record<string, T>)[name]!;

  test("tells the browser code which folder the build uses, so the two cannot drift", () => {
    const config = hook<() => { define: Record<string, string> }>("config")();
    expect(config.define).toEqual({ __PYTHON_INTERPRETER_FOLDER__: JSON.stringify(installed.folder) });
  });

  test.each(["configureServer", "configurePreviewServer"])("%s mounts the handler that serves the interpreter", async (name) => {
    const mounted: Array<Parameters<typeof createServer>[1]> = [];
    hook<(server: unknown) => void>(name)({
      config: { base: "/" },
      middlewares: { use: (handler: (typeof mounted)[number]) => mounted.push(handler) },
    });
    expect(mounted).toHaveLength(1);
    const site = createServer((incoming, outgoing) =>
      (mounted[0] as unknown as ReturnType<typeof pythonInterpreterMiddleware>)(incoming, outgoing, () => outgoing.end("passed on")),
    );
    await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
    try {
      const reply = await request(`http://127.0.0.1:${(site.address() as AddressInfo).port}/${installed.folder}/pyodide-lock.json`);
      expect(reply.headers["access-control-allow-origin"]).toBe("*");
      expect(reply.bytes).toBe(sizeOf("pyodide-lock.json"));
    } finally {
      await new Promise((resolve) => site.close(resolve));
    }
  });

  test("serves under the app's base path when the site is not at the root", async () => {
    const serve = pythonInterpreterMiddleware("/app/");
    const site = createServer((incoming, outgoing) => serve(incoming, outgoing, () => outgoing.end("passed on")));
    await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
    const at = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
    try {
      expect((await request(`${at}/app/${installed.folder}/pyodide.mjs`)).bytes).toBe(sizeOf("pyodide.mjs"));
      expect((await request(`${at}/${installed.folder}/pyodide.mjs`)).text).toBe("passed on");
    } finally {
      await new Promise((resolve) => site.close(resolve));
    }
  });

  test("emits exactly the five files under their served names, byte for byte", () => {
    const emitted: Array<{ type: string; fileName: string; source: Uint8Array }> = [];
    hook<(this: unknown) => void>("generateBundle").call({ emitFile: (file: (typeof emitted)[number]) => emitted.push(file) });
    expect(emitted.map((file) => [file.type, file.fileName, file.source.byteLength]).sort()).toEqual(
      Object.keys(TYPES)
        .map((name) => ["asset", `${installed.folder}/${name}`, sizeOf(name)])
        .sort(),
    );
  });
});
