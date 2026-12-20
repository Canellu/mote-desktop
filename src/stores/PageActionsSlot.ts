import { create } from "zustand";

/** Header-row element a page renders its own actions into. */
export const usePageActionsSlot = create<{ slot: HTMLElement | null }>(() => ({
  slot: null,
}));

export const setPageActionsSlot = (slot: HTMLElement | null) =>
  usePageActionsSlot.setState({ slot });
