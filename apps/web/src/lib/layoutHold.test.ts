import { expect, test, vi } from "vitest";
import { createLayoutHold } from "./layoutHold";

// Page layout changes (pages rebalanced, diagrams drawn) are never the
// person's edits. While something that needs the page as it was is running
// (an AI revision or a new draft comparing the document with the one it
// started from, an inline AI edit holding a place in the text), a change
// would cost the person their work, so it waits and runs once nothing is.

function setup() {
  const released = vi.fn();
  return { hold: createLayoutHold(released), released };
}

test("with nothing running, a layout change applies at once and nothing waits", () => {
  const { hold, released } = setup();

  expect(hold.admit()).toBe(true);
  hold.hold()();
  expect(released).not.toHaveBeenCalled();
});

test("a layout change while a run holds the page waits, and runs once when the run ends, however it ended", () => {
  const { hold, released } = setup();
  const end = hold.hold();

  expect(hold.admit()).toBe(false);
  expect(hold.admit()).toBe(false);
  end();
  expect(released).toHaveBeenCalledTimes(1);
  // Once: the same change is not run again by a later run.
  hold.hold()();
  expect(released).toHaveBeenCalledTimes(1);
  expect(hold.admit()).toBe(true);
});

test("the change waits until every run has ended, in any order", () => {
  const { hold, released } = setup();
  const first = hold.hold();
  const second = hold.hold();
  expect(hold.admit()).toBe(false);

  first();
  expect(released).not.toHaveBeenCalled();
  expect(hold.admit()).toBe(false);
  second();
  expect(released).toHaveBeenCalledTimes(1);
  expect(hold.admit()).toBe(true);
});

test("ending a run twice counts once, so it cannot end another run's hold", () => {
  const { hold, released } = setup();
  const first = hold.hold();
  const second = hold.hold();
  expect(hold.admit()).toBe(false);

  first();
  first();
  expect(hold.admit()).toBe(false);
  expect(released).not.toHaveBeenCalled();
  second();
  expect(released).toHaveBeenCalledTimes(1);
});
