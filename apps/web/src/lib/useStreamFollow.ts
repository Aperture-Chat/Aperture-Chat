import { useEffect, type RefObject } from "react";

type FindScroller = (anchor: HTMLElement | null) => HTMLElement | null;
type Anchor = () => HTMLElement | null;

const gapBelow = (target: HTMLElement) =>
  target.scrollHeight - target.scrollTop - target.clientHeight;

// The document scroller emits its scroll events on window, not on the
// scrolling element itself; inner overflow containers emit their own.
const scrollEventsFrom = (target: HTMLElement): EventTarget =>
  target === document.scrollingElement ? window : target;

/** One pass of the follow: pin to the bottom unless the reader has left it. */
class StreamPin {
  private scroller: HTMLElement | null = null;
  private listenerTarget: EventTarget | null = null;
  private paused = false;
  private lastPinnedTop = Number.POSITIVE_INFINITY;

  constructor(
    private readonly anchor: Anchor,
    private readonly findScroller: FindScroller,
    private readonly onScroll: () => void = () => {},
    private readonly onNewScroller: (target: HTMLElement) => void = () => {},
  ) {}

  private readonly handleScroll = () => {
    // Growth and the pin only ever move the scroll position down; a
    // position above the last pin is the reader scrolling up themselves.
    if (this.scroller && this.scroller.scrollTop < this.lastPinnedTop - 4) this.paused = true;
    this.onScroll();
  };

  private resolveScroller() {
    if (!this.scroller?.isConnected) this.scroller = this.findScroller(this.anchor());
    return this.scroller;
  }

  private listenTo(target: HTMLElement) {
    const source = scrollEventsFrom(target);
    if (this.listenerTarget === source) return;
    this.listenerTarget?.removeEventListener("scroll", this.handleScroll);
    this.listenerTarget = source;
    source.addEventListener("scroll", this.handleScroll, { passive: true });
    this.onNewScroller(target);
  }

  private follow(target: HTMLElement) {
    if (this.paused) {
      if (gapBelow(target) < 48) this.paused = false;
      return;
    }
    // Write scrollTop only when growth actually left a gap: a redundant
    // write forces layout/compositing work, which reads as jerky, flashing
    // rendering on mobile GPUs.
    if (gapBelow(target) > 1) target.scrollTop = target.scrollHeight;
    this.lastPinnedTop = target.scrollTop;
  }

  readonly pin = () => {
    const target = this.resolveScroller();
    if (target) {
      this.listenTo(target);
      this.follow(target);
    } else if (!this.paused) {
      this.anchor()?.scrollIntoView?.({ block: "end", behavior: "auto" });
    }
  };

  stop() {
    this.listenerTarget?.removeEventListener("scroll", this.handleScroll);
  }
}

/** Browsers without ResizeObserver: check every frame. */
function followEveryFrame(anchor: Anchor, findScroller: FindScroller) {
  const streamPin = new StreamPin(anchor, findScroller);
  let frame = window.requestAnimationFrame(function follow() {
    streamPin.pin();
    frame = window.requestAnimationFrame(follow);
  });
  return () => {
    window.cancelAnimationFrame(frame);
    streamPin.stop();
  };
}

/** Check in the frame after anything relevant resized or scrolled. */
function followOnResize(anchor: Anchor, findScroller: FindScroller) {
  let frame = 0;
  const schedule = () => {
    if (frame) return;
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      streamPin.pin();
    });
  };
  const sizes = new ResizeObserver(schedule);
  const watch = (target: HTMLElement) => {
    sizes.observe(target);
    for (const child of Array.from(target.children)) sizes.observe(child);
  };
  const streamPin = new StreamPin(anchor, findScroller, schedule, watch);
  // The conversation itself, so growth is seen before anything overflows.
  const list = anchor()?.parentElement;
  if (list) sizes.observe(list);
  window.addEventListener("resize", schedule);
  schedule();
  return () => {
    window.cancelAnimationFrame(frame);
    sizes.disconnect();
    window.removeEventListener("resize", schedule);
    streamPin.stop();
  };
}

/**
 * While a reply streams in, keeps the reader hard-pinned to the bottom so the
 * text never runs past their view. Pausing is driven by reader intent — a
 * scroll that lands above where the pin left it — never by how far the
 * content has grown: a distance-based opt-out misread fast token bursts as
 * "the user scrolled away" and stranded the view mid-stream. Returning to
 * the bottom resumes following.
 *
 * The pin is checked in the frame after the conversation or its scroller
 * changes size, the window resizes, or the reader scrolls; nothing runs while
 * nothing changes. Browsers without ResizeObserver check every frame.
 *
 * `findScroller` resolves the element that scrolls the conversation (null
 * while nothing overflows yet); `resetKey` restarts following (another chat).
 */
export function useStreamFollow(
  anchorRef: RefObject<HTMLElement | null>,
  active: boolean,
  resetKey: unknown,
  findScroller: FindScroller,
): void {
  useEffect(() => {
    if (!active) return;
    const anchor = () => anchorRef.current;
    return typeof ResizeObserver === "function"
      ? followOnResize(anchor, findScroller)
      : followEveryFrame(anchor, findScroller);
  }, [active, resetKey, anchorRef, findScroller]);
}
