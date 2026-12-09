import { useState } from "react";

/** The sections of a console opened so far, the one on screen included. A
 * console reads a section's lists the first time it opens and keeps them
 * after that, so a section nobody opens costs no requests. */
export function useOpenedSections<S extends string>(active: S): ReadonlySet<S> {
  const [opened, setOpened] = useState<ReadonlySet<S>>(() => new Set([active]));
  if (opened.has(active)) return opened;
  // Recorded during render (React's pattern for state that follows a prop),
  // so the newly opened section's lists start loading in this same commit.
  const next = new Set(opened).add(active);
  setOpened(next);
  return next;
}
