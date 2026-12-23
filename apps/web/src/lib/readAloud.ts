import { NOT_WORDS, wordsIn } from "./replySelection";

/** Reads a reply aloud with a voice installed on this computer. Some browsers
 * also offer voices that send the words to a company to be spoken; those are
 * never used, and with no other voice reading aloud is not offered. */

/** Long passages make some browsers fall silent part way through. */
const LONGEST_PART = 220;

/** What a reply says, less what makes no sense read out. */
export function wordsToRead(reply: HTMLElement): string {
  const range = document.createRange();
  range.selectNodeContents(reply);
  return wordsIn(range, `${NOT_WORDS}, pre, svg, .katex`).replace(/\t/g, ", ");
}

/** The words in parts short enough to speak, split at sentences where it can. */
export function spokenParts(words: string): string[] {
  return words.split("\n").flatMap((line) => shortParts(line.trim())).filter(Boolean);
}

function shortParts(line: string): string[] {
  if (line.length <= LONGEST_PART) return [line];
  const start = line.slice(0, LONGEST_PART);
  const sentence = Math.max(...[". ", "? ", "! ", "; "].map((stop) => start.lastIndexOf(stop))) + 1;
  const pause = sentence > 0 ? sentence : start.lastIndexOf(" ");
  const at = pause > 0 ? pause : LONGEST_PART;
  return [line.slice(0, at).trim(), ...shortParts(line.slice(at).trim())];
}

function speech(): SpeechSynthesis | null {
  return typeof window !== "undefined" && window.speechSynthesis ? window.speechSynthesis : null;
}

/** An installed voice, in the reader's language when there is one. */
function installedVoice(): SpeechSynthesisVoice | null {
  const installed = (speech()?.getVoices() ?? []).filter((voice) => voice.localService);
  const language = navigator.language.slice(0, 2).toLowerCase();
  const own = installed.filter((voice) => voice.lang.toLowerCase().startsWith(language));
  return own.find((voice) => voice.default) ?? own[0] ?? installed[0] ?? null;
}

export function canReadAloud(): boolean {
  return installedVoice() !== null;
}

let reading: { key: string } | null = null;
const listeners = new Set<() => void>();

function setReading(next: { key: string } | null) {
  if (reading === next) return;
  reading = next;
  for (const listener of [...listeners]) listener();
}

/** Tells when a reply starts or stops being read, and when voices are found. */
export function subscribeReading(listener: () => void) {
  const voices = speech();
  listeners.add(listener);
  voices?.addEventListener?.("voiceschanged", listener);
  return () => {
    listeners.delete(listener);
    voices?.removeEventListener?.("voiceschanged", listener);
  };
}

export function readingKey(): string | null {
  return reading?.key ?? null;
}

export function readAloud(key: string, words: string) {
  stopReading();
  const voice = installedVoice();
  const parts = spokenParts(words);
  if (!voice || parts.length === 0) return;
  const current = { key };
  setReading(current);
  const over = () => {
    if (reading !== current) return;
    stopReading();
  };
  // A voice left paused by another page would queue the words in silence.
  speech()?.resume();
  parts.forEach((part, index) => {
    const utterance = new SpeechSynthesisUtterance(part);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.onerror = over;
    if (index === parts.length - 1) utterance.onend = over;
    speech()?.speak(utterance);
  });
}

/** Stops reading; given a key, only when that is the reply being read. */
export function stopReading(key?: string) {
  if (!reading || (key !== undefined && reading.key !== key)) return;
  setReading(null);
  speech()?.cancel();
}

if (typeof window !== "undefined") window.addEventListener("pagehide", () => stopReading());

// Browsers look the voices up only once asked, and answer a moment later. Asked
// now, "Read aloud" is there with the first reply instead of appearing late.
speech()?.getVoices();
