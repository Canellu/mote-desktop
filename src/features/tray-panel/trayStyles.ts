import { activeTileTheme, TILE_POWER_SWITCH_CLASS } from "@/lib/tile-theme";
import { cn } from "@/lib/utils";
import type { CSSProperties } from "react";

/** The surface of every card in the fly-in, on every tab. */
export const TRAY_CARD_CLASS =
  "rounded-xl border border-foreground/10 bg-card shadow-xs";

/**
 * The one hover for things that react to a click as a whole: cards and scenes.
 * It lets go while the pointer is on a control inside, so only what a click
 * would hit is highlighted. Styled in App.css.
 */
export const TRAY_HOVER_CLASS = "tray-hover";

export const TRAY_SWITCH_CLASS = cn(
  TILE_POWER_SWITCH_CLASS,
  "hover:data-checked:bg-foreground/45 hover:data-unchecked:bg-foreground/18 dark:hover:data-checked:bg-foreground/45 dark:hover:data-unchecked:bg-foreground/18",
);

/** Lights going on or off: the card's color, slider, icon and text change together. */
export const TRAY_POWER_MS = 300;
/**
 * Text and icons. Quick and halfway through the card's fade, because the color
 * between dark and light text is unreadable on the half-lit card.
 */
export const TRAY_POWER_TRANSITION_CLASS =
  "[transition:color_40ms_linear_90ms,background-color_300ms_ease-out]";

export interface LitTile {
  /** The lights' colors, without the brightness shading. */
  palette: string;
  theme: CSSProperties;
}

export const litTile = (
  palette: string,
  tint: string,
  brightness?: number,
): LitTile => ({
  palette,
  theme: activeTileTheme(palette, tint, brightness),
});
