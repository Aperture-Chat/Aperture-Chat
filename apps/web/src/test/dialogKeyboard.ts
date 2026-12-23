import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect } from "vitest";

const STOPS = "a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary";

const focused = () => document.activeElement as HTMLElement;

/** Opens a dialog the way a keyboard user does and returns it. */
export async function openFrom(opener: HTMLElement, name?: string | RegExp) {
  opener.focus();
  fireEvent.click(opener);
  const dialog = await screen.findByRole("dialog", name ? { name } : undefined);
  await waitFor(() => expect(dialog).toContainElement(focused()));
  return dialog;
}

/** Tab goes round inside the dialog; the page behind it is never reached. */
export function expectTabStaysIn(dialog: HTMLElement) {
  const stops = [...dialog.querySelectorAll<HTMLElement>(STOPS)].filter((stop) => stop.tabIndex >= 0);
  stops[0].focus();
  // The dialog must take over the key here; the browser would move focus out.
  expect(fireEvent.keyDown(focused(), { key: "Tab", shiftKey: true })).toBe(false);
  expect(dialog).toContainElement(focused());
  const last = focused();
  expect(fireEvent.keyDown(last, { key: "Tab" })).toBe(false);
  expect(stops[0]).toHaveFocus();
}

/** The whole promise: in, round, out with Escape, and back where they were. */
export async function expectDialogKeyboard(opener: HTMLElement, name?: string | RegExp) {
  const dialog = await openFrom(opener, name);
  expectTabStaysIn(dialog);
  fireEvent.keyDown(focused(), { key: "Escape" });
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  await waitFor(() => expect(opener).toHaveFocus());
}

export const closeButton = (dialog: HTMLElement) => within(dialog).getAllByRole("button", { name: /close/i })[0];
