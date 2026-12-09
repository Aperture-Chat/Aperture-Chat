/**
 * Runs `tick` every `ms` milliseconds while this page is visible. Nothing
 * runs while the tab is hidden; when it comes back into view `tick` runs at
 * once and the interval starts again. Returns a function that stops it.
 */
export function startVisibleInterval(tick: () => void, ms: number): () => void {
  let interval: number | undefined;
  const start = () => {
    interval = window.setInterval(tick, ms);
  };
  const pause = () => {
    window.clearInterval(interval);
    interval = undefined;
  };
  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") {
      pause();
    } else if (interval === undefined) {
      tick();
      start();
    }
  };
  if (document.visibilityState !== "hidden") start();
  document.addEventListener("visibilitychange", onVisibilityChange);
  return () => {
    pause();
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}
