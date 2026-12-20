import { useCallback, useEffect, useRef, type MouseEvent } from "react";

// Windows' default double-click time.
const DOUBLE_CLICK_MS = 500;
const SAME_SPOT_PX = 4;

export const isTileControl = (target: EventTarget) =>
  target instanceof Element &&
  target.closest(
    'button,input,a,[role="slider"],[role="switch"],[data-slot="slider"]',
  ) != null;

/**
 * Returns a click handler for a fly-in card that opens it on double-click.
 *
 * `dblclick` is not enough: a first click can open or close a list, which moves
 * the card, so the second click would land on whatever is under the cursor by
 * then, such as a light's slider. A second click on the same spot is therefore
 * caught before anything else on the page sees it.
 */
export function useOpenOnDoubleClick(onOpen: () => void) {
  const stopWaiting = useRef<(() => void) | null>(null);

  useEffect(() => () => stopWaiting.current?.(), []);

  return useCallback(
    (first: MouseEvent) => {
      // `detail` is 0 for keyboard presses and above 1 when the click follows
      // one on a control that has since been disabled.
      if (first.detail !== 1 || isTileControl(first.target)) return;
      stopWaiting.current?.();

      const listeners = new AbortController();
      const timer = window.setTimeout(() => listeners.abort(), DOUBLE_CLICK_MS);
      stopWaiting.current = () => {
        window.clearTimeout(timer);
        listeners.abort();
      };

      const options = { capture: true, signal: listeners.signal };
      const swallow = (event: Event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
      };

      window.addEventListener(
        "pointerdown",
        (second) => {
          const sameSpot =
            Math.abs(second.clientX - first.clientX) <= SAME_SPOT_PX &&
            Math.abs(second.clientY - first.clientY) <= SAME_SPOT_PX;
          stopWaiting.current?.();
          if (!sameSpot || second.button !== 0) return;

          swallow(second);
          const press = new AbortController();
          stopWaiting.current = () => press.abort();
          const pressOptions = { capture: true, signal: press.signal };
          window.addEventListener("mousedown", swallow, pressOptions);
          // A press that ends outside the window never becomes a click.
          window.addEventListener(
            "pointerdown",
            () => press.abort(),
            pressOptions,
          );
          window.addEventListener(
            "click",
            (event) => {
              press.abort();
              swallow(event);
              onOpen();
            },
            pressOptions,
          );
        },
        options,
      );
    },
    [onOpen],
  );
}
