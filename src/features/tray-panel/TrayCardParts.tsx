import { cn } from "@/lib/utils";
import { AnimatePresence, motion, type Variants } from "motion/react";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import {
  type LitTile,
  TRAY_HOVER_CLASS,
  TRAY_POWER_MS,
  TRAY_POWER_TRANSITION_CLASS,
} from "./trayStyles";
import { useIgnoreSecondClick } from "./useIgnoreSecondClick";
import { isTileControl } from "./useOpenOnDoubleClick";

/** The list a card opens under itself. */
interface CardItems {
  label: string;
  open: boolean;
  onToggle: () => void;
}

const TRAY_POWER_SECONDS = TRAY_POWER_MS / 1000;

const LIT_LAYER_VARIANTS = {
  off: { opacity: 0 },
  on: { opacity: 1, transition: { duration: TRAY_POWER_SECONDS } },
  // New colors fade in over the old ones, which stay until they are covered.
  // Fading both at once lets the card show through halfway.
  gone: (stillLit: boolean) => ({
    opacity: 0,
    transition: stillLit
      ? { delay: TRAY_POWER_SECONDS, duration: 0 }
      : { duration: TRAY_POWER_SECONDS },
  }),
} satisfies Variants;

/**
 * The part of a card that carries the name and controls. With `items`, clicking
 * it opens the list under the card. The lit color is a layer of its own because
 * CSS can't fade between a gradient and nothing.
 */
export function CardHeader({
  name,
  lit,
  items,
  className,
  children,
}: {
  name: string;
  lit: LitTile | null;
  items?: CardItems;
  className?: string;
  children: ReactNode;
}) {
  const ignoreSecondClick = useIgnoreSecondClick();
  return (
    <div
      {...(items && {
        tabIndex: 0,
        "aria-expanded": items.open,
        "aria-label": `${items.open ? "Hide" : "Show"} ${items.label} in ${name}`,
        onClick: (event: MouseEvent) => {
          if (isTileControl(event.target)) return;
          ignoreSecondClick(event);
          items.onToggle();
        },
        onKeyDown: (event: KeyboardEvent) => {
          if (
            event.target === event.currentTarget &&
            (event.key === "Enter" || event.key === " ")
          ) {
            event.preventDefault();
            items.onToggle();
          }
        },
      })}
      className={cn(
        // An outline, because the lit layer would cover an inset ring.
        "relative isolate flex select-none flex-col gap-2.5 px-3 py-2.5 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
        items ? cn("cursor-pointer", TRAY_HOVER_CLASS) : "cursor-default",
        className,
      )}
      style={
        lit
          ? {
              ...lit.theme,
              background: undefined,
              ["--tray-hover-tint" as string]: 0.07,
            }
          : undefined
      }
    >
      <AnimatePresence initial={false} custom={lit != null}>
        {lit && (
          <motion.span
            key={lit.palette}
            aria-hidden="true"
            variants={LIT_LAYER_VARIANTS}
            initial="off"
            animate="on"
            exit="gone"
            className="pointer-events-none absolute inset-0 -z-20"
            style={{ background: lit.theme.background }}
          />
        )}
      </AnimatePresence>
      {children}
    </div>
  );
}

export function CardIcon({
  lit,
  className,
  children,
}: {
  lit: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-lg",
        TRAY_POWER_TRANSITION_CLASS,
        lit
          ? "bg-foreground/10 text-foreground"
          : "bg-muted text-muted-foreground",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function CardTitle({
  name,
  status,
  lit,
}: {
  name: string;
  status: ReactNode;
  lit: boolean;
}) {
  return (
    <div className="min-w-0 flex-1">
      <p
        className={cn(
          "truncate text-sm font-medium leading-tight text-foreground",
          TRAY_POWER_TRANSITION_CLASS,
        )}
      >
        {name}
      </p>
      <div
        className={cn(
          "truncate text-[11px] leading-tight",
          TRAY_POWER_TRANSITION_CLASS,
          lit ? "text-foreground/80" : "text-muted-foreground",
        )}
      >
        {status}
      </div>
    </div>
  );
}
