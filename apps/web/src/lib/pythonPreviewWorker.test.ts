// @vitest-environment node
/** The runner against the real interpreter. The text under test is the text
 * the worker ships, evaluated here exactly as the worker evaluates it. */
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { compileFunction, constants } from "node:vm";
import { loadPyodide, type PyodideInterface } from "pyodide";
import { beforeAll, describe, expect, test } from "vitest";
import { PYTHON_RUN_FUNCTION, PYTHON_WORKER_SOURCE } from "./pythonPreviewWorker";

type Chunk = [stream: string, text: string];
type Message = { type: "output"; chunks: Chunk[] } | { type: "end"; outcome: string };
type Request = { code: string; filename: string; outputLimit: number };

const runPythonProgram = new Function(`${PYTHON_RUN_FUNCTION}\nreturn runPythonProgram;`)() as (
  interpreter: PyodideInterface,
  request: Request,
  post: (message: Message) => void,
) => void;

let interpreter: PyodideInterface;

beforeAll(async () => {
  // Under Vitest the package cannot find its own folder, so it is told.
  const folder = dirname(createRequire(import.meta.url).resolve("pyodide/package.json"));
  interpreter = await loadPyodide({ indexURL: `${folder}/` });
}, 60_000);

/** One run, with a small output limit so the limit tests stay fast. */
function run(code: string, options: { filename?: string; outputLimit?: number } = {}) {
  const messages: Message[] = [];
  runPythonProgram(
    interpreter,
    { code, filename: options.filename ?? "program.py", outputLimit: options.outputLimit ?? 5_000 },
    (message) => messages.push(message),
  );
  const chunks = messages.flatMap((message) => (message.type === "output" ? message.chunks : []));
  const ends = messages.flatMap((message) => (message.type === "end" ? [message.outcome] : []));
  const textOf = (stream?: string) =>
    chunks
      .filter((chunk) => stream === undefined || chunk[0] === stream)
      .map((chunk) => chunk[1])
      .join("");
  return {
    /** How the run ended. Every run ends exactly once. */
    outcome: ends.length === 1 ? ends[0]! : `ended ${ends.length} times`,
    /** Nothing may arrive after the run has ended. */
    endedLast: messages.length > 0 && messages[messages.length - 1]!.type === "end",
    batches: messages.filter((message) => message.type === "output").length,
    chunks,
    text: textOf(),
    out: textOf("out"),
    err: textOf("err"),
  };
}

const lines = (...parts: string[]) => parts.join("\n");

describe("running a program", () => {
  test("a main guard runs, and a last line with no line break is still shown", () => {
    const result = run(lines("def main():", "    print('first')", "    print('last', end='')", "", 'if __name__ == "__main__":', "    main()"));
    expect(result).toMatchObject({ outcome: "ok", text: "first\nlast", err: "", endedLast: true });
  });

  test("a program that prints nothing ends cleanly with no output", () => {
    expect(run("total = 2 + 2")).toMatchObject({ outcome: "ok", text: "", batches: 0 });
  });

  test("each run starts clean: a name one run defines does not exist in the next", () => {
    expect(run("remembered = 41")).toMatchObject({ outcome: "ok" });
    const second = run("print(remembered + 1)");
    expect(second.outcome).toBe("error");
    expect(second.err).toContain("NameError: name 'remembered' is not defined");
  });

  test("the program is the main module, for code that looks itself up", () => {
    expect(run("value = 7\nimport __main__\nprint(__main__.value)")).toMatchObject({ outcome: "ok", text: "7\n" });
  });

  test("the program sees itself as a script, with its file name", () => {
    const result = run("import sys\nprint(__name__, __file__, sys.argv, sys.modules['__main__'].__name__)", { filename: "tally.py" });
    expect(result.out).toBe("__main__ tally.py ['tally.py'] __main__\n");
  });
});

describe("output", () => {
  test("prints and error text keep the order they were written in", () => {
    const result = run(
      lines(
        "import sys",
        "print('a')",
        "sys.stderr.write('b')",
        "print('c', end='')",
        "sys.stderr.write('d\\n')",
        "sys.stdout.write('e')",
        "print('f', file=sys.stderr)",
        "print('g')",
      ),
    );
    expect(result.outcome).toBe("ok");
    expect(result.text).toBe("a\nbcd\nef\ng\n");
    expect(result.out).toBe("a\nceg\n");
    expect(result.err).toBe("bd\nf\n");
    expect(result.chunks.map((chunk) => chunk[0])).toEqual(["out", "err", "out", "err", "out", "err", "out"]);
  });

  test("output is handed over in batches: at a line end, and when about 4,096 characters wait", () => {
    const quiet = run(lines("import sys", "for _ in range(1000):", "    sys.stdout.write('ab')"), { outputLimit: 50_000 });
    expect(quiet).toMatchObject({ outcome: "ok", batches: 1 });
    expect(quiet.text).toBe("ab".repeat(1000));

    const steady = run(lines("import sys", "for _ in range(5000):", "    sys.stdout.write('ab')"), { outputLimit: 50_000 });
    expect(steady.text).toBe("ab".repeat(5000));
    expect(steady.batches).toBe(3);

    expect(run("for n in range(3):\n    print(n)")).toMatchObject({ batches: 3, text: "0\n1\n2\n" });
  });

  test("one long write with no line break anywhere is shown whole", () => {
    const result = run("import sys\nsys.stdout.write('x' * 9000)", { outputLimit: 50_000 });
    expect(result.outcome).toBe("ok");
    expect(result.text).toBe("x".repeat(9000));
  });

  test("a batch goes as soon as 4,096 characters are waiting, not one later", () => {
    const result = run(lines("import sys", "sys.stdout.write('a' * 4095)", "sys.stdout.write('b')", "sys.stdout.write('c')"), { outputLimit: 50_000 });
    expect(result.chunks).toEqual([
      ["out", `${"a".repeat(4095)}b`],
      ["out", "c"],
    ]);
    expect(result.batches).toBe(2);
  });

  test("an empty write hands over nothing", () => {
    expect(run("import sys\nsys.stdout.write('')\nprint(end='')\nsys.stdout.flush()")).toMatchObject({ outcome: "ok", batches: 0 });
  });

  test("writing something that is not text is refused, as Python refuses it", () => {
    const result = run("import sys\nsys.stdout.write(b'bytes')");
    expect(result.outcome).toBe("error");
    expect(result.err).toContain("TypeError: write() argument must be str, not bytes");
  });

  test("write reports how much it wrote, and the streams look like text streams to other code", () => {
    const result = run(
      lines(
        "import sys",
        "count = sys.stdout.write('abc')",
        "print()",
        "print(count, sys.stdout.writable(), sys.stdout.isatty(), sys.stdout.encoding, sys.stdin.readable())",
      ),
    );
    expect(result.text).toBe("abc\n3 True False utf-8 True\n");
  });

  test("flush hands over what is waiting", () => {
    const result = run(lines("import sys", "print('working', end='', flush=True)", "print(' done')"));
    expect(result.chunks).toEqual([
      ["out", "working"],
      ["out", " done\n"],
    ]);
  });
});

describe("errors", () => {
  test("an uncaught error shows Python's traceback for the program's own lines, after what was printed", () => {
    const result = run(
      lines("def helper(values):", "    return values[5]", "", "print('before')", "helper([1, 2])"),
      { filename: "ledger_totals.py" },
    );
    expect(result.outcome).toBe("error");
    expect(result.out).toBe("before\n");
    expect(result.text.startsWith("before\nTraceback (most recent call last):\n")).toBe(true);
    expect(result.err).toContain('  File "ledger_totals.py", line 5, in <module>\n    helper([1, 2])\n');
    expect(result.err).toContain('  File "ledger_totals.py", line 2, in helper\n    return values[5]\n');
    expect(result.err.trimEnd().endsWith("IndexError: list index out of range")).toBe(true);
    // No frame from the runner's own machinery.
    expect(result.err.match(/ {2}File "/g)).toHaveLength(2);
    expect(result.err).not.toMatch(/<exec>|execute|pyodide/);
  });

  test("a syntax error names the file and the line", () => {
    const result = run("print('unclosed'\nprint('next')", { filename: "draft_notice.py" });
    expect(result.outcome).toBe("error");
    expect(result.out).toBe("");
    expect(result.err).toContain('  File "draft_notice.py", line 1\n');
    expect(result.err).toContain("SyntaxError");
    expect(result.err).not.toContain("Traceback");
  });

  test("the error is still shown when the program replaced or broke the error stream", () => {
    const broken = run(lines("import sys", "sys.stderr = 42", "raise ValueError('still shown')"));
    expect(broken.outcome).toBe("error");
    expect(broken.err).toContain("ValueError: still shown");

    const buffered = run(lines("import io, sys", "sys.stderr = io.StringIO()", "sys.stdout = io.StringIO()", "raise KeyError('kept')"));
    expect(buffered.outcome).toBe("error");
    expect(buffered.err).toContain("KeyError: 'kept'");
  });

  test("input() fails with one plain sentence and prints nothing", () => {
    const result = run("name = input('Your name: ')\nprint('Hello', name)");
    expect(result.outcome).toBe("error");
    expect(result.out).toBe("");
    expect(result.err).toBe("This preview cannot take typing, so put a value in the code in place of input() and it will run.\n");
  });

  test("reading standard input says the same thing", () => {
    expect(run("import sys\nsys.stdin.readline()").err).toMatch(/^This preview cannot take typing/);
    expect(run("import sys\nsys.stdin.read()").err).toMatch(/^This preview cannot take typing/);
    expect(run("import sys\nfor line in sys.stdin:\n    pass").err).toMatch(/^This preview cannot take typing/);
  });

  test("a program that handles having nothing to read carries on", () => {
    const result = run(lines("try:", "    answer = input()", "except EOFError:", "    answer = 'default'", "print(answer)"));
    expect(result).toMatchObject({ outcome: "ok", text: "default\n" });
  });

  test("a missing package shows Python's own error, then a plain note that names it", () => {
    const result = run("import pandas as pd\nprint(pd.__version__)");
    expect(result.outcome).toBe("error");
    expect(result.err).toContain("ModuleNotFoundError: No module named 'pandas'\n");
    expect(result.err.endsWith(
      '\nThe module "pandas" is not available in this preview. ' +
        "Only Python's built-in library is here: nothing can be installed, " +
        "and the code cannot open your files or use the internet. " +
        "Use Download to run this code on your own computer.\n",
    )).toBe(true);
    expect(run("from scipy.stats import norm").err).toContain('The module "scipy" is not available in this preview.');
    // The note names what Python named: here json is present and only the part after the dot is missing.
    expect(run("import json.nothing_here").err).toContain('The module "json.nothing_here" is not available in this preview.');
  });

  test("other errors carry no such note", () => {
    const result = run("raise RuntimeError('ordinary')");
    expect(result.err.trimEnd().endsWith("RuntimeError: ordinary")).toBe(true);
    expect(result.err).not.toContain("not available in this preview");
    expect(run("from math import nothing_here").err).not.toContain("not available in this preview");
    const unnamed = run("raise ModuleNotFoundError('made up by the program')");
    expect(unnamed.outcome).toBe("error");
    expect(unnamed.err.trimEnd().endsWith("ModuleNotFoundError: made up by the program")).toBe(true);
    expect(unnamed.err).not.toContain("not available in this preview");
  });

  test("an error whose own text cannot be made is still an error ending", () => {
    const result = run(lines("class Odd(Exception):", "    def __str__(self):", "        raise RuntimeError('no text')", "raise Odd()"));
    expect(result.outcome).toBe("error");
    expect(result.err).toContain("Odd");
  });
});

describe("leaving early", () => {
  test("exit with nothing, zero, or a false value is a clean finish with nothing extra", () => {
    for (const call of ["sys.exit()", "sys.exit(0)", "sys.exit(None)", "sys.exit(False)", "sys.exit('')", "raise SystemExit", "exit()"]) {
      expect([call, run(`import sys\nprint('done')\n${call}`)]).toMatchObject([call, { outcome: "ok", text: "done\n" }]);
    }
  });

  test("exit with a non-zero number is an error, with one line that carries the number", () => {
    expect(run("import sys\nsys.exit(3)")).toMatchObject({ outcome: "error", err: "The code ended with exit status 3.\n", out: "" });
    expect(run("import sys\nsys.exit(True)")).toMatchObject({ outcome: "error", err: "The code ended with exit status 1.\n" });
  });

  test("exit with a message is an error that shows the message as Python would", () => {
    expect(run("import sys\nsys.exit('the ledger does not balance')")).toMatchObject({
      outcome: "error",
      err: "the ledger does not balance\n",
    });
    expect(run("import sys\nsys.exit(['a', 1])")).toMatchObject({ outcome: "error", err: "['a', 1]\n" });
  });

  test("exit with a value that has no text is still an error, in one plain line", () => {
    const result = run(lines("import sys", "class Mute:", "    def __str__(self):", "        raise RuntimeError('no text')", "sys.exit(Mute())"));
    expect(result).toMatchObject({ outcome: "error", err: "The code ended with an exit value that has no readable form.\n" });
  });

  test("what was printed before the exit comes before the exit line", () => {
    const result = run("import sys\nprint('partial', end='')\nsys.exit(2)");
    expect(result.outcome).toBe("error");
    expect(result.text).toBe("partialThe code ended with exit status 2.\n");
    expect(result.chunks.map((chunk) => chunk[0])).toEqual(["out", "err"]);
  });
});

describe("the output limit inside the interpreter", () => {
  test("a loop that prints for ever is stopped with exactly the limit's worth", () => {
    const result = run("while True:\n    print('spam')", { outputLimit: 1_000 });
    expect(result.outcome).toBe("output-limit");
    expect(result.text).toBe("spam\n".repeat(200));
    expect(result.endedLast).toBe(true);
  });

  test("exactly the limit is within it; one character more is over", () => {
    const exact = run("import sys\nsys.stdout.write('x' * 1000)", { outputLimit: 1_000 });
    expect(exact).toMatchObject({ outcome: "ok" });
    expect(exact.text).toBe("x".repeat(1000));

    const over = run("import sys\nsys.stdout.write('x' * 1001)", { outputLimit: 1_000 });
    expect(over.outcome).toBe("output-limit");
    expect(over.text).toBe("x".repeat(1000));
  });

  test("a program that catches the stop and carries on still ends as printed too much", () => {
    const once = run(lines("try:", "    print('x' * 2000)", "except BaseException:", "    pass", "print('carried on')"), { outputLimit: 1_000 });
    expect(once.outcome).toBe("output-limit");
    expect(once.text).toBe("x".repeat(1000));
    expect(once.endedLast).toBe(true);

    const looping = run(
      lines("for attempt in range(50):", "    try:", "        print('y' * 300)", "    except:", "        pass", "total = 1"),
      { outputLimit: 1_000 },
    );
    expect(looping.outcome).toBe("output-limit");
    expect(looping.text.length).toBe(1_000);
    expect(looping.endedLast).toBe(true);
  });

  test("an ordinary handler does not swallow the stop: the program ends where it printed too much", () => {
    const reached = globalThis as { __afterTheLimit?: boolean };
    delete reached.__afterTheLimit;
    const result = run(
      lines("import js", "try:", "    print('x' * 2000)", "except Exception:", "    pass", "js.globalThis.__afterTheLimit = True"),
      { outputLimit: 1_000 },
    );
    expect(result.outcome).toBe("output-limit");
    expect(reached.__afterTheLimit).toBeUndefined();
  });

  test("prints and error text are counted together, and the error text is cut at what is left", () => {
    const result = run(lines("import sys", "sys.stdout.write('p' * 600)", "sys.stderr.write('e' * 600)"), { outputLimit: 1_000 });
    expect(result.outcome).toBe("output-limit");
    expect(result.out).toBe("p".repeat(600));
    expect(result.err).toBe("e".repeat(400));
  });

  test("a traceback that would pass the limit is cut there too", () => {
    const result = run(lines("print('z' * 990)", "raise ValueError('long')"), { outputLimit: 1_000 });
    expect(result.outcome).toBe("output-limit");
    expect(result.text.length).toBe(1_000);
  });
});

test("the worker source is valid JavaScript that carries the runner and takes the worker constructors away", () => {
  expect(() => new Function(PYTHON_WORKER_SOURCE)).not.toThrow();
  expect(PYTHON_WORKER_SOURCE).toContain(PYTHON_RUN_FUNCTION);
  const scope: Record<string, unknown> = { Worker: class {}, SharedWorker: class {}, importScripts: () => undefined, postMessage: () => undefined };
  new Function("self", PYTHON_WORKER_SOURCE)(scope);
  expect(scope.Worker).toBeUndefined();
  expect(scope.SharedWorker).toBeUndefined();
  expect(scope.importScripts).toBeUndefined();
  expect(() => {
    scope.Worker = class {};
  }).toThrow();
  expect(typeof scope.onmessage).toBe("function");
});

describe("the worker's start-up", () => {
  type Posted = { type: string; detail?: string; outcome?: string; chunks?: Chunk[] };

  /** Runs the shipped worker source with a stand-in worker scope and a
   * stand-in interpreter module, and returns what the worker posted.
   * The module text is served as a data address; the trailing comment
   * swallows the file name the worker appends. */
  async function boot(moduleSource: string, instantiateStreaming?: (...given: unknown[]) => Promise<unknown>) {
    const posted: Posted[] = [];
    const scope: Record<string, unknown> = { postMessage: (message: Posted) => posted.push(message) };
    const real = WebAssembly.instantiateStreaming;
    if (instantiateStreaming) WebAssembly.instantiateStreaming = instantiateStreaming as typeof real;
    try {
      // Compiled so that the worker's own import() reaches Node's loader.
      compileFunction(PYTHON_WORKER_SOURCE, ["self"], { importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER })(scope);
      (scope.onmessage as (event: unknown) => void)({
        data: { code: "print(1)", filename: "tally.py", outputLimit: 100, interpreterUrl: `data:text/javascript,${encodeURIComponent(moduleSource)}//` },
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
    } finally {
      WebAssembly.instantiateStreaming = real;
    }
    return { posted, scope };
  }

  test("an interpreter that loads is reported ready, and then the program runs", async () => {
    const { posted } = await boot(
      "export async function loadPyodide(options) { globalThis.__loadedWith = options; return { globals: { get() { throw new Error('stand-in interpreter') } } }; }",
    );
    expect(posted[0]).toEqual({ type: "ready" });
    // The stand-in cannot run Python, which the runner reports as a crash: an error ending.
    expect(posted.slice(1)).toEqual([
      { type: "output", chunks: [["err", "Python stopped unexpectedly.\nstand-in interpreter\n"]] },
      { type: "end", outcome: "error" },
    ]);
    const options = (globalThis as Record<string, unknown>).__loadedWith as {
      indexURL: string;
      packageBaseUrl: string;
      stdout: () => void;
      stderr: () => void;
    };
    // The interpreter's own start-up chatter goes nowhere.
    expect([typeof options.stdout, typeof options.stderr]).toEqual(["function", "function"]);
    // Packages are looked for in the interpreter's own folder, never on a CDN.
    expect(options.packageBaseUrl).toBe(options.indexURL);
    expect(options.indexURL.startsWith("data:text/javascript,")).toBe(true);
  });

  test("the worker runs one program: a second request is not heard", async () => {
    const { posted, scope } = await boot(
      "export async function loadPyodide() { return { globals: { get() { throw new Error('stand-in interpreter') } } }; }",
    );
    expect(posted.filter((message) => message.type === "ready")).toHaveLength(1);
    expect(scope.onmessage).toBeNull();
  });

  test("a loader that cannot be imported is a failed start, said at once", async () => {
    const { posted } = await boot("this is not a module (");
    expect(posted).toHaveLength(1);
    expect(posted[0]!.type).toBe("fail");
    expect(posted[0]!.detail).toBeTruthy();
  });

  test("an interpreter that refuses to start is a failed start", async () => {
    const { posted } = await boot("export async function loadPyodide() { throw new Error('the archive did not load'); }");
    expect(posted).toEqual([{ type: "fail", detail: "the archive did not load" }]);
  });

  test("a WebAssembly file that will not start is a failed start, though the interpreter itself never says so", async () => {
    // Pyodide 314.0.8 only logs this failure and its start-up then never settles.
    const failing = () => Promise.reject(new Error("HTTP status code is not ok"));
    const { posted } = await boot(
      "export function loadPyodide() { WebAssembly.instantiateStreaming({}, {}).catch(() => undefined); return new Promise(() => undefined); }",
      failing,
    );
    expect(posted).toEqual([{ type: "fail", detail: "HTTP status code is not ok" }]);
  });

  test("a WebAssembly file that starts is passed through untouched", async () => {
    const working = (...given: unknown[]) => Promise.resolve({ instance: {}, module: {}, given });
    const { posted } = await boot(
      "export async function loadPyodide() { const result = await WebAssembly.instantiateStreaming('response', 'imports'); if (result.given.join() !== 'response,imports') throw new Error('arguments lost'); return { globals: { get() { throw new Error('stand-in interpreter') } } }; }",
      working,
    );
    expect(posted[0]).toEqual({ type: "ready" });
  });
});
