/** The Python preview's worker: the source that runs inside the Web Worker
 * the preview frame owns. It ships as text because the frame starts the
 * worker from a blob; nothing here runs in the app itself.
 *
 * The program being run was written by a model and is treated as hostile.
 * Nothing in this file is a security boundary: the program shares this worker
 * and can reach everything in it. The frame holds every limit (see
 * pythonPreviewFrame.ts). What lives here is good behaviour: clean output,
 * honest tracebacks, plain sentences, and a prompt stop for a program that
 * simply prints too much. */

/** Runs one program inside the interpreter. `run(code, filename, limit, send)`
 * hands output over as `send("output", [[stream, text], ...])` and reports
 * how the program ended as `send("end", outcome)`. */
export const PYTHON_RUNNER = String.raw`
import builtins
import io
import linecache
import sys
import types
from traceback import format_exception

from pyodide.ffi import to_js

# Output waits for a line end, or for about this much text, before it is handed over.
BATCH_CHARACTERS = 4096

NO_TYPING = (
    "This preview cannot take typing, so put a value in the code in place of input() and it will run."
)
MISSING_MODULE = (
    'The module "{module}" is not available in this preview. '
    "Only Python's built-in library is here: nothing can be installed, "
    "and the code cannot open your files or use the internet. "
    "Use Download to run this code on your own computer."
)
EXIT_STATUS = "The code ended with exit status {status}."
EXIT_UNREADABLE = "The code ended with an exit value that has no readable form."
ERROR_UNREADABLE = "The code ended with an error that has no readable form."


class OutputLimitReached(BaseException):
    """Stops a program that has printed all it may. Not an Exception, so an
    ordinary handler does not swallow it."""


class TypingUnavailable(EOFError):
    """Nobody can type in the preview. An EOFError, which is what Python
    raises when there is nothing to read."""


class Printed:
    """Everything the program writes, in the order written, counted against
    one limit and handed over in batches."""

    def __init__(self, limit, send):
        self.left = limit
        self.send = send
        self.waiting = []
        self.waiting_size = 0

    def write(self, stream, text):
        kept = text[: self.left]
        self.left -= len(kept)
        self.keep(stream, kept)
        if len(kept) < len(text):
            # Nothing is left from here on, so every later write is refused
            # the same way: a program that catches the stop and carries on
            # gains nothing. The ending is said at once, from inside the
            # write, so the frame ends the run even if the program loops.
            self.hand_over()
            self.send("end", "output-limit")
            raise OutputLimitReached()
        if "\n" in kept or self.waiting_size >= BATCH_CHARACTERS:
            self.hand_over()

    def keep(self, stream, text):
        if not text:
            return
        if self.waiting and self.waiting[-1][0] == stream:
            self.waiting[-1][1] += text
        else:
            self.waiting.append([stream, text])
        self.waiting_size += len(text)

    def hand_over(self):
        if self.waiting:
            batch, self.waiting, self.waiting_size = self.waiting, [], 0
            self.send("output", to_js(batch))


class Stream(io.TextIOBase):
    """Standard output or standard error, as the program sees it."""

    encoding = "utf-8"
    errors = "strict"

    def __init__(self, printed, name):
        self._printed = printed
        self._name = name

    def writable(self):
        return True

    def write(self, text):
        if not isinstance(text, str):
            raise TypeError("write() argument must be str, not " + type(text).__name__)
        self._printed.write(self._name, text)
        return len(text)

    def flush(self):
        self._printed.hand_over()


class NoTyping(io.TextIOBase):
    """Standard input: every read says that typing is not possible."""

    def readable(self):
        return True

    def read(self, size=-1):
        raise TypingUnavailable()

    def readline(self, size=-1):
        raise TypingUnavailable()


def no_input(prompt="", /):
    raise TypingUnavailable()


def fresh_main(filename):
    """A new __main__ for every run, so nothing a run defines outlives it and
    a main guard runs."""
    main = types.ModuleType("__main__")
    main.__file__ = filename
    sys.modules["__main__"] = main
    return main.__dict__


def leave(code, error):
    """How a call to exit ends the run, saying what Python itself would say."""
    if code is None:
        return "ok"
    if isinstance(code, int):
        status = int.__index__(code)
        if status == 0:
            return "ok"
        error(EXIT_STATUS.format(status=status) + "\n")
        return "error"
    try:
        if not code:
            return "ok"
        message = str(code)
    except BaseException:
        message = EXIT_UNREADABLE
    error(message + "\n")
    return "error"


def missing_module_note(failure):
    name = getattr(failure, "name", None)
    if not isinstance(failure, ModuleNotFoundError) or not isinstance(name, str) or not name:
        return ""
    return "\n" + MISSING_MODULE.format(module=name.partition(".")[0]) + "\n"


def describe(failure, runner_code):
    """Python's own traceback for the program's frames only, then the plain
    note when the cause is a module that is not here."""
    shown = failure.__traceback__
    while shown is not None and shown.tb_frame.f_code is runner_code:
        shown = shown.tb_next
    try:
        text = "".join(format_exception(type(failure), failure, shown))
    except Exception:
        text = ERROR_UNREADABLE + "\n"
    return text + missing_module_note(failure)


def execute(code, filename, printed):
    def error(text):
        printed.write("err", text)

    sys.stdout = Stream(printed, "out")
    sys.stderr = Stream(printed, "err")
    sys.stdin = NoTyping()
    sys.argv = [filename]
    builtins.input = no_input
    # Lets a traceback show the program's own lines.
    linecache.cache[filename] = (len(code), None, code.splitlines(True), filename)
    try:
        exec(compile(code, filename, "exec", dont_inherit=True), fresh_main(filename))
    except OutputLimitReached:
        raise
    except SystemExit as leaving:
        return leave(leaving.code, error)
    except TypingUnavailable:
        error(NO_TYPING + "\n")
        return "error"
    except BaseException as failure:
        # Written through the runner's own writer, not sys.stderr, so the
        # error still shows if the program replaced or broke that stream.
        error(describe(failure, execute.__code__))
        return "error"
    return "ok"


def run(code, filename, limit, send):
    printed = Printed(limit, send)
    outcome = "output-limit"
    try:
        outcome = execute(code, filename, printed)
        printed.hand_over()
    except OutputLimitReached:
        pass
    # Only the first ending counts (see runPythonProgram), so a program that
    # caught the stop and went on to finish still ended by printing too much.
    send("end", outcome)
`;

/** JavaScript: `runPythonProgram(interpreter, request, post)` runs the
 * program and posts `{ type: "output", chunks }` and one `{ type: "end",
 * outcome }`. Kept apart from the worker's start-up so the same text can be
 * run against the real interpreter in a test. */
export const PYTHON_RUN_FUNCTION = String.raw`
var PYTHON_RUNNER = ${JSON.stringify(PYTHON_RUNNER)};

function runPythonProgram(interpreter, request, post) {
  // A run ends once. Whatever is said after the first ending is dropped.
  var ended = false;
  function send(kind, payload) {
    if (kind === "output") {
      post({ type: "output", chunks: payload });
    } else if (!ended) {
      ended = true;
      post({ type: "end", outcome: payload });
    }
  }
  try {
    // The runner lives in a namespace of its own, out of the program's sight.
    var scope = interpreter.globals.get("dict")();
    interpreter.runPython(PYTHON_RUNNER, { globals: scope });
    scope.get("run")(request.code, request.filename, request.outputLimit, send);
  } catch (failure) {
    send("output", [["err", "Python stopped unexpectedly.\n" + String(failure && failure.message ? failure.message : failure) + "\n"]]);
    send("end", "error");
  }
}
`;

/** The whole worker. It is a classic worker because, in Chromium, a frame
 * with no origin cannot start a module worker from a blob. Pyodide's module
 * build refuses a classic worker, which it recognises by a callable
 * importScripts, so importScripts is put out of reach before the interpreter
 * is imported. Both facts belong to this exact Pyodide version and must be
 * rechecked in real browsers before the pinned version changes. */
export const PYTHON_WORKER_SOURCE = String.raw`"use strict";
${PYTHON_RUN_FUNCTION}
// The program gets one thread: the worker constructors are gone before any
// of it runs, and nothing in a worker can bring them back.
["Worker", "SharedWorker"].forEach(function (name) {
  try {
    delete self[name];
  } catch (ignored) {}
  try {
    Object.defineProperty(self, name, { value: undefined, writable: false, configurable: false });
  } catch (ignored) {}
});
self.importScripts = undefined;

function post(message) {
  self.postMessage(message);
}

function start(request) {
  var silent = function () {};
  function failed(failure) {
    post({ type: "fail", detail: String(failure && failure.message ? failure.message : failure) });
  }
  // Pyodide 314.0.8 only logs a WebAssembly file that will not start (missing,
  // blocked, or served with the wrong type) and its start-up then never
  // settles. Watching the call it makes turns that into a failure said at once.
  var instantiate = WebAssembly.instantiateStreaming;
  WebAssembly.instantiateStreaming = function () {
    var starting = instantiate.apply(WebAssembly, arguments);
    starting.catch(failed);
    return starting;
  };
  import(request.interpreterUrl + "pyodide.mjs")
    .then(function (module) {
      return module.loadPyodide({
        indexURL: request.interpreterUrl,
        // Nothing is ever fetched from a CDN, even if the program asks for a package.
        packageBaseUrl: request.interpreterUrl,
        stdout: silent,
        stderr: silent,
      });
    })
    .then(function (interpreter) {
      post({ type: "ready" });
      runPythonProgram(interpreter, request, post);
    }, failed);
}

self.onmessage = function (event) {
  self.onmessage = null;
  start(event.data);
};
`;
