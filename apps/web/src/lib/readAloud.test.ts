import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { canReadAloud, readAloud, readingKey, spokenParts, stopReading, subscribeReading, wordsToRead } from "./readAloud";

type Spoken = { text: string; voice: unknown; lang: string; onend: (() => void) | null; onerror: (() => void) | null };
const local = { name: "Samantha", lang: "en-US", localService: true, default: true };
const online = { name: "Google US English", lang: "en-US", localService: false, default: false };
let queue: Spoken[];
let voices: object[];

beforeEach(() => {
  queue = [];
  voices = [online, { ...local, name: "Thomas", lang: "fr-FR", default: false }, local];
  vi.stubGlobal("SpeechSynthesisUtterance", class {
    voice = null; lang = ""; onend = null; onerror = null;
    constructor(public text: string) {}
  });
  vi.stubGlobal("speechSynthesis", {
    getVoices: () => voices,
    speak: (utterance: Spoken) => queue.push(utterance),
    cancel: vi.fn(() => { const ended = queue; queue = []; ended.forEach((item) => item.onerror?.()); }),
    resume: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});
afterEach(() => {
  stopReading();
  vi.unstubAllGlobals();
});
const finish = () => queue.shift()!.onend?.();

describe("the words that are read", () => {
  test("are the reply's sentences, without code, pictures, source markers, or buttons", () => {
    const reply = document.createElement("div");
    reply.innerHTML =
      '<h2>Term</h2><p>It <strong>ends</strong> in May<sup class="md-cite-marker"><button>K1</button></sup>.</p>' +
      "<div><button>Copy</button><pre>x = 1</pre></div><svg><text>Box</text></svg>" +
      "<table><tbody><tr><td>Rent</td><td>4,200</td></tr></tbody></table>";
    expect(wordsToRead(reply)).toBe("Term\nIt ends in May.\nRent, 4,200");
  });

  test("are given in short parts, broken where a reader would pause", () => {
    const sentence = "The tenant shall give notice in writing at least sixty days before the term ends. ";
    const parts = spokenParts(`Term\n${sentence.repeat(6)}`);
    expect(parts[0]).toBe("Term");
    expect(parts.every((part) => part.length <= 220)).toBe(true);
    expect(parts.slice(1).every((part) => part.endsWith("."))).toBe(true);
    expect(parts.slice(1).join(" ")).toBe(sentence.repeat(6).trim());
  });

  test("are never lost, even with nowhere to pause", () => {
    const run = "tenant ".repeat(200).trim();
    expect(spokenParts(run).join(" ")).toBe(run);
    expect(spokenParts("x".repeat(500)).join("")).toBe("x".repeat(500));
    expect(spokenParts(" \n ")).toEqual([]);
  });
});

describe("reading a reply aloud", () => {
  test("only ever uses a voice that lives on this computer", () => {
    readAloud("reply-1", "One. Two.");
    expect(queue.length).toBeGreaterThan(0);
    expect(queue.every((item) => item.voice === local)).toBe(true);
  });

  test("prefers the reader's own language, and its usual voice, and otherwise takes what is installed", () => {
    const [french, plain, usual] = [
      { ...local, name: "Thomas", lang: "fr-FR", default: true }, { ...local, name: "Fred", default: false }, local,
    ];
    const chosen = () => { readAloud("reply-1", "One."); const [{ voice }] = queue; stopReading(); return voice; };
    voices = [online, french, plain, usual];
    expect(chosen()).toBe(usual);
    voices = [french, plain];
    expect(chosen()).toBe(plain);
    voices = [online, french];
    expect(chosen()).toBe(french);
  });

  test("is not offered when every voice would send the words away, or there is no speech", () => {
    expect(canReadAloud()).toBe(true);
    voices = [online];
    expect(canReadAloud()).toBe(false);
    readAloud("reply-1", "Secret words");
    expect(queue).toEqual([]);
    expect(readingKey()).toBeNull();
    vi.stubGlobal("speechSynthesis", undefined);
    expect(canReadAloud()).toBe(false);
  });

  test("knows which reply is being read until its last word", () => {
    const heard = vi.fn();
    const stop = subscribeReading(heard);
    readAloud("reply-1", "One\nTwo");
    expect(readingKey()).toBe("reply-1");
    finish();
    expect(readingKey()).toBe("reply-1");
    finish();
    expect(readingKey()).toBeNull();
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
  });

  test("stops at once, and starting another reply ends the first", () => {
    readAloud("reply-1", "One\nTwo");
    const [first] = queue;
    readAloud("reply-2", "Three");
    expect(readingKey()).toBe("reply-2");
    first.onend?.();
    expect(readingKey()).toBe("reply-2");
    stopReading("reply-1");
    expect(readingKey()).toBe("reply-2");
    stopReading("reply-2");
    expect(readingKey()).toBeNull();
    expect(queue).toEqual([]);
  });

  test("is over when the voice fails", () => {
    readAloud("reply-1", "One\nTwo");
    queue[0].onerror?.();
    expect(readingKey()).toBeNull();
  });
});
