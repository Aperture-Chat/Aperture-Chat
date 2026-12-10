import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * A function whose identity never changes and that always runs the newest
 * `handler`. For event handlers passed to memoized children: the child is not
 * drawn again just because its parent made a new closure. Never call the
 * result while rendering; it runs the handler from the last committed render.
 */
export function useEventCallback<Args extends unknown[], Result>(
  handler: (...args: Args) => Result,
): (...args: Args) => Result {
  const latest = useRef(handler);
  useLayoutEffect(() => {
    latest.current = handler;
  });
  return useCallback((...args: Args) => latest.current(...args), []);
}
