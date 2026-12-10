import { useSyncExternalStore } from "react";
import { isDarkTheme } from "./workspaceTheme";

/* One observer of the root's theme class for every component that follows
 * the theme, instead of one per diagram or sheet. It runs only while some
 * component is listening. */
const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!observer && typeof MutationObserver !== "undefined") {
    observer = new MutationObserver(() => {
      for (const notify of listeners) notify();
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      observer?.disconnect();
      observer = null;
    }
  };
}

function readDarkTheme(): boolean {
  return typeof document !== "undefined" && isDarkTheme();
}

/** True while the workspace shows its dark theme; follows every switch. */
export function useDarkTheme(): boolean {
  return useSyncExternalStore(subscribe, readDarkTheme, () => false);
}
