import { useCallback, useEffect, useRef, type MouseEvent } from "react";

// Windows' default double-click time.
const DOUBLE_CLICK_MS = 500;
const SAME_SPOT_PX = 4;

/**
 * Returns a function that makes the page ignore a second click on the same
 * spot. Call it when a click moves what is under the cursor: someone who
 * double-clicks out of habit would otherwise hit whatever slid there, such as
 * a light's slider.
 */
export function useIgnoreSecondClick() {
  const stop = useRef<(() => void) | null>(null);

  useEffect(() => () => stop.current?.(), []);

  return useCallback((first: MouseEvent) => {
    stop.current?.();
    const waiting = new AbortController();
    const timer = window.setTimeout(() => waiting.abort(), DOUBLE_CLICK_MS);
    stop.current = () => {
      window.clearTimeout(timer);
      waiting.abort();
    };

    const swallow = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };

    window.addEventListener(
      "pointerdown",
      (second) => {
        stop.current?.();
        const sameSpot =
          Math.abs(second.clientX - first.clientX) <= SAME_SPOT_PX &&
          Math.abs(second.clientY - first.clientY) <= SAME_SPOT_PX;
        if (!sameSpot || second.button !== 0) return;

        swallow(second);
        const press = new AbortController();
        stop.current = () => press.abort();
        const options = { capture: true, signal: press.signal };
        window.addEventListener("mousedown", swallow, options);
        window.addEventListener("dblclick", swallow, options);
        // A press that ends outside the window never becomes a click.
        window.addEventListener("pointerdown", () => press.abort(), options);
        window.addEventListener(
          "click",
          (event) => {
            swallow(event);
            // Keep the capture listener for the synchronous `dblclick` that
            // immediately follows the second `click`.
            window.setTimeout(() => press.abort(), 0);
          },
          options,
        );
      },
      { capture: true, signal: waiting.signal },
    );
  }, []);
}
