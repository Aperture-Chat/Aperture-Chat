/** The Python preview: the document the artifact canvas puts in its frame to
 * run a Python code block in the reader's own browser.
 *
 * The code was written by a model, so it is treated as hostile, and three
 * layers keep it away from the workspace:
 *   1. The canvas frame is `sandbox="allow-scripts"` and nothing more, so the
 *      document has no origin: no cookies, no storage, no way to the app.
 *   2. The document carries its own content policy (below): it may load the
 *      interpreter's files and nothing else, anywhere.
 *   3. The code runs in a worker the frame owns, and the frame holds every
 *      limit (pythonPreviewFrame.ts).
 * Pure functions only. */

import { PYTHON_FRAME_SCRIPT } from "./pythonPreviewFrame";
import { PYTHON_WORKER_SOURCE } from "./pythonPreviewWorker";

export type PythonRunLimits = {
  /** From the moment the frame starts loading the interpreter. */
  startSeconds: number;
  /** From the moment the interpreter is ready and the code begins. */
  runSeconds: number;
  /** Prints and error text counted together. */
  outputCharacters: number;
};

export const PYTHON_RUN_LIMITS: PythonRunLimits = { startSeconds: 60, runSeconds: 20, outputCharacters: 200_000 };

/** The frame cannot read the app's CSS variables, so it carries Aperture's
 * current light (pale sage) and dark values itself. */
export const PYTHON_PREVIEW_COLORS = {
  light: { page: "#e0e9e5", bar: "#f5faf7", edge: "#b8c8c0", ink: "#172e31", error: "#a3231d", warning: "#7a4f00", ring: "#087d8b" },
  dark: { page: "#070d10", bar: "#101c21", edge: "#36565f", ink: "#f1f3ee", error: "#ff9d94", warning: "#fcd34d", ring: "#0aa4b5" },
} as const;

/** Where the interpreter is served, as an absolute address: a worker made
 * from a blob cannot resolve a relative one. A relative or empty base path
 * means the site root. */
export function pythonInterpreterUrl(origin: string, basePath: string): string {
  const path = basePath.startsWith("/") ? basePath.replace(/\/+$/, "") : "";
  return `${origin}${path}/${__PYTHON_INTERPRETER_FOLDER__}/`;
}

/** An address as one content-policy source: the characters that end a source
 * or a directive are encoded, so the address can only ever be an address. */
function policySource(url: string): string {
  return url.replace(/[\s;,'"]/g, (character) => encodeURIComponent(character));
}

/** The frame's own content policy. Everything is denied unless named: script
 * from this document, from a blob (the worker), and from the interpreter's
 * folder, with the evaluation WebAssembly Python needs; connections to the
 * interpreter's folder only; workers from a blob only; inline styles. No
 * images, fonts, media, frames, forms, or objects, and no wildcard host.
 * The script permissions are acceptable only because the frame has no origin
 * and can connect nowhere; they must never be copied to the app's own page. */
export function pythonPreviewPolicy(interpreterUrl: string): string {
  const interpreter = policySource(interpreterUrl);
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: ${interpreter}`,
    `connect-src ${interpreter}`,
    "worker-src blob:",
    "style-src 'unsafe-inline'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

function attribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** JSON that cannot end the script element carrying it: no "<" survives, so
 * a closing script tag inside the code stays text and reads back unchanged. */
function inertJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

function styles(dark: boolean): string {
  const color = dark ? PYTHON_PREVIEW_COLORS.dark : PYTHON_PREVIEW_COLORS.light;
  return `
    :root { color-scheme: ${dark ? "dark" : "light"}; }
    html, body { height: 100%; margin: 0; }
    body { display: flex; flex-direction: column; background: ${color.page}; color: ${color.ink};
      font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
    [hidden] { display: none !important; }
    .bar { display: flex; align-items: center; gap: 12px; min-height: 52px; box-sizing: border-box;
      padding: 8px 14px; background: ${color.bar}; border-bottom: 1px solid ${color.edge}; }
    #status { flex: 1 1 auto; margin: 0; font-weight: 600; }
    #status[data-tone="warning"] { color: ${color.warning}; }
    #status[data-tone="error"] { color: ${color.error}; }
    #stop { flex: none; min-height: 40px; padding: 0 16px; border: 1px solid ${color.edge}; border-radius: 8px;
      background: ${color.page}; color: ${color.ink}; font: inherit; font-weight: 600; cursor: pointer; }
    #stop:focus-visible, #output:focus-visible { outline: 2px solid ${color.ring}; outline-offset: -2px; }
    #output { flex: 1 1 auto; min-height: 0; margin: 0; padding: 12px 14px; overflow: auto;
      white-space: pre-wrap; overflow-wrap: anywhere;
      font: 14px/1.55 ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace; }
    .err { color: ${color.error}; }
  `;
}

/** The frame document for one run. `filename` is the name tracebacks use for
 * the code. Code, name, and address travel as data and are never markup. */
export function pythonPreviewDocument(input: {
  code: string;
  filename: string;
  interpreterUrl: string;
  /** The workspace theme at the moment the document is built. */
  dark: boolean;
  limits?: PythonRunLimits;
}): string {
  const run = {
    code: input.code,
    filename: input.filename,
    interpreterUrl: input.interpreterUrl,
    limits: input.limits ?? PYTHON_RUN_LIMITS,
    worker: PYTHON_WORKER_SOURCE,
  };
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="${attribute(pythonPreviewPolicy(input.interpreterUrl))}">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Python output</title>
  <style>${styles(input.dark)}</style>
</head>
<body>
  <div class="bar">
    <p id="status" role="status" data-tone="working">Getting Python ready.</p>
    <button id="stop" type="button">Stop</button>
  </div>
  <pre id="output" role="region" aria-label="What the code printed" tabindex="0"></pre>
  <script type="application/json" id="run-data">${inertJson(run)}</script>
  <script>${PYTHON_FRAME_SCRIPT}</script>
</body>
</html>`;
}
