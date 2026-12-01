/** The frame's own script, run in a document of its own with a stand-in
 * worker: what the frame does with whatever a worker sends it. The real
 * interpreter is covered in pythonPreviewWorker.test.ts and the real browser
 * sandbox by the browser proof. */
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, test } from "vitest";
import { pythonPreviewDocument, type PythonRunLimits } from "./pythonPreview";

const INTERPRETER = "https://chat.example/assets/pyodide-314.0.8/";
const QUICK: PythonRunLimits = { startSeconds: 60, runSeconds: 20, outputCharacters: 1_000 };

type Chunk = [stream: unknown, text: unknown];

/** What the frame's worker looks like from the frame's side. */
class StandInWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { message?: string }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  received: unknown[] = [];
  terminated = false;
  constructor(readonly address: string) {}
  postMessage(message: unknown) {
    this.received.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  /** How many times the frame read a message's contents. */
  reads = 0;
  /** A message from the worker to the frame. `onRead` runs when the frame
   * reads its contents, which is where a browser pays to unpack them. */
  send(data: unknown, onRead?: () => void) {
    const worker = this;
    this.onmessage?.({
      get data() {
        worker.reads += 1;
        onRead?.();
        return data;
      },
    });
  }
  output(...chunks: Chunk[]) {
    this.send({ type: "output", chunks });
  }
}

const opened: JSDOM[] = [];
afterEach(() => {
  while (opened.length) opened.pop()!.window.close();
});

type Clock = { now: number };

/** `limits: "real"` builds the document with the limits the app ships.
 * `clock` stands in for the frame's clock; `timersHeld` keeps the frame's
 * own timers from ever firing, as a flood of messages can. */
function openFrame(
  options: { code?: string; limits?: PythonRunLimits | "real"; workerThrows?: string; clock?: Clock; timersHeld?: boolean } = {},
) {
  const workers: StandInWorker[] = [];
  const blobs: Blob[] = [];
  const revoked: string[] = [];
  let appends = 0;
  let drawsAsked = 0;
  const dom = new JSDOM(
    pythonPreviewDocument({
      code: options.code ?? "print('hello')",
      filename: "tally.py",
      interpreterUrl: INTERPRETER,
      dark: false,
      limits: options.limits === "real" ? undefined : (options.limits ?? QUICK),
    }),
    {
      runScripts: "dangerously",
      pretendToBeVisual: true,
      beforeParse(window) {
        const scope = window as unknown as Record<string, unknown>;
        scope.Worker = class extends StandInWorker {
          constructor(address: string) {
            if (options.workerThrows) throw new Error(options.workerThrows);
            super(address);
            workers.push(this);
          }
        };
        window.URL.createObjectURL = (blob: Blob) => {
          blobs.push(blob);
          return "blob:null/worker";
        };
        window.URL.revokeObjectURL = (address: string) => void revoked.push(address);
        const appendData = window.Text.prototype.appendData;
        window.Text.prototype.appendData = function (this: Text, data: string) {
          appends += 1;
          appendData.call(this, data);
        };
        const clock = options.clock;
        if (clock) window.performance.now = () => clock.now;
        if (options.timersHeld) window.setTimeout = (() => 0) as unknown as typeof window.setTimeout;
        const nextFrame = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (callback) => {
          drawsAsked += 1;
          return nextFrame(callback);
        };
      },
    },
  );
  opened.push(dom);
  const page = dom.window.document;
  const output = page.getElementById("output")!;
  return {
    page,
    output,
    worker: workers[0]!,
    workers,
    blobs,
    revoked,
    /** How many times text was added to a stretch already on the page. */
    appends: () => appends,
    drawsAsked: () => drawsAsked,
    status: () => page.getElementById("status")!.textContent,
    tone: () => page.getElementById("status")!.getAttribute("data-tone"),
    stop: () => page.getElementById("stop") as HTMLButtonElement,
    text: () => output.textContent ?? "",
    errorText: () => [...output.querySelectorAll(".err")].map((node) => node.textContent).join(""),
    /** Resolves once the frame has had an animation frame to draw in. */
    drawn: () => new Promise<void>((resolve) => dom.window.requestAnimationFrame(() => dom.window.setTimeout(resolve, 0))),
    wait: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  };
}

/** A frame whose interpreter is ready and whose code has begun. */
function running(options: Parameters<typeof openFrame>[0] = {}) {
  const frame = openFrame(options);
  frame.worker.send({ type: "ready" });
  return frame;
}

describe("starting", () => {
  test("the frame starts one classic worker from a blob and hands it the code, the file name, the address, and the limit", async () => {
    const frame = openFrame({ code: "print('</script>')" });
    expect(frame.workers).toHaveLength(1);
    expect(frame.worker.address).toBe("blob:null/worker");
    expect(frame.blobs).toHaveLength(1);
    expect(frame.blobs[0]!.type).toBe("text/javascript");
    expect(frame.worker.received).toEqual([
      { code: "print('</script>')", filename: "tally.py", interpreterUrl: INTERPRETER, outputLimit: 1_000 },
    ]);
    expect(frame.status()).toBe("Getting Python ready. The first time can take a moment.");
    expect(frame.tone()).toBe("working");
    expect(frame.stop().hidden).toBe(false);
  });

  test("when the interpreter is ready the status says the code is running", () => {
    const frame = running();
    expect(frame.status()).toBe("The code is running.");
    expect(frame.tone()).toBe("working");
    expect(frame.stop().hidden).toBe(false);
    expect(frame.worker.terminated).toBe(false);
  });

  test("a load that fails says so at once, with the reason, and does not wait for the start limit", async () => {
    const frame = openFrame();
    frame.worker.send({ type: "fail", detail: "Failed to fetch dynamically imported module" });
    expect(frame.status()).toBe("Python could not start here. Its files did not load.");
    expect(frame.tone()).toBe("error");
    expect(frame.errorText()).toBe("Failed to fetch dynamically imported module\n");
    expect(frame.stop().hidden).toBe(true);
    expect(frame.worker.terminated).toBe(true);
  });

  test("a long reason is cut short, so a failure cannot fill the page", () => {
    const frame = openFrame();
    frame.worker.send({ type: "fail", detail: "x".repeat(50_000) });
    expect(frame.errorText()).toBe(`${"x".repeat(2_000)}\n`);
  });

  test("a worker that fails before the interpreter is ready is a could-not-start", () => {
    const frame = openFrame();
    frame.worker.onerror!({ message: "Refused to create a worker" });
    expect(frame.status()).toBe("Python could not start here. The browser would not start it.");
    expect(frame.errorText()).toBe("Refused to create a worker\n");
    expect(frame.worker.terminated).toBe(true);
  });

  test("a browser that will not make the worker at all is a could-not-start", () => {
    const frame = openFrame({ workerThrows: "Workers are blocked" });
    expect(frame.workers).toHaveLength(0);
    expect(frame.status()).toBe("Python could not start here. The browser would not start it.");
    expect(frame.tone()).toBe("error");
    expect(frame.errorText()).toBe("Workers are blocked\n");
    expect(frame.stop().hidden).toBe(true);
  });

  test("a load that neither succeeds nor fails is ended at the start limit, which is named", async () => {
    const frame = openFrame({ limits: { ...QUICK, startSeconds: 0.05 } });
    await frame.wait(120);
    expect(frame.status()).toBe("Python could not start here. It did not load within 0.05 seconds.");
    expect(frame.tone()).toBe("error");
    expect(frame.worker.terminated).toBe(true);
    expect(frame.stop().hidden).toBe(true);
  });

  test("a slow load is given the whole start limit", async () => {
    const frame = openFrame({ limits: { ...QUICK, startSeconds: 0.4 } });
    await frame.wait(150);
    expect(frame.status()).toBe("Getting Python ready. The first time can take a moment.");
    expect(frame.worker.terminated).toBe(false);
    await frame.wait(400);
    expect(frame.status()).toBe("Python could not start here. It did not load within 0.4 seconds.");
  });

  test("the start limit stops counting once the code has begun", async () => {
    const frame = openFrame({ limits: { ...QUICK, startSeconds: 0.05 } });
    frame.worker.send({ type: "ready" });
    await frame.wait(120);
    expect(frame.status()).toBe("The code is running.");
    expect(frame.worker.terminated).toBe(false);
  });

  test("nothing but ready or a failure counts before the code has begun", async () => {
    const frame = openFrame();
    frame.worker.output(["out", "too early"]);
    frame.worker.send({ type: "end", outcome: "ok" });
    for (let index = 0; index < 2_000; index += 1) frame.worker.onmessageerror!();
    await frame.drawn();
    expect(frame.text()).toBe("");
    expect(frame.status()).toBe("Getting Python ready. The first time can take a moment.");
    expect(frame.worker.terminated).toBe(false);
  });
});

describe("output", () => {
  test("appears in the order written, error text marked, a last line with no break included", async () => {
    const frame = running();
    frame.worker.output(["out", "a\n"], ["err", "b"]);
    frame.worker.output(["out", "c"], ["err", "d\n"], ["out", "last"]);
    await frame.drawn();
    expect(frame.text()).toBe("a\nbcd\nlast");
    expect(frame.errorText()).toBe("bd\n");
  });

  test("is added as text and never parsed as markup", async () => {
    const frame = running();
    const hostile = '<img src=x onerror="parent.postMessage(1)"><script>alert(1)</script><b>bold</b>';
    frame.worker.output(["out", hostile], ["err", hostile]);
    await frame.drawn();
    expect(frame.text()).toBe(hostile + hostile);
    expect(frame.output.querySelectorAll("img, script, b")).toHaveLength(0);
    expect(frame.output.querySelectorAll("*")).toHaveLength(1);
  });

  test("is drawn at most once per animation frame, however many messages arrive", async () => {
    const frame = running({ limits: { ...QUICK, outputCharacters: 100_000 } });
    for (let index = 0; index < 2_000; index += 1) frame.worker.output(["out", `line ${index}\n`]);
    expect(frame.drawsAsked()).toBe(1);
    expect(frame.text()).toBe("");
    await frame.drawn();
    expect(frame.text().split("\n")).toHaveLength(2_001);
    expect(frame.output.childNodes).toHaveLength(1);
    frame.worker.output(["out", "more\n"]);
    expect(frame.drawsAsked()).toBe(3); // one more for the frame, one for this test's own wait
  });

  test("output that keeps its colour stays one stretch, added to once per animation frame", async () => {
    const frame = running({ limits: { ...QUICK, outputCharacters: 100_000 } });
    for (let index = 0; index < 500; index += 1) frame.worker.output(["out", "a"]);
    await frame.drawn();
    expect(frame.appends()).toBe(0);
    for (let index = 0; index < 500; index += 1) frame.worker.output(["out", "b"]);
    await frame.drawn();
    expect(frame.text()).toBe("a".repeat(500) + "b".repeat(500));
    expect(frame.output.childNodes).toHaveLength(1);
    expect(frame.appends()).toBe(1);
  });

  test("after 5,000 changes between prints and error text, later output is one plain stretch", async () => {
    const frame = running({ limits: { ...QUICK, outputCharacters: 100_000 } });
    const expected: string[] = [];
    for (let index = 0; index < 12_000; index += 1) {
      const text = index % 10;
      expected.push(String(text));
      frame.worker.output([index % 2 ? "err" : "out", String(text)]);
    }
    await frame.drawn();
    expect(frame.text()).toBe(expected.join(""));
    // 5,000 coloured stretches (half of them error text), then one plain one.
    expect(frame.output.querySelectorAll(".err")).toHaveLength(2_500);
    expect(frame.output.childNodes).toHaveLength(5_001);
    const tail = frame.output.lastChild!;
    expect(tail.nodeType).toBe(3);
    expect(tail.textContent).toHaveLength(7_000);
    expect(frame.status()).toBe("The code is running.");
  });
});

describe("how a run ends", () => {
  test("a clean finish says how long it ran, to two decimals, and Stop goes away", async () => {
    const frame = running();
    frame.worker.output(["out", "42\n"]);
    frame.worker.send({ type: "end", outcome: "ok" });
    expect(frame.status()).toMatch(/^Finished in \d+\.\d\d seconds\.$/);
    expect(frame.tone()).toBe("done");
    // The last output is drawn with the ending, not left for a later frame.
    expect(frame.text()).toBe("42\n");
    expect(frame.stop().hidden).toBe(true);
    expect(frame.worker.terminated).toBe(true);
  });

  test("the worker's blob address is given back when the run ends", () => {
    const frame = running();
    expect(frame.revoked).toEqual([]);
    frame.worker.send({ type: "end", outcome: "ok" });
    expect(frame.revoked).toEqual(["blob:null/worker"]);
  });

  test("a clean finish that printed nothing says so in the same line", () => {
    const frame = running();
    frame.worker.send({ type: "end", outcome: "ok" });
    expect(frame.status()).toMatch(/^Finished in \d+\.\d\d seconds\. The code printed nothing\.$/);
  });

  test("an error ending says where the details are", () => {
    const frame = running();
    frame.worker.output(["out", "before\n"], ["err", "ValueError: bad\n"]);
    frame.worker.send({ type: "end", outcome: "error" });
    expect(frame.status()).toBe("The code ended with an error. The details are below.");
    expect(frame.tone()).toBe("error");
    expect(frame.text()).toBe("before\nValueError: bad\n");
    expect(frame.worker.terminated).toBe(true);
  });

  test.each([["passed"], [undefined], [{ nested: true }], [0]])("an ending the frame does not recognise (%j) is an error ending", (outcome) => {
    const frame = running();
    frame.worker.send({ type: "end", outcome });
    expect(frame.status()).toBe("The code ended with an error. The details are below.");
    expect(frame.worker.terminated).toBe(true);
  });

  test("a worker that fails after the code has begun is an error ending, not a could-not-start", () => {
    const frame = running();
    frame.worker.output(["out", "partial"]);
    frame.worker.onerror!({ message: "out of memory" });
    expect(frame.status()).toBe("The code ended with an error. The details are below.");
    expect(frame.text()).toBe("partial\nout of memory\n");
    expect(frame.errorText()).toBe("\nout of memory\n");
    expect(frame.worker.terminated).toBe(true);

    const silent = running();
    silent.worker.onerror!({});
    expect(silent.errorText()).toBe("Python stopped unexpectedly.\n");

    // The reason starts on a line of its own, with no blank line when one is already free.
    const closed = running();
    closed.worker.output(["out", "done\n"]);
    closed.worker.onerror!({ message: "out of memory" });
    expect(closed.text()).toBe("done\nout of memory\n");
  });

  test("Stop ends the run at once and says who stopped it", () => {
    const frame = running();
    frame.worker.output(["out", "so far\n"]);
    frame.stop().focus();
    frame.stop().click();
    expect(frame.status()).toBe("You stopped the code.");
    expect(frame.tone()).toBe("stopped");
    expect(frame.worker.terminated).toBe(true);
    expect(frame.text()).toBe("so far\n");
    expect(frame.stop().hidden).toBe(true);
    // Focus does not fall off the page with the button.
    expect(frame.page.activeElement).toBe(frame.output);
  });

  test("Stop works while the interpreter is still loading", () => {
    const frame = openFrame();
    frame.stop().click();
    expect(frame.status()).toBe("You stopped the code.");
    expect(frame.worker.terminated).toBe(true);
  });

  test("after any ending the status is final: a late message changes nothing", async () => {
    const frame = running();
    frame.worker.output(["out", "kept\n"]);
    frame.stop().click();
    frame.worker.output(["out", "late\n"]);
    frame.worker.send({ type: "end", outcome: "ok" });
    frame.worker.send({ type: "ready" });
    frame.worker.onerror!({ message: "late failure" });
    await frame.drawn();
    expect(frame.status()).toBe("You stopped the code.");
    expect(frame.text()).toBe("kept\n");
  });
});

describe("the limits the frame holds", () => {
  test("code still running at the run limit is stopped, the limit is named, and its output stays", async () => {
    const frame = running({ limits: { ...QUICK, runSeconds: 0.05 } });
    frame.worker.output(["out", "counting\n"]);
    await frame.wait(120);
    expect(frame.status()).toBe("Stopped: the code was still running after 0.05 seconds.");
    expect(frame.tone()).toBe("warning");
    expect(frame.worker.terminated).toBe(true);
    expect(frame.text()).toBe("counting\n");
    expect(frame.stop().hidden).toBe(true);
  });

  test("a run is given the whole run limit", async () => {
    const frame = running({ limits: { ...QUICK, runSeconds: 0.4 } });
    await frame.wait(150);
    expect(frame.status()).toBe("The code is running.");
    expect(frame.worker.terminated).toBe(false);
    await frame.wait(400);
    expect(frame.status()).toBe("Stopped: the code was still running after 0.4 seconds.");
  });

  test("the real limits read 60 seconds, 20 seconds, and 200,000 characters", () => {
    const frame = openFrame({ limits: "real" });
    expect(frame.worker.received).toMatchObject([{ outputLimit: 200_000 }]);
    frame.worker.send({ type: "ready" });
    frame.worker.send({ type: "end", outcome: "output-limit" });
    expect(frame.status()).toBe("Stopped: the code printed more than 200,000 characters. The first 200,000 are shown.");
  });

  test("a second ready does not start the run clock again", async () => {
    const frame = running({ limits: { ...QUICK, runSeconds: 0.15 } });
    await frame.wait(100);
    frame.worker.send({ type: "ready" });
    await frame.wait(100);
    expect(frame.status()).toBe("Stopped: the code was still running after 0.15 seconds.");
  });

  test("the interpreter saying it printed too much is a warning that names the limit", () => {
    const frame = running();
    frame.worker.output(["out", "x".repeat(1_000)]);
    frame.worker.send({ type: "end", outcome: "output-limit" });
    expect(frame.status()).toBe("Stopped: the code printed more than 1,000 characters. The first 1,000 are shown.");
    expect(frame.tone()).toBe("warning");
    expect(frame.text()).toHaveLength(1_000);
  });

  test("exactly the limit is within it", () => {
    const frame = running();
    frame.worker.output(["out", "x".repeat(600)], ["err", "y".repeat(400)]);
    expect(frame.status()).toBe("The code is running.");
    frame.worker.send({ type: "end", outcome: "ok" });
    expect(frame.status()).toMatch(/^Finished in /);
    expect(frame.text()).toHaveLength(1_000);
  });

  test("one character more is cut by the frame's own count, and the worker is stopped", () => {
    const frame = running();
    frame.worker.output(["out", "x".repeat(600)], ["err", "y".repeat(401)], ["out", "never shown"]);
    expect(frame.status()).toBe("Stopped: the code printed more than 1,000 characters. The first 1,000 are shown.");
    expect(frame.worker.terminated).toBe(true);
    expect(frame.text()).toBe("x".repeat(600) + "y".repeat(400));
    frame.worker.output(["out", "z"]);
    expect(frame.text()).toHaveLength(1_000);
  });

  test("text that arrives when nothing is left adds nothing, not even an empty stretch", () => {
    const frame = running();
    frame.worker.output(["out", "x".repeat(1_000)], ["err", "over"]);
    expect(frame.worker.terminated).toBe(true);
    expect(frame.text()).toBe("x".repeat(1_000));
    expect(frame.output.querySelectorAll(".err")).toHaveLength(0);
    expect(frame.output.childNodes).toHaveLength(1);
  });

  test("a run that writes around the interpreter's guard is still cut at the limit, however it sends the text", () => {
    const frame = running();
    for (let index = 0; index < 400; index += 1) frame.worker.output(["out", "abc"]);
    expect(frame.worker.terminated).toBe(true);
    expect(frame.text()).toBe("abc".repeat(334).slice(0, 1_000));
    expect(frame.status()).toMatch(/^Stopped: the code printed more than 1,000 characters/);

    const single = running();
    single.worker.output(["out", "q".repeat(5_000_000)]);
    expect(single.text()).toHaveLength(1_000);
    expect(single.worker.terminated).toBe(true);
  });

  test("characters are counted whole, as Python counts them", () => {
    const frame = running({ limits: { ...QUICK, outputCharacters: 5 } });
    frame.worker.output(["out", "😀😀😀"], ["out", "😀😀😀"]);
    expect(frame.text()).toBe("😀😀😀😀😀");
    expect(frame.worker.terminated).toBe(true);

    // Half of a pair on its own is a character of its own.
    const lone = running({ limits: { ...QUICK, outputCharacters: 2 } });
    lone.worker.output(["out", "a\udc00b"]);
    expect(lone.text()).toBe("a\udc00");

    const exact = running({ limits: { ...QUICK, outputCharacters: 5 } });
    exact.worker.output(["out", "a😀b😀c"]);
    expect(exact.status()).toBe("The code is running.");
    expect(exact.text()).toBe("");
    exact.worker.send({ type: "end", outcome: "ok" });
    expect(exact.text()).toBe("a😀b😀c");
  });

  test.each<[string, (worker: StandInWorker) => void]>([
    ["empty output messages", (worker) => worker.output()],
    ["output with no text in it", (worker) => worker.output(["out", ""])],
    ["messages the frame does not understand", (worker) => worker.send({ type: "noise" })],
    ["messages that are not objects", (worker) => worker.send("flood")],
    ["messages that are nothing at all", (worker) => worker.send(null)],
    ["output with no pieces at all", (worker) => worker.send({ type: "output", chunks: null })],
    ["output whose text is not text", (worker) => worker.output(["out", 12345])],
    ["output that is not in pieces", (worker) => worker.output("loose" as unknown as Chunk)],
    ["messages that failed to arrive whole", (worker) => worker.onmessageerror!()],
  ])("a flood of %s uses up the allowance and is stopped like a flood of text", (_label, flood) => {
    const frame = running();
    for (let index = 0; index < 1_000 && !frame.worker.terminated; index += 1) flood(frame.worker);
    expect(frame.worker.terminated).toBe(false);
    for (let index = 0; index < 1_000 && !frame.worker.terminated; index += 1) flood(frame.worker);
    expect(frame.worker.terminated).toBe(true);
    expect(frame.status()).toBe("Stopped: the code printed more than 1,000 characters. The first 1,000 are shown.");
    expect(frame.text()).toBe("");
  });

  test("one message cannot hold the frame for long: empty pieces stop counting at the limit", () => {
    const frame = running();
    const pieces: Chunk[] = Array.from({ length: 50_000 }, () => ["out", ""]);
    pieces.push(["out", "never reached"]);
    frame.worker.output(...pieces);
    expect(frame.worker.terminated).toBe(true);
    expect(frame.text()).toBe("");
  });

  test("once the run has ended, the rest of a message's pieces are not even looked at", () => {
    const frame = running();
    let looked = 0;
    const pieces = new Proxy(Array.from({ length: 50_000 }, () => ["out", ""]), {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) looked += 1;
        return Reflect.get(target, key, receiver);
      },
    });
    frame.worker.send({ type: "output", chunks: pieces });
    expect(frame.worker.terminated).toBe(true);
    expect(looked).toBe(1_001);
  });

  test("text and empty messages draw on the same allowance", () => {
    const frame = running();
    frame.worker.output(["out", "x".repeat(990)]);
    for (let index = 0; index < 10; index += 1) frame.worker.output();
    expect(frame.worker.terminated).toBe(false);
    frame.worker.output();
    expect(frame.worker.terminated).toBe(true);
    expect(frame.text()).toHaveLength(990);
  });
});

describe("a flood must not hold the page", () => {
  const FLOOD_SENTENCE = "Stopped: the code was sending output faster than it could be shown.";

  test("messages that are slow to read use up a reading budget, and the run is stopped when it is gone", () => {
    const clock: Clock = { now: 0 };
    const frame = running({ clock });
    const slow = () => {
      clock.now += 100;
    };
    for (let index = 0; index < 10; index += 1) frame.worker.send({ type: "noise", junk: "large" }, slow);
    expect(frame.status()).toBe("The code is running.");
    expect(frame.worker.terminated).toBe(false);
    frame.worker.send({ type: "noise", junk: "large" }, slow);
    expect(frame.status()).toBe(FLOOD_SENTENCE);
    expect(frame.tone()).toBe("warning");
    expect(frame.worker.terminated).toBe(true);
    expect(frame.stop().hidden).toBe(true);
  });

  test("slow messages that carry real output draw on the same budget, and what they printed stays", () => {
    const clock: Clock = { now: 0 };
    const frame = running({ clock });
    for (let index = 0; index < 11; index += 1) {
      frame.worker.send({ type: "output", chunks: [["out", "x"]], junk: "large" }, () => {
        clock.now += 100;
      });
    }
    expect(frame.status()).toBe(FLOOD_SENTENCE);
    expect(frame.text()).toBe("x".repeat(11));
  });

  test("quick messages never touch the budget, however many arrive", () => {
    const clock: Clock = { now: 0 };
    const frame = running({ clock, limits: { ...QUICK, outputCharacters: 100_000 } });
    for (let index = 0; index < 50_000; index += 1) frame.worker.output(["out", "ab"]);
    expect(frame.status()).toBe("The code is running.");
    frame.worker.send({ type: "end", outcome: "ok" });
    expect(frame.text()).toHaveLength(100_000);
  });

  test("after an ending the frame does not even read a late message", () => {
    const frame = running();
    frame.stop().click();
    const readBefore = frame.worker.reads;
    frame.worker.send({ type: "noise", junk: "large" });
    frame.worker.output(["out", "late"]);
    expect(frame.worker.reads).toBe(readBefore);
  });

  test("when a flood holds up the frame's timers, the run limit is kept by the clock on the next message", async () => {
    const clock: Clock = { now: 1_000 };
    const frame = running({ clock, timersHeld: true });
    clock.now += 19_999;
    frame.worker.output(["out", "in time\n"]);
    expect(frame.status()).toBe("The code is running.");
    clock.now += 1;
    const readBefore = frame.worker.reads;
    frame.worker.output(["out", "too late\n"]);
    expect(frame.worker.reads).toBe(readBefore);
    expect(frame.status()).toBe("Stopped: the code was still running after 20 seconds.");
    expect(frame.tone()).toBe("warning");
    expect(frame.worker.terminated).toBe(true);
    expect(frame.text()).toBe("in time\n");
  });
});
