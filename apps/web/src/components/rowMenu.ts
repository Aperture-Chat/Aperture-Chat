import type { CSSProperties } from "react";

/** Where the menu of a sidebar row goes, and how the keyboard moves in it. */

export type RowMenuAnchor = { top: number; bottom: number; right: number };

const WIDTH = 190;
const GAP = 4;
const VIEWPORT_MARGIN = 8;

export function rowMenuAnchor(trigger: HTMLElement): RowMenuAnchor {
  const { top, bottom, right } = trigger.getBoundingClientRect();
  return { top, bottom, right };
}

/** Places a row's menu below its trigger, or above it when the viewport
 * has no room below, keeping it fully on screen either way. */
export function rowMenuPosition(anchor: RowMenuAnchor, height: number, menuWidth = WIDTH): CSSProperties {
  const margin = VIEWPORT_MARGIN;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const left = Math.max(margin, Math.min(anchor.right - menuWidth, viewportWidth - menuWidth - margin));
  const below = anchor.bottom + GAP;
  const above = anchor.top - GAP - height;
  const fitsBelow = below + height + margin <= viewportHeight;
  const top = fitsBelow || above < margin
    ? Math.max(margin, Math.min(below, viewportHeight - height - margin))
    : above;
  return { left, top, maxHeight: viewportHeight - margin * 2 };
}

/** Moves the keyboard to the next or previous item, or with 0 to the first. */
export function focusRowMenuItem(menu: HTMLElement | null, step: 1 | -1 | 0) {
  if (!menu) return;
  const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
  if (items.length === 0) return;
  const current = items.indexOf(document.activeElement as HTMLButtonElement);
  const next = step === 0 || current < 0 ? 0 : (current + step + items.length) % items.length;
  items[next]?.focus();
}
