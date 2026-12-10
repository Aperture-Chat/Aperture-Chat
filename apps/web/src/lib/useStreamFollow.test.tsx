import { act, cleanup, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useStreamFollow } from "./useStreamFollow";

// A synthetic conversation scroller whose geometry the test controls.
type Scroller = HTMLDivElement & { contentHeight: number };
function makeScroller(contentHeight: number, clientHeight = 400): Scroller {
  const node = document.createElement("div") as Scroller;
  node.contentHeight = contentHeight;
  let top = 0;
  Object.defineProperty(node, "scrollHeight", { get: () => node.contentHeight });
  Object.defineProperty(node, "clientHeight", { get: () => clientHeight });
  Object.defineProperty(node, "scrollTop", {
    get: () => top,
    set: (value: number) => {
      top = Math.max(0, Math.min(value, node.contentHeight - clientHeight));
    },
  });
  return node;
}

let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;
let framesRequested: number;
function runFrames(count = 1) {
  for (let index = 0; index < count; index += 1) {
    const pending = [...frames.entries()];
    frames.clear();
    act(() => {
      for (const [, callback] of pending) callback(performance.now());
    });
  }
}

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  observed = new Set<Element>();
  disconnected = false;
  constructor(private readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.instances.push(this);
  }
  observe(target: Element) {
    this.observed.add(target);
  }
  unobserve(target: Element) {
    this.observed.delete(target);
  }
  disconnect() {
    this.disconnected = true;
    this.observed.clear();
  }
  /** What the browser does after a layout in which an observed box resized. */
  static resize() {
    for (const instance of FakeResizeObserver.instances) {
      if (instance.observed.size) instance.callback([], instance as unknown as ResizeObserver);
    }
  }
}

function Conversation({
  active,
  resetKey = "chat-1",
  scroller,
  withAnchor = true,
}: {
  active: boolean;
  resetKey?: string;
  scroller: () => HTMLElement | null;
  withAnchor?: boolean;
}) {
  const anchor = useRef<HTMLDivElement | null>(null);
  const find = useRef(() => scroller()).current;
  useStreamFollow(anchor, active, resetKey, find);
  return (
    <div className="message-list">
      {withAnchor ? <div ref={anchor} className="conversation-anchor" /> : null}
    </div>
  );
}

function scrollBy(scroller: Scroller, top: number) {
  scroller.scrollTop = top;
  scroller.dispatchEvent(new Event("scroll"));
}

beforeEach(() => {
  frames = new Map();
  nextFrame = 1;
  framesRequested = 0;
  FakeResizeObserver.instances = [];
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    const id = nextFrame++;
    framesRequested += 1;
    frames.set(id, callback);
    return id;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
    frames.delete(id);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function withResizeObserver() {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
}

test("pins the newest text to the bottom as the reply grows", () => {
  withResizeObserver();
  const scroller = makeScroller(1000);
  render(<Conversation active scroller={() => scroller} />);
  runFrames();
  expect(scroller.scrollTop).toBe(600);

  scroller.contentHeight = 1300;
  FakeResizeObserver.resize();
  runFrames();
  expect(scroller.scrollTop).toBe(900);
});

test("does no work in frames where nothing changed size or scrolled", () => {
  withResizeObserver();
  const scroller = makeScroller(1000);
  render(<Conversation active scroller={() => scroller} />);
  runFrames(3);
  const settled = framesRequested;

  // Sixty idle frames (one second at 60 fps): nothing asks for a frame.
  runFrames(60);
  expect(framesRequested).toBe(settled);
  expect(frames.size).toBe(0);

  // Many size reports inside one frame collapse into a single pin.
  scroller.contentHeight = 1100;
  FakeResizeObserver.resize();
  FakeResizeObserver.resize();
  FakeResizeObserver.resize();
  expect(frames.size).toBe(1);
});

test("scrolling up stops following; coming back near the bottom resumes it", () => {
  withResizeObserver();
  const scroller = makeScroller(1000);
  render(<Conversation active scroller={() => scroller} />);
  runFrames();
  expect(scroller.scrollTop).toBe(600);

  // A small nudge (within 4px of the pin) is not the reader leaving.
  scrollBy(scroller, 597);
  scroller.contentHeight = 1100;
  FakeResizeObserver.resize();
  runFrames(2);
  expect(scroller.scrollTop).toBe(700);

  // The reader scrolls up to reread: growth no longer moves them.
  scrollBy(scroller, 300);
  runFrames();
  scroller.contentHeight = 1400;
  FakeResizeObserver.resize();
  runFrames(2);
  expect(scroller.scrollTop).toBe(300);

  // Back to 60px short of the bottom is still away.
  scrollBy(scroller, 940);
  runFrames();
  scroller.contentHeight = 1500;
  FakeResizeObserver.resize();
  runFrames(2);
  expect(scroller.scrollTop).toBe(940);

  // Within 48px of the bottom resumes; the next growth is followed again.
  scrollBy(scroller, 1070);
  runFrames();
  scroller.contentHeight = 1700;
  FakeResizeObserver.resize();
  runFrames(2);
  expect(scroller.scrollTop).toBe(1300);
});

test("watches the conversation and the scroller it finds, and lets go of both when the reply ends", () => {
  withResizeObserver();
  const scroller = makeScroller(1000);
  scroller.append(document.createElement("section"));
  const addListener = vi.spyOn(scroller, "addEventListener");
  const removeListener = vi.spyOn(scroller, "removeEventListener");
  const { container, rerender } = render(<Conversation active scroller={() => scroller} />);
  runFrames();

  const [observer] = FakeResizeObserver.instances;
  expect(observer.observed.has(container.querySelector(".message-list")!)).toBe(true);
  expect(observer.observed.has(scroller)).toBe(true);
  expect(observer.observed.has(scroller.firstElementChild!)).toBe(true);
  expect(addListener).toHaveBeenCalledWith("scroll", expect.any(Function), { passive: true });

  rerender(<Conversation active={false} scroller={() => scroller} />);
  expect(observer.disconnected).toBe(true);
  expect(removeListener).toHaveBeenCalledWith("scroll", addListener.mock.calls[0][1]);
  expect(frames.size).toBe(0);
});

test("the window's own scroller is followed through window scroll events", () => {
  withResizeObserver();
  const page = makeScroller(1000);
  Object.defineProperty(document, "scrollingElement", { configurable: true, get: () => page });
  try {
    render(<Conversation active scroller={() => page} />);
    runFrames();
    expect(page.scrollTop).toBe(600);

    page.scrollTop = 200;
    window.dispatchEvent(new Event("scroll"));
    runFrames();
    page.contentHeight = 1400;
    FakeResizeObserver.resize();
    runFrames(2);
    expect(page.scrollTop).toBe(200);
  } finally {
    delete (document as unknown as Record<string, unknown>).scrollingElement;
  }
});

test("before anything overflows, the end of the conversation is kept in view", () => {
  withResizeObserver();
  const scrollIntoView = vi.fn();
  const scrolledElements: Element[] = [];
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value(this: Element, options: ScrollIntoViewOptions) {
      scrolledElements.push(this);
      scrollIntoView(options);
    },
  });
  try {
    render(<Conversation active scroller={() => null} />);
    runFrames();
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "end", behavior: "auto" });
    expect(scrolledElements[0]).toHaveProperty("className", "conversation-anchor");
  } finally {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollIntoView;
  }
});

test("another chat starts following afresh", () => {
  withResizeObserver();
  const scroller = makeScroller(1000);
  const { rerender } = render(<Conversation active scroller={() => scroller} />);
  runFrames();
  scrollBy(scroller, 100);
  runFrames();

  rerender(<Conversation active resetKey="chat-2" scroller={() => scroller} />);
  runFrames();
  expect(scroller.scrollTop).toBe(600);
});

test("without ResizeObserver it checks every frame, exactly as before", () => {
  vi.stubGlobal("ResizeObserver", undefined);
  const scroller = makeScroller(1000);
  const { rerender } = render(<Conversation active scroller={() => scroller} />);
  runFrames();
  expect(scroller.scrollTop).toBe(600);

  // Growth is followed on the next frame with no size report at all.
  scroller.contentHeight = 1200;
  runFrames();
  expect(scroller.scrollTop).toBe(800);
  expect(frames.size).toBe(1);

  scrollBy(scroller, 200);
  scroller.contentHeight = 1300;
  runFrames(2);
  expect(scroller.scrollTop).toBe(200);

  scrollBy(scroller, 880);
  runFrames();
  scroller.contentHeight = 1500;
  runFrames();
  expect(scroller.scrollTop).toBe(1100);

  rerender(<Conversation active={false} scroller={() => scroller} />);
  expect(frames.size).toBe(0);
});

test("a gap of a single pixel is left alone rather than rewritten", () => {
  withResizeObserver();
  const scroller = makeScroller(1000);
  render(<Conversation active scroller={() => scroller} />);
  runFrames();
  expect(scroller.scrollTop).toBe(600);

  scroller.contentHeight = 1001;
  FakeResizeObserver.resize();
  runFrames();
  expect(scroller.scrollTop).toBe(600);

  scroller.contentHeight = 1002;
  FakeResizeObserver.resize();
  runFrames();
  expect(scroller.scrollTop).toBe(602);
});

test("exactly 48px short of the bottom is still away; 47px resumes", () => {
  withResizeObserver();
  const scroller = makeScroller(1000);
  render(<Conversation active scroller={() => scroller} />);
  runFrames();
  scrollBy(scroller, 100);
  runFrames();

  scrollBy(scroller, 552);
  runFrames();
  scroller.contentHeight = 1200;
  FakeResizeObserver.resize();
  runFrames(2);
  expect(scroller.scrollTop).toBe(552);

  scrollBy(scroller, 753);
  runFrames();
  scroller.contentHeight = 1300;
  FakeResizeObserver.resize();
  runFrames(2);
  expect(scroller.scrollTop).toBe(900);
});

test("follows the scroller it finds even when the conversation anchor is not drawn", () => {
  withResizeObserver();
  const scroller = makeScroller(1000);
  render(<Conversation active withAnchor={false} scroller={() => scroller} />);
  runFrames();
  expect(scroller.scrollTop).toBe(600);
});
