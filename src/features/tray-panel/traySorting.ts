import type { CollisionDetection, Modifier } from "@dnd-kit/core";
import { useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Moves a row up and down only, and never out of its list: a row pulled past the
 * end makes the panel longer, so scrolling at the edge would never stop.
 */
export const keepInList: Modifier = ({
  transform,
  draggingNodeRect: row,
  containerNodeRect: list,
}) => {
  if (!row || !list) return { ...transform, x: 0 };
  const lowest = list.bottom - row.bottom;
  const highest = list.top - row.top;
  return {
    ...transform,
    x: 0,
    y: Math.max(highest, Math.min(lowest, transform.y)),
  };
};

/**
 * Picks the row to swap with once the dragged row's leading edge passes that
 * row's middle. Comparing middles makes a tall room with many items need a long
 * pull before anything moves.
 */
export const leadingEdgeCollision: CollisionDetection = ({
  active,
  collisionRect,
  droppableContainers,
  droppableRects,
}) => {
  const start = droppableRects.get(active.id);
  if (!start) return [];
  const down = collisionRect.top > start.top;
  let target = active.id;
  let targetMiddle = down ? -Infinity : Infinity;
  for (const { id } of droppableContainers) {
    const rect = droppableRects.get(id);
    if (!rect || id === active.id) continue;
    const middle = rect.top + rect.height / 2;
    const passed = down
      ? rect.top > start.top &&
        collisionRect.bottom > middle &&
        middle > targetMiddle
      : rect.top < start.top &&
        collisionRect.top < middle &&
        middle < targetMiddle;
    if (passed) {
      target = id;
      targetMiddle = middle;
    }
  }
  return [{ id: target }];
};

const SETTLE_MS = 200;

/** Slides a dropped row from where it was let go into its place. */
export function useSettleOnDrop(
  row: RefObject<HTMLElement | null>,
  isDragging: boolean,
) {
  const draggedTop = useRef<number | null>(null);

  // Every render: each pointer move renders the dragged row, and the drop
  // renders it once more in its new place.
  useLayoutEffect(() => {
    if (!row.current) return;
    const top = row.current.getBoundingClientRect().top;
    if (isDragging) {
      draggedTop.current = top;
      return;
    }
    if (draggedTop.current === null) return;
    const distance = draggedTop.current - top;
    draggedTop.current = null;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    row.current.animate(
      [
        { transform: `translateY(${distance}px)`, zIndex: 10 },
        { transform: "translateY(0)", zIndex: 10 },
      ],
      { duration: SETTLE_MS, easing: "cubic-bezier(0.33, 1, 0.68, 1)" },
    );
  });
}
