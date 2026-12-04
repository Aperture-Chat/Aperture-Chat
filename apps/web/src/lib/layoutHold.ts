/** Page layout changes (pages rebalanced to fit, diagrams drawn onto the page)
 * are never the person's edits. An AI revision or a new AI draft checks that
 * the document is still the one it started from before it puts its result in
 * place, and an inline AI edit holds a place in the text: a layout change
 * landing meanwhile would cost the person their request. So each of them
 * holds the page while it runs, and a layout change waits; once nothing holds
 * the page, whether the work succeeded, failed, or was abandoned, the change
 * runs once.
 *
 * The hold follows what is running, not a flag: each run takes its own hold
 * and ends it when it stops (in a `finally`), so a run that ends some other
 * way than usual never leaves the page held. */
export type LayoutHold = {
  /** Holds the page until the returned function is called. Calling it again
   * does nothing, so one run can never end another's hold. */
  hold(): () => void;
  /** True when a layout change may change the page now. A change refused
   * because the page is held is remembered, and `onRelease` runs once nothing
   * holds the page any more. */
  admit(): boolean;
};

export function createLayoutHold(onRelease: () => void): LayoutHold {
  let holders = 0;
  let waiting = false;
  const endOne = () => {
    holders -= 1;
    if (holders > 0 || !waiting) return;
    waiting = false;
    onRelease();
  };
  return {
    hold() {
      holders += 1;
      let held = true;
      return () => {
        if (!held) return;
        held = false;
        endOne();
      };
    },
    admit() {
      if (holders === 0) return true;
      waiting = true;
      return false;
    },
  };
}
