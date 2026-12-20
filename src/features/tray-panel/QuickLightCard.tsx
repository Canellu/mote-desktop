import { HueSyncIcon } from "@/components/HueSyncIcon";
import { PacedSlider } from "@/components/PacedSlider";
import { Switch } from "@/components/ui/switch";
import { UnreachableHint } from "@/components/UnreachableHint";
import { lightColorHex } from "@/features/space-screen/utils/color-state";
import { getLightIcon } from "@/features/space-screen/utils/light-icons";
import {
  activeTileTheme,
  TILE_BRIGHTNESS_SLIDER_CLASS,
  TILE_INTERACTION_TRANSITION_CLASS,
  TILE_POWER_SWITCH_CLASS,
} from "@/lib/tile-theme";
import { UI_EASE_MS } from "@/lib/transitions";
import { cn } from "@/lib/utils";
import type { HueLight } from "@/types/hue";
import type { CSSProperties } from "react";

interface QuickLightCardProps {
  light: HueLight;
  synced: boolean;
  showBrightness: boolean;
  hueEventRevision: number;
  onTogglePower: (nextOn: boolean) => void;
  onBrightness: (pct: number, phase: "live" | "final") => void;
}

/** One light listed under its room or zone in the taskbar fly-in. */
export const QuickLightCard = ({
  light,
  synced,
  showBrightness,
  hueEventRevision,
  onTogglePower,
  onBrightness,
}: QuickLightCardProps) => {
  const Icon = getLightIcon(light.typeName);
  const dimmable = light.brightness != null;
  const pct = light.brightness ?? 0;
  const color = light.isOn && !synced ? lightColorHex(light) : null;
  const status = synced
    ? "Synced"
    : !light.isOn
      ? "Off"
      : dimmable
        ? `${Math.round(pct)}%`
        : "On";

  return (
    <div className="shrink-0 overflow-hidden rounded-xl border border-border/70 bg-card/85 shadow-xs">
      <div
        className={cn(
          "flex select-none flex-col gap-2.5 px-3 py-2.5",
          TILE_INTERACTION_TRANSITION_CLASS,
        )}
        style={
          color
            ? ({
                "--tile-ease": `${UI_EASE_MS.tileBackground}ms`,
                ...activeTileTheme(color, color, light.brightness ?? undefined),
              } as CSSProperties)
            : undefined
        }
      >
        <div className="flex items-center gap-2.5">
          <span
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-lg",
              color
                ? "bg-foreground/10 text-foreground"
                : light.isOn && !synced
                  ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  : "bg-muted text-muted-foreground",
            )}
          >
            {synced ? (
              <HueSyncIcon spin className="size-4" />
            ) : (
              <Icon className="size-4" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium leading-tight text-foreground">
              {light.name}
            </p>
            {light.reachable ? (
              <p
                className={cn(
                  "truncate text-[11px] leading-tight",
                  color ? "text-foreground/80" : "text-muted-foreground",
                )}
              >
                {status}
              </p>
            ) : (
              <UnreachableHint
                className={cn(
                  "max-w-full text-[11px] leading-tight",
                  color && "text-foreground/80",
                )}
              />
            )}
          </div>
          <Switch
            checked={synced || light.isOn}
            disabled={synced}
            onCheckedChange={onTogglePower}
            aria-label={`Toggle ${light.name}`}
            className={TILE_POWER_SWITCH_CLASS}
          />
        </div>

        {showBrightness && dimmable && !synced && (
          <PacedSlider
            value={light.isOn ? Math.max(1, pct) : 1}
            min={1}
            max={100}
            ariaLabel={`${light.name} brightness`}
            className={cn(
              TILE_BRIGHTNESS_SLIDER_CLASS,
              !light.isOn && "tile-brightness-slider-off",
            )}
            easeMs={UI_EASE_MS.sliderFill}
            animateKey={hueEventRevision}
            isGroup={false}
            onCommit={onBrightness}
          />
        )}
      </div>
    </div>
  );
};
