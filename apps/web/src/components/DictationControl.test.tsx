import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as api from "../lib/api";
import { DictationControl } from "./DictationControl";

const stopTrack = vi.fn();
let hear: (samples: Float32Array) => void = () => {};

/** A microphone and an audio context small enough to feed by hand. */
class FakeAudioContext {
  sampleRate = 16000;
  destination = {};
  createMediaStreamSource = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  createAnalyser = () => ({ fftSize: 0, frequencyBinCount: 64, connect: vi.fn(), disconnect: vi.fn(), getByteFrequencyData: vi.fn() });
  createScriptProcessor = () => {
    const processor = { connect: vi.fn(), disconnect: vi.fn(), onaudioprocess: (_event: unknown) => {} };
    hear = (samples) => processor.onaudioprocess({ inputBuffer: { getChannelData: () => samples } });
    return processor;
  };
  close = () => Promise.resolve();
}

beforeEach(() => {
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("requestAnimationFrame", () => 0);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: stopTrack }] })) },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  stopTrack.mockReset();
  Reflect.deleteProperty(navigator, "mediaDevices");
});

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

async function speak(props: Partial<Parameters<typeof DictationControl>[0]> = {}, heard = [0.1, 0.2, 0.3]) {
  const onTranscript = vi.fn();
  const onError = vi.fn();
  const view = render(<DictationControl userId="user-jane" onTranscript={onTranscript} onError={onError} {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Dictate a message" }));
  await settle();
  if (heard.length > 0) hear(new Float32Array(heard));
  return { ...view, onTranscript, onError };
}

test("stopping writes the words out", async () => {
  vi.spyOn(api, "transcribeDictation").mockResolvedValue({ text: "File the motion." } as never);
  const { onTranscript } = await speak();
  fireEvent.click(screen.getByRole("button", { name: "Stop dictation and transcribe" }));
  await settle();
  expect(onTranscript).toHaveBeenCalledWith("File the motion.");
  expect(stopTrack).toHaveBeenCalledTimes(1);
});

test("leaving mid-sentence releases the microphone and still writes the words out", async () => {
  const transcribe = vi.spyOn(api, "transcribeDictation").mockResolvedValue({ text: "File the motion." } as never);
  const { onTranscript, unmount } = await speak({ keepWordsOnLeave: true });
  unmount();
  expect(stopTrack).toHaveBeenCalledTimes(1);
  await settle();
  expect(transcribe).toHaveBeenCalledTimes(1);
  expect(onTranscript).toHaveBeenCalledWith("File the motion.");
});

test("where the words have nowhere to go, leaving sends no audio", async () => {
  const transcribe = vi.spyOn(api, "transcribeDictation").mockResolvedValue({ text: "File the motion." } as never);
  const { unmount } = await speak();
  unmount();
  await settle();
  expect(stopTrack).toHaveBeenCalledTimes(1);
  expect(transcribe).not.toHaveBeenCalled();
});

test("leaving before a word was heard says nothing and sends nothing", async () => {
  const transcribe = vi.spyOn(api, "transcribeDictation");
  const { onError, unmount } = await speak({ keepWordsOnLeave: true }, []);
  unmount();
  await settle();
  expect(stopTrack).toHaveBeenCalledTimes(1);
  expect(transcribe).not.toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalledWith(expect.any(String));
});
