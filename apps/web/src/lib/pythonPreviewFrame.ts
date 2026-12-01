/** The script that runs inside the Python preview frame. It ships as text
 * inside the frame document (see pythonPreview.ts).
 *
 * The frame is the enforcer. The program runs in a worker the frame owns,
 * and everything the program can do to the frame arrives as a message, which
 * the frame treats as data. The frame keeps time with its own timers, counts
 * output itself, and every way a run ends terminates the worker. A limit
 * that lived only inside the interpreter would be one the program could
 * remove. */
export const PYTHON_FRAME_SCRIPT = String.raw`(function () {
  "use strict";

  // After this many changes between print text and error text, later output
  // is drawn as one plain stretch, so a program cannot bury the page in nodes.
  var COLOURED_STRETCHES = 5000;
  var DETAIL_CHARACTERS = 2000;
  // The most of this frame's own thread one run's messages may take up. A
  // run that prints all it may, one character at a time, needs about a tenth
  // of this; messages built to be slow to read use it up in about a second.
  var READING_BUDGET_MS = 1000;

  var run = JSON.parse(document.getElementById("run-data").textContent);
  var limit = run.limits.outputCharacters;
  var statusLine = document.getElementById("status");
  var stopButton = document.getElementById("stop");
  var outputArea = document.getElementById("output");

  var state = "starting"; // then "running", then "ended", never back
  var worker = null;
  var workerAddress = "";
  var startTimer = 0;
  var runTimer = 0;
  var beganAt = 0;
  var readingMs = 0; // time this frame has spent reading the worker's messages
  var shown = 0; // characters shown: prints and error text together
  var empties = 0; // messages, or pieces of one, that carried nothing
  var waiting = []; // [kind, text] not yet drawn
  var queuedKind = "";
  var switches = 0;
  var lineOpen = false;
  var drawnKind = "";
  var drawnText = null;
  var drawQueued = false;

  function grouped(number) {
    return number.toLocaleString("en-US");
  }

  function say(tone, sentence) {
    statusLine.setAttribute("data-tone", tone);
    statusLine.textContent = sentence;
  }

  /* ---------------------------------------------------------------- */
  /* Drawing: at most once per animation frame, always as text         */
  /* ---------------------------------------------------------------- */

  function queue(stream, text) {
    var kind = switches >= COLOURED_STRETCHES ? "plain" : stream === "err" ? "err" : "out";
    if (kind !== "plain" && queuedKind && kind !== queuedKind) {
      switches += 1;
      if (switches >= COLOURED_STRETCHES) kind = "plain";
    }
    queuedKind = kind;
    lineOpen = text.charAt(text.length - 1) !== "\n";
    var last = waiting[waiting.length - 1];
    if (last && last[0] === kind) last[1] += text;
    else waiting.push([kind, text]);
    if (!drawQueued) {
      drawQueued = true;
      requestAnimationFrame(draw);
    }
  }

  function draw() {
    drawQueued = false;
    if (!waiting.length) return;
    var following = outputArea.scrollHeight - outputArea.scrollTop - outputArea.clientHeight < 40;
    var fresh = document.createDocumentFragment();
    for (var index = 0; index < waiting.length; index += 1) {
      var kind = waiting[index][0];
      var text = waiting[index][1];
      if (drawnText && kind === drawnKind) {
        drawnText.appendData(text);
        continue;
      }
      // Output is only ever a text node: it is never parsed as markup.
      drawnKind = kind;
      drawnText = document.createTextNode(text);
      if (kind === "err") {
        var holder = document.createElement("span");
        holder.className = "err";
        holder.appendChild(drawnText);
        fresh.appendChild(holder);
      } else {
        fresh.appendChild(drawnText);
      }
    }
    waiting = [];
    outputArea.appendChild(fresh);
    if (following) outputArea.scrollTop = outputArea.scrollHeight;
  }

  /* ---------------------------------------------------------------- */
  /* Endings: each one is final and terminates the worker              */
  /* ---------------------------------------------------------------- */

  function finish(tone, sentence, detail) {
    if (state === "ended") return;
    state = "ended";
    clearTimeout(startTimer);
    clearTimeout(runTimer);
    if (worker) worker.terminate();
    if (workerAddress) URL.revokeObjectURL(workerAddress);
    if (detail) queue("err", (lineOpen ? "\n" : "") + String(detail).slice(0, DETAIL_CHARACTERS) + "\n");
    draw();
    say(tone, sentence);
    var hadFocus = document.activeElement === stopButton;
    stopButton.hidden = true;
    if (hadFocus) outputArea.focus();
  }

  function couldNotStart(reason, detail) {
    finish("error", "Python could not start here. " + reason, detail);
  }

  function endedWithError(detail) {
    finish("error", "The code ended with an error. The details are below.", detail);
  }

  function printedTooMuch() {
    finish(
      "warning",
      "Stopped: the code printed more than " + grouped(limit) + " characters. The first " + grouped(limit) + " are shown."
    );
  }

  function ranTooLong() {
    finish("warning", "Stopped: the code was still running after " + grouped(run.limits.runSeconds) + " seconds.");
  }

  function conclude(outcome) {
    if (outcome === "ok") {
      var seconds = ((performance.now() - beganAt) / 1000).toFixed(2);
      finish("done", "Finished in " + seconds + " seconds." + (shown ? "" : " The code printed nothing."));
    } else if (outcome === "output-limit") {
      printedTooMuch();
    } else {
      // An ending the frame does not recognise is an error ending.
      endedWithError("");
    }
  }

  /* ---------------------------------------------------------------- */
  /* Counting what the worker sends                                    */
  /* ---------------------------------------------------------------- */

  /** As much of the text as there is room for, counted in whole characters
   * the way Python counts them (a surrogate pair is one). */
  function take(text, room) {
    var index = 0;
    var counted = 0;
    while (index < text.length && counted < room) {
      var unit = text.charCodeAt(index);
      var next = unit >= 0xd800 && unit <= 0xdbff ? text.charCodeAt(index + 1) : 0;
      index += next >= 0xdc00 && next <= 0xdfff ? 2 : 1;
      counted += 1;
    }
    return { text: index < text.length ? text.slice(0, index) : text, count: counted, cut: index < text.length };
  }

  /** A message that carried nothing still uses up allowance, so a flood of
   * empty messages ends the same way as a flood of text. */
  function nothing() {
    empties += 1;
    if (shown + empties > limit) printedTooMuch();
  }

  function accept(chunks) {
    if (!chunks.length) nothing();
    for (var index = 0; index < chunks.length && state === "running"; index += 1) {
      var chunk = chunks[index];
      var text = Array.isArray(chunk) && typeof chunk[1] === "string" ? chunk[1] : "";
      if (!text) {
        nothing();
        continue;
      }
      var taken = take(text, limit - shown);
      shown += taken.count;
      if (taken.count) queue(chunk[0], taken.text);
      if (taken.cut) printedTooMuch();
    }
  }

  function begin() {
    state = "running";
    clearTimeout(startTimer);
    beganAt = performance.now();
    runTimer = setTimeout(ranTooLong, run.limits.runSeconds * 1000);
    say("working", "The code is running.");
  }

  function read(message) {
    var type = message && typeof message === "object" ? message.type : "";
    if (state === "starting") {
      if (type === "ready") begin();
      else if (type === "fail") couldNotStart("Its files did not load.", message.detail);
    } else if (type === "output" && Array.isArray(message.chunks)) {
      accept(message.chunks);
    } else if (type === "end") {
      conclude(message.outcome);
    } else {
      nothing();
    }
  }

  /** Every message from the worker. A flood of them can hold up this
   * frame's timers, and in some browsers a message is only unpacked, at this
   * thread's cost, when its contents are read. So the frame checks the clock
   * itself on every message, and keeps count of the time it spends reading. */
  function hear(event) {
    if (state === "ended") return; // an ending is final: a late message is not even read
    var arrived = performance.now();
    if (state === "running" && arrived - beganAt >= run.limits.runSeconds * 1000) {
      ranTooLong();
      return;
    }
    read(event.data);
    readingMs += performance.now() - arrived;
    if (readingMs > READING_BUDGET_MS) {
      finish("warning", "Stopped: the code was sending output faster than it could be shown.");
    }
  }

  function workerFailed(event) {
    var detail = event && event.message ? event.message : "";
    if (state === "starting") couldNotStart("The browser would not start it.", detail);
    else endedWithError(detail || "Python stopped unexpectedly.");
  }

  /* ---------------------------------------------------------------- */
  /* Start                                                             */
  /* ---------------------------------------------------------------- */

  stopButton.addEventListener("click", function () {
    finish("stopped", "You stopped the code.");
  });
  say("working", "Getting Python ready. The first time can take a moment.");
  startTimer = setTimeout(function () {
    couldNotStart("It did not load within " + grouped(run.limits.startSeconds) + " seconds.", "");
  }, run.limits.startSeconds * 1000);
  try {
    // A classic worker from a blob: a frame with no origin has no other way
    // to start one, and a blob worker inherits this frame's content policy.
    workerAddress = URL.createObjectURL(new Blob([run.worker], { type: "text/javascript" }));
    worker = new Worker(workerAddress);
  } catch (failure) {
    couldNotStart("The browser would not start it.", failure && failure.message);
    return;
  }
  worker.onmessage = hear;
  worker.onerror = workerFailed;
  worker.onmessageerror = function () {
    if (state === "running") nothing();
  };
  worker.postMessage({ code: run.code, filename: run.filename, interpreterUrl: run.interpreterUrl, outputLimit: limit });
})();
`;
