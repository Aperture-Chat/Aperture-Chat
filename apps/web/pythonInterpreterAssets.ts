/** Build-time support for the Python code preview: the interpreter is Pyodide
 * (CPython on WebAssembly), taken unmodified from the installed npm package
 * and served by Aperture's own web server. Nothing is ever loaded from a CDN.
 *
 * One place decides which files ship and where: the build copies them, the
 * dev and preview servers serve them, and the browser code is told the
 * folder, so the three cannot drift apart. */

import { createReadStream, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, join } from "node:path";
import type { Connect, Plugin } from "vite";

/** Everything the interpreter loads, and nothing else from the package. */
export const PYTHON_INTERPRETER_FILES = [
  "pyodide.mjs",
  "pyodide.asm.mjs",
  "pyodide.asm.wasm",
  "python_stdlib.zip",
  "pyodide-lock.json",
] as const;

/** A browser refuses a module that is not served as JavaScript, and streams
 * WebAssembly only when it is served as application/wasm. */
const CONTENT_TYPES: Record<string, string> = {
  ".mjs": "text/javascript",
  ".wasm": "application/wasm",
  ".zip": "application/zip",
  ".json": "application/json",
};

/** The installed package, found the way Node finds any module, so it works
 * whether npm hoists it to the repository root or not. The version in the
 * folder name is what makes caching the files for a year safe. */
export function pythonInterpreterPackage(): { directory: string; version: string; folder: string } {
  const manifest = createRequire(import.meta.url).resolve("pyodide/package.json");
  const { version } = JSON.parse(readFileSync(manifest, "utf8")) as { version: string };
  return { directory: dirname(manifest), version, folder: `assets/pyodide-${version}` };
}

function isInterpreterFile(name: string): boolean {
  return (PYTHON_INTERPRETER_FILES as readonly string[]).includes(name);
}

/** Serves the interpreter files straight from the package. The preview frame
 * has no origin, so every site is cross-origin to it: the CORS header is what
 * lets it read these public files. Every other request is passed on. */
export function pythonInterpreterMiddleware(base = "/"): Connect.NextHandleFunction {
  const { directory, folder } = pythonInterpreterPackage();
  const prefix = `${base.startsWith("/") ? base.replace(/\/+$/, "") : ""}/${folder}/`;
  return (request, response, next) => {
    const path = (request.url ?? "").split("?", 1)[0]!;
    const name = path.startsWith(prefix) ? path.slice(prefix.length) : "";
    if (!isInterpreterFile(name)) {
      next();
      return;
    }
    const file = join(directory, name);
    response.writeHead(200, {
      "Access-Control-Allow-Origin": "*",
      "Content-Type": CONTENT_TYPES[extname(name)]!,
      "Content-Length": statSync(file).size,
    });
    createReadStream(file).pipe(response);
  };
}

export function pythonInterpreterAssets(): Plugin {
  const { directory, folder } = pythonInterpreterPackage();
  return {
    name: "aperture-python-interpreter",
    config: () => ({ define: { __PYTHON_INTERPRETER_FOLDER__: JSON.stringify(folder) } }),
    configureServer(server) {
      server.middlewares.use(pythonInterpreterMiddleware(server.config.base));
    },
    configurePreviewServer(server) {
      server.middlewares.use(pythonInterpreterMiddleware(server.config.base));
    },
    generateBundle() {
      for (const name of PYTHON_INTERPRETER_FILES) {
        this.emitFile({ type: "asset", fileName: `${folder}/${name}`, source: readFileSync(join(directory, name)) });
      }
    },
  };
}
