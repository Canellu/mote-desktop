import { useRef, type MouseEvent } from "react";

export const isTileControl = (target: EventTarget) =>
  target instanceof Element &&
  target.closest(
    'button,input,a,[role="slider"],[role="switch"],[data-slot="slider"]',
  ) != null;

/** Opens a fly-in card on double-click, except on its buttons and sliders. */
export function useOpenOnDoubleClick(onOpen: () => void) {
  // A button that disables itself on the first click lets the second one fall
  // through to the card, so where the first click landed matters too.
  const startedOnControl = useRef(false);

  return {
    onClick: (event: MouseEvent) => {
      if (event.detail === 1) {
        startedOnControl.current = isTileControl(event.target);
      }
    },
    onDoubleClick: (event: MouseEvent) => {
      if (!startedOnControl.current && !isTileControl(event.target)) onOpen();
    },
  };
}
